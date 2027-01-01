//! The optional audio encoder, downloaded from the page on the first edit of an uploaded song.
//!
//! Its files are new to the models folder, so the service that holds the folder goes on
//! running, and the engine looks for them again with every upload it encodes.
use super::App;
use acemusic::{
    addons::Addons,
    fetch::{Cancelled, Progress},
};
use anyhow::{Context, Result, bail};
use serde_json::{Value, json};
use std::{
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

const PARTS: Addons = Addons {
    step10: false,
    yue2: false,
    sheetsage2: false,
    audio_encoder: true,
    step: None,
};

#[derive(Default)]
pub(super) struct Encoder(Mutex<Option<Install>>);

struct Install {
    cancel: Arc<AtomicBool>,
    status: &'static str,
    error: Option<String>,
    checking: bool,
    done: Tally,
}

/// Each folder of the download reports its own bytes; the page shows one sum.
#[derive(Default)]
struct Tally {
    folder: String,
    before: u64,
    size: u64,
    here: u64,
}

impl Tally {
    fn follow(&mut self, progress: &Progress) {
        // While a file is checked the numbers are the file's own.
        if progress.checking {
            return;
        }
        let folder = progress
            .file
            .split('/')
            .take(2)
            .collect::<Vec<_>>()
            .join("/");
        let folder = if folder.starts_with("./") {
            "."
        } else {
            &folder
        };
        if self.folder != folder {
            self.before += self.size;
            self.folder = folder.into();
        }
        (self.size, self.here) = (progress.bytes, progress.bytes_done);
    }

    fn bytes(&self) -> u64 {
        self.before + self.here
    }
}

impl Encoder {
    /// The service is closing.
    pub(super) fn stop(&self) {
        if let Some(install) = &*self.0.lock().unwrap() {
            install.cancel.store(true, Ordering::Release);
        }
    }
}

fn models_root(app: &App) -> Result<PathBuf> {
    Ok(PathBuf::from(
        app.settings.lock().unwrap()["models"]
            .as_str()
            .context("Missing models directory")?,
    ))
}

/// `GET /api/encoder`: what is still to download, and the download that runs.
pub(super) fn overview(app: &App) -> Result<Value> {
    let missing: u64 = PARTS
        .preview_by_directory(&models_root(app)?)
        .into_iter()
        .map(|(_, bytes)| bytes)
        .sum();
    Ok(json!({
        "installed": missing == 0,
        "download": missing,
        "install": install(app),
    }))
}

/// The download that runs, or the last one.
pub(super) fn install(app: &App) -> Value {
    let install = app.encoder.0.lock().unwrap();
    json!(install.as_ref().map(|install| json!({
        "status": install.status,
        "error": install.error,
        "checking": install.checking,
        "bytes": PARTS.bytes(),
        "bytes_done": install.done.bytes(),
    })))
}

/// `POST /api/encoder`: `install` starts the download and `cancel` stops it.
pub(super) fn configure(app: &Arc<App>, data: &Value) -> Result<Value> {
    if data["cancel"] == true {
        app.encoder.stop();
    } else if data["install"] == true {
        start(app)?;
    } else {
        bail!("Give install or cancel");
    }
    overview(app)
}

fn start(app: &Arc<App>) -> Result<()> {
    let root = models_root(app)?;
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut install = app.encoder.0.lock().unwrap();
        // Asked for twice, for example from two open pages: both follow the one download.
        if install.as_ref().is_some_and(|one| one.status == "running") {
            return Ok(());
        }
        *install = Some(Install {
            cancel: cancel.clone(),
            status: "running",
            error: None,
            checking: false,
            done: Tally::default(),
        });
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let result = PARTS.download(&root, None, &cancel, &mut |progress| {
            if let Some(install) = &mut *app.encoder.0.lock().unwrap() {
                install.checking = progress.checking;
                install.done.follow(progress);
            }
        });
        if let Some(install) = &mut *app.encoder.0.lock().unwrap() {
            (install.status, install.error) = match result {
                Ok(()) => ("complete", None),
                Err(error) if error.is::<Cancelled>() => ("cancelled", None),
                Err(error) => ("failed", Some(format!("{error:#}"))),
            };
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_folders_of_the_download_count_as_one() {
        let mut tally = Tally::default();
        let mut at = |file: &str, bytes_done, bytes, checking| {
            tally.follow(&Progress {
                file: file.into(),
                bytes_done,
                bytes,
                checking,
                ..Progress::default()
            });
            tally.bytes()
        };
        assert_eq!(at("audio-encoder/ms2/a.safetensors", 0, 60, true), 0);
        assert_eq!(at("audio-encoder/ms2/a.safetensors", 40, 100, false), 40);
        assert_eq!(at("audio-encoder/ms2/b.json", 100, 100, false), 100);
        assert_eq!(at("audio-encoder/tokenizer/c.json", 5, 50, false), 105);
        // A check in between changes nothing.
        assert_eq!(at("./lm/model.safetensors", 7, 900, true), 105);
        assert_eq!(at("./lm/model.safetensors", 0, 1000, false), 150);
        assert_eq!(at("./lm/loop/weights.safetensors", 1000, 1000, false), 1150);
    }
}
