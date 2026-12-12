use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::io::{self, Write};
use std::path::{Component, Path, PathBuf};
use tempfile::NamedTempFile;

#[allow(dead_code)]
#[path = "../../rust/workspace-fs/src/port.rs"]
pub(crate) mod rules;
use rules::visible;
#[path = "../../rust/workspace-scan/src/tree.rs"]
mod tree;

#[derive(Serialize)]
pub struct Entry {
    parent: u32,
    name: String,
    directory: bool,
}

#[derive(Default)]
pub struct Workspace {
    files: HashSet<PathBuf>,
    folders: HashSet<PathBuf>,
    pub startup: Vec<PathBuf>,
}

fn denied() -> io::Error {
    io::Error::from(io::ErrorKind::PermissionDenied)
}

fn markdown(path: &Path) -> bool {
    path.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown"))
}

// Resolve an existing target or the actual parent of a single new entry.
fn resolved(path: &Path) -> io::Result<PathBuf> {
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

    fn scoped(&self, path: &Path) -> io::Result<PathBuf> {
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
    }

    pub fn read(&self, path: &Path) -> io::Result<String> {
        fs::read_to_string(self.document(path)?)
    }

    pub fn write(&self, path: &Path, content: &str, expected: Option<&str>) -> io::Result<bool> {
        let target = self.document(path)?;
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

    pub fn rename(&self, old: &Path, new: &Path) -> io::Result<()> {
        let from = self.scoped(old)?;
        let to = self.scoped(new)?;
        if !self
            .folders
            .iter()
            .any(|root| from != *root && from.starts_with(root) && to.starts_with(root))
            || self.folders.contains(&from)
            || to.try_exists()?
            || (!from.is_dir() && (!markdown(&from) || !markdown(&to)))
        {
            return Err(denied());
        }
        fs::rename(from, to)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn file_grant_is_exact_and_conflicting_saves_do_not_touch_disk() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("Заметка.md");
        let mut ws = Workspace::default();
        assert!(ws.write(&file, "bad", None).is_err());
        ws.select_file(&file).unwrap();
        assert!(ws.write(&file, "# Ёж", None).unwrap());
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
        assert_eq!(ws.list(&root).unwrap().len(), 2);
        assert!(ws.write(&root.join("../outside.md"), "x", None).is_err());
        assert!(ws.write(&root.join("bad.exe"), "x", None).is_err());
        assert!(ws.rename(&file, &root.join("bad.txt")).is_err());
        ws.rename(&file, &root.join("ok.md")).unwrap();
        assert_eq!(ws.read(&root.join("ok.md")).unwrap(), "test");
    }
}
