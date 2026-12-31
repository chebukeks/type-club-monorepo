use super::{Entry, visible};
use std::io;
use std::path::{Path, PathBuf};

pub(super) fn read_level(dirs: &[(PathBuf, u32)]) -> io::Result<Vec<Entry>> {
    let mut entries = Vec::new();
    for (path, parent) in dirs {
        let start = entries.len();
        for item in std::fs::read_dir(path)? {
            let item = item?;
            let name = item.file_name().into_string().map_err(|_| {
                std::io::Error::new(std::io::ErrorKind::InvalidData, "Non-Unicode filename")
            })?;
            // DirEntry::file_type, unlike metadata on the path, does not follow symlinks.
            let kind = item.file_type()?;
            if !kind.is_dir() && !kind.is_file() {
                continue;
            }
            let directory = kind.is_dir();
            if visible(&name, directory) {
                entries.push(Entry {
                    parent: *parent,
                    name,
                    directory,
                });
            }
        }
        // Keep Node's initial order for names that compare equal in the UI locale.
        entries[start..].sort_unstable_by(|a, b| a.name.cmp(&b.name));
    }
    Ok(entries)
}

pub fn scan(root: &Path) -> io::Result<Vec<Entry>> {
    let mut entries = Vec::new();
    let mut pending = vec![(root.to_path_buf(), 0)];
    let workers = std::thread::available_parallelism().map_or(1, |n| n.get().min(4));
    while !pending.is_empty() {
        let start = entries.len();
        // Read independent directories concurrently only on wide levels.
        // Join in input order so the one-based parent IDs remain deterministic.
        if pending.len() < 64 || workers == 1 {
            entries.extend(read_level(&pending)?);
        } else {
            std::thread::scope(|scope| -> io::Result<()> {
                let jobs: Vec<_> = pending
                    .chunks(pending.len().div_ceil(workers))
                    .map(|dirs| scope.spawn(move || read_level(dirs)))
                    .collect();
                for job in jobs {
                    entries.extend(job.join().map_err(|_| io::Error::other("Scan failed"))??);
                }
                Ok(())
            })?;
        }
        let mut next = Vec::new();
        let mut parent = 0;
        for (offset, entry) in entries[start..].iter().enumerate() {
            if !entry.directory {
                continue;
            }
            while pending[parent].1 != entry.parent {
                parent += 1;
            }
            let id = u32::try_from(start + offset + 1)
                .map_err(|_| io::Error::other("Workspace too large"))?;
            next.push((pending[parent].0.join(&entry.name), id));
        }
        pending = next;
    }
    Ok(entries)
}
