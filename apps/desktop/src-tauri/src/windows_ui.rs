use crate::{Response, profile};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Manager, PhysicalPosition, WebviewWindow};

pub fn editor(label: &str) -> bool {
    label == "main"
        || label
            .strip_prefix("editor-")
            .is_some_and(|id| id.parse::<u64>().is_ok())
}

pub fn theme_label(label: &str) -> String {
    if label == "main" {
        "theme".into()
    } else {
        format!("theme-{label}")
    }
}

// A fixed recipient keeps separate Explorer launches in the same window.
pub fn file_target(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main").or_else(|| {
        app.webview_windows()
            .into_values()
            .filter(|w| editor(w.label()))
            .min_by_key(|w| w.label().to_owned())
    })
}

pub fn build_editor(app: &AppHandle, label: &str) -> tauri::Result<WebviewWindow> {
    use tauri::{WebviewWindowBuilder, webview::NewWindowResponse};
    let handle = app.clone();
    let theme = theme_label(label);
    let mut config = app.config().app.windows[0].clone();
    config.label = label.into();
    let mut builder = WebviewWindowBuilder::from_config(app, &config)?;
    let dir = profile::data_dir(&handle).map_err(std::io::Error::other)?;
    #[cfg(test)]
    if let Some(dir) = app.try_state::<tempfile::TempDir>() {
        builder = builder.data_directory(dir.path().to_owned());
    }
    if profile::portable(&handle) {
        builder = builder.data_directory(dir.join("WebView2"));
    }
    if label == "main" && profile::installer_requested_import(&handle) {
        builder = builder.initialization_script("window.__TYPECLUB_MIGRATE__ = true");
    }
    let view = builder
        .visible(false)
        .on_new_window(move |url, features| {
            if url.as_str() != "about:blank" {
                return NewWindowResponse::Deny;
            }
            // React renders the live theme panel into the opener's blank child.
            let child =
                WebviewWindowBuilder::new(&handle, theme.clone(), tauri::WebviewUrl::External(url))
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
    let result = view.clone();
    // Keep the window accessible even if the renderer fails before React mounts.
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(4));
        if matches!(view.is_visible(), Ok(false)) && view.app_handle().tray_by_id("sync").is_none()
        {
            let _ = view.show();
        }
    });
    Ok(result)
}

type Point = PhysicalPosition<i32>;

pub fn create(app: &AppHandle, point: Option<Point>) -> tauri::Result<WebviewWindow> {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let label = format!("editor-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let view = build_editor(app, &label)?;
    if let Some(p) = point
        && let Ok(Some(monitor)) = view.monitor_from_point(p.x.into(), p.y.into())
        && let Ok(size) = view.outer_size()
    {
        let area = monitor.work_area();
        let x = area.position.x;
        let y = area.position.y;
        let _ = view.set_position(Point::new(
            (p.x - 100).clamp(x, x + area.size.width.saturating_sub(size.width) as i32),
            (p.y - 40).clamp(y, y + area.size.height.saturating_sub(size.height) as i32),
        ));
    }
    Ok(view)
}

fn hit(app: &AppHandle, point: Point) -> Option<WebviewWindow> {
    #[cfg(windows)]
    let root = {
        use windows::Win32::{
            Foundation::POINT,
            UI::WindowsAndMessaging::{GA_ROOT, GetAncestor, WindowFromPoint},
        };
        // WebView2 owns a child HWND. Resolve the visible top-level window, even
        // when a maximized editor is underneath another application.
        unsafe {
            GetAncestor(
                WindowFromPoint(POINT {
                    x: point.x,
                    y: point.y,
                }),
                GA_ROOT,
            )
        }
    };
    app.webview_windows().into_values().find(|view| {
        if !editor(view.label())
            || !view.is_visible().unwrap_or(false)
            || view.is_minimized().unwrap_or(true)
        {
            return false;
        }
        #[cfg(windows)]
        {
            view.hwnd().is_ok_and(|hwnd| hwnd == root)
        }
        #[cfg(not(windows))]
        {
            let (Ok(p), Ok(s)) = (view.outer_position(), view.outer_size()) else {
                return false;
            };
            (p.x..p.x + s.width as i32).contains(&point.x)
                && (p.y..p.y + s.height as i32).contains(&point.y)
        }
    })
}

// Creating a WebView2 window in a synchronous command can deadlock.
#[tauri::command]
pub async fn editor_window(window: WebviewWindow, drop_tab: bool) -> Response<String> {
    if !editor(window.label()) {
        return Err("Invalid caller".into());
    }
    let point = window
        .cursor_position()
        .map(|p| p.cast::<i32>())
        .map_err(|e| e.to_string())?;
    target_for_drop(&window, drop_tab, point)
}

fn target_for_drop(window: &WebviewWindow, drop_tab: bool, point: Point) -> Response<String> {
    let app = window.app_handle();
    if drop_tab
        && let Some(target) = hit(app, point)
        && target.label() != window.label()
    {
        let _ = target.set_focus();
        return Ok(target.label().into());
    }
    create(app, Some(point))
        .map(|view| view.label().into())
        .map_err(|e| e.to_string())
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::{sync::Mutex, time::Duration};

    #[test]
    fn only_editor_windows_are_document_targets() {
        assert!(editor("main"));
        assert!(editor("editor-12"));
        assert!(!editor("print"));
        assert!(!editor("editor-"));
        assert!(!editor(&theme_label("editor-12")));
    }

    // Use a point inside the receiving window without moving the user's mouse.
    #[tauri::command(rename = "editor_window")]
    async fn probe_editor_window(window: WebviewWindow, drop_tab: bool) -> Response<String> {
        if let Some(target) = window.get_webview_window("editor-1") {
            target.show().unwrap();
            target.set_focus().unwrap();
            let origin = target.inner_position().unwrap();
            let point = Point::new(origin.x + 100, origin.y + 100);
            return target_for_drop(&window, drop_tab, point);
        }
        super::editor_window(window, drop_tab).await
    }

    #[tauri::command]
    fn source_empty(window: WebviewWindow) {
        if let Some(target) = window.get_webview_window("editor-1") {
            let _ = target.eval(
                r#"(() => {
                const tabs = document.querySelectorAll('[data-tab-index]');
                if (tabs.length === 2 && tabs[0].textContent.includes('second.md')
                    && tabs[1].textContent.includes('first.md'))
                    window.__TAURI__.core.invoke('probe_done');
            })()"#,
            );
        }
    }

    #[tauri::command]
    fn probe_done(window: WebviewWindow) {
        window.app_handle().exit(0);
    }

    #[test]
    #[ignore = "requires WebView2 and the bundled desktop UI"]
    fn detach_markdown_tab() {
        let docs = tempfile::tempdir().unwrap();
        let mut ws = crate::Workspace::default();
        for name in ["first.md", "second.md"] {
            let path = docs.path().join(name);
            std::fs::write(&path, name).unwrap();
            ws.select_file(&path).unwrap();
            ws.startup.push(path);
        }
        let app = tauri::Builder::default()
            .any_thread()
            .manage(tempfile::tempdir().unwrap())
            .manage(Mutex::new(ws))
            .invoke_handler(tauri::generate_handler![
                crate::startup_files,
                crate::history::get_history,
                crate::read_file,
                probe_editor_window,
                source_empty,
                probe_done
            ])
            .setup(|app| {
                let main = build_editor(app.handle(), "main")?;
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    for _ in 0..150 {
                        std::thread::sleep(Duration::from_millis(200));
                        let _ = main.eval(
                            r#"(() => {
                            const tabs = document.querySelectorAll('[data-tab-index]');
                            if (window.pending === undefined && tabs.length === 2)
                                window.pending = 2;
                            if (tabs.length && tabs.length === window.pending) {
                                window.pending--;
                                const tab = tabs[tabs.length - 1];
                                const rect = tab.getBoundingClientRect();
                                const fire = (type, y) => tab.dispatchEvent(new PointerEvent(type, {
                                    bubbles: true, isPrimary: true, pointerId: 1,
                                    clientX: rect.left + 10, clientY: y
                                }));
                                fire('pointerdown', rect.top + 10);
                                fire('pointermove', rect.bottom + 100);
                                setTimeout(() => fire('pointerup', rect.bottom + 100), 150);
                            }
                            if (window.pending === 0 && !tabs.length)
                                window.__TAURI__.core.invoke('source_empty');
                        })()"#,
                        );
                    }
                    handle.exit(2);
                });
                Ok(())
            })
            .build(tauri::generate_context!())
            .unwrap();
        assert_eq!(app.run_return(|_, _| {}), 0);
    }
}
