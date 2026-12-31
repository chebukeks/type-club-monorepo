#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

mod api;
mod background;
mod exchange;
mod files;
mod history;
mod media;
mod placement;
mod printing;
mod project_sync;
mod profile;
mod shell;
mod spelling;
mod updates;
mod watch;
mod windows_ui;
use windows_ui::{build_editor, editor, theme_label};
use files::{Entry, Workspace};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{Emitter, Manager, State, WebviewWindow};

type Session<'a> = State<'a, Mutex<Workspace>>;
type Response<T> = Result<T, String>;

fn access<T>(
    state: &Session<'_>,
    f: impl FnOnce(&mut Workspace) -> std::io::Result<T>,
) -> Response<T> {
    let mut ws = state.lock().map_err(|e| e.to_string())?;
    f(&mut ws).map_err(|e| e.to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Document {
    file_path: PathBuf,
    file_name: String,
    content: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    encoded: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Saved {
    file_path: PathBuf,
}

fn dialog() -> rfd::AsyncFileDialog {
    rfd::AsyncFileDialog::new().add_filter("Markdown", &["md", "markdown"])
}

#[tauri::command]
async fn open_file(state: Session<'_>) -> Response<Option<Document>> {
    let Some(selection) = dialog().pick_file().await else {
        return Ok(None);
    };
    let path = selection.path();
    access(&state, |ws| {
        ws.select_file(path)?;
        let bytes = std::fs::read(ws.document(path)?)?;
        let (content, encoded) = match String::from_utf8(bytes) {
            Ok(text) => (text, None),
            Err(error) => {
                use base64::{Engine, engine::general_purpose::STANDARD};
                (String::new(), Some(STANDARD.encode(error.as_bytes())))
            }
        };
        Ok(Some(Document {
            file_path: path.into(),
            file_name: selection.file_name(),
            content,
            encoded,
        }))
    })
}

#[tauri::command]
async fn open_folder(
    state: Session<'_>,
    initial_directory: Option<PathBuf>,
) -> Response<Option<PathBuf>> {
    let mut picker = rfd::AsyncFileDialog::new();
    if let Some(path) = initial_directory {
        picker = picker.set_directory(access(&state, |ws| ws.scoped(&path))?);
    }
    let Some(folder) = picker.pick_folder().await else {
        return Ok(None);
    };
    access(&state, |ws| {
        ws.select_folder(folder.path())?;
        Ok(Some(folder.path().into()))
    })
}

#[tauri::command]
async fn save_as(
    state: Session<'_>,
    content: String,
    default_name: PathBuf,
    create_new: Option<bool>,
) -> Response<Option<Saved>> {
    let name = default_name
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Note.md");
    let mut picker = dialog().set_file_name(name);
    if let Some(dir) = default_name.parent().filter(|dir| dir.is_absolute())
        && access(&state, |ws| Ok(ws.exists(dir)))?
    {
        picker = picker.set_directory(dir);
    }
    let Some(selection) = picker.save_file().await else {
        return Ok(None);
    };
    let path = selection.path();
    access(&state, |ws| {
        ws.select_file(path)?;
        if create_new.unwrap_or(false) {
            ws.create_copy(path, &content)?;
        } else {
            ws.write(path, &content, None)?;
        }
        Ok(Some(Saved {
            file_path: path.into(),
        }))
    })
}

#[tauri::command]
async fn read_file(state: Session<'_>, file_path: PathBuf) -> Response<String> {
    access(&state, |ws| {
        ws.reopen(&file_path, false);
        ws.read(&file_path)
    })
}

#[tauri::command]
async fn write_file(
    state: Session<'_>,
    file_path: PathBuf,
    content: String,
    expected_content: Option<String>,
) -> Response<bool> {
    access(&state, |ws| {
        ws.write(&file_path, &content, expected_content.as_deref())
    })
}

#[tauri::command]
async fn read_dir(state: Session<'_>, dir_path: PathBuf) -> Response<Vec<Entry>> {
    let root = access(&state, |ws| {
        ws.reopen(&dir_path, true);
        ws.root(&dir_path)
    })?;
    // Do not block reads, writes or watcher updates behind a recursive walk.
    tauri::async_runtime::spawn_blocking(move || files::scan(&root))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn read_branch(
    state: Session<'_>, root: PathBuf, relative: PathBuf, recursive: bool,
) -> Response<Vec<Entry>> {
    let path = access(&state, |ws| ws.branch(&root, &relative))?;
    tauri::async_runtime::spawn_blocking(move || {
        if recursive { files::scan(&path) } else { files::scan_level(path) }
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn exists(state: Session<'_>, file_path: PathBuf) -> Response<bool> {
    access(&state, |ws| Ok(ws.exists(&file_path)))
}

#[tauri::command]
async fn create_dir(state: Session<'_>, dir_path: PathBuf) -> Response<()> {
    access(&state, |ws| ws.create_dir(&dir_path))
}

#[tauri::command]
async fn rename_item(
    app: tauri::AppHandle,
    state: Session<'_>,
    old_path: PathBuf,
    new_path: PathBuf,
) -> Response<()> {
    access(&state, |ws| {
        if ws.rename(&old_path, &new_path)?
            && let Ok(dir) = profile::data_dir(&app)
        {
            // A history write failure cannot roll back a completed filesystem move.
            let _ = history::persist(&dir.join("history.json"), &ws.history);
        }
        Ok(())
    })
}

#[tauri::command]
fn watch_workspace(
    window: WebviewWindow,
    state: Session<'_>,
    active: State<'_, Watchers>,
    folder: Option<PathBuf>,
    files: Vec<PathBuf>,
) -> Response<()> {
    let mut subscriptions = active.lock().map_err(|e| e.to_string())?;
    let current = subscriptions.entry(window.label().into()).or_default();
    access(&state, |ws| {
        watch::update(current, ws, folder, files, move |change| {
            let _ = window.emit_to(window.label(), "workspace-change", change);
        })
    })
}

type Watchers = Mutex<std::collections::HashMap<String, Option<watch::Subscription>>>;

#[tauri::command]
fn startup_files(window: WebviewWindow, state: Session<'_>) -> Response<Vec<PathBuf>> {
    if window.label() != "main" {
        return Ok(Vec::new());
    }
    access(&state, |ws| {
        ws.started = true;
        Ok(std::mem::take(&mut ws.startup))
    })
}

#[tauri::command]
async fn trash_sync_copy(
    state: Session<'_>,
    file_path: PathBuf,
    expected_content: String,
) -> Response<()> {
    let target = access(&state, |ws| ws.document(&file_path))?;
    tauri::async_runtime::spawn_blocking(move || {
        let current = files::resolved(&file_path).map_err(|e| e.to_string())?;
        if current != target
            || std::fs::read_to_string(&current).map_err(|e| e.to_string())? != expected_content
        {
            return Err("File changed".to_owned());
        }
        trash::delete(dunce::simplified(&target)).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn trash_item(state: Session<'_>, file_path: PathBuf) -> Response<()> {
    let target = access(&state, |ws| ws.trash_target(&file_path))?;
    tauri::async_runtime::spawn_blocking(move || trash::delete(dunce::simplified(&target)))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[cfg(windows)]
#[tauri::command]
fn drag_file(window: WebviewWindow, state: Session<'_>, file_path: PathBuf) -> Response<bool> {
    let path = access(&state, |ws| ws.document(&file_path))?;
    use windows::Win32::{System::Ole::DROPEFFECT_COPY, UI::Shell::SHDoDragDrop};
    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    let data = shell::file_object(&path)?;
    // SAFETY: the window and shell data object stay alive throughout the drag loop.
    unsafe {
        SHDoDragDrop(Some(hwnd), &data, None, DROPEFFECT_COPY)
            .map(|effect| effect == DROPEFFECT_COPY)
            .map_err(|e| e.to_string())
    }
}

#[cfg(unix)]
#[tauri::command]
async fn drag_file(
    window: WebviewWindow,
    state: Session<'_>,
    file_path: PathBuf,
) -> Response<bool> {
    let path = access(&state, |ws| ws.document(&file_path))?;
    if !path.is_file() {
        return Ok(false);
    }
    let (tx, rx) = futures_channel::oneshot::channel::<bool>();
    window
        .with_webview(move |webview| {
            #[cfg(target_os = "linux")]
            {
                use gtk::prelude::*;
                use std::{cell::RefCell, rc::Rc};
                let view = webview.inner();
                let Ok(uri) = tauri::Url::from_file_path(path) else {
                    return;
                };
                let targets = gtk::TargetList::new(&[gtk::TargetEntry::new(
                    "text/uri-list",
                    gtk::TargetFlags::empty(),
                    0,
                )]);
                let Some(context) = view.drag_begin_with_coordinates(
                    &targets,
                    gtk::gdk::DragAction::COPY,
                    1,
                    None,
                    -1,
                    -1,
                ) else {
                    return;
                };
                let active = context.clone();
                let data_handler = view.connect_drag_data_get(move |_, ctx, data, _, _| {
                    if ctx == &active {
                        data.set_uris(&[uri.as_str()]);
                    }
                });
                let cleanup = Rc::new(RefCell::new(None));
                let handler = cleanup.clone();
                let end = view.connect_drag_end(move |view, ctx| {
                    if ctx == &context {
                        if let Some((data, end, tx)) = handler.borrow_mut().take() {
                            view.disconnect(data);
                            view.disconnect(end);
                            let tx: futures_channel::oneshot::Sender<bool> = tx;
                            let _ = tx.send(true);
                        }
                    }
                });
                cleanup.replace(Some((data_handler, end, tx)));
            }
            #[cfg(target_os = "macos")]
            {
                use std::ffi::{CString, c_char, c_void};
                unsafe extern "C" {
                    fn tc_drag(
                        view: *mut c_void,
                        path: *const c_char,
                        token: *mut c_void,
                        done: extern "C" fn(*mut c_void, bool),
                    );
                }
                extern "C" fn done(token: *mut c_void, started: bool) {
                    // SAFETY: tc_drag calls done exactly once, including on failure.
                    let tx = unsafe {
                        Box::from_raw(token.cast::<futures_channel::oneshot::Sender<bool>>())
                    };
                    let _ = tx.send(started);
                }
                let name = CString::new(path.as_os_str().as_encoded_bytes()).unwrap();
                // SAFETY: AppKit copies the path before returning and owns the completion token.
                unsafe {
                    tc_drag(
                        webview.inner(),
                        name.as_ptr(),
                        Box::into_raw(Box::new(tx)).cast(),
                        done,
                    );
                }
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(rx.await.unwrap_or(false))
}

#[tauri::command]
fn version(app: tauri::AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
fn set_interface_zoom(window: WebviewWindow, percent: u16) -> tauri::Result<()> {
    window.set_zoom(f64::from(percent.clamp(50, 200)) / 100.0)
}

#[tauri::command]
fn window_action(window: WebviewWindow, action: &str) -> tauri::Result<()> {
    match action {
        "ready" if editor(window.label()) && !window.is_visible()? => {
            window.show()?;
            window.set_focus()
        }
        "drag" => window.start_dragging(),
        "minimize" => window.minimize(),
        "maximize" if window.is_maximized()? => window.unmaximize(),
        "maximize" => window.maximize(),
        "close" => window.close(),
        "destroy" => {
            if let Some(theme) = window.get_webview_window(&theme_label(window.label())) {
                let _ = theme.destroy();
            }
            placement::save(&window);
            window.destroy()
        }
        _ => Ok(()),
    }
}

fn open_documents(app: &tauri::AppHandle, paths: &[PathBuf]) {
    let files = access(&app.state(), |ws| {
        let files = ws.dropped(paths);
        if ws.started {
            Ok(files)
        } else {
            ws.startup.extend(files);
            Ok(Vec::new())
        }
    });
    if let Some(window) = windows_ui::file_target(app) {
        if let Ok(files) = files
            && !files.is_empty()
        {
            let _ = window.emit_to(window.label(), "open-markdown", files);
        }
        background::restore(&window);
    }
}

fn main() {
    let mut ws = Workspace::default();
    for arg in std::env::args_os().skip(1) {
        if let Ok(path) = std::path::absolute(arg)
            && path.is_file()
            && ws.select_file(&path).is_ok()
        {
            ws.startup.push(path);
        }
    }
    tauri::Builder::default()
        .manage(api::client().expect("Type Club HTTP client"))
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let paths: Vec<_> = args
                .iter()
                .skip(1)
                .map(|p| PathBuf::from(&cwd).join(p))
                .collect();
            if paths.is_empty() && app.tray_by_id("sync").is_none() {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    if windows_ui::create(&app, None).is_err() {
                        open_documents(&app, &[]);
                    }
                });
            } else {
                open_documents(app, &paths);
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Pending::default())
        .register_uri_scheme_protocol("typeclub-image", media::protocol)
        .manage(Mutex::new(ws))
        .setup(|app| {
            let dir = profile::data_dir(app.handle()).map_err(std::io::Error::other)?;
            let main = build_editor(app.handle(), "main")?;
            {
                let history = history::History::load(&dir.join("history.json"));
                access(&app.state(), |ws| {
                    ws.history = history;
                    Ok(())
                })?;
                placement::restore(&main, &dir);
            }
            Ok(())
        })
        .manage(printing::Jobs::default())
        .manage(Watchers::default())
        .on_window_event(|window, event| {
            if !editor(window.label()) {
                return;
            }
            if matches!(event, tauri::WindowEvent::Destroyed)
                && let Ok(mut watchers) = window.state::<Watchers>().lock()
            {
                watchers.remove(window.label());
            }
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, position }) =
                event
                && let Ok(files) = access(&window.state(), |ws| Ok(ws.dropped(paths)))
                && !files.is_empty()
            {
                let _ = window.emit_to(
                    window.label(),
                    "markdown-drop",
                    serde_json::json!({
                        "files":files, "x":position.x, "y":position.y
                    }),
                );
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event
                && let Some(view) = window.get_webview_window(window.label())
            {
                api.prevent_close();
                let _ = view.eval("window.dispatchEvent(new Event('preview-close'))");
            }
        })
        .invoke_handler(tauri::generate_handler![
            api::api_request,
            background::sync_conditions,
            background::sync_tray,
            background::sync_startup,
            open_file,
            project_sync::sync_sizes,
            project_sync::sync_root,
            project_sync::sync_create,
            history::sync_grant,
            history::get_history,
            profile::import_electron_profile,
            history::set_history,
            updates::check_update,
            updates::download_update,
            updates::install_update,
            shell::open_external,
            shell::copy_file,
            shell::reveal_item,
            exchange::import_themes,
            printing::export_pdf,
            printing::print_ready,
            printing::print_source,
            media::inspect_sync_image,
            media::read_sync_image,
            media::read_image,
            media::save_image,
            trash_sync_copy,
            trash_item,
            drag_file,
            watch_workspace,
            spelling::check_words,
            spelling::suggestions::suggest_words,
            exchange::import_file,
            exchange::export_file,
            exchange::clean_export_markdown,
            exchange::export_docx,
            open_folder,
            save_as,
            read_file,
            write_file,
            read_dir,
            read_branch,
            exists,
            create_dir,
            rename_item,
            startup_files,
            windows_ui::editor_window,
            window_action,
            set_interface_zoom,
            version
        ])
        .build(tauri::generate_context!())
        .expect("Tauri runtime")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                let paths: Vec<_> = urls
                    .into_iter()
                    .filter_map(|url| url.to_file_path().ok())
                    .collect();
                open_documents(_app, &paths);
            }
        });
}
