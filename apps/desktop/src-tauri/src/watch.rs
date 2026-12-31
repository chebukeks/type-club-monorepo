use crate::files::{Workspace, rules};
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher, event::ModifyKind};
use serde::Serialize;
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};

#[derive(Default, Debug, Clone, Serialize)]
pub struct Change {
    tree: bool,
    paths: Vec<PathBuf>,
    files: Vec<PathBuf>,
}

#[derive(Default)]
struct Targets {
    root: Option<PathBuf>,
    // Keep the original spelling for the editor's exact path comparison.
    files: Vec<(PathBuf, PathBuf)>,
}

impl Targets {
    fn filter(&self, event: notify::Result<Event>) -> Change {
        let Ok(event) = event else { return self.all() };
        if event.need_rescan() || event.paths.is_empty() {
            return self.all();
        }
        if event.kind.is_access() {
            return Change::default();
        }
        let structural = matches!(
            event.kind,
            EventKind::Create(_)
                | EventKind::Remove(_)
                | EventKind::Modify(ModifyKind::Name(_))
                | EventKind::Any
                | EventKind::Other
        );
        let mut paths = Vec::new();
        if structural && let Some(root) = &self.root {
            for path in &event.paths {
                if let Ok(relative) = path.strip_prefix(root) {
                    if relative.as_os_str().is_empty() {
                        return self.all();
                    }
                    if rules::refresh_tree("rename".into(), relative.to_string_lossy().into_owned())
                        .unwrap_or(true)
                    {
                        paths.push(relative.to_owned());
                    }
                }
            }
        }
        let files = self
            .files
            .iter()
            .filter(|(target, _)| {
                event.paths.iter().any(|path| {
                    path.parent() == target.parent()
                        && rules::matches_file(
                            target
                                .file_name()
                                .unwrap_or_default()
                                .to_string_lossy()
                                .into_owned(),
                            path.file_name()
                                .unwrap_or_default()
                                .to_string_lossy()
                                .into_owned(),
                            cfg!(windows),
                        )
                        .unwrap_or(true)
                })
            })
            .map(|(_, original)| original.clone())
            .collect();
        Change { tree: !paths.is_empty(), paths, files }
    }

    fn all(&self) -> Change {
        Change {
            tree: self.root.is_some(),
            paths: vec![],
            files: self.files.iter().map(|(_, file)| file.clone()).collect(),
        }
    }
}

pub struct Subscription {
    _watcher: RecommendedWatcher,
    dirs: HashSet<PathBuf>,
    targets: Arc<RwLock<Targets>>,
}

pub fn update(
    current: &mut Option<Subscription>,
    ws: &Workspace,
    folder: Option<PathBuf>,
    files: Vec<PathBuf>,
    send: impl Fn(Change) + Send + 'static,
) -> std::io::Result<()> {
    // A folder may disappear while an unrelated document remains open.
    let existing = |result: std::io::Result<PathBuf>| match result {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        other => Some(other),
    };
    let root = folder
        .as_deref()
        .and_then(|path| existing(ws.root(path)))
        .transpose()?;
    let files = files
        .into_iter()
        .filter_map(|file| {
            existing(ws.document(&file)).map(|result| result.map(|path| (path, file)))
        })
        .collect::<std::io::Result<Vec<_>>>()?;
    let dirs: HashSet<_> = files
        .iter()
        .filter_map(|(path, _)| path.parent())
        .filter(|dir| !root.as_ref().is_some_and(|r| dir.starts_with(r)))
        .map(PathBuf::from)
        .collect();
    if root.is_none() && dirs.is_empty() {
        *current = None;
        return Ok(());
    }
    // Inside the same recursive root, changing tabs only changes the filter.
    if let Some(active) = current.as_ref()
        && active.dirs == dirs
        && let Ok(mut targets) = active.targets.write()
        && targets.root == root
    {
        targets.files = files;
        return Ok(());
    }
    let targets = Arc::new(RwLock::new(Targets {
        root: root.clone(),
        files,
    }));
    let filter = targets.clone();
    let mut watcher = notify::recommended_watcher(move |event| {
        let Ok(targets) = filter.read() else { return };
        let change = targets.filter(event);
        drop(targets);
        if change.tree || !change.files.is_empty() {
            send(change);
        }
    })
    .map_err(std::io::Error::other)?;
    if let Some(root) = root {
        watcher
            .watch(&root, RecursiveMode::Recursive)
            .map_err(std::io::Error::other)?;
    }
    for dir in &dirs {
        watcher
            .watch(dir, RecursiveMode::NonRecursive)
            .map_err(std::io::Error::other)?;
    }
    *current = Some(Subscription {
        _watcher: watcher,
        dirs,
        targets,
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, sync::mpsc, time::Duration};

    fn subscribe(
        ws: &Workspace,
        folder: Option<PathBuf>,
        files: Vec<PathBuf>,
        send: impl Fn(Change) + Send + 'static,
    ) -> std::io::Result<Option<Subscription>> {
        let mut current = None;
        update(&mut current, ws, folder, files, send)?;
        Ok(current)
    }

    #[test]
    fn changes_the_filter_without_restarting_the_folder_watch() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_owned();
        let file = root.join("note.md");
        fs::write(&file, "old").unwrap();
        let mut ws = Workspace::default();
        ws.select_folder(&root).unwrap();
        let mut active = subscribe(&ws, Some(root.clone()), vec![], |_| {}).unwrap();
        let filter = active.as_ref().unwrap().targets.clone();
        for paths in [vec![file.clone()], vec![]] {
            update(&mut active, &ws, Some(root.clone()), paths.clone(), |_| {}).unwrap();
            assert!(Arc::ptr_eq(&filter, &active.as_ref().unwrap().targets));
            let event = Event::new(EventKind::Modify(ModifyKind::Any))
                .add_path(file.canonicalize().unwrap());
            assert_eq!(filter.read().unwrap().filter(Ok(event)).files, paths);
        }
        update(&mut active, &ws, None, vec![], |_| {}).unwrap();
        assert!(active.is_none());
    }

    #[test]
    fn edits_refresh_only_the_document_and_hidden_creations_are_ignored() {
        let root = PathBuf::from("notes");
        let file = root.join("note.md");
        let targets = Targets {
            root: Some(root.clone()),
            files: vec![(file.clone(), file.clone())],
        };
        let edit = Event::new(EventKind::Modify(ModifyKind::Any)).add_path(file.clone());
        let change = targets.filter(Ok(edit));
        assert!(!change.tree);
        assert_eq!(change.files, vec![file]);
        let hidden = Event::new(EventKind::Create(notify::event::CreateKind::File))
            .add_path(root.join(".tmp"));
        assert!(!targets.filter(Ok(hidden)).tree);
        let rename = Event::new(EventKind::Modify(ModifyKind::Name(notify::event::RenameMode::Both)))
            .add_path(root.join("one/a.md")).add_path(root.join("two/b.md"));
        let moved = targets.filter(Ok(rename));
        assert_eq!(moved.paths, vec![PathBuf::from("one/a.md"), PathBuf::from("two/b.md")]);
        assert!(targets.all().paths.is_empty());
        assert!(targets.all().tree);
    }

    #[test]
    fn watches_nested_file_and_detects_replacement() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_owned();
        fs::create_dir(root.join("sub")).unwrap();
        let file = root.join("sub/Ёж.md");
        fs::write(&file, "old").unwrap();
        let mut ws = Workspace::default();
        ws.select_folder(&root).unwrap();
        let (tx, rx) = mpsc::channel();
        let _watch = subscribe(&ws, Some(root), vec![file.clone()], move |change| {
            let _ = tx.send(change);
        })
        .unwrap();
        fs::remove_file(&file).unwrap();
        fs::write(&file, "new").unwrap();
        let mut tree = false;
        let mut document = false;
        while !(tree && document) {
            let change = rx.recv_timeout(Duration::from_secs(5)).unwrap();
            tree |= change.tree;
            document |= change.files.contains(&file);
        }
    }

    #[test]
    fn single_document_does_not_grant_directory_watch() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("note.md");
        let mut ws = Workspace::default();
        ws.select_file(&file).unwrap();
        assert!(subscribe(&ws, Some(dir.path().into()), vec![], |_| {}).is_err());
        assert!(subscribe(&ws, None, vec![dir.path().join("other.md")], |_| {}).is_err());
        let (tx, rx) = mpsc::channel();
        let _watch = subscribe(&ws, None, vec![file.clone()], move |change| {
            let _ = tx.send(change);
        })
        .unwrap();
        fs::write(dir.path().join("other.md"), "other").unwrap();
        fs::write(&file, "new").unwrap();
        let change = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(!change.tree);
        assert_eq!(change.files, vec![file]);
    }
}
