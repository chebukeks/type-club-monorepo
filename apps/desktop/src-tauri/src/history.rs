use crate::{Response, Session, access, files::Workspace};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs, io,
    path::{Path, PathBuf},
};
use tempfile::NamedTempFile;

pub fn persist(path: &Path, value: &impl Serialize) -> io::Result<()> {
    let dir = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    fs::create_dir_all(dir)?;
    let mut tmp = NamedTempFile::new_in(dir)?;
    serde_json::to_writer(&mut tmp, value)?;
    tmp.as_file().sync_all()?;
    tmp.persist(path)?;
    Ok(())
}

#[derive(Clone, Serialize, Deserialize)]
struct Selection {
    path: PathBuf,
    target: PathBuf,
}

impl Selection {
    fn matches(&self, path: &Path, folder: bool) -> bool {
        self.path == path
            && path
                .canonicalize()
                .is_ok_and(|p| p == self.target && if folder { p.is_dir() } else { p.is_file() })
    }
}

#[derive(Default, Clone, Serialize, Deserialize)]
pub struct History {
    last: Option<Selection>,
    files: Vec<Selection>,
    folders: Vec<Selection>,
}

impl History {
    pub fn moved(&mut self, from: &Path, to: &Path, new_path: &Path) -> bool {
        let mut changed = false;
        for item in &mut self.files {
            if let Ok(relative) = item.target.strip_prefix(from) {
                if relative.as_os_str().is_empty() {
                    item.path = new_path.to_owned();
                    item.target = to.to_owned();
                } else {
                    item.path = new_path.join(relative);
                    item.target = to.join(relative);
                }
                changed = true;
            }
        }
        changed
    }

    pub fn load(path: &Path) -> Self {
        let mut history: Self = fs::read(path)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        history.last = history.last.filter(|s| s.matches(&s.path, true));
        history.files.truncate(10);
        history.folders.truncate(10);
        history
    }

    pub fn target(&self, path: &Path, folder: bool) -> Option<PathBuf> {
        if folder {
            self.last
                .iter()
                .chain(&self.folders)
                .find(|s| s.matches(path, true))
        } else {
            self.files.iter().find(|s| s.matches(path, false))
        }
        .map(|s| s.target.clone())
    }

    fn view(&self) -> Value {
        let paths = |items: &[Selection]| items.iter().map(|s| s.path.clone()).collect::<Vec<_>>();
        json!({"lastFolderPath":self.last.as_ref().map(|s| &s.path),
            "recentFiles":paths(&self.files),"recentFolders":paths(&self.folders)})
    }

    fn update(&self, ws: &Workspace, key: &str, value: Value) -> io::Result<Self> {
        let folder = key != "recentFiles";
        let selection = |path: PathBuf| {
            let target = if let Some(saved) = self.target(&path, folder) {
                saved
            } else if folder {
                ws.root(&path).ok()?
            } else {
                ws.document(&path).ok().filter(|p| p.is_file())?
            };
            Some(Selection { path, target })
        };
        let mut next = self.clone();
        match key {
            "lastFolderPath" => {
                let path: Option<PathBuf> = serde_json::from_value(value)?;
                next.last = path
                    .map(|p| selection(p).ok_or(io::ErrorKind::PermissionDenied))
                    .transpose()?;
            }
            "recentFiles" | "recentFolders" => {
                let paths: Vec<PathBuf> = serde_json::from_value(value)?;
                let items = paths.into_iter().filter_map(selection).take(10).collect();
                if folder {
                    next.folders = items
                } else {
                    next.files = items
                }
            }
            _ => return Err(io::ErrorKind::InvalidInput.into()),
        }
        Ok(next)
    }
}

#[tauri::command]
pub fn get_history(state: Session<'_>) -> Response<Value> {
    access(&state, |ws| Ok(ws.history.view()))
}

#[tauri::command]
pub async fn set_history(
    app: tauri::AppHandle,
    state: Session<'_>,
    key: String,
    value: Value,
) -> Response<()> {
    use tauri::Manager;
    let path = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("history.json");
    access(&state, |ws| {
        let next = ws.history.update(ws, &key, value)?;
        persist(&path, &next)?;
        ws.history = next;
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn moves_follow_recent_files_without_overwriting_or_crossing_roots() {
        let dir = tempfile::tempdir().unwrap();
        let mut ws = Workspace::default();
        let root = dir.path().join("notes");
        let folder = root.join("Глава");
        fs::create_dir_all(&folder).unwrap();
        let source = root.join("draft.markdown");
        let dest = folder.join("draft.markdown");
        fs::write(&source, "first").unwrap();
        fs::write(&dest, "other").unwrap();
        ws.select_folder(&root).unwrap();
        ws.history = ws
            .history
            .update(&ws, "recentFiles", json!([source]))
            .unwrap();
        assert!(ws.rename(&source, &dest).is_err());
        assert_eq!(ws.read(&dest).unwrap(), "other");
        assert_eq!(ws.read(&source).unwrap(), "first");
        assert!(ws.rename(&source, &dir.path().join("outside.md")).is_err());
        assert!(ws.rename(&folder, &folder.join("sub")).is_err());
        let moved = folder.join("saved.markdown");
        assert!(ws.rename(&source, &moved).unwrap());
        assert!(!source.exists());
        assert_eq!(ws.history.view()["recentFiles"], json!([moved]));
        let renamed = root.join("renamed");
        assert!(ws.rename(&folder, &renamed).unwrap());
        let note = renamed.join("saved.markdown");
        assert_eq!(ws.history.view()["recentFiles"], json!([note]));
        assert!(ws.write(&note, "edited", Some("first")).unwrap());
        assert_eq!(ws.read(&note).unwrap(), "edited");
    }

    #[test]
    fn restart_remembers_exact_selections_without_granting_neighbors() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("Заметки");
        fs::create_dir(&root).unwrap();
        let note = root.join("тест.md");
        let other = dir.path().join("other.md");
        let path = dir.path().join("history.json");
        fs::write(&note, "text").unwrap();
        fs::write(&other, "private").unwrap();
        let mut ws = Workspace::default();
        ws.select_folder(&root).unwrap();
        assert!(
            ws.history
                .update(&ws, "lastFolderPath", json!(dir.path()))
                .is_err()
        );
        for (key, value) in [
            ("lastFolderPath", json!(root)),
            ("recentFolders", json!([root, dir.path()])),
            ("recentFiles", json!([note, other])),
        ] {
            ws.history = ws.history.update(&ws, key, value).unwrap();
            persist(&path, &ws.history).unwrap();
        }
        let mut restarted = Workspace::default();
        restarted.history = History::load(&path);
        assert_eq!(
            restarted.history.view(),
            json!({
                "lastFolderPath":root,"recentFolders":[root],"recentFiles":[note]
            })
        );
        assert!(restarted.exists(&note));
        assert!(restarted.read(&note).is_err());
        restarted.reopen(&other, false);
        assert!(restarted.read(&other).is_err());
        restarted.reopen(&note, false);
        assert_eq!(restarted.read(&note).unwrap(), "text");
        assert!(restarted.list(&root).is_err());
        restarted.reopen(&root, true);
        assert_eq!(restarted.list(&root).unwrap().len(), 1);
        let cleared = restarted
            .history
            .update(&restarted, "recentFiles", json!([]))
            .unwrap();
        persist(&path, &cleared).unwrap();
        assert_eq!(History::load(&path).view()["recentFiles"], json!([]));
        fs::rename(&root, dir.path().join("renamed")).unwrap();
        assert!(History::load(&path).last.is_none());
    }

    #[test]
    fn rejects_changed_target_and_recovers_from_corrupt_history() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("note.md");
        fs::write(&file, "text").unwrap();
        let mut ws = Workspace::default();
        ws.history.files.push(Selection {
            path: file.clone(),
            target: dir.path().join("other.md"),
        });
        ws.reopen(&file, false);
        assert!(!ws.exists(&file));
        let path = dir.path().join("history.json");
        fs::write(&path, "{").unwrap();
        assert_eq!(History::load(&path).view(), History::default().view());
    }
}
