use crate::{Response, Session, access};
use std::path::PathBuf;

fn web_address(input: &str) -> Response<tauri::Url> {
    tauri::Url::parse(input)
        .ok()
        .filter(|url| matches!(url.scheme(), "http" | "https") && url.host().is_some())
        .ok_or_else(|| "Invalid web address".into())
}

#[tauri::command]
pub fn open_external(url: String) -> Response<()> {
    let url = web_address(&url)?;
    #[cfg(windows)]
    {
        use windows::{
            Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
            core::{HSTRING, w},
        };
        let address = HSTRING::from(url.as_str());
        // SAFETY: only a parsed web URL is passed as the target, with no command arguments.
        let result =
            unsafe { ShellExecuteW(None, w!("open"), &address, None, None, SW_SHOWNORMAL) };
        if result.0 as isize <= 32 {
            return Err("Cannot open the browser".into());
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let tool = if cfg!(target_os = "macos") {
            "open"
        } else {
            "xdg-open"
        };
        launch(std::process::Command::new(tool).arg(url.as_str()))
    }
}

#[tauri::command]
pub fn reveal_item(state: Session<'_>, file_path: PathBuf) -> Response<()> {
    let path = access(&state, |ws| ws.scoped(&file_path))?;
    #[cfg(windows)]
    {
        use windows::{
            Win32::{
                System::Com::CoTaskMemFree,
                UI::Shell::{SHOpenFolderAndSelectItems, SHParseDisplayName},
            },
            core::HSTRING,
        };
        let name = HSTRING::from(dunce::simplified(&path).as_os_str());
        let mut item = std::ptr::null_mut();
        // SAFETY: the shell allocates the item list and borrows it only during selection.
        unsafe {
            SHParseDisplayName(&name, None, &mut item, 0, None).map_err(|e| e.to_string())?;
            let result = SHOpenFolderAndSelectItems(item, None, 0);
            CoTaskMemFree(Some(item.cast()));
            result.map_err(|e| e.to_string())
        }
    }
    #[cfg(target_os = "macos")]
    return launch(std::process::Command::new("open").arg("-R").arg(path));
    #[cfg(target_os = "linux")]
    {
        let uri = tauri::Url::from_file_path(&path).map_err(|_| "Invalid path")?;
        let items = serde_json::to_string(&[uri.as_str()]).unwrap();
        let shown = std::process::Command::new("gdbus")
            .args([
                "call",
                "--session",
                "--dest",
                "org.freedesktop.FileManager1",
                "--object-path",
                "/org/freedesktop/FileManager1",
                "--method",
                "org.freedesktop.FileManager1.ShowItems",
                &items,
                "",
            ])
            .status()
            .is_ok_and(|s| s.success());
        if shown {
            return Ok(());
        }
        launch(std::process::Command::new("xdg-open").arg(path.parent().unwrap_or(&path)))
    }
}

#[cfg(unix)]
fn launch(command: &mut std::process::Command) -> Response<()> {
    let mut child = command.spawn().map_err(|e| e.to_string())?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[cfg(windows)]
pub fn file_object(path: &std::path::Path) -> Response<windows::Win32::System::Com::IDataObject> {
    use windows::{
        Win32::UI::Shell::{BHID_DataObject, IShellItem, SHCreateItemFromParsingName},
        core::HSTRING,
    };
    let name = HSTRING::from(dunce::simplified(path).as_os_str());
    // SAFETY: the calling UI thread is initialized for OLE and the path lives through both calls.
    unsafe {
        let item: IShellItem =
            SHCreateItemFromParsingName(&name, None).map_err(|e| e.to_string())?;
        item.BindToHandler(None, &BHID_DataObject)
            .map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub fn copy_file(state: Session<'_>, file_path: PathBuf) -> Response<bool> {
    let path = access(&state, |ws| ws.document(&file_path))?;
    if !path.is_file() {
        return Ok(false);
    }
    #[cfg(windows)]
    {
        use windows::Win32::System::Ole::{OleFlushClipboard, OleSetClipboard};
        let data = file_object(&path)?;
        // SAFETY: this synchronous command runs on the OLE window thread.
        // Flush while the shell data object is alive so paste works after exit.
        unsafe {
            OleSetClipboard(&data)
                .and_then(|_| OleFlushClipboard())
                .map_err(|e| e.to_string())?;
        }
        Ok(true)
    }
    #[cfg(target_os = "macos")]
    {
        unsafe extern "C" {
            fn tc_copy_file(path: *const std::ffi::c_char) -> bool;
        }
        let name = std::ffi::CString::new(path.as_os_str().as_encoded_bytes())
            .map_err(|e| e.to_string())?;
        // SAFETY: the native call copies the URL before the path is dropped.
        Ok(unsafe { tc_copy_file(name.as_ptr()) })
    }
    #[cfg(target_os = "linux")]
    {
        let uri = tauri::Url::from_file_path(path).map_err(|_| "Invalid path")?;
        let clipboard = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
        Ok(clipboard.set_with_data(
            &[
                gtk::TargetEntry::new("text/uri-list", gtk::TargetFlags::empty(), 0),
                gtk::TargetEntry::new("x-special/gnome-copied-files", gtk::TargetFlags::empty(), 1),
            ],
            move |_, data, kind| {
                if kind == 0 {
                    data.set_uris(&[uri.as_str()]);
                } else {
                    data.set(&data.target(), 8, format!("copy\n{uri}").as_bytes());
                }
            },
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    #[test]
    fn shell_offers_file_transfer_without_changing_clipboard() {
        use windows::Win32::System::{
            Com::{DVASPECT_CONTENT, FORMATETC, TYMED_HGLOBAL},
            Ole::{CF_HDROP, OleInitialize, OleUninitialize},
        };
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("Заметка 1.md");
        std::fs::write(&path, "test").unwrap();
        let format = FORMATETC {
            cfFormat: CF_HDROP.0,
            dwAspect: DVASPECT_CONTENT.0,
            lindex: -1,
            tymed: TYMED_HGLOBAL.0 as u32,
            ptd: std::ptr::null_mut(),
        };
        // SAFETY: initialize and release OLE on the same thread, keeping format alive.
        unsafe {
            OleInitialize(None).unwrap();
            let result = file_object(&path).unwrap().QueryGetData(&format);
            OleUninitialize();
            result.ok().unwrap();
        }
    }
    #[test]
    fn only_web_addresses_open_in_browser() {
        for input in ["https://example.com/тест", "http://localhost:3000"] {
            assert!(web_address(input).is_ok());
        }
        for input in [
            "file:///test.md",
            "data:text/plain,test",
            "javascript:void(0)",
            "note.md",
            "https://",
        ] {
            assert!(web_address(input).is_err());
        }
    }
}
