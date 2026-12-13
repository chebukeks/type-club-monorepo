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
    if window.label() != "main" {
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

    #[cfg(windows)]
    #[test]
    #[ignore = "requires WebView2, built UI and production API; no credentials"]
    fn anonymous_webview_request() {
        use tauri::{WebviewUrl, WebviewWindowBuilder};
        let profile = tempfile::tempdir().unwrap();
        let data_directory = profile.path().to_owned();
        let (sender, receiver) = std::sync::mpsc::channel();
        let mut ctx = tauri::generate_context!();
        ctx.config_mut().app.windows.clear();
        let app = tauri::Builder::default()
            .any_thread()
            .manage(client().unwrap())
            .invoke_handler(tauri::generate_handler![api_request])
            .setup(move |app| {
                let handle = app.handle().clone();
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("print.html".into()))
                    .data_directory(data_directory)
                    .visible(false)
                    .initialization_script(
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
                    )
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
        let result = receiver.try_recv().unwrap();
        assert!(
            matches!(result.as_str(), "probe-401" | "probe-403"),
            "{result}"
        );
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
