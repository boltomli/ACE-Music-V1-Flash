//! Speech, sounds, music, pictures and videos made for a project, right where they are wanted.
//!
//! What is asked for lies on the timeline at once, as a clip of the kind `pending` that can be
//! moved and cut like any other; when it is made, the service puts it into that clip. The clip
//! keeps the request, so that it can be made again, by the page or by an agent, with other
//! words or another model. Every try stays among the files of the project.
//!
//! Work waits in lanes: one voice or sound at a time, one picture at a time on this computer,
//! one song at a time, and several clips at once at an online service.
use super::{
    App, audiocpp, new_id, pictures, project_edits, projects, saved_settings, stage, visuals,
};
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Map, Value, json};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Condvar, Mutex, atomic::Ordering},
    time::{Duration, Instant},
};

const RATE: f64 = 48000.0;
/// So many clips can be asked for at once, and wait in one project.
const MOST: usize = 40;
const WAITING: usize = 200;
/// What a request may say about what is to be made; the rest says where it goes.
const WORDS: [&str; 13] = [
    "kind", "text", "model", "voice", "speed", "instruct", "avoid", "seconds", "lyrics", "style",
    "from", "last", "seed",
];
const PLACES: [&str; 6] = ["start", "track", "track_name", "as", "clip", "volume"];

#[derive(Clone, Copy, PartialEq)]
enum Lane {
    Sound,
    Song,
    Here,
    Online,
}

impl Lane {
    fn room(self) -> usize {
        if self == Self::Online { 4 } else { 1 }
    }
}

struct Job {
    id: String,
    project: String,
    clip: String,
    group: String,
    kind: String,
    name: String,
    by: String,
    lane: Lane,
    /// waiting, making or failed. What is made is no longer here.
    state: &'static str,
    done: Option<f64>,
    begun: Option<Instant>,
    error: Option<String>,
    cancelled: bool,
}

static JOBS: Mutex<Vec<Job>> = Mutex::new(Vec::new());
static CHANGED: Condvar = Condvar::new();

fn with<T>(id: &str, act: impl FnOnce(&mut Job) -> T) -> Option<T> {
    JOBS.lock()
        .unwrap()
        .iter_mut()
        .find(|job| job.id == id)
        .map(act)
}
fn stopped(id: &str) -> bool {
    with(id, |job| job.cancelled).unwrap_or(true)
}

/// What is being made for a project, for everybody who works on it.
pub(super) fn jobs(project: &str) -> Value {
    JOBS.lock()
        .unwrap()
        .iter()
        .filter(|job| job.project == project && !job.cancelled)
        .map(|job| {
            json!({"clip": job.clip, "group": job.group, "kind": job.kind, "name": job.name, "by": job.by, "state": job.state,
                "done": job.done, "seconds": job.begun.map(|at| at.elapsed().as_secs()), "error": job.error})
        })
        .collect()
}

/// How many clips are being made or wait for it, in all projects.
pub(super) fn ordered() -> usize {
    let jobs = JOBS.lock().unwrap();
    jobs.iter()
        .filter(|job| job.state != "failed" && !job.cancelled)
        .count()
}

/// The project is deleted: nothing is made for it any more.
pub(super) fn forget(project: &str) {
    for job in JOBS.lock().unwrap().iter_mut() {
        if job.project == project {
            job.cancelled = true;
        }
    }
    CHANGED.notify_all();
}

pub(super) fn route(
    app: &Arc<App>,
    method: &str,
    project: &str,
    data: &Value,
) -> Result<super::api::Reply> {
    let folder = app.projects().join(project);
    ensure!(folder.join(projects::FILE).is_file(), "Not found");
    super::api::Reply::json(if method == "GET" {
        makers(app, project)?
    } else if !data["cancel"].is_null() {
        cancel(app, &folder, project, data)?
    } else {
        order(app, &folder, project, data)?
    })
}

pub(super) fn models(app: &App) -> Result<PathBuf> {
    Ok(PathBuf::from(
        app.settings.lock().unwrap()["models"]
            .as_str()
            .context("Missing models directory")?,
    ))
}

pub(super) fn build(app: &App) -> Option<String> {
    let chosen = |value: &Value| value["audiocpp_version"].as_str().map(String::from);
    chosen(&app.launch).or_else(|| chosen(&saved_settings()["launch"]))
}

/// The installed models for speech or sounds, the chosen one first.
fn sounds(app: &App, kind: &str) -> Result<Vec<Value>> {
    let (models, kind) = (models(app)?, if kind == "speech" { "tts" } else { "sfx" });
    let mut all = audiocpp::sounds(&models, kind, build(app).as_deref());
    let chosen = audiocpp::chosen(&models, kind);
    all.sort_by_key(|model| model["id"].as_str() != chosen.as_deref());
    Ok(all)
}

/// Why no song can be made now, or nothing.
fn no_music(app: &App) -> Option<String> {
    if let Err(error) = app.require_ready() {
        return Some(error.to_string());
    }
    let info = app.info.lock().unwrap();
    matches!(info["audio_kind"].as_str(), Some("tts" | "sfx"))
        .then(|| "The loaded model makes no music; choose a music model first".into())
}

/// Whether songs are ordered from the ACE Music API, which costs credit.
fn billed_music(app: &App) -> bool {
    app.launch["model"] == acemusic::addons::API_MODEL
}

/// What this computer can make, with the choices of every model, and what is being made.
fn makers(app: &App, project: &str) -> Result<Value> {
    let overview = pictures::overview(app)?;
    let list = |video: bool| -> Vec<Value> {
        overview["models"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|model| model["video"].is_null() != video && model["installed"] == true)
            .filter(|model| {
                model["online"] == true
                    || overview["supported"] == true && overview["engine"] == true
            })
            .map(|model| {
                json!({"id": model["id"], "name": model["name"], "online": model["online"] == true,
                    "last": model["last"] == true, "seconds": model["video"]["seconds"], "lengths": model["video"]["lengths"]})
            })
            .collect()
    };
    let no_music = no_music(app);
    Ok(json!({
        "jobs": jobs(project),
        "speech": sounds(app, "speech")?,
        "sound": sounds(app, "sound")?,
        "music": {"ready": no_music.is_none(), "reason": no_music, "online": billed_music(app)},
        "picture": list(false),
        "video": list(true),
    }))
}

/// The scripts a text is written in, as the languages a model would need to read it.
fn scripts(text: &str) -> Vec<&'static [&'static str]> {
    let has = |low: u32, high: u32| text.chars().any(|c| (low..=high).contains(&(c as u32)));
    let mut found: Vec<&'static [&'static str]> = Vec::new();
    if has(0x3040, 0x30ff) {
        found.push(&["ja"]);
    } else if has(0x4e00, 0x9fff) {
        found.push(&["zh", "yue", "chinese", "cantonese"]);
    }
    if has(0xac00, 0xd7a3) {
        found.push(&["ko", "korean"]);
    }
    if has(0x0400, 0x04ff) {
        found.push(&["ru", "uk", "bg", "sr", "russian"]);
    }
    if has(0x0600, 0x06ff) {
        found.push(&["ar", "fa", "ur", "arabic"]);
    }
    if has(0x0900, 0x097f) {
        found.push(&["hi", "mr", "hindi"]);
    }
    found
}

/// Whether a model can read a text aloud, as far as its list of languages says.
fn reads(model: &Value, text: &str) -> bool {
    let Some(languages) = model["languages"]
        .as_array()
        .filter(|list| !list.is_empty())
    else {
        return true;
    };
    let known: Vec<String> = languages
        .iter()
        .filter_map(|one| one.as_str().map(str::to_lowercase))
        .collect();
    // "auto", "multilingual" and "600+ languages" are no list.
    if known
        .iter()
        .any(|one| one.contains("auto") || one.contains("lang") || one.contains("multi"))
    {
        return true;
    }
    scripts(text).iter().all(|wanted| {
        known.iter().any(|one| {
            wanted
                .iter()
                .any(|name| one == name || one.starts_with(&format!("{name}-")))
        })
    })
}

/// The voice for a text when none is named. Kokoro names its voices by the language they speak.
fn voice_for(model: &Value, text: &str) -> Value {
    let field = &model["fields"]["voice_id"];
    let usual = field["default"].clone();
    let mark = match scripts(text).first().and_then(|names| names.first()) {
        Some(&"zh") => 'z',
        Some(&"ja") => 'j',
        Some(&"hi") => 'h',
        _ => return usual,
    };
    if model["family"] != "kokoro_tts" {
        return usual;
    }
    let mut voices = field["values"].as_array().into_iter().flatten();
    voices
        .find(|voice| voice.as_str().is_some_and(|name| name.starts_with(mark)))
        .cloned()
        .unwrap_or(usual)
}

/// About how long a text takes to say, until its length is known.
fn spoken(text: &str, speed: f64) -> f64 {
    let (mut wide, mut narrow) = (0.0, 0.0);
    for c in text.chars().filter(|c| c.is_alphanumeric()) {
        if (c as u32) >= 0x3040 && (c as u32) < 0xd7a4 {
            wide += 1.0;
        } else {
            narrow += 1.0;
        }
    }
    ((wide / 4.5 + narrow / 13.0) / speed).max(0.8)
}

/// A request that can be made, how it is made, and how long the clip will be.
struct Plan {
    request: Value,
    lane: Lane,
    seconds: f64,
    /// How long it is made, of which the clip can be a part; nothing when the model decides that.
    made: Option<f64>,
}

fn plan(app: &App, shape: i8, given: &Map<String, Value>) -> Result<Plan> {
    let text = |name: &str| given.get(name).and_then(Value::as_str).map(str::trim);
    let kind = text("kind").context("'kind' is speech, sound, music, picture or video")?;
    let words = text("text").unwrap_or_default();
    ensure!(!words.is_empty(), "'text' says what is to be made");
    let most = if kind == "speech" { 5000 } else { 2000 };
    ensure!(
        words.chars().count() <= most,
        "'text' is longer than {most} characters"
    );
    let number = |name: &str, low: f64, high: f64| -> Result<Option<f64>> {
        match given.get(name) {
            None | Some(Value::Null) => Ok(None),
            Some(value) => value
                .as_f64()
                .filter(|value| (low..=high).contains(value))
                .map(Some)
                .with_context(|| format!("'{name}' is a number from {low} to {high}")),
        }
    };
    let seconds = number("seconds", 0.5, 600.0)?;
    let seed = number("seed", 0.0, 2_147_483_647.0)?;
    let mut request = Map::new();
    for name in WORDS {
        if let Some(value) = given.get(name).filter(|value| !value.is_null()) {
            request.insert(name.into(), value.clone());
        }
    }
    request.insert("text".into(), json!(words));
    let known: &[&str] = match kind {
        "speech" => &["voice", "speed", "instruct", "model", "seed"],
        "sound" => &["seconds", "avoid", "model", "seed"],
        "music" => &["seconds", "lyrics", "seed"],
        "picture" => &["style", "seconds", "model", "seed"],
        "video" => &["style", "seconds", "from", "last", "model", "seed"],
        _ => bail!("'kind' is speech, sound, music, picture or video"),
    };
    if let Some(name) = request
        .keys()
        .find(|name| !matches!(name.as_str(), "kind" | "text") && !known.contains(&name.as_str()))
    {
        bail!(
            "'{name}' does not belong to a {kind}: it takes {}",
            known.join(", ")
        );
    }
    let (lane, seconds, made) = match kind {
        "speech" | "sound" => {
            let all = sounds(app, kind)?;
            let what = if kind == "speech" {
                "speech"
            } else {
                "sound effect"
            };
            let model = match text("model") {
                Some(id) => all
                    .iter()
                    .find(|model| model["id"] == id)
                    .with_context(|| format!("There is no {what} model {id} on this computer"))?,
                None => all
                    .iter()
                    .find(|model| reads(model, words))
                    .or(all.first())
                    .with_context(|| format!("Install a {what} model first"))?,
            };
            ensure!(
                reads(model, words),
                "{} does not speak the language of this text; choose another model",
                model["name"].as_str().unwrap_or("The model")
            );
            request.insert("model".into(), model["id"].clone());
            let speed = number("speed", 0.5, 2.0)?;
            let voices = &model["fields"]["voice_id"]["values"];
            if kind == "speech" && voices.is_array() {
                let voice = match text("voice") {
                    Some(voice) => json!(voice),
                    None => voice_for(model, words),
                };
                ensure!(
                    voice.is_null() || voices.as_array().unwrap().contains(&voice),
                    "{} has no voice {voice}",
                    model["name"].as_str().unwrap_or("The model")
                );
                request.insert("voice".into(), voice);
            }
            let length = if kind == "speech" {
                spoken(words, speed.unwrap_or(1.0))
            } else {
                let field = &model["fields"]["duration_sec"];
                let most = field["max"].as_f64().unwrap_or(600.0);
                seconds.unwrap_or(5.0).min(most)
            };
            if kind == "sound" {
                request.insert("seconds".into(), json!(length));
            }
            (Lane::Sound, length, Some(length))
        }
        "music" => {
            if let Some(reason) = no_music(app) {
                bail!(reason);
            }
            (Lane::Song, seconds.unwrap_or(120.0), seconds)
        }
        _ => {
            let video = kind == "video";
            if let Some(style) = text("style") {
                ensure!(
                    acemusic::pictures::STYLES.contains(&style),
                    "Unknown style: {style}"
                );
            }
            let has = |name: &str| given.get(name).is_some_and(|value| !value.is_null());
            let found = pictures::forecast(
                app,
                video,
                text("model"),
                shape,
                seconds.filter(|_| video),
                has("from"),
                has("last"),
            )?;
            request.insert("model".into(), json!(found.model));
            let lane = if found.online {
                Lane::Online
            } else {
                Lane::Here
            };
            // A clip as long as it was wanted, out of one that may be a little longer.
            let made = found.seconds.filter(|_| video);
            let wanted = seconds.or(made).unwrap_or(5.0);
            (lane, made.map_or(wanted, |made| made.min(wanted)), made)
        }
    };
    let seed = seed.map_or_else(|| rand::random::<u32>() & 0x7fff_ffff, |seed| seed as u32);
    request.insert("seed".into(), json!(seed));
    Ok(Plan {
        request: Value::Object(request),
        lane,
        seconds,
        made,
    })
}

/// What a clip is called: the first words of what was asked for.
fn name_of(text: &str) -> String {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.chars().count() <= 48 {
        return line;
    }
    format!("{}…", line.chars().take(47).collect::<String>().trim_end())
}

/// An order that can be made as it stands: what it puts on the timeline, and the work for each clip.
struct Order {
    ops: Vec<Value>,
    work: Vec<(Job, Value)>,
    /// What costs money, in the order it was asked for.
    billed: Vec<Billed>,
}

/// A clip that is made online and paid for.
pub(super) struct Billed {
    /// Its place in the order.
    pub item: usize,
    /// None for a song, which the loaded model makes.
    pub model: Option<String>,
    pub text: String,
    /// None when the model decides how long it is.
    pub seconds: Option<f64>,
}

/// What would be paid for, if this were ordered.
pub(super) fn billed(app: &App, project: &str, data: &Value) -> Result<Vec<Billed>> {
    let folder = app.projects().join(project);
    ensure!(folder.join(projects::FILE).is_file(), "Not found");
    Ok(check(app, &folder, project, data)?.billed)
}

/// Read what is asked for, one request or `items` with several that follow each other, and refuse
/// what could not be made.
fn check(app: &App, folder: &Path, project: &str, data: &Value) -> Result<Order> {
    let by = projects::writer(data);
    let saved = projects::read(folder)?;
    let side = |name: &str| saved["project"][name].as_f64().unwrap_or(1.0);
    let shape = (side("width") - side("height")) as i64;
    let shape = shape.signum() as i8;
    let one = [data.clone()];
    let items = match data["items"].as_array() {
        Some(items) => &items[..],
        None => &one[..],
    };
    ensure!(
        !items.is_empty() && items.len() <= MOST,
        "Ask for 1 to {MOST} clips at once"
    );
    let mine = |job: &&Job| job.project == project && job.state != "failed" && !job.cancelled;
    ensure!(
        JOBS.lock().unwrap().iter().filter(mine).count() + items.len() <= WAITING,
        "Too many clips wait to be made in this project"
    );
    let batch = (items.len() > 1).then(|| new_id()[..12].to_owned());
    let mut names: HashMap<String, String> = HashMap::new();
    let mut last: HashMap<&'static str, String> = HashMap::new();
    let (mut ops, mut work, mut billed) = (Vec::new(), Vec::new(), Vec::new());
    for (index, item) in items.iter().enumerate() {
        let said = |error: anyhow::Error| match items.len() {
            1 => error,
            _ => error.context(format!("Clip {}", index + 1)),
        };
        let mut given = item
            .as_object()
            .context("A clip to make is an object")?
            .clone();
        for name in given.keys() {
            ensure!(
                WORDS.contains(&name.as_str())
                    || PLACES.contains(&name.as_str())
                    || matches!(name.as_str(), "by" | "note" | "doing" | "items" | "paid"),
                "'{name}' is not known here: use {}, {}",
                WORDS.join(", "),
                PLACES.join(", ")
            );
        }
        let again = given.get("clip").and_then(Value::as_str).map(str::to_owned);
        let mut group = new_id()[..12].to_owned();
        let id = match &again {
            Some(wanted) => {
                let clips = saved["project"]["clips"].as_array();
                let mut found = clips
                    .into_iter()
                    .flatten()
                    .filter(|clip| clip["id"].as_str().is_some_and(|id| id.starts_with(wanted)));
                let clip = found
                    .next()
                    .with_context(|| format!("There is no clip {wanted}"))?;
                let source = &clip["source"];
                // What is not said anew is as it was.
                if let Some(known) = source["made"].as_object() {
                    let other = given.get("kind").is_some_and(|kind| *kind != known["kind"]);
                    for (name, value) in known.iter().filter(|_| !other) {
                        // A new try is a new try, and another model has other voices.
                        let anew = name == "seed" && source["kind"] != "pending"
                            || name == "voice" && given.contains_key("model");
                        if !anew && !given.contains_key(name) {
                            given.insert(name.clone(), value.clone());
                        }
                    }
                }
                ensure!(
                    given.contains_key("kind") && given.contains_key("text"),
                    "Clip {wanted} was not made here; say 'kind' and 'text' to fill it with something new"
                );
                if let Some(known) = source["group"].as_str() {
                    group = known.to_owned();
                }
                clip["id"].as_str().unwrap().to_owned()
            }
            None => new_id()[..12].to_owned(),
        };
        // A clip made in the same request can be what another one begins with.
        for name in ["from", "last"] {
            if let Some(made) = given
                .get(name)
                .and_then(Value::as_str)
                .and_then(|value| value.strip_prefix('$'))
            {
                let clip = names
                    .get(made)
                    .with_context(|| format!("Nothing was made as '{made}' before this"))?;
                given.insert(name.into(), json!(format!("clip:{clip}")));
            }
        }
        let plan = plan(app, shape, &given).map_err(said)?;
        let costs = plan.lane == Lane::Online || plan.lane == Lane::Song && billed_music(app);
        if costs && given.get("paid") != Some(&json!(true)) {
            let text = |name: &str| plan.request[name].as_str().map(str::to_owned);
            billed.push(Billed {
                item: index,
                model: text("model"),
                text: text("text").unwrap_or_default(),
                seconds: plan.made,
            });
        }
        let kind = plan.request["kind"].as_str().unwrap().to_owned();
        let name = name_of(plan.request["text"].as_str().unwrap());
        let source = json!({"kind": "pending", "of": kind, "name": name, "group": group, "made": plan.request, "batch": batch});
        let row = project_edits::track_kind(&source).unwrap();
        if let Some(clip) = &again {
            let mut there = saved["project"]["clips"].as_array().unwrap().iter();
            let there = there.find(|other| other["id"] == id.as_str()).unwrap();
            ensure!(
                project_edits::track_kind(&there["source"]) == Some(row),
                "Clip {clip} is not on a {row} track"
            );
            ensure!(
                !JOBS.lock().unwrap().iter().any(|job| job.project == project
                    && job.clip == id
                    && job.state != "failed"
                    && !job.cancelled),
                "Clip {clip} is being made already"
            );
        } else {
            let mut op = json!({"op": "place", "id": id, "source": source, "length": (plan.seconds * 1000.0).round() / 1000.0});
            for name in ["start", "track", "track_name", "as", "volume"] {
                if let Some(value) = given.get(name).filter(|value| !value.is_null()) {
                    op[name] = value.clone();
                }
            }
            if op["start"].is_null()
                && let Some(before) = last.get(row)
            {
                op["start"] = json!(format!("after:{before}"));
                if op["track"].is_null() {
                    op["track"] = json!(format!("with:{before}"));
                }
            }
            ops.push(op);
            last.insert(row, id.clone());
        }
        if let Some(name) = given.get("as").and_then(Value::as_str) {
            names.insert(name.to_owned(), id.clone());
        }
        work.push((
            Job {
                id: new_id(),
                project: project.into(),
                clip: id,
                group,
                kind,
                name,
                by: by.clone(),
                lane: plan.lane,
                state: "waiting",
                done: None,
                begun: None,
                error: None,
                cancelled: false,
            },
            plan.request,
        ));
    }
    // What follows each other stays on one track, if one has the room.
    let long: f64 = ops.iter().filter_map(|op| op["length"].as_f64()).sum();
    if let Some(op) = ops.first_mut().filter(|_| batch.is_some()) {
        op["room"] = json!(long);
    }
    Ok(Order { ops, work, billed })
}

/// Put what is asked for on the timeline and begin to make it. With `clip` a clip is made again,
/// or filled anew.
fn order(app: &Arc<App>, folder: &Path, project: &str, data: &Value) -> Result<Value> {
    let by = projects::writer(data);
    let Order { ops, work, billed } = check(app, folder, project, data)?;
    // What costs money is made only for somebody who said yes to that.
    ensure!(
        billed.is_empty() || data["paid"] == true,
        crate::mcp::CLIPS_BILLED
    );
    let clips: Vec<Value> = work.iter().map(|(job, _)| json!(job.clip)).collect();
    if ops.is_empty() {
        projects::greet(project, &by, data["doing"].as_str());
    } else {
        let note = data["note"]
            .as_str()
            .map_or_else(|| format!("Make: {}", work[0].0.name), str::to_owned);
        let mut change = json!({"ops": ops, "by": by, "note": note});
        if !data["doing"].is_null() {
            change["doing"] = data["doing"].clone();
        }
        projects::edits(folder, project, &change, &|source| Ok(source.clone()))?;
    }
    for (job, request) in work {
        let id = job.id.clone();
        {
            let mut jobs = JOBS.lock().unwrap();
            // A new try takes the place of the one that failed.
            jobs.retain(|other| other.project != job.project || other.clip != job.clip);
            jobs.push(job);
        }
        let (app, folder) = (app.clone(), folder.to_owned());
        std::thread::spawn(move || self::work(&app, &folder, &id, &request));
    }
    Ok(
        json!({"clips": clips, "making": jobs(project), "revision": projects::read(folder)?["revision"]}),
    )
}

/// Give up what is being made for a clip. A clip that only waited for it goes too.
fn cancel(app: &App, folder: &Path, project: &str, data: &Value) -> Result<Value> {
    let wanted = data["cancel"].as_str().context("Name the clip")?;
    let mut found = Vec::new();
    for job in JOBS.lock().unwrap().iter_mut() {
        if job.project == project && !job.cancelled && job.clip.starts_with(wanted) {
            job.cancelled = true;
            found.push((job.id.clone(), job.group.clone(), job.lane, job.state));
        }
    }
    CHANGED.notify_all();
    for (id, _, lane, state) in &found {
        match lane {
            Lane::Sound if *state == "making" => {
                let _ = app.engine().call("speak_cancel", json!({"job": id}));
            }
            Lane::Here => app.pictures.forget(id),
            _ => {}
        }
        if *state == "failed" {
            JOBS.lock().unwrap().retain(|job| job.id != *id);
        }
    }
    let saved = projects::read(folder)?;
    let clips = saved["project"]["clips"].as_array().into_iter().flatten();
    let mut groups: Vec<String> = found.into_iter().map(|(_, group, ..)| group).collect();
    // Also one that the service had begun before it was started anew.
    groups.extend(
        clips
            .filter(|clip| {
                clip["source"]["kind"] == "pending"
                    && clip["id"].as_str().is_some_and(|id| id.starts_with(wanted))
            })
            .filter_map(|clip| clip["source"]["group"].as_str().map(str::to_owned)),
    );
    groups.sort();
    groups.dedup();
    ensure!(
        !groups.is_empty(),
        "Nothing is being made for clip {wanted}"
    );
    for group in groups {
        projects::withdraw(folder, &group, &projects::writer(data))?;
    }
    Ok(json!({"making": jobs(project)}))
}

/// The life of one job, on a thread of its own.
fn work(app: &Arc<App>, folder: &Path, id: &str, request: &Value) {
    let result = make(app, folder, id, request);
    let mut jobs = JOBS.lock().unwrap();
    if let Some(at) = jobs.iter().position(|job| job.id == id) {
        match result {
            Err(error) if !jobs[at].cancelled && !app.closing.load(Ordering::Acquire) => {
                eprintln!("Making a clip: {error:#}");
                jobs[at].state = "failed";
                jobs[at].error = Some(format!("{error:#}"));
            }
            _ => {
                jobs.remove(at);
            }
        }
    }
    CHANGED.notify_all();
}

/// Wait until this job is the next of its lane. False when it is no longer wanted.
fn turn(app: &App, folder: &Path, id: &str) -> bool {
    let mut jobs = JOBS.lock().unwrap();
    loop {
        let Some(at) = jobs.iter().position(|job| job.id == id) else {
            return false;
        };
        if jobs[at].cancelled || app.closing.load(Ordering::Acquire) {
            return false;
        }
        let lane = jobs[at].lane;
        let same = |job: &&Job| job.lane == lane && !job.cancelled;
        let busy = jobs.iter().filter(same).filter(|job| job.state == "making");
        let before = jobs[..at]
            .iter()
            .filter(same)
            .any(|job| job.state == "waiting");
        if busy.count() < lane.room() && !before {
            // Taken off the timeline while it waited, it is not made.
            if !wanted(folder, &jobs[at].clip) {
                return false;
            }
            jobs[at].state = "making";
            jobs[at].begun = Some(Instant::now());
            return true;
        }
        jobs = CHANGED
            .wait_timeout(jobs, Duration::from_millis(500))
            .unwrap()
            .0;
    }
}

fn clip_in(saved: &Value, id: &str) -> Option<Value> {
    let clips = saved["project"]["clips"].as_array()?;
    clips.iter().find(|clip| clip["id"] == id).cloned()
}
fn wanted(folder: &Path, clip: &str) -> bool {
    projects::read(folder).is_ok_and(|saved| clip_in(&saved, clip).is_some())
}

/// The picture a clip begins or ends with, as a file: one that is being made is waited for.
fn frame(
    app: &App,
    folder: &Path,
    project: &str,
    id: &str,
    from: &Value,
) -> Result<Option<PathBuf>> {
    let mut address = from.clone();
    if let Some(name) = from.as_str() {
        let source = if let Some(clip) = name.strip_prefix("clip:") {
            let clip = loop {
                if stopped(id) || app.closing.load(Ordering::Acquire) {
                    return Ok(None);
                }
                let saved = projects::read(folder)?;
                let found = clip_in(&saved, clip)
                    .with_context(|| format!("The clip {clip} to begin with is gone"))?;
                if found["source"]["kind"] != "pending" {
                    break found;
                }
                let state = JOBS
                    .lock()
                    .unwrap()
                    .iter()
                    .find(|job| job.project == project && job.clip == clip && !job.cancelled)
                    .map(|job| job.state);
                ensure!(
                    state.is_some_and(|state| state != "failed"),
                    "What it begins with could not be made"
                );
                std::thread::sleep(Duration::from_millis(300));
            };
            if clip["source"]["kind"] == "video" {
                // The next shot goes on from the last picture of this one.
                let end =
                    clip["start"].as_f64().unwrap_or(0.0) + clip["length"].as_f64().unwrap_or(0.0);
                address = json!((end / RATE - 0.05).max(0.0));
                Value::Null
            } else {
                clip["source"].clone()
            }
        } else {
            projects::find_file(&app.projects(), project, name)?
        };
        ensure!(
            source.is_null() || source["kind"] == "image",
            "Only a picture or a video can begin a clip"
        );
        if !source.is_null() {
            address = source["url"].clone();
        }
        if let Some((_, file)) = address
            .as_str()
            .and_then(|url| url.split_once("?file="))
            .filter(|(_, file)| file.ends_with(".jpg"))
        {
            return Ok(Some(visuals::media_path(folder, file)));
        }
    } else {
        ensure!(from.is_number(), "'from' is a time, a picture or clip:ID");
    }
    let bytes = stage::still(project, &projects::read(folder)?, &address)?;
    let path = folder.join(format!("{}.still.jpg", new_id()));
    fs::write(&path, bytes)?;
    Ok(Some(path))
}

fn make(app: &Arc<App>, folder: &Path, id: &str, request: &Value) -> Result<()> {
    let known = with(id, |job| {
        (
            job.project.clone(),
            job.clip.clone(),
            job.group.clone(),
            job.name.clone(),
            job.by.clone(),
        )
    });
    let Some((project, clip, group, name, by)) = known else {
        return Ok(());
    };
    let kind = request["kind"].as_str().unwrap_or("");
    // Before its turn, so that the picture it waits for can be drawn in the same lane.
    let mut frames = Vec::new();
    for name in ["from", "last"] {
        frames.push(match &request[name] {
            Value::Null => None,
            from => match frame(app, folder, &project, id, from)? {
                None => return Ok(()),
                some => some,
            },
        });
    }
    let made = if turn(app, folder, id) {
        let media = visuals::media_path(folder, "");
        fs::create_dir_all(&media)?;
        let stem = new_id();
        match kind {
            "speech" | "sound" => sound(app, id, request, &media.join(format!("{stem}.wav"))),
            "music" => song(app, id, request),
            _ => shot(app, id, &project, request, &frames, &media.join(&stem)),
        }
    } else {
        Ok(None)
    };
    for path in frames.into_iter().flatten() {
        if path.to_string_lossy().ends_with(".still.jpg") {
            let _ = fs::remove_file(path);
        }
    }
    let Some(mut entry) = made? else {
        return Ok(());
    };
    if let Some(file) = entry.as_object_mut().unwrap().remove("file") {
        let file = file.as_str().unwrap_or("").to_owned();
        entry["url"] = json!(format!("/api/projects/{project}/media?file={file}"));
        if kind == "video" {
            // What the file says, or without a browser to read it what was asked for.
            if let Ok(facts) = stage::probe(entry["url"].as_str().unwrap()) {
                if let Some(seconds) = facts["seconds"].as_f64().filter(|one| *one > 0.0) {
                    entry["length"] = json!((seconds * RATE).round() as u64);
                }
                for name in ["width", "height", "sound"] {
                    entry[name] = facts[name].clone();
                }
            }
        }
    }
    entry["name"] = json!(name);
    entry["group"] = json!(group);
    entry["made"] = request.clone();
    projects::deliver(folder, &clip, entry, &by, &format!("Made: {name}"))
}

/// One line of speech or one sound, by a model that runs only for it.
fn sound(app: &App, id: &str, request: &Value, output: &Path) -> Result<Option<Value>> {
    let speech = request["kind"] == "speech";
    let model = request["model"].as_str().context("Choose a model")?;
    let kind = if speech { "tts" } else { "sfx" };
    let plan = audiocpp::resolve_tool(&models(app)?, model, kind, build(app).as_deref())?;
    let mut options = json!({"seed": request["seed"]});
    for (ours, theirs) in [
        ("voice", "voice_id"),
        ("speed", "speed"),
        ("instruct", "instruct"),
        ("avoid", "negative_prompt"),
    ] {
        if !request[ours].is_null() {
            options[theirs] = request[ours].clone();
        }
    }
    let held = app.take_card();
    let done = app.engine().call(
        "speak",
        json!({"job": id, "recipe": plan["recipe"], "server": plan["server"], "text": request["text"],
            "options": options, "seconds": request["seconds"], "output": output}),
    );
    drop(held);
    if stopped(id) {
        let _ = fs::remove_file(output);
        return Ok(None);
    }
    let samples = done?["samples"]
        .as_u64()
        .filter(|samples| *samples >= 2400)
        .context("The model made no sound of this")?;
    let file = output.file_name().unwrap().to_string_lossy();
    Ok(Some(
        json!({"kind": "audio", "file": file, "length": samples}),
    ))
}

/// Music from the loaded model. It is a song of the library like any other.
fn song(app: &Arc<App>, id: &str, request: &Value) -> Result<Option<Value>> {
    let mut input = json!({"caption": request["text"], "lyrics": request["lyrics"].as_str().unwrap_or(""), "seed": request["seed"]});
    if !request["seconds"].is_null() {
        input["duration"] = request["seconds"].clone();
    }
    let song = app.create(input)?;
    let song = song["id"].as_str().context("No song was made")?.to_owned();
    loop {
        std::thread::sleep(Duration::from_millis(400));
        let job = app.store.lock().unwrap().get(&song)?;
        if stopped(id) || app.closing.load(Ordering::Acquire) {
            let _ = app.control(&song, "stop", json!({}));
            return Ok(None);
        }
        let length = request["seconds"].as_f64().map(|seconds| seconds * RATE);
        with(id, |job_here| {
            job_here.done = length.map(|length| (job.samples as f64 / length).min(0.99));
        });
        match job.status.as_str() {
            "complete" | "stopped" if job.samples >= 2400 => {
                let name = job.public()["song"]["title"].clone();
                return Ok(Some(
                    json!({"kind": "song", "id": song, "title": name, "length": job.samples}),
                ));
            }
            "complete" | "stopped" | "failed" => {
                bail!("The song could not be made; the library says why")
            }
            _ => {}
        }
    }
}

/// A picture, or a clip that may begin and end with one.
fn shot(
    app: &App,
    id: &str,
    project: &str,
    request: &Value,
    frames: &[Option<PathBuf>],
    output: &Path,
) -> Result<Option<Value>> {
    let video = request["kind"] == "video";
    let model = request["model"].as_str();
    let saved = projects::read(&app.projects().join(project))?;
    let side = |name: &str| saved["project"][name].as_i64().unwrap_or(1);
    let shape = (side("width") - side("height")).signum() as i8;
    let begins = frames[0].is_some();
    let found = pictures::forecast(
        app,
        video,
        model,
        shape,
        request["seconds"].as_f64().filter(|_| video),
        begins,
        frames[1].is_some(),
    )?;
    let text = request["text"].as_str().unwrap_or("").to_owned();
    let prompt = match request["style"].as_str() {
        Some(style) if video => acemusic::pictures::compose_clip(style, &text, "", 0),
        Some(style) => acemusic::pictures::compose(style, &text, ""),
        None => Some(text),
    };
    let shot = pictures::Shot {
        video,
        model: found.model,
        prompt: prompt.context("Unknown style")?,
        shape,
        seconds: found.seconds.map(|seconds| seconds.round() as u32),
        image: frames[0].clone(),
        last: frames[1].clone(),
        seed: request["seed"].as_u64().unwrap_or(0) as u32,
    };
    // What this computer draws tells its progress to the pictures, not to `going`.
    let over = std::sync::atomic::AtomicBool::new(false);
    let made = std::thread::scope(|scope| {
        if !found.online {
            scope.spawn(|| {
                while !over.load(Ordering::Acquire) {
                    if let Some(part) = pictures::share(app, id) {
                        with(id, |job| job.done = Some(part));
                    }
                    std::thread::sleep(Duration::from_millis(300));
                }
            });
        }
        let made = pictures::shoot(app, id, &shot, output, &mut |part| {
            with(id, |job| {
                job.done = found.online.then_some(part);
                !job.cancelled
            })
            .unwrap_or(false)
                && !app.closing.load(Ordering::Acquire)
        });
        over.store(true, Ordering::Release);
        made
    })?;
    let Some((path, width, height)) = made else {
        return Ok(None);
    };
    let file = path.file_name().unwrap().to_string_lossy().into_owned();
    if stopped(id) {
        let _ = fs::remove_file(&path);
        return Ok(None);
    }
    let mut entry = json!({"kind": if video { "video" } else { "image" }, "file": file, "width": width, "height": height});
    if video {
        entry["length"] = json!((found.seconds.unwrap_or(5.0) * RATE).round() as u64);
    }
    Ok(Some(entry))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_model_is_chosen_that_reads_the_text() {
        let kokoro = json!({"family": "kokoro_tts", "languages": ["en-us", "ja", "zh"],
            "fields": {"voice_id": {"default": "af_heart", "values": ["af_heart", "jf_alpha", "zf_xiaobei"]}}});
        assert!(reads(&kokoro, "你好") && reads(&kokoro, "Hello"));
        assert!(!reads(&kokoro, "안녕"));
        assert_eq!(voice_for(&kokoro, "你好"), "zf_xiaobei");
        assert_eq!(voice_for(&kokoro, "こんにちは、世界"), "jf_alpha");
        assert_eq!(voice_for(&kokoro, "Hello"), "af_heart");
        assert!(!reads(&json!({"languages": ["en", "fr"]}), "你好"));
        assert!(reads(&json!({"languages": ["80+ languages"]}), "안녕"));
        assert!(reads(&json!({}), "안녕"));
    }

    #[test]
    fn a_line_has_about_the_length_it_takes_to_say() {
        assert!((2.0..4.0).contains(&spoken(
            "Every morning the harbour wakes before the town.",
            1.0
        )));
        assert!((2.0..4.0).contains(&spoken("清晨的港口总是比小镇先醒来。", 1.0)));
        assert_eq!(spoken("Oh", 1.0), 0.8);
    }

    #[test]
    fn a_clip_is_called_by_its_first_words() {
        assert_eq!(name_of("  Rain\n on glass "), "Rain on glass");
        assert_eq!(name_of(&"word ".repeat(30)).chars().last(), Some('…'));
    }
}
