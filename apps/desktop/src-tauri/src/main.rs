#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

mod api;
mod exchange;
mod files;
mod history;
mod media;
mod placement;
mod printing;
mod profile;
mod shell;
mod spelling;
mod updates;
mod watch;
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
        Ok(Some(Document {
            file_path: path.into(),
            file_name: selection.file_name(),
            content: ws.read(path)?,
        }))
    })
}

#[tauri::command]
async fn open_folder(state: Session<'_>) -> Response<Option<PathBuf>> {
    let Some(folder) = rfd::AsyncFileDialog::new().pick_folder().await else {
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
        ws.write(path, &content, None)?;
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
            && let Ok(dir) = app.path().app_local_data_dir()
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
    active: State<'_, Mutex<Option<watch::Subscription>>>,
    folder: Option<PathBuf>,
    files: Vec<PathBuf>,
) -> Response<()> {
    let mut current = active.lock().map_err(|e| e.to_string())?;
    access(&state, |ws| {
        watch::update(&mut current, ws, folder, files, move |change| {
            let _ = window.emit_to("main", "workspace-change", change);
        })
    })
}

#[tauri::command]
fn startup_files(state: Session<'_>) -> Response<Vec<PathBuf>> {
    access(&state, |ws| Ok(ws.startup.clone()))
}

#[tauri::command]
async fn trash_item(state: Session<'_>, file_path: PathBuf) -> Response<()> {
    let target = access(&state, |ws| ws.trash_target(&file_path))?;
    tauri::async_runtime::spawn_blocking(move || trash::delete(dunce::simplified(&target)))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn drag_file(window: WebviewWindow, state: Session<'_>, file_path: PathBuf) -> Response<bool> {
    let path = access(&state, |ws| ws.document(&file_path))?;
    #[cfg(windows)]
    {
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
    #[cfg(not(windows))]
    {
        let _ = (path, window);
        Ok(false)
    }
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
        "ready" if window.label() == "main" && !window.is_visible()? => {
            window.show()?;
            window.set_focus()
        }
        "drag" => window.start_dragging(),
        "minimize" => window.minimize(),
        "maximize" if window.is_maximized()? => window.unmaximize(),
        "maximize" => window.maximize(),
        "close" => window.close(),
        "destroy" => {
            if let Some(theme) = window.get_webview_window("theme") {
                let _ = theme.destroy();
            }
            placement::save(&window);
            window.destroy()
        }
        _ => Ok(()),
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
            if let Some(window) = app.get_webview_window("main") {
                if let Ok(files) = access(&app.state(), |ws| Ok(ws.dropped(&paths)))
                    && !files.is_empty()
                {
                    let _ = window.emit_to("main", "open-markdown", files);
                }
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Pending::default())
        .register_uri_scheme_protocol("typeclub-image", media::protocol)
        .manage(Mutex::new(ws))
        .setup(|app| {
            use tauri::{WebviewWindowBuilder, webview::NewWindowResponse};
            let handle = app.handle().clone();
            let mut builder = WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?;
            if profile::installer_requested_import(&handle) {
                builder = builder.initialization_script("window.__TYPECLUB_MIGRATE__ = true");
            }
            let main = builder
                .visible(false)
                .on_new_window(move |url, features| {
                    if url.as_str() != "about:blank" {
                        return NewWindowResponse::Deny;
                    }
                    // React renders the live theme panel into the opener's blank child.
                    let child = WebviewWindowBuilder::new(
                        &handle,
                        "theme",
                        tauri::WebviewUrl::External(url),
                    )
                    .window_features(features)
                    .title(&handle.package_info().name)
                    .inner_size(940.0, 700.0)
                    .min_inner_size(640.0, 460.0)
                    .on_navigation(|url| url.as_str() == "about:blank")
                    .on_document_title_changed(|window, title| {
                        let _ = window.set_title(&title);
                    })
                    .build();
                    match child {
                        Ok(window) => NewWindowResponse::Create { window },
                        Err(_) => NewWindowResponse::Deny,
                    }
                })
                .build()?;
            if let Ok(dir) = app.path().app_local_data_dir() {
                let history = history::History::load(&dir.join("history.json"));
                access(&app.state(), |ws| {
                    ws.history = history;
                    Ok(())
                })?;
                placement::restore(&main, &dir);
            }
            // Keep the window accessible even if the renderer fails before React mounts.
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(4));
                if matches!(main.is_visible(), Ok(false)) {
                    let _ = main.show();
                }
            });
            Ok(())
        })
        .manage(printing::Jobs::default())
        .manage(Mutex::new(None::<watch::Subscription>))
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, position }) =
                event
                && let Ok(files) = access(&window.state(), |ws| Ok(ws.dropped(paths)))
                && !files.is_empty()
            {
                let _ = window.emit_to(
                    "main",
                    "markdown-drop",
                    serde_json::json!({
                        "files":files, "x":position.x, "y":position.y
                    }),
                );
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event
                && let Some(view) = window.get_webview_window("main")
            {
                api.prevent_close();
                let _ = view.eval("window.dispatchEvent(new Event('preview-close'))");
            }
        })
        .invoke_handler(tauri::generate_handler![
            api::api_request,
            open_file,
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
            media::read_image,
            media::save_image,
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
            exists,
            create_dir,
            rename_item,
            startup_files,
            window_action,
            set_interface_zoom,
            version
        ])
        .run(tauri::generate_context!())
        .expect("Tauri runtime");
}
