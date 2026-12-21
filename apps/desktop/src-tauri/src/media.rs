use crate::{Response, Session, access, files::Workspace};
use base64::{Engine, engine::general_purpose::STANDARD};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use tauri::{Manager, Url, http};
use tempfile::NamedTempFile;

const MAX_IMAGE: usize = 32 * 1024 * 1024;

fn mime(path: &Path, bytes: &[u8]) -> io::Result<&'static str> {
    let ext = path
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase();
    match ext.as_str() {
        "png" if bytes.starts_with(b"\x89PNG\r\n\x1a\n") => Ok("image/png"),
        "jpg" | "jpeg" if bytes.starts_with(&[255, 216, 255]) => Ok("image/jpeg"),
        "gif" if bytes.starts_with(b"GIF89a") || bytes.starts_with(b"GIF87a") => Ok("image/gif"),
        "webp" if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") => {
            Ok("image/webp")
        }
        "avif" if bytes.get(4..12) == Some(b"ftypavif") => Ok("image/avif"),
        _ => Err(io::ErrorKind::InvalidData.into()),
    }
}

fn read(ws: &Workspace, url: &str) -> io::Result<(&'static str, Vec<u8>)> {
    let path = Url::parse(url)
        .ok()
        .filter(|url| url.scheme() == "file" && url.host().is_none())
        .and_then(|url| url.to_file_path().ok())
        .ok_or(io::ErrorKind::InvalidInput)?;
    let path = ws.image_path(&path)?;
    let file = std::fs::File::open(&path)?;
    if !file.metadata()?.is_file() {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let mut bytes = vec![];
    file.take(MAX_IMAGE as u64 + 1).read_to_end(&mut bytes)?;
    if bytes.len() > MAX_IMAGE {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok((mime(&path, &bytes)?, bytes))
}

fn asset_dir(ws: &Workspace, document: &Path, folder: &str) -> io::Result<PathBuf> {
    let doc = ws.document(document)?;
    let parent = doc.parent().ok_or(io::ErrorKind::InvalidInput)?;
    if folder.is_empty() {
        return Ok(parent.to_path_buf());
    }
    if folder.starts_with('.') || folder.contains(['/', '\\', ':']) || folder.trim() != folder {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let dir = parent.join(folder);
    if !dir.exists() {
        std::fs::create_dir(&dir)?;
    }
    let target = crate::files::resolved(&dir)?;
    if target.parent() != Some(parent) || !target.is_dir() {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    Ok(target)
}

fn save(ws: &Workspace, document: &Path, filename: &str, data: &str, folder: &str) -> io::Result<String> {
    if !filename.starts_with("image-")
        || filename.contains(['/', '\\', ':'])
        || data.len() > MAX_IMAGE.div_ceil(3) * 4
    {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let dir = asset_dir(ws, document, folder)?;
    let target = dir.join(filename);
    let bytes = STANDARD
        .decode(data)
        .map_err(|_| io::ErrorKind::InvalidData)?;
    if bytes.len() > MAX_IMAGE {
        return Err(io::ErrorKind::InvalidData.into());
    }
    mime(&target, &bytes)?;
    let mut file = NamedTempFile::new_in(&dir)?;
    file.write_all(&bytes)?;
    file.as_file().sync_all()?;
    file.persist_noclobber(target).map_err(|e| e.error)?;
    Ok(if folder.is_empty() { format!("./{filename}") } else { format!("./{folder}/{filename}") })
}

pub fn protocol(
    ctx: tauri::UriSchemeContext<'_, tauri::Wry>,
    req: http::Request<Vec<u8>>,
) -> http::Response<Vec<u8>> {
    let url = Url::parse(&req.uri().to_string()).ok().and_then(|url| {
        url.query_pairs()
            .find(|(k, _)| k == "file")
            .map(|(_, v)| v.into_owned())
    });
    let response = http::Response::builder()
        .header("Content-Security-Policy", "default-src 'none'; sandbox")
        .header("X-Content-Type-Options", "nosniff");
    if let Some(url) = url
        && let Ok((mime, bytes)) = access(&ctx.app_handle().state(), |ws| read(ws, &url))
    {
        return response.header("Content-Type", mime).body(bytes).unwrap();
    }
    response.status(404).body(vec![]).unwrap()
}

#[tauri::command]
pub async fn read_image(state: Session<'_>, file_url: String) -> Response<String> {
    let (mime, bytes) = access(&state, |ws| read(ws, &file_url))?;
    Ok(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}

#[tauri::command]
pub async fn read_sync_image(
    state: Session<'_>,
    file_path: PathBuf,
    file_url: String,
) -> Response<String> {
    let (mime, bytes) = access(&state, |ws| {
        let doc = ws.document(&file_path)?;
        let parent = doc.parent().ok_or(io::ErrorKind::InvalidInput)?;
        let path = Url::parse(&file_url)
            .ok()
            .filter(|url| url.scheme() == "file" && url.host().is_none())
            .and_then(|url| url.to_file_path().ok())
            .ok_or(io::ErrorKind::InvalidInput)?;
        let relative = crate::files::resolved(&path)?;
        let relative = relative.strip_prefix(parent).map_err(|_| io::ErrorKind::PermissionDenied)?;
        if relative.iter().any(|name| name.to_string_lossy().starts_with('.') || name == "node_modules") {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        read(ws, &file_url)
    })?;
    Ok(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}

#[tauri::command]
pub async fn save_image(
    state: Session<'_>,
    file_path: PathBuf,
    filename: String,
    base64: String,
    folder: Option<String>,
) -> Response<String> {
    access(&state, |ws| save(ws, &file_path, &filename, &base64, folder.as_deref().unwrap_or("")))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn save(ws: &Workspace, doc: &Path, name: &str, data: &str) -> io::Result<String> {
        super::save(ws, doc, name, data, "")
    }
    #[test]
    fn images_stay_beside_granted_documents() {
        let dir = tempfile::tempdir().unwrap();
        let doc = dir.path().join("тест.md");
        let name = "image-ёж 1.png";
        let url = Url::from_file_path(dir.path().join(name)).unwrap();
        let data = STANDARD.encode(b"\x89PNG\r\n\x1a\n");
        let mut ws = Workspace::default();
        assert!(save(&ws, &doc, name, &data).is_err());
        ws.select_file(&doc).unwrap();
        assert!(super::save(&ws, &doc, name, &data, "../other").is_err());
        assert_eq!(super::save(&ws, &doc, name, &data, "assets").unwrap(), format!("./assets/{name}"));
        assert_eq!(save(&ws, &doc, name, &data).unwrap(), format!("./{name}"));
        assert_eq!(read(&ws, url.as_str()).unwrap().0, "image/png");
        assert!(save(&ws, &doc, name, &data).is_err());
        assert!(save(&ws, &doc, "image-../bad.png", &data).is_err());
        assert!(save(&ws, &doc, "image-1.jpg", &data).is_err());
        assert!(read(&Workspace::default(), url.as_str()).is_err());
    }
}
