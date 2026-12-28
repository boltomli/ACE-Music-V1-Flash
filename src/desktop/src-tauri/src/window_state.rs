//! Where the main window was when the client last hid or quit, so it reopens there.
//!
//! Positions and sizes are kept in logical units. Physical pixels depend on the scale of the
//! display the window is on while they are applied, so a window saved on a Retina screen and
//! restored while it still sits on a 1x display came back twice as large on the wrong screen.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Runtime, WebviewWindow};

const FILE: &str = "window.json";
/// Matches the window's `min_inner_size`.
pub const MIN: (f64, f64) = (800.0, 600.0);
/// How much of the title bar must lie on a display for a saved position to be used.
const GRIP: f64 = 48.0;

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Saved {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub maximized: bool,
}

/// A display's usable rectangle in logical units: x, y, width, height.
pub type Area = (f64, f64, f64, f64);

impl Saved {
    /// The saved frame if its title bar can be grabbed on one of the displays, else `None`
    /// (the display it was on is gone). The size never goes below the window's minimum.
    pub fn placed(self, displays: &[Area]) -> Option<Saved> {
        let visible = displays.iter().any(|&(x, y, w, h)| {
            self.x + GRIP <= x + w
                && self.x + self.width - GRIP >= x
                && self.y >= y
                && self.y + GRIP <= y + h
        });
        (visible && self.width.is_finite() && self.height.is_finite()).then(|| Saved {
            width: self.width.max(MIN.0),
            height: self.height.max(MIN.1),
            ..self
        })
    }
}

fn path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join(FILE))
}

fn read<R: Runtime>(app: &AppHandle<R>) -> Option<Saved> {
    serde_json::from_slice(&std::fs::read(path(app)?).ok()?).ok()
}

/// A display without the menu bar, the Dock and the taskbar, in logical units.
pub fn area(monitor: &tauri::Monitor) -> Area {
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let at = area.position.to_logical::<f64>(scale);
    let size = area.size.to_logical::<f64>(scale);
    (at.x, at.y, size.width, size.height)
}

/// The connected displays.
pub fn displays<R: Runtime>(app: &AppHandle<R>) -> Vec<Area> {
    let monitors = app.available_monitors().unwrap_or_default();
    monitors.iter().map(area).collect()
}

/// The saved frame, if it still fits on a connected display.
pub fn load<R: Runtime>(app: &AppHandle<R>) -> Option<Saved> {
    read(app)?.placed(&displays(app))
}

/// The last frame seen while the window was on screen. Quitting can destroy the window
/// before the client exits, so the file is written from this.
#[derive(Default)]
pub struct Last(Mutex<Option<Saved>>);

/// Note the window's frame. A maximized or minimized window keeps the frame it had before,
/// so leaving maximize later returns to it.
pub fn track<R: Runtime>(window: &WebviewWindow<R>) {
    if window.is_minimized().unwrap_or(false) || !window.is_visible().unwrap_or(false) {
        return;
    }
    let last = window.state::<Last>();
    let mut last = last.0.lock().unwrap_or_else(|e| e.into_inner());
    let previous = last.or_else(|| read(window.app_handle()));
    let maximized = window.is_maximized().unwrap_or(false);
    *last = match (maximized, previous) {
        (true, Some(previous)) => Some(Saved {
            maximized,
            ..previous
        }),
        _ => {
            let (Ok(scale), Ok(at), Ok(size)) = (
                window.scale_factor(),
                window.outer_position(),
                window.inner_size(),
            ) else {
                return;
            };
            let at: LogicalPosition<f64> = at.to_logical(scale);
            let size: LogicalSize<f64> = size.to_logical(scale);
            Some(Saved {
                x: at.x,
                y: at.y,
                width: size.width,
                height: size.height,
                maximized,
            })
        }
    };
}

/// Write the last frame noted.
pub fn flush<R: Runtime>(app: &AppHandle<R>) {
    let Some(saved) = *app
        .state::<Last>()
        .0
        .lock()
        .unwrap_or_else(|e| e.into_inner())
    else {
        return;
    };
    let Some(file) = path(app) else {
        return;
    };
    if let Some(dir) = file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(bytes) = serde_json::to_vec_pretty(&saved) {
        let _ = std::fs::write(file, bytes);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LAPTOP: Area = (0.0, 25.0, 1728.0, 1092.0);
    const ABOVE: Area = (-416.0, -1440.0, 2560.0, 1415.0);
    const FRAME: Saved = Saved {
        x: 228.0,
        y: -1270.0,
        width: 1280.0,
        height: 850.0,
        maximized: false,
    };

    #[test]
    fn a_frame_on_any_connected_display_is_kept_in_logical_units() {
        assert_eq!(FRAME.placed(&[LAPTOP, ABOVE]), Some(FRAME));
        let laptop = Saved { y: 100.0, ..FRAME };
        assert_eq!(laptop.placed(&[LAPTOP]), Some(laptop));
    }

    #[test]
    fn a_frame_whose_display_is_gone_is_dropped() {
        assert_eq!(FRAME.placed(&[LAPTOP]), None);
        let off_left = Saved {
            x: -1270.0,
            y: 100.0,
            ..FRAME
        };
        assert_eq!(off_left.placed(&[LAPTOP]), None);
    }

    #[test]
    fn a_saved_size_never_goes_below_the_minimum() {
        let small = Saved {
            y: 100.0,
            width: 300.0,
            height: 200.0,
            ..FRAME
        };
        let placed = small.placed(&[LAPTOP]).unwrap();
        assert_eq!((placed.width, placed.height), MIN);
    }
}
