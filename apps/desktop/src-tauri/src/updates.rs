use crate::Response;
use serde_json::{Value, json};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State, Url};
use tauri_plugin_updater::{Update, UpdaterExt};

const CHANNEL: &str = "https://type-club.ru/downloads/preview/";
// Only the isolated installer test is compiled with --cfg update_e2e.
// Neither the server nor the installation identity is configurable at runtime.
#[cfg(not(update_e2e))]
mod distribution {
    pub const ID: &str = "ru.type-club.desktop.stable";
    pub const DOWNLOADS: &str = "https://type-club.ru/downloads/";
    #[cfg(windows)]
    pub const KEY: &str = r"Software\1830f870-ac54-59b7-a1cd-2806c4bc501f";
}

#[cfg(update_e2e)]
mod distribution {
    pub const ID: &str = env!("TYPECLUB_TEST_ID");
    pub const DOWNLOADS: &str = concat!(
        "http://127.0.0.1:",
        env!("TYPECLUB_TEST_PORT"),
        "/downloads/"
    );
    pub const KEY: &str = concat!(r"Software\", env!("TYPECLUB_TEST_GUID"));
}

#[cfg(windows)]
pub use distribution::KEY as STABLE_KEY;

pub fn stable(app: &AppHandle) -> bool {
    app.config().identifier == distribution::ID
}

fn endpoint(app: &AppHandle) -> Url {
    let url = if stable(app) {
        format!("{}rust/latest.json", distribution::DOWNLOADS)
    } else {
        format!("{CHANNEL}latest.json")
    };
    Url::parse(&url).unwrap()
}

#[derive(Default)]
pub struct Pending {
    offer: Mutex<Option<Update>>,
    verified: Mutex<Option<(Update, Vec<u8>)>>,
}

fn valid_package(url: &Url, version: &str, stable: bool) -> bool {
    if stable {
        url.as_str() == format!("{}TypeClub-Windows-{version}.exe", distribution::DOWNLOADS)
    } else {
        url.as_str() == format!("{CHANNEL}TypeClubPreview-{version}-x64-setup.exe")
    }
}

#[tauri::command]
pub async fn check_update(app: AppHandle, state: State<'_, Pending>) -> Response<Value> {
    let updater = app
        .updater_builder()
        .endpoints(vec![endpoint(&app)])
        .and_then(|b| b.timeout(Duration::from_secs(15)).build())
        .map_err(|e| e.to_string())?;
    let offer = updater.check().await.map_err(|e| e.to_string())?;
    let current = app.package_info().version.to_string();
    let info = match offer.as_ref() {
        None => json!({"currentVersion":current,"latestVersion":current,"updateAvailable":false}),
        Some(update) => {
            if !valid_package(&update.download_url, &update.version, stable(&app))
                || update.signature.is_empty()
            {
                return Err("Invalid update package".into());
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

#[cfg(windows)]
fn install_scope(dir: &str, user: Option<&str>, machine: Option<&str>) -> Response<&'static str> {
    let matches = |value: &str| !dir.is_empty() && value.eq_ignore_ascii_case(dir);
    match (user.is_some_and(matches), machine.is_some_and(matches)) {
        (true, false) => Ok("/CurrentUser"),
        (false, true) => Ok("/AllUsers"),
        _ => Err("UNKNOWN_INSTALL_SCOPE".into()),
    }
}

#[cfg(windows)]
fn running_scope(app: &AppHandle) -> Response<&'static str> {
    // Same keys as RestorePreviousInstallLocation in the NSIS template.
    // Never infer privileges from Program Files or a path sent by the renderer.
    let (key, value) = if stable(app) {
        (STABLE_KEY, "InstallLocation")
    } else {
        (r"Software\type-club\Type Club Preview", "")
    };
    let location = |hive: &windows_registry::Key| hive.open(key).ok()?.get_string(value).ok();
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let dir = dunce::simplified(&exe)
        .parent()
        .and_then(|p| p.to_str())
        .ok_or("UNKNOWN_INSTALL_SCOPE")?;
    install_scope(
        dir,
        location(windows_registry::CURRENT_USER).as_deref(),
        location(windows_registry::LOCAL_MACHINE).as_deref(),
    )
}

#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    state: State<'_, Pending>,
    version: String,
) -> Response<()> {
    #[cfg(windows)]
    let scope = running_scope(&app)?;
    let (update, bytes) = state
        .verified
        .lock()
        .unwrap()
        .take_if(|(u, _)| u.version == version)
        .ok_or("Missing verified update")?;
    #[cfg(windows)]
    let update = scoped_update(&app, update.raw_json, scope)?;
    #[cfg(not(windows))]
    let _ = app;
    update.install(bytes).map_err(|e| e.to_string())
}

#[cfg(windows)]
fn scoped_update(app: &AppHandle, manifest: serde_json::Value, scope: &str) -> Response<Update> {
    // Supply /R explicitly so the plugin doesn't replay the original command
    // line or append the scope flag to the restarted application's /ARGS.
    app.updater_builder()
        .endpoints(vec![endpoint(app)])
        .and_then(|b| {
            let b = b.restart_after_install(false);
            if stable(app) {
                b.installer_args(["--updated", "--force-run"])
                    .installer_arg(scope.to_ascii_lowercase())
                    .build()
            } else {
                b.installer_args([scope, "/R"]).build()
            }
        })
        .and_then(|u| u.restore_update(manifest))
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Update expired".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn update_targets_the_running_copy_even_if_both_are_installed() {
        let user = Some(r"D:\User Apps\Preview");
        let machine = Some(r"E:\All Apps\Preview");
        assert_eq!(
            install_scope(r"d:\User Apps\Preview", user, machine).unwrap(),
            "/CurrentUser"
        );
        assert_eq!(
            install_scope(r"E:\All Apps\Preview", user, machine).unwrap(),
            "/AllUsers"
        );
        assert!(install_scope(r"D:\Other", user, machine).is_err());
        assert!(install_scope(r"D:\User Apps\Preview", user, user).is_err());
    }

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
            assert!(valid_package(&offer.download_url, version, false));
            // Only the test redirects the approved package to a local fixture.
            offer.download_url = Url::parse(&format!("{base}/installer")).unwrap();
            let received = offer.download(|_, _| {}, || {}).await.unwrap();
            assert_eq!(received.len(), bytes.len());
            assert!(received == bytes);
            #[cfg(windows)]
            for scope in ["/CurrentUser", "/AllUsers"] {
                scoped_update(app.handle(), offer.raw_json.clone(), scope)
                    .unwrap()
                    .verify(&received)
                    .unwrap();
            }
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
        let exe = Url::parse("https://type-club.ru/downloads/TypeClub-Windows-0.2.0.exe").unwrap();
        assert!(valid_package(&exe, "0.2.0", true));
        assert!(!valid_package(&exe, "0.2.0", false));
        assert!(!valid_package(&Url::parse(&good).unwrap(), "0.2.0", true));
        assert!(valid_package(&Url::parse(&good).unwrap(), "0.2.0", false));
        for bad in [
            good.replace("https:", "http:"),
            good.replace("0.2.0", "0.1.0"),
            good.replace("type-club.ru", "example.com"),
            format!("{CHANNEL}TypeClub-Windows-0.2.0.exe"),
        ] {
            assert!(!valid_package(&Url::parse(&bad).unwrap(), "0.2.0", false));
        }
    }
}
