#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! A small native shell around the same page served to browser users.
mod download;
mod launch;
#[cfg(any(target_os = "linux", test))]
mod media;
mod menu_text;
mod mini;
mod models;
mod question;
mod update;
mod window_state;

use launch::{Launcher, Progress};
use menu_text::Current;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{
    AppHandle, Manager, WebviewUrl, WebviewWindowBuilder,
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

#[tauri::command]
fn begin_setup(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Arc<Launcher>>,
) -> Result<(), String> {
    require_launcher(&window)?;
    state.start();
    Ok(())
}

#[tauri::command]
fn setup_status(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Arc<Launcher>>,
) -> Result<Progress, String> {
    require_launcher(&window)?;
    Ok(state.progress.lock().unwrap().clone())
}

/// Open the music page. A language chosen on the setup page since the page last opened is
/// handed to it, and the page keeps it as its own choice.
#[tauri::command]
fn open_studio(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Arc<Launcher>>,
    language: Option<String>,
) -> Result<(), String> {
    require_launcher(&window)?;
    if !state.progress.lock().unwrap().ready {
        return Err("Service is not ready".into());
    }
    // The page shows the desktop's own settings when it knows it is in the desktop.
    let mut url = state.url.clone();
    url.query_pairs_mut()
        .append_pair("client", "desktop")
        .append_pair("save_inputs", "1")
        .append_pair("save_score", "1");
    if let Some(language) = language.filter(|code| menu_text::supported(code)) {
        url.query_pairs_mut().append_pair("lang", &language);
    }
    window.navigate(url).map_err(|error| error.to_string())
}

/// The language chosen on the setup page: saved for the next start, and the native menus and
/// dialogs switch to it now.
#[tauri::command]
fn set_language(
    window: tauri::WebviewWindow,
    app: AppHandle,
    language: String,
) -> Result<(), String> {
    require_launcher(&window)?;
    if !menu_text::supported(&language) {
        return Err(format!("Unknown language {language}"));
    }
    acemusic::settings::merge(&serde_json::json!({ menu_text::SETTING: language }))
        .map_err(|error| error.to_string())?;
    let labels = menu_text::for_languages([language]);
    build_menus(&app, &labels).map_err(|error| error.to_string())?;
    *app.state::<Current>().0.lock().unwrap() = labels;
    Ok(())
}

/// The application menu and the tray menu, in the given labels. Their item ids stay the same,
/// so rebuilding them for another language keeps the handlers in `on_menu_event`.
fn build_menus(app: &AppHandle, labels: &HashMap<String, String>) -> tauri::Result<()> {
    // Quitting ends the service and the models too. The other way out says that it does not.
    let stop = MenuItem::with_id(app, "stop", &labels["stop"], true, Some("CmdOrCtrl+Q"))?;
    let quit = MenuItem::with_id(app, "quit", &labels["close"], true, None::<&str>)?;
    // macOS shows "⌘," in the menu of the icon as well; the shortcut itself is the application
    // menu's.
    let settings =
        |id: &str| MenuItem::with_id(app, id, &labels["settings"], true, Some("CmdOrCtrl+,"));
    let reconnect = MenuItem::with_id(app, "reconnect", &labels["reconnect"], true, None::<&str>)?;
    let reveal = MenuItem::with_id(app, "reveal", &labels["reveal"], true, None::<&str>)?;
    let setup = MenuItem::with_id(app, "setup", &labels["setup"], true, None::<&str>)?;
    let updates = MenuItem::with_id(
        app,
        "check-updates",
        &labels["check_updates"],
        true,
        None::<&str>,
    )?;
    let application = Submenu::with_items(
        app,
        "ACE Music",
        true,
        &[
            &updates,
            &PredefinedMenuItem::separator(app)?,
            &settings("settings")?,
            &setup,
            &reconnect,
            &reveal,
            &PredefinedMenuItem::separator(app)?,
            &quit,
            &stop,
        ],
    )?;
    // Native Edit items supply the standard macOS copy/paste shortcuts.
    let edit = Submenu::with_items(
        app,
        &labels["edit"],
        true,
        &[
            &PredefinedMenuItem::undo(app, Some(&labels["undo"]))?,
            &PredefinedMenuItem::redo(app, Some(&labels["redo"]))?,
            &PredefinedMenuItem::cut(app, Some(&labels["cut"]))?,
            &PredefinedMenuItem::copy(app, Some(&labels["copy"]))?,
            &PredefinedMenuItem::paste(app, Some(&labels["paste"]))?,
            &PredefinedMenuItem::select_all(app, Some(&labels["select_all"]))?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        &labels["window"],
        true,
        &[
            &PredefinedMenuItem::minimize(app, Some(&labels["minimize"]))?,
            &MenuItem::with_id(
                app,
                "mini-player",
                &labels["mini_player"],
                true,
                None::<&str>,
            )?,
        ],
    )?;
    app.set_menu(Menu::with_items(app, &[&application, &edit, &window])?)?;
    // The menu of the icon in the menu bar or the tray: open, settings, the update, quit. Its
    // items are handled with the application menu's.
    let tray_menu = Menu::with_items(
        app,
        &[
            &MenuItem::with_id(app, "show", &labels["show"], true, None::<&str>)?,
            &settings("tray-settings")?,
            &MenuItem::with_id(app, "tray-pet", &labels["mini_pet"], true, None::<&str>)?,
            &MenuItem::with_id(app, "tray-mini", &labels["mini_player"], true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
        ],
    )?;
    let mut update = "check_updates";
    if let Some((version, downloaded)) = update::known(app) {
        let text = labels["update_new"].replace("{version}", &version);
        tray_menu.append(&MenuItem::new(app, text, false, None::<&str>)?)?;
        update = if downloaded {
            "update_restart_now"
        } else {
            "update_install"
        };
    }
    tray_menu.append_items(&[
        &MenuItem::with_id(
            app,
            "tray-check-updates",
            &labels[update],
            true,
            None::<&str>,
        )?,
        &PredefinedMenuItem::separator(app)?,
        &MenuItem::with_id(app, "tray-stop", &labels["stop"], true, Some("CmdOrCtrl+Q"))?,
    ])?;
    if let Some(tray) = app.tray_by_id("main") {
        tray.set_menu(Some(tray_menu))?;
    }
    Ok(())
}

/// The icon's menu names a release that was found or downloaded.
pub(crate) fn refresh_menus(app: &AppHandle) {
    let labels = app.state::<Current>().0.lock().unwrap().clone();
    if let Err(error) = build_menus(app, &labels) {
        eprintln!("The menus could not be updated: {error}");
    }
}

/// Carry only known selections to Setup. The user still reviews the plan and starts the download.
fn setup_target(url: &tauri::Url) -> String {
    let choices: HashMap<_, _> = url.query_pairs().into_owned().collect();
    if let Some(task) = choices.get("task")
        && matches!(
            task.as_str(),
            "music" | "tts" | "sfx" | "studio" | "picture" | "clip" | "write"
        )
    {
        return format!("?task={task}#models");
    }
    if let (Some(lm), Some(dit)) = (choices.get("step_lm"), choices.get("step_dit"))
        && acemusic::addons::Step15::new(lm, &[dit]).is_ok()
    {
        let vae = choices
            .get("step_vae")
            .map(String::as_str)
            .filter(|name| acemusic::addons::STEP_VAES.contains(name))
            .unwrap_or(acemusic::addons::DEFAULT_VAE);
        return format!("?step_lm={lm}&step_dit={dit}&step_vae={vae}#models");
    }
    if let Some(model) = choices.get("add")
        && matches!(model.as_str(), "flash" | "yue2" | "step10" | "sheet")
    {
        return format!("?add={model}#models");
    }
    "#models".into()
}

/// Bring the window back, from the tray or a second launch.
fn open_launcher(app: &AppHandle, fragment: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let origin = if cfg!(windows) {
            "http://tauri.localhost"
        } else {
            "tauri://localhost"
        };
        let url = format!("{origin}/index.html{fragment}");
        let _ = window.navigate(url.parse().expect("static launcher URL"));
    }
}

/// Save where the window is while it is still on screen.
fn remember_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        window_state::track(&window);
    }
    window_state::flush(app);
}

fn show_window(app: &AppHandle) {
    mini::close(app);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// The settings of the music page. The setup page has none and is only shown.
fn show_settings(app: &AppHandle) {
    show_window(app);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.eval("dispatchEvent(new Event('desktop-settings'))");
    }
}

/// How the client is being left.
#[derive(Default)]
struct Leaving {
    /// The service goes on: the person chose that, or it could not be stopped.
    keep: AtomicBool,
    /// Everything is being ended; asking again changes nothing.
    ending: AtomicBool,
}

/// Ask in the window, wherever it was, before something is lost.
fn ask(app: &AppHandle, text: String, yes: &str) -> bool {
    show_window(app);
    let words = app.state::<Current>();
    let question = question::Question {
        text,
        buttons: vec![words.fill(yes, &[]), words.fill("cancel", &[])],
        grave: true,
        ..Default::default()
    };
    question::ask(app, &question) == Some(0)
}

/// Close the client and leave the service running.
fn leave_service(app: &AppHandle) {
    app.state::<Leaving>().keep.store(true, Ordering::Release);
    app.exit(0);
}

/// Take the windows away while the service ends, which takes a few seconds.
fn put_windows_away(app: &AppHandle) {
    remember_window(app);
    mini::close(app);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
}

/// End everything: the client, the service whoever started it, and with it every model process.
fn quit_completely(app: &AppHandle) {
    if app.state::<Leaving>().ending.swap(true, Ordering::AcqRel) {
        if question::open() {
            show_window(app);
        }
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        if end_everything(&app) {
            app.exit(0);
        } else {
            app.state::<Leaving>()
                .ending
                .store(false, Ordering::Release);
        }
    });
}

fn end_everything(app: &AppHandle) -> bool {
    let launcher = Arc::clone(app.state::<Arc<Launcher>>().inner());
    let words = app.state::<Current>();
    if launcher.activity().unwrap_or(false) && !ask(app, words.fill("quit_busy", &[]), "quit") {
        return false;
    }
    app.state::<Arc<models::Downloads>>().stop();
    put_windows_away(app);
    let Err(error) = launcher.stop() else {
        return true;
    };
    // It hangs, or something keeps it. Ending it by force loses what it has not written yet.
    let question = words.text("stop_failed_force", &format!("{error:#}"));
    if ask(app, question, "force") {
        match launcher.end() {
            Ok(()) => return true,
            Err(error) => {
                question::tell(app, words.text("stop_failed", &format!("{error:#}")));
            }
        }
    }
    show_window(app);
    false
}

/// Put the main window away and go on: the pet or the mini player takes its place, and the icon in
/// the menu bar or the tray brings the window back. Only quitting ends the program.
fn put_away(app: &AppHandle) {
    remember_window(app);
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    // macOS leaves an empty black screen behind when a window is hidden while it fills one.
    if cfg!(target_os = "macos") && window.is_fullscreen().unwrap_or(false) {
        let _ = window.set_fullscreen(false);
        let app = app.clone();
        std::thread::spawn(move || {
            for _ in 0..30 {
                std::thread::sleep(Duration::from_millis(100));
                if !window.is_fullscreen().unwrap_or(false) {
                    break;
                }
            }
            std::thread::sleep(Duration::from_millis(700));
            let _ = window.hide();
            mini::minimized(&app);
        });
    } else {
        let _ = window.hide();
        mini::minimized(app);
    }
}

/// Whether the main window shows the music page and not the setup page.
fn at_the_music(app: &AppHandle) -> bool {
    app.get_webview_window("main")
        .and_then(|window| window.url().ok())
        .is_some_and(|url| url.origin() == app.state::<Arc<Launcher>>().url.origin())
}

/// Close the client from its setup page. The service goes with it when this client started it; a
/// service that was already running when the client connected belongs to whoever started it.
fn leave(app: &AppHandle) {
    let launcher = Arc::clone(app.state::<Arc<Launcher>>().inner());
    if !launcher.owns_service() {
        remember_window(app);
        app.exit(0);
        return;
    }
    put_windows_away(app);
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(error) = launcher.stop() {
            let text = app
                .state::<Current>()
                .text("stop_failed_running", &format!("{error:#}"));
            show_window(&app);
            question::tell(&app, text);
            leave_service(&app);
            return;
        }
        app.exit(0);
    });
}

/// The Dock's Quit and the end of the session leave without a word. The service this client
/// started ends with it, as when the window is closed.
fn end_own_service(app: &AppHandle) {
    let launcher = app.state::<Arc<Launcher>>();
    if app.state::<Leaving>().keep.load(Ordering::Acquire) || !launcher.owns_service() {
        return;
    }
    if let Err(error) = launcher.stop() {
        eprintln!("The service could not be stopped: {error:#}");
    }
}

/// The computer, the recommended configuration and what is saved, for the setup page.
#[tauri::command]
fn onboarding_state(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Arc<Launcher>>,
) -> Result<serde_json::Value, String> {
    require_launcher(&window)?;
    // Another program on the port is reported when the service is started, not here.
    Ok(launch::onboarding(state.probe().unwrap_or(false)))
}

/// The page introduced this version; the next start goes straight to the music.
#[tauri::command]
fn news_seen(window: tauri::WebviewWindow) -> Result<(), String> {
    require_launcher(&window)?;
    acemusic::settings::merge(&serde_json::json!({"news_seen": acemusic::update::CURRENT}))
        .map_err(|error| error.to_string())
}

/// What a models folder holds, and what would be loaded for a wanted precision.
#[tauri::command]
fn inspect_models(
    window: tauri::WebviewWindow,
    path: String,
    precision: Option<String>,
) -> Result<serde_json::Value, String> {
    require_launcher(&window)?;
    let root = std::path::Path::new(path.trim());
    let mut result = serde_json::json!(acemusic::models::inspect(
        root,
        precision
            .as_deref()
            .and_then(acemusic::plan::Precision::parse),
    ));
    result["audiocpp"] = serde_json::json!(acemusic::audio_models::installed(root));
    result["pictures"] = serde_json::json!(
        [false, true]
            .map(|video| acemusic::pictures::installed(root, video))
            .concat()
    );
    result["writers"] = serde_json::json!(acemusic::llama::installed(root));
    let pi = acemusic::pi::missing_bytes().is_ok_and(|bytes| bytes == 0);
    result["online"] = if pi {
        serde_json::json!(["pi"])
    } else {
        serde_json::json!([])
    };
    result["online_ready"] = serde_json::json!(pi);
    result["writer_engine_ready"] = serde_json::json!(acemusic::llama::engine().is_some());
    result["picture_engine_ready"] = serde_json::json!(acemusic::pictures::engine().is_some());
    result["audio_engine_ready"] = serde_json::json!(acemusic::audio_engine::ready());
    Ok(result)
}

/// The native folder dialog. Async: the dialog must not block the window's thread.
#[tauri::command]
async fn pick_folder(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<Option<String>, String> {
    require_launcher(&window)?;
    Ok(app
        .dialog()
        .file()
        .blocking_pick_folder()
        .and_then(|folder| folder.into_path().ok())
        .map(|folder| folder.to_string_lossy().into_owned()))
}

/// Choose where the Python environment goes. Names the folder it is in from now on, and the one
/// that still holds the earlier environment.
#[tauri::command]
async fn pick_runtime_folder(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<Option<serde_json::Value>, String> {
    require_launcher(&window)?;
    let Some(folder) = app
        .dialog()
        .file()
        .blocking_pick_folder()
        .and_then(|folder| folder.into_path().ok())
    else {
        return Ok(None);
    };
    let before = acemusic::runtime::root();
    let folder = acemusic::runtime::choose_root(&folder).map_err(|error| format!("{error:#}"))?;
    let left =
        (folder != before && acemusic::runtime::holds_environments(&before)).then_some(before);
    Ok(Some(serde_json::json!({"folder": folder, "left": left})))
}

/// What a model download would fetch for this computer, and how much of it is missing.
/// Async: the hub is asked over the network.
#[tauri::command]
async fn models_offer(
    window: tauri::WebviewWindow,
    request: models::Request,
) -> Result<serde_json::Value, serde_json::Value> {
    let other = |message: String| serde_json::json!({"kind": "other", "message": message});
    require_launcher(&window).map_err(other)?;
    tauri::async_runtime::spawn_blocking(move || models::offer(&request))
        .await
        .map_err(|error| other(error.to_string()))?
        .map_err(|error| models::failure(&error))
}

#[tauri::command]
fn download_models(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Arc<models::Downloads>>,
    launcher: tauri::State<'_, Arc<Launcher>>,
    request: models::Request,
) -> Result<(), String> {
    require_launcher(&window)?;
    let launcher = Arc::clone(&launcher);
    state.start(request, move |announce| {
        launcher.release_for_models(announce)
    });
    Ok(())
}

#[tauri::command]
fn download_status(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Arc<models::Downloads>>,
) -> Result<models::Status, String> {
    require_launcher(&window)?;
    Ok(state.status.lock().unwrap().clone())
}

#[tauri::command]
fn stop_download(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Arc<models::Downloads>>,
) -> Result<(), String> {
    require_launcher(&window)?;
    state.stop();
    Ok(())
}

/// Save the setup page's choices, then (re)start the service with them.
#[tauri::command]
fn apply_setup(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Arc<Launcher>>,
    models: Option<String>,
    launch: serde_json::Value,
    sheetsage2: bool,
) -> Result<(), String> {
    require_launcher(&window)?;
    launch::save_setup(models.as_deref(), &launch, sheetsage2)
        .map_err(|error| format!("{error:#}"))?;
    state.restart();
    Ok(())
}

/// App-defined commands also check the caller, independently of plugin permissions.
/// The HTTP music page keeps using its existing API and has no setup/native bridge.
fn require_launcher(window: &tauri::WebviewWindow) -> Result<(), String> {
    let url = window.url().map_err(|error| error.to_string())?;
    if window.label() == "main"
        && (url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost"))
    {
        Ok(())
    } else {
        Err("This action is only available from the bundled setup page".into())
    }
}

fn main() {
    #[cfg(target_os = "linux")]
    media::add_system_plugins();
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show_window(app)
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // The plugin's own link script would hand a target="_blank" click to IPC, which the
        // served music page may not use (it has no IPC permissions), so the click was dropped.
        // Without it the click reaches on_navigation below, which opens the system browser.
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .on_window_event(|window, event| {
            if window.label() == mini::LABEL {
                if matches!(event, tauri::WindowEvent::Moved(_))
                    && let Some(window) = window.app_handle().get_webview_window(mini::LABEL)
                {
                    mini::track(&window);
                }
                return;
            }
            #[cfg(not(target_os = "macos"))]
            if matches!(
                event,
                tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Focused(_)
            ) && let Some(window) = window.app_handle().get_webview_window(window.label())
            {
                mini::main_window_changed(&window);
            }
            if matches!(
                event,
                tauri::WindowEvent::Moved(_)
                    | tauri::WindowEvent::Resized(_)
                    | tauri::WindowEvent::Focused(true)
            ) && let Some(window) = window.app_handle().get_webview_window(window.label())
            {
                window_state::track(&window);
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // On macOS, destroying the last window can leave an invisible
                // single-instance app: the window is hidden or the client exits.
                api.prevent_close();
                if at_the_music(window.app_handle()) {
                    put_away(window.app_handle());
                } else {
                    leave(window.app_handle());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            begin_setup,
            setup_status,
            open_studio,
            set_language,
            onboarding_state,
            news_seen,
            inspect_models,
            pick_folder,
            pick_runtime_folder,
            apply_setup,
            models_offer,
            download_models,
            download_status,
            stop_download
        ])
        .setup(|app| {
            let mut launcher = Launcher::new()?;
            // A service at an address the user named is the one they want.
            if std::env::var_os("ACEMUSIC_HOST").is_none() {
                let app = app.handle().clone();
                launcher.replace = Some(Box::new(move || {
                    let words = app.state::<Current>();
                    let question = question::Question {
                        text: words.fill("other_version", &[]),
                        buttons: vec![
                            words.fill("other_version_restart", &[]),
                            words.fill("other_version_keep", &[]),
                        ],
                        ..Default::default()
                    };
                    question::ask(&app, &question) == Some(0)
                }));
            }
            let launcher = Arc::new(launcher);
            let origin = launcher.url.origin();
            app.manage(launcher);
            app.manage(download::LastDownload::default());
            app.manage(update::Pending::default());
            app.manage(update::Found::default());
            app.manage(window_state::Last::default());
            app.manage(mini::State::default());
            app.manage(Leaving::default());
            app.manage(Arc::new(models::Downloads::default()));
            // The language chosen on the setup page, else the system's.
            let saved = acemusic::settings::read()[menu_text::SETTING]
                .as_str()
                .map(str::to_owned);
            let labels =
                menu_text::for_languages(saved.into_iter().chain(sys_locale::get_locales()));
            // The icon in the menu bar or the tray, with the menu from build_menus. On macOS a
            // click opens the menu, as with every icon there; elsewhere it shows the window
            // and the right button opens the menu.
            let mut tray = TrayIconBuilder::with_id("main")
                .tooltip("ACE Music")
                .show_menu_on_left_click(cfg!(target_os = "macos"))
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                        && !cfg!(target_os = "macos")
                    {
                        show_window(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;
            build_menus(app.handle(), &labels)?;
            app.manage(Current(Mutex::new(labels)));
            let handle = app.handle().clone();
            let downloads = app.handle().clone();
            let exports = downloads.clone();
            let download_origin = origin.clone();
            let links = app.handle().clone();
            let setup = app.handle().clone();
            let updates = app.handle().clone();
            let small = app.handle().clone();
            // Reopen the window where it was last hidden or closed, in logical units so a
            // window moved between displays of different scales comes back the same size.
            let saved = window_state::load(app.handle());
            let (width, height) = saved.map_or((1280.0, 850.0), |s| (s.width, s.height));
            let mut builder =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title("ACE Music")
                    .inner_size(width, height)
                    .min_inner_size(window_state::MIN.0, window_state::MIN.1);
            if let Some(saved) = saved {
                builder = builder.position(saved.x, saved.y);
            }
            let window = builder
                // Tauri's native drop handler claims every drag over the window, so the
                // page never sees dragover/drop (a library song into the reference slot).
                // The shell does not use native file drops.
                .disable_drag_drop_handler()
                .on_navigation(move |url| {
                    // The service encodes audio before returning any headers. Stop the
                    // navigation here so a cancelled Save As never starts an export.
                    if let Some((source, name)) = download::audio_export(url, &origin) {
                        download::save(exports.clone(), download::Source::Service(source), name);
                        return false;
                    }
                    if url.origin() == origin && url.path() == download::INPUTS_PATH {
                        if let Some((source, name)) = download::inputs_export(url, &origin) {
                            download::save(exports.clone(), source, name);
                        }
                        return false;
                    }
                    if url.origin() == origin && url.path() == download::SCORE_PATH {
                        if let Some((source, name)) = download::score_export(url, &origin) {
                            download::save(exports.clone(), source, name);
                        }
                        return false;
                    }
                    if let Some(request) = mini::request(url, &origin) {
                        mini::answer(&small, request);
                        return false;
                    }
                    // The HTTP page can navigate back to setup. Only the bundled
                    // launcher may call native download or installation commands.
                    if url.origin() == origin && url.path() == "/__desktop/setup" {
                        let app = setup.clone();
                        let target = setup_target(url);
                        let _ = setup.run_on_main_thread(move || open_launcher(&app, &target));
                        return false;
                    }
                    // "Check now" in the music page's settings: the client checks, the page
                    // stays where it is.
                    if url.origin() == origin && url.path() == update::PAGE_REQUEST {
                        update::check(&updates, update::Trigger::Asked);
                        return false;
                    }
                    // Local launcher origins differ between Tauri platforms. Only
                    // the configured music service may replace the launcher page.
                    if url.origin() == origin
                        || matches!(url.scheme(), "tauri" | "about")
                        || matches!(url.host_str(), Some("tauri.localhost"))
                    {
                        return true;
                    }
                    if matches!(url.scheme(), "http" | "https") {
                        let _ = handle.opener().open_url(url.as_str(), None::<&str>);
                    }
                    false
                })
                .on_new_window(move |url, _| {
                    if matches!(url.scheme(), "http" | "https") {
                        let _ = links.opener().open_url(url.as_str(), None::<&str>);
                    }
                    tauri::webview::NewWindowResponse::Deny
                })
                .on_download(move |_webview, event| match event {
                    tauri::webview::DownloadEvent::Requested { url, destination } => {
                        if url.origin() != download_origin {
                            return false;
                        }
                        // A page from an older service may still create blob links.
                        // Only the originating WebView can read their contents.
                        if url.scheme() == "blob" {
                            return true;
                        }
                        let name = destination
                            .file_name()
                            .and_then(|s| s.to_str())
                            .unwrap_or("download");
                        // The WebView callback may run on the UI thread. Cancel
                        // its download and save through a worker after Save As.
                        download::save(
                            downloads.clone(),
                            download::Source::Service(url),
                            name.to_owned(),
                        );
                        false
                    }
                    tauri::webview::DownloadEvent::Finished { .. } => true,
                    _ => true,
                })
                .build()?;
            if saved.is_some_and(|s| s.maximized)
                && let Some(window) = app.get_webview_window("main")
            {
                let _ = window.maximize();
            }
            #[cfg(target_os = "macos")]
            mini::watch(&window);
            #[cfg(not(target_os = "macos"))]
            let _ = window;
            update::watch(app.handle());
            Ok(())
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            "reveal" => {
                if let Some(path) = app
                    .state::<download::LastDownload>()
                    .0
                    .lock()
                    .unwrap()
                    .as_ref()
                {
                    let _ = app.opener().reveal_item_in_dir(path);
                }
            }
            // "#setup" opens the setup steps even when setup was completed before.
            id @ ("reconnect" | "setup") => {
                open_launcher(app, if id == "setup" { "#setup" } else { "" });
            }
            "show" => show_window(app),
            "settings" | "tray-settings" => show_settings(app),
            "check-updates" | "tray-check-updates" => {
                show_window(app);
                update::check(app, update::Trigger::Asked);
            }
            "mini-pet" | "tray-pet" => mini::ask(app, mini::Look::Pet),
            "mini-player" | "tray-mini" => mini::ask(app, mini::Look::Player),
            "mini-card" => mini::ask(app, mini::Look::Card),
            "mini-away" => mini::close(app),
            "quit" => leave_service(app),
            "stop" | "tray-stop" => quit_completely(app),
            _ => {}
        })
        .build(tauri::generate_context!())
        .expect("Could not start ACE Music desktop")
        .run(|app, event| match event {
            // A release downloaded and left for later is installed as the client quits.
            // The Dock's Quit ends the client without a close request, and the window may
            // already be gone: write the frame noted while it moved.
            tauri::RunEvent::Exit => {
                window_state::flush(app);
                mini::flush(app);
                end_own_service(app);
                update::install_on_exit(app);
            }
            // The Dock icon. macOS brings a minimized window back by itself only when no other
            // window is on screen, and the small one is.
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } => show_window(app),
            _ => {}
        });
}

#[cfg(test)]
mod tests {
    use super::setup_target;

    #[test]
    fn setup_opens_on_the_kind_of_model_the_page_asked_for() {
        let target = |query: &str| {
            setup_target(
                &format!("http://127.0.0.1/__desktop/setup{query}")
                    .parse()
                    .unwrap(),
            )
        };
        for task in ["music", "tts", "sfx", "studio", "picture", "clip", "write"] {
            assert_eq!(
                target(&format!("?task={task}")),
                format!("?task={task}#models")
            );
        }
        assert_eq!(target("?task=other"), "#models");
        assert_eq!(target(""), "#models");
    }
}
