use crate::Response;
use serde::Serialize;
use tauri::{
    Manager, WebviewWindow,
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
};

#[derive(Default, Serialize)]
pub struct Conditions {
    battery: Option<bool>,
    metered: Option<bool>,
    mobile: Option<bool>,
    roaming: Option<bool>,
}

#[tauri::command]
pub fn sync_conditions() -> Conditions {
    #[cfg(windows)]
    {
        use windows::Networking::Connectivity::{NetworkCostType, NetworkInformation};
        use windows::System::Power::{PowerManager, PowerSupplyStatus};
        let profile = NetworkInformation::GetInternetConnectionProfile().ok();
        let cost = profile.as_ref().and_then(|p| p.GetConnectionCost().ok());
        Conditions {
            battery: PowerManager::PowerSupplyStatus()
                .ok()
                .map(|s| s == PowerSupplyStatus::NotPresent),
            mobile: profile.and_then(|p| p.IsWwanConnectionProfile().ok()),
            metered: cost.as_ref().and_then(|c| match c.NetworkCostType().ok()? {
                NetworkCostType::Unknown => None,
                value => Some(value != NetworkCostType::Unrestricted),
            }),
            roaming: cost.and_then(|c| c.Roaming().ok()),
        }
    }
    #[cfg(not(windows))]
    {
        Conditions::default()
    }
}

#[tauri::command]
pub fn sync_startup(enabled: Option<bool>) -> Response<bool> {
    #[cfg(windows)]
    {
        let command = format!(
            "\"{}\"",
            std::env::current_exe()
                .map_err(|e| e.to_string())?
                .display()
        );
        let key = windows_registry::CURRENT_USER
            .create(r"Software\Microsoft\Windows\CurrentVersion\Run")
            .map_err(|e| e.to_string())?;
        let name = "TypeClubDesktop";
        if enabled == Some(true) {
            key.set_string(name, &command).map_err(|e| e.to_string())?;
        } else if enabled == Some(false) && key.get_string(name).ok().is_some() {
            key.remove_value(name).map_err(|e| e.to_string())?;
        }
        Ok(key.get_string(name).ok().as_ref() == Some(&command))
    }
    #[cfg(not(windows))]
    {
        let _ = enabled;
        Err("Startup unsupported".into())
    }
}

pub fn restore(window: &WebviewWindow) {
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
    let _ = window.eval("window.dispatchEvent(new Event('tray-restored'))");
    window.app_handle().remove_tray_by_id("sync");
}

#[tauri::command]
pub fn sync_tray(window: WebviewWindow, open: String, quit: String) -> Response<()> {
    if !crate::windows_ui::editor(window.label()) {
        return Err("Editor window required".into());
    }
    let app = window.app_handle();
    if app.webview_windows().keys().filter(|label| crate::windows_ui::editor(label)).count() > 1 {
        return crate::window_action(window, "destroy").map_err(|e| e.to_string());
    }
    let err = |e: tauri::Error| e.to_string();
    let show = MenuItem::with_id(app, "restore", open, true, None::<&str>).map_err(err)?;
    let exit = MenuItem::with_id(app, "quit", quit, true, None::<&str>).map_err(err)?;
    let menu = Menu::with_items(app, &[&show, &exit]).map_err(err)?;
    let icon = app
        .default_window_icon()
        .ok_or("Missing tray icon")?
        .clone();
    TrayIconBuilder::with_id("sync")
        .icon(icon)
        .tooltip("Type Club")
        .menu(&menu)
        .on_menu_event(|app, event| {
            if let Some(window) = crate::windows_ui::file_target(app) {
                match event.id().as_ref() {
                    "restore" => restore(&window),
                    "quit" => {
                        restore(&window);
                        let _ = window.eval("window.dispatchEvent(new Event('tray-exit'))");
                    }
                    _ => {}
                }
            }
        })
        .build(app)
        .map_err(err)?;
    window.hide().map_err(err)
}
