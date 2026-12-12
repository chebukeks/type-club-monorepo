#![deny(unsafe_code)]
use napi::{Env, Task, bindgen_prelude::AsyncTask};
use napi_derive::napi;
use std::path::PathBuf;

// The I/O adapter is exercised against real temporary directories by ../workspace-fs/workspace.test.mjs.
// Parent 0 denotes the root. Other parents are one-based indexes in the flat result.
#[napi(object)]
pub struct Entry {
    pub parent: u32,
    pub name: String,
    pub directory: bool,
}

pub struct Scan {
    pub root: PathBuf,
}

impl Task for Scan {
    type Output = Vec<Entry>;
    type JsValue = Vec<Entry>;

    fn compute(&mut self) -> napi::Result<Self::Output> {
        scan(&self.root).map_err(|error| napi::Error::from_reason(error.to_string()))
    }

    fn resolve(&mut self, _: Env, entries: Self::Output) -> napi::Result<Self::JsValue> {
        Ok(entries)
    }
}

fn scan(root: &std::path::Path) -> std::io::Result<Vec<Entry>> {
    let mut entries = Vec::new();
    let mut pending = vec![(root.to_path_buf(), 0)];
    while let Some((path, parent)) = pending.pop() {
        let start = entries.len();
        for item in std::fs::read_dir(&path)? {
            let item = item?;
            let name = item.file_name().into_string().map_err(|_| {
                std::io::Error::new(std::io::ErrorKind::InvalidData, "Non-Unicode filename")
            })?;
            // DirEntry::file_type, unlike metadata on the path, does not follow symlinks.
            let directory = item.file_type()?.is_dir();
            if workspace_fs::port::visible(&name, directory) {
                entries.push(Entry {
                    parent,
                    name,
                    directory,
                });
            }
        }
        // Keep Node's initial order for names that compare equal in the UI locale.
        entries[start..].sort_unstable_by(|a, b| a.name.cmp(&b.name));
        for (i, entry) in entries.iter().enumerate().skip(start) {
            if entry.directory {
                let id = u32::try_from(i + 1)
                    .map_err(|_| std::io::Error::other("Workspace too large"))?;
                pending.push((path.join(&entry.name), id));
            }
        }
    }
    Ok(entries)
}
#[napi(js_name = "scanWorkspace")]
pub fn scan_workspace(root: String) -> AsyncTask<Scan> {
    AsyncTask::new(Scan { root: root.into() })
}
