//! Pictures and video clips for a song, drawn by a stable-diffusion.cpp process (`acemusic::pictures`).
//!
//! The process exists only while it draws and one picture is drawn at a time. Songs come
//! first: a picture waits while the models work, and when a song, a Studio task or a
//! benchmark starts, the picture being drawn is given up and drawn again afterwards.
//! The music models stay loaded throughout.
//!
//! A song keeps its pictures in `pictures/`, listed in `pictures/pictures.json`. Drawing
//! never changes the cover; choosing a picture copies it to where an uploaded cover goes.
//! A clip is kept in the same list with `"kind": "video"`, for the song's music video. It can
//! also come from an online service (`acemusic::online`), which uses nothing of this computer
//! and waits for nothing.
use super::{
    App, api::Reply, new_id, saved_settings, store::now, store::write_json, write_settings,
};
use acemusic::{
    fetch::{Cancelled, Progress},
    online,
    pictures::{self, Drawing, Ready},
};
use anyhow::{Context, Result, bail, ensure};
use base64::{Engine, prelude::BASE64_STANDARD};
use serde_json::{Value, json};
use std::{
    collections::VecDeque,
    fs,
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    process::{Child, ChildStdout, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    time::Duration,
};

const FOLDER: &str = "pictures";
const LIST: &str = "pictures.json";

#[derive(Default)]
pub(super) struct Pictures(Mutex<State>, AtomicUsize);

/// While this lives, no picture is drawn.
pub(super) struct Hold<'a>(&'a Pictures);

impl Drop for Hold<'_> {
    fn drop(&mut self) {
        self.0.1.fetch_sub(1, Ordering::AcqRel);
    }
}

#[derive(Default)]
struct State {
    install: Option<Install>,
    drawing: Option<Task>,
    /// Why the last drawing of a song ended early: song ID and message.
    failed: Option<(String, String)>,
}

struct Install {
    /// The model, or the engine version when `engine` is set.
    id: String,
    engine: bool,
    progress: Progress,
    cancel: Arc<AtomicBool>,
    status: &'static str,
    error: Option<String>,
}

struct Task {
    song: String,
    video: bool,
    /// Made by an online service: it does not wait for the models here.
    online: bool,
    total: usize,
    done: usize,
    part: f64,
    cancelled: bool,
    /// The running process. Taking it out and stopping it is how a picture is interrupted.
    child: Option<Child>,
}

impl Task {
    fn interrupt(&mut self) {
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
            self.part = 0.0;
        }
    }
}

impl Pictures {
    /// Free the GPU for work that comes first. The caller has already marked that work as
    /// running, so the picture is not started again before it ends.
    pub(super) fn make_way(&self) {
        if let Some(task) = &mut self.0.lock().unwrap().drawing {
            task.interrupt();
        }
    }

    /// Make way for work that nothing else marks as running, such as a transcription.
    pub(super) fn hold(&self) -> Hold<'_> {
        self.1.fetch_add(1, Ordering::AcqRel);
        self.make_way();
        Hold(self)
    }

    /// Whether a picture is being drawn here, or something has asked them to wait.
    pub(super) fn working(&self) -> bool {
        let drawing = |state: &State| {
            state
                .drawing
                .as_ref()
                .is_some_and(|task| task.child.is_some())
        };
        self.1.load(Ordering::Acquire) > 0 || drawing(&self.0.lock().unwrap())
    }

    /// Whether pictures or clips are being made or wait for their turn, here or online.
    pub(super) fn ordered(&self) -> bool {
        self.0.lock().unwrap().drawing.is_some()
    }

    /// Stop drawing for this song: it was asked to, or the song is being deleted.
    pub(super) fn forget(&self, song: &str) {
        if let Some(task) = &mut self.0.lock().unwrap().drawing
            && task.song == song
        {
            task.cancelled = true;
            task.interrupt();
        }
    }

    /// The service is closing.
    pub(super) fn stop(&self) {
        let mut state = self.0.lock().unwrap();
        if let Some(install) = &state.install {
            install.cancel.store(true, Ordering::Release);
        }
        if let Some(task) = &mut state.drawing {
            task.cancelled = true;
            task.interrupt();
        }
    }
}

pub(super) fn models_root(app: &App) -> Result<PathBuf> {
    Ok(PathBuf::from(
        app.settings.lock().unwrap()["models"]
            .as_str()
            .context("Missing models directory")?,
    ))
}

fn valid_name(name: &str) -> bool {
    name.len() == 12 && name.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// The part of `/api/sessions/{id}/` that names a picture route.
pub(super) fn valid_action(action: &str) -> bool {
    match action.strip_prefix(FOLDER) {
        Some("" | "/cancel" | "/original") => true,
        Some(rest) => rest
            .strip_prefix('/')
            .and_then(|rest| {
                rest.strip_suffix(".jpg")
                    .or_else(|| rest.strip_suffix(".webm"))
                    .or_else(|| rest.strip_suffix(".mp4"))
                    .or_else(|| rest.strip_suffix("/use"))
                    .or_else(|| rest.strip_suffix("/delete"))
            })
            .is_some_and(valid_name),
        None => false,
    }
}

/// The setting that holds the chosen model of each kind.
fn setting(video: bool) -> &'static str {
    if video {
        "video_model"
    } else {
        "picture_model"
    }
}

/// The model drawings use when a request names none: the chosen one while it can draw, else
/// the recommended one, else any that can. With none, the recommended one to download.
fn chosen(models: &Path, video: bool) -> String {
    let saved = saved_settings()[setting(video)].as_str().map(String::from);
    let ready = pictures::installed(models, video);
    let has = |id: &str| {
        ready.iter().any(|found| found == id)
            || video && online::model(id).is_some_and(online::Model::ready)
    };
    let recommended = pictures::recommended(video);
    match saved.filter(|id| has(id)) {
        Some(id) => id,
        None if has(recommended) => recommended.into(),
        None => ready.into_iter().next().unwrap_or(recommended.into()),
    }
}

/// The file of an entry of a song's list.
fn file_of(entry: &Value) -> String {
    let kind = match (&entry["kind"], &entry["format"]) {
        (kind, format) if kind == "video" && format == "mp4" => "mp4",
        (kind, _) if kind == "video" => "webm",
        _ => "jpg",
    };
    format!("{}.{kind}", entry["name"].as_str().unwrap_or_default())
}

/// What this computer can draw with, for the page and the command line.
pub(super) fn overview(app: &App) -> Result<Value> {
    let root = models_root(app)?;
    let engine = pictures::engine_bytes();
    let mut models = pictures::catalog()
        .models
        .iter()
        .map(|(id, model)| {
            let mut card = pictures::card(model);
            card["id"] = json!(id);
            card["download"] = json!(engine + model.remaining(&root));
            card["installed"] = json!(model.present(&root));
            card
        })
        .collect::<Vec<_>>();
    let mut problems = vec![];
    for (id, model) in pictures::own(&root) {
        let model = match model {
            Ok(model) => model,
            Err(error) => {
                problems.push(format!("{error:#}"));
                continue;
            }
        };
        models.push(
            json!({"id": id, "family": id, "title": model.name, "name": model.name,
            "license": model.license, "steps": model.settings.steps, "tags": [], "own": true,
            "recommended": false, "download": 0, "installed": true,
            "video": model.settings.clip.map(|clip| pictures::clip_card(&clip))}),
        );
    }
    models.extend(online::cards());
    let reason = pictures::unsupported();
    let install = install(app);
    let state = app.pictures.0.lock().unwrap();
    Ok(json!({
        "supported": reason.is_none(),
        "reason": reason,
        "engine": pictures::engine().is_some(),
        "versions": pictures::versions(),
        "version": pictures::version(),
        "recommended_version": pictures::catalog().pin,
        "model": chosen(&root, false),
        "video_model": chosen(&root, true),
        "video_chosen": saved_settings()[setting(true)].is_string(),
        "models": models,
        "providers": online::providers(),
        // Clips take too long on a Mac's GPU to suggest gigabytes for them.
        "slow_video": cfg!(target_os = "macos"),
        "problems": problems,
        "styles": pictures::STYLES,
        "install": install,
        "drawing": state.drawing.as_ref().map(|task| &task.song),
    }))
}

/// The download that runs, or the last one.
pub(super) fn install(app: &App) -> Value {
    let state = app.pictures.0.lock().unwrap();
    json!(state.install.as_ref().map(|install| json!({
        "model": (!install.engine).then_some(&install.id),
        "version": install.engine.then_some(&install.id),
        "status": install.status,
        "error": install.error,
        "checking": install.progress.checking,
        "bytes": install.progress.bytes,
        "bytes_done": install.progress.bytes_done,
    })))
}

/// `GET /api/pictures/versions`: the newest published engine versions for this computer.
/// GitHub is asked only here, when the user looks for them.
pub(super) fn published() -> Result<Value> {
    let list: Vec<_> = pictures::releases()?
        .iter()
        .map(|release| release.card())
        .collect();
    Ok(json!({"versions": list, "recommended": pictures::catalog().pin}))
}

/// `POST /api/pictures`: `install` fetches a model and `install_version` an engine version,
/// `cancel` stops either; `model` and `version` choose among the installed ones; `provider`
/// and `key` keep the key of an online provider, an empty key removes it, and `provider` with
/// `prefer` uses that one first where several have a key.
pub(super) fn configure(app: &Arc<App>, data: &Value) -> Result<Value> {
    let root = models_root(app)?;
    if data["cancel"] == true {
        if let Some(install) = &app.pictures.0.lock().unwrap().install {
            install.cancel.store(true, Ordering::Release);
        }
    } else if let Some(id) = data["install"].as_str() {
        pictures::model(id)?;
        if let Some(reason) = pictures::unsupported() {
            bail!(reason);
        }
        if let Some(reason) = pictures::too_large(id, &acemusic::hardware::detect()) {
            bail!(reason);
        }
        start_install(app, id, false, root)?;
    } else if let Some(tag) = data["install_version"].as_str() {
        start_install(app, tag, true, root)?;
    } else if let Some(provider) = data["provider"].as_str() {
        if data["prefer"] == true {
            write_settings(&online::prefer(provider)?)?;
        } else {
            let key = data["key"].as_str().context("Give the key")?;
            online::check_key(provider, key)?;
            online::save_key(provider, key)?;
        }
    } else if let Some(model) = data["model"].as_str().and_then(online::model) {
        model.check()?;
        write_settings(&json!({setting(true): model.id}))?;
    } else if let Some(id) = data["model"].as_str() {
        let video = pictures::ready(id, &root)?.settings.clip.is_some();
        write_settings(&json!({setting(video): id}))?;
    } else if let Some(id) = data["version"].as_str() {
        pictures::use_version(id)?;
    } else {
        bail!("Give install, install_version, cancel, model, version, or provider and key");
    }
    overview(app)
}

fn start_install(app: &Arc<App>, id: &str, engine: bool, root: PathBuf) -> Result<()> {
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut state = app.pictures.0.lock().unwrap();
        if state
            .install
            .as_ref()
            .is_some_and(|install| install.status == "running")
        {
            bail!("Another picture download is running");
        }
        state.install = Some(Install {
            id: id.into(),
            engine,
            progress: Progress::default(),
            cancel: cancel.clone(),
            status: "running",
            error: None,
        });
    }
    let app = app.clone();
    let id = id.to_owned();
    std::thread::spawn(move || {
        let mut follow = |progress: &Progress| {
            if let Some(install) = &mut app.pictures.0.lock().unwrap().install {
                install.progress = progress.clone();
            }
        };
        // A new engine version never becomes the one in use by itself.
        let result = if engine {
            pictures::install_version(&id, &cancel, &mut follow)
        } else {
            pictures::install(&id, &root, &cancel, &mut follow)
        };
        if result.is_ok()
            && !engine
            && let Err(error) = pictures::model(&id)
                .and_then(|model| write_settings(&json!({setting(model.video()): id})))
        {
            eprintln!("Could not save the picture model: {error:#}");
        }
        if let Some(install) = &mut app.pictures.0.lock().unwrap().install {
            (install.status, install.error) = match result {
                Ok(()) => ("complete", None),
                Err(error) if error.is::<Cancelled>() => ("cancelled", None),
                Err(error) => ("failed", Some(format!("{error:#}"))),
            };
        }
    });
    Ok(())
}

fn list(folder: &Path) -> Vec<Value> {
    fs::read(folder.join(LIST))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

/// A song's drawn pictures for the library, those asked for together in one entry.
pub(super) fn drawn(directory: &Path, id: &str) -> Vec<Value> {
    let mut entries: Vec<Value> = vec![];
    for picture in list(&directory.join(FOLDER)) {
        let Some(name) = picture["name"].as_str() else {
            continue;
        };
        let one = json!({"name": name, "url": format!("/api/sessions/{id}/pictures/{}", file_of(&picture))});
        let media = if picture["kind"] == "video" {
            "video"
        } else {
            "image"
        };
        let batch = picture["batch"].as_str().unwrap_or(name);
        if let Some(entry) = entries.iter_mut().find(|entry| entry["batch"] == batch) {
            entry["pictures"].as_array_mut().unwrap().push(one);
            continue;
        }
        let model = picture["model"].as_str().unwrap_or_default();
        let known = online::model(model).map_or_else(
            || pictures::model(model).map_or(model.to_owned(), |model| model.name()),
            |model| model.title.clone(),
        );
        entries.push(
            json!({"media": media, "batch": batch, "pictures": [one], "caption": picture["scene"],
            "style": picture["style"], "model": model, "model_name": known, "updated": picture["created"]}),
        );
    }
    entries
}

/// The song's pictures, the running drawing and a suggestion for the next one.
fn song_state(app: &App, id: &str, turn: usize) -> Result<Value> {
    let job = app.store.lock().unwrap().get(id)?;
    let words = |key: &str| job.options[key].as_str().unwrap_or_default();
    let title = job.public()["song"]["title"]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    let scene = pictures::suggest(&title, words("caption"), words("lyrics"), turn);
    let mut drawn = list(&app.root.join(id).join(FOLDER));
    for picture in &mut drawn {
        picture["url"] = json!(format!("/api/sessions/{id}/pictures/{}", file_of(picture)));
    }
    let mut value = json!({
        "suggestion": {
            "scene": {"en": scene.en, "zh": scene.zh},
            "style": pictures::style_for(words("caption")),
        },
        "pictures": drawn,
        "used": job.song["cover_picture"],
        "custom": job.song["cover_upload"].is_string(),
        "status": "idle",
    });
    let state = app.pictures.0.lock().unwrap();
    if let Some(task) = state.drawing.as_ref().filter(|task| task.song == id) {
        value["status"] = json!(if task.online || task.child.is_some() {
            "drawing"
        } else {
            "waiting"
        });
        value["done"] = json!(task.done);
        value["total"] = json!(task.total);
        value["kind"] = json!(if task.video { "video" } else { "image" });
        value["progress"] = json!((task.done as f64 + task.part) / task.total as f64);
    } else if let Some((_, error)) = state.failed.as_ref().filter(|(song, _)| song == id) {
        value["error"] = json!(error);
    }
    Ok(value)
}

pub(super) fn route(
    app: &Arc<App>,
    method: &str,
    id: &str,
    action: &str,
    turn: usize,
    data: &Value,
) -> Result<Reply> {
    let folder = app.root.join(id).join(FOLDER);
    let rest = action
        .strip_prefix(FOLDER)
        .unwrap_or_default()
        .trim_start_matches('/');
    if method == "GET" {
        if !rest.is_empty() {
            let path = folder.join(rest);
            ensure!(path.is_file(), "Not found");
            let kind = match rest.rsplit('.').next() {
                Some("webm") => "video/webm",
                Some("mp4") => "video/mp4",
                _ => "image/jpeg",
            };
            return Ok(Reply::file(path, kind, false));
        }
        return Reply::json(song_state(app, id, turn)?);
    }
    // Every change below is for a song of the library.
    app.store.lock().unwrap().get(id)?;
    match rest.split_once('/').unwrap_or((rest, "")) {
        ("", "") => start(app, id, data)?,
        ("cancel", "") => {
            app.pictures.forget(id);
        }
        ("original", "") => app.set_cover(id, None, None)?,
        (name, "use") => {
            let bytes = fs::read(folder.join(format!("{name}.jpg"))).context("Not found")?;
            app.set_cover(id, Some(("jpg", &bytes)), Some(name))?;
        }
        (name, "delete") => {
            let _admission = app.admission.lock().unwrap();
            let mut drawn = list(&folder);
            drawn.retain(|picture| picture["name"] != name);
            write_json(&folder.join(LIST), &drawn)?;
            for kind in ["jpg", "webm", "mp4"] {
                let _ = fs::remove_file(folder.join(format!("{name}.{kind}")));
            }
        }
        _ => bail!("Not found"),
    }
    Reply::json(song_state(app, id, turn)?)
}

/// One picture of a request, as it is recorded beside the song.
struct Plan {
    scene: String,
    prompt: String,
    image: Option<PathBuf>,
    size: (u32, u32),
    seed: u32,
}

/// What draws a request: a model on this computer, or one of an online service.
enum Maker {
    Here(Ready),
    Online(&'static online::Model),
}

impl Maker {
    /// How long its clips are, unless another length is asked for.
    fn seconds(&self) -> Option<f64> {
        match self {
            Self::Here(ready) => ready.settings.clip.map(|clip| clip.seconds()),
            Self::Online(model) => Some(model.seconds.into()),
        }
    }
}

/// The model a request names, or the one in use, once it is known that it can draw: its id,
/// its name and how it is run.
fn maker(root: &Path, video: bool, model: Option<&str>) -> Result<(String, String, Maker)> {
    let model = model.map_or_else(|| chosen(root, video), str::to_owned);
    let maker = match online::model(&model) {
        Some(model) => {
            model.check()?;
            Maker::Online(model)
        }
        None => {
            if let Some(reason) = pictures::unsupported() {
                bail!(reason);
            }
            if let Some(reason) = pictures::too_large(&model, &acemusic::hardware::detect()) {
                bail!(reason);
            }
            Maker::Here(pictures::ready(&model, root)?)
        }
    };
    let (name, makes_video) = match &maker {
        Maker::Here(ready) => (ready.name.clone(), ready.settings.clip.is_some()),
        Maker::Online(model) => (model.title.clone(), true),
    };
    ensure!(
        makes_video == video,
        "{name} makes {}",
        if video {
            "pictures, not video"
        } else {
            "video, not pictures"
        }
    );
    ensure!(
        matches!(maker, Maker::Online(_)) || pictures::engine().is_some(),
        "Install the picture engine first"
    );
    Ok((model, name, maker))
}

/// A picture or a clip for a project of the editor.
pub(super) struct Shot {
    pub video: bool,
    pub model: String,
    pub prompt: String,
    /// Wide 1, square 0, tall -1.
    pub shape: i8,
    pub seconds: Option<u32>,
    /// JPEG files the clip begins and ends with.
    pub image: Option<PathBuf>,
    pub last: Option<PathBuf>,
    pub seed: u32,
}

/// What is known of a shot before it is made.
pub(super) struct Forecast {
    pub model: String,
    pub online: bool,
    pub seconds: Option<f64>,
}

/// Refuse a shot that could not be made, before it is queued.
pub(super) fn forecast(
    app: &App,
    video: bool,
    model: Option<&str>,
    shape: i8,
    seconds: Option<f64>,
    begins: bool,
    ends: bool,
) -> Result<Forecast> {
    let (model, name, maker) = maker(&models_root(app)?, video, model)?;
    let usual = maker.seconds();
    let (online, seconds) = match &maker {
        Maker::Online(online) => {
            if !begins {
                online.fit(shape)?;
            }
            ensure!(!ends || online.last(), "{name} cannot end with a picture");
            // The nearest length it makes that is long enough; the clip is cut to the rest.
            let wanted = seconds.unwrap_or(f64::from(online.seconds));
            let mut lengths = online.lengths.clone();
            lengths.sort_unstable();
            let fits = lengths.iter().find(|one| f64::from(**one) >= wanted - 0.05);
            let most = fits.or(lengths.last()).copied();
            (true, most.map(f64::from).or(usual))
        }
        Maker::Here(_) => {
            ensure!(!ends, "{name} cannot end with a picture");
            (false, usual)
        }
    };
    ensure!(!ends || begins, "Choose a picture to begin with too");
    Ok(Forecast {
        model,
        online,
        seconds,
    })
}

/// How far the shot of `key` is on this computer, once its turn has come.
pub(super) fn share(app: &App, key: &str) -> Option<f64> {
    let state = app.pictures.0.lock().unwrap();
    let task = state.drawing.as_ref().filter(|task| task.song == key)?;
    task.child.is_some().then_some(task.part)
}

/// Make a shot into `output`, whose ending is added; None when it was cancelled. A model of
/// this computer waits for the pictures of songs that are being drawn, an online one does not.
/// `going` hears how far an online clip is, and says whether to go on.
pub(super) fn shoot(
    app: &App,
    key: &str,
    shot: &Shot,
    output: &Path,
    going: &mut dyn FnMut(f64) -> bool,
) -> Result<Option<(PathBuf, u32, u32)>> {
    let (_, _, maker) = maker(&models_root(app)?, shot.video, Some(&shot.model))?;
    // A clip that begins with a picture takes the picture's shape.
    let shape = match &shot.image {
        Some(path) => {
            let (w, h) = jpeg_size(&fs::read(path)?).context("The picture cannot be read")?;
            (i64::from(w) - i64::from(h)).signum() as i8
        }
        None => shot.shape,
    };
    match maker {
        Maker::Online(model) => {
            let output = output.with_extension("mp4");
            let made = online::make(
                model,
                &online::Request {
                    prompt: &shot.prompt,
                    shape,
                    seconds: shot.seconds.unwrap_or(model.seconds),
                    image: shot.image.as_deref(),
                    last: shot.last.as_deref(),
                    output: &output,
                },
                going,
            )?;
            let (width, height) = model.fit(shape).unwrap_or((1280, 720));
            Ok(made.then_some((output, width, height)))
        }
        Maker::Here(mut ready) => {
            let (width, height) = match ready.settings.clip {
                Some(clip) => clip.fit(shape),
                None => match shape {
                    1 => ready.fit(1280, 720),
                    0 => ready.fit(1024, 1024),
                    _ => ready.fit(720, 1280),
                },
            };
            let plan = Plan {
                scene: String::new(),
                prompt: shot.prompt.clone(),
                image: shot.image.clone(),
                size: (width, height),
                seed: shot.seed,
            };
            loop {
                if !going(0.0) || app.closing.load(Ordering::Acquire) {
                    return Ok(None);
                }
                let mut state = app.pictures.0.lock().unwrap();
                if state.drawing.is_none() {
                    state.drawing = Some(Task {
                        song: key.into(),
                        video: shot.video,
                        online: false,
                        total: 1,
                        done: 0,
                        part: 0.0,
                        cancelled: false,
                        child: None,
                    });
                    break;
                }
                drop(state);
                std::thread::sleep(Duration::from_millis(250));
            }
            let output = output.with_extension(if shot.video { "webm" } else { "jpg" });
            let drawn = draw_here(app, &mut ready, &plan, &output);
            app.pictures.0.lock().unwrap().drawing = None;
            Ok(drawn?.then_some((output, width, height)))
        }
    }
}

/// A picture that clips begin or end with: one of the song's, or one sent with the request.
struct Frame {
    path: PathBuf,
    scene: String,
    size: (u32, u32),
    /// What was sent, kept as a file only while the clips are made.
    sent: Option<Vec<u8>>,
}

const SENT: &str = "data:image/jpeg;base64,";

impl Frame {
    fn read(folder: &Path, drawn: &[Value], given: &Value) -> Result<Self> {
        let given = given.as_str().context("Name a picture of this song")?;
        // As large as a clip of 720 dots.
        let clip = |w: u32, h: u32| {
            let scale = 720.0 / f64::from(w.min(h).max(1));
            ((f64::from(w) * scale) as u32, (f64::from(h) * scale) as u32)
        };
        if let Some(text) = given.strip_prefix(SENT) {
            let bytes = BASE64_STANDARD
                .decode(text)
                .ok()
                .and_then(|bytes| Some((jpeg_size(&bytes)?, bytes)));
            let ((w, h), bytes) = bytes.context("The picture must be a JPEG file")?;
            return Ok(Self {
                path: folder.join(format!("{}.sent.jpg", &new_id()[..12])),
                scene: "The scene in the picture comes to life".into(),
                size: clip(w, h),
                sent: Some(bytes),
            });
        }
        let picture = drawn
            .iter()
            .find(|one| one["name"] == given && one["kind"] != "video")
            .context("This song has no such picture")?;
        let path = folder.join(file_of(picture));
        ensure!(path.is_file(), "This song has no such picture");
        let side = |key: &str| picture[key].as_u64().unwrap_or(1024) as u32;
        Ok(Self {
            path,
            scene: picture["scene"].as_str().unwrap_or_default().to_owned(),
            size: clip(side("width"), side("height")),
            sent: None,
        })
    }
}

/// Width and height of a JPEG file, from its frame header.
pub(super) fn jpeg_size(bytes: &[u8]) -> Option<(u32, u32)> {
    let mut rest = bytes.strip_prefix(&[0xff, 0xd8])?;
    loop {
        let (&mark, &kind) = (rest.first()?, rest.get(1)?);
        if mark != 0xff {
            return None;
        }
        if kind == 0xff {
            rest = &rest[1..];
            continue;
        }
        let two = |at: usize| Some(u32::from(*rest.get(at)?) << 8 | u32::from(*rest.get(at + 1)?));
        if matches!(kind, 0xc0..=0xcf) && !matches!(kind, 0xc4 | 0xc8 | 0xcc) {
            return Some((two(7)?, two(5)?)).filter(|(w, h)| *w > 0 && *h > 0);
        }
        rest = rest.get(2 + two(2)? as usize..)?;
    }
}

fn start(app: &Arc<App>, id: &str, data: &Value) -> Result<()> {
    let root = models_root(app)?;
    let job = app.store.lock().unwrap().get(id)?;
    let words = |key: &str| job.options[key].as_str().unwrap_or_default();
    let video = match &data["kind"] {
        Value::Null => false,
        kind if kind == "image" => false,
        kind if kind == "video" => true,
        _ => bail!("kind must be image or video"),
    };
    let model = match &data["model"] {
        Value::Null => None,
        value => Some(
            value
                .as_str()
                .context("model must be the ID of a picture model")?,
        ),
    };
    let (model, name, maker) = maker(&root, video, model)?;
    let style = data["style"]
        .as_str()
        .unwrap_or_else(|| pictures::style_for(words("caption")))
        .to_owned();
    ensure!(
        pictures::STYLES.contains(&style.as_str()),
        "Unknown style: {style}"
    );
    let count = match &data["count"] {
        Value::Null => 4,
        value => value
            .as_u64()
            .filter(|count| (1..=8).contains(count))
            .context("count must be a number from 1 to 8")?,
    } as usize;
    let usual = if video { "wide" } else { "square" };
    let (shape, width, height) = match data["shape"].as_str().unwrap_or(usual) {
        "square" => (0, 1024, 1024),
        "wide" => (1, 1280, 720),
        "tall" => (-1, 720, 1280),
        other => bail!("Unknown shape: {other}"),
    };
    let (width, height) = match &maker {
        // With pictures to begin with, each clip takes the shape of its own.
        Maker::Online(model) if data["from"].is_null() => model.fit(shape)?,
        Maker::Online(_) => (width, height),
        Maker::Here(ready) => match ready.settings.clip {
            Some(clip) => clip.fit(shape),
            None => ready.fit(width, height),
        },
    };
    let seconds = match (&data["seconds"], &maker) {
        (Value::Null, _) => maker.seconds(),
        (value, Maker::Online(model)) => Some(
            value
                .as_u64()
                .filter(|&seconds| model.lengths.iter().any(|&one| u64::from(one) == seconds))
                .with_context(|| {
                    let lengths: Vec<_> = model.lengths.iter().map(u32::to_string).collect();
                    format!("{name} makes clips of {} seconds", lengths.join(", "))
                })? as f64,
        ),
        _ => bail!("{name} makes clips of one length"),
    };
    // Pictures that the clips begin with, one after the other, and one they all end with.
    let folder = app.root.join(id).join(FOLDER);
    let drawn = list(&folder);
    let begin: Vec<Frame> = match &data["from"] {
        Value::Null => vec![],
        from => {
            ensure!(video, "Only a video begins with a picture");
            from.as_array()
                .filter(|names| (1..=8).contains(&names.len()))
                .context("from must list 1 to 8 pictures of this song")?
                .iter()
                .map(|given| Frame::read(&folder, &drawn, given))
                .collect::<Result<_>>()?
        }
    };
    let last = match &data["last"] {
        Value::Null => None,
        given => {
            ensure!(
                matches!(&maker, Maker::Online(model) if model.last()),
                "{name} cannot end with a picture"
            );
            ensure!(!begin.is_empty(), "Choose a picture to begin with too");
            Some(Frame::read(&folder, &drawn, given)?)
        }
    };
    let described: String = data["scene"]
        .as_str()
        .unwrap_or_default()
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    ensure!(
        described.chars().count() <= if video { 2000 } else { 600 },
        "Describe the {} in {} characters or fewer",
        if video { "video" } else { "picture" },
        if video { 2000 } else { 600 }
    );
    // How a video is to look, for scenes that are chosen from the song.
    let look = data["look"].as_str().unwrap_or_default().trim().to_owned();
    ensure!(look.chars().count() <= 2000, "look is too long");
    // A video somebody described is made of those words alone, unless they name a style too.
    let verbatim = video && !described.trim().is_empty() && data["style"].is_null();
    let title = job.public()["song"]["title"]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    let seed = data["seed"].as_u64().map(|seed| seed as u32);
    // Square pictures are covers to choose from. The other shapes are for a music video and
    // follow the song.
    let scenes: Vec<String> = match described.trim() {
        "" if !begin.is_empty() => {
            let scenes = begin.iter().map(|frame| frame.scene.clone());
            scenes.cycle().take(count).collect()
        }
        "" if shape == 0 && !video => (0..count)
            .map(|turn| pictures::suggest(&title, words("caption"), words("lyrics"), turn))
            .map(|scene| scene.en.clone())
            .collect(),
        "" => {
            let along = pictures::along(&title, words("caption"), words("lyrics"), count);
            let scenes = along.iter().map(|scene| scene.en.clone());
            scenes.cycle().take(count).collect()
        }
        text => vec![text.to_owned(); count],
    };
    let mut plans: VecDeque<Plan> = scenes
        .into_iter()
        .enumerate()
        .map(|(index, scene)| {
            Plan {
                prompt: match video {
                    true if !verbatim && !look.is_empty() => Some(format!(
                        "{}. {look}",
                        scene.trim().trim_end_matches(['.', '。'])
                    )),
                    true if verbatim => Some(scene.trim().to_owned()),
                    true => pictures::compose_clip(&style, &scene, words("caption"), index),
                    false => pictures::compose(&style, &scene, words("caption")),
                }
                .expect("the style was checked"),
                image: (!begin.is_empty()).then(|| begin[index % begin.len()].path.clone()),
                size: match (&maker, begin.is_empty()) {
                    (Maker::Online(_), false) => begin[index % begin.len()].size,
                    _ => (width, height),
                },
                scene,
                // 31 bits, which the engine reads as a positive number.
                seed: seed.map_or_else(rand::random::<u32>, |seed| seed.wrapping_add(index as u32))
                    & 0x7fff_ffff,
            }
        })
        .collect();
    {
        let mut state = app.pictures.0.lock().unwrap();
        ensure!(
            state.drawing.is_none(),
            "Wait for the pictures being drawn to finish"
        );
        state.failed = None;
        state.drawing = Some(Task {
            song: id.into(),
            video,
            online: matches!(maker, Maker::Online(_)),
            total: count,
            done: 0,
            part: 0.0,
            cancelled: false,
            child: None,
        });
    }
    let app = app.clone();
    let song = id.to_owned();
    // Pictures asked for together stay together in a music video.
    let batch = new_id()[..12].to_owned();
    std::thread::spawn(move || {
        let folder = app.root.join(&song).join(FOLDER);
        let result = (|| -> Result<()> {
            fs::create_dir_all(&folder)?;
            for frame in begin.iter().chain(&last) {
                if let Some(bytes) = &frame.sent {
                    fs::write(&frame.path, bytes)?;
                }
            }
            let mut maker = maker;
            while let Some(plan) = plans.pop_front() {
                let name = new_id()[..12].to_owned();
                let kind = match (&maker, video) {
                    (Maker::Online(_), _) => "mp4",
                    (_, true) => "webm",
                    (_, false) => "jpg",
                };
                let output = folder.join(format!("{name}.part.{kind}"));
                let drawn = match &mut maker {
                    Maker::Online(model) => online::make(
                        model,
                        &online::Request {
                            prompt: &plan.prompt,
                            // A clip that begins with a picture takes the picture's shape.
                            shape: match plan.image {
                                Some(_) => (plan.size.0 as i64 - plan.size.1 as i64).signum() as i8,
                                None => shape,
                            },
                            seconds: seconds.unwrap_or_default() as u32,
                            image: plan.image.as_deref(),
                            last: last.as_ref().map(|frame| frame.path.as_path()),
                            output: &output,
                        },
                        |part| {
                            let mut state = app.pictures.0.lock().unwrap();
                            let Some(task) = &mut state.drawing else {
                                return false;
                            };
                            task.part = part;
                            !task.cancelled && !app.closing.load(Ordering::Acquire)
                        },
                    ),
                    Maker::Here(ready) => draw_here(&app, ready, &plan, &output),
                };
                if !matches!(drawn, Ok(true)) {
                    let _ = fs::remove_file(&output);
                    return drawn.map(|_| ());
                }
                let _admission = app.admission.lock().unwrap();
                fs::rename(&output, folder.join(format!("{name}.{kind}")))?;
                let mut drawn = list(&folder);
                let mut entry = json!({"name": name, "scene": plan.scene, "style": (!verbatim && look.is_empty()).then_some(&style), "model": model,
                    "seed": plan.seed, "batch": batch, "width": plan.size.0, "height": plan.size.1, "created": now()});
                if let Some(seconds) = seconds {
                    entry["kind"] = json!("video");
                    entry["format"] = json!(kind);
                    entry["seconds"] = json!(seconds);
                }
                drawn.insert(0, entry);
                write_json(&folder.join(LIST), &drawn)?;
                if let Some(task) = &mut app.pictures.0.lock().unwrap().drawing {
                    task.done += 1;
                    task.part = 0.0;
                }
            }
            Ok(())
        })();
        for frame in begin.iter().chain(&last).filter(|one| one.sent.is_some()) {
            let _ = fs::remove_file(&frame.path);
        }
        let mut state = app.pictures.0.lock().unwrap();
        state.drawing = None;
        if let Err(error) = result {
            eprintln!("Drawing a picture: {error:#}");
            state.failed = Some((song, format!("{error:#}")));
        }
    });
    Ok(())
}

/// Draw one picture of a request. The model keeps the guard it turned out to need.
fn draw_here(app: &App, ready: &mut Ready, plan: &Plan, output: &Path) -> Result<bool> {
    let (width, height) = plan.size;
    let once = |model: &Ready| {
        draw(
            app,
            &Drawing {
                model,
                prompt: &plan.prompt,
                width,
                height,
                seed: plan.seed,
                image: plan.image.as_deref(),
                output,
            },
        )
    };
    let drawn = once(ready);
    // This GPU overflowed: the rest of the pictures are drawn with the guard.
    if matches!(drawn, Ok(true))
        && pictures::blank(output, width, height)
        && let Some(guarded) = ready.guarded()
    {
        eprintln!(
            "{} drew an empty picture; drawing it again with smaller intermediate values",
            ready.name
        );
        *ready = guarded;
        return once(ready);
    }
    drawn
}

/// Whether nothing that comes first is using the models.
fn idle(app: &App) -> bool {
    !app.assigned.load(Ordering::Acquire)
        && app.pictures.1.load(Ordering::Acquire) == 0
        && app.separations.idle()
        && !app.profiles.lock().unwrap().active()
        && app.info.lock().unwrap()["readiness"] != "warming"
}

/// Draw one picture, as often as it takes. False when the request was cancelled.
fn draw(app: &App, drawing: &Drawing) -> Result<bool> {
    let settings = &drawing.model.settings;
    let (steps, video) = (settings.steps, settings.clip.is_some());
    loop {
        // On Windows a program goes on when the one that began it ends without a word.
        #[cfg(windows)]
        let mut _job = None;
        // Free memory is read right before each start: a song may have changed it.
        let hardware = (idle(app) && app.writers_gone()).then(acemusic::hardware::detect);
        let output = {
            // Checked and started under one lock: `make_way` either finds the process or
            // is called after its caller made `idle` false.
            let mut state = app.pictures.0.lock().unwrap();
            let task = state.drawing.as_mut().context("No drawing")?;
            if task.cancelled || app.closing.load(Ordering::Acquire) {
                return Ok(false);
            }
            match hardware.filter(|_| idle(app)) {
                None => None,
                Some(hardware) => {
                    let mut child = pictures::command(drawing, &hardware)?
                        .stdin(Stdio::null())
                        .stdout(Stdio::piped())
                        .stderr(Stdio::piped())
                        .spawn()
                        .context("The picture engine could not be started")?;
                    #[cfg(windows)]
                    match super::windows_job::JobObject::attach(&child) {
                        Ok(job) => _job = Some(job),
                        Err(error) => {
                            let _ = child.kill();
                            let _ = child.wait();
                            return Err(error);
                        }
                    }
                    let output = child.stdout.take().zip(child.stderr.take());
                    task.child = Some(child);
                    output
                }
            }
        };
        // A language model that began to load meanwhile. Not under the lock above, which `ready`
        // takes the other way round.
        if output.is_some() {
            app.writer.gone(true);
        }
        let Some((output, log)) = output else {
            std::thread::sleep(Duration::from_millis(200));
            continue;
        };
        // Read beside the progress: a process whose log nobody reads stops when it is full.
        let log = std::thread::spawn(move || complaint(log));
        follow(app, output, steps, video);
        let errors = log.join().ok().flatten();
        let child = {
            let mut state = app.pictures.0.lock().unwrap();
            state.drawing.as_mut().and_then(|task| task.child.take())
        };
        // An interrupted process was already taken: wait for the turn again, or stop.
        let Some(mut child) = child else {
            continue;
        };
        let status = child.wait()?;
        if status.success() && fs::metadata(drawing.output).is_ok_and(|file| file.len() > 0) {
            return Ok(true);
        }
        bail!(
            "The {} could not be drawn: {}",
            if video { "video" } else { "picture" },
            errors.unwrap_or_else(|| status.to_string())
        );
    }
}

/// How much of the work the bars drawn so far stand for. Reading the text and the last
/// decoding take a share too: for a picture a small one, for a clip about half.
struct Share {
    steps: u32,
    video: bool,
    sampled: bool,
}

impl Share {
    fn of(&mut self, line: &str) -> Option<f64> {
        if line.contains("sample completed") {
            self.sampled = true;
        }
        let (done, total) = pictures::bar(line)?;
        let part = f64::from(done) / f64::from(total);
        match (self.video, self.sampled) {
            (false, _) => (total == self.steps).then_some(0.15 + 0.7 * part),
            (true, false) => (total == self.steps).then_some(0.05 + 0.4 * part),
            (true, true) => Some(0.45 + 0.53 * part),
        }
    }
}

/// What the engine says went wrong. The first error names the cause (a buffer that did not
/// fit, a file it cannot read), the last one the work that failed because of it.
fn complaint(log: impl Read) -> Option<String> {
    let mut errors = BufReader::new(log)
        .split(b'\n')
        .map_while(Result::ok)
        .filter_map(|line| {
            let line = String::from_utf8_lossy(&line);
            let message = line.trim_end().strip_prefix("[E] ")?;
            let message = message.split(" --- ").next().unwrap_or(message);
            Some(message.chars().take(300).collect::<String>())
        });
    let first = errors.next()?;
    Some(match errors.last() {
        Some(last) if last != first => format!("{first}; {last}"),
        _ => first,
    })
}

/// Read the process's output to its end, keeping the page's progress.
fn follow(app: &App, mut output: ChildStdout, steps: u32, video: bool) {
    let mut share = Share {
        steps,
        video,
        sampled: false,
    };
    let mut line = Vec::new();
    let mut buffer = [0; 4096];
    while let Ok(count) = output.read(&mut buffer) {
        if count == 0 {
            break;
        }
        let mut part = None;
        for &byte in &buffer[..count] {
            // Progress bars redraw one line. A bar can arrive without its end, so what is
            // held is also looked at after every read.
            if matches!(byte, b'\n' | b'\r') {
                let text = String::from_utf8_lossy(&line);
                part = share.of(&text).or(part);
                line.clear();
            } else if line.len() < 4096 {
                line.push(byte);
            }
        }
        part = share.of(&String::from_utf8_lossy(&line)).or(part);
        if let Some(part) = part
            && let Some(task) = &mut app.pictures.0.lock().unwrap().drawing
        {
            // A second pass over the noise begins its bar again; the page's never goes back.
            task.part = task.part.max(part);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_failure_names_its_cause_and_what_failed() {
        // Printed by sd-cli master-1282 on stderr, among the lines of its backends.
        let log = "load_backend: loaded CPU backend from /x/libggml-cpu.so\n\
            [E] cannot inspect model source 'a': No such file or directory --- model_loader_files.cpp:32\n\
            [E] generate failed: cannot read model family from 'a' --- main.cpp:835\r\n";
        assert_eq!(
            complaint(log.as_bytes()).unwrap(),
            "cannot inspect model source 'a': No such file or directory; \
             generate failed: cannot read model family from 'a'"
        );
        assert_eq!(
            complaint(&b"[E] one --- a.cpp:1\n[E] one --- a.cpp:1\n"[..]).unwrap(),
            "one"
        );
        assert_eq!(complaint(&b"ggml_vulkan: 0 = GPU\n"[..]), None);
    }

    #[test]
    fn a_clip_spends_half_its_time_after_the_steps() {
        let mut clip = Share {
            steps: 3,
            video: true,
            sampled: false,
        };
        assert_eq!(clip.of("  |==>   | 40/825 - 3.24it/s"), None);
        assert_eq!(clip.of("  |==>   | 3/3 - 3.24it/s").unwrap(), 0.05 + 0.4);
        assert_eq!(clip.of("[I] sample completed in 5.43 s"), None);
        assert_eq!(clip.of("  |==>   | 9/18 - 1.1s/it").unwrap(), 0.45 + 0.265);
        let mut picture = Share {
            steps: 4,
            video: false,
            sampled: false,
        };
        assert_eq!(picture.of("  |==>   | 4/4 - 3.24it/s").unwrap(), 0.15 + 0.7);
    }

    #[test]
    fn a_sent_picture_tells_its_size() {
        // Start, an application part of 4 bytes, then the frame header: 8 bits, 720 by 1280.
        let bytes = [
            0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc2, 0, 17, 8, 2, 0xd0, 5, 0, 3,
        ];
        assert_eq!(jpeg_size(&bytes), Some((1280, 720)));
        for end in 0..15 {
            assert_eq!(jpeg_size(&bytes[..end]), None);
        }
        assert_eq!(jpeg_size(b"\x89PNG\r\n"), None);
        assert_eq!(jpeg_size(&[0xff, 0xd8, 0xff, 0xe0, 0, 0, 0xff]), None);
    }

    #[test]
    fn only_known_picture_routes_exist() {
        for action in [
            "pictures",
            "pictures/cancel",
            "pictures/original",
            "pictures/0123456789ab.jpg",
            "pictures/0123456789ab.webm",
            "pictures/0123456789ab.mp4",
            "pictures/0123456789ab/use",
            "pictures/0123456789ab/delete",
        ] {
            assert!(valid_action(action), "{action}");
        }
        for action in [
            "pictures/",
            "pictures/../x.jpg",
            "pictures/pictures.json",
            "pictures/0123456789AB.jpg",
            "pictures/0123456789ab/cover",
            "picturesque",
        ] {
            assert!(!valid_action(action), "{action}");
        }
    }
}
