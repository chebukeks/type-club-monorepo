use crate::Response;
use reqwest::{Client, Method, Url, redirect::Policy};
use std::time::Duration;
use tauri::ipc::{InvokeBody, Request};

pub fn client() -> reqwest::Result<Client> {
    // Use the same TLS provider as tauri-plugin-updater, even before its first check.
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    Client::builder()
        .https_only(true)
        .redirect(Policy::none())
        .timeout(Duration::from_secs(60))
        .build()
}

fn endpoint(input: &str) -> Response<Url> {
    Url::parse(input)
        .ok()
        .filter(|url| {
            url.as_str().starts_with("https://type-club.ru/api/")
                && !url.path().to_ascii_lowercase().contains("%2f")
                && !url.path().to_ascii_lowercase().contains("%5c")
        })
        .ok_or_else(|| "Invalid Type Club endpoint".into())
}

#[derive(serde::Serialize)]
pub struct Reply {
    status: u16,
    text: String,
}

#[tauri::command]
pub async fn api_request(
    window: tauri::WebviewWindow,
    client: tauri::State<'_, Client>,
    request: Request<'_>,
) -> Response<Reply> {
    if !crate::windows_ui::editor(window.label()) {
        return Err("Invalid API caller".into());
    }
    let header = |key: &str| {
        request
            .headers()
            .get(key)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
    };
    let url = endpoint(header("x-tc-url"))?;
    #[cfg(all(test, any(windows, target_os = "linux")))]
    let url = {
        use tauri::Manager;
        if let Some(port) = window.try_state::<tests::LoopbackPort>() {
            let mut local = url;
            local.set_scheme("http").unwrap();
            local.set_host(Some("127.0.0.1")).unwrap();
            local.set_port(Some(port.0)).unwrap();
            local
        } else {
            url
        }
    };
    let method = match header("x-tc-method") {
        "GET" => Method::GET,
        "POST" => Method::POST,
        "PATCH" => Method::PATCH,
        "DELETE" => Method::DELETE,
        _ => return Err("Invalid API method".into()),
    };
    let mut call = client
        .request(method, url)
        .header("X-TypeClub-Client", "desktop");
    if let Some(token) = header("x-tc-auth").strip_prefix("Bearer ") {
        call = call.bearer_auth(token);
    }
    let mime = header("x-tc-mime");
    if mime == "application/json" || mime.starts_with("multipart/form-data; boundary=") {
        call = call.header("Content-Type", mime);
    }
    if let InvokeBody::Raw(body) = request.body()
        && !body.is_empty()
    {
        call = call.body(body.clone());
    }
    let res = call.send().await.map_err(|e| e.without_url().to_string())?;
    let status = res.status().as_u16();
    let text = res.text().await.map_err(|e| e.without_url().to_string())?;
    Ok(Reply { status, text })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(any(windows, target_os = "linux"))]
    #[test]
    #[ignore = "requires desktop WebView, built UI and production API; no credentials"]
    fn anonymous_webview_request() {
        let result = webview_probe(
            None,
            r#"
            window.addEventListener('DOMContentLoaded', async () => {
              try {
                const reply = await window.__TAURI__.core.invoke('api_request',
                  new Uint8Array(), {headers: {
                    'x-tc-url': 'https://type-club.ru/api/auth/me',
                    'x-tc-method': 'GET', 'x-tc-auth': '', 'x-tc-mime': ''
                  }});
                document.title = 'probe-' + reply.status;
              } catch { document.title = 'probe-error'; }
            });
        "#,
        );
        assert!(
            matches!(result.as_str(), "probe-401" | "probe-403"),
            "{result}"
        );
    }

    #[cfg(any(windows, target_os = "linux"))]
    pub(super) struct LoopbackPort(pub u16);

    #[cfg(any(windows, target_os = "linux"))]
    #[test]
    #[ignore = "run via rust/online/run.py with a disposable backend"]
    fn desktop_online_workflow() {
        let port = std::env::var("TC_TEST_API_PORT").unwrap().parse().unwrap();
        let script = std::fs::read_to_string(std::env::var_os("TC_TEST_BUNDLE").unwrap()).unwrap();
        let result = webview_probe(Some(port), &script);
        assert_eq!(result, "probe-ok");
    }

    #[cfg(any(windows, target_os = "linux"))]
    #[test]
    #[ignore = "requires a system WebView and the bundled desktop UI"]
    fn workspace_and_image_ipc() {
        let result = webview_probe(None, r#"
          window.addEventListener('DOMContentLoaded', async () => {
            try {
              const invoke = window.__TAURI__.core.invoke
              const root = window.probeFolder
              const level = await invoke('read_branch', { root, relative: '', recursive: false })
              const child = await invoke('read_branch', { root, relative: 'personal', recursive: true })
              if (level.some(entry => entry.parent !== 0) || child[0]?.name !== 'skip.md') throw Error('tree')
              const args = { filePath: root + '/INTRO.MD', fileUrl: window.probeImage }
              const info = await invoke('inspect_sync_image', args)
              const uri = await invoke('read_sync_image', args)
              if (uri !== 'data:image/png;base64,iVBORw0KGgo=' || info.size !== 8 ||
                  info.digest !== '4c4b6a3be1314ab86138bef4314dde022e600960d8689a2c8f8631802d20dab6') throw Error('image')
              document.title = 'probe-ok'
            } catch (error) { document.title = 'probe-' + String(error) }
          })
        "#);
        assert_eq!(result, "probe-ok");
    }

    #[cfg(any(windows, target_os = "linux"))]
    fn webview_probe(port: Option<u16>, script: &str) -> String {
        use tauri::{WebviewUrl, WebviewWindowBuilder};
        let profile = tempfile::tempdir().unwrap();
        let data_directory = profile.path().to_owned();
        let (sender, receiver) = std::sync::mpsc::channel();
        let mut ctx = tauri::generate_context!();
        ctx.config_mut().app.windows.clear();
        let docs = tempfile::tempdir().unwrap();
        let root = docs.path();
        for dir in [".git", ".hidden", "node_modules", "empty", "personal"] {
            std::fs::create_dir(root.join(dir)).unwrap();
        }
        std::fs::write(root.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        for name in [".hidden/skip.md", "node_modules/skip.md", "personal/skip.md", "code.ts"] {
            std::fs::write(root.join(name), "ignored").unwrap();
        }
        std::fs::write(root.join("INTRO.MD"), "intro").unwrap();
        std::fs::write(root.join("guide.markdown"), "guide").unwrap();
        let mut workspace = crate::files::Workspace::default();
        workspace.select_folder(root).unwrap();
        let image = root.join("image.png");
        std::fs::write(&image, b"\x89PNG\r\n\x1a\n").unwrap();
        let image_url = tauri::Url::from_file_path(image).unwrap();
        let script = format!("window.probeFolder = {}; window.probeImage = {};\n{}",
            serde_json::to_string(root).unwrap(), serde_json::to_string(image_url.as_str()).unwrap(), script);
        let builder = tauri::Builder::default().any_thread();
        let builder = if let Some(port) = port {
            let _ = client().unwrap();
            builder.manage(LoopbackPort(port)).manage(
                Client::builder()
                    .no_proxy()
                    .redirect(Policy::none())
                    .timeout(Duration::from_secs(8))
                    .build()
                    .unwrap(),
            )
        } else {
            builder.manage(client().unwrap())
        };
        let app = builder
            .manage(std::sync::Mutex::new(workspace))
            .invoke_handler(tauri::generate_handler![
                api_request, crate::read_dir, crate::read_branch, crate::read_file, crate::write_file,
                crate::media::inspect_sync_image, crate::media::read_sync_image,
                crate::project_sync::sync_root, crate::project_sync::sync_sizes,
                crate::background::sync_conditions,
                crate::project_sync::sync_create,
            ])
            .setup(move |app| {
                let handle = app.handle().clone();
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("print.html".into()))
                    // Serve a blank test document at the app origin. The PDF
                    // renderer intentionally disallows WebSocket connections.
                    .on_web_resource_request(|request, response| {
                        if request.uri().path() == "/print.html" {
                            let body = b"<!doctype html><meta charset=utf-8><body></body>";
                            response.headers_mut().remove("content-length");
                            *response.body_mut() = std::borrow::Cow::Owned(body.to_vec());
                        }
                    })
                    .data_directory(data_directory)
                    .visible(false)
                    .initialization_script(script)
                    .on_document_title_changed(move |_, title| {
                        if title.starts_with("probe-") {
                            let _ = sender.send(title);
                            handle.exit(0);
                        }
                    })
                    .build()?;
                let timeout = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(30));
                    timeout.exit(2);
                });
                Ok(())
            })
            .build(ctx)
            .unwrap();
        assert_eq!(app.run_return(|_, _| {}), 0);
        receiver.try_recv().unwrap()
    }

    #[test]
    #[ignore = "requires access to the production API, sends no credentials"]
    fn anonymous_session_reaches_server() {
        tauri::async_runtime::block_on(async {
            let response = client()
                .unwrap()
                .get(endpoint("https://type-club.ru/api/auth/me").unwrap())
                .header("X-TypeClub-Client", "desktop")
                .send()
                .await
                .unwrap();
            assert!(
                matches!(response.status().as_u16(), 401 | 403),
                "{}",
                response.status()
            );
        });
    }

    #[test]
    fn only_production_api_is_allowed() {
        assert!(endpoint("https://type-club.ru/api/articles?page=2").is_ok());
        for bad in [
            "http://type-club.ru/api/auth/login",
            "https://type-club.ru@example.com/api/",
            "https://type-club.ru/api/../other",
            "https://type-club.ru/api/%2e%2e/site",
            "https://type-club.ru/api/a%2fb",
            "https://example.com/api/",
        ] {
            assert!(endpoint(bad).is_err());
        }
    }
}
