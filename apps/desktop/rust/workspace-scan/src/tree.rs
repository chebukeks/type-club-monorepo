use super::{Entry, visible};

pub fn scan(root: &std::path::Path) -> std::io::Result<Vec<Entry>> {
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
            if visible(&name, directory) {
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
