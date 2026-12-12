use crate::Response;
use rfd::AsyncFileDialog;
use serde::Serialize;
use std::path::{Path, PathBuf};

#[allow(dead_code)]
#[path = "../../rust/document-text/src/port.rs"]
mod converter;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Imported {
    file_path: PathBuf,
    file_name: String,
    content: String,
    is_imported: bool,
}

fn convert(path: &Path) -> Response<Imported> {
    let ext = path
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase();
    let data = std::fs::read(path).map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&data);
    let content = match ext.as_str() {
        "htm" | "html" => converter::mammoth_html_to_markdown(text.into_owned())?,
        "txt" => text.strip_prefix('\u{feff}').unwrap_or(&text).to_owned(),
        "md" | "markdown" => text.into_owned(),
        _ => return Err("Unsupported import format".into()),
    };
    Ok(Imported {
        file_path: path.into(),
        file_name: path
            .with_extension("md")
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        content,
        is_imported: true,
    })
}

#[tauri::command]
pub async fn import_file() -> Response<Option<Imported>> {
    let Some(selection) = AsyncFileDialog::new()
        .add_filter(
            "HTML, TXT, Markdown",
            &["html", "htm", "txt", "md", "markdown"],
        )
        .pick_file()
        .await
    else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || convert(selection.path()))
        .await
        .map_err(|e| e.to_string())?
        .map(Some)
}

fn export(path: &Path, ext: &str, content: &str) -> Response<bool> {
    if !path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case(ext))
    {
        return Err(format!("Expected .{ext}"));
    }
    use std::io::Write;
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().ok_or("Missing directory")?)
        .map_err(|e| e.to_string())?;
    temp.write_all(content.as_bytes())
        .map_err(|e| e.to_string())?;
    temp.persist(path).map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
pub async fn export_file(content: String, default_name: PathBuf, format: String) -> Response<bool> {
    let ext = match format.as_str() {
        "html" => "html",
        "txt" => "txt",
        _ => return Err("Unsupported export format".into()),
    };
    let name = default_name.with_extension(ext);
    let Some(selection) = AsyncFileDialog::new()
        .add_filter(ext.to_uppercase(), &[ext])
        .set_file_name(name.file_name().unwrap_or_default().to_string_lossy())
        .save_file()
        .await
    else {
        return Ok(false);
    };
    export(selection.path(), ext, &content)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn imports_html_and_bom_text_as_markdown_drafts() {
        let dir = tempfile::tempdir().unwrap();
        let html = dir.path().join("Глава.HTM");
        std::fs::write(&html, "<h2>Привет</h2>").unwrap();
        let draft = convert(&html).unwrap();
        assert_eq!(draft.file_name, "Глава.md");
        assert_eq!(draft.content, "## Привет");
        let text = dir.path().join("draft.txt");
        assert!(export(&text, "html", "bad").is_err());
        assert!(!text.exists());
        export(&text, "txt", "\u{feff}Текст").unwrap();
        assert_eq!(convert(&text).unwrap().content, "Текст");
    }
}
