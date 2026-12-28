//! The small window that stands in for the main one while it is minimized: a desktop pet, or a
//! mini player.
//!
//! Its page is the service's /mini.html. The song keeps playing in the music page; the two pages
//! speak with each other through a BroadcastChannel. Like the music page it has no native
//! permissions: what it needs from the client (to be dragged, to change its size, the main
//! window) it asks for by opening an address below /__desktop/, which the client answers instead
//! of loading.

use crate::{launch::Launcher, menu_text::Current, window_state, window_state::Area};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::menu::{ContextMenu, Menu, MenuItem, PredefinedMenuItem};
use tauri::{
    AppHandle, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

pub const LABEL: &str = "mini";
const PAGE: &str = "/mini.html";
const FILE: &str = "mini.json";
/// Free space between the window and the edges of the display where it first appears.
const MARGIN: f64 = 12.0;

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Look {
    Pet,
    Player,
    /// What is known about the pet. It comes out of its egg on this card.
    Card,
}

impl Look {
    fn named(name: &str) -> Option<Look> {
        match name {
            "pet" => Some(Look::Pet),
            "player" => Some(Look::Player),
            "card" => Some(Look::Card),
            _ => None,
        }
    }

    fn name(self) -> &'static str {
        match self {
            Look::Pet => "pet",
            Look::Player => "player",
            Look::Card => "card",
        }
    }

    fn other(self) -> Look {
        match self {
            Look::Pet => Look::Player,
            Look::Player | Look::Card => Look::Pet,
        }
    }

    /// The window's size in logical units. mini.js tells the looks apart by it.
    fn size(self) -> (f64, f64) {
        match self {
            Look::Pet => (176.0, 196.0),
            Look::Player => (364.0, 136.0),
            Look::Card => (300.0, 520.0),
        }
    }
}

/// What a page asks the client for.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Request {
    /// The small window in this look, in place of the main one.
    Open(Look),
    /// The main window, in place of the small one.
    Main,
    Drag,
    Menu,
    /// End the client, the service and the models.
    Quit,
}

/// The request behind an address a page of the service opened, if it is one.
pub fn request(url: &Url, origin: &url::Origin) -> Option<Request> {
    if url.origin() != *origin {
        return None;
    }
    match url.path() {
        "/__desktop/mini" => url
            .query_pairs()
            .find(|(key, _)| key == "look")
            .and_then(|(_, look)| Look::named(&look))
            .map(Request::Open),
        "/__desktop/main" => Some(Request::Main),
        "/__desktop/mini/drag" => Some(Request::Drag),
        "/__desktop/mini/menu" => Some(Request::Menu),
        "/__desktop/quit" => Some(Request::Quit),
        _ => None,
    }
}

pub fn answer(app: &AppHandle, request: Request) {
    match request {
        Request::Open(look) => open(app, look),
        Request::Main => crate::show_window(app),
        Request::Drag => {
            if let Some(window) = app.get_webview_window(LABEL) {
                let _ = window.start_dragging();
            }
        }
        Request::Menu => {
            if let Err(error) = menu(app) {
                eprintln!("Menu of the small window: {error}");
            }
        }
        Request::Quit => crate::quit_completely(app),
    }
}

/// Where the window is and what it looks like, in logical units (see window_state).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
struct Place {
    x: f64,
    y: f64,
    look: Look,
}

#[derive(Default)]
pub struct State {
    place: Mutex<Option<Place>>,
    /// One thread at a time tells the page where the pointer is.
    following: AtomicBool,
    /// Whether the main window was minimized when it was last looked at.
    #[cfg(not(target_os = "macos"))]
    minimized: AtomicBool,
}

impl State {
    fn place(&self) -> std::sync::MutexGuard<'_, Option<Place>> {
        self.place.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// Where the window goes in a look: where it was, with the edges that are nearer to the
/// display's own kept when the size changes, or the bottom right corner of `home`.
fn position(look: Look, kept: Option<Place>, displays: &[Area], home: Area) -> (f64, f64) {
    let (width, height) = look.size();
    let old = kept.map(|place| (place, place.look.size()));
    let held = old.and_then(|(place, size)| {
        let middle = (place.x + size.0 / 2.0, place.y + size.1 / 2.0);
        displays
            .iter()
            .find(|&&(x, y, w, h)| (x..x + w).contains(&middle.0) && (y..y + h).contains(&middle.1))
            .map(|area| (place, size, *area))
    });
    let along = |at: f64, from: f64, to: f64, start: f64, length: f64| {
        let far = at + from / 2.0 > start + length / 2.0;
        let next = if far { at + from - to } else { at };
        next.clamp(start, (start + length - to).max(start))
    };
    match held {
        Some((place, size, (x, y, w, h))) => (
            along(place.x, size.0, width, x, w),
            along(place.y, size.1, height, y, h),
        ),
        None => (
            home.0 + home.2 - width - MARGIN,
            home.1 + home.3 - height - MARGIN,
        ),
    }
}

/// Ask the music page for the small window. The page answers with a request to open it; the
/// setup page, and the page of an older service that has no /mini.html, do not.
pub fn ask(app: &AppHandle, look: Look) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.eval(format!(
            "dispatchEvent(new CustomEvent('desktop-mini',{{detail:'{}'}}))",
            look.name()
        ));
    }
}

/// The main window was minimized or closed: what the person chose stands on the desktop.
pub fn minimized(app: &AppHandle) {
    if let Some(look) = Look::named(acemusic::settings::minimized()) {
        ask(app, look);
    }
}

fn open(app: &AppHandle, look: Look) {
    // WebView2 locks up when a window is made while an event of another one is handled.
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(error) = show(&app, look) {
            eprintln!("The small window could not be opened: {error}");
        }
    });
}

fn show(app: &AppHandle, look: Look) -> tauri::Result<()> {
    let state = app.state::<State>();
    let main = app.get_webview_window("main");
    let displays = window_state::displays(app);
    let home = main
        .as_ref()
        .and_then(|window| window.current_monitor().ok().flatten())
        .map(|monitor| window_state::area(&monitor))
        .or(displays.first().copied())
        .unwrap_or((0.0, 0.0, 1280.0, 800.0));
    let (width, height) = look.size();
    let (x, y) = {
        let mut place = state.place();
        let kept = place.or_else(|| read(app));
        let (x, y) = position(look, kept, &displays, home);
        *place = Some(Place { x, y, look });
        (x, y)
    };
    if let Some(window) = app.get_webview_window(LABEL) {
        window.set_size(LogicalSize::new(width, height))?;
        window.set_position(LogicalPosition::new(x, y))?;
    } else {
        let url = &app.state::<Arc<Launcher>>().url;
        let origin = url.origin();
        let handle = app.clone();
        let window = WebviewWindowBuilder::new(
            app,
            LABEL,
            WebviewUrl::External(url.join(PAGE).expect("static page address")),
        )
        .title("ACE Music")
        .inner_size(width, height)
        .position(x, y)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        // It appears beside what the person is doing and does not take the keyboard from it.
        .focused(false)
        .accept_first_mouse(true)
        .on_navigation(move |url| {
            if let Some(request) = request(url, &origin) {
                answer(&handle, request);
                return false;
            }
            url.origin() == origin && url.path() == PAGE
        })
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .build()?;
        follow_pointer(&window);
    }
    // The look it has is the one it comes back with, unless the person wants none.
    if look != Look::Card && acemusic::settings::minimized() != "none" {
        let _ = acemusic::settings::merge(&serde_json::json!({ "minimized": look.name() }));
    }
    if let Some(main) = main
        && main.is_visible().unwrap_or(false)
        && !main.is_minimized().unwrap_or(false)
    {
        main.minimize()?;
    }
    Ok(())
}

/// The main window is back, or the person put the small one away.
pub fn close(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        flush(app);
        let _ = window.destroy();
    }
}

/// Note where the window was moved to.
pub fn track(window: &WebviewWindow) {
    let (Ok(scale), Ok(at)) = (window.scale_factor(), window.outer_position()) else {
        return;
    };
    let at: LogicalPosition<f64> = at.to_logical(scale);
    if let Some(place) = window.state::<State>().place().as_mut() {
        (place.x, place.y) = (at.x, at.y);
    }
    // The pet dangles while it is carried.
    let _ = window.eval(format!("window.carried?.({})", at.x.round()));
}

fn read(app: &AppHandle) -> Option<Place> {
    let file = app.path().app_config_dir().ok()?.join(FILE);
    serde_json::from_slice(&std::fs::read(file).ok()?).ok()
}

/// Write the last place noted.
pub fn flush(app: &AppHandle) {
    let Some(place) = *app.state::<State>().place() else {
        return;
    };
    let (Ok(dir), Ok(bytes)) = (
        app.path().app_config_dir(),
        serde_json::to_vec_pretty(&place),
    ) else {
        return;
    };
    let _ = std::fs::create_dir_all(&dir);
    let _ = std::fs::write(dir.join(FILE), bytes);
}

fn menu(app: &AppHandle) -> tauri::Result<()> {
    let Some(window) = app.get_webview_window(LABEL) else {
        return Ok(());
    };
    let words = app.state::<Current>();
    let item = |id: &str, label: &str| {
        MenuItem::with_id(app, id, words.fill(label, &[]), true, None::<&str>)
    };
    let look = app
        .state::<State>()
        .place()
        .map_or(Look::Pet, |place| place.look);
    let (id, label) = match look.other() {
        Look::Pet => ("mini-pet", "mini_pet"),
        Look::Player | Look::Card => ("mini-player", "mini_player"),
    };
    let menu = Menu::with_items(
        app,
        &[
            &item("show", "show")?,
            &item(id, label)?,
            &item("mini-away", "mini_away")?,
            &PredefinedMenuItem::separator(app)?,
            &item("tray-stop", "stop")?,
        ],
    )?;
    if look == Look::Pet {
        menu.insert(&item("mini-card", "mini_card")?, 1)?;
    }
    menu.popup(window.as_ref().window())
}

/// Its page only hears of the pointer over a window that has the keyboard, which this one never
/// takes. The pet also looks where the pointer goes.
fn follow_pointer(window: &WebviewWindow) {
    let app = window.app_handle().clone();
    if app.state::<State>().following.swap(true, Ordering::AcqRel) {
        return;
    }
    std::thread::spawn(move || {
        let mut told = None;
        while let Some(window) = app.get_webview_window(LABEL) {
            if let Some(at) = pointer(&window)
                && told != Some(at)
            {
                told = Some(at);
                let _ = window.eval(format!("window.pointer?.({},{})", at.0, at.1));
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        app.state::<State>()
            .following
            .store(false, Ordering::Release);
    });
}

/// The pointer from the window's top left corner, in the page's pixels.
fn pointer(window: &WebviewWindow) -> Option<(i32, i32)> {
    let scale = window.scale_factor().ok()?;
    let cursor = window.cursor_position().ok()?;
    let corner = window.outer_position().ok()?;
    // macOS places everything in points; Tauri gives the cursor in the pixels of the first display.
    #[cfg(target_os = "macos")]
    let (x, y) = {
        let first = window.primary_monitor().ok()??.scale_factor();
        let corner: LogicalPosition<f64> = corner.to_logical(scale);
        (cursor.x / first - corner.x, cursor.y / first - corner.y)
    };
    #[cfg(not(target_os = "macos"))]
    let (x, y) = (
        (cursor.x - f64::from(corner.x)) / scale,
        (cursor.y - f64::from(corner.y)) / scale,
    );
    Some((x.round() as i32, y.round() as i32))
}

/// Hear when the main window is minimized and when it comes back. Tauri has no event for it:
/// macOS says so itself, elsewhere it is seen when the window's size or focus changes.
#[cfg(target_os = "macos")]
pub fn watch(window: &WebviewWindow) {
    use objc2_app_kit::{NSWindowDidDeminiaturizeNotification, NSWindowDidMiniaturizeNotification};
    use objc2_foundation::{NSNotification, NSNotificationCenter};

    let Ok(object) = window.ns_window() else {
        return;
    };
    // SAFETY: the pointer is the window's own NSWindow, and this runs on the main thread.
    let object = unsafe { &*object.cast::<objc2::runtime::AnyObject>() };
    let hear = |name, heard: fn(&AppHandle)| {
        let app = window.app_handle().clone();
        let block = block2::RcBlock::new(move |_: std::ptr::NonNull<NSNotification>| heard(&app));
        let observer = unsafe {
            NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
                Some(name),
                Some(object),
                None,
                &block,
            )
        };
        // The main window lives as long as the client.
        std::mem::forget(observer);
    };
    unsafe {
        hear(NSWindowDidMiniaturizeNotification, minimized);
        hear(NSWindowDidDeminiaturizeNotification, close);
    }
}

#[cfg(not(target_os = "macos"))]
pub fn main_window_changed(window: &WebviewWindow) {
    let app = window.app_handle();
    let now = window.is_minimized().unwrap_or(false);
    let before = app.state::<State>().minimized.swap(now, Ordering::AcqRel);
    if now && !before {
        minimized(app);
    } else if !now && window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false) {
        close(app);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LAPTOP: Area = (0.0, 25.0, 1728.0, 1092.0);
    const RIGHT: Area = (1728.0, 0.0, 2560.0, 1415.0);

    #[test]
    fn only_the_pages_of_the_service_can_ask() {
        let origin = Url::parse("http://127.0.0.1:23765").unwrap().origin();
        let ask = |address: &str| request(&address.parse().unwrap(), &origin);
        let at = |path: &str| ask(&format!("http://127.0.0.1:23765/__desktop/{path}"));
        assert_eq!(at("mini?look=pet"), Some(Request::Open(Look::Pet)));
        assert_eq!(at("mini?look=player"), Some(Request::Open(Look::Player)));
        assert_eq!(at("mini?look=card"), Some(Request::Open(Look::Card)));
        assert_eq!(at("main"), Some(Request::Main));
        assert_eq!(at("mini/drag"), Some(Request::Drag));
        assert_eq!(at("mini/menu"), Some(Request::Menu));
        assert_eq!(at("quit"), Some(Request::Quit));
        for other in ["mini", "mini?look=other", "setup", "quit/now", ""] {
            assert_eq!(at(other), None, "{other}");
        }
        assert_eq!(ask("http://127.0.0.1:9/__desktop/quit"), None);
        assert_eq!(ask("https://example.org/__desktop/quit"), None);
    }

    #[test]
    fn it_first_appears_in_the_corner_of_the_display_the_music_is_on() {
        let (x, y) = position(Look::Pet, None, &[LAPTOP, RIGHT], RIGHT);
        assert_eq!((x, y), (1728.0 + 2560.0 - 188.0, 1415.0 - 208.0));
        // Its display is gone: the corner again.
        let gone = Place {
            x: 9000.0,
            y: 40.0,
            look: Look::Pet,
        };
        assert_eq!(
            position(Look::Pet, Some(gone), &[LAPTOP], LAPTOP),
            (1540.0, 25.0 + 1092.0 - 208.0)
        );
    }

    #[test]
    fn a_change_of_look_keeps_the_nearer_edges_and_stays_on_the_display() {
        let from = |x, y, look: Look| {
            position(look.other(), Some(Place { x, y, look }), &[LAPTOP], LAPTOP)
        };
        // At the bottom right it grows to the left and shrinks towards the bottom.
        assert_eq!(from(1500.0, 900.0, Look::Pet), (1312.0, 960.0));
        // At the top left the corner stays.
        assert_eq!(from(20.0, 40.0, Look::Pet), (20.0, 40.0));
        // There and back is the same place.
        assert_eq!(from(1312.0, 960.0, Look::Player), (1500.0, 900.0));
        // Half outside comes back in.
        assert_eq!(from(-80.0, 40.0, Look::Pet), (0.0, 40.0));
    }
}
