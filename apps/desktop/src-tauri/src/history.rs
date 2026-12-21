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
    pub fn from_electron(source: &Value) -> Self {
        fn selection(value: &Value, folder: bool) -> Option<Selection> {
            let path = PathBuf::from(value.as_str()?);
            path.parent()?;
            #[cfg(windows)]
            if !matches!(path.components().next(), Some(std::path::Component::Prefix(p))
                if matches!(p.kind(), std::path::Prefix::Disk(_)))
            {
                return None;
            }
            let target = crate::files::resolved(&path).ok()?;
            if target.parent().is_none()
                || if folder {
                    !target.is_dir()
                } else {
                    !crate::files::markdown(&target) || !target.is_file()
                }
            {
                return None;
            }
            Some(Selection { path, target })
        }
        let recent = |key: &str, folder| {
            source[key]
                .as_array()
                .into_iter()
                .flatten()
                .take(32)
                .filter_map(|v| selection(v, folder))
                .collect()
        };
        Self {
            last: selection(&source["lastFolderPath"], true),
            files: recent("recentFiles", false),
            folders: recent("recentFolders", true),
        }
    }

    pub fn merge(&mut self, other: Self) {
        self.last = self.last.take().or(other.last);
        for (items, incoming) in [
            (&mut self.files, other.files),
            (&mut self.folders, other.folders),
        ] {
            for item in incoming {
                if items.len() >= 10 {
                    break;
                }
                if !items.iter().any(|old| old.target == item.target) {
                    items.push(item);
                }
            }
        }
    }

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

// A pinned document remains usable after it leaves the ten recent selections.
// The renderer cannot grant a new path or expand an exact file to its parent.
#[tauri::command]
pub async fn sync_grant(
    app: tauri::AppHandle,
    state: Session<'_>,
    id: String,
    file_path: Option<PathBuf>,
    remember: bool,
    directory: Option<bool>,
) -> Response<()> {
    let folder = directory.unwrap_or(false);
    if id.len() != 36 || !id.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-') {
        return Err("Invalid binding".into());
    }
    let grant = crate::profile::data_dir(&app)?.join("connections").join(format!("{id}.json"));
    access(&state, |ws| {
        let Some(path) = file_path else {
            return match fs::remove_file(grant) {
                Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
                result => result,
            };
        };
        if remember {
            let target = if folder { ws.root(&path)? } else { ws.document(&path)? };
            if target.is_dir() != folder {
                return Err(io::ErrorKind::NotFound.into());
            }
            return persist(&grant, &Selection { path, target });
        }
        let selection: Selection = serde_json::from_slice(&fs::read(grant)?)?;
        if !selection.matches(&path, folder) || crate::files::resolved(&path)? != selection.target {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        if folder { ws.select_folder(&path) } else { ws.select_file(&path) }
    })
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
    let path = crate::profile::data_dir(&app)?.join("history.json");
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
    fn import_keeps_preview_first_and_only_remembers_existing_selections() {
        let dir = tempfile::tempdir().unwrap();
        let root = dunce::simplified(dir.path());
        let note = root.join("note.md");
        let data = root.join("private.json");
        let folder = root.join("folder");
        fs::create_dir(&folder).unwrap();
        fs::write(&note, "note").unwrap();
        fs::write(&data, "{}").unwrap();
        let mut ws = Workspace::default();
        ws.history
            .merge(History::from_electron(&json!({"lastFolderPath":folder})));
        let source = json!({"recentFiles":[data,note,note,root.join("missing.md"),"relative.md"],
            "lastFolderPath":root, "recentFolders":[root,root]});
        for _ in 0..2 {
            ws.history.merge(History::from_electron(&source));
        }
        assert_eq!(
            ws.history.view(),
            json!({"lastFolderPath":folder,"recentFiles":[note],"recentFolders":[root]})
        );
        assert!(ws.document(&note).is_err());
        ws.reopen(&note, false);
        assert!(ws.document(&note).is_ok());
        assert!(ws.root(root).is_err());
    }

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
