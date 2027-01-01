//! The downloads. Pictures, writing models and the audio encoder have theirs, which the page
//! follows where they are used; music models and those of audio.cpp are downloaded here. New files
//! beside the others are no matter for the service, which holds the folder of the models for
//! reading. A file that would have to be replaced stays, and the user is sent to Setup.
use super::super::{
    App, audiocpp, encoder, local_ai,
    pictures::{self, models_root},
    write_settings,
};
use super::list::{Model, SHEET, Way, missing};
use acemusic::{
    addons::Addons,
    audio_catalog, audio_engine,
    audio_install::Asset,
    audio_models,
    fetch::{self, Flash, Progress},
    llama, runtime,
};
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

/// The last download of music models, and the last one for audio.cpp.
#[derive(Default)]
pub(in crate::daemon) struct Shop(Mutex<Vec<Install>>);

/// One download of each at a time: the parts of music models share folders, and what an engine
/// runs shares the engine.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
enum Lane {
    #[default]
    Music,
    Audio,
    Pictures,
    Writing,
    Encoder,
}

fn lane(way: &Way) -> Option<Lane> {
    Some(match way {
        Way::Flash | Way::Parts(..) | Way::Cover => Lane::Music,
        Way::Audio => Lane::Audio,
        Way::Picture => Lane::Pictures,
        Way::Writer => Lane::Writing,
        Way::Encoder => Lane::Encoder,
        Way::Songs(_) | Way::Clips => return None,
    })
}

struct Install {
    state: State,
    /// Parts come from several repositories, so what is there is counted instead of what comes.
    parts: Option<(Addons, PathBuf)>,
    cancel: Arc<AtomicBool>,
}

/// How far a download has come.
#[derive(Clone, Debug, Default, PartialEq)]
pub(in crate::daemon) struct State {
    lane: Lane,
    pub id: String,
    /// `running`, `complete`, `cancelled` or `failed`.
    pub status: String,
    pub bytes: u64,
    pub done: u64,
    /// What arrived is compared with its checksum.
    pub checking: bool,
    /// What is set up after the download.
    pub text: String,
    pub error: Option<String>,
}

impl State {
    pub fn running(&self) -> bool {
        self.status == "running"
    }

    pub fn shown(&self) -> Value {
        json!({"id": self.id, "status": self.status, "bytes": self.bytes, "bytes_done": self.done,
            "checking": self.checking, "text": self.text, "error": self.error})
    }
}

impl Install {
    fn seen(&self) -> State {
        let mut state = self.state.clone();
        if let Some((parts, root)) = &self.parts {
            state.bytes = parts.bytes();
            state.done = state.bytes.saturating_sub(missing(*parts, root));
        }
        state
    }
}

impl Shop {
    /// The service is closing.
    pub(in crate::daemon) fn stop(&self) {
        for install in &*self.0.lock().unwrap() {
            install.cancel.store(true, Ordering::Release);
        }
    }

    fn change(&self, lane: Lane, act: impl FnOnce(&mut State)) {
        let mut all = self.0.lock().unwrap();
        if let Some(install) = all.iter_mut().find(|install| install.state.lane == lane) {
            act(&mut install.state);
        }
    }
}

/// Every download that runs, and the last ones.
pub(in crate::daemon) fn states(app: &App) -> Vec<State> {
    let mut all: Vec<_> = app
        .shop
        .0
        .lock()
        .unwrap()
        .iter()
        .map(Install::seen)
        .collect();
    let picture = &pictures::install(app);
    if let Some(id) = picture["model"].as_str() {
        let mut state = read(Lane::Pictures, id, picture);
        if acemusic::pictures::engine().is_none() {
            state.bytes += rest(app, |root| {
                Some(acemusic::pictures::model(id).ok()?.remaining(root))
            });
        }
        all.push(state);
    }
    let edits = &encoder::install(app);
    if edits.is_object() {
        all.push(read(Lane::Encoder, super::list::ENCODER, edits));
    }
    let pull = local_ai::pull(app);
    if let Some(id) = pull["model"].as_str() {
        let mut bytes = pull["total"].as_u64().unwrap_or(0);
        if let Ok(model) = llama::model(id)
            && bytes < model.size()
        {
            bytes += rest(app, |root| Some(model.remaining(root)));
        }
        all.push(State {
            lane: Lane::Writing,
            id: id.into(),
            status: if pull["running"] == true {
                "running"
            } else {
                "failed"
            }
            .into(),
            bytes,
            done: pull["done"].as_u64().unwrap_or(0),
            error: pull["error"].as_str().map(String::from),
            ..State::default()
        });
    }
    all
}

/// What is still to come of a model while the program that runs it is downloaded, which is first.
fn rest(app: &App, remaining: impl FnOnce(&Path) -> Option<u64>) -> u64 {
    let root = models_root(app).ok();
    root.and_then(|root| remaining(&root)).unwrap_or(0)
}

/// A download as the picture tools and the encoder tell it.
fn read(lane: Lane, id: &str, told: &Value) -> State {
    State {
        lane,
        id: id.into(),
        status: told["status"].as_str().unwrap_or_default().into(),
        bytes: told["bytes"].as_u64().unwrap_or(0),
        done: told["bytes_done"].as_u64().unwrap_or(0),
        checking: told["checking"] == true,
        text: String::new(),
        error: told["error"].as_str().map(String::from),
    }
}

pub(in crate::daemon) fn state(app: &App, id: &str) -> Option<State> {
    states(app).into_iter().find(|state| state.id == id)
}

/// Whether the download of this model runs. Another one in its place is an error.
pub(in crate::daemon) fn running(app: &App, model: &Model) -> Result<bool> {
    let lane = lane(&model.way);
    let states = states(app);
    let Some(state) = states
        .iter()
        .find(|state| state.running() && Some(state.lane) == lane)
    else {
        return Ok(false);
    };
    ensure!(
        state.id == model.id,
        "{} is still being downloaded. {} can follow when it is done",
        state.id,
        model.name
    );
    Ok(true)
}

/// Bytes to download, with the program that runs the model. Where only the hub knows them it is
/// asked, which also shows whether it gives the model at all.
pub(in crate::daemon) fn cost(app: &App, model: &Model) -> Result<u64> {
    let root = models_root(app)?;
    let bytes = match &model.way {
        Way::Flash => {
            let flash = Flash::wanted(&root, None, None).map_err(|error| said(model, error))?;
            fetch::preview_bytes(&root, &flash.files)
        }
        Way::Audio => {
            let ids = std::slice::from_ref(&model.id);
            let mut bytes = engine()?.map_or(0, |engine| engine.size);
            bytes += graphics().map_or(0, |engine| engine.size);
            for one in audio_models::select(&root, ids)? {
                bytes += one.preview()?.2;
            }
            for one in audio_catalog::select(&root, ids)? {
                bytes += one.missing().map_err(|error| said(model, error))?;
            }
            bytes
        }
        _ => model.bytes.context("Its size is not known")?,
    };
    if let Ok(free) = fs2::available_space(&root) {
        ensure!(
            bytes <= free,
            "{} needs {}, and the disk with the models has {} free",
            model.name,
            size(bytes),
            size(free)
        );
    }
    Ok(bytes)
}

/// The audio.cpp that has to be downloaded first. A user's own is left alone.
fn engine() -> Result<Option<Asset>> {
    if audiocpp::external() {
        return Ok(None);
    }
    audio_engine::pending()
}

/// The second engine, for a graphics card, where there is one.
fn graphics() -> Option<Asset> {
    (!audiocpp::external())
        .then(acemusic::audio_install::graphics_pending)
        .flatten()
}

/// Bytes as they are read.
pub(in crate::daemon) fn size(bytes: u64) -> String {
    match bytes as f64 {
        0.0 => "0 MB".into(),
        bytes if bytes >= 1e9 => format!("{:.1} GB", bytes / 1e9),
        bytes => format!("{:.0} MB", (bytes / 1e6).max(1.0)),
    }
}

/// Download a model, or go on following the download of it that runs.
pub(in crate::daemon) fn start(app: &Arc<App>, model: &Model) -> Result<()> {
    ensure!(
        !app.closing.load(Ordering::Acquire),
        "Service is shutting down"
    );
    if model.installed || running(app, model)? {
        return Ok(());
    }
    if let Some(reason) = &model.reason {
        bail!("{} cannot run here: {reason}", model.name);
    }
    match &model.way {
        Way::Picture => pictures::configure(app, &json!({"install": model.id})).map(drop),
        Way::Writer => local_ai::configure(app, &json!({"pull": model.id, "keep": true})).map(drop),
        Way::Encoder => encoder::configure(app, &json!({"install": true})).map(drop),
        Way::Songs(_) | Way::Clips => bail!(
            "{} runs online. Enter the key of its provider in Settings",
            model.name
        ),
        Way::Flash | Way::Parts(..) | Way::Cover | Way::Audio => begin(app, model),
    }
}

/// Stop the download of a model. What arrived is kept for the next time.
pub(in crate::daemon) fn cancel(app: &Arc<App>, id: &str) -> Result<()> {
    let running = state(app, id).is_some_and(|state| state.running());
    ensure!(running, "{id} is not being downloaded");
    for install in &*app.shop.0.lock().unwrap() {
        if install.state.id == id {
            install.cancel.store(true, Ordering::Release);
            return Ok(());
        }
    }
    if id == super::list::ENCODER {
        app.encoder.stop();
    } else if local_ai::pull(app)["model"] == id {
        local_ai::configure(app, &json!({"stop": true}))?;
    } else {
        pictures::configure(app, &json!({"cancel": true}))?;
    }
    Ok(())
}

fn begin(app: &Arc<App>, model: &Model) -> Result<()> {
    let root = models_root(app)?;
    let lane = lane(&model.way).context("Nothing to download")?;
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut all = app.shop.0.lock().unwrap();
        // Two asked at the same moment.
        ensure!(
            !all.iter()
                .any(|install| install.state.lane == lane && install.state.running()),
            "Another download has just begun"
        );
        all.retain(|install| install.state.lane != lane);
        all.push(Install {
            state: State {
                lane,
                id: model.id.clone(),
                status: "running".into(),
                ..State::default()
            },
            parts: match &model.way {
                Way::Parts(parts, _) => Some((*parts, root.clone())),
                Way::Cover => Some((SHEET, root.clone())),
                _ => None,
            },
            cancel: cancel.clone(),
        });
    }
    let (app, model) = (app.clone(), model.clone());
    std::thread::spawn(move || {
        let result = work(&app, lane, &model, &root, &cancel);
        app.shop.change(lane, |state| {
            state.text.clear();
            (state.status, state.error) = match result {
                Ok(()) => ("complete".into(), None),
                Err(error) if error.is::<fetch::Cancelled>() => ("cancelled".into(), None),
                Err(error) => ("failed".into(), Some(said(&model, error).to_string())),
            };
        });
    });
    Ok(())
}

fn work(app: &App, lane: Lane, model: &Model, root: &Path, cancel: &AtomicBool) -> Result<()> {
    let mut follow = |progress: &Progress| {
        app.shop.change(lane, |state| {
            state.checking = progress.checking;
            // While a file is checked the numbers are the file's own.
            if !progress.checking {
                (state.bytes, state.done) = (progress.bytes, progress.bytes_done);
            }
        });
    };
    let mut log = |line: &str| {
        app.shop.change(lane, |state| {
            state.checking = false;
            state.text = line.into();
        });
    };
    match &model.way {
        Way::Flash => {
            let flash = Flash::wanted(root, None, None)?;
            fetch::download(&flash.hub, &flash.files, root, cancel, &mut follow)?;
            runtime::Profile::Flash.prepare_until(cancel, &mut log)?;
        }
        Way::Parts(parts, _) => parts.setup(root, None, cancel, &mut follow, &mut log)?,
        Way::Cover => {
            SHEET.setup(root, None, cancel, &mut follow, &mut log)?;
            write_settings(&json!({"sheetsage2": root.join("sheetsage2")}))?;
        }
        Way::Audio => {
            let (first, second) = (engine()?, graphics());
            if first.is_some() || second.is_some() {
                // The model follows, so its bytes are still to come.
                let bytes = cost(app, model)?;
                let mut follow = |step: &Progress| {
                    follow(&Progress {
                        bytes,
                        ..step.clone()
                    })
                };
                if let Some(engine) = first {
                    audio_engine::install(&engine, cancel, &mut follow)
                        .context("Installing audio.cpp")?;
                }
                if second.is_some()
                    && let Err(error) = audio_engine::add_graphics(cancel, &mut follow)
                {
                    // The models run without it, and the next start of the app tries again.
                    if error.is::<acemusic::fetch::Cancelled>() {
                        return Err(error);
                    }
                    eprintln!("The audio.cpp engine for graphics cards: {error:#}");
                }
            }
            let ids = std::slice::from_ref(&model.id);
            for one in audio_models::select(root, ids)? {
                one.install(None, cancel, &mut follow)?;
            }
            for one in audio_catalog::select(root, ids)? {
                one.install(None, cancel, &mut follow)?;
            }
            if model.kind == "singing" {
                runtime::add_singing(cancel, &mut log)?;
            }
            // Who downloads a model wants to use it; a music model is changed on its own.
            if model.kind != "music" {
                audiocpp::choose(root, &model.id)?;
            }
        }
        _ => bail!("Nothing to download"),
    }
    Ok(())
}

/// Why a download failed, for somebody who can do something about it.
fn said(model: &Model, error: anyhow::Error) -> anyhow::Error {
    let name = &model.name;
    if error.is::<fetch::ModelsInUse>() {
        return anyhow::anyhow!(
            "{name} was downloaded, but the service uses files that it replaces. Download it once more in Setup, which stops the service for that"
        );
    }
    if let Some(refused) = error.downcast_ref::<fetch::Refused>() {
        return anyhow::anyhow!(
            "Hugging Face gives {} only to accounts that accepted its terms, or not at all. The user can accept them at https://huggingface.co/{} and download {name} in Setup, where a token can be entered",
            refused.repository,
            refused.repository
        );
    }
    if let Some(command) = error.downcast_ref::<runtime::CommandFailed>() {
        let last = command.output.len().saturating_sub(5);
        return anyhow::anyhow!(
            "{name} was downloaded, but its Python packages could not be set up: {}",
            command.output[last..].join("\n")
        );
    }
    anyhow::anyhow!("{error:#}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn model() -> Model {
        Model::new("yue2", "YuE2", "music", Way::Flash)
    }

    #[test]
    fn a_failure_says_what_the_user_can_do() {
        let held = anyhow::Error::new(fetch::ModelsInUse).context("Preparing YuE2");
        assert!(said(&model(), held).to_string().contains("Setup"));
        let refused = anyhow::Error::new(fetch::Refused {
            endpoint: "https://huggingface.co".into(),
            repository: "a/b".into(),
            status: 401,
            token: false,
        });
        let text = said(&model(), refused).to_string();
        assert!(text.contains("https://huggingface.co/a/b") && text.contains("token"));
        let failed = anyhow::Error::new(runtime::CommandFailed {
            status: "exit code: 1".into(),
            output: (0..30).map(|n| format!("line {n}")).collect(),
        });
        let text = said(&model(), failed).to_string();
        assert!(text.contains("line 29") && !text.contains("line 20"));
        assert_eq!(
            said(&model(), anyhow::anyhow!("disk").context("Preparing")).to_string(),
            "Preparing: disk"
        );
    }

    #[test]
    fn sizes_are_read_at_a_glance() {
        assert_eq!(size(10_301_629_120), "10.3 GB");
        assert_eq!(size(62_000_000), "62 MB");
        assert_eq!((size(3), size(0)), ("1 MB".into(), "0 MB".into()));
    }

    #[test]
    fn the_parts_of_a_model_count_as_they_arrive() {
        let root = tempfile::tempdir().unwrap();
        let install = Install {
            state: State::default(),
            parts: Some((SHEET, root.path().into())),
            cancel: Arc::default(),
        };
        let seen = install.seen();
        assert_eq!((seen.bytes, seen.done), (SHEET.bytes(), 0));
    }
}
