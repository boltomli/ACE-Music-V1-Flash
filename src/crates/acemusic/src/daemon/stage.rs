//! The stage: one browser without a window that keeps the projects ready to be drawn, for every
//! agent that wants to see them. It draws with the page's own code, so an agent sees what the
//! person sees and what the film will show. A picture is drawn once for all who ask for it.
//!
//! The browser asks for work (`/api/stage/next`) and brings it back (`/api/stage/done`). It is
//! started when the first picture is wanted and ended when none has been for some minutes.
use super::api::Reply;
use crate::browser::{self, Hidden};
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashMap, VecDeque},
    sync::{
        Condvar, Mutex,
        atomic::{AtomicU16, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

/// How long a browser may take to open its page, and a picture to be drawn.
const OPENING: Duration = Duration::from_secs(45);
const DRAWING: Duration = Duration::from_secs(60);
/// The browser hears of nothing to do after so long, and asks again.
const PAUSE: Duration = Duration::from_secs(15);
/// It is ended when nobody has wanted anything for so long.
const IDLE: Duration = Duration::from_secs(600);
const KEPT: usize = 64;

type Drawn = Result<(String, Vec<u8>), String>;

struct State {
    browser: Option<Hidden>,
    started: Option<Instant>,
    /// When the browser asked last, and when somebody wanted something last.
    heard: Option<Instant>,
    wanted: Option<Instant>,
    next: u64,
    waiting: VecDeque<Value>,
    done: BTreeMap<u64, Drawn>,
    seen: VecDeque<(String, Vec<u8>)>,
    exports: BTreeMap<String, Value>,
}

static STATE: Mutex<State> = Mutex::new(State {
    browser: None,
    started: None,
    heard: None,
    wanted: None,
    next: 0,
    waiting: VecDeque::new(),
    done: BTreeMap::new(),
    seen: VecDeque::new(),
    exports: BTreeMap::new(),
});
static CHANGED: Condvar = Condvar::new();
static PORT: AtomicU16 = AtomicU16::new(0);

pub(super) fn set_port(port: u16) {
    PORT.store(port, Ordering::Release);
}

/// End the browser with the service.
pub(super) fn close() {
    let mut state = STATE.lock().unwrap();
    state.browser = None;
    state.waiting.clear();
    CHANGED.notify_all();
}

/// Make sure a browser is there, or on its way.
fn open(state: &mut State) -> Result<()> {
    state.wanted = Some(Instant::now());
    if state.browser.as_mut().is_some_and(Hidden::alive) {
        return Ok(());
    }
    let program = browser::browsers()
        .into_iter()
        .find(|path| path.is_file())
        .context("Seeing a project needs Chrome, Edge, Chromium or Brave on this computer")?;
    let port = PORT.load(Ordering::Acquire);
    ensure!(port > 0, "The service is not ready yet");
    let address = format!("{}/project-stage.html", acemusic::address::url(port));
    state.browser = Some(browser::hidden(&program, &address)?);
    state.started = Some(Instant::now());
    state.heard = None;
    thread::spawn(|| {
        loop {
            thread::sleep(Duration::from_secs(5));
            let mut state = STATE.lock().unwrap();
            let busy = state
                .exports
                .values()
                .any(|export| export["done"].is_number());
            let idle = !busy && state.wanted.is_some_and(|at| at.elapsed() > IDLE);
            if state.browser.is_none() || idle {
                state.browser = None;
                return;
            }
        }
    });
    Ok(())
}

fn give(state: &mut State, mut job: Value) -> u64 {
    state.next += 1;
    job["job"] = json!(state.next);
    state.waiting.push_back(job);
    CHANGED.notify_all();
    state.next
}

/// Have the browser do something, and wait for it.
fn ask(job: Value) -> Result<(String, Vec<u8>)> {
    // A long film takes a while to be heard.
    let most = if job["do"] == "hear" {
        DRAWING * 10
    } else {
        DRAWING
    };
    let mut state = STATE.lock().unwrap();
    open(&mut state)?;
    let number = give(&mut state, job);
    let began = Instant::now();
    loop {
        if let Some(done) = state.done.remove(&number) {
            state.wanted = Some(Instant::now());
            return done.map_err(|error| anyhow::anyhow!("{error}"));
        }
        let limit = if state.heard.is_none() { OPENING } else { most };
        let gone = !state.browser.as_mut().is_some_and(Hidden::alive);
        if gone || began.elapsed() > limit {
            state.waiting.retain(|job| job["job"] != number);
            // One that does not answer is started anew the next time.
            state.browser = None;
            bail!("The browser that draws the project did not answer; ask again");
        }
        state = CHANGED
            .wait_timeout(state, Duration::from_secs(1))
            .unwrap()
            .0;
    }
}

/// `/api/stage/...`: only the browser itself uses these.
pub(super) fn route(
    method: &str,
    path: &str,
    query: &HashMap<String, String>,
    body: &[u8],
) -> Result<Reply> {
    let mut state = STATE.lock().unwrap();
    match (method, path) {
        ("GET", "/api/stage/next") => {
            state.heard = Some(Instant::now());
            let until = Instant::now() + PAUSE;
            while state.waiting.is_empty() {
                let left = until.saturating_duration_since(Instant::now());
                if left.is_zero() || state.browser.is_none() {
                    return Reply::json(json!({"end": state.browser.is_none()}));
                }
                state = CHANGED.wait_timeout(state, left).unwrap().0;
            }
            Reply::json(state.waiting.pop_front().unwrap())
        }
        ("POST", "/api/stage/done") => {
            let number: u64 = query
                .get("job")
                .and_then(|job| job.parse().ok())
                .context("Not found")?;
            if let Some(id) = query.get("export") {
                let export = if let Some(error) = query.get("error") {
                    json!({"error": error})
                } else if let Some(bytes) = query.get("finished") {
                    json!({"finished": bytes.parse::<u64>().unwrap_or(0)})
                } else {
                    let done = query.get("done").and_then(|done| done.parse::<f64>().ok());
                    json!({"done": done.unwrap_or(0.0)})
                };
                state.exports.insert(id.clone(), export);
                state.wanted = Some(Instant::now());
                return Reply::json(json!({}));
            }
            let done = match query.get("error") {
                Some(error) => Err(error.clone()),
                None => Ok((
                    query.get("media").cloned().unwrap_or("image/jpeg".into()),
                    body.to_vec(),
                )),
            };
            state.done.insert(number, done);
            CHANGED.notify_all();
            Reply::json(json!({}))
        }
        _ => bail!("Not found"),
    }
}

/// The project at some times, as one picture: `at` lists them, or `from`, `to` and `count`
/// spread them evenly. Each picture has its time written on it.
pub(super) fn look(id: &str, saved: &Value, query: &HashMap<String, String>) -> Result<Reply> {
    let number = |name: &str| query.get(name).and_then(|value| value.parse::<f64>().ok());
    let length = super::project_edits::outline(&saved["project"])["length"]
        .as_f64()
        .unwrap_or(0.0);
    ensure!(length > 0.0, "There is nothing in this project yet");
    let times: Vec<f64> = match query.get("at") {
        Some(list) => list
            .split(',')
            .map(|time| {
                time.trim()
                    .parse()
                    .ok()
                    .filter(|time: &f64| (0.0..=length).contains(time))
                    .with_context(|| format!("'{time}' is not a time of this film of {length} s"))
            })
            .collect::<Result<_>>()?,
        None => {
            let from = number("from").unwrap_or(0.0).clamp(0.0, length);
            let to = number("to").unwrap_or(length).clamp(from, length);
            let count = number("count").unwrap_or(12.0).clamp(1.0, 48.0) as usize;
            // The middle of each part, so that the first and last are not a fade.
            (0..count)
                .map(|index| from + (to - from) * (index as f64 + 0.5) / count as f64)
                .collect()
        }
    };
    ensure!(
        !times.is_empty() && times.len() <= 48,
        "Look at 1 to 48 times at once"
    );
    let width = number("width")
        .unwrap_or(if times.len() == 1 { 960.0 } else { 360.0 })
        .clamp(80.0, 1920.0) as u32;
    let key = format!("{id} {} {width} {times:?}", saved["revision"]);
    {
        let mut state = STATE.lock().unwrap();
        if let Some(at) = state.seen.iter().position(|(known, _)| *known == key) {
            let found = state.seen.remove(at).unwrap();
            let body = found.1.clone();
            state.seen.push_back(found);
            return Ok(picture(body, "image/jpeg"));
        }
    }
    let (media, body) = ask(
        json!({"do": "look", "project": id, "revision": saved["revision"], "times": times, "width": width}),
    )?;
    let mut state = STATE.lock().unwrap();
    state.seen.push_back((key, body.clone()));
    if state.seen.len() > KEPT {
        state.seen.pop_front();
    }
    Ok(picture(body, &media))
}

fn picture(body: Vec<u8>, media: &str) -> Reply {
    Reply {
        status: 200,
        media: media.into(),
        body,
        file: None,
        remove: false,
        download: None,
    }
}

/// Seconds, size and sound of a file.
pub(super) fn probe(url: &str) -> Result<Value> {
    let (_, body) = ask(json!({"do": "probe", "url": url}))?;
    serde_json::from_slice(&body).context("The file cannot be read")
}

/// One picture as a JPEG file for a model that begins a clip with it: a picture by its
/// address, or the film at a time, without its texts.
pub(super) fn still(id: &str, saved: &Value, from: &Value) -> Result<Vec<u8>> {
    let job = json!({"do": "still", "project": id, "revision": saved["revision"], "from": from});
    Ok(ask(job)?.1)
}

/// What is said in the film, or with `sung` what is sung, as a WAV file. Empty when nobody does.
pub(super) fn voice(id: &str, saved: &Value, sung: bool, clips: &Value) -> Result<Vec<u8>> {
    let job = json!({"do": "hear", "project": id, "revision": saved["revision"], "sung": sung, "clips": clips});
    Ok(ask(job)?.1)
}

/// Begin to write the film. `exporting` says how far it is.
pub(super) fn export(id: &str, saved: &Value, data: &Value) -> Result<Value> {
    let mut state = STATE.lock().unwrap();
    if state
        .exports
        .get(id)
        .is_some_and(|export| export["done"].is_number())
        && state.browser.as_mut().is_some_and(Hidden::alive)
    {
        bail!("This film is being written already");
    }
    let short = data["quality"].as_u64().unwrap_or(1080);
    ensure!(
        [480, 720, 1080, 1440, 2160].contains(&short),
        "The quality is 480, 720, 1080, 1440 or 2160"
    );
    ensure!(
        data["fps"].is_null() || [24, 25, 30, 50, 60].iter().any(|fps| data["fps"] == *fps),
        "A film has 24, 25, 30, 50 or 60 frames a second"
    );
    ensure!(
        saved["project"]["clips"]
            .as_array()
            .is_some_and(|clips| !clips.is_empty()),
        "There is nothing in this project yet"
    );
    open(&mut state)?;
    state.exports.insert(id.into(), json!({"done": 0.0}));
    give(
        &mut state,
        json!({"do": "export", "project": id, "revision": saved["revision"], "short": short, "fps": data["fps"], "from": data["from"], "to": data["to"]}),
    );
    Ok(json!({"done": 0.0}))
}

/// Whether a film is being written.
pub(super) fn writes() -> bool {
    let mut state = STATE.lock().unwrap();
    state.exports.values().any(|one| one["done"].is_number())
        && state.browser.as_mut().is_some_and(Hidden::alive)
}

pub(super) fn exporting(id: &str) -> Value {
    let mut state = STATE.lock().unwrap();
    let export = state.exports.get(id).cloned().unwrap_or(Value::Null);
    if export["done"].is_number() && !state.browser.as_mut().is_some_and(Hidden::alive) {
        return json!({"error": "The browser that writes the film has ended"});
    }
    export
}
