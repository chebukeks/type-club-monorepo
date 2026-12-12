#![forbid(unsafe_code)]

fn hidden(name: &str) -> bool {
    name.starts_with('.') || name == "node_modules"
}

pub fn visible(name: &str, directory: bool) -> bool {
    !hidden(name) && (directory || name.ends_with(".md"))
}

pub fn include_entry(name: String, directory: bool) -> Result<bool, String> {
    Ok(visible(&name, directory))
}

pub fn refresh_tree(event: String, filename: String) -> Result<bool, String> {
    Ok((event == "rename" || filename.is_empty()) && !filename.split(['/', '\\']).any(hidden))
}

pub fn matches_file(name: String, filename: String, windows: bool) -> Result<bool, String> {
    Ok(filename.is_empty()
        || if windows {
            name.to_lowercase() == filename.to_lowercase()
        } else {
            name == filename
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_directories_and_markdown_are_visible() {
        assert!(visible("заметка.md", false));
        assert!(visible("folder", true));
        assert!(!visible(".private.md", false));
        assert!(!visible("node_modules", true));
        assert!(!visible("readme.MD", false));
    }
    #[test]
    fn nested_metadata_does_not_refresh_tree() {
        for name in ["src/.git/config", "folder\\node_modules\\a.md"] {
            assert!(!refresh_tree("rename".into(), name.into()).unwrap());
        }
        assert!(refresh_tree("change".into(), String::new()).unwrap());
    }
    #[test]
    fn file_matching_uses_windows_case_rules_only_on_windows() {
        for windows in [false, true] {
            assert_eq!(
                matches_file("Ёж.md".into(), "ёж.MD".into(), windows).unwrap(),
                windows
            );
        }
    }
}
