use crate::{
    Response, Session, access,
    history::{History, persist},
};
use serde_json::{Map, Value};
use std::{
    fs,
    io::{self, Read},
    path::Path,
};
use tauri::Manager;

pub fn portable(app: &tauri::AppHandle) -> bool {
    cfg!(windows) && app.config().identifier == "ru.type-club.desktop.portable"
}

pub fn data_dir(app: &tauri::AppHandle) -> Response<std::path::PathBuf> {
    if portable(app) {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let dir = exe
            .parent()
            .ok_or("Missing application directory")?
            .join("Data");
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        return Ok(dir);
    }
    app.path().app_local_data_dir().map_err(|e| e.to_string())
}

pub fn installer_requested_import(app: &tauri::AppHandle) -> bool {
    #[cfg(windows)]
    if crate::updates::stable(app) {
        return windows_registry::CURRENT_USER
            .open(crate::updates::STABLE_KEY)
            .and_then(|k| k.get_string("ImportElectronVersion"))
            .is_ok_and(|v| v == app.package_info().version.to_string());
    }
    let _ = app;
    false
}

fn read_profile(base: &Path) -> io::Result<Value> {
    const LIMIT: u64 = 8 * 1024 * 1024;
    for name in ["type-club", "TypeClub"] {
        let path = base.join(name).join("config.json");
        let file = match fs::File::open(path) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
            other => other?,
        };
        let mut bytes = Vec::new();
        file.take(LIMIT + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > LIMIT {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let value: Value = serde_json::from_slice(&bytes)?;
        if !value.is_object() {
            return Err(io::ErrorKind::InvalidData.into());
        }
        return Ok(value);
    }
    Err(io::ErrorKind::NotFound.into())
}

// Only preferences used by the desktop UI may cross the IPC boundary.
fn preferences(source: &Value) -> Value {
    let mut out = Map::new();
    for key in [
        "autosave",
        "spellcheck",
        "showStats",
        "typewriterMode",
        "showEmptyFolders",
        "sidebarOpen",
        "tabBarOpen",
        "isPinnedLocalCollapsed",
    ] {
        if source[key].is_boolean() {
            out.insert(key.into(), source[key].clone());
        }
    }
    for (key, choices) in [
        ("theme", &["system", "light", "dark"][..]),
        ("language", &["ru", "en"]),
        ("tocLayoutMode", &["separate", "combined"]),
        ("statsLayoutMode", &["right", "sidebar"]),
        ("focusMode", &["none", "paragraph", "sentence", "lines"]),
        ("editorMode", &["seamless", "raw", "preview"]),
    ] {
        if source[key].as_str().is_some_and(|s| choices.contains(&s)) {
            out.insert(key.into(), source[key].clone());
        }
    }
    for (key, min, max) in [
        ("sidebarWidth", 140., 500.),
        ("textZoom", 50., 200.),
        ("documentZoom", 50., 300.),
    ] {
        if source[key]
            .as_f64()
            .is_some_and(|n| (min..=max).contains(&n))
        {
            out.insert(key.into(), source[key].clone());
        }
    }
    for key in [
        "customThemes",
        "lightThemeId",
        "darkThemeId",
        "spellcheckLanguages",
        "wordLimit",
        "keyboardShortcuts",
        "pinnedLocalPathsByFolder",
        "pinnedLocalPaths",
        "expandedFolders",
    ] {
        if !source[key].is_null() {
            out.insert(key.into(), source[key].clone());
        }
    }
    if let Some(words) = source["customDictionaryWords"].as_array() {
        // Match the spellchecker but retain the first spelling in the settings UI.
        let mut seen = std::collections::HashSet::new();
        let mut unique = Vec::new();
        for word in words.iter().filter_map(Value::as_str) {
            if let Ok(keys) = crate::spelling::rules::normalize_words(vec![word.to_owned()])
                && let Some(key) = keys.into_iter().next()
                && seen.insert(key)
            {
                unique.push(word.trim());
            }
        }
        out.insert("customDictionaryWords".into(), Value::from(unique));
    }
    Value::Object(out)
}

#[tauri::command]
pub async fn import_electron_profile(
    window: tauri::WebviewWindow,
    state: Session<'_>,
    include_history: bool,
) -> Response<Value> {
    if !crate::windows_ui::editor(window.label()) {
        return Err("invalid caller".into());
    }
    let paths = window.app_handle().path();
    #[cfg(not(update_e2e))]
    let base = paths.config_dir().map_err(|e| e.to_string())?;
    #[cfg(update_e2e)]
    let base = std::path::PathBuf::from(env!("TYPECLUB_TEST_PROFILE"));
    let (settings, history) = tauri::async_runtime::spawn_blocking(move || {
        let source = read_profile(&base).map_err(|e| {
            if e.kind() == io::ErrorKind::NotFound {
                "missing"
            } else {
                "invalid"
            }
        })?;
        Ok::<_, String>((
            preferences(&source),
            include_history.then(|| History::from_electron(&source)),
        ))
    })
    .await
    .map_err(|e| e.to_string())??;
    if let Some(history) = history {
        let path = data_dir(window.app_handle())?.join("history.json");
        access(&state, |ws| {
            let mut next = ws.history.clone();
            next.merge(history);
            persist(&path, &next)?;
            ws.history = next;
            Ok(())
        })?;
    }
    Ok(settings)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    #[ignore = "requires an existing Windows Electron profile"]
    fn installed_profile_is_read_only() {
        let base = std::env::var_os("APPDATA").unwrap();
        let base = Path::new(&base);
        let source = read_profile(base).unwrap();
        let prefs = preferences(&source);
        let count = prefs.as_object().unwrap().len();
        assert!(count > 0);
        assert!(prefs.get("token").is_none());
        assert!(prefs.get("recentFiles").is_none());
        assert!(source == read_profile(base).unwrap());
        println!("Migratable preferences: {count}");
    }

    #[test]
    fn only_known_preferences_are_returned() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(
            read_profile(dir.path()).unwrap_err().kind(),
            io::ErrorKind::NotFound
        );
        let folder = dir.path().join("type-club");
        fs::create_dir(&folder).unwrap();
        let config = folder.join("config.json");
        fs::write(&config, "{").unwrap();
        assert!(read_profile(dir.path()).is_err());
        let data = json!({"language":"ru","autosave":false,"sidebarWidth":900,"theme":"invalid","unknown":true,"customDictionaryWords":["  Слово","слово",null,""]});
        fs::write(&config, data.to_string()).unwrap();
        assert_eq!(
            preferences(&read_profile(dir.path()).unwrap()),
            json!({"language":"ru","autosave":false,"customDictionaryWords":["Слово"]})
        );
        assert_eq!(fs::read_to_string(config).unwrap(), data.to_string());
    }
}
