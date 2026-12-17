use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::{Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

#[derive(Default, Serialize, Deserialize)]
struct Placement {
    normal: Option<Bounds>,
    maximized: bool,
}
#[derive(Serialize, Deserialize)]
struct Bounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

fn load(dir: &Path) -> Placement {
    std::fs::read(dir.join("window.json"))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

pub fn save(window: &WebviewWindow) {
    if window.label() != "main" || window.is_minimized().unwrap_or(true) {
        return;
    }
    let Ok(dir) = crate::profile::data_dir(window.app_handle()) else {
        return;
    };
    let mut state = load(&dir);
    state.maximized = window.is_maximized().unwrap_or(false);
    if !state.maximized
        && let (Ok(p), Ok(s)) = (window.outer_position(), window.inner_size())
    {
        state.normal = Some(Bounds {
            x: p.x,
            y: p.y,
            width: s.width,
            height: s.height,
        });
    }
    let _ = crate::history::persist(&dir.join("window.json"), &state);
}

pub fn restore(window: &WebviewWindow, dir: &Path) {
    let state = load(dir);
    if let Some(b) = state.normal
        && let Ok(monitors) = window.available_monitors()
    {
        for monitor in monitors {
            let area = monitor.work_area();
            let p = area.position;
            let s = area.size;
            if !visible(&b, p, s) {
                continue;
            }
            let _ = window.set_position(PhysicalPosition::new(b.x, b.y));
            let _ = window.set_size(PhysicalSize::new(
                b.width.min(s.width),
                b.height.min(s.height),
            ));
            break;
        }
    }
    if state.maximized {
        let _ = window.maximize();
    }
}

// Keep enough of the title bar on a connected monitor to drag the window.
fn visible(b: &Bounds, p: PhysicalPosition<i32>, s: PhysicalSize<u32>) -> bool {
    b.width > 0
        && b.height > 0
        && b.x >= p.x
        && b.y >= p.y
        && i64::from(b.x) + 100 <= i64::from(p.x) + i64::from(s.width)
        && i64::from(b.y) + 40 <= i64::from(p.y) + i64::from(s.height)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_disconnected_display_and_offscreen_title_bar() {
        let mut b = Bounds {
            x: -1500,
            y: 50,
            width: 1200,
            height: 800,
        };
        let size = PhysicalSize::new(1920, 1080);
        let primary = PhysicalPosition::new(0, 0);
        assert!(visible(&b, PhysicalPosition::new(-1920, 0), size));
        assert!(!visible(&b, primary, size));
        b.x = 1910;
        assert!(!visible(&b, primary, size));
        b.x = i32::MAX;
        assert!(!visible(&b, primary, size));
    }
}
