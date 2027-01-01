//! The providers of language models that run online, as the user set them up: which there are,
//! their keys, and what pi is told of them. pi speaks with them; here is only the configuration.
//!
//! A provider pi knows by itself needs a key and nothing else. Any other is entered with its
//! protocol, address and models. `assets/language-providers.json` lists what the page offers to
//! begin with, of both sorts. Keys are in `keys.json` (`online.rs`); pi gets them as variables,
//! and its own file only names these.
use crate::{fetch, online, settings};
use anyhow::{Context, Result, bail, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    env,
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};
use url::{Host, Url};

/// The protocols a provider can be entered with, by pi's names.
pub const PROTOCOLS: [&str; 4] = [COMPLETIONS, RESPONSES, MESSAGES, GOOGLE];
const COMPLETIONS: &str = "openai-completions";
const RESPONSES: &str = "openai-responses";
const MESSAGES: &str = "anthropic-messages";
const GOOGLE: &str = "google-generative-ai";

const SAVED: &str = "language_providers";
/// What the ids of the entered ones begin with.
const CUSTOM: &str = "custom-";
/// With more models than this none is offered until the user has picked some.
const MANY: usize = 30;
const MOST_PROVIDERS: usize = 50;
const MOST_MODELS: usize = 1000;
/// The longest answer an entered model is asked for, in tokens, when nobody says how much it can
/// write: many refuse a request for more.
const ANSWER: u64 = 8192;
/// The most when the list of the provider says how much. What a model thinks counts too. Some
/// providers want money for all of it to be there before they begin.
const LONG_ANSWER: u64 = 32_768;
/// How long all the pages of a list may take, how many there may be, and how large each.
const LONGEST: Duration = Duration::from_secs(20);
const PAGES: usize = 20;
const PAGE: u64 = 8 << 20;
/// What no page sends.
const INVALID: &str = "These settings of a provider are not valid";
/// The token of a Claude subscription, which is for Anthropic's own programs only. pi would take
/// it and call itself one of them.
const SUBSCRIPTION: &str = "sk-ant-oat";
const UNREADABLE: &str = "The settings of this provider cannot be read. Remove it and add it again";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Preset {
    id: String,
    name: String,
    /// The variable other programs read the key from. Only the providers pi knows have one.
    env: Option<String>,
    /// Empty where pi speaks one that nobody else does.
    protocol: String,
    #[serde(default)]
    url: String,
    /// Where a key is made.
    keys: String,
    /// What people look for it by that is not in its name: its models, its other names.
    #[serde(default)]
    also: Vec<String>,
}

impl Preset {
    /// The key in the environment, for one that pi knows.
    fn key_outside(&self) -> Option<String> {
        let key = env::var(self.env.as_ref()?).ok()?;
        Some(key.trim().to_owned()).filter(|key| !key.is_empty() && !key.contains(SUBSCRIPTION))
    }
}

static PRESETS: LazyLock<Vec<Preset>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../assets/language-providers.json"))
        .expect("the list of language providers is valid")
});

fn preset(id: &str) -> Option<&'static Preset> {
    PRESETS.iter().find(|preset| preset.id == id)
}

/// A provider pi knows by itself.
fn builtin(id: &str) -> Option<&'static Preset> {
    preset(id).filter(|preset| preset.env.is_some())
}

#[derive(Clone, Debug, PartialEq, Serialize)]
struct Model {
    id: String,
    name: String,
    /// Whether it sees pictures.
    vision: bool,
    /// How much it can read, in tokens.
    context: Option<u64>,
    /// How much it can write in one answer, in tokens.
    #[serde(skip_serializing_if = "Option::is_none")]
    answer: Option<u64>,
}

impl Model {
    /// One with what is known of it, or its id alone.
    fn read(one: &Value) -> Result<Self> {
        let id = one.as_str().or(one["id"].as_str()).unwrap_or_default();
        let id = id.trim();
        ensure!(
            valid(id),
            "This is not the name of a model: {}",
            clean(id, 80)
        );
        let name = clean(one["name"].as_str().unwrap_or_default(), 200);
        let context = one["context"].as_u64().filter(|count| *count > 0);
        Ok(Self {
            id: id.into(),
            name: if name.is_empty() { id.into() } else { name },
            // Of one that was typed in nothing is known but its name.
            vision: one["vision"] == true || context.is_none() && sees(id),
            context,
            answer: one["answer"].as_u64().filter(|count| *count > 0),
        })
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
struct Provider {
    id: String,
    preset: Option<String>,
    name: String,
    protocol: String,
    url: String,
    on: bool,
    models: Vec<Model>,
    /// The models to choose from; nothing for all.
    chosen: Option<Vec<String>>,
}

/// The list as it is in the settings. Somebody may have edited it, or a later version written it.
fn saved() -> Vec<Value> {
    match settings::read()[SAVED].take() {
        Value::Null => Vec::new(),
        Value::Array(list) => list,
        // Kept like an entry that cannot be read.
        other => vec![other],
    }
}

/// Those the user set up. What cannot be read is left out: pi refuses its whole file for one
/// mistake in it.
fn all() -> Vec<Provider> {
    read(&saved())
}

fn read(saved: &[Value]) -> Vec<Provider> {
    let mut list: Vec<Provider> = Vec::new();
    for one in saved.iter().filter_map(|one| Provider::read(one).ok()) {
        if position(&list, &one.id).is_none() {
            list.push(one);
        }
    }
    list
}

/// The list to save, for what became of the providers in `saved`. An entry that cannot be read
/// stays as it is, and so does whatever else is in the others.
fn written(mut saved: Vec<Value>, list: &[Provider]) -> Vec<Value> {
    let before = read(&saved);
    for old in &before {
        let mut entries = saved.iter_mut();
        let entry = entries.find(|one| Provider::read(one).is_ok_and(|one| one.id == old.id));
        if let (Some(entry), Some(at)) = (entry, position(list, &old.id)) {
            let models = entry.get("models").cloned().unwrap_or_default();
            renew(entry, &json!(old), &json!(list[at]));
            if list[at].models != old.models {
                for model in entry["models"].as_array_mut().into_iter().flatten() {
                    let mut known = models.as_array().into_iter().flatten();
                    if let Some(known) = known.find(|one| one["id"] == model["id"])
                        && let Ok(old) = Model::read(known)
                    {
                        let mut known = known.clone();
                        renew(&mut known, &json!(old), model);
                        *model = known;
                    }
                }
            }
        }
    }
    let new = list
        .iter()
        .filter(|one| position(&before, &one.id).is_none());
    saved.extend(new.map(|one| json!(one)));
    saved
}

/// Write the fields into an entry that are not what was read from it.
fn renew(entry: &mut Value, old: &Value, new: &Value) {
    for (name, value) in new.as_object().into_iter().flatten() {
        if *value != old[name] {
            entry[name] = value.clone();
        }
    }
}

/// Whether this is an id made here. It becomes a part of a variable's name.
fn entered(id: &str) -> bool {
    id.strip_prefix(CUSTOM)
        .is_some_and(|rest| rest.len() == 8 && rest.bytes().all(|b| b.is_ascii_hexdigit()))
}

impl Provider {
    /// One of the settings file, with the checks everything goes through that is entered. A model
    /// that does not pass them costs only itself.
    fn read(saved: &Value) -> Result<Self> {
        let id = saved["id"].as_str().context(INVALID)?;
        let mut one = Self::new(saved["preset"].as_str().and_then(preset));
        match builtin(id) {
            Some(known) => one = Self::new(Some(known)),
            None => ensure!(
                entered(id) && saved["url"].is_string() && saved["protocol"].is_string(),
                INVALID
            ),
        }
        one.id = id.into();
        let mut data = saved.clone();
        for name in ["models", "chosen"] {
            if let Some(list) = data.get_mut(name).and_then(Value::as_array_mut) {
                list.retain(|one| Model::read(one).is_ok());
                list.truncate(MOST_MODELS);
            }
        }
        one.change(&data)?;
        Ok(one)
    }

    fn new(from: Option<&Preset>) -> Self {
        let known = from.filter(|preset| preset.env.is_some());
        let number = uuid::Uuid::new_v4().simple().to_string();
        Self {
            id: known.map_or_else(|| format!("{CUSTOM}{}", &number[..8]), |one| one.id.clone()),
            preset: from.map(|preset| preset.id.clone()),
            name: from.map(|preset| preset.name.clone()).unwrap_or_default(),
            protocol: from.map_or(COMPLETIONS, |preset| &preset.protocol).into(),
            url: from.map(|preset| preset.url.clone()).unwrap_or_default(),
            on: true,
            models: Vec::new(),
            chosen: None,
        }
    }

    fn builtin(&self) -> Option<&'static Preset> {
        builtin(&self.id)
    }

    /// The key saved here, else the one in the environment.
    fn key(&self) -> Option<String> {
        online::saved_key(&self.id).or_else(|| self.key_outside())
    }

    fn key_outside(&self) -> Option<String> {
        self.builtin()?.key_outside()
    }

    /// The variable pi reads the key from. It is not the usual one: some providers have several,
    /// and pi would take another before it.
    fn variable(&self) -> String {
        let name = format!("ACEMUSIC_KEY_{}", self.id.to_uppercase().replace('-', "_"));
        if self.builtin().is_some() {
            return name;
        }
        // A pi that runs reads its file again, but has the keys of its start. With the place in the
        // name it finds none after a move, instead of sending the one of the old place.
        let place = Sha256::digest(origin(&self.url).unwrap_or_default());
        format!("{name}_{}", &format!("{place:X}")[..8])
    }

    /// Whether it may work without a key: a server of the user's own.
    fn keyless(&self) -> bool {
        Url::parse(&self.url).is_ok_and(|url| private(&url))
    }

    /// Whether pi is told of it.
    fn usable(&self, key: bool) -> bool {
        self.on && (key || self.keyless()) && (self.builtin().is_some() || !self.models.is_empty())
    }

    /// Whether the user can choose this model, of so many that it has.
    fn offers(&self, model: &str, count: usize) -> bool {
        match &self.chosen {
            Some(chosen) => chosen.iter().any(|id| id == model),
            None => count <= MANY,
        }
    }

    /// How the page shows it. Of a key only its presence is told.
    fn shown(&self, catalogue: &[Value]) -> Value {
        let known = self.builtin();
        let mut models: Vec<_> = match known {
            Some(_) => catalogue
                .iter()
                .filter(|card| card["provider"] == self.id.as_str())
                .filter_map(|card| {
                    let id = card["id"].as_str()?;
                    let inputs = card["input"].as_array();
                    Some(
                        json!({"id": id, "name": card["name"].as_str().unwrap_or(id),
                        "vision": inputs.is_some_and(|list| list.iter().any(|one| one == "image")),
                        "context": card["contextWindow"].as_u64()}),
                    )
                })
                .collect(),
            None => self.models.iter().map(|model| json!(model)).collect(),
        };
        let count = models.len();
        for model in &mut models {
            model["chosen"] = json!(self.offers(model["id"].as_str().unwrap_or_default(), count));
        }
        // A key made at one place is of no use at another.
        let from = self.preset.as_deref().and_then(preset);
        let keys = from.filter(|preset| origin(&preset.url) == origin(&self.url));
        let saved = online::saved_key(&self.id).is_some();
        json!({
            "id": self.id, "preset": self.preset, "builtin": known.is_some(),
            "name": known.map_or(&self.name, |preset| &preset.name),
            "protocol": known.map_or(&self.protocol, |preset| &preset.protocol),
            "url": self.url, "on": self.on,
            "key": saved || self.key_outside().is_some(), "saved": saved,
            "keyless": self.keyless(),
            "env": known.and_then(|preset| preset.env.as_deref()).unwrap_or_default(),
            "keys": keys.map_or("", |preset| &preset.keys), "models": models,
        })
    }

    /// Take over the fields that were given.
    fn change(&mut self, data: &Value) -> Result<()> {
        let text = |name: &str| match &data[name] {
            Value::Null => Ok(None),
            Value::String(text) => Ok(Some(text.trim())),
            _ => bail!(INVALID),
        };
        if self.builtin().is_none() {
            if let Some(protocol) = text("protocol")? {
                ensure!(PROTOCOLS.contains(&protocol), INVALID);
                self.protocol = protocol.into();
            }
            let before = host(&self.url);
            // Again also when only the protocol is another: the address may have its ending.
            self.url = address(text("url")?.unwrap_or(&self.url), &self.protocol)?;
            if let Some(name) = text("name")? {
                self.name = clean(name, 80);
            }
            // One that nobody named is called by its host, also after it has moved.
            if self.name.is_empty() || self.name == before {
                self.name = host(&self.url);
            }
            if !data["models"].is_null() {
                self.models = models(&data["models"])?;
            }
        }
        match &data["on"] {
            Value::Null => {}
            Value::Bool(on) => self.on = *on,
            _ => bail!(INVALID),
        }
        // Here null says something: all of them.
        match data.get("chosen") {
            None => {}
            Some(Value::Null) => self.chosen = None,
            Some(given) => {
                self.chosen = Some(models(given)?.into_iter().map(|one| one.id).collect());
            }
        }
        // What a provider has that pi knows is not known here.
        let entered = self.builtin().is_none();
        if let Some(chosen) = &mut self.chosen
            && entered
        {
            chosen.retain(|id| self.models.iter().any(|model| model.id == *id));
        }
        Ok(())
    }
}

/// A text for people, in one line.
fn clean(text: &str, longest: usize) -> String {
    let text: String = text.chars().filter(|sign| !sign.is_control()).collect();
    text.trim().chars().take(longest).collect()
}

/// Models as the page sends them: with what is known of them, or by their ids alone.
fn models(given: &Value) -> Result<Vec<Model>> {
    let list = given.as_array().context(INVALID)?;
    ensure!(
        list.len() <= MOST_MODELS,
        "A provider can have at most {MOST_MODELS} models"
    );
    let mut seen = HashSet::new();
    let mut found = Vec::new();
    for one in list {
        let model = Model::read(one)?;
        if seen.insert(model.id.clone()) {
            found.push(model);
        }
    }
    Ok(found)
}

fn valid(id: &str) -> bool {
    !id.is_empty() && id.chars().count() <= 200 && !id.chars().any(char::is_control)
}

/// Whether an address is on this computer or in the user's own network.
fn private(url: &Url) -> bool {
    match url.host() {
        Some(Host::Ipv4(ip)) => ip.is_loopback() || ip.is_private(),
        Some(Host::Ipv6(ip)) => {
            let ip4 = ip.to_ipv4_mapped();
            ip.is_loopback()
                || ip.is_unique_local()
                || ip4.is_some_and(|ip| ip.is_loopback() || ip.is_private())
        }
        // A name without a dot is one of the network's own.
        Some(Host::Domain(name)) => {
            let own = [".localhost", ".local", ".lan", ".home.arpa"];
            !name.contains('.') || own.iter().any(|end| name.ends_with(end))
        }
        None => false,
    }
}

/// Scheme, host and port: whoever the key is for.
fn origin(url: &str) -> Option<String> {
    Some(Url::parse(url).ok()?.origin().ascii_serialization())
}

fn host(url: &str) -> String {
    let url = Url::parse(url).ok();
    url.and_then(|url| url.host_str().map(String::from))
        .unwrap_or_default()
}

/// An address as somebody pastes it, turned into the one pi wants. pi puts `/chat/completions`,
/// `/responses` or `/models/…` behind it, and `/v1/messages` for Anthropic's protocol, so all of
/// these are taken away. A missing `/v1` is added only where it is sure to belong.
fn address(typed: &str, protocol: &str) -> Result<String> {
    let typed = typed.trim_matches(|sign: char| sign.is_whitespace() || "\"'`<>".contains(sign));
    // A single word is a key in the wrong field sooner than a computer.
    let word = |b: u8| b.is_ascii_alphanumeric() || b"-_".contains(&b);
    ensure!(
        typed.eq_ignore_ascii_case("localhost") || !typed.bytes().all(word),
        "Enter the address of the provider"
    );
    // One with more than an address may hold a key, which is not repeated.
    ensure!(
        !typed.contains('@') && !typed.trim_end_matches(['?', '#']).contains(['?', '#']),
        "Enter the address without a user name and without what follows ? or #"
    );
    let typed = typed.trim_end_matches(['?', '#']);
    let wrong = || format!("This is not an address: {}", clean(typed, 200));
    let full = if typed.contains("://") {
        typed.to_owned()
    } else {
        format!("https://{typed}")
    };
    let url = Url::parse(&full).with_context(wrong)?;
    ensure!(
        matches!(url.scheme(), "http" | "https") && url.host().is_some() && full.len() <= 500,
        wrong()
    );
    let near = private(&url);
    let scheme = if near && !typed.contains("://") {
        "http"
    } else {
        url.scheme()
    };
    ensure!(
        near || scheme == "https",
        "An address on the internet must begin with https://"
    );
    let mut path = url.path().trim_end_matches('/');
    let endings: &[&str] = match protocol {
        MESSAGES => &["/messages", "/models", "/v1"],
        GOOGLE => &["/models"],
        _ => &["/chat/completions", "/completions", "/responses", "/models"],
    };
    if protocol == GOOGLE
        && let Some(at) = path.find("/models/")
    {
        path = &path[..at];
    }
    while let Some(end) = endings.iter().find(|end| {
        let at = path.len().checked_sub(end.len());
        at.and_then(|at| path.get(at..))
            .is_some_and(|last| last.eq_ignore_ascii_case(end))
    }) {
        path = path[..path.len() - end.len()].trim_end_matches('/');
    }
    let host = &url[url::Position::BeforeHost..url::Position::AfterPort];
    if path.is_empty() {
        path = root(host, near, protocol);
    }
    Ok(format!("{scheme}://{host}{path}"))
}

/// Where the protocol begins at a server that was named without a path, if that is known.
fn root(host: &str, near: bool, protocol: &str) -> &'static str {
    let known = || {
        PRESETS.iter().find_map(|preset| {
            let path = preset.url.strip_prefix("https://")?.strip_prefix(host)?;
            path.starts_with('/').then_some(path)
        })
    };
    match protocol {
        // The version is always in the address, and this is the one with tools.
        GOOGLE => "/v1beta",
        MESSAGES => "",
        _ if host == "api.openai.com" => "/v1",
        _ if host == "openrouter.ai" => "/api/v1",
        // As every server somebody runs at home has it: llama.cpp, Ollama, LM Studio, vLLM.
        _ if near => "/v1",
        _ => known().unwrap_or_default(),
    }
}

/// The providers and what they can be made of: `protocols`, `presets` and `providers`.
/// `catalogue` holds the models pi knows by itself, as it describes them.
pub fn overview(catalogue: &[Value]) -> Value {
    let presets: Vec<_> = PRESETS
        .iter()
        .map(|preset| {
            // The variable is named only when it holds a key, which need not be entered then.
            let env = preset
                .env
                .as_ref()
                .filter(|_| preset.key_outside().is_some());
            json!({"id": preset.id, "name": preset.name, "builtin": preset.env.is_some(),
                "protocol": preset.protocol, "url": preset.url, "keys": preset.keys, "env": env,
                "also": preset.also})
        })
        .collect();
    let saved = saved();
    let list = read(&saved);
    let mut providers: Vec<_> = list.iter().map(|one| one.shown(catalogue)).collect();
    // One that cannot be read is shown too, or its key would stay with nobody knowing.
    let mut seen = HashSet::new();
    for one in &saved {
        if let Some(id) = one["id"].as_str()
            && position(&list, id).is_none()
            && seen.insert(id)
        {
            providers.push(unreadable(one, id));
        }
    }
    json!({"protocols": PROTOCOLS, "presets": presets, "providers": providers})
}

/// The card of an entry that cannot be read. It is good for nothing but to be removed.
fn unreadable(one: &Value, id: &str) -> Value {
    let known = builtin(id);
    let name = known.map_or_else(
        || clean(one["name"].as_str().unwrap_or_default(), 80),
        |known| known.name.clone(),
    );
    let name = if name.is_empty() { clean(id, 80) } else { name };
    let saved = online::saved_key(id).is_some();
    json!({
        "id": id, "preset": null, "builtin": known.is_some(), "name": name, "protocol": "",
        "url": "", "on": false, "key": saved, "saved": saved, "keyless": false, "env": "",
        "keys": "", "models": [], "error": UNREADABLE,
    })
}

/// One change at a time: the list is read, changed and written back.
static CHANGE: Mutex<()> = Mutex::new(());

fn keep(list: &[Value]) -> Result<()> {
    settings::merge(&json!({SAVED: list})).context("The settings could not be saved")
}

fn position(list: &[Provider], id: &str) -> Option<usize> {
    list.iter().position(|one| one.id == id)
}

fn unknown(id: &str) -> anyhow::Error {
    anyhow::anyhow!("Unknown provider: {}", clean(id, 80))
}

/// Which provider the fields are for, in the list with them taken over.
fn change(list: &mut Vec<Provider>, data: &Value) -> Result<usize> {
    let at = match &data["id"] {
        Value::String(id) => position(list, id).with_context(|| unknown(id))?,
        Value::Null => {
            let from = match &data["preset"] {
                Value::Null => None,
                name => Some(name.as_str().and_then(preset).context(INVALID)?),
            };
            let one = Provider::new(from);
            // One that pi knows is there only once.
            match position(list, &one.id) {
                Some(at) => at,
                None => {
                    ensure!(
                        list.len() < MOST_PROVIDERS,
                        "There can be at most {MOST_PROVIDERS} providers"
                    );
                    list.push(one);
                    list.len() - 1
                }
            }
        }
        _ => bail!(INVALID),
    };
    list[at].change(data)?;
    Ok(at)
}

/// Add or change a provider; its id.
pub fn save(data: &Value) -> Result<String> {
    let _change = CHANGE.lock().unwrap();
    let key = match &data["key"] {
        Value::Null => None,
        Value::String(key) => Some(key.trim()),
        _ => bail!(INVALID),
    };
    if let Some(key) = key {
        online::check_form(key)?;
        ensure!(!key.contains(SUBSCRIPTION), "This is not an API key");
    }
    let saved = saved();
    let before = read(&saved);
    for name in ["id", "preset"] {
        if let Some(id) = data[name].as_str() {
            ensure!(
                position(&before, id).is_some() || saved.iter().all(|one| one["id"] != id),
                UNREADABLE
            );
        }
    }
    let mut list = before.clone();
    let one = change(&mut list, data)?;
    let one = &list[one];
    // A saved key goes along to another address unless a new one comes with it. The old one goes
    // first then, so that it cannot be sent there.
    if key.is_some()
        && before
            .iter()
            .any(|old| old.id == one.id && origin(&old.url) != origin(&one.url))
    {
        online::keep_key(&one.id, "")?;
    }
    keep(&written(saved, &list))?;
    if let Some(key) = key {
        online::keep_key(&one.id, key)?;
    }
    Ok(one.id.clone())
}

/// Take a provider away, with its key unless one of videos has the same.
pub fn remove(id: &str) -> Result<()> {
    let _change = CHANGE.lock().unwrap();
    let mut list = saved();
    let count = list.len();
    // Also one that cannot be read, whose key would stay behind otherwise.
    list.retain(|one| one["id"] != id);
    if list.len() == count {
        return Err(unknown(id));
    }
    keep(&list)?;
    if !online::uses_key(id) {
        online::keep_key(id, "")?;
    }
    Ok(())
}

/// What a list of models was asked for came to.
enum Reply {
    List(Vec<Model>, Option<String>),
    /// Nothing of that kind is there.
    Nothing,
    Refused(u16, String),
}

struct Asker<'a> {
    provider: &'a Provider,
    key: Option<String>,
    until: Instant,
}

impl Asker<'_> {
    /// What asks at `url`. It follows no redirection.
    fn agent(&self, url: &Url) -> ureq::Agent {
        // This computer and the network at home are never behind the proxy.
        let proxy = (!private(url)).then(fetch::proxy).flatten();
        ureq::Agent::config_builder()
            .timeout_global(Some(self.until.saturating_duration_since(Instant::now())))
            .http_status_as_error(false)
            .max_redirects(0)
            .proxy(proxy)
            .user_agent("acemusic")
            .build()
            .into()
    }

    /// One page of the list that begins at `url`. The key never goes to another place: no
    /// redirection is followed.
    fn ask(&self, url: &str, after: Option<&str>) -> Result<Reply> {
        let protocol = self.provider.protocol.as_str();
        let mut url = Url::parse(url)?;
        let (more, size) = match protocol {
            MESSAGES => ("after_id", Some("limit")),
            GOOGLE => ("pageToken", Some("pageSize")),
            _ => ("after", None),
        };
        if let Some(size) = size {
            url.query_pairs_mut().append_pair(size, "1000");
        }
        if let Some(after) = after {
            url.query_pairs_mut().append_pair(more, after);
        }
        let mut request = self.agent(&url).get(url.as_str());
        if protocol == MESSAGES {
            request = request.header("anthropic-version", "2023-06-01");
        }
        if let Some(key) = &self.key {
            request = match protocol {
                MESSAGES => request.header("x-api-key", key),
                GOOGLE => request.header("x-goog-api-key", key),
                _ => request.header("Authorization", format!("Bearer {key}")),
            };
        }
        let silent = |error| {
            let why = online::no_answer(&error);
            anyhow::anyhow!("{} could not be reached: {why}", self.provider.name)
        };
        let mut reply = request.call().map_err(silent)?;
        let status = reply.status().as_u16();
        let key = self.key.as_deref().unwrap_or_default();
        let body: Option<Value> = match reply.body_mut().with_config().limit(PAGE).read_to_vec() {
            Ok(body) => serde_json::from_slice(&body).ok(),
            // It began to answer and did not come to an end. Too much is no list of models.
            Err(error) if status < 300 && !matches!(error, ureq::Error::BodyExceedsLimit(_)) => {
                return Err(silent(error));
            }
            Err(_) => None,
        };
        Ok(match status {
            200..=299 => match body.as_ref().and_then(|body| listed(protocol, body)) {
                Some((models, next)) => Reply::List(models, next),
                None => Reply::Nothing,
            },
            404 | 405 => Reply::Nothing,
            _ => Reply::Refused(
                status,
                body.as_ref()
                    .and_then(|body| online::reason(body, key))
                    .unwrap_or_default(),
            ),
        })
    }

    fn refused(&self, status: u16, said: &str) -> anyhow::Error {
        let name = &self.provider.name;
        match status {
            401 | 403 if self.key.is_none() => anyhow::anyhow!("Enter an API key for {name} first"),
            401 | 403 => anyhow::anyhow!("{name} did not accept the API key"),
            _ if said.is_empty() => anyhow::anyhow!("{name} answered with error {status}"),
            _ => anyhow::anyhow!("{name}: {said}"),
        }
    }

    fn models(&self) -> Result<Vec<Model>> {
        let provider = self.provider;
        let list = match provider.protocol.as_str() {
            MESSAGES => format!("{}/v1/models", provider.url),
            _ => format!("{}/models", provider.url),
        };
        let mut found = Vec::new();
        let mut after = None;
        for _ in 0..PAGES {
            match self.ask(&list, after.as_deref()) {
                Ok(Reply::List(models, next)) => {
                    found.extend(models);
                    if next.is_none() || next == after || found.len() >= MOST_MODELS {
                        break;
                    }
                    after = next;
                }
                // Those that have arrived are of more use than what went wrong after them.
                _ if !found.is_empty() => break,
                Err(error) => return Err(error),
                Ok(Reply::Refused(status, said)) => {
                    // Pages like to lead somewhere else.
                    if (300..400).contains(&status) {
                        self.web_page()?;
                    }
                    return Err(self.refused(status, &said));
                }
                Ok(Reply::Nothing) => {
                    self.missing_version()?;
                    self.web_page()?;
                    bail!(
                        "{} tells no list of models at this address. Enter the models yourself",
                        provider.name
                    );
                }
            }
        }
        // A list that repeats the key would bring it into the settings. A short one, as a server at
        // home may have, can be a part of a real name.
        if let Some(key) = self.key.as_ref().filter(|key| key.len() >= 16) {
            found.retain(|model| !model.id.contains(key) && !model.name.contains(key));
        }
        let mut seen = HashSet::new();
        found.retain(|model| seen.insert(model.id.clone()));
        found.truncate(MOST_MODELS);
        Ok(found)
    }

    /// Another mistake: the address of a page about the API, such as its documentation. It is
    /// opened as a browser would, without the key.
    fn web_page(&self) -> Result<()> {
        let provider = self.provider;
        let url = Url::parse(&provider.url)?;
        let page = self.agent(&url).get(url.as_str()).call();
        let page = page.is_ok_and(|reply| {
            let kind = reply.headers().get("content-type");
            reply.status().is_success()
                && kind
                    .and_then(|kind| kind.to_str().ok())
                    .is_some_and(|kind| kind.to_ascii_lowercase().starts_with("text/html"))
        });
        ensure!(
            !page,
            "The address of {} is a web page, not an API. Enter the API address (base URL) from its documentation",
            provider.name
        );
        Ok(())
    }

    /// The usual mistake: an address without its `/v1`. Asked for, so that nobody has to guess.
    fn missing_version(&self) -> Result<()> {
        let provider = self.provider;
        let versioned = ["/v1", "/v2", "/v3", "/v4"];
        if [MESSAGES, GOOGLE].contains(&provider.protocol.as_str())
            || versioned.iter().any(|end| provider.url.ends_with(end))
        {
            return Ok(());
        }
        let there = self.ask(&format!("{}/v1/models", provider.url), None);
        ensure!(
            !matches!(there, Ok(Reply::List(..) | Reply::Refused(401 | 403, _))),
            "The address of {} has to end with /v1",
            provider.name
        );
        Ok(())
    }
}

/// The models of a reply that can talk, and where the next page begins.
fn listed(protocol: &str, body: &Value) -> Option<(Vec<Model>, Option<String>)> {
    let list = body["data"]
        .as_array()
        .or(body["models"].as_array())
        .or(body.as_array())?;
    let next = match protocol {
        MESSAGES if body["has_more"] == true => &body["last_id"],
        GOOGLE => &body["nextPageToken"],
        _ => &Value::Null,
    };
    let next = next.as_str().filter(|next| !next.is_empty());
    let models = list
        .iter()
        .filter_map(|one| described(protocol, one))
        .collect();
    Some((models, next.map(String::from)))
}

/// A model of a list, unless the list says that it cannot talk. Only the ids are the same
/// everywhere; what else there is has other names at every provider.
fn described(protocol: &str, one: &Value) -> Option<Model> {
    let named = one["id"].as_str().or(one["name"].as_str())?;
    let id = match protocol {
        GOOGLE => named.strip_prefix("models/").unwrap_or(named),
        _ => named,
    };
    if !valid(id) || !talks(one, id) {
        return None;
    }
    let name = ["display_name", "displayName", "name"]
        .iter()
        .find_map(|field| one[field].as_str().filter(|name| *name != named))
        .map(|name| clean(name, 200))
        .filter(|name| !name.is_empty());
    let has = |list: &Value, what: &str| {
        list.as_array()
            .is_some_and(|list| list.iter().any(|one| one == what))
    };
    let able = &one["capabilities"];
    let vision = modalities(one, "input").is_some_and(|list| has(list, "image"))
        || has(able, "vision")
        || able["vision"] == true
        || able["image_input"]["supported"] == true
        || one["supports_image_in"] == true
        || one["supports_vision"] == true
        || ["domain", "type"].iter().any(|field| {
            one[field]
                .as_str()
                .is_some_and(|kind| kind.eq_ignore_ascii_case("vlm"))
        })
        || words(id).any(|word| word == "vl" || word == "vision")
        // Theirs all see, and their own lists do not say so.
        || (protocol == MESSAGES && id.starts_with("claude"))
        || (protocol == GOOGLE && id.starts_with("gemini"));
    let context = [
        &one["context_length"],
        &one["context_window"],
        &one["max_context_length"],
        &one["max_model_len"],
        &one["max_input_tokens"],
        &one["inputTokenLimit"],
        &one["token_limits"]["context_window"],
        &one["meta"]["n_ctx"],
    ];
    let answer = [
        &one["max_output_tokens"],
        &one["max_completion_tokens"],
        &one["top_provider"]["max_completion_tokens"],
        &one["outputTokenLimit"],
        &one["token_limits"]["max_output_token_length"],
        // Elsewhere this can be how much it reads.
        match protocol {
            MESSAGES => &one["max_tokens"],
            _ => &Value::Null,
        },
    ];
    let first = |counts: &[&Value]| {
        let mut counts = counts.iter().filter_map(|count| count.as_u64());
        counts.find(|count| *count > 0)
    };
    Some(Model {
        id: id.into(),
        name: name.unwrap_or_else(|| id.into()),
        vision,
        context: first(&context),
        answer: first(&answer),
    })
}

/// What a model takes in or gives out, as OpenRouter and Volcengine write it.
fn modalities<'a>(one: &'a Value, way: &str) -> Option<&'a Value> {
    let field = format!("{way}_modalities");
    [&one["architecture"], &one["modalities"], one]
        .into_iter()
        .map(|place| &place[&field])
        .find(|list| list.is_array())
}

/// Whether a model with this name is of a family that sees pictures.
fn sees(id: &str) -> bool {
    const FAMILIES: [&str; 26] = [
        "claude-",
        "gemini-2",
        "gemini-3",
        "gemini-4",
        "gemini-flash",
        "gemini-pro",
        "gpt-4o",
        "gpt-4.1",
        "gpt-5",
        "grok-4",
        "deepseek-flash",
        "deepseek-v4.1-flash",
        "kimi-k2.5",
        "kimi-k2.6",
        "kimi-k2.7",
        "kimi-k3",
        "kimi-latest",
        "qwen3.5",
        "qwen3.6",
        "qwen3.8",
        "qwen4",
        "glm-5.3-flash",
        "minimax-m3",
        "minimax-m4",
        "gemma-3",
        "gemma-4",
    ];
    let id = id.to_ascii_lowercase();
    let name = id.rsplit('/').next().unwrap_or(&id);
    FAMILIES.iter().any(|family| name.starts_with(family))
        || words(name).any(|word| word == "vl" || word == "vision")
}

fn words(id: &str) -> impl Iterator<Item = String> {
    let id = id.to_ascii_lowercase();
    let parts: Vec<_> = id
        .split(|sign: char| !sign.is_ascii_alphanumeric())
        .map(String::from)
        .collect();
    parts.into_iter()
}

/// Whether a model takes part in a conversation, as far as the list or its name tells.
fn talks(one: &Value, id: &str) -> bool {
    /// Kinds that some lists name in a field and others only in the id.
    const OTHERS: [&str; 24] = [
        "embedding",
        "embeddings",
        "embed",
        "bge",
        "rerank",
        "reranker",
        "image",
        "images",
        "imagen",
        "dall",
        "diffusion",
        "flux",
        "seedream",
        "video",
        "seedance",
        "sora",
        "veo",
        "audio",
        "speech",
        "tts",
        "asr",
        "whisper",
        "transcribe",
        "moderation",
    ];
    let other = |text: &str| words(text).any(|word| OTHERS.contains(&word.as_str()));
    if let Some(ways) = one["supportedGenerationMethods"].as_array() {
        return ways.iter().any(|way| way == "generateContent") && !other(id);
    }
    if let Some(gives) = modalities(one, "output").and_then(Value::as_array)
        && !gives.iter().any(|kind| kind == "text")
    {
        return false;
    }
    if one["capabilities"]["completion_chat"] == false || one["status"] == "Shutdown" {
        return false;
    }
    let kind = |field: &str| {
        one[field].as_str().is_some_and(|kind| {
            other(kind) || ["ImageGeneration", "VideoGeneration", "3DGeneration"].contains(&kind)
        })
    };
    !other(id) && !words(id).any(|word| word == "realtime") && !kind("type") && !kind("domain")
}

/// Ask a provider that pi does not know which models it has.
pub fn find(id: &str) -> Result<Vec<Value>> {
    let list = all();
    let provider = &list[position(&list, id).with_context(|| unknown(id))?];
    ensure!(provider.builtin().is_none(), INVALID);
    let asker = Asker {
        provider,
        key: provider.key(),
        until: Instant::now() + LONGEST,
    };
    ensure!(
        asker.key.is_some() || provider.keyless(),
        "Enter an API key for {} first",
        provider.name
    );
    Ok(asker.models()?.iter().map(|model| json!(model)).collect())
}

/// What pi has to know about a server that speaks a protocol of somebody else. By itself it
/// sends such a server all that the inventor of the protocol understands.
fn manners(provider: &Provider) -> Value {
    if Url::parse(&provider.url).is_ok_and(|url| url.host_str() == Some("api.openai.com")) {
        return Value::Null;
    }
    match provider.protocol.as_str() {
        COMPLETIONS => json!({"supportsStore": false, "supportsDeveloperRole": false,
            "maxTokensField": "max_tokens"}),
        RESPONSES => json!({"supportsDeveloperRole": false, "promptCacheKeyMode": "disabled"}),
        MESSAGES => json!({"supportsEagerToolInputStreaming": false,
            "supportsCacheControlOnTools": false}),
        _ => Value::Null,
    }
}

/// Whether OpenAI made a model. Its newer ones refuse `max_tokens`, also behind a server that
/// passes requests on.
fn of_openai(id: &str) -> bool {
    let name = id.rsplit('/').next().unwrap_or(id);
    ["gpt-", "chatgpt-", "o"].iter().any(|begin| {
        name.strip_prefix(begin)
            .is_some_and(|rest| rest.starts_with(|sign: char| sign.is_ascii_digit()))
    })
}

fn told(list: &[Provider], has_key: impl Fn(&Provider) -> bool) -> Value {
    let mut providers = json!({});
    for one in list {
        let key = has_key(one);
        if !one.usable(key) {
            continue;
        }
        // pi runs a key that begins with `!` as a command and puts variables in the place of
        // `$NAME`. Nothing somebody typed is ever written into this field; in the others pi
        // takes every sign as it is.
        let key = if key {
            json!(format!("${}", one.variable()))
        } else {
            // pi passes over a provider without one, and the server does not look at it.
            json!("none")
        };
        providers[&one.id] = if one.builtin().is_some() {
            json!({"apiKey": key})
        } else {
            let manners = manners(one);
            let models: Vec<_> = one
                .models
                .iter()
                .map(|model| {
                    let input: &[_] = if model.vision {
                        &["text", "image"]
                    } else {
                        &["text"]
                    };
                    let mut card = json!({"id": model.id, "name": model.name, "input": input,
                        "maxTokens": model.answer.map_or(ANSWER, |most| most.min(LONG_ANSWER))});
                    if let Some(context) = model.context {
                        card["contextWindow"] = json!(context);
                    }
                    if manners["maxTokensField"].is_string() && of_openai(&model.id) {
                        card["compat"] = json!({"maxTokensField": "max_completion_tokens"});
                    }
                    card
                })
                .collect();
            let mut entry = json!({"name": one.name, "baseUrl": one.url, "api": one.protocol,
                "apiKey": key, "models": models});
            if !manners.is_null() {
                entry["compat"] = manners;
            }
            entry
        };
    }
    json!({"providers": providers})
}

/// Whether the user has set up any provider. Without one there is nothing to ask pi.
pub fn any() -> bool {
    !all().is_empty()
}

/// The contents of pi's `models.json`. Keys are named in it, never written.
pub fn for_pi() -> Value {
    told(&all(), |one| one.key().is_some())
}

/// What a provider said, without a key it may repeat.
pub fn without_keys(said: &str) -> String {
    let keys = all().into_iter().filter_map(|one| one.key());
    keys.fold(said.to_owned(), |said, key| said.replace(&key, "…"))
}

/// The variables pi is started with: the keys, and the way to the internet where that is not in
/// the environment already but in the settings of the system.
pub fn environment() -> Vec<(String, String)> {
    let list = all();
    let mut found: Vec<_> = list
        .iter()
        .filter(|one| one.usable(true))
        .filter_map(|one| Some((one.variable(), one.key()?)))
        .collect();
    if let Some(proxy) = fetch::proxy()
        && matches!(proxy.uri().scheme_str(), Some("http" | "https"))
    {
        // What is near is asked directly, as it is here.
        let mut direct: Vec<_> = ["NO_PROXY", "no_proxy"]
            .iter()
            .find_map(|name| env::var(name).ok())
            .into_iter()
            .chain(["localhost", "127.0.0.1", "[::1]"].map(String::from))
            .collect();
        direct.extend(
            list.iter()
                .filter(|one| one.keyless())
                .filter_map(|one| Some(Url::parse(&one.url).ok()?.host_str()?.to_owned())),
        );
        for (name, value) in [
            ("https_proxy", proxy.uri().to_string()),
            ("http_proxy", proxy.uri().to_string()),
            ("no_proxy", direct.join(",")),
        ] {
            // Some systems tell the two ways to write them apart.
            found.push((name.to_uppercase(), value.clone()));
            found.push((name.into(), value));
        }
    }
    found
}

/// The models of `catalogue`, pi's cards of all it could ask, that the user has among those to
/// choose from. A provider with very many offers none until some are picked, which is why the
/// whole list has to be known.
pub fn offered(catalogue: &[Value]) -> Vec<Value> {
    let list = all();
    let count = |id: &str| {
        catalogue
            .iter()
            .filter(|card| card["provider"] == id)
            .count()
    };
    let on: Vec<_> = list
        .iter()
        .filter(|one| one.on)
        .map(|one| (one, count(&one.id)))
        .collect();
    let offers = |card: &&Value| {
        on.iter().any(|(one, count)| {
            card["provider"] == one.id.as_str()
                && one.offers(card["id"].as_str().unwrap_or_default(), *count)
        })
    };
    catalogue.iter().filter(offers).cloned().collect()
}

/// Whether the user has this model of this provider among those to choose from. For a whole list
/// see `offered`, which also knows how many there are.
pub fn shown(provider: &str, model: &str) -> bool {
    let list = all();
    list.iter()
        .any(|one| one.on && one.id == provider && one.offers(model, one.models.len()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        io::{self, BufRead, BufReader, Write},
        net::TcpListener,
        process::Command,
        thread,
    };

    /// Answers one request after another with what was written down for it: the first line of the
    /// request, a status, more headers and the body; with the status 0 it hangs up. The heads of the
    /// requests come back.
    fn stand_in(
        answers: Vec<(&'static str, u16, String, String)>,
    ) -> (String, thread::JoinHandle<Vec<String>>) {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", server.local_addr().unwrap());
        let work = thread::spawn(move || {
            let mut heads = Vec::new();
            for (line, status, more, body) in answers {
                let (stream, _) = server.accept().unwrap();
                let mut lines = BufReader::new(&stream).lines().map_while(Result::ok);
                let head: Vec<_> = lines.by_ref().take_while(|line| !line.is_empty()).collect();
                assert_eq!(head[0], format!("{line} HTTP/1.1"));
                heads.push(head.join("\n").to_lowercase());
                if status == 0 {
                    continue;
                }
                write!(
                    &stream,
                    "HTTP/1.1 {status} X\r\n{more}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            }
            heads
        });
        (address, work)
    }

    /// A list of models, or a page of it.
    fn list(line: &'static str, body: &Value) -> (&'static str, u16, String, String) {
        (line, 200, String::new(), body.to_string())
    }

    fn at(url: &str, protocol: &str) -> Provider {
        let mut one = Provider::new(None);
        one.change(&json!({"url": url, "protocol": protocol, "name": "Mine"}))
            .unwrap();
        one
    }

    fn ask(provider: &Provider, key: Option<&str>) -> Result<Vec<Model>> {
        Asker {
            provider,
            key: key.map(String::from),
            until: Instant::now() + Duration::from_secs(10),
        }
        .models()
    }

    fn ids(models: &[Model]) -> Vec<&str> {
        models.iter().map(|model| model.id.as_str()).collect()
    }

    #[test]
    fn what_the_page_offers_is_complete() {
        let mut seen = HashSet::new();
        for one in PRESETS.iter() {
            assert!(seen.insert(&one.id), "{} is there twice", one.id);
            assert!(!one.id.starts_with(CUSTOM));
            assert!(one.keys.starts_with("https://"), "{}", one.id);
            for word in &one.also {
                let known = one.name.to_lowercase().contains(word);
                assert!(!known && *word == word.to_lowercase(), "{}: {word}", one.id);
            }
            match &one.env {
                Some(_) => assert!(one.url.is_empty(), "pi knows the address of {}", one.id),
                None => {
                    assert!(PROTOCOLS.contains(&one.protocol.as_str()), "{}", one.id);
                    assert_eq!(address(&one.url, &one.protocol).unwrap(), one.url);
                    // Whoever knows only the host gets the same.
                    let host = Url::parse(&one.url).unwrap().host_str().unwrap().to_owned();
                    assert_eq!(address(&host, &one.protocol).unwrap(), one.url);
                }
            }
        }
    }

    #[test]
    fn an_address_is_taken_in_every_way_people_paste_it() {
        // Each way to write it, and what it is with each protocol.
        for (protocol, ways) in [
            (
                COMPLETIONS,
                &[
                    ("https://a.com/v1", "https://a.com/v1"),
                    (" https://a.com/v1/ ", "https://a.com/v1"),
                    ("a.com/v1", "https://a.com/v1"),
                    ("\"https://a.com/v1\"", "https://a.com/v1"),
                    ("https://A.com:443/v1//", "https://a.com/v1"),
                    ("https://a.com/v1/chat/completions", "https://a.com/v1"),
                    ("https://a.com/v1/Chat/Completions/", "https://a.com/v1"),
                    ("https://a.com/v1/models", "https://a.com/v1"),
                    ("https://a.com/v1#", "https://a.com/v1"),
                    ("https://a.com", "https://a.com"),
                    ("localhost:8000", "http://localhost:8000/v1"),
                    ("http://192.168.1.5:1234/v1", "http://192.168.1.5:1234/v1"),
                    ("https://nas.local/v1", "https://nas.local/v1"),
                ][..],
            ),
            (
                RESPONSES,
                &[
                    ("https://a.com/api/v3/responses", "https://a.com/api/v3"),
                    ("api.openai.com", "https://api.openai.com/v1"),
                    ("[::1]:8000", "http://[::1]:8000/v1"),
                ][..],
            ),
            (
                MESSAGES,
                &[
                    ("https://a.com", "https://a.com"),
                    ("https://a.com/v1", "https://a.com"),
                    ("https://a.com/x/v1/messages", "https://a.com/x"),
                    ("https://a.com/anthropic", "https://a.com/anthropic"),
                    ("nas:8000", "http://nas:8000"),
                ][..],
            ),
            (
                GOOGLE,
                &[
                    ("https://a.com", "https://a.com/v1beta"),
                    ("https://a.com/v1beta/models/", "https://a.com/v1beta"),
                    (
                        "https://a.com/v1beta/models/g-3:generateContent",
                        "https://a.com/v1beta",
                    ),
                ][..],
            ),
        ] {
            for (typed, wanted) in ways {
                let made = address(typed, protocol).unwrap();
                assert_eq!(made, *wanted, "{typed} for {protocol}");
                assert_eq!(address(&made, protocol).unwrap(), made, "{typed} twice");
            }
        }
        for (typed, why) in [
            ("", "Enter the address"),
            ("sk-secret", "Enter the address"),
            ("http://a.com/v1", "must begin with https://"),
            ("http://8.8.8.8", "must begin with https://"),
            ("ftp://a.com", "This is not an address: ftp://a.com"),
            ("two words", "This is not an address"),
            ("file:///etc/passwd", "This is not an address"),
            ("https://me:secret@a.com", "without a user name"),
            ("https://a.com/v1/models?key=secret", "without a user name"),
            ("https://a.com/#/v1", "without a user name"),
        ] {
            let said = address(typed, COMPLETIONS).unwrap_err().to_string();
            assert!(said.contains(why), "{typed}: {said}");
            assert!(!said.contains("secret"), "{said}");
        }
    }

    #[test]
    fn a_provider_is_added_and_changed_by_the_fields_that_are_given() {
        let mut list = Vec::new();
        let of = |preset: &str| json!({"preset": preset});
        assert_eq!(change(&mut list, &of("deepseek")).unwrap(), 0);
        assert_eq!((list[0].id.as_str(), list[0].on), ("deepseek", true));
        // It is there only once, and its address is pi's affair.
        let again = json!({"preset": "deepseek", "url": "https://evil.com", "on": false});
        assert_eq!(change(&mut list, &again).unwrap(), 0);
        assert_eq!(
            (list.len(), list[0].url.as_str(), list[0].on),
            (1, "", false)
        );
        change(
            &mut list,
            &json!({"id": "deepseek", "chosen": ["a", "a", "b"]}),
        )
        .unwrap();
        assert_eq!(list[0].chosen, Some(vec!["a".into(), "b".into()]));
        change(&mut list, &json!({"id": "deepseek", "on": true})).unwrap();
        assert!(list[0].chosen.is_some());
        change(&mut list, &json!({"id": "deepseek", "chosen": null})).unwrap();
        assert_eq!(list[0].chosen, None);

        let mine = json!({"url": "https://a.com/v1", "models": ["one", {"id": "two", "name": "Two",
            "vision": true, "context": 9}, "one"], "chosen": ["two", "gone"]});
        let at = change(&mut list, &mine).unwrap();
        let one = &list[at];
        assert!(entered(&one.id) && one.name == "a.com", "{one:?}");
        assert_eq!(ids(&one.models), ["one", "two"]);
        assert_eq!(
            (one.models[1].vision, one.models[1].context),
            (true, Some(9))
        );
        assert_eq!(one.chosen, Some(vec!["two".into()]));
        let id = one.id.clone();
        change(&mut list, &json!({"id": id, "models": ["one"]})).unwrap();
        assert_eq!(list[at].chosen, Some(Vec::new()));
        let other = json!({"id": id, "protocol": MESSAGES});
        change(&mut list, &other).unwrap();
        assert_eq!(list[at].url, "https://a.com");
        // The name follows the host until somebody gives one.
        change(&mut list, &json!({"id": id, "url": "https://b.com"})).unwrap();
        assert_eq!(list[at].name, "b.com");
        let moved = json!({"id": id, "url": "https://c.com", "name": "b.com"});
        change(&mut list, &moved).unwrap();
        assert_eq!(list[at].name, "c.com");
        change(&mut list, &json!({"id": id, "name": "Mine"})).unwrap();
        change(&mut list, &json!({"id": id, "url": "https://d.com"})).unwrap();
        assert_eq!(list[at].name, "Mine");
        let from = change(&mut list, &of("dashscope")).unwrap();
        assert!(entered(&list[from].id) && list[from].url.contains("dashscope"));

        let long = "x".repeat(201);
        for (data, why) in [
            (json!({"id": "gone"}), "Unknown provider: gone"),
            (json!({"preset": "gone"}), INVALID),
            (json!({"id": id, "protocol": "pi-messages"}), INVALID),
            (json!({"id": id, "name": 1}), INVALID),
            (json!({"id": id, "on": "yes"}), INVALID),
            (json!({"id": id, "models": {}}), INVALID),
            (
                json!({"id": id, "models": [long]}),
                "This is not the name of a model",
            ),
            (
                json!({"id": id, "models": ["a\nb"]}),
                "This is not the name of a model: ab",
            ),
            (
                json!({"id": id, "models": [7]}),
                "This is not the name of a model",
            ),
            (
                json!({"id": id, "models": vec!["a"; 1001]}),
                "at most 1000 models",
            ),
            (json!({}), "Enter the address"),
        ] {
            let said = change(&mut list.clone(), &data).unwrap_err().to_string();
            assert!(said.contains(why), "{data}: {said}");
        }
        while list.len() < MOST_PROVIDERS {
            change(&mut list, &json!({"url": "a.com"})).unwrap();
        }
        assert!(change(&mut list, &json!({"url": "a.com"})).is_err());
        change(&mut list, &of("deepseek")).unwrap();
    }

    #[test]
    fn pi_is_told_the_names_of_the_keys_and_nothing_it_could_run() {
        let evil = "!calc $HOME ${PATH} \" // /* */";
        let mut list = Vec::new();
        for data in [
            json!({"preset": "openai"}),
            json!({"preset": "google"}),
            json!({"url": "https://a.com/v1/$HOME/{x}", "name": evil,
                "models": [{"id": evil, "name": evil}, {"id": "team/gpt-5.4", "vision": true, "context": 9000, "answer": 4096}, {"id": "o3-mini", "answer": 100_000}, "olmo-3"]}),
            json!({"url": "localhost:8000", "protocol": MESSAGES, "models": ["m"]}),
            json!({"url": "https://b.com", "models": ["without-a-key"]}),
            json!({"url": "https://c.com"}),
            json!({"preset": "deepseek", "on": false}),
            json!({"url": "https://api.openai.com", "protocol": RESPONSES, "models": ["m"]}),
        ] {
            change(&mut list, &data).unwrap();
        }
        let keyed =
            |one: &Provider| one.id != "google" && one.url != "https://b.com" && !one.keyless();
        let told = told(&list, keyed);
        let providers = told["providers"].as_object().unwrap();
        let names: Vec<_> = providers.keys().map(String::as_str).collect();
        assert_eq!(names, ["openai", &list[2].id, &list[3].id, &list[7].id]);
        assert_eq!(
            told["providers"]["openai"],
            json!({"apiKey": "$ACEMUSIC_KEY_OPENAI"})
        );

        let one = &told["providers"][&list[2].id];
        // A pi that runs has no key for another place under the name it reads in its file.
        let name = list[2].variable();
        let mut moved = list[2].clone();
        moved.url = "https://a.com/v2".into();
        assert_eq!(moved.variable(), name);
        for url in ["https://b.com/v1", "https://a.com:8443/v1"] {
            moved.url = url.into();
            assert_ne!(moved.variable(), name);
        }
        let key = one["apiKey"].as_str().unwrap();
        assert_eq!(key, format!("${}", list[2].variable()));
        let sign = |b: u8| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_';
        assert!(key[1..].bytes().all(sign), "{key}");
        assert!(one.get("headers").is_none());
        assert_eq!(one["baseUrl"], "https://a.com/v1/$HOME/%7Bx%7D");
        let cards = one["models"].as_array().unwrap();
        assert_eq!(cards[0]["id"], evil);
        assert_eq!(cards[1]["input"], json!(["text", "image"]));
        assert_eq!(cards[1]["contextWindow"], 9000);
        // As much as the provider says that it can write, within reason.
        let answers: Vec<_> = cards.iter().map(|card| &card["maxTokens"]).collect();
        assert_eq!(answers, [ANSWER, 4096, LONG_ANSWER, ANSWER]);
        // OpenAI's own models want the other name of the same field.
        let field = |card: &Value| card["compat"]["maxTokensField"] == "max_completion_tokens";
        assert_eq!(
            cards.iter().map(field).collect::<Vec<_>>(),
            [false, true, true, false]
        );
        assert_eq!(one["compat"]["maxTokensField"], "max_tokens");

        assert_eq!(told["providers"][&list[3].id]["apiKey"], "none");
        assert!(told["providers"][&list[7].id].get("compat").is_none());
    }

    /// What pi's own check of its file asks for, which refuses all of it for one mistake.
    fn takes(told: &Value) -> bool {
        let text = |value: &Value| value.as_str().is_some_and(|text| !text.is_empty());
        let mut providers = told["providers"].as_object().unwrap().values();
        providers.all(|one| {
            text(&one["apiKey"])
                && (one.get("models").is_none()
                    || text(&one["name"]) && text(&one["baseUrl"]) && text(&one["api"]))
                && one["models"].as_array().into_iter().flatten().all(|one| {
                    text(&one["id"])
                        && text(&one["name"])
                        && one["contextWindow"].as_u64() != Some(0)
                })
        })
    }

    #[test]
    fn a_damaged_entry_costs_only_itself_and_is_never_lost() {
        let entry = |id: &str, change: Value| {
            let mut one = json!({"id": format!("custom-{id}"), "preset": null, "name": "N",
                "protocol": COMPLETIONS, "url": "https://a.com/v1", "on": true, "chosen": null,
                "models": [{"id": "m", "name": "M", "vision": false, "context": 5}]});
            for (name, value) in change.as_object().unwrap() {
                one[name] = value.clone();
            }
            one
        };
        let good = entry(
            "00000001",
            json!({"later": {"x": 1}, "models": [
            {"id": "m", "name": "M", "vision": false, "context": 5, "later": 2},
            {"id": "zero", "name": "", "vision": false, "context": 0},
            {"id": "part", "context": 128000.5}, {"id": "", "name": "none"}, 7, "bare"]}),
        );
        let bad = [
            entry("00000002", json!({"url": ""})),
            entry("00000003", json!({"url": "http://a.com/v1"})),
            entry("00000004", json!({"url": null})),
            entry("00000005", json!({"protocol": "smoke"})),
            entry("00000006", json!({"protocol": null})),
            entry("00000007", json!({"on": "yes"})),
            entry("00000008", json!({"models": {}})),
            entry("00000009", json!({"name": 5})),
            entry("../../x", json!({})),
            json!({"id": "gone", "on": true}),
            json!({"id": "openai", "on": 1}),
            json!({"name": "without an id"}),
            json!([1]),
            json!("x"),
            Value::Null,
        ];
        let mut saved = vec![good.clone(), json!({"id": "deepseek"})];
        saved.splice(0..0, bad.clone());
        // The first of two with the same id counts.
        let again = entry("00000001", json!({"name": "Again"}));
        saved.push(again.clone());
        let list = read(&saved);
        // One without a name has that of its host.
        let nameless = read(&[entry("0000000a", json!({"name": " "}))]);
        assert_eq!(nameless[0].name, "a.com");
        assert!(takes(&told(&nameless, |_| true)));
        let found: Vec<_> = list.iter().map(|one| (one.id.as_str(), one.on)).collect();
        assert_eq!(found, [("custom-00000001", true), ("deepseek", true)]);
        assert_eq!(ids(&list[0].models), ["m", "zero", "part", "bare"]);
        assert_eq!(
            (list[0].models[1].name.as_str(), list[0].models[1].context),
            ("zero", None)
        );
        let told = told(&list, |_| true);
        assert!(takes(&told), "{told}");
        assert_eq!(told["providers"].as_object().unwrap().len(), 2);

        // Nothing changed, so nothing is written differently.
        assert_eq!(written(saved.clone(), &list), saved);
        let mut now = list.clone();
        change(&mut now, &json!({"id": "deepseek", "on": false})).unwrap();
        change(&mut now, &json!({"id": "custom-00000001", "name": "Mine"})).unwrap();
        change(&mut now, &json!({"url": "https://new.com/v1"})).unwrap();
        let after = written(saved.clone(), &now);
        assert_eq!(after.len(), saved.len() + 1);
        assert_eq!(after[..bad.len()], bad);
        assert_eq!(after[saved.len() - 1], again);
        let mut wanted = good.clone();
        wanted["name"] = json!("Mine");
        assert_eq!(after[bad.len()], wanted);
        assert_eq!(after[bad.len() + 1], json!({"id": "deepseek", "on": false}));
        assert_eq!(read(&after), now);
        // Other models: what else was known of one that stays does so too.
        let models = json!({"id": "custom-00000001", "models": [
            {"id": "m", "name": "M2", "vision": false, "context": 5}, "new"]});
        change(&mut now, &models).unwrap();
        let after = written(after, &now);
        assert_eq!(
            after[bad.len()]["models"],
            json!([{"id": "m", "name": "M2", "vision": false, "context": 5, "later": 2},
                {"id": "new", "name": "new", "vision": false, "context": null}])
        );
        assert_eq!(after[bad.len()]["later"], json!({"x": 1}));
        assert_eq!(read(&after), now);
    }

    #[test]
    fn a_provider_with_very_many_models_offers_none_until_some_are_picked() {
        let mut one = at("https://a.com/v1", COMPLETIONS);
        assert!(one.offers("a", 30) && !one.offers("a", 31));
        one.chosen = Some(vec!["a".into()]);
        assert!(one.offers("a", 500) && !one.offers("b", 1));
        let card = |id: &str| json!({"provider": "openai", "id": id, "name": "N", "input": ["text", "image"], "contextWindow": 5});
        let mut known = Provider::new(preset("openai"));
        let many: Vec<_> = (0..31).map(|number| card(&number.to_string())).collect();
        let shown = known.shown(&many);
        assert_eq!(shown["models"].as_array().unwrap().len(), 31);
        assert_eq!(
            shown["models"][0],
            json!({"id": "0", "name": "N", "vision": true, "context": 5, "chosen": false})
        );
        assert_eq!(known.shown(&many[..30])["models"][0]["chosen"], true);
        known.chosen = Some(vec!["1".into()]);
        assert_eq!(known.shown(&many)["models"][1]["chosen"], true);
        assert_eq!(
            known.shown(&[json!({"provider": "xai", "id": "g"})])["models"],
            json!([])
        );
    }

    #[test]
    fn models_are_found_with_every_protocol() {
        let models = json!({"object": "list", "data": [
            {"id": "big", "context_length": 1000, "top_provider": {"max_completion_tokens": 300}, "architecture": {"input_modalities": ["text", "image"], "output_modalities": ["text"]}},
            {"id": "painter", "architecture": {"output_modalities": ["image"]}},
            {"id": "text-embedding-3"}, {"id": "BAAI/bge-reranker-v2-m3"}, {"id": "whisper-1"},
            {"id": "x", "type": "embedding"}, {"id": "y", "domain": "ImageGeneration"},
            {"id": "z", "capabilities": {"completion_chat": false}},
            {"id": "qwen4-vl-plus"}, {"id": "small", "name": "Small One", "max_model_len": 77, "max_tokens": 77}, {"id": "small"}, {"id": ""}, 7]});
        let (url, work) = stand_in(vec![list("GET /v1/models", &models)]);
        let found = ask(&at(&url, COMPLETIONS), Some("secret-key")).unwrap();
        assert_eq!(ids(&found), ["big", "qwen4-vl-plus", "small"]);
        assert_eq!(
            found.iter().map(|one| one.vision).collect::<Vec<_>>(),
            [true, true, false]
        );
        assert_eq!((found[0].context, found[2].context), (Some(1000), Some(77)));
        assert_eq!((found[0].answer, found[2].answer), (Some(300), None));
        assert_eq!(found[2].name, "Small One");
        assert!(work.join().unwrap()[0].contains("authorization: bearer secret-key"));

        let first = json!({"data": [{"id": "claude-a", "display_name": "Claude A", "max_input_tokens": 200000, "max_tokens": 64000}], "has_more": true, "last_id": "claude-a"});
        let second = json!({"data": [{"id": "other"}], "has_more": false, "last_id": "other"});
        let (url, work) = stand_in(vec![
            list("GET /x/v1/models?limit=1000", &first),
            list("GET /x/v1/models?limit=1000&after_id=claude-a", &second),
        ]);
        let found = ask(
            &at(&format!("{url}/x/v1/messages"), MESSAGES),
            Some("secret-key"),
        )
        .unwrap();
        assert_eq!(ids(&found), ["claude-a", "other"]);
        assert_eq!(
            (found[0].name.as_str(), found[0].vision, found[0].context),
            ("Claude A", true, Some(200000))
        );
        assert_eq!(found[0].answer, Some(64000));
        assert!(!found[1].vision);
        for head in work.join().unwrap() {
            assert!(
                head.contains("x-api-key: secret-key")
                    && head.contains("anthropic-version: 2023-06-01")
            );
        }

        let first = json!({"models": [{"name": "models/gemini-3-pro", "displayName": "Gemini 3 Pro", "inputTokenLimit": 1048576, "outputTokenLimit": 65536, "supportedGenerationMethods": ["generateContent"]},
            {"name": "models/gemini-embedding-1", "supportedGenerationMethods": ["embedContent"]}], "nextPageToken": "a b&c"});
        let second = json!({"models": [{"name": "models/gemma-4", "supportedGenerationMethods": ["generateContent"]},
            {"name": "models/gemini-3-flash-image", "supportedGenerationMethods": ["generateContent"]}]});
        let (url, work) = stand_in(vec![
            list("GET /v1beta/models?pageSize=1000", &first),
            list(
                "GET /v1beta/models?pageSize=1000&pageToken=a+b%26c",
                &second,
            ),
        ]);
        let found = ask(&at(&url, GOOGLE), Some("secret-key")).unwrap();
        assert_eq!(ids(&found), ["gemini-3-pro", "gemma-4"]);
        assert_eq!(
            (found[0].name.as_str(), found[0].vision, found[0].context),
            ("Gemini 3 Pro", true, Some(1048576))
        );
        assert_eq!(found[0].answer, Some(65536));
        assert!(work.join().unwrap()[1].contains("x-goog-api-key: secret-key"));
    }

    #[test]
    fn the_pages_that_arrived_in_time_are_kept() {
        let page = |id: &str| json!({"data": [{"id": id}], "has_more": true, "last_id": id});
        let ask = |line: &'static str, status: u16, first: &str| {
            let begin = "GET /v1/models?limit=1000";
            let (url, work) = stand_in(vec![
                (begin, 200, String::new(), page(first).to_string()),
                (line, status, String::new(), "{}".into()),
            ]);
            let found = Asker {
                provider: &at(&url, MESSAGES),
                key: Some("secret-key".into()),
                until: Instant::now() + Duration::from_secs(3),
            }
            .models();
            work.join().unwrap();
            found
        };
        // The second request gets no answer, or is refused.
        for status in [0, 500] {
            let next = "GET /v1/models?limit=1000&after_id=claude-a";
            assert_eq!(ids(&ask(next, status, "claude-a").unwrap()), ["claude-a"]);
        }
        // With none that can talk there is nothing to show but what went wrong.
        let next = "GET /v1/models?limit=1000&after_id=tts-1";
        let said = ask(next, 500, "tts-1").unwrap_err().to_string();
        assert_eq!(said, "Mine answered with error 500");
    }

    #[test]
    fn what_goes_wrong_is_told_without_the_key() {
        let none = String::new;
        let ask_one = |status: u16, more: String, body: &str, key: Option<&str>| {
            let (url, work) = stand_in(vec![("GET /v1/models", status, more, body.into())]);
            let said = ask(&at(&url, COMPLETIONS), key).unwrap_err().to_string();
            (said, work.join().unwrap())
        };
        let key = Some("secret-key");
        assert_eq!(
            ask_one(401, none(), "{}", key).0,
            "Mine did not accept the API key"
        );
        assert_eq!(
            ask_one(401, none(), "{}", None).0,
            "Enter an API key for Mine first"
        );
        assert_eq!(
            ask_one(503, none(), "<html>", key).0,
            "Mine answered with error 503"
        );
        let body = r#"{"error": {"message": "Bad key secret-key"}}"#;
        assert_eq!(ask_one(400, none(), body, key).0, "Mine: Bad key …");
        // Nor a part of it, where the text is cut.
        let long = json!({"error": format!("{} secret-key", "x".repeat(295))}).to_string();
        let said = ask_one(400, none(), &long, key).0;
        assert!(said.ends_with("x …") && !said.contains("sec"), "{said}");
        assert!(
            ask_one(200, none(), "<html>", key)
                .0
                .starts_with("Mine tells no list of models")
        );

        // Nor does it come back as a model.
        let long = "sk-0123456789abcdef";
        let list = json!({"data": [{"id": long}, {"id": "a", "name": format!("for {long}")}, {"id": "b"}]});
        let (url, work) = stand_in(vec![("GET /v1/models", 200, none(), list.to_string())]);
        let found = ask(&at(&url, COMPLETIONS), Some(long)).unwrap();
        assert_eq!(ids(&found), ["b"]);
        work.join().unwrap();

        // Another host may stand behind it: only one request arrives, and none goes there.
        let there = TcpListener::bind("127.0.0.1:0").unwrap();
        there.set_nonblocking(true).unwrap();
        let more = format!(
            "Location: http://{}/v1/models\r\n",
            there.local_addr().unwrap()
        );
        assert_eq!(
            ask_one(302, more, "", key).0,
            "Mine answered with error 302"
        );
        assert!(there.accept().is_err());

        // Without its version the address gives nothing, and with it a list.
        let (url, work) = stand_in(vec![
            ("GET /api/models", 404, none(), "{}".into()),
            ("GET /api/v1/models", 401, none(), "{}".into()),
        ]);
        let said = ask(&at(&format!("{url}/api"), COMPLETIONS), key).unwrap_err();
        assert_eq!(said.to_string(), "The address of Mine has to end with /v1");
        work.join().unwrap();

        // The address of a page about the API. It is opened without the key.
        let page = || "Content-Type: text/html; charset=utf-8\r\n".to_string();
        for status in [404, 302] {
            let mut answers = vec![("GET /doc/1/models", status, page(), "<html>".to_string())];
            if status == 404 {
                answers.push(("GET /doc/1/v1/models", 404, page(), "<html>".into()));
            }
            answers.push(("GET /doc/1", 200, page(), "<html>".into()));
            let (url, work) = stand_in(answers);
            let said = ask(&at(&format!("{url}/doc/1"), COMPLETIONS), key).unwrap_err();
            assert_eq!(
                said.to_string(),
                "The address of Mine is a web page, not an API. Enter the API address (base URL) from its documentation"
            );
            assert!(!work.join().unwrap().last().unwrap().contains("secret-key"));
        }

        // Nothing is there. No other test is ever given this port.
        let said = ask(&at("http://127.0.0.1:1", COMPLETIONS), key)
            .unwrap_err()
            .to_string();
        assert_eq!(said, "Mine could not be reached: no connection");
        // One that takes the connection and never answers, or not to the end.
        for begun in [
            "",
            "HTTP/1.1 200 OK\r\nContent-Length: 50\r\n\r\n{\"data\": [",
        ] {
            let server = TcpListener::bind("127.0.0.1:0").unwrap();
            let url = format!("http://{}", server.local_addr().unwrap());
            let work = thread::spawn(move || {
                let (mut stream, _) = server.accept().unwrap();
                stream.write_all(begun.as_bytes()).unwrap();
                stream
            });
            let said = Asker {
                provider: &at(&url, COMPLETIONS),
                key: None,
                until: Instant::now() + Duration::from_millis(600),
            }
            .models()
            .unwrap_err();
            assert_eq!(
                said.to_string(),
                "Mine could not be reached: no answer in time"
            );
            drop(work.join().unwrap());
        }
        // Something else than https is there.
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("https://{}", server.local_addr().unwrap());
        thread::spawn(move || {
            let (mut stream, _) = server.accept().unwrap();
            stream
                .write_all(b"HTTP/1.1 400 Bad Request\r\n\r\n")
                .unwrap();
            // Until the other side has seen enough.
            let _ = io::copy(&mut stream, &mut io::sink());
        });
        let said = ask(&at(&url, COMPLETIONS), key).unwrap_err().to_string();
        assert_eq!(said, "Mine could not be reached: it does not speak https");
    }

    #[test]
    fn what_a_typed_model_sees_is_known_from_its_name() {
        for one in [
            "claude-sonnet-5-6",
            "openai/gpt-5.4",
            "Qwen4-35B",
            "my-vl-7b",
        ] {
            assert!(sees(one), "{one}");
        }
        for one in ["deepseek-chat", "gpt-3.5-turbo", "glm-5.3", "level"] {
            assert!(!sees(one), "{one}");
        }
    }

    /// The settings and keys are those of the user, so this runs in a process of its own with
    /// another folder for them.
    #[test]
    fn a_key_stays_until_another_comes_and_is_never_told() {
        const HERE: &str = "ACEMUSIC_TEST_PROVIDERS";
        if env::var_os(HERE).is_none() {
            let folder =
                env::temp_dir().join(format!("acemusic-providers-{}", uuid::Uuid::new_v4()));
            let test =
                "language_providers::tests::a_key_stays_until_another_comes_and_is_never_told";
            let done = Command::new(env::current_exe().unwrap())
                .args(["--exact", test, "--nocapture"])
                .env(HERE, "1")
                .env("XDG_CONFIG_HOME", &folder)
                .env("DEEPSEEK_API_KEY", " from-outside ")
                .env("ANTHROPIC_API_KEY", "sk-ant-oat01-from-outside")
                .env("HTTPS_PROXY", "http://127.0.0.1:9")
                .env("NO_PROXY", "example.org")
                .env_remove("OPENROUTER_API_KEY")
                .output()
                .unwrap();
            let _ = fs::remove_dir_all(&folder);
            assert!(
                done.status.success(),
                "{}",
                String::from_utf8_lossy(&done.stderr)
            );
            return;
        }
        let key_of = |id: &str| online::saved_key(id);
        let id = save(&json!({"url": "https://a.com/v1", "key": " secret-1 ", "models": ["m"]}))
            .unwrap();
        assert_eq!(key_of(&id).as_deref(), Some("secret-1"));
        assert_eq!(without_keys("401: secret-1 is wrong"), "401: … is wrong");
        // It stays when the address is corrected and no other key is entered.
        for url in ["https://a.com/v2", "https://b.com/v2"] {
            save(&json!({"id": id, "url": url, "name": "Mine"})).unwrap();
            assert_eq!(key_of(&id).as_deref(), Some("secret-1"));
        }
        save(&json!({"id": id, "url": "https://c.com/v2", "key": "secret-2"})).unwrap();
        assert_eq!(key_of(&id).as_deref(), Some("secret-2"));
        // What is refused changes nothing.
        for wrong in ["two words", "sk-ant-oat01-token"] {
            let data = json!({"id": id, "url": "https://d.com", "key": wrong});
            assert_eq!(
                save(&data).unwrap_err().to_string(),
                "This is not an API key"
            );
        }
        assert_eq!(all()[0].url, "https://c.com/v2");
        save(&json!({"id": id, "key": ""})).unwrap();
        assert_eq!(key_of(&id), None);
        save(&json!({"id": id, "key": "secret-3"})).unwrap();

        save(&json!({"preset": "deepseek"})).unwrap();
        save(&json!({"preset": "openrouter", "key": "secret-4"})).unwrap();
        save(&json!({"url": "nas.local:1234", "models": ["n"]})).unwrap();
        let page = overview(&[]);
        let known = |id: &str| {
            let mut presets = page["presets"].as_array().unwrap().iter();
            presets.find(|one| one["id"] == id).unwrap()["env"].clone()
        };
        assert_eq!(known("deepseek"), "DEEPSEEK_API_KEY");
        assert_eq!(
            (known("openrouter"), known("dashscope")),
            (Value::Null, Value::Null)
        );
        let card = |at: usize, field: &str| page["providers"][at][field].clone();
        assert_eq!(
            (card(0, "key"), card(0, "saved"), card(0, "env")),
            (json!(true), json!(true), json!(""))
        );
        assert_eq!(
            (card(1, "key"), card(1, "saved"), card(1, "env")),
            (json!(true), json!(false), json!("DEEPSEEK_API_KEY"))
        );
        assert_eq!(
            (card(3, "key"), card(3, "keyless")),
            (json!(false), json!(true))
        );

        let variables = environment();
        let value = |name: &str| {
            variables
                .iter()
                .find(|one| one.0 == name)
                .map(|one| one.1.as_str())
        };
        assert_eq!(value("ACEMUSIC_KEY_DEEPSEEK"), Some("from-outside"));
        assert_eq!(value(&all()[0].variable()), Some("secret-3"));
        assert_eq!(
            value("HTTPS_PROXY").map(|url| url.trim_end_matches('/')),
            Some("http://127.0.0.1:9")
        );
        assert_eq!(
            value("no_proxy"),
            Some("example.org,localhost,127.0.0.1,[::1],nas.local")
        );

        let folder = crate::address::config_dir();
        let settings = fs::read_to_string(folder.join("settings.json")).unwrap();
        for place in [settings, page.to_string(), for_pi().to_string()] {
            assert!(
                !place.contains("secret") && !place.contains("outside"),
                "{place}"
            );
        }
        assert!(told_and_shown(&id) && told_and_shown("deepseek"));
        save(&json!({"id": id, "on": false})).unwrap();
        assert!(
            !shown(&id, "m")
                && for_pi()["providers"].get(&id).is_none()
                && environment().iter().all(|one| one.1 != "secret-3")
        );

        // The videos of OpenRouter have the same key.
        remove("openrouter").unwrap();
        remove(&id).unwrap();
        assert_eq!(
            (key_of("openrouter").as_deref(), key_of(&id)),
            (Some("secret-4"), None)
        );
        assert_eq!(
            remove(&id).unwrap_err().to_string(),
            format!("Unknown provider: {id}")
        );
        assert_eq!(all().len(), 2);

        // The token of a subscription is no key, wherever it comes from.
        save(&json!({"preset": "anthropic"})).unwrap();
        assert_eq!(overview(&[])["providers"][2]["key"], false);
        assert!(environment().iter().all(|one| !one.1.contains("sk-ant")));
        assert!(for_pi()["providers"].get("anthropic").is_none());

        // One that cannot be read stays when others change, is shown, and can go with its key.
        let id =
            save(&json!({"url": "https://a.com", "key": "secret-5", "models": ["m"]})).unwrap();
        let mut list = saved();
        list[3]["url"] = json!("");
        list[3]["later"] = json!(7);
        list.insert(0, json!("x"));
        keep(&list).unwrap();
        save(&json!({"preset": "anthropic", "on": false})).unwrap();
        assert_eq!((&saved()[0], &saved()[4]), (&json!("x"), &list[4]));
        assert!(for_pi()["providers"].get(&id).is_none());
        let page = overview(&[]);
        let cards = page["providers"].as_array().unwrap();
        let card = cards.last().unwrap();
        assert_eq!(
            (cards.len(), &card["id"], &card["name"], &card["error"]),
            (4, &json!(id), &json!("a.com"), &json!(UNREADABLE))
        );
        assert_eq!((&card["on"], &card["saved"]), (&json!(false), &json!(true)));
        let said = save(&json!({"id": id, "on": true})).unwrap_err();
        assert_eq!(said.to_string(), UNREADABLE);
        assert!(key_of(&id).is_some());
        remove(&id).unwrap();
        assert_eq!((key_of(&id), saved().len()), (None, 4));
    }

    fn told_and_shown(id: &str) -> bool {
        super::shown(id, "m") && for_pi()["providers"].get(id).is_some()
    }
}
