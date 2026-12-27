use crate::{Response, Session, Workspace, access, files};
use serde::Serialize;
use std::io::{self, Read};
use std::path::{Component, Path, PathBuf};

#[derive(Serialize)]
pub struct RootInfo {
    repository: bool,
    branch: Option<String>,
    available: Option<u64>,
}

#[cfg(windows)]
fn available(root: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetDiskFreeSpaceExW(
            path: *const u16,
            free: *mut u64,
            total: *mut u64,
            all_free: *mut u64,
        ) -> i32;
    }
    let path: Vec<u16> = root.as_os_str().encode_wide().chain([0]).collect();
    let mut bytes = 0;
    // Windows accepts null pointers for both unused totals.
    let ok = unsafe {
        GetDiskFreeSpaceExW(
            path.as_ptr(),
            &mut bytes,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    (ok != 0).then_some(bytes)
}

#[cfg(not(windows))]
fn available(root: &Path) -> Option<u64> {
    let output = std::process::Command::new("df")
        .arg("-Pk")
        .arg(root)
        .output()
        .ok()?;
    let text = std::str::from_utf8(&output.stdout).ok()?;
    text.lines()
        .last()?
        .split_whitespace()
        .nth(3)?
        .parse::<u64>()
        .ok()?
        .checked_mul(1024)
}

fn inspect(root: &Path) -> io::Result<RootInfo> {
    if !root.is_dir() {
        return Err(io::ErrorKind::NotFound.into());
    }
    let mut info = RootInfo {
        repository: false,
        branch: None,
        available: available(root),
    };
    for ancestor in root.ancestors() {
        let git = ancestor.join(".git");
        if !git.try_exists()? {
            continue;
        }
        info.repository = true;
        // Never follow a worktree pointer or symlink into an unselected directory.
        if !git.symlink_metadata()?.file_type().is_dir() {
            break;
        }
        let head = git.join("HEAD");
        if !head.symlink_metadata()?.file_type().is_file() {
            break;
        }
        let mut line = String::new();
        std::fs::File::open(head)?
            .take(4096)
            .read_to_string(&mut line)?;
        info.branch = line
            .trim()
            .strip_prefix("ref: refs/heads/")
            .filter(|s| !s.is_empty() && !s.contains(char::is_control))
            .map(str::to_owned);
        break;
    }
    Ok(info)
}

fn selected_root(ws: &Workspace, path: &Path) -> io::Result<PathBuf> {
    ws.root(path).map_err(|error| {
        if error.kind() == io::ErrorKind::PermissionDenied
            && ws.scoped(path).is_ok_and(|dir| dir.is_dir())
        {
            io::Error::other("SYNC_SELECT_FOLDER")
        } else {
            error
        }
    })
}

#[tauri::command]
pub async fn sync_root(state: Session<'_>, path: PathBuf) -> Response<RootInfo> {
    let root = access(&state, |ws| selected_root(ws, &path))?;
    tauri::async_runtime::spawn_blocking(move || inspect(&root))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

fn destination(root: &Path, relative: &str) -> io::Result<PathBuf> {
    let mut path = root.to_owned();
    for name in relative.split('/') {
        if name.is_empty()
            || name.contains(['\\', ':'])
            || name.starts_with('.')
            || name.eq_ignore_ascii_case("node_modules")
            || name.ends_with([' ', '.'])
            || !matches!(
                Path::new(name).components().next(),
                Some(Component::Normal(_))
            )
        {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        path.push(name);
        if path.try_exists()? && files::resolved(&path)? != path {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
    }
    Ok(path)
}

#[tauri::command]
pub async fn sync_sizes(
    state: Session<'_>,
    root: PathBuf,
    paths: Vec<String>,
) -> Response<Vec<(u64, String)>> {
    let root = access(&state, |ws| ws.root(&root))?;
    tauri::async_runtime::spawn_blocking(move || {
        paths
            .iter()
            .map(|name| {
                let path = destination(&root, name)?;
                if !files::markdown(&path) || !path.is_file() {
                    return Err(io::Error::from(io::ErrorKind::PermissionDenied));
                }
                let metadata = path.metadata()?;
                let stamp = metadata
                    .modified()?
                    .duration_since(std::time::UNIX_EPOCH)
                    .map_err(io::Error::other)?
                    .as_nanos()
                    .to_string();
                Ok((metadata.len(), stamp))
            })
            .collect::<io::Result<Vec<_>>>()
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn sync_create(
    state: Session<'_>,
    root: PathBuf,
    relative: String,
    content: Option<String>,
) -> Response<()> {
    access(&state, |ws| {
        let root = ws.root(&root)?;
        let path = destination(&root, &relative)?;
        if let Some(text) = content {
            ws.create_copy(&path, &text)
        } else if path.is_dir() {
            Ok(())
        } else {
            ws.create_dir(&path)
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nested_sync_root_requires_its_own_selection() {
        let parent = tempfile::tempdir().unwrap();
        let nested = parent.path().join("project");
        std::fs::create_dir(&nested).unwrap();
        let mut workspace = Workspace::default();

        assert_eq!(
            selected_root(&workspace, &nested).unwrap_err().kind(),
            io::ErrorKind::PermissionDenied
        );
        workspace.select_folder(parent.path()).unwrap();
        assert_eq!(
            selected_root(&workspace, &nested).unwrap_err().to_string(),
            "SYNC_SELECT_FOLDER"
        );
        workspace.select_folder(&nested).unwrap();
        assert_eq!(
            selected_root(&workspace, &nested).unwrap(),
            nested.canonicalize().unwrap()
        );
    }

    #[test]
    fn branch_and_folder_safety() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        assert!(!inspect(&root).unwrap().repository);
        std::fs::create_dir(root.join(".git")).unwrap();
        let head = root.join(".git/HEAD");
        std::fs::write(&head, "ref: refs/heads/main\n").unwrap();
        assert_eq!(inspect(&root).unwrap().branch.as_deref(), Some("main"));
        std::fs::write(head, "detached\n").unwrap();
        assert!(inspect(&root).unwrap().branch.is_none());
        for path in [
            "../secret.md",
            "sub/.git/config",
            "/escape.md",
            "a\\b.md",
            "node_modules/test.md",
        ] {
            assert!(destination(&root, path).is_err());
        }
        assert!(destination(&root, "docs/one.md").is_ok());
    }
}
