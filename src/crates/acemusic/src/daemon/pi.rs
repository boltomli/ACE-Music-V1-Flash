//! pi (https://github.com/earendil-works/pi) as the assistant's way to models that run online. It
//! knows the protocols of many providers, tries again when one is busy, and shortens a long
//! conversation. It is a program of its own: `pi --mode rpc` reads commands and writes events, a
//! JSON object in each line.
//!
//! It gets the tools of this program and no others, no files and no shell. `pi-bridge.mjs` hands
//! every call of a tool back here, so what a tool may do and what costs money is decided in
//! `local_ai.rs`, as for the models on this computer.
//!
//! One process serves one request after another, whatever they are about (`pool.rs`). Each request
//! opens its own conversation in it, and the bridge asks here for the rules and tools of each.
use super::local_ai::{TURNS, WRONG};
use acemusic::{
    address::config_dir,
    language::{self, Call, Model},
    language_providers,
    pi::program,
};
use anyhow::{Context, Result, anyhow, bail, ensure};
use pool::Pool;
use serde_json::{Value, json};
use std::{
    cell::{Cell, RefCell},
    collections::VecDeque,
    env, fs,
    io::{BufRead, BufReader, Read, Write},
    net::{Ipv4Addr, SocketAddr, TcpStream},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        Arc, LazyLock, Mutex,
        atomic::{AtomicU16, AtomicU64, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};

mod pool;

const BRIDGE: &str = include_str!("pi-bridge.mjs");
/// The titles of the bridge's dialogs: a call of a tool, and what holds for a request.
const CALL: &str = "acemusic.call";
const REQUEST: &str = "acemusic.request";
/// What the bridge says when it has taken its place in a conversation, and when an answer broke
/// off at the limit of the model.
const READY: &str = "acemusic.ready";
const CUT: &str = "acemusic.cut";
/// How long pi may take to start, or to answer a command that asks no provider. Before the first
/// start a virus scanner reads the whole program.
const START: Duration = Duration::from_secs(60);
/// How long it may take to end what it was told to end.
const END: Duration = Duration::from_secs(5);
/// How long the page waits for the list of models. pi takes longer to start, and the page is told
/// to ask again.
const GLANCE: Duration = Duration::from_millis(300);
/// How long a model may take for the one reply of a test.
const TRIAL: Duration = Duration::from_secs(60);
/// pi waits five minutes for a provider that says nothing, and asks it three times more. After
/// this long it is not asked again.
const PATIENCE: Duration = Duration::from_secs(240);
/// The longest line. Pictures are in them.
const LINE: u64 = 32 * 1024 * 1024;
const MISSING: &str = "Online models need pi. Install it in Settings or choose another model";

static PORT: AtomicU16 = AtomicU16::new(0);
static POOL: LazyLock<Arc<Pool<Pi>>> = LazyLock::new(|| Pool::new(Pi::start, wanted, told));

/// Whether the user works with an online model.
fn wanted() -> bool {
    language::saved_choice()["server"] == language::PI
        && program().is_some()
        && language_providers::any()
}

/// What pi is told of the providers at its start.
fn told() -> Value {
    json!([
        language_providers::for_pi(),
        language_providers::environment()
    ])
}

/// The settings and conversations of every service, apart from those of a pi the user works with.
fn home() -> PathBuf {
    config_dir().join("pi")
}

/// Those of the service at `port`. Two services can have different providers.
fn own(port: u16) -> PathBuf {
    home().join(port.to_string())
}

/// Where conversations are that last for one request: the words of a song, and the test of a
/// provider. Those of the assistant are kept beside the songs.
pub(super) fn passing(port: u16) -> PathBuf {
    own(port).join("talks")
}

/// The service at `port` begins. What services before it could not remove goes.
pub(super) fn begin(port: u16) {
    PORT.store(port, Ordering::Release);
    POOL.renew();
    let _ = fs::remove_dir_all(own(port));
    thread::spawn(move || sweep(&home(), port));
}

/// Remove what is left of services that have ended, whatever port they were at.
fn sweep(home: &Path, own: u16) {
    for entry in fs::read_dir(home).into_iter().flatten().flatten() {
        let port = entry
            .file_name()
            .to_str()
            .and_then(|name| name.parse().ok());
        let Some(port) = port.filter(|port| *port != own) else {
            continue;
        };
        let there = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
        // One that is still starting takes a connection too, although it does not answer yet.
        if TcpStream::connect_timeout(&there, GLANCE).is_err() {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

/// Make a folder with conversations in it, which are nobody else's business.
pub(super) fn private(folder: &Path) -> Result<()> {
    let mut new = fs::DirBuilder::new();
    new.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        new.mode(0o700);
    }
    Ok(new.create(folder)?)
}

/// Start pi before the first message when the user is about to write one. Returns at once.
pub(super) fn ahead() {
    POOL.ahead();
}

/// The user may have chosen a model that needs no pi.
pub(super) fn choice_changed() {
    if wanted() {
        ahead();
    } else {
        POOL.dismiss();
    }
}

/// Write a file pi reads, unless it says that already: another pi may be reading it.
fn keep(path: &Path, text: &[u8]) -> Result<()> {
    if fs::read(path).is_ok_and(|now| now == text) {
        return Ok(());
    }
    super::store::write_atomic(path, |file| Ok(file.write_all(text)?))
}

/// The tokens pi leaves unused when it tells a provider how long a reply may be.
const MARGIN: u64 = 4096;

/// pi's settings, with `cards` of the models it knows.
///
/// It would send the last conversation again and again while nobody writes, to keep it in the
/// memory of its provider, and that costs money. And it shortens a conversation when no more than
/// `reserveTokens` are left, which the reply has to fit in too, and keeps the last
/// `keepRecentTokens` word for word. Its own numbers are for large models: a small one would
/// have no room for a conversation, and be asked for a summary with every message. It counts four
/// letters as a token, which for Chinese are up to four, so what is kept is small beside the rest.
/// All that the user said meanwhile is told at once, not a part with each step.
fn settings(cards: &[Value], told: &Value) -> Value {
    let mut sizes = json!({});
    for card in cards {
        let (Some(provider), Some(id)) = (card["provider"].as_str(), card["id"].as_str()) else {
            continue;
        };
        let models = told["providers"][provider]["models"].as_array();
        let guessed = models
            .into_iter()
            .flatten()
            .any(|one| one["id"] == id && one["contextWindow"].is_null());
        let (reserve, keep) = match card["contextWindow"].as_u64() {
            Some(context) if !guessed => (
                MARGIN + (context / 8).min(12_288),
                (context / 16).min(20_000),
            ),
            // pi takes a large one for granted. When it is smaller the provider refuses the
            // conversation, and then little may be left of it.
            _ => (16_384, 1024),
        };
        sizes[format!("{provider}/{id}")] =
            json!({"reserveTokens": reserve, "keepRecentTokens": keep});
    }
    json!({"cacheWarming": "off", "steeringMode": "all", "compaction": {"modelOverrides": sizes}})
}

fn write_settings(cards: &[Value]) -> Result<()> {
    let settings = settings(cards, &language_providers::for_pi());
    keep(
        &own(PORT.load(Ordering::Acquire)).join("settings.json"),
        &serde_json::to_vec_pretty(&settings)?,
    )
}

/// Whether a variable can hold a key or setting of a provider, or a setting of the user's own pi.
/// pi would use what it finds; it gets only what the user entered in this program.
fn foreign(name: &str) -> bool {
    let name = name.to_ascii_uppercase();
    let ends = ["_KEY", "_TOKEN", "_SECRET"];
    let begins = [
        "ANTHROPIC_",
        "AWS_",
        "AZURE_",
        "CLOUDFLARE_",
        "GCLOUD_",
        "GOOGLE_",
        "OPENAI_",
        "PI_",
    ];
    ends.iter().any(|end| name.ends_with(end)) || begins.iter().any(|start| name.starts_with(start))
}

struct Pi {
    child: Child,
    input: Option<ChildStdin>,
    lines: mpsc::Receiver<Value>,
    /// The last lines it wrote beside the protocol.
    noted: Arc<Mutex<VecDeque<String>>>,
    /// The keys it was started with.
    keys: Vec<String>,
    #[cfg(windows)]
    _job: super::windows_job::JobObject,
}

impl Pi {
    /// Start one and wait until it is ready. With it come its cards of the models it has a key for.
    fn start() -> Result<(Self, Vec<Value>)> {
        let program = program().context(MISSING)?;
        let mut pi = Self::spawn(&program)
            .with_context(|| format!("pi does not start: {}", program.display()))?;
        let mut reply = match ask(&mut pi, json!({"type": "get_available_models"})) {
            Ok(reply) => reply,
            Err(error) => bail!("pi does not start: {}", pi.last_words(&error)),
        };
        let Value::Array(cards) = reply["data"]["models"].take() else {
            bail!("pi does not start: it does not tell its models");
        };
        // It reads them again with every conversation.
        write_settings(&cards)?;
        Ok((pi, cards))
    }

    fn spawn(program: &Path) -> Result<Self> {
        let port = PORT.load(Ordering::Acquire);
        let own = own(port);
        private(&own)?;
        if !own.join("settings.json").is_file() {
            write_settings(&[])?;
        }
        let bridge = own.join("bridge.mjs");
        keep(&bridge, BRIDGE.as_bytes())?;
        // Where pi would keep what somebody signed in with. Nobody does that here.
        keep(&own.join("auth.json"), b"{}")?;
        keep(
            &own.join("models.json"),
            &serde_json::to_vec_pretty(&language_providers::for_pi())?,
        )?;
        // The package of npm is a script for Node.
        let script = program
            .extension()
            .is_some_and(|kind| kind == "js" || kind == "mjs");
        let mut command = if script {
            let mut node = Command::new("node");
            node.arg(program);
            node
        } else {
            Command::new(program)
        };
        let environment = language_providers::environment();
        for (name, _) in env::vars_os() {
            if foreign(&name.to_string_lossy()) {
                command.env_remove(name);
            }
        }
        command
            .args(["--mode", "rpc", "--agent-dir"])
            .arg(&own)
            .args([
                "--offline",
                "--no-approve",
                "--no-builtin-tools",
                "--no-extensions",
                "--no-skills",
                "--no-prompt-templates",
                "--no-themes",
                "--no-context-files",
                // The rules of a request take its place.
                "--system-prompt",
                "You are the assistant inside ACE Music.",
                "--extension",
            ])
            .arg(&bridge)
            .arg("--session-dir")
            .arg(passing(port))
            .env("PI_OFFLINE", "1")
            // The bridge tells pi of them, so that it knows new ones with the next request.
            .env("ACEMUSIC_SKILLS", super::own_skills::root())
            .envs(environment.iter().map(|(name, value)| (name, value)))
            // A conversation names the folder it was begun in, and pi opens none whose folder is
            // gone. This one stays when the service moves to another port.
            .current_dir(home())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(windows_sys::Win32::System::Threading::CREATE_NO_WINDOW);
        }
        let mut child = command.spawn()?;
        #[cfg(windows)]
        let job = match super::windows_job::JobObject::attach(&child) {
            Ok(job) => job,
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(error);
            }
        };
        let input = child.stdin.take();
        let output = child.stdout.take().context("pi has no output")?;
        let errors = child.stderr.take().context("pi has no output")?;
        let (told, lines) = mpsc::channel();
        thread::spawn(move || {
            let mut output = BufReader::new(output);
            loop {
                let mut line = Vec::new();
                match output.by_ref().take(LINE).read_until(b'\n', &mut line) {
                    Ok(count) if count > 0 => {}
                    _ => break,
                }
                if let Ok(value) = serde_json::from_slice(&line)
                    && told.send(value).is_err()
                {
                    return;
                }
            }
            drop(told);
            // It may have ended while nobody needed it, and nobody would look after it.
            thread::sleep(Duration::from_millis(200));
            POOL.tidy();
        });
        // The way to the internet is in there too.
        let keys: Vec<_> = environment
            .into_iter()
            .filter(|(name, _)| name.starts_with("ACEMUSIC_KEY_"))
            .map(|(_, key)| key)
            .collect();
        let noted = Arc::new(Mutex::new(VecDeque::new()));
        let (notes, secret) = (noted.clone(), keys.clone());
        thread::spawn(move || {
            each_line(errors, |line| {
                let mut notes = notes.lock().unwrap();
                notes.push_back(short(line, &secret));
                if notes.len() > 60 {
                    notes.pop_front();
                }
            });
        });
        Ok(Self {
            child,
            input,
            lines,
            noted,
            keys,
            #[cfg(windows)]
            _job: job,
        })
    }

    /// What it wrote beside the protocol about its end, else how it ended, else what went wrong here.
    fn last_words(&mut self, error: &anyhow::Error) -> String {
        // They come through another pipe.
        thread::sleep(Duration::from_millis(100));
        let noted = self.noted.lock().unwrap();
        if let Some(words) = telling(noted.iter().map(String::as_str)) {
            return words.to_owned();
        }
        match self.child.try_wait() {
            Ok(Some(status)) => status.to_string(),
            _ => format!("{error:#}"),
        }
    }
}

/// Every line until the end. A program that nobody reads any more would wait for ever, so a line
/// that is no text is read too.
fn each_line(from: impl Read, mut act: impl FnMut(&str)) {
    let mut from = BufReader::new(from);
    let mut line = Vec::new();
    while matches!(from.by_ref().take(LINE).read_until(b'\n', &mut line), Ok(count) if count > 0) {
        let text = String::from_utf8_lossy(&line);
        if !text.trim().is_empty() {
            act(text.trim_end());
        }
        line.clear();
    }
}

/// Of the lines a program wrote before it ended the one that says why. After it come the places in
/// the program, and last the version of Node or Bun.
fn telling<'a>(lines: impl DoubleEndedIterator<Item = &'a str> + Clone) -> Option<&'a str> {
    // "Error: …", "TypeError: …", "Error [ERR_MODULE_NOT_FOUND]: …", "EACCES: …"
    let kind = |line: &'a str| {
        let head = line.split_once(": ")?.0;
        let word = head.split_once(" [").map_or(head, |(word, _)| word);
        let letters = word.chars().all(|letter| letter.is_ascii_alphabetic());
        let errno = word.len() > 3 && word.chars().all(|letter| letter.is_ascii_uppercase());
        (letters && (errno || word.to_ascii_lowercase().ends_with("error"))).then_some(word)
    };
    let why = lines.clone().rev().find(|line| kind(line).is_some());
    let last = || {
        lines.rev().find(|line| {
            let version = ["Node.js v", "Bun v"];
            !line.starts_with([' ', '\t', '}'])
                && !version.iter().any(|name| line.starts_with(name))
        })
    };
    why.map(|line| {
        // "pi does not start: Error: …" says it twice.
        let bare = line.split_once(": ").map(|(_, bare)| bare);
        bare.filter(|_| kind(line).is_some_and(|word| word.eq_ignore_ascii_case("error")))
            .unwrap_or(line)
    })
    .or_else(last)
}

impl pool::Process for Pi {
    fn alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }
}

impl Drop for Pi {
    fn drop(&mut self) {
        // The end of its input tells it to finish, and it writes the conversation to the end.
        self.input = None;
        let since = Instant::now();
        while matches!(self.child.try_wait(), Ok(None)) {
            if since.elapsed() > END {
                let _ = self.child.kill();
                let _ = self.child.wait();
                return;
            }
            thread::sleep(Duration::from_millis(20));
        }
    }
}

/// What pi or a provider says about a failure, fit to be shown: some repeat the key they refuse.
/// `keys` are those the process was started with, which the user may have replaced meanwhile.
fn short(text: &str, keys: &[String]) -> String {
    let text = keys
        .iter()
        .filter(|key| !key.is_empty())
        .fold(language_providers::without_keys(text), |text, key| {
            text.replace(key, "…")
        });
    text.chars().take(500).collect()
}

/// The sentence in what a provider answers, without the status before it. The status alone when
/// there is no sentence.
fn sentence(told: &str) -> &str {
    let told = told.trim();
    // "Far API error (401): …", as pi begins some of them.
    let rest = told
        .split_once(" API error (")
        .and_then(|(_, rest)| rest.split_once("): "))
        .map_or(told, |(_, rest)| rest);
    let bare = rest.trim_start_matches(|letter: char| letter.is_ascii_digit());
    let (status, bare) = if rest.len() - bare.len() == 3 {
        (&rest[..3], bare.trim_start_matches([':', ' ']))
    } else {
        ("", rest)
    };
    let nothing = bare.is_empty()
        || bare.starts_with("status code")
        // JSON without a sentence, or a page of a proxy.
        || bare.starts_with(['{', '[', '<']);
    match (nothing, status) {
        (false, _) => bare,
        (true, "") => told,
        (true, status) => status,
    }
}

/// What a user can do about an address or a model that is not there.
const NOWHERE: &str =
    "The provider found nothing there (error 404). Check its address and the model ID in Settings";

/// The same for an answer that has its sentence in JSON, as most have. The bare "Not Found" of a
/// server says neither what is missing nor what to do.
fn reason(told: &str) -> String {
    let said = innermost(told);
    let bare = said.trim_end_matches('.').to_ascii_lowercase();
    match bare.as_str() {
        "404" | "not found" | "page not found" | "404 page not found" => NOWHERE.into(),
        _ => said,
    }
}

fn innermost(told: &str) -> String {
    let ways = ["/error/message", "/message", "/error", "/detail"];
    let inner = told
        .match_indices(['{', '['])
        .take(20)
        .filter_map(|(at, _)| {
            let mut values = serde_json::Deserializer::from_str(&told[at..]).into_iter::<Value>();
            values.next()?.ok()
        })
        .find_map(|answer| {
            let answer = answer.get(0).unwrap_or(&answer);
            ways.iter()
                .filter_map(|way| answer.pointer(way)?.as_str())
                .find(|text| !text.trim().is_empty())
                .map(String::from)
        });
    match inner {
        // Google has JSON in its message again.
        Some(inner) => innermost(&inner),
        None => sentence(told).to_owned(),
    }
}

/// Both directions of the protocol.
trait Pipe {
    fn send(&mut self, value: &Value) -> Result<()>;
    /// What it says next, or nothing for a moment.
    fn next(&mut self) -> Result<Option<Value>>;
    /// Whether somebody is there to hear an answer.
    fn alive(&mut self) -> bool {
        true
    }
}

pub(super) const ENDED: &str = "pi ended in the middle of its work. Try again";
/// The same when tools have done something. A song that was ordered is not to be ordered again.
const LEFT_WORK: &str = "pi ended in the middle of its work. What is done stays. Say how to go on";

impl Pipe for Pi {
    fn send(&mut self, value: &Value) -> Result<()> {
        let input = self.input.as_mut().context(ENDED)?;
        let mut line = serde_json::to_vec(value)?;
        line.push(b'\n');
        input
            .write_all(&line)
            .and_then(|()| input.flush())
            .map_err(|_| anyhow!(ENDED))
    }

    fn next(&mut self) -> Result<Option<Value>> {
        match self.lines.recv_timeout(Duration::from_millis(100)) {
            Ok(value) => Ok(Some(value)),
            Err(mpsc::RecvTimeoutError::Timeout) => Ok(None),
            Err(mpsc::RecvTimeoutError::Disconnected) => bail!(ENDED),
        }
    }

    fn alive(&mut self) -> bool {
        pool::Process::alive(self)
    }
}

/// A command with an id of its own, so that no answer is taken for that of another.
fn numbered(mut command: Value) -> (Value, String) {
    static LAST: AtomicU64 = AtomicU64::new(0);
    let id = format!("acemusic-{}", LAST.fetch_add(1, Ordering::Relaxed));
    command["id"] = json!(id);
    (command, id)
}

/// Nobody is there for a dialog that is not the bridge's. What wants no answer gives nothing.
fn declined(event: &Value) -> Option<Value> {
    let dialog = ["input", "confirm", "select", "editor"];
    (event["type"] == "extension_ui_request"
        && dialog.iter().any(|method| event["method"] == *method))
    .then(|| json!({"type": "extension_ui_response", "id": event["id"], "cancelled": true}))
}

/// Give a command and wait for its answer. What is left of an earlier request comes before that
/// and is passed over.
fn ask(pipe: &mut impl Pipe, command: Value) -> Result<Value> {
    ask_beside(pipe, command, || false, |_| ())
}

/// The same for whoever wants to know what is said meanwhile, and may be `stopped`. pi answers at
/// once, and one that does not is not waited for much longer then.
fn ask_beside(
    pipe: &mut impl Pipe,
    command: Value,
    stopped: impl Fn() -> bool,
    mut beside: impl FnMut(&Value),
) -> Result<Value> {
    let (command, id) = numbered(command);
    pipe.send(&command)?;
    let since = Instant::now();
    let mut ending: Option<Instant> = None;
    while since.elapsed() < START && ending.is_none_or(|since| since.elapsed() < END) {
        let Some(event) = pipe.next()? else {
            if ending.is_none() && stopped() {
                ending = Some(Instant::now());
            }
            continue;
        };
        if event["type"] == "response" && event["id"] == id.as_str() {
            return Ok(event);
        }
        beside(&event);
        if let Some(no) = declined(&event) {
            pipe.send(&no)?;
        }
    }
    bail!("pi does not answer. Try again")
}

/// The cards of every model there is a key for, as pi describes them, and whether pi is still
/// starting. Until it runs they are those of before, or none.
pub(super) fn catalogue_so_far() -> (Vec<Value>, bool) {
    if program().is_none() || !language_providers::any() {
        // One that waits has the key of a provider that is gone.
        POOL.dismiss();
        return (Vec::new(), false);
    }
    POOL.cards(GLANCE)
}

/// The online models to choose from, and whether pi is still starting.
pub(super) fn models_so_far() -> (Vec<Model>, bool) {
    let (cards, starting) = catalogue_so_far();
    (offered(&cards), starting)
}

fn offered(catalogue: &[Value]) -> Vec<Model> {
    if catalogue.is_empty() {
        return Vec::new();
    }
    let set_up = language_providers::overview(&[]);
    language_providers::offered(catalogue)
        .iter()
        .filter_map(|card| described(card, &set_up))
        .collect()
}

/// A model with the name the user gave its provider.
fn described(card: &Value, set_up: &Value) -> Option<Model> {
    let mut providers = set_up["providers"].as_array().into_iter().flatten();
    let provider = providers.find(|one| one["id"] == card["provider"]);
    Model::of_pi(card, provider.and_then(|one| one["name"].as_str()))
}

/// A model of which only the id is known.
pub(super) fn named(id: &str) -> Option<Model> {
    let (provider, id) = id.split_once('/')?;
    let card = json!({"provider": provider, "id": id});
    described(&card, &language_providers::overview(&[]))
}

fn not_there(name: &str) -> String {
    format!("{name} is not available now. Check its provider in Settings or choose another model")
}

/// The model the user chose, however long pi takes to start. Never another one in its place.
/// Nothing when the user stopped it meanwhile.
pub(super) fn find(id: &str, stopped: impl Fn() -> bool) -> Result<Option<Model>> {
    ensure!(program().is_some(), MISSING);
    // Without a provider there is nothing to start pi for.
    ensure!(language_providers::any(), not_there(id));
    let Some(cards) = POOL.cards_for_sure(stopped)? else {
        return Ok(None);
    };
    let model = offered(&cards).into_iter().find(|one| one.id == id);
    Ok(Some(model.with_context(|| not_there(id))?))
}

/// pi itself has changed, or somebody wants it to try again: what was started before is not used
/// for another request. The one that waited has ended when this returns, so its file can go. Other
/// providers or keys need no word of it, they are looked at before every request.
pub(super) fn changed() {
    POOL.renew();
}

/// Why pi did not start the last time it was tried.
pub(super) fn failure() -> Option<String> {
    (program().is_some() && language_providers::any())
        .then(|| POOL.failure())
        .flatten()
}

/// Ask a model for one short reply, to see whether the provider, the key and the model work. With
/// it comes the time it took, without what pi needed to start. Nobody waits for it any more when
/// it is `stopped`.
pub(super) fn try_out(
    provider: &str,
    model: &str,
    stopped: impl Fn() -> bool,
) -> Result<(String, Duration)> {
    /// Waits, but not forever.
    struct Trial<F> {
        stopped: F,
        /// When the model was asked.
        asked: Cell<Option<Instant>>,
        said: RefCell<String>,
    }
    impl<F> Trial<F> {
        fn late(&self) -> bool {
            self.asked
                .get()
                .is_some_and(|asked| asked.elapsed() > TRIAL)
        }
    }
    impl<F: Fn() -> bool> Host for Trial<F> {
        fn stopped(&self) -> bool {
            self.late() || (self.stopped)()
        }
        fn hear(&self, news: News) {
            match news {
                News::Asked => {
                    self.asked.set(self.asked.get().or(Some(Instant::now())));
                    self.said.borrow_mut().clear();
                }
                News::Text(text) => self.said.borrow_mut().push_str(text),
                News::Broken => self.said.borrow_mut().clear(),
                News::Whole(_) | News::Taken | News::Cut | News::Shortening | News::Full => {}
            }
        }
        fn call(&self, call: Call, _: &mut dyn FnMut() -> bool) -> Result<Answer> {
            bail!("There is no tool {}", call.name)
        }
    }

    ensure!(program().is_some(), MISSING);
    let model = named(&format!("{provider}/{model}")).context("Choose a model")?;
    let folder = passing(PORT.load(Ordering::Acquire)).join(super::new_id());
    let trial = Trial {
        stopped,
        asked: Cell::default(),
        said: RefCell::default(),
    };
    let done = work(
        &Request {
            model: &model,
            file: &folder.join("talk.jsonl"),
            rules: "Answer in one short sentence.",
            tools: &[],
            text: "Say hello.",
            pictures: &[],
            think: false,
        },
        &trial,
    );
    let took = trial.asked.get().map(|asked| asked.elapsed());
    let _ = fs::remove_dir_all(&folder);
    ensure!(
        !trial.late(),
        "{} gave no answer within a minute",
        model.title()
    );
    ensure!(!(trial.stopped)(), "Service is shutting down");
    // The name stands beside the test already.
    let name = format!("{}: ", model.title());
    done.map_err(|error| {
        let text = error.to_string();
        anyhow!(text.strip_prefix(&name).unwrap_or(&text).to_owned())
    })?;
    Ok((
        trial.said.take().trim().to_owned(),
        took.unwrap_or_default(),
    ))
}

/// What becomes of a reply.
pub(super) enum News<'a> {
    /// The model was asked and has written nothing yet. What it wrote before is no part of this
    /// reply: when one is cut short because the conversation is too long, pi asks again.
    Asked,
    Text(&'a str),
    /// The reply is there. With `true` it calls tools.
    Whole(bool),
    /// It broke off. pi asks again, or gives up.
    Broken,
    /// The model has what the user said meanwhile.
    Taken,
    /// The answer that was written broke off at the limit of the model.
    Cut,
    /// A summary takes the place of what was said first. That can take as long as a reply, and
    /// comes after an answer that is whole, or before the model is asked.
    Shortening,
    /// That did not work. The conversation stays as long as it is.
    Full,
}

/// What a tool tells the model: words, and a JPEG picture as base64.
pub(super) struct Answer {
    pub text: String,
    pub picture: Option<String>,
}

/// Whoever wants something of a model.
pub(super) trait Host {
    fn stopped(&self) -> bool;
    fn hear(&self, news: News);
    /// Run a tool to its end. What went wrong is told to the model, while it is `there`.
    fn call(&self, call: Call, there: &mut dyn FnMut() -> bool) -> Result<Answer>;
    /// pi refused a call itself, because there is no such tool or its arguments are wrong.
    fn refused(&self, _name: &str, _why: &str) {}
    /// What the user said since the last time, which the model learns before its next step, and the
    /// pictures that go with it.
    fn more(&self) -> Option<(String, Vec<String>)> {
        None
    }
    /// Whether the work ends with the tool that was called last.
    fn over(&self) -> bool {
        false
    }
    /// pi has the conversation to the end of this request.
    fn settled(&self) {}
}

pub(super) struct Request<'a> {
    pub model: &'a Model,
    /// The conversation. pi reads what was said before from it and adds to it.
    pub file: &'a Path,
    pub rules: &'a str,
    pub tools: &'a [Value],
    pub text: &'a str,
    /// JPEG pictures as base64 that go with the text.
    pub pictures: &'a [String],
    pub think: bool,
}

/// Pictures as a command of pi takes them.
fn images(pictures: &[String]) -> Vec<Value> {
    let image = |data| json!({"type": "image", "data": data, "mimeType": "image/jpeg"});
    pictures.iter().map(image).collect()
}

/// How a request leaves the process.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Left {
    /// Without having begun on it. No provider was asked.
    Untouched,
    /// Still at work on it, or dead.
    AtWork,
    /// The same, after a tool has done something.
    Used,
    /// Ready for the next one.
    Ready,
}

/// Whether pi can go on with the conversation in this file.
pub(super) fn opens(file: &Path) -> bool {
    let mut line = String::new();
    let read =
        fs::File::open(file).and_then(|file| BufReader::new(file.take(LINE)).read_line(&mut line));
    read.is_ok()
        && serde_json::from_str::<Value>(&line).is_ok_and(|head| {
            head["cwd"]
                .as_str()
                .is_some_and(|cwd| Path::new(cwd).is_dir())
        })
}

/// Answer a request, with as many steps as it needs. `false` when it ended before the model did.
pub(super) fn work(request: &Request, host: &impl Host) -> Result<bool> {
    let mut again = false;
    loop {
        let Some(mut taken) = POOL.take(|| host.stopped())? else {
            return Ok(false);
        };
        taken.process.noted.lock().unwrap().clear();
        let mut left = Left::Untouched;
        let done = converse(&mut taken.process, request, host, &mut left);
        let done = done.map_err(|error| anyhow!(short(&format!("{error:#}"), &taken.process.keys)));
        if left == Left::Ready {
            POOL.give(taken);
            return done;
        }
        if let Err(error) = &done {
            eprintln!("pi: {}", taken.process.last_words(error));
        }
        // It was told to end and did not, or it is dead.
        let _ = taken.process.child.kill();
        POOL.lose(taken);
        if left == Left::Used && done.as_ref().is_err_and(|error| error.to_string() == ENDED) {
            bail!(LEFT_WORK);
        }
        if left != Left::Untouched || done.is_ok() || again {
            return done;
        }
        // It ended while it waited, or before anything was done: another one gets the request.
        again = true;
    }
}

/// Open the conversation of a request, with its model.
fn open(pipe: &mut impl Pipe, request: &Request, host: &impl Host, left: &mut Left) -> Result<()> {
    let (provider, id) = request
        .model
        .id
        .split_once('/')
        .context("Choose a model again")?;
    let mut ready = false;
    let opened = ask_beside(
        pipe,
        json!({"type": "switch_session", "sessionPath": request.file.to_string_lossy()}),
        || host.stopped(),
        |event| ready |= event["method"] == "notify" && event["message"] == READY,
    )?;
    ensure!(opened["success"] == true, "pi: {}", refusal(&opened));
    // It would send rules of its own, and the user no longer had a say in anything.
    ensure!(ready, "pi does not start: it left out pi-bridge.mjs");
    let chosen = ask_beside(
        pipe,
        json!({"type": "set_model", "provider": provider, "modelId": id}),
        || host.stopped(),
        |_| (),
    )?;
    if chosen["success"] != true {
        *left = Left::Ready;
        eprintln!("pi: {}", refusal(&chosen));
        bail!(not_there(request.model.title()));
    }
    let level = if request.think { "medium" } else { "off" };
    ask_beside(
        pipe,
        json!({"type": "set_thinking_level", "level": level}),
        || host.stopped(),
        |_| (),
    )?;
    Ok(())
}

fn refusal(reply: &Value) -> &str {
    reply["error"].as_str().unwrap_or("pi refused the request")
}

fn converse(
    pipe: &mut impl Pipe,
    request: &Request,
    host: &impl Host,
    left: &mut Left,
) -> Result<bool> {
    let name = request.model.title();
    open(pipe, request, host, left)?;
    if host.stopped() {
        *left = Left::Ready;
        return Ok(false);
    }
    let mut prompt = json!({"type": "prompt", "message": request.text});
    if !request.pictures.is_empty() {
        prompt["images"] = json!(images(request.pictures));
    }
    let (prompt, asked) = numbered(prompt);
    pipe.send(&prompt)?;
    let (mut turns, mut wrong) = (0, 0);
    // Whether pi has the rules and tools of this request.
    let mut told = false;
    // Whether the call it is at came here.
    let mut called = false;
    // What the user said meanwhile and pi has not told the model yet.
    let mut given = VecDeque::new();
    let mut since = Instant::now();
    // What the last reply came to: nothing, words or calls, or what went wrong.
    let mut last = Ok(false);
    // Whether it was the answer, after which pi only tidies up; and whether it broke off.
    let (mut answered, mut cut) = (false, false);
    let mut gave_up = None;
    let mut ending: Option<Instant> = None;
    let abort = json!({"type": "abort"});
    // What still waits in pi would begin a run of its own.
    let clear = json!({"type": "clear_queue"});
    loop {
        if ending.is_none() {
            if turns > TURNS {
                gave_up = Some(format!(
                    "The assistant stopped after {TURNS} steps. Say how to go on"
                ));
            } else if wrong >= WRONG && cut {
                gave_up = Some(format!(
                    "{name} comes to its limit for one answer before a tool has all it needs. Ask for less at once or choose another model"
                ));
            } else if wrong >= WRONG {
                gave_up = Some("The assistant could not do this. Say it in another way or choose a larger model".into());
            }
            if gave_up.is_some() || host.stopped() {
                if !given.is_empty() {
                    pipe.send(&clear)?;
                }
                pipe.send(&abort)?;
                ending = Some(Instant::now());
            }
        }
        if ending.is_some_and(|since| since.elapsed() > END) {
            *left = Left::AtWork;
            break;
        }
        let event = match pipe.next() {
            Ok(Some(event)) => event,
            Ok(None) => continue,
            // The user has the answer.
            Err(_) if answered => {
                *left = Left::AtWork;
                break;
            }
            Err(error) => return Err(error),
        };
        let kind = event["type"].as_str().unwrap_or_default();
        if ["turn_start", "compaction_start"].contains(&kind) && (ending.is_some() || host.over()) {
            // It was told so before there was anything to stop, or it goes on although that tool
            // was the last.
            pipe.send(&abort)?;
            ending = ending.or(Some(Instant::now()));
        }
        match kind {
            "response" if event["id"] == asked.as_str() => {
                if event["success"] != true {
                    *left = Left::Ready;
                    bail!("{name}: {}", refusal(&event));
                }
                if event["data"]["disposition"] == "handled" {
                    // The bridge kept it back, so nobody was asked.
                    *left = match ending {
                        Some(_) => Left::Ready,
                        None => Left::Untouched,
                    };
                    ensure!(ending.is_some(), "pi did not take the request. Try again");
                    break;
                }
                *left = Left::AtWork;
                if !told && ending.is_none() {
                    gave_up = Some("pi does not start: it left out pi-bridge.mjs".into());
                }
            }
            "turn_start" => {
                turns += 1;
                since = Instant::now();
                answered = false;
                host.hear(News::Asked);
            }
            "compaction_start" => host.hear(News::Shortening),
            "compaction_end" => {
                if let Some(why) = event["errorMessage"].as_str() {
                    host.hear(News::Full);
                    if !answered {
                        last = Err(reason(why));
                    }
                }
            }
            "message_update" => {
                let update = &event["assistantMessageEvent"];
                if update["type"] == "text_delta"
                    && let Some(text) = update["delta"].as_str()
                {
                    host.hear(News::Text(text));
                }
            }
            "message_end" if event["message"]["role"] == "user" => {
                // pi adds a word when it had to make a picture smaller.
                let heard = said(&event["message"]);
                if given
                    .front()
                    .is_some_and(|text: &String| heard.starts_with(text))
                {
                    given.pop_front();
                    (turns, wrong) = (0, 0);
                    host.hear(News::Taken);
                }
            }
            "message_end" if event["message"]["role"] == "assistant" => {
                let message = &event["message"];
                match message["stopReason"].as_str().unwrap_or_default() {
                    "error" => {
                        let told = message["errorMessage"].as_str().unwrap_or("no answer");
                        let why = reason(told);
                        if since.elapsed() > PATIENCE && ending.is_none() {
                            gave_up = Some(format!("{name}: {why}"));
                        }
                        last = Err(why);
                        host.hear(News::Broken);
                    }
                    "aborted" => {}
                    _ => {
                        let parts = || message["content"].as_array().into_iter().flatten();
                        let calls = parts().any(|part| part["type"] == "toolCall");
                        let words = parts().any(|part| {
                            part["text"]
                                .as_str()
                                .is_some_and(|text| !text.trim().is_empty())
                        });
                        last = Ok(calls || words);
                        answered = words && !calls;
                        cut = message["stopReason"] == "length";
                        host.hear(News::Whole(calls));
                    }
                }
            }
            "tool_execution_end" if ending.is_none() => {
                let came = std::mem::take(&mut called);
                if event["isError"] != true {
                    wrong = 0;
                    continue;
                }
                wrong += 1;
                if !came {
                    let why = event["result"]["content"][0]["text"].as_str();
                    host.refused(
                        event["toolName"].as_str().unwrap_or_default(),
                        why.unwrap_or_default(),
                    );
                }
            }
            "extension_ui_request" => {
                let Some(mut reply) = declined(&event) else {
                    if event["method"] == "notify" && event["message"] == CUT {
                        host.hear(News::Cut);
                    }
                    continue;
                };
                let value = match event["title"].as_str().unwrap_or_default() {
                    REQUEST if ending.is_none() => {
                        told = true;
                        // Before it says that it has begun it may have a long conversation
                        // shortened, which the provider charges for.
                        *left = Left::AtWork;
                        Some(json!({"rules": request.rules, "tools": request.tools}))
                    }
                    CALL if ending.is_none() => {
                        let mut call: Value =
                            serde_json::from_str(event["placeholder"].as_str().unwrap_or_default())
                                .unwrap_or_default();
                        let text = |name: &str| call[name].as_str().unwrap_or_default().to_owned();
                        let call = Call {
                            id: text("id"),
                            name: text("name"),
                            given: call["given"].take(),
                        };
                        let done = host.call(call, &mut || pipe.alive());
                        called = true;
                        if done.is_ok() {
                            *left = Left::Used;
                        }
                        let last = host.over();
                        if last && !given.is_empty() {
                            pipe.send(&clear)?;
                            given.clear();
                        }
                        // pi waits for the answer, so it is still at work and takes more.
                        if !last
                            && !host.stopped()
                            && let Some((text, pictures)) = host.more()
                        {
                            let mut steer = json!({"type": "steer", "message": text});
                            if !pictures.is_empty() {
                                steer["images"] = json!(images(&pictures));
                            }
                            let taken = ask_beside(pipe, steer, || host.stopped(), |_| ())?;
                            if taken["data"]["disposition"] == "queued" {
                                given.push_back(text);
                            }
                        }
                        Some(match done {
                            Ok(Answer { text, picture }) => {
                                json!({"text": text, "picture": picture, "last": last})
                            }
                            Err(error) => json!({"error": format!("{error:#}"), "last": last}),
                        })
                    }
                    _ => None,
                };
                if let Some(value) = value {
                    reply.as_object_mut().unwrap().remove("cancelled");
                    reply["value"] = json!(value.to_string());
                }
                pipe.send(&reply)?;
            }
            "agent_settled" => {
                *left = Left::Ready;
                host.settled();
                break;
            }
            _ => {}
        }
    }
    if let Some(why) = gave_up {
        bail!(why);
    }
    if host.stopped() || host.over() {
        return Ok(false);
    }
    match last {
        Err(why) => bail!("{name}: {why}"),
        Ok(said) => {
            ensure!(
                said,
                "The language model gave no answer. Try again or choose another model"
            );
            Ok(true)
        }
    }
}

/// The words of a message.
fn said(message: &Value) -> String {
    match message["content"].as_str() {
        Some(text) => text.into(),
        None => {
            let parts = message["content"].as_array().into_iter().flatten();
            parts.filter_map(|part| part["text"].as_str()).collect()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    /// Says what was written down for it and keeps what it is told. It agrees to every command that
    /// opens a conversation; `ask` stands for the id of the prompt.
    struct Script {
        says: VecDeque<Value>,
        told: Vec<Value>,
        due: VecDeque<Value>,
        prompt: Value,
        /// Whether the bridge is there.
        bridge: bool,
    }

    impl Pipe for Script {
        fn send(&mut self, value: &Value) -> Result<()> {
            self.told.push(value.clone());
            match value["type"].as_str().unwrap() {
                "prompt" => self.prompt = value["id"].clone(),
                kind @ ("switch_session" | "set_model" | "set_thinking_level") => {
                    if kind == "switch_session" && self.bridge {
                        self.due
                            .push_back(json!({"type": "extension_ui_request", "id": "n0",
                            "method": "notify", "message": READY}));
                    }
                    let agreed = json!({"id": value["id"], "type": "response", "success": true});
                    self.due.push_back(agreed);
                }
                "steer" => self.due.push_back(
                    json!({"id": value["id"], "type": "response", "success": true,
                    "data": {"disposition": "queued"}}),
                ),
                _ => {}
            }
            Ok(())
        }
        fn next(&mut self) -> Result<Option<Value>> {
            if let Some(due) = self.due.pop_front() {
                return Ok(Some(due));
            }
            let mut event = self.says.pop_front().context(ENDED)?;
            if event["id"] == "ask" {
                event["id"] = self.prompt.clone();
            }
            Ok(Some(event))
        }
    }

    #[derive(Default)]
    struct User {
        heard: RefCell<Vec<String>>,
        /// Stops it when that many things were heard.
        patience: Cell<Option<usize>>,
        /// Says this while a tool is at work.
        adds: Cell<Option<&'static str>>,
        /// Whether the first tool is the last.
        last: bool,
    }

    impl User {
        fn all(&self) -> String {
            self.heard.borrow().join(", ")
        }
    }

    impl Host for User {
        fn stopped(&self) -> bool {
            self.patience
                .get()
                .is_some_and(|most| self.heard.borrow().len() >= most)
        }
        fn hear(&self, news: News) {
            self.heard.borrow_mut().push(match news {
                News::Asked => "asked".into(),
                News::Text(text) => text.into(),
                News::Whole(calls) => format!("whole {calls}"),
                News::Broken => "broken".into(),
                News::Taken => "taken".into(),
                News::Cut => "cut".into(),
                News::Shortening => "shortening".into(),
                News::Full => "full".into(),
            });
        }
        fn call(&self, call: Call, _: &mut dyn FnMut() -> bool) -> Result<Answer> {
            ensure!(call.name == "place", "There is no tool {}", call.name);
            Ok(Answer {
                text: call.given["what"].to_string(),
                picture: None,
            })
        }
        fn refused(&self, name: &str, why: &str) {
            self.heard.borrow_mut().push(format!("{name}: {why}"));
        }
        fn more(&self) -> Option<(String, Vec<String>)> {
            let text = self.adds.take()?;
            Some((text.into(), vec!["QUJD".into()]))
        }
        fn over(&self) -> bool {
            self.last && self.heard.borrow().iter().any(|one| one == "whole true")
        }
        fn settled(&self) {
            self.heard.borrow_mut().push("settled".into());
        }
    }

    /// What pi was told, without the commands that opened the conversation.
    fn run(user: &impl Host, says: Vec<Value>) -> (Result<bool>, Vec<Value>, Left) {
        run_with(user, says, true)
    }

    fn run_with(
        user: &impl Host,
        says: Vec<Value>,
        bridge: bool,
    ) -> (Result<bool>, Vec<Value>, Left) {
        let model = Model::of_pi(
            &json!({"provider": "far", "id": "team/fake", "name": "Fake"}),
            Some("Far"),
        )
        .unwrap();
        let mut script = Script {
            says: says.into(),
            told: Vec::new(),
            due: VecDeque::new(),
            prompt: Value::Null,
            bridge,
        };
        let request = Request {
            model: &model,
            file: Path::new("talks/one.jsonl"),
            rules: "Be kind.",
            tools: &[json!({"name": "place"})],
            text: "add a title",
            pictures: &[],
            think: true,
        };
        let mut left = Left::Untouched;
        let done = converse(&mut script, &request, user, &mut left);
        let begun = script.told.iter().position(|one| one["type"] == "prompt");
        let rest = script.told.split_off(begun.unwrap_or(0));
        (done, rest, left)
    }

    fn dialog(id: &str, title: &str, text: String) -> Value {
        json!({"type": "extension_ui_request", "id": id, "method": "input", "title": title, "placeholder": text})
    }

    /// pi asks for the rules and takes the request.
    fn begins() -> Vec<Value> {
        vec![dialog("d0", REQUEST, String::new()), accepted()]
    }

    fn accepted() -> Value {
        json!({"id": "ask", "type": "response", "success": true, "data": {"disposition": "started"}})
    }

    fn calls(name: &str) -> Value {
        let call = json!({"id": "c1", "name": name, "given": {"what": "Hello"}});
        dialog("d1", CALL, call.to_string())
    }

    /// A call has come to its end. pi tells this of those it refuses too.
    fn called(name: &str, error: Option<&str>) -> Value {
        json!({"type": "tool_execution_end", "toolCallId": "c1", "toolName": name,
            "result": {"content": [{"type": "text", "text": error.unwrap_or("Done")}]},
            "isError": error.is_some()})
    }

    fn whole(content: Value) -> Value {
        json!({"type": "message_end", "message": {"role": "assistant", "content": content, "stopReason": "stop"}})
    }

    fn broken(why: &str) -> Value {
        json!({"type": "message_end", "message": {"role": "assistant", "content": [],
            "stopReason": "error", "errorMessage": why}})
    }

    fn settled() -> Value {
        json!({"type": "agent_settled", "aborted": false})
    }

    fn after(mut first: Vec<Value>, then: Vec<Value>) -> Vec<Value> {
        first.extend(then);
        first
    }

    fn value(reply: &Value) -> Value {
        serde_json::from_str(reply["value"].as_str().unwrap()).unwrap()
    }

    #[test]
    fn a_tool_is_run_here_and_its_answer_goes_back() {
        let user = User::default();
        let text = json!({"type": "text_delta", "delta": "Done."});
        let says = after(
            begins(),
            vec![
                json!({"type": "turn_start"}),
                whole(json!([{"type": "toolCall", "name": "place"}])),
                calls("place"),
                json!({"type": "extension_ui_request", "id": "d2", "method": "confirm", "title": "Really?"}),
                json!({"type": "extension_ui_request", "id": "d3", "method": "notify", "message": "Hello"}),
                json!({"type": "turn_start"}),
                json!({"type": "message_update", "assistantMessageEvent": text}),
                whole(json!([{"type": "text", "text": "Done."}])),
                settled(),
            ],
        );
        let (done, told, left) = run(&user, says);
        done.unwrap();
        assert_eq!(left, Left::Ready);
        assert_eq!(
            user.all(),
            "asked, whole true, asked, Done., whole false, settled"
        );
        assert_eq!(told[0]["message"], "add a title");
        assert_eq!(
            value(&told[1]),
            json!({"rules": "Be kind.", "tools": [{"name": "place"}]})
        );
        assert_eq!(told[2]["id"], "d1");
        assert_eq!(value(&told[2])["text"], "\"Hello\"");
        // Nobody is there for a dialog of its own, and a note wants no answer.
        assert_eq!(
            (&told[3]["id"], &told[3]["cancelled"]),
            (&json!("d2"), &json!(true))
        );
        assert_eq!(told.len(), 4);
    }

    fn told_by_the_user(text: &str) -> Value {
        json!({"type": "message_end", "message": {"role": "user", "content": [{"type": "text", "text": text}]}})
    }

    #[test]
    fn what_the_user_says_meanwhile_is_told_before_the_next_step() {
        let user = User::default();
        user.adds.set(Some("louder"));
        let turn = || json!({"type": "turn_start"});
        let work = || {
            vec![
                told_by_the_user("add a title"),
                turn(),
                whole(json!([{"type": "toolCall", "name": "place"}])),
                calls("place"),
                called("place", None),
                turn(),
            ]
        };
        let mut says = after(begins(), work());
        says.extend([
            told_by_the_user("louder"),
            whole(json!([{"type": "text", "text": "Done."}])),
            settled(),
        ]);
        let (done, told, _) = run(&user, says);
        assert!(done.unwrap());
        // pi has it before the answer of the tool, after which it asks the model again.
        assert_eq!(
            (&told[2]["type"], &told[2]["message"]),
            (&json!("steer"), &json!("louder"))
        );
        assert_eq!(value(&told[3])["text"], "\"Hello\"");
        assert_eq!(
            user.all(),
            "asked, whole true, asked, taken, whole false, settled"
        );

        // Stopped before the model has it, pi forgets it: it would begin another run with it.
        let user = User::default();
        user.adds.set(Some("louder"));
        user.patience.set(Some(3));
        let (done, told, _) = run(&user, after(after(begins(), work()), vec![settled()]));
        assert!(!done.unwrap());
        let kinds: Vec<_> = told.iter().filter_map(|one| one["type"].as_str()).collect();
        assert_eq!(kinds[kinds.len() - 2..], ["clear_queue", "abort"]);
    }

    #[test]
    fn a_request_ends_with_its_last_tool() {
        let user = User {
            last: true,
            ..User::default()
        };
        user.adds.set(Some("louder"));
        let work = || {
            vec![
                json!({"type": "turn_start"}),
                whole(json!([{"type": "toolCall", "name": "place"}])),
                calls("place"),
            ]
        };
        let (done, told, left) = run(&user, after(after(begins(), work()), vec![settled()]));
        assert!(!done.unwrap());
        assert_eq!(left, Left::Ready);
        assert_eq!(value(&told[2])["last"], true);
        // What the user says now is for the time after that.
        assert_eq!(told.len(), 3);
        assert_eq!(user.adds.get(), Some("louder"));

        // A pi that asks the model once more is stopped.
        user.heard.borrow_mut().clear();
        let more = vec![json!({"type": "turn_start"}), settled()];
        let (done, told, left) = run(&user, after(after(begins(), work()), more));
        assert!(!done.unwrap());
        assert_eq!((left, &told[3]["type"]), (Left::Ready, &json!("abort")));
    }

    #[test]
    fn an_answer_that_came_to_the_limit_of_the_model_is_never_silent() {
        let user = User::default();
        let cut =
            json!({"type": "extension_ui_request", "id": "n1", "method": "notify", "message": CUT});
        let says = vec![
            cut,
            whole(json!([{"type": "text", "text": "Verse o"}])),
            settled(),
        ];
        assert!(run(&user, after(begins(), says)).0.unwrap());
        assert_eq!(user.all(), "cut, whole false, settled");

        // pi does not run a call that broke off, and asks for it again.
        let mut call = whole(json!([{"type": "toolCall", "name": "place"}]));
        call["message"]["stopReason"] = json!("length");
        let again = || {
            [
                call.clone(),
                called("place", Some("The arguments may be truncated")),
            ]
        };
        let mut says = after(begins(), (0..WRONG).flat_map(|_| again()).collect());
        says.push(settled());
        let why = run(&User::default(), says).0.unwrap_err().to_string();
        assert!(why.starts_with("Fake · Far comes to its limit"), "{why}");
    }

    #[test]
    fn an_answer_stays_whatever_becomes_of_the_summary_after_it() {
        let shortens = || json!({"type": "compaction_start", "reason": "threshold"});
        let answer = || whole(json!([{"type": "text", "text": "Done."}]));
        let user = User::default();
        // pi dies meanwhile, and is used again by nobody.
        let (done, _, left) = run(&user, after(begins(), vec![answer(), shortens()]));
        assert!(done.unwrap());
        assert_eq!(left, Left::AtWork);
        assert_eq!(user.all(), "whole false, shortening");
        let failed = json!({"type": "compaction_end", "reason": "threshold", "errorMessage": "Summarization failed"});
        let user = User::default();
        let says = vec![answer(), shortens(), failed.clone(), settled()];
        assert!(run(&user, after(begins(), says)).0.unwrap());
        assert_eq!(user.all(), "whole false, shortening, full, settled");

        // Without an answer the user learns why there is none.
        let says = vec![broken("too many tokens"), shortens(), failed, settled()];
        let (done, _, left) = run(&User::default(), after(begins(), says));
        assert_eq!(
            done.unwrap_err().to_string(),
            "Fake · Far: Summarization failed"
        );
        assert_eq!(left, Left::Ready);
        let (done, _, _) = run(&User::default(), after(begins(), vec![shortens()]));
        assert_eq!(done.unwrap_err().to_string(), ENDED);
    }

    #[test]
    fn a_stop_ends_the_summary_that_begins_after_it() {
        let user = User::default();
        user.patience.set(Some(1));
        let says = vec![
            json!({"type": "turn_start"}),
            called("place", None),
            json!({"type": "compaction_start", "reason": "threshold"}),
            settled(),
        ];
        let (done, told, left) = run(&user, after(begins(), says));
        assert!(!done.unwrap());
        let aborts = told.iter().filter(|one| one["type"] == "abort").count();
        assert_eq!((aborts, left), (2, Left::Ready));
    }

    #[test]
    fn a_line_that_is_no_text_does_not_end_the_reading() {
        let mut lines = Vec::new();
        each_line(&b"one\n\n  \n\xff two \xfe\r\nthree"[..], |line| {
            lines.push(line.to_owned())
        });
        assert_eq!(lines, ["one", "\u{fffd} two \u{fffd}", "three"]);
    }

    #[test]
    fn pi_takes_every_tool_there_is() {
        for tool in super::super::agent::every_tool() {
            assert_eq!(tool["inputSchema"]["type"], "object", "{tool}");
        }
    }

    #[test]
    fn what_a_provider_refuses_is_told_unless_another_try_succeeds() {
        let run = |says| run(&User::default(), after(begins(), says));
        let (why, _, left) = run(vec![broken("Invalid API key"), settled()]);
        assert_eq!(why.unwrap_err().to_string(), "Fake · Far: Invalid API key");
        assert_eq!(left, Left::Ready);
        let again = vec![
            broken("overloaded"),
            whole(json!([{"type": "text", "text": "Hello"}])),
            settled(),
        ];
        run(again).0.unwrap();
        let empty = run(vec![whole(json!([])), settled()]).0;
        assert!(empty.unwrap_err().to_string().contains("no answer"));
    }

    #[test]
    fn of_what_a_provider_answers_the_sentence_is_told() {
        let nested = json!({"error": {"code": 400, "message": "API key not valid."}}).to_string();
        let nested = json!({"error": {"code": 400, "message": nested}}).to_string();
        for (told, sentence) in [
            (
                r#"400: {"message":"This model is not available in your plan"}"#,
                "This model is not available in your plan",
            ),
            (
                r#"401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}"#,
                "invalid x-api-key",
            ),
            (
                r#"far API error (429): {"error":"Too many requests"}"#,
                "Too many requests",
            ),
            (nested.as_str(), "API key not valid."),
            (
                r#"[{"error":{"code":404,"message":"No such model"}}]"#,
                "No such model",
            ),
            (r#"404: {"detail":"Not Found"}"#, NOWHERE),
            ("404 404 page not found", NOWHERE),
            ("404 status code (no body)", NOWHERE),
            ("404: <html>Nothing here</html>", NOWHERE),
            ("401 Incorrect API key", "Incorrect API key"),
            ("Connection error.", "Connection error."),
            // Without a sentence the status is all there is.
            ("503 status code (no body)", "503"),
            (r#"400: {"code": 7}"#, "400"),
            ("502: <html>Bad Gateway</html>", "502"),
        ] {
            assert_eq!(reason(told), sentence, "{told}");
        }
    }

    #[test]
    fn a_model_that_goes_in_circles_is_ended() {
        let wrong = || {
            vec![
                calls("nothing"),
                called("nothing", Some("There is no tool")),
            ]
        };
        let circle = |rounds: usize| (0..rounds).flat_map(|_| wrong()).collect::<Vec<_>>();
        let mut says = after(begins(), circle(WRONG));
        says.extend([calls("place"), settled()]);
        let (done, told, _) = run(&User::default(), says);
        assert!(done.unwrap_err().to_string().contains("could not do this"));
        assert_eq!(told[WRONG + 2]["type"], "abort");
        // What it still asks for is not done.
        assert_eq!(told[WRONG + 3]["cancelled"], true);

        // One that succeeds is a step forward.
        let mut says = after(begins(), circle(WRONG - 1));
        says.extend([calls("place"), called("place", None)]);
        says.extend(circle(WRONG - 1));
        says.extend([whole(json!([{"type": "text", "text": "Well."}])), settled()]);
        run(&User::default(), says).0.unwrap();

        let mut says = after(begins(), vec![json!({"type": "turn_start"}); TURNS + 1]);
        says.push(settled());
        let done = run(&User::default(), says).0;
        assert!(done.unwrap_err().to_string().contains("after 30 steps"));
    }

    #[test]
    fn calls_that_pi_refuses_are_shown_and_counted_too() {
        let user = User::default();
        let refused = called("bash", Some("Tool bash not found"));
        let mut says = after(begins(), vec![refused; WRONG]);
        says.push(settled());
        let (done, told, _) = run(&user, says);
        assert!(done.unwrap_err().to_string().contains("could not do this"));
        assert_eq!(told[2]["type"], "abort");
        assert_eq!(
            user.heard.borrow()[..WRONG],
            vec!["bash: Tool bash not found"; WRONG]
        );
    }

    #[test]
    fn a_user_who_stops_it_hears_of_no_error() {
        let user = User::default();
        user.patience.set(Some(1));
        let turn = json!({"type": "turn_start"});
        let says = after(begins(), vec![turn, broken("aborted"), settled()]);
        let (done, told, left) = run(&user, says);
        done.unwrap();
        assert_eq!(told[2]["type"], "abort");
        assert_eq!(left, Left::Ready);

        // Stopped before anything was asked: nothing is.
        user.patience.set(Some(0));
        let (done, told, left) = run(&user, Vec::new());
        done.unwrap();
        assert!(told.iter().all(|one| one["type"] != "prompt"));
        assert_eq!(left, Left::Ready);

        /// Loses patience as soon as pi has the request.
        struct Hasty(Cell<usize>);
        impl Host for Hasty {
            fn stopped(&self) -> bool {
                self.0.set(self.0.get() + 1);
                self.0.get() > 1
            }
            fn hear(&self, _: News) {}
            fn call(&self, _: Call, _: &mut dyn FnMut() -> bool) -> Result<Answer> {
                bail!("not now")
            }
        }
        let handled = json!({"id": "ask", "type": "response", "success": true,
            "data": {"disposition": "handled"}});
        let says = vec![dialog("d0", REQUEST, String::new()), handled];
        let (done, told, left) = run(&Hasty(Cell::new(0)), says);
        done.unwrap();
        // The bridge gets no rules, and so it sends nothing.
        assert_eq!(told[1]["type"], "abort");
        assert_eq!(told[2]["cancelled"], true);
        assert_eq!(left, Left::Ready);
    }

    #[test]
    fn a_process_that_ends_is_used_again_by_nobody() {
        let ended = |says| {
            let (done, _, left) = run(&User::default(), says);
            assert_eq!(done.unwrap_err().to_string(), ENDED);
            left
        };
        // Until pi has the rules, no provider was asked: another process can have the request.
        assert_eq!(ended(Vec::new()), Left::Untouched);
        assert_eq!(ended(vec![begins().remove(0)]), Left::AtWork);
        assert_eq!(ended(begins()), Left::AtWork);
        // Whoever asks again after this must know that something was done.
        let mut says = begins();
        says.push(calls("place"));
        assert_eq!(ended(says), Left::Used);
        let mut says = begins();
        says.push(calls("bash"));
        assert_eq!(ended(says), Left::AtWork);
    }

    #[test]
    fn no_request_goes_out_without_our_rules() {
        // A pi that lost the bridge is not even given one, and another process can have it.
        let (done, told, left) = run_with(&User::default(), Vec::new(), false);
        assert!(done.unwrap_err().to_string().contains("pi-bridge.mjs"));
        assert!(told.iter().all(|one| one["type"] != "prompt"));
        assert_eq!(left, Left::Untouched);
        // One that goes on without asking is stopped and not used again.
        let (done, told, _) = run(&User::default(), vec![accepted(), settled()]);
        assert!(done.unwrap_err().to_string().contains("pi-bridge.mjs"));
        assert_eq!(told[1]["type"], "abort");
    }

    #[test]
    fn a_long_conversation_leaves_room_for_the_reply() {
        let told = json!({"providers": {"own": {"models": [{"id": "team/quiet"}, {"id": "small", "contextWindow": 16_384}]}}});
        let card = |provider: &str, id: &str, context: u64| json!({"provider": provider, "id": id, "contextWindow": context});
        let made = settings(
            &[
                card("own", "small", 16_384),
                card("far", "middle", 32_768),
                card("far", "large", 200_000),
                // pi's guess.
                card("own", "team/quiet", 128_000),
            ],
            &told,
        );
        assert_eq!(made["cacheWarming"], "off");
        let sizes = &made["compaction"]["modelOverrides"];
        for (model, reserve, keep) in [
            ("own/small", 6144, 1024),
            ("far/middle", 8192, 2048),
            ("far/large", 16_384, 12_500),
            ("own/team/quiet", 16_384, 1024),
        ] {
            let size = json!({"reserveTokens": reserve, "keepRecentTokens": keep});
            assert_eq!(sizes[model], size, "{model}");
        }
    }

    #[test]
    fn of_what_pi_wrote_before_it_ended_the_reason_is_told() {
        let node = "node:fs:1350\n  const result = binding.mkdir(\n         ^\n\nError: EEXIST: file \
            already exists, mkdir 'x'\n    at mkdirSync (node:fs:1350:26) {\n  code: 'EEXIST'\n}\n\nNode.js v24.15.0";
        let bun = "260321 |   mkdirSync9(trustDir);\n                 ^\nEEXIST: file already exists, mkdir 'x'\n \
            syscall: \"mkdir\",\n      at main (pi.exe:298046:50)\n\nBun v1.4.4 (Windows x64)";
        let missing =
            "Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'x' imported from y\n    at z";
        let bridge = "Warning: No models available.\nError: Failed to load extension \"b\": denied\n\
            Hint: Start without extensions using \"pi -ne\".";
        for (wrote, why) in [
            (node, Some("EEXIST: file already exists, mkdir 'x'")),
            (bun, Some("EEXIST: file already exists, mkdir 'x'")),
            (missing, Some("Cannot find package 'x' imported from y")),
            (bridge, Some("Failed to load extension \"b\": denied")),
            (
                "SyntaxError: Unexpected end of input\n    at a\n\nNode.js v24.15.0",
                Some("SyntaxError: Unexpected end of input"),
            ),
            ("Out of memory\n    at a\nBun v1.4.4", Some("Out of memory")),
            ("Node.js v24.15.0", None),
            ("", None),
        ] {
            let lines = wrote.lines().filter(|line| !line.is_empty());
            assert_eq!(telling(lines), why);
        }
    }

    #[test]
    fn what_ended_services_left_goes_and_that_of_others_stays() {
        let home = env::temp_dir().join(format!("acemusic-pi-{}", uuid::Uuid::new_v4().simple()));
        let one = || TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = |one: &TcpListener| one.local_addr().unwrap().port();
        let (serves, ended) = (one(), one());
        let (alive, gone) = (port(&serves), port(&ended));
        drop(ended);
        let names = [
            alive.to_string(),
            gone.to_string(),
            "1".into(),
            "notes".into(),
        ];
        for name in &names {
            fs::create_dir_all(home.join(name).join("talks")).unwrap();
        }
        sweep(&home, 1);
        let left = names.map(|name| home.join(name).is_dir());
        fs::remove_dir_all(&home).unwrap();
        assert_eq!(left, [true, false, true, true]);
    }

    #[test]
    fn what_was_left_over_is_not_taken_for_an_answer() {
        let mut script = Script {
            says: [
                json!({"type": "response", "id": "acemusic-old", "success": false}),
                json!({"type": "message_end", "message": {"role": "assistant"}}),
                calls("place"),
                accepted(),
            ]
            .into(),
            told: Vec::new(),
            due: VecDeque::new(),
            prompt: Value::Null,
            bridge: true,
        };
        let reply = ask(&mut script, json!({"type": "prompt"})).unwrap();
        assert_eq!(reply["data"]["disposition"], "started");
        assert_eq!(script.told[1]["cancelled"], true);
    }

    #[test]
    fn pi_sees_no_key_that_was_not_entered_here() {
        // The variables of pi's documentation (providers.md).
        for name in "ANTHROPIC_API_KEY ANT_LING_API_KEY OPENAI_API_KEY DEEPSEEK_API_KEY NVIDIA_API_KEY GEMINI_API_KEY \
            COPILOT_GITHUB_TOKEN MISTRAL_API_KEY GROQ_API_KEY CEREBRAS_API_KEY XAI_API_KEY OPENROUTER_API_KEY \
            AI_GATEWAY_API_KEY ZAI_API_KEY ZAI_CODING_CN_API_KEY OPENCODE_API_KEY RADIUS_API_KEY TYPESAFE_API_KEY \
            HF_TOKEN FIREWORKS_API_KEY TOGETHER_API_KEY BASETEN_API_KEY KIMI_API_KEY META_API_KEY MINIMAX_API_KEY \
            MINIMAX_CN_API_KEY MOONSHOT_API_KEY QWEN_TOKEN_PLAN_TEAM_API_KEY QWEN_TOKEN_PLAN_TEAM_CN_API_KEY \
            QWEN_TOKEN_PLAN_INDIVIDUAL_API_KEY QWEN_TOKEN_PLAN_INDIVIDUAL_CN_API_KEY XIAOMI_API_KEY \
            XIAOMI_TOKEN_PLAN_CN_API_KEY XIAOMI_TOKEN_PLAN_AMS_API_KEY XIAOMI_TOKEN_PLAN_SGP_API_KEY \
            ANTHROPIC_OAUTH_TOKEN ANTHROPIC_AUTH_TOKEN ANTHROPIC_FEDERATION_RULE_ID ANTHROPIC_ORGANIZATION_ID \
            ANTHROPIC_IDENTITY_TOKEN_FILE ANTHROPIC_SERVICE_ACCOUNT_ID ANTHROPIC_WORKSPACE_ID ANTHROPIC_BASE_URL \
            AZURE_OPENAI_API_KEY AZURE_OPENAI_BASE_URL AZURE_OPENAI_RESOURCE_NAME AZURE_OPENAI_DEPLOYMENT_NAME_MAP \
            AZURE_OPENAI_API_VERSION AWS_PROFILE AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN \
            AWS_BEARER_TOKEN_BEDROCK AWS_REGION AWS_DEFAULT_REGION AWS_CONTAINER_CREDENTIALS_RELATIVE_URI \
            AWS_WEB_IDENTITY_TOKEN_FILE CLOUDFLARE_API_KEY CLOUDFLARE_ACCOUNT_ID CLOUDFLARE_GATEWAY_ID \
            GOOGLE_CLOUD_API_KEY GOOGLE_CLOUD_PROJECT GCLOUD_PROJECT GOOGLE_CLOUD_LOCATION \
            GOOGLE_APPLICATION_CREDENTIALS PI_CODING_AGENT_DIR OpenAI_Api_Key"
            .split_whitespace()
        {
            assert!(foreign(name), "{name}");
        }
        for name in ["PATH", "HOME", "HTTPS_PROXY", "NODE_EXTRA_CA_CERTS", "TEMP"] {
            assert!(!foreign(name), "{name}");
        }
    }
}
