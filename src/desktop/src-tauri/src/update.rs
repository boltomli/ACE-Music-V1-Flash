//! The client updates itself from the release's `latest.json` (Tauri's updater, which checks
//! each installer's signature against the public key in tauri.conf.json). It checks at start
//! and once a day while it runs (every 15 minutes while the release server cannot be reached,
//! so a client started offline finds a release soon after it comes online), unless the music page's settings turned that off, and when
//! asked from its menus or the page's "Check now".
//!
//! By default it installs only what the user accepts in a native dialog. With "Download
//! updates automatically" on, a release found by an automatic check is downloaded (and its
//! signature checked) in the background first; the user then restarts into it now, or it is
//! installed when the client quits. Installing stops the service this client started, so it
//! is never done while a song is being generated without the user saying so.
use crate::{launch::Launcher, menu_text::Current};
use acemusic::mirrors;
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
};
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{
    DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult,
};
use tauri_plugin_updater::{Update, UpdaterExt};

/// The path the music page opens for "Check now". The client intercepts it in
/// `on_navigation`; the page has no native bridge of its own.
pub const PAGE_REQUEST: &str = "/__desktop/update";

/// How often a client that stays open checks again.
const DAILY: Duration = Duration::from_secs(24 * 3600);

/// How soon a client that could not reach the release server tries again.
const RETRY: Duration = Duration::from_secs(15 * 60);

/// Whether the last automatic check reached the release server.
static REACHED: AtomicBool = AtomicBool::new(true);

/// One check or installation at a time: a second request while one runs is dropped.
static BUSY: AtomicBool = AtomicBool::new(false);

/// A release downloaded and verified, waiting to be installed (now, or when the client quits).
#[derive(Default)]
pub struct Pending(Mutex<Download<(Update, Vec<u8>)>>);

/// The version of a release that was found and is not installed or skipped.
#[derive(Default)]
pub struct Found(Mutex<Option<String>>);

/// The release that waits, and whether it has been downloaded, for the icon's menu.
pub fn known(app: &AppHandle) -> Option<(String, bool)> {
    let downloaded = app
        .state::<Pending>()
        .0
        .lock()
        .unwrap()
        .package()
        .map(|(update, _)| (update.version.clone(), true));
    downloaded.or_else(|| {
        let found = app.state::<Found>().0.lock().unwrap().clone();
        found.map(|version| (version, false))
    })
}

fn remember(app: &AppHandle, version: Option<&str>) {
    *app.state::<Found>().0.lock().unwrap() = version.map(str::to_owned);
    crate::refresh_menus(app);
}

/// After a failed install, keep the verified bytes in this process. Quitting
/// must not retry a failed installation behind the user's back.
#[derive(Default)]
enum Download<T> {
    #[default]
    Empty,
    Ready(T),
    Retry(T),
}

impl<T> Download<T> {
    fn package(&self) -> Option<&T> {
        match self {
            Self::Empty => None,
            Self::Ready(package) | Self::Retry(package) => Some(package),
        }
    }

    fn defer(&mut self) {
        *self = match std::mem::take(self) {
            Self::Retry(package) => Self::Ready(package),
            other => other,
        };
    }
}

/// Take exclusive ownership before stopping the service. The exit callback
/// can run during installation, so never hold the lock across either call.
fn try_install<T>(
    pending: &Mutex<Download<T>>,
    restart: bool,
    install: impl FnOnce(&T) -> Result<(), String>,
) -> Result<(), String> {
    let package = {
        let mut slot = pending.lock().unwrap();
        if !restart && matches!(*slot, Download::Retry(_)) {
            return Ok(());
        }
        match std::mem::take(&mut *slot) {
            Download::Empty => return Ok(()),
            Download::Ready(package) | Download::Retry(package) => package,
        }
    };
    if let Err(error) = install(&package) {
        *pending.lock().unwrap() = Download::Retry(package);
        return Err(error);
    }
    Ok(())
}

/// What started a check. At start, finding nothing and failing are not reported, and a
/// version the user skipped is not offered again.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Trigger {
    Start,
    Asked,
}

/// Check at start, then once a day while the client runs.
pub fn watch(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        // Let the window open first: the offer is a dialog over it.
        std::thread::sleep(Duration::from_secs(3));
        loop {
            REACHED.store(true, Ordering::Release);
            check_now(&app, Trigger::Start);
            std::thread::sleep(next_check(REACHED.load(Ordering::Acquire)));
        }
    });
}

/// A day after a check that reached the release server; soon after one that did not.
fn next_check(reached: bool) -> Duration {
    if reached { DAILY } else { RETRY }
}

/// Check for a newer release on a thread of its own, and offer it.
pub fn check(app: &AppHandle, trigger: Trigger) {
    let app = app.clone();
    std::thread::spawn(move || check_now(&app, trigger));
}

fn check_now(app: &AppHandle, trigger: Trigger) {
    if trigger == Trigger::Start && !acemusic::update::automatic(&acemusic::settings::read()) {
        return;
    }
    if BUSY.swap(true, Ordering::AcqRel) {
        return;
    }
    run(app, trigger);
    BUSY.store(false, Ordering::Release);
}

/// Ask the release manifest; `ACEMUSIC_UPDATE_URL` replaces it, as for the command line.
fn find(app: &AppHandle) -> Result<Option<Update>, String> {
    let endpoints = acemusic::update::manifest_urls()
        .iter()
        .map(|url| url.parse())
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("{error}"))?;
    let updater = app
        .updater_builder()
        .endpoints(endpoints)
        .and_then(|builder| builder.timeout(Duration::from_secs(30)).build())
        .map_err(|error| error.to_string())?;
    tauri::async_runtime::block_on(updater.check()).map_err(|error| error.to_string())
}

fn message(app: &AppHandle, text: String, kind: MessageDialogKind) {
    app.dialog()
        .message(text)
        .title("ACE Music")
        .kind(kind)
        .blocking_show();
}

fn run(app: &AppHandle, trigger: Trigger) {
    let current = app.package_info().version.to_string();
    let labels = app.state::<Current>();
    // A release already downloaded is offered again from the menu without asking the network.
    let waiting = app
        .state::<Pending>()
        .0
        .lock()
        .unwrap()
        .package()
        .map(|(update, _)| update.version.clone());
    if let Some(version) = waiting {
        if trigger == Trigger::Asked {
            offer_restart(app, &version);
        }
        return;
    }
    let update = match find(app) {
        Ok(Some(update)) => update,
        Ok(None) => {
            remember(app, None);
            if trigger == Trigger::Asked {
                let text = labels.fill("update_latest", &[("current", &current)]);
                message(app, text, MessageDialogKind::Info);
            }
            return;
        }
        Err(error) => {
            eprintln!("Update check failed: {error}");
            REACHED.store(false, Ordering::Release);
            if trigger == Trigger::Asked {
                let text = labels.fill("update_failed", &[("error", &error)]);
                message(app, text, MessageDialogKind::Error);
            }
            return;
        }
    };
    let settings = acemusic::settings::read();
    let skipped = settings[acemusic::update::SKIPPED]
        .as_str()
        .map(|version| version.trim_start_matches('v') == update.version)
        .unwrap_or(false);
    if trigger == Trigger::Start && skipped {
        return;
    }
    remember(app, Some(&update.version));
    if trigger == Trigger::Start && acemusic::update::auto_download(&settings) {
        // Download quietly; a failure is tried again at the next check.
        match download(app, &update, false) {
            Ok(bytes) => {
                let version = update.version.clone();
                *app.state::<Pending>().0.lock().unwrap() = Download::Ready((update, bytes));
                remember(app, Some(&version));
                offer_restart(app, &version);
            }
            Err(error) => eprintln!("Update download failed: {error}"),
        }
        return;
    }
    let install = labels.fill("update_install", &[]);
    let skip = labels.fill("update_skip", &[]);
    let later = labels.fill("update_later", &[]);
    let text = labels.fill(
        "update_available",
        &[("version", &update.version), ("current", &current)],
    );
    let answer = app
        .dialog()
        .message(text)
        .title("ACE Music")
        .buttons(MessageDialogButtons::YesNoCancelCustom(
            install.clone(),
            skip.clone(),
            later,
        ))
        .blocking_show_with_result();
    match answer {
        MessageDialogResult::Custom(choice) if choice == install => {
            let result = download(app, &update, true).and_then(|bytes| {
                let version = update.version.clone();
                *app.state::<Pending>().0.lock().unwrap() = Download::Ready((update, bytes));
                remember(app, Some(&version));
                if generating(app) {
                    // Asked to install, but a song is in progress: let the user decide.
                    offer_restart(app, &version);
                    Ok(())
                } else {
                    install_pending(app, true)
                }
            });
            if let Err(error) = result {
                let text = labels.fill("update_failed", &[("error", &error)]);
                message(app, text, MessageDialogKind::Error);
            }
        }
        MessageDialogResult::Custom(choice) if choice == skip => {
            let _ = acemusic::update::save_choices(&serde_json::json!({"skip": update.version}));
            remember(app, None);
        }
        _ => {}
    }
}

/// A downloaded release: restart into it now, or install it when the client quits.
fn offer_restart(app: &AppHandle, version: &str) {
    let labels = app.state::<Current>();
    let busy = generating(app);
    let text = labels.fill(
        if busy {
            "update_ready_busy"
        } else {
            "update_ready"
        },
        &[("version", version)],
    );
    let now = labels.fill("update_restart_now", &[]);
    let on_quit = labels.fill("update_on_quit", &[]);
    let answer = app
        .dialog()
        .message(text)
        .title("ACE Music")
        .buttons(MessageDialogButtons::OkCancelCustom(
            now.clone(),
            on_quit.clone(),
        ))
        .blocking_show_with_result();
    if matches!(&answer, MessageDialogResult::Custom(choice) if choice == &on_quit) {
        app.state::<Pending>().0.lock().unwrap().defer();
    } else if (matches!(answer, MessageDialogResult::Ok)
        || matches!(answer, MessageDialogResult::Custom(choice) if choice == now))
        && let Err(error) = install_pending(app, true)
    {
        let text = labels.fill("update_failed", &[("error", &error)]);
        message(app, text, MessageDialogKind::Error);
    }
}

/// Whether the service has a song being generated or waiting: installing would stop it.
fn generating(app: &AppHandle) -> bool {
    // If the service cannot report its state, ask before interrupting it.
    app.state::<Arc<Launcher>>().activity().unwrap_or(true)
}

/// Download a release from where it arrives best, else from the next place.
fn download(app: &AppHandle, update: &Update, shown: bool) -> Result<Vec<u8>, String> {
    let places = mirrors::fastest_first(mirrors::places(update.download_url.as_str(), None));
    let mut result = Err("No address to download from".into());
    for place in places {
        let Ok(url) = place.url.parse() else { continue };
        let mut update = update.clone();
        update.download_url = url;
        result = download_there(app, &update, shown);
        if result.is_ok() {
            break;
        }
    }
    result
}

/// Download a release and check its signature; with `shown`, the window title follows the
/// progress.
fn download_there(app: &AppHandle, update: &Update, shown: bool) -> Result<Vec<u8>, String> {
    let window = app.get_webview_window("main").filter(|_| shown);
    let labels = app.state::<Current>();
    let mut received = 0usize;
    let mut percent_shown = None;
    let downloaded = tauri::async_runtime::block_on(update.download(
        |chunk, total| {
            received += chunk;
            let percent = total
                .filter(|total| *total > 0)
                .map(|total| (received as u64 * 100 / total).min(100));
            if percent != percent_shown {
                percent_shown = percent;
                if let (Some(window), Some(percent)) = (&window, percent) {
                    let title =
                        labels.fill("update_downloading", &[("percent", &percent.to_string())]);
                    let _ = window.set_title(&title);
                }
            }
        },
        || {},
    ));
    if let Some(window) = &window {
        let _ = window.set_title("ACE Music");
    }
    downloaded.map_err(|error| error.to_string())
}

/// Normal quit already stops the owned service. If it is still alive at
/// Exit, the user chose to keep it running or shutdown failed. In either case
/// defer the installer. Only an explicit restart may initiate a stop here.
fn prepare_service(
    owns_service: bool,
    restart: bool,
    stop: impl FnOnce() -> anyhow::Result<()>,
) -> anyhow::Result<bool> {
    if !owns_service {
        return Ok(true);
    }
    if !restart {
        return Ok(false);
    }
    stop()?;
    Ok(true)
}

/// Install the waiting release: stop the service this client started (the installer replaces
/// its program and the new client starts the new one), install, and restart when asked. A
/// service someone else started keeps running.
fn install_pending(app: &AppHandle, restart: bool) -> Result<(), String> {
    let pending = app.state::<Pending>();
    let launcher = app.state::<Arc<Launcher>>();
    let labels = app.state::<Current>();
    try_install(&pending.0, restart, |(update, bytes)| {
        let ready = prepare_service(launcher.owns_service(), restart, || {
            launcher.stop_for_update()
        })
        .map_err(|error| labels.text("stop_failed", &format!("{error:#}")))?;
        if !ready {
            return Ok(());
        }
        // On Windows the installer takes over here and the client exits.
        update.install(bytes).map_err(|error| error.to_string())?;
        if restart {
            app.restart();
        }
        Ok(())
    })
    .map_err(|error| {
        if restart {
            let hint = labels.fill(
                "update_retry",
                &[("check", &labels.fill("check_updates", &[]))],
            );
            format!("{error}\n\n{hint}")
        } else {
            error
        }
    })
}

/// When the client quits with a release downloaded and not yet installed, install it.
pub fn install_on_exit(app: &AppHandle) {
    if let Err(error) = install_pending(app, false) {
        eprintln!("Update install failed: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::{DAILY, Download, RETRY, next_check, try_install};
    use std::sync::Mutex;

    #[test]
    fn an_offline_client_checks_again_soon() {
        assert_eq!(next_check(true), DAILY);
        assert_eq!(next_check(false), RETRY);
        assert!(RETRY < DAILY);
    }

    #[test]
    fn failed_stop_keeps_verified_bytes_for_an_explicit_retry() {
        let signed = vec![1_u8, 2, 3];
        let original = signed.as_ptr();
        let pending = Mutex::new(Download::Ready(signed));
        let result = try_install(&pending, true, |_| Err("stop failed".to_string()));
        assert_eq!(result.unwrap_err(), "stop failed");
        try_install(&pending, false, |_| panic!("unexpected exit install")).unwrap();
        try_install(&pending, true, |bytes| {
            // No second download or copy. Reentrant exit cannot install twice.
            assert_eq!(bytes.as_ptr(), original);
            try_install(&pending, false, |_| panic!("duplicate install"))
        })
        .unwrap();
        assert!(pending.lock().unwrap().package().is_none());
    }

    #[test]
    fn user_can_explicitly_defer_a_failed_update_again() {
        let pending = Mutex::new(Download::Retry(42));
        pending.lock().unwrap().defer();
        pending.lock().unwrap().defer();
        try_install(&pending, false, |value| {
            assert_eq!(*value, 42);
            Ok(())
        })
        .unwrap();
        assert!(pending.lock().unwrap().package().is_none());
    }

    #[test]
    fn exit_never_stops_a_service_to_apply_a_pending_update() {
        use super::prepare_service;
        let unexpected = || panic!("unexpected service stop");
        // Keep running, ordinary quit after shutdown, and an external service.
        assert!(!prepare_service(true, false, unexpected).unwrap());
        assert!(prepare_service(false, false, unexpected).unwrap());
        assert!(prepare_service(false, true, unexpected).unwrap());

        let mut stopped = false;
        let ready = prepare_service(true, true, || {
            stopped = true;
            Ok(())
        })
        .unwrap();
        assert!(ready && stopped);
        assert!(prepare_service(true, true, || anyhow::bail!("stop failed")).is_err());
    }

    /// The updater compares the published version with tauri.conf.json's, the service and
    /// the command line with their crate's: a release bumps all three together.
    #[test]
    fn the_client_and_its_service_share_one_version() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(config["version"], env!("CARGO_PKG_VERSION"));
        assert_eq!(env!("CARGO_PKG_VERSION"), acemusic::update::CURRENT);
        assert!(
            !config["plugins"]["updater"]["pubkey"]
                .as_str()
                .unwrap()
                .is_empty()
        );
    }

    /// Every message the updater shows has its text in every language.
    #[test]
    fn every_update_message_is_translated() {
        let catalog: serde_json::Value =
            serde_json::from_str(include_str!("menu_text.json")).unwrap();
        for (language, text) in catalog.as_object().unwrap() {
            for key in [
                "update_available",
                "update_install",
                "update_skip",
                "update_later",
                "update_latest",
                "update_failed",
                "update_retry",
                "update_downloading",
                "update_ready",
                "update_ready_busy",
                "update_restart_now",
                "update_on_quit",
            ] {
                assert!(
                    text[key].as_str().is_some_and(|t| !t.is_empty()),
                    "{language} {key}"
                );
            }
            assert!(text["update_retry"].as_str().unwrap().contains("{check}"));
            assert!(text["update_ready"].as_str().unwrap().contains("{version}"));
            assert!(
                text["update_ready_busy"]
                    .as_str()
                    .unwrap()
                    .contains("{version}")
            );
        }
    }
}
