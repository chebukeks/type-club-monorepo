use crate::Response;
use serde_json::{Value, json};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State, Url};
use tauri_plugin_updater::{Update, UpdaterExt};

const CHANNEL: &str = "https://type-club.ru/downloads/preview/";
#[derive(Default)]
pub struct Pending {
    offer: Mutex<Option<Update>>,
    verified: Mutex<Option<(Update, Vec<u8>)>>,
}

fn valid_package(url: &Url, version: &str) -> bool {
    url.as_str() == format!("{CHANNEL}TypeClubPreview-{version}-x64-setup.exe")
}

#[tauri::command]
pub async fn check_update(app: AppHandle, state: State<'_, Pending>) -> Response<Value> {
    let updater = app
        .updater_builder()
        .endpoints(vec![Url::parse(&format!("{CHANNEL}latest.json")).unwrap()])
        .and_then(|b| b.timeout(Duration::from_secs(15)).build())
        .map_err(|e| e.to_string())?;
    let offer = updater.check().await.map_err(|e| e.to_string())?;
    let current = env!("CARGO_PKG_VERSION");
    let info = match offer.as_ref() {
        None => json!({"currentVersion":current,"latestVersion":current,"updateAvailable":false}),
        Some(update) => {
            if !valid_package(&update.download_url, &update.version) || update.signature.is_empty()
            {
                return Err("Invalid Preview package".into());
            }
            json!({"currentVersion":current,"latestVersion":update.version,"updateAvailable":true,
                "installType":"installer","downloadUrl":update.download_url.as_str(),
                "fileInfo":{"file":update.version,"size":update.raw_json["size"].as_u64().unwrap_or(0)},
                "releaseNotes":update.body.as_deref().unwrap_or("").lines().collect::<Vec<_>>()})
        }
    };
    *state.offer.lock().unwrap() = offer;
    Ok(info)
}

#[tauri::command]
pub async fn download_update(
    app: AppHandle,
    state: State<'_, Pending>,
    version: String,
) -> Response<String> {
    let update = state
        .offer
        .lock()
        .unwrap()
        .clone()
        .filter(|u| u.version == version)
        .ok_or("Update expired")?;
    let mut downloaded = 0u64;
    let mut last = None;
    let bytes = update
        .download(
            |size, total| {
                downloaded += size as u64;
                let total = total.unwrap_or_default();
                let percent = (100 * downloaded).checked_div(total).unwrap_or(0).min(100);
                if last != Some(percent) {
                    let _ = app.emit_to(
                        "main",
                        "preview-progress",
                        json!({"bytesDownloaded":downloaded,"totalBytes":total,"percent":percent}),
                    );
                    last = Some(percent);
                }
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())?;
    // The updater verifies the signature before returning. Never accept a path from JS.
    *state.verified.lock().unwrap() = Some((update, bytes));
    Ok(version)
}

#[tauri::command]
pub async fn install_update(state: State<'_, Pending>, version: String) -> Response<()> {
    let (update, bytes) = state
        .verified
        .lock()
        .unwrap()
        .take_if(|(u, _)| u.version == version)
        .ok_or("Missing verified update")?;
    update.install(bytes).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(all(windows, debug_assertions))]
    #[test]
    #[ignore = "requires a signed local Preview bundle and loopback networking"]
    fn signed_preview_download() {
        use std::io::{BufRead, BufReader, Write};
        use std::net::TcpListener;

        let mut context = tauri::generate_context!();
        context.config_mut().app.windows.clear();
        context.package_info_mut().version = "0.1.2".parse().unwrap();
        let app = tauri::Builder::default()
            .any_thread()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(context)
            .unwrap();
        let dir = std::path::Path::new("target/release/preview");
        let manifest = std::fs::read(dir.join("latest.json")).unwrap();
        let version = env!("CARGO_PKG_VERSION");
        let bytes =
            std::fs::read(dir.join(format!("TypeClubPreview-{version}-x64-setup.exe"))).unwrap();
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", server.local_addr().unwrap());
        let mut package = bytes.clone();
        let worker = std::thread::spawn(move || {
            for path in ["/latest.json", "/installer", "/altered"] {
                let (mut socket, _) = server.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(10)))
                    .unwrap();
                let mut lines = BufReader::new(&socket).lines();
                assert_eq!(
                    lines.next().unwrap().unwrap(),
                    format!("GET {path} HTTP/1.1")
                );
                for line in lines {
                    if line.unwrap().is_empty() {
                        break;
                    }
                }
                if path == "/altered" {
                    package[0] ^= 1;
                }
                let body = if path == "/latest.json" {
                    &manifest
                } else {
                    &package
                };
                write!(
                    socket,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                )
                .unwrap();
                socket.write_all(body).unwrap();
            }
        });
        tauri::async_runtime::block_on(async {
            let updater = app
                .handle()
                .updater_builder()
                .endpoints(vec![Url::parse(&format!("{base}/latest.json")).unwrap()])
                .unwrap()
                .no_proxy()
                .timeout(Duration::from_secs(15))
                .build()
                .unwrap();
            let mut offer = updater
                .check()
                .await
                .unwrap()
                .expect("expected newer Preview");
            assert_eq!(offer.version, version);
            assert!(valid_package(&offer.download_url, version));
            // Only the test redirects the approved package to a local fixture.
            offer.download_url = Url::parse(&format!("{base}/installer")).unwrap();
            let received = offer.download(|_, _| {}, || {}).await.unwrap();
            assert_eq!(received.len(), bytes.len());
            assert!(received == bytes);
            offer.download_url = Url::parse(&format!("{base}/altered")).unwrap();
            let failure = offer.download(|_, _| {}, || {}).await.unwrap_err();
            assert!(
                failure.to_string().to_lowercase().contains("signature"),
                "{failure}"
            );
        });
        worker.join().unwrap();
    }

    #[test]
    fn only_exact_preview_artifact_is_accepted() {
        let good = format!("{CHANNEL}TypeClubPreview-0.2.0-x64-setup.exe");
        assert!(valid_package(&Url::parse(&good).unwrap(), "0.2.0"));
        for bad in [
            good.replace("https:", "http:"),
            good.replace("0.2.0", "0.1.0"),
            good.replace("type-club.ru", "example.com"),
            format!("{CHANNEL}TypeClub-Windows-0.2.0.exe"),
        ] {
            assert!(!valid_package(&Url::parse(&bad).unwrap(), "0.2.0"));
        }
    }
}
