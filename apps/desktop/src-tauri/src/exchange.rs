use crate::Response;
mod docx;
use rfd::AsyncFileDialog;
use serde::Serialize;
use std::path::{Path, PathBuf};

#[path = "../../rust/document-text/src/port.rs"]
mod converter;
#[path = "../../rust/pdf-text/src/port.rs"]
mod pdf;
#[path = "../../rust/docx-plan/src/port.rs"]
mod planner;
mod word;

#[tauri::command]
pub async fn clean_export_markdown(markdown: String) -> Response<String> {
    planner::clean_export_markdown(markdown)
}

#[tauri::command]
pub async fn export_docx(
    tokens: serde_json::Value,
    default_name: PathBuf,
    gost: bool,
) -> Response<bool> {
    let Some(path) = destination(&default_name, "docx").await else {
        return Ok(false);
    };
    tauri::async_runtime::spawn_blocking(move || docx::save(&path, tokens, gost))
        .await
        .map_err(|e| e.to_string())?
}

fn import_pdf(data: &[u8]) -> Response<String> {
    let text = std::panic::catch_unwind(|| -> Result<String, pdf_extract::OutputError> {
        let mut doc = pdf_extract::Document::load_mem(data)?;
        if doc.is_encrypted() {
            doc.decrypt("")?;
        }
        let mut text = String::new();
        for page in doc.get_pages().keys() {
            if !text.is_empty() {
                text.push_str("\n\n");
            }
            let mut output = pdf_extract::PlainTextOutput::new(&mut text);
            pdf_extract::output_doc_page(&doc, &mut output, *page)?;
        }
        Ok(text)
    })
    .map_err(|_| "PDF_INVALID")?
    .map_err(|_| "PDF_INVALID")?;
    let cleaned = pdf::clean_pdf_text(text)?;
    if cleaned.is_empty() {
        return Err("PDF_NO_TEXT".into());
    }
    Ok(cleaned)
}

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
    let text = || String::from_utf8_lossy(&data);
    let content = match ext.as_str() {
        "docx" => word::read(&data)?,
        "pdf" => import_pdf(&data)?,
        "htm" | "html" => converter::mammoth_html_to_markdown(text().into_owned())?,
        "tex" | "latex" | "ipynb" => {
            let value = std::str::from_utf8(&data).map_err(|_| "IMPORT_UTF8")?;
            value.strip_prefix('\u{feff}').unwrap_or(value).to_owned()
        }
        "txt" => {
            let value = text();
            value.strip_prefix('\u{feff}').unwrap_or(&value).to_owned()
        }
        "md" | "markdown" => text().into_owned(),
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
            "DOCX, PDF, HTML, TXT, Markdown, Jupyter, LaTeX",
            &[
                "docx", "pdf", "html", "htm", "txt", "md", "markdown", "ipynb", "tex", "latex",
            ],
        )
        .add_filter("Jupyter Notebook", &["ipynb"])
        .add_filter("LaTeX", &["tex", "latex"])
        .add_filter("Word", &["docx"])
        .add_filter("PDF", &["pdf"])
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
    use std::io::Write;
    write_atomic(path, ext, |file| {
        file.write_all(content.as_bytes())
            .map_err(|e| e.to_string())
    })
}

fn write_atomic(
    path: &Path,
    ext: &str,
    write: impl FnOnce(&mut std::fs::File) -> Response<()>,
) -> Response<bool> {
    if !path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case(ext))
    {
        return Err(format!("Expected .{ext}"));
    }
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().ok_or("Missing directory")?)
        .map_err(|e| e.to_string())?;
    write(temp.as_file_mut())?;
    temp.persist(path).map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
pub async fn import_themes() -> Response<Option<serde_json::Value>> {
    let Some(selection) = AsyncFileDialog::new()
        .add_filter("Type Club Themes", &["json"])
        .pick_file()
        .await
    else {
        return Ok(None);
    };
    let path = selection.path();
    if !path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
    {
        return Err("THEME_INVALID".into());
    }
    let input = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    serde_json::from_str(input.trim_start_matches('\u{feff}'))
        .map(Some)
        .map_err(|_| "THEME_INVALID".into())
}

#[tauri::command]
pub async fn export_file(content: String, default_name: PathBuf, format: String) -> Response<bool> {
    let ext = match format.as_str() {
        "html" => "html",
        "txt" => "txt",
        "json" => "json",
        "ipynb" => "ipynb",
        "tex" => "tex",
        "fb2" => "fb2",
        "epub" => "epub",
        _ => return Err("Unsupported export format".into()),
    };
    let Some(path) = destination(&default_name, ext).await else {
        return Ok(false);
    };
    if ext == "epub" {
        use base64::{Engine, engine::general_purpose::STANDARD};
        use std::io::Write;
        let bytes = STANDARD.decode(content).map_err(|e| e.to_string())?;
        if !bytes.starts_with(b"PK\x03\x04") {
            return Err("Invalid EPUB".into());
        }
        return write_atomic(&path, ext, |file| {
            file.write_all(&bytes).map_err(|e| e.to_string())
        });
    }
    export(&path, ext, &content)
}

async fn destination(default_name: &Path, ext: &str) -> Option<PathBuf> {
    let name = default_name.with_extension(ext);
    AsyncFileDialog::new()
        .add_filter(ext.to_uppercase(), &[ext])
        .set_file_name(name.file_name().unwrap_or_default().to_string_lossy())
        .save_file()
        .await
        .map(|selection| selection.path().to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn invalid_documents_do_not_open_as_plain_text() {
        let dir = tempfile::tempdir().unwrap();
        for (name, code) in [("test.PDF", "PDF_INVALID"), ("test.DOCX", "DOCX_INVALID")] {
            let path = dir.path().join(name);
            std::fs::write(&path, "invalid").unwrap();
            assert_eq!(convert(&path).err().as_deref(), Some(code));
        }
    }

    #[test]
    #[ignore = "run via rust/document-text/check-tauri-import.mjs"]
    fn compare_desktop_imports() {
        let dir = PathBuf::from(std::env::var_os("TYPE_CLUB_IMPORT_FIXTURES").unwrap());
        let output = tempfile::tempdir().unwrap();
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().is_some_and(|ext| ext == "docx") {
                let bytes = std::fs::read(&path).unwrap();
                let copy = output.path().join(path.file_name().unwrap());
                assert!(
                    write_atomic(&copy, "docx", |f| std::io::Write::write_all(f, &bytes)
                        .map_err(|e| e.to_string()))
                    .unwrap()
                );
                assert_eq!(std::fs::read(copy).unwrap(), bytes);
            }
            let doc = convert(&path).unwrap();
            assert!(doc.is_imported);
            assert_eq!(
                doc.file_name,
                path.with_extension("md")
                    .file_name()
                    .unwrap()
                    .to_string_lossy()
            );
            println!(
                "IMPORT_RESULT={}",
                serde_json::json!([doc.file_name, doc.content])
            );
        }
    }

    #[test]
    fn bad_docx_payload_does_not_replace_existing_document() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("document.docx");
        std::fs::write(&path, "original").unwrap();
        assert!(docx::save(&path, serde_json::Value::Null, false).is_err());
        assert!(
            write_atomic(&path, "docx", |file| {
                std::io::Write::write_all(file, b"partial").unwrap();
                Err("write failed".into())
            })
            .is_err()
        );
        assert_eq!(std::fs::read_to_string(path).unwrap(), "original");
    }
    #[test]
    fn academic_formats_use_utf8_and_keep_the_original() {
        let dir = tempfile::tempdir().unwrap();
        for ext in ["ipynb", "tex", "latex"] {
            let path = dir.path().join(format!("draft.{ext}"));
            export(&path, ext, "\u{feff}Текст").unwrap();
            let imported = convert(&path).unwrap();
            assert_eq!(imported.content, "Текст");
            assert_eq!(imported.file_name, "draft.md");
            assert_eq!(std::fs::read_to_string(&path).unwrap(), "\u{feff}Текст");
            std::fs::write(&path, [0xff]).unwrap();
            assert_eq!(convert(&path).err().as_deref(), Some("IMPORT_UTF8"));
        }
    }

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
