use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::io::{self, Write};
use std::path::{Component, Path, PathBuf};
use tempfile::NamedTempFile;

#[allow(dead_code)]
#[path = "../../rust/workspace-fs/src/port.rs"]
pub(crate) mod rules;
// The shared scanner also serves the legacy Electron adapter. Only Tauri
// follows the same extension policy as the current project importer.
fn visible(name: &str, directory: bool) -> bool {
    !name.starts_with('.')
        && !name.eq_ignore_ascii_case("node_modules")
        && (directory || markdown(Path::new(name)))
}
#[path = "../../rust/workspace-scan/src/tree.rs"]
mod tree;
pub(crate) use tree::scan;

pub fn scan_level(path: PathBuf) -> io::Result<Vec<Entry>> {
    tree::read_level(&[(path, 0)])
}

#[derive(Serialize)]
pub struct Entry {
    parent: u32,
    name: String,
    directory: bool,
}

#[derive(Default)]
pub struct Workspace {
    pub history: crate::history::History,
    files: HashSet<PathBuf>,
    folders: HashSet<PathBuf>,
    pub startup: Vec<PathBuf>,
    pub started: bool,
}

fn denied() -> io::Error {
    io::Error::from(io::ErrorKind::PermissionDenied)
}

pub(crate) fn markdown(path: &Path) -> bool {
    path.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown"))
}

// Resolve an existing target or the actual parent of a single new entry.
pub(crate) fn resolved(path: &Path) -> io::Result<PathBuf> {
    if !path.is_absolute() || path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(denied());
    }
    #[cfg(windows)]
    if path
        .components()
        .any(|c| matches!(c, Component::Normal(name) if name.to_string_lossy().contains(':')))
    {
        return Err(denied());
    }
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_symlink() => Err(denied()),
        Ok(_) => path.canonicalize(),
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            let parent = path.parent().ok_or_else(denied)?.canonicalize()?;
            Ok(parent.join(path.file_name().ok_or_else(denied)?))
        }
        Err(e) => Err(e),
    }
}

impl Workspace {
    // A menu entry only grants access when the user reopens that exact selection.
    pub fn reopen(&mut self, path: &Path, folder: bool) {
        if let Some(target) = self.history.target(path, folder) {
            if folder {
                self.folders.insert(target);
            } else if markdown(&target) {
                self.files.insert(target);
            }
        }
    }

    pub fn dropped(&mut self, paths: &[PathBuf]) -> Vec<PathBuf> {
        paths
            .iter()
            .filter(|path| markdown(path) && path.is_file() && self.select_file(path).is_ok())
            .cloned()
            .collect()
    }

    pub fn trash_target(&self, path: &Path) -> io::Result<PathBuf> {
        let target = self.scoped(path)?;
        if self.folders.iter().any(|root| root.starts_with(&target))
            || !self.folders.iter().any(|root| target.starts_with(root))
            || !target
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|name| visible(name, target.is_dir()))
        {
            return Err(denied());
        }
        Ok(target)
    }

    pub fn image_path(&self, path: &Path) -> io::Result<PathBuf> {
        let target = resolved(path)?;
        if self.folders.iter().any(|root| target.starts_with(root))
            || self
                .files
                .iter()
                .any(|file| file.parent().is_some_and(|dir| target.starts_with(dir)))
        {
            Ok(target)
        } else {
            Err(denied())
        }
    }

    pub fn select_folder(&mut self, path: &Path) -> io::Result<()> {
        let root = path.canonicalize()?;
        if !root.is_dir() {
            return Err(denied());
        }
        self.folders.insert(root);
        Ok(())
    }

    pub fn select_file(&mut self, path: &Path) -> io::Result<()> {
        let target = resolved(path)?;
        if !markdown(&target) || target.is_dir() {
            return Err(denied());
        }
        self.files.insert(target);
        Ok(())
    }

    pub fn scoped(&self, path: &Path) -> io::Result<PathBuf> {
        let target = resolved(path)?;
        if self.files.contains(&target) || self.folders.iter().any(|root| target.starts_with(root))
        {
            Ok(target)
        } else {
            Err(denied())
        }
    }

    pub fn document(&self, path: &Path) -> io::Result<PathBuf> {
        let target = self.scoped(path)?;
        if !markdown(&target) {
            return Err(denied());
        }
        Ok(target)
    }

    pub fn exists(&self, path: &Path) -> bool {
        self.scoped(path).is_ok_and(|p| p.exists())
            || self.history.target(path, true).is_some()
            || self.history.target(path, false).is_some()
    }

    pub fn read(&self, path: &Path) -> io::Result<String> {
        fs::read_to_string(self.document(path)?)
    }

    pub fn create_copy(&self, path: &Path, content: &str) -> io::Result<()> {
        let target = self.document(path)?;
        let mut temp = NamedTempFile::new_in(target.parent().ok_or_else(denied)?)?;
        temp.write_all(content.as_bytes())?;
        temp.as_file().sync_all()?;
        temp.persist_noclobber(target).map_err(|e| e.error)?;
        Ok(())
    }

    pub fn write(&self, path: &Path, content: &str, expected: Option<&str>) -> io::Result<bool> {
        let target = self.document(path)?;
        // A save without an edit must not change metadata or trigger a watcher.
        // A missing or externally changed file is still a conflict.
        if expected == Some(content) {
            return match fs::read_to_string(&target) {
                Ok(actual) => Ok(actual == content),
                Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
                Err(e) => Err(e),
            };
        }
        let mut temp = NamedTempFile::new_in(target.parent().ok_or_else(denied)?)?;
        temp.write_all(content.as_bytes())?;
        temp.as_file().sync_all()?;
        if let Some(previous) = expected {
            match fs::read_to_string(&target) {
                Ok(actual) if actual != previous => return Ok(false),
                Ok(_) => (),
                Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(false),
                Err(e) => return Err(e),
            }
        }
        if let Ok(meta) = target.metadata() {
            if meta.permissions().readonly() {
                return Err(denied());
            }
            temp.as_file().set_permissions(meta.permissions())?;
        }
        temp.persist(target).map_err(|e| e.error)?;
        Ok(true)
    }

    pub fn root(&self, path: &Path) -> io::Result<PathBuf> {
        let root = self.scoped(path)?;
        if !self.folders.contains(&root) {
            return Err(denied());
        }
        Ok(root)
    }

    pub fn branch(&self, root: &Path, relative: &Path) -> io::Result<PathBuf> {
        let root = self.root(root)?;
        if relative.as_os_str().is_empty() {
            return Ok(root);
        }
        let mut path = root.clone();
        for part in relative.components() {
            let Component::Normal(name) = part else { return Err(denied()) };
            if !visible(name.to_str().ok_or_else(denied)?, true) {
                return Err(denied());
            }
            path.push(name);
            if !fs::symlink_metadata(&path)?.is_dir() {
                return Err(denied());
            }
        }
        let target = resolved(&path)?;
        if !target.starts_with(root) {
            return Err(denied());
        }
        Ok(target)
    }

    #[cfg(test)]
    pub fn list(&self, path: &Path) -> io::Result<Vec<Entry>> {
        tree::scan(&self.root(path)?)
    }

    pub fn create_dir(&self, path: &Path) -> io::Result<()> {
        let target = self.scoped(path)?;
        if self.files.contains(&target) {
            return Err(denied());
        }
        fs::create_dir(target)
    }

    pub fn rename(&mut self, old: &Path, new: &Path) -> io::Result<bool> {
        let from = self.scoped(old)?;
        let to = self.scoped(new)?;
        if !self
            .folders
            .iter()
            .any(|root| from != *root && from.starts_with(root) && to.starts_with(root))
            || self.folders.iter().any(|root| root.starts_with(&from))
            || to.starts_with(&from)
            || to.try_exists()?
            || (!from.is_dir() && (!markdown(&from) || !markdown(&to)))
        {
            return Err(denied());
        }
        fs::rename(&from, &to)?;
        // The destination is already covered by the same workspace grant.
        self.files.retain(|file| !file.starts_with(&from));
        Ok(self.history.moved(&from, &to, new))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn branch_reads_stay_inside_the_selected_visible_tree() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("book/part")).unwrap();
        fs::create_dir(root.join(".private")).unwrap();
        fs::write(root.join("book/part/chapter.md"), "text").unwrap();
        fs::write(root.join("book/notes.MARKDOWN"), "").unwrap();
        let mut ws = Workspace::default();
        assert!(ws.branch(root, Path::new("book")).is_err());
        ws.select_folder(root).unwrap();
        let book = ws.branch(root, Path::new("book")).unwrap();
        assert_eq!(scan_level(book.clone()).unwrap().len(), 2);
        assert_eq!(scan(&book).unwrap().len(), 3);
        assert!(ws.branch(root, Path::new("../")).is_err());
        assert!(ws.branch(root, Path::new(".private")).is_err());
        assert!(ws.branch(root, root).is_err());
    }

    #[test]
    #[ignore = "moves one temporary Markdown file to the system recycle bin"]
    fn recycle_test_note() {
        let dir = tempfile::tempdir().unwrap();
        let note = dir.path().join("type-club-trash-test.md");
        fs::write(&note, "Type Club Preview test").unwrap();
        let mut ws = Workspace::default();
        ws.select_folder(dir.path()).unwrap();
        let desktop = tempfile::tempdir().unwrap();
        let copy = desktop.path().join("copy.md");
        fs::copy(ws.document(&note).unwrap(), &copy).unwrap();
        #[cfg(windows)]
        recycle_in_webview(ws, note.clone(), desktop.path().join("WebView2"));
        #[cfg(not(windows))]
        trash::delete(ws.trash_target(&note).unwrap()).unwrap();
        assert!(!note.exists());
        assert_eq!(fs::read_to_string(copy).unwrap(), "Type Club Preview test");
        assert!(dir.path().exists());
    }

    #[cfg(windows)]
    fn recycle_in_webview(ws: Workspace, path: PathBuf, profile: PathBuf) {
        use std::sync::{Mutex, mpsc};
        use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

        let (tx, rx) = mpsc::channel();
        let mut context = tauri::generate_context!();
        context.config_mut().app.windows.clear();
        let app = tauri::Builder::default()
            .any_thread()
            .manage(Mutex::new(ws))
            .setup(move |app| {
                let window = WebviewWindowBuilder::new(
                    app,
                    "main",
                    WebviewUrl::External("about:blank".parse().unwrap()),
                )
                .visible(false)
                .data_directory(profile)
                .build()?;
                tauri::async_runtime::spawn(async move {
                    let result = crate::trash_item(window.state(), path.clone()).await;
                    let reload = crate::read_file(window.state(), path).await;
                    let _ = tx.send((result, reload));
                    window.app_handle().exit(0);
                });
                Ok(())
            })
            .build(context)
            .unwrap();
        app.run_return(|_, _| {});
        let (result, reload) = rx.recv().unwrap();
        result.unwrap();
        assert!(reload.is_err());
    }

    #[test]
    fn drops_grant_only_markdown_and_trash_excludes_roots() {
        let dir = tempfile::tempdir().unwrap();
        let doc = dir.path().join("тест.md");
        let other = dir.path().join("secret.txt");
        fs::write(&doc, "test").unwrap();
        fs::write(&other, "text").unwrap();
        let mut ws = Workspace::default();
        assert_eq!(ws.dropped(&[other.clone(), doc.clone()]), vec![doc.clone()]);
        assert_eq!(ws.read(&doc).unwrap(), "test");
        assert!(!ws.exists(&other));
        assert!(ws.trash_target(&doc).is_err());
        ws.select_folder(dir.path()).unwrap();
        assert!(ws.trash_target(&other).is_err());
        assert!(ws.trash_target(dir.path()).is_err());
        assert_eq!(ws.trash_target(&doc).unwrap(), doc.canonicalize().unwrap());
    }
    #[test]
    fn unchanged_source_keeps_original_bytes_and_file_identity() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("source.MARKDOWN");
        let source = "\u{feff}---\r\ntitle: example\r\n---\r\n<aside>html</aside>\r\n::: unknown";
        fs::write(&path, source).unwrap();
        let mut ws = Workspace::default();
        ws.select_file(&path).unwrap();
        let opened = ws.read(&path).unwrap();
        let stamp = std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_600_000_000);
        fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(stamp)
            .unwrap();
        assert!(ws.write(&path, &opened, Some(&opened)).unwrap());
        assert_eq!(fs::read(&path).unwrap(), source.as_bytes());
        assert_eq!(fs::metadata(&path).unwrap().modified().unwrap(), stamp);
        fs::write(&path, "external").unwrap();
        assert!(!ws.write(&path, &opened, Some(&opened)).unwrap());
        assert_eq!(ws.read(&path).unwrap(), "external");
    }

    #[test]
    fn file_grant_is_exact_and_conflicting_saves_do_not_touch_disk() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("Заметка.md");
        let mut ws = Workspace::default();
        assert!(ws.write(&file, "bad", None).is_err());
        ws.select_file(&file).unwrap();
        ws.create_copy(&file, "# Ёж").unwrap();
        assert!(ws.create_copy(&file, "duplicate").is_err());
        assert_eq!(ws.read(&file).unwrap(), "# Ёж");
        assert!(ws.write(&file, "new", Some("# Ёж")).unwrap());
        fs::write(&file, "external").unwrap();
        assert!(!ws.write(&file, "lost", Some("new")).unwrap());
        assert_eq!(ws.read(&file).unwrap(), "external");
        assert!(ws.write(&dir.path().join("other.md"), "x", None).is_err());
        fs::remove_file(&file).unwrap();
        assert!(!ws.write(&file, "lost", Some("external")).unwrap());
        assert!(!file.exists());
    }

    #[test]
    fn wide_tree_keeps_parent_ids_across_empty_directories() {
        let dir = tempfile::tempdir().unwrap();
        for i in 0..96 {
            let folder = dir.path().join(format!("folder-{i}"));
            fs::create_dir(&folder).unwrap();
            if i % 3 != 0 {
                fs::create_dir(folder.join("nested")).unwrap();
                fs::write(folder.join("nested").join(format!("{i}.md")), "").unwrap();
            }
        }
        let entries = scan(dir.path()).unwrap();
        assert_eq!(entries.len(), 96 + 2 * 64);
        for file in entries.iter().filter(|e| !e.directory) {
            let nested = &entries[file.parent as usize - 1];
            assert_eq!(nested.name, "nested");
            let folder = &entries[nested.parent as usize - 1];
            assert_eq!(
                folder.name,
                format!("folder-{}", file.name.trim_end_matches(".md"))
            );
        }
    }

    #[test]
    fn folder_grant_filters_tree_and_limits_changes() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("notes");
        fs::create_dir(&root).unwrap();
        let mut ws = Workspace::default();
        ws.select_folder(&root).unwrap();
        ws.create_dir(&root.join("sub")).unwrap();
        let file = root.join("sub/test.md");
        ws.write(&file, "test", None).unwrap();
        fs::write(root.join(".ignore.md"), "hidden").unwrap();
        fs::create_dir(root.join("empty")).unwrap();
        fs::create_dir(root.join("NODE_MODULES")).unwrap();
        fs::write(root.join("NODE_MODULES/README.md"), "dependency").unwrap();
        fs::write(root.join("README.MD"), "readme").unwrap();
        fs::write(root.join("Guide.Markdown"), "guide").unwrap();
        fs::write(root.join("test.md.bak"), "backup").unwrap();
        let entries = ws.list(&root).unwrap();
        let names: HashSet<_> = entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(
            names,
            HashSet::from(["empty", "sub", "test.md", "README.MD", "Guide.Markdown"])
        );
        assert!(ws.write(&root.join("../outside.md"), "x", None).is_err());
        assert!(ws.write(&root.join("bad.exe"), "x", None).is_err());
        assert!(ws.rename(&file, &root.join("bad.txt")).is_err());
        ws.rename(&file, &root.join("ok.md")).unwrap();
        assert_eq!(ws.read(&root.join("ok.md")).unwrap(), "test");
    }
}
