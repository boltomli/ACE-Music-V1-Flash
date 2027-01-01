//! Video models that run at an online service, with the user's own API key.
//!
//! `assets/online-videos.json` lists the models, and for each the providers that run it with the
//! fields their documentation gives. A model is chosen by its name alone; which provider runs it
//! follows from the keys somebody entered, and from the one they prefer. Only the
//! written scene, the style and the chosen picture are sent, and only when somebody asks for
//! a clip with one of these models. Keys stay in `keys.json` beside the settings, readable by
//! this user alone; they are never shown again, logged or returned by the service.
use crate::{address::config_dir, fetch, settings};
use anyhow::{Context, Result, bail, ensure};
use base64::{Engine, prelude::BASE64_STANDARD};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    env, fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};

/// Between two questions about a clip, and how long one may take before it is given up.
const PAUSE: Duration = Duration::from_secs(2);
const LONGEST: Duration = Duration::from_secs(30 * 60);
/// Questions that may go unanswered in a row: the clip is paid for, so a short loss of the
/// network must not lose it.
const MISSED: u32 = 30;
const LARGEST: u64 = 1 << 30;
const PREFERRED: &str = "video_provider";

#[derive(Deserialize)]
struct Catalog {
    providers: Vec<Provider>,
    models: Vec<Model>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Provider {
    id: String,
    pub name: String,
    /// The environment variable the service's own tools read.
    env: String,
    /// Where a key is made, and what a clip costs.
    keys: String,
    prices: String,
    url: String,
    #[serde(default)]
    recommended: bool,
    /// It makes songs, not video: the ACE Music API, whose requests the engine sends.
    #[serde(default)]
    songs: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Model {
    pub id: String,
    pub title: String,
    pub seconds: u32,
    /// The lengths in seconds a clip can have; `seconds` is the usual one.
    pub lengths: Vec<u32>,
    #[serde(default = "yes")]
    square: bool,
    #[serde(default)]
    recommended: bool,
    /// The model at each provider that runs it.
    at: BTreeMap<String, Offer>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Offer {
    /// The model's name there; some have another for clips that begin with a picture.
    text: String,
    image: Option<String>,
    /// Where the pictures go: a field, or a role in a list.
    image_field: Option<String>,
    last_field: Option<String>,
    /// What the shape is called, where it has a name of its own.
    ratio_field: Option<String>,
    /// The shape to ask for when a picture begins the clip: `shape` for the picture's own, or a
    /// word of the service. Without it none is sent, and the clip follows the picture.
    image_ratio: Option<String>,
    input: Value,
}

fn yes() -> bool {
    true
}

static CATALOG: LazyLock<Catalog> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../assets/online-videos.json"))
        .expect("the list of online video models is valid")
});

/// One clip to make. `shape` is 0 for a square, 1 for a wide and -1 for a tall one; with a
/// picture the clip has the picture's shape.
pub struct Request<'a> {
    pub prompt: &'a str,
    pub shape: i8,
    pub seconds: u32,
    pub image: Option<&'a Path>,
    /// A picture to end with, beside the one to begin with.
    pub last: Option<&'a Path>,
    pub output: &'a Path,
}

pub fn model(id: &str) -> Option<&'static Model> {
    CATALOG.models.iter().find(|model| model.id == id)
}

fn provider(id: &str) -> Option<&'static Provider> {
    CATALOG.providers.iter().find(|provider| provider.id == id)
}

/// The providers with a key, the preferred one first.
fn keyed() -> Vec<&'static Provider> {
    let preferred = settings::read()[PREFERRED].as_str().map(String::from);
    let mut found: Vec<_> = CATALOG
        .providers
        .iter()
        .filter(|provider| !provider.songs && key(provider).is_some())
        .collect();
    found.sort_by_key(|provider| Some(&provider.id) != preferred.as_ref());
    found
}

impl Model {
    /// Who runs it now: the first provider with a key that has it.
    fn provider(&self) -> Option<&'static Provider> {
        self.among(&keyed())
    }

    fn among(&self, keyed: &[&'static Provider]) -> Option<&'static Provider> {
        let mut keyed = keyed.iter().copied();
        keyed.find(|provider| self.at.contains_key(&provider.id))
    }

    pub fn ready(&self) -> bool {
        self.provider().is_some()
    }

    /// The name of the provider that is paid for it now.
    pub fn paid_to(&self) -> Option<&'static str> {
        self.provider().map(|provider| provider.name.as_str())
    }

    /// Refuse without a key, in words that say what to do.
    pub fn check(&self) -> Result<()> {
        ensure!(self.ready(), "Enter an API key for {} first", self.title);
        Ok(())
    }

    /// Whether a clip can end with a picture, at the provider that would run it.
    pub fn last(&self) -> bool {
        self.last_at(self.provider())
    }

    fn last_at(&self, provider: Option<&Provider>) -> bool {
        let offer = match provider {
            Some(provider) => self.at.get(&provider.id),
            None => CATALOG
                .providers
                .iter()
                .find_map(|provider| self.at.get(&provider.id)),
        };
        offer.is_some_and(|offer| offer.last_field.is_some())
    }

    /// The size of a clip in pixels, by its shape.
    pub fn fit(&self, shape: i8) -> Result<(u32, u32)> {
        ensure!(
            shape != 0 || self.square,
            "{} makes wide and tall video, not square",
            self.title
        );
        Ok(match shape {
            0 => (960, 960),
            1 => (1280, 720),
            _ => (720, 1280),
        })
    }
}

/// Whether a key opens the ACE Music API.
pub fn songs_ready() -> bool {
    provider("acemusic").is_some_and(|provider| key(provider).is_some())
}

/// The models of the ACE Music API, and where its prices are.
pub fn songs() -> Value {
    json!({
        "models": crate::addons::API_VERSIONS,
        "key": songs_ready(),
        "prices": provider("acemusic").map(|provider| &provider.prices),
    })
}

pub fn keys_path() -> PathBuf {
    config_dir().join("keys.json")
}

fn saved_keys() -> Value {
    fs::read(keys_path())
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}))
}

/// The key saved here, else the one in the environment.
fn key(provider: &Provider) -> Option<String> {
    let saved = saved_keys()[&provider.id].as_str().map(String::from);
    saved
        .or_else(|| env::var(&provider.env).ok())
        .map(|key| key.trim().to_owned())
        .filter(|key| !key.is_empty())
}

/// Keep a provider's key; an empty one removes it.
pub fn save_key(id: &str, key: &str) -> Result<()> {
    ensure!(provider(id).is_some(), "Unknown provider: {id}");
    keep_key(id, key)
}

/// The key saved under an id, for the providers of language models (`language_providers.rs`).
pub(crate) fn saved_key(id: &str) -> Option<String> {
    let key = saved_keys()[id].as_str()?.trim().to_owned();
    (!key.is_empty()).then_some(key)
}

/// Whether a provider of videos or songs has its key under this id.
pub(crate) fn uses_key(id: &str) -> bool {
    provider(id).is_some()
}

/// Refuse what cannot be a key. Some providers sign theirs, which makes them long.
pub(crate) fn check_form(key: &str) -> Result<()> {
    ensure!(
        key.len() <= 4096 && key.bytes().all(|b| b.is_ascii_graphic()),
        "This is not an API key"
    );
    Ok(())
}

/// Keep a key under an id; an empty one removes it.
pub(crate) fn keep_key(id: &str, key: &str) -> Result<()> {
    keep_key_in(&keys_path(), id, key)
}

fn keep_key_in(path: &Path, id: &str, key: &str) -> Result<()> {
    // Two pages may save at the same time, and the file holds the keys of all.
    static WRITE: Mutex<()> = Mutex::new(());
    let _write = WRITE.lock().unwrap();
    let key = key.trim();
    check_form(key)?;
    let mut keys = settings::to_change(path).context("The key could not be saved")?;
    let entries = keys.as_object_mut().expect("the keys are an object");
    if key.is_empty() {
        entries.remove(id);
    } else {
        entries.insert(id.into(), json!(key));
    }
    write_private(path, &serde_json::to_vec(&keys)?).context("The key could not be saved")
}

/// Ask the ACE Music API whether it knows a key, which costs nothing, so that a mistyped one is
/// found here and not with the first song. Without an answer the key is taken as it is.
pub fn check_key(id: &str, key: &str) -> Result<()> {
    let Some(provider) = provider(id).filter(|provider| provider.songs) else {
        return Ok(());
    };
    let key = key.trim();
    if key.is_empty() || !key.bytes().all(|b| b.is_ascii_graphic()) {
        return Ok(());
    }
    let base = env::var("ACE_API_BASE_URL").unwrap_or_default();
    let base = match base.trim().trim_end_matches('/') {
        "" => provider.url.trim_end_matches('/'),
        base => base,
    };
    let local = ["http://127.0.0.1:", "http://localhost:"];
    if !base.starts_with("https://") && !local.iter().any(|host| base.starts_with(host)) {
        return Ok(());
    }
    let answer = agent(10)
        .get(format!("{base}/v1/tasks?limit=1"))
        .header("Authorization", format!("Bearer {key}"))
        .call();
    ensure!(
        !answer.is_ok_and(|reply| matches!(reply.status().as_u16(), 401 | 403)),
        "The ACE Music API does not accept this key"
    );
    Ok(())
}

/// The setting that makes a provider the preferred one, where several have a key.
pub fn prefer(id: &str) -> Result<Value> {
    ensure!(
        provider(id).is_some_and(|provider| !provider.songs),
        "Unknown provider: {id}"
    );
    Ok(json!({PREFERRED: id}))
}

/// Replace a file that only this user can read, from its first byte on.
fn write_private(path: &Path, bytes: &[u8]) -> io::Result<()> {
    fs::create_dir_all(path.parent().expect("the file has a folder"))?;
    let part = path.with_extension("part");
    let _ = fs::remove_file(&part);
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(&part)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    drop(file);
    fs::rename(&part, path)
}

/// The providers as the page shows them. Of a key only its presence is told.
pub fn providers() -> Value {
    let saved = saved_keys();
    let keyed = keyed();
    CATALOG
        .providers
        .iter()
        .map(|provider| {
            let models: Vec<_> = CATALOG
                .models
                .iter()
                .filter(|model| model.at.contains_key(&provider.id))
                .map(|model| model.title.as_str())
                .chain(provider.songs.then_some(["V1", "V1.1 Preview"]).into_iter().flatten())
                .collect();
            json!({"id": provider.id, "name": provider.name, "keys": provider.keys, "prices": provider.prices,
                "env": provider.env, "recommended": provider.recommended, "models": models, "songs": provider.songs,
                "key": key(provider).is_some(), "saved": saved[&provider.id].is_string(),
                "preferred": keyed.first().is_some_and(|one| one.id == provider.id)})
        })
        .collect()
}

/// The models beside those of this computer; one that a key opens counts as installed.
pub fn cards() -> Vec<Value> {
    // The keys are read once for all of them.
    let keyed = keyed();
    CATALOG
        .models
        .iter()
        .map(|model| {
            let (width, height) = model.fit(1).expect("every model makes wide video");
            let provider = model.among(&keyed);
            json!({
                "id": model.id, "family": model.id, "title": model.title, "name": model.title,
                "license": "", "tags": [], "recommended": model.recommended,
                "download": 0, "installed": provider.is_some(), "online": true,
                "provider": provider.map(|provider| &provider.id),
                "square": model.square,
                "last": model.last_at(provider),
                "video": {"seconds": model.seconds, "lengths": model.lengths, "width": width, "height": height},
            })
        })
        .collect()
}

/// A provider's address. The tests set another.
fn address(provider: &Provider) -> String {
    env::var("ACEMUSIC_ONLINE_VIDEO").unwrap_or_else(|_| provider.url.clone())
}

fn agent(longest: u64) -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(longest)))
        .http_status_as_error(false)
        .proxy(fetch::proxy())
        .user_agent("acemusic")
        .build()
        .into()
}

/// A length written as the model's usual one is: a number, "5" or "6s".
fn duration(usual: &Value, seconds: u32) -> Value {
    match usual.as_str() {
        Some(text) if text.ends_with('s') => json!(format!("{seconds}s")),
        Some(_) => json!(seconds.to_string()),
        None => json!(seconds),
    }
}

/// Why there was no answer, without the words of programmers where it can be told.
pub(crate) fn no_answer(error: &ureq::Error) -> String {
    use io::ErrorKind;
    // What the layers below have to say is not in their types.
    let told = error.to_string();
    let known = match error {
        ureq::Error::Timeout(_) => "no answer in time",
        ureq::Error::HostNotFound => "the server was not found",
        ureq::Error::ConnectionFailed | ureq::Error::ConnectProxyFailed(_) => "no connection",
        _ if told.contains("invalid peer certificate") => "its certificate is not valid",
        _ if told.contains("corrupt message") => "it does not speak https",
        // Unix says it in words, Windows in numbers.
        _ if told.contains("failed to lookup address") => "the server was not found",
        ureq::Error::Io(error) => match (error.kind(), error.raw_os_error()) {
            (_, Some(11001..=11004)) if cfg!(windows) => "the server was not found",
            (ErrorKind::TimedOut | ErrorKind::WouldBlock, _) => "no answer in time",
            (
                ErrorKind::ConnectionRefused
                | ErrorKind::ConnectionReset
                | ErrorKind::ConnectionAborted
                | ErrorKind::NotConnected
                | ErrorKind::HostUnreachable
                | ErrorKind::NetworkUnreachable
                | ErrorKind::NetworkDown
                | ErrorKind::AddrNotAvailable
                | ErrorKind::BrokenPipe
                | ErrorKind::UnexpectedEof,
                _,
            ) => "no connection",
            _ => return told,
        },
        _ => return told,
    };
    known.into()
}

/// Why a service refused, in its own words where it gives any. Some repeat the key they refuse,
/// which is taken out before the text is cut: a part of it would not be found any more.
pub(crate) fn reason(reply: &Value, key: &str) -> Option<String> {
    let said = |value: &Value| value.as_str().map(String::from);
    said(&reply["error"]["message"])
        .or_else(|| said(&reply["error"]))
        .or_else(|| said(&reply["data"]["error"]))
        .or_else(|| said(&reply["detail"]))
        .or_else(|| said(&reply["detail"][0]["msg"]))
        .or_else(|| said(&reply["message"]))
        .filter(|text| !text.trim().is_empty())
        .map(|text| match key {
            "" => text,
            key => text.replace(key, "…"),
        })
        .map(|text| text.chars().take(300).collect())
}

/// A provider somebody has a key for.
struct Service {
    provider: &'static Provider,
    key: String,
    agent: ureq::Agent,
}

fn data_url(path: &Path) -> Result<String> {
    let bytes = fs::read(path).context("The picture could not be read")?;
    Ok(format!(
        "data:image/jpeg;base64,{}",
        BASE64_STANDARD.encode(bytes)
    ))
}

impl Service {
    /// Ask with the key. `Ok(Err(_))` is an answer that refuses; `Err` is no answer.
    fn call(&self, method: &str, url: &str, body: Option<&Value>) -> Result<Result<Value>> {
        let kind = match self.provider.id.as_str() {
            "fal" => "Key",
            _ => "Bearer",
        };
        let request = ureq::http::Request::builder()
            .method(method)
            .uri(url)
            .header("Authorization", format!("{kind} {}", self.key))
            .header("Content-Type", "application/json");
        let sent = match body {
            Some(body) => self.agent.run(request.body(serde_json::to_vec(body)?)?),
            None => self.agent.run(request.body(())?),
        };
        let mut reply = sent.map_err(|error| {
            let why = no_answer(&error);
            anyhow::anyhow!("{} could not be reached: {why}", self.provider.name)
        })?;
        let status = reply.status().as_u16();
        let value: Value = reply.body_mut().read_json().unwrap_or(Value::Null);
        // Too many questions, or a fault of theirs that passes: like no answer.
        if status == 429 || status >= 500 {
            bail!("{} answered with error {status}", self.provider.name);
        }
        Ok(if (200..300).contains(&status) {
            Ok(value)
        } else {
            let said = reason(&value, &self.key).unwrap_or_else(|| format!("error {status}"));
            Err(match status {
                401 => anyhow::anyhow!("{} did not accept the API key", self.provider.name),
                _ => self.fault(&said),
            })
        })
    }

    /// What a service said, as `reason` gives it.
    fn fault(&self, said: &str) -> anyhow::Error {
        anyhow::anyhow!("{}: {said}", self.provider.name)
    }

    /// WaveSpeedAI takes pictures by address: put one where it keeps files for its models. The
    /// key is not sent to the address it names for that.
    fn upload(&self, base: &str, path: &Path) -> Result<String> {
        let bytes = fs::read(path).context("The picture could not be read")?;
        let ticket = self.call(
            "POST",
            &format!("{base}/media/uploads"),
            Some(&json!({"filename": "picture.jpg", "size": bytes.len()})),
        )??;
        let ticket = &ticket["data"];
        let (Some(to), Some(from)) = (
            ticket["upload"]["url"].as_str(),
            ticket["download_url"].as_str(),
        ) else {
            bail!("{} took no picture", self.provider.name);
        };
        self.secure(to)?;
        let mut request = self.agent.put(to);
        for (name, value) in ticket["upload"]["headers"]
            .as_object()
            .into_iter()
            .flatten()
        {
            if let Some(value) = value.as_str() {
                request = request.header(name, value);
            }
        }
        let reply = request.send(&bytes[..])?;
        ensure!(
            reply.status().is_success(),
            "{} took no picture: error {}",
            self.provider.name,
            reply.status()
        );
        Ok(from.into())
    }

    fn secure(&self, url: &str) -> Result<()> {
        ensure!(
            url.starts_with("https://") || env::var_os("ACEMUSIC_ONLINE_VIDEO").is_some(),
            "{} gave an address that is not secure",
            self.provider.name
        );
        Ok(())
    }

    /// Send the request, and answer where to follow the clip: its state, its result and how to
    /// stop it.
    fn begin(&self, model: &Model, request: &Request) -> Result<Job> {
        let base = address(self.provider);
        let service = self.provider.id.as_str();
        let offer = &model.at[&self.provider.id];
        let read = |path: &Path| match service {
            "wavespeed" => self.upload(&base, path),
            _ => data_url(path),
        };
        let picture = request.image.map(read).transpose()?;
        let last = match (&picture, &offer.last_field, request.last) {
            (Some(_), Some(field), Some(path)) => Some((field, read(path)?)),
            _ => None,
        };
        let shape = match request.shape {
            0 if model.square => "1:1",
            -1 => "9:16",
            _ => "16:9",
        };
        let ratio = match (&picture, offer.image_ratio.as_deref()) {
            (None, _) | (_, Some("shape")) => Some(shape),
            (_, word) => word,
        };
        let mut body = offer.input.clone();
        body["duration"] = duration(&body["duration"], request.seconds);
        // ModelArk calls the shape by another name.
        let field = match (service, &offer.ratio_field) {
            (_, Some(name)) => name.as_str(),
            ("ark" | "byteplus", _) => "ratio",
            _ => "aspect_ratio",
        };
        if let Some(ratio) = ratio {
            body[field] = json!(ratio);
        }
        // Two of the services want pictures in a list, each with its role.
        let listed = |role: &str, url: &str, name: &str| json!({"type": "image_url", name: role, "image_url": {"url": url}});
        let pictures = |name: &str| -> Vec<Value> {
            let first = picture.iter().map(|url| listed("first_frame", url, name));
            let last = last.iter().map(|(role, url)| listed(role, url, name));
            first.chain(last).collect()
        };
        let post =
            |path: &str, body: &Value| self.call("POST", &format!("{base}/{path}"), Some(body))?;
        let id = |reply: &Value| {
            reply
                .as_str()
                .filter(|id| {
                    !id.is_empty()
                        && id
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
                })
                .map(String::from)
                .with_context(|| format!("{} gave no clip to follow", self.provider.name))
        };
        match service {
            "ark" | "byteplus" => {
                body["model"] = json!(offer.text);
                let mut content = vec![json!({"type": "text", "text": request.prompt})];
                content.extend(pictures("role"));
                body["content"] = json!(content);
                let reply = post("contents/generations/tasks", &body)?;
                let task = format!("{base}/contents/generations/tasks/{}", id(&reply["id"])?);
                return Ok(Job::at(&task, Some(("DELETE", task.clone()))));
            }
            "openrouter" => {
                body["model"] = json!(offer.text);
                body["prompt"] = json!(request.prompt);
                if picture.is_some() {
                    body["frame_images"] = json!(pictures("frame_type"));
                }
                let reply = post("videos", &body)?;
                return Ok(Job::at(
                    &format!("{base}/videos/{}", id(&reply["id"])?),
                    None,
                ));
            }
            _ => {}
        }
        body["prompt"] = json!(request.prompt);
        let mut name = &offer.text;
        if let (Some(picture), Some(field)) = (&picture, &offer.image_field) {
            body[field] = json!(picture);
            name = offer.image.as_ref().unwrap_or(name);
        }
        if let Some((field, last)) = &last {
            body[*field] = json!(last);
        }
        match service {
            "replicate" => {
                let path = format!("models/{name}/predictions");
                let reply = post(&path, &json!({"input": body}))?;
                let task = format!("{base}/predictions/{}", id(&reply["id"])?);
                let stop = format!("{task}/cancel");
                Ok(Job::at(&task, Some(("POST", stop))))
            }
            "wavespeed" => {
                let reply = post(name, &body)?;
                let task =
                    id(&reply["data"]["id"]).map_err(|error| match reason(&reply, &self.key) {
                        Some(said) if reply["code"] != 200 => self.fault(&said),
                        _ => error,
                    })?;
                Ok(Job::at(&format!("{base}/predictions/{task}/result"), None))
            }
            _ => {
                let reply = post(name, &body)?;
                let link = |field: &str| {
                    reply[field]
                        .as_str()
                        // The key goes to these addresses: only to the service's own.
                        .filter(|url| url.starts_with(&format!("{base}/")))
                        .map(String::from)
                        .with_context(|| format!("{} gave no clip to follow", self.provider.name))
                };
                Ok(Job {
                    state: link("status_url")?,
                    result: Some(link("response_url")?),
                    stop: Some(("PUT", link("cancel_url")?)),
                })
            }
        }
    }

    /// Where the finished clip is, once it is finished.
    fn finished(&self, job: &Job, state: &Value) -> Result<Option<String>> {
        // WaveSpeedAI wraps its answers.
        let inner = match state["data"].is_object() {
            true => &state["data"],
            false => state,
        };
        let status = inner["status"].as_str().unwrap_or_default();
        let video = match status.to_ascii_lowercase().as_str() {
            "completed" if job.result.is_some() && !state["error"].is_string() => {
                let result = job.result.as_ref().expect("it was just looked at");
                self.patient(result)?["video"]["url"].clone()
            }
            "completed" | "succeeded" if job.result.is_none() => [
                &inner["content"]["video_url"],
                &inner["unsigned_urls"][0],
                &inner["outputs"][0],
                &inner["output"][0],
                &inner["output"],
            ]
            .into_iter()
            .find(|url| url.is_string())
            .cloned()
            .unwrap_or_default(),
            "completed" | "failed" | "cancelled" | "canceled" | "aborted" | "expired"
            | "timeout" | "deleted" => {
                let said =
                    reason(inner, &self.key).unwrap_or_else(|| "the clip was not made".into());
                return Err(self.fault(&said));
            }
            _ => return Ok(None),
        };
        let url = video.as_str().map(String::from);
        Ok(Some(url.with_context(|| {
            format!("{} gave no video", self.provider.name)
        })?))
    }

    /// Ask until there is an answer, as long as a short loss of the network lasts.
    fn patient(&self, url: &str) -> Result<Value> {
        let mut missed = 0;
        loop {
            match self.call("GET", url, None) {
                Ok(answer) => return answer,
                Err(error) if missed >= MISSED => return Err(error),
                Err(_) => missed += 1,
            }
            std::thread::sleep(PAUSE);
        }
    }

    /// Fetch the clip. The key goes along only to the service itself: OpenRouter asks for it, and
    /// the others give an address that needs none.
    fn save(&self, url: &str, output: &Path) -> Result<()> {
        self.secure(url)?;
        let own = self.provider.id == "openrouter"
            && url.starts_with(&format!("{}/", address(self.provider)));
        let once = || -> Result<()> {
            let mut request = agent(600).get(url);
            if own {
                request = request.header("Authorization", format!("Bearer {}", self.key));
            }
            let mut reply = request.call()?;
            ensure!(reply.status().is_success(), "error {}", reply.status());
            let mut file = fs::File::create(output)?;
            let size = io::copy(
                &mut reply.body_mut().as_reader().take(LARGEST + 1),
                &mut file,
            )?;
            ensure!((1..=LARGEST).contains(&size), "it is empty or too large");
            Ok(())
        };
        once()
            .or_else(|_| {
                std::thread::sleep(PAUSE);
                once()
            })
            .with_context(|| {
                format!(
                    "The clip from {} could not be downloaded",
                    self.provider.name
                )
            })
    }
}

struct Job {
    state: String,
    result: Option<String>,
    /// How to stop it; not every service can.
    stop: Option<(&'static str, String)>,
}

impl Job {
    /// One whose state tells the result too.
    fn at(state: &str, stop: Option<(&'static str, String)>) -> Self {
        Self {
            state: state.into(),
            result: None,
            stop,
        }
    }
}

/// Make one clip and save it as an MP4. `going` is told a share of the usual time and answers
/// whether to go on; false when it ended the work.
pub fn make(model: &Model, request: &Request, mut going: impl FnMut(f64) -> bool) -> Result<bool> {
    model.check()?;
    let provider = model.provider().context("Enter an API key first")?;
    let service = Service {
        provider,
        key: key(provider).context("Enter an API key first")?,
        agent: agent(120),
    };
    if !going(0.0) {
        return Ok(false);
    }
    let job = service.begin(model, request)?;
    let begun = Instant::now();
    let stop = || {
        // It may be too late to stop it there; nothing here waits for it any more.
        if let Some((method, url)) = &job.stop {
            let _ = service.call(method, url, None);
        }
    };
    let (mut missed, mut asked) = (0, Instant::now());
    loop {
        // No service tells how far a clip is: the bar nears its end and never reaches it.
        let time = begun.elapsed().as_secs_f64();
        if !going(0.95 * time / (time + 60.0)) {
            stop();
            return Ok(false);
        }
        if begun.elapsed() > LONGEST {
            stop();
            bail!("{} took more than 30 minutes", provider.name);
        }
        if asked.elapsed() < PAUSE {
            std::thread::sleep(Duration::from_millis(200));
            continue;
        }
        match service.call("GET", &job.state, None) {
            Ok(state) => {
                missed = 0;
                if let Some(url) = service.finished(&job, &state?)? {
                    service.save(&url, request.output)?;
                    return Ok(true);
                }
            }
            Err(error) if missed >= MISSED => return Err(error),
            Err(_) => missed += 1,
        }
        asked = Instant::now();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_model_names_providers_and_every_id_can_be_chosen() {
        for model in &CATALOG.models {
            let id = &model.id;
            assert!(crate::settings::valid_audiocpp_id(id), "{id}");
            assert!(model.lengths.contains(&model.seconds), "{id}");
            assert!(
                crate::pictures::model(id).is_err(),
                "{id} is also a local model"
            );
            // The recommended provider has every model.
            assert!(model.at.contains_key("fal"), "{id}");
            for (name, offer) in &model.at {
                assert!(provider(name).is_some(), "{id} at {name}");
                let usual = &offer.input["duration"];
                assert_eq!(&duration(usual, model.seconds), usual, "{id} at {name}");
                // The two that want a list have roles; the others name their fields.
                let list = ["ark", "byteplus", "openrouter"].contains(&name.as_str());
                assert_eq!(list, offer.image_field.is_none(), "{id} at {name}");
            }
        }
        let recommended: Vec<_> = CATALOG.models.iter().filter(|m| m.recommended).collect();
        assert_eq!(recommended.len(), 1);
        assert_eq!(recommended[0].id, cards()[0]["id"]);
        assert_eq!(CATALOG.providers[0].id, "fal");
        for provider in &CATALOG.providers {
            assert_eq!(provider.recommended, provider.id == "fal");
            assert_eq!(provider.songs, provider.id == "acemusic");
            // A key for songs never opens a video model.
            assert!(
                !provider.songs
                    || CATALOG
                        .models
                        .iter()
                        .all(|model| !model.at.contains_key(&provider.id))
            );
            for url in [&provider.url, &provider.keys, &provider.prices] {
                assert!(url.starts_with("https://"), "{url}");
            }
        }
    }

    #[test]
    fn a_clip_is_found_in_the_answer_of_every_provider() {
        let service = |id| Service {
            provider: provider(id).unwrap(),
            key: "secret".into(),
            agent: agent(1),
        };
        let job = Job::at("https://example.com", None);
        for (id, state) in [
            (
                "openrouter",
                json!({"status": "completed", "unsigned_urls": ["https://v"]}),
            ),
            (
                "replicate",
                json!({"status": "succeeded", "output": "https://v"}),
            ),
            (
                "replicate",
                json!({"status": "succeeded", "output": ["https://v"]}),
            ),
            (
                "wavespeed",
                json!({"code": 200, "data": {"status": "completed", "outputs": ["https://v"], "error": ""}}),
            ),
            (
                "ark",
                json!({"status": "succeeded", "content": {"video_url": "https://v"}}),
            ),
        ] {
            let found = service(id).finished(&job, &state).unwrap();
            assert_eq!(found.as_deref(), Some("https://v"), "{id}");
        }
        for (id, state) in [
            ("openrouter", json!({"status": "in_progress"})),
            ("replicate", json!({"status": "starting", "output": null})),
            (
                "wavespeed",
                json!({"data": {"status": "processing", "outputs": []}}),
            ),
        ] {
            assert_eq!(service(id).finished(&job, &state).unwrap(), None, "{id}");
        }
        for (id, state) in [
            (
                "openrouter",
                json!({"status": "failed", "error": "No secret"}),
            ),
            (
                "replicate",
                json!({"status": "canceled", "error": "No secret"}),
            ),
            (
                "wavespeed",
                json!({"data": {"status": "timeout", "error": "No secret"}}),
            ),
        ] {
            let said = service(id).finished(&job, &state).unwrap_err().to_string();
            assert!(said.ends_with(": No …"), "{said}");
        }
    }

    #[test]
    fn a_refusal_is_told_in_the_words_of_the_service() {
        for (reply, said) in [
            (
                json!({"error": {"code": "x", "message": "No balance"}}),
                "No balance",
            ),
            (json!({"detail": "User is locked"}), "User is locked"),
            (
                json!({"detail": [{"loc": ["body"], "msg": "field required"}]}),
                "field required",
            ),
            (
                json!({"status": "COMPLETED", "error": "Timed out"}),
                "Timed out",
            ),
        ] {
            assert_eq!(reason(&reply, "").as_deref(), Some(said));
        }
        assert_eq!(reason(&Value::Null, ""), None);
        // The end of the text would cut the key in two.
        let long = json!({"error": format!("{} secret-key", "x".repeat(295))});
        let said = reason(&long, "secret-key").unwrap();
        assert!(said.ends_with(" …") && !said.contains("sec"), "{said}");
    }

    #[test]
    fn a_damaged_file_of_keys_is_not_written_over() {
        let folder = env::temp_dir().join(format!("acemusic-keys-{}", uuid::Uuid::new_v4()));
        let path = folder.join("keys.json");
        keep_key_in(&path, "one", "first").unwrap();
        keep_key_in(&path, "two", "second").unwrap();
        let whole = fs::read_to_string(&path).unwrap();
        let damaged = &whole[..whole.len() - 1];
        fs::write(&path, damaged).unwrap();
        keep_key_in(&path, "three", "third").unwrap();
        let aside = folder.join("keys-damaged-1.json");
        assert_eq!(fs::read_to_string(aside).unwrap(), damaged);
        assert_eq!(fs::read_to_string(&path).unwrap(), r#"{"three":"third"}"#);
        // One that cannot be read at all is left as it is.
        fs::remove_file(&path).unwrap();
        fs::create_dir(&path).unwrap();
        assert!(keep_key_in(&path, "four", "fourth").is_err());
        assert!(path.is_dir());
        fs::remove_dir_all(folder).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn keys_can_be_read_by_this_user_alone() {
        use std::os::unix::fs::PermissionsExt;
        let folder = env::temp_dir().join(format!("acemusic-keys-{}", std::process::id()));
        let path = folder.join("keys.json");
        for text in ["one", "two"] {
            write_private(&path, text.as_bytes()).unwrap();
            assert_eq!(fs::read_to_string(&path).unwrap(), text);
            assert_eq!(
                fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        fs::remove_dir_all(folder).unwrap();
    }
}
