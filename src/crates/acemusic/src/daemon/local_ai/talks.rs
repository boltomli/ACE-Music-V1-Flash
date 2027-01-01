//! The conversations with the assistant, on the disk beside the song library. Each has a folder
//! with `talk.json`, and beside it the same conversation as pi keeps it when an online model took
//! part, and the pictures the user added. One service owns the library, so nobody else writes them. A file that cannot be read is
//! passed over and stays as it is.
use super::history;
use crate::daemon::{
    agent::{Progress, Sight},
    new_id, pi,
    store::write_atomic,
    valid_id,
};
use acemusic::language::{Call, Message};
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, MutexGuard,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

/// The conversations in the list, the newest first. Older ones stay on the disk.
const LISTED: usize = 300;
/// How many stay in memory while nothing happens in them.
const OPEN: usize = 12;
/// The longest file that is read, in bytes.
const LONGEST: u64 = 64 * 1024 * 1024;
/// How long a title made of the first message is, in letters.
const TITLE: usize = 48;
const FILE: &str = "talk.json";
/// The revision of a conversation that was removed.
const GONE: u64 = u64::MAX;
const MISSING: &str = "This conversation is not there any more";
/// The answer of a tool until it has one. It stays when the program ends meanwhile.
const UNFINISHED: &str =
    "The program ended while this was at work. Look whether it was done before you do it again.";

fn since_1970() -> Duration {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
}

fn now() -> u64 {
    since_1970().as_secs()
}

/// Something the user said that has not reached the model yet.
#[derive(Clone, Debug, Default, PartialEq)]
pub(super) struct Said {
    pub text: String,
    /// The songs that go with it: `{"id", "title"}`.
    pub songs: Vec<Value>,
    /// The names of the skills it is to be done with.
    pub skills: Vec<String>,
    /// The pictures that go with it: `{"title", "file"}`, in the folder of the conversation.
    pub pictures: Vec<Value>,
    pub sight: Sight,
}

impl Said {
    fn shown(&self) -> Value {
        let mut message = json!({"role": "user", "text": self.text, "at": now()});
        if !self.songs.is_empty() {
            message["songs"] = json!(self.songs);
        }
        if !self.pictures.is_empty() {
            message["pictures"] = json!(self.pictures);
        }
        if !self.skills.is_empty() {
            message["skills"] = json!(self.skills);
        }
        message
    }

    /// The same for the model, which needs the ids.
    pub fn told(&self) -> String {
        let mut text = self.text.clone();
        for song in &self.songs {
            let part = |name: &str| song[name].as_str().unwrap_or_default();
            text += &format!("\nAttached song: {} (id {})", part("title"), part("id"));
        }
        for picture in &self.pictures {
            let part = |name: &str| picture[name].as_str().unwrap_or_default();
            let id = picture_id(part("file")).unwrap_or_default();
            text += &format!("\nAttached picture: {} (id {})", part("title"), &id[..8]);
        }
        for skill in &self.skills {
            text += &format!(
                "\nChosen skill: {skill}. Read it with read_skill before you begin, and follow it."
            );
        }
        text
    }

    /// The files of its pictures.
    pub fn files(&self) -> impl Iterator<Item = &str> {
        self.pictures.iter().filter_map(|one| one["file"].as_str())
    }

    fn message(&self) -> Message {
        Message {
            attached: self.files().map(String::from).collect(),
            ..Message::new("user", self.told())
        }
    }

    fn kept(&self) -> Value {
        json!({"text": self.text, "songs": self.songs, "pictures": self.pictures, "skills": self.skills, "sight": sight(&self.sight)})
    }

    fn read(value: &Value) -> Self {
        Self {
            text: value["text"].as_str().unwrap_or_default().into(),
            songs: value["songs"].as_array().cloned().unwrap_or_default(),
            skills: value["skills"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|one| one.as_str().map(String::from))
                .collect(),
            pictures: value["pictures"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|one| one["file"].as_str().is_some_and(is_picture))
                .cloned()
                .collect(),
            sight: Sight::read(&value["sight"]),
        }
    }
}

fn sight(sight: &Sight) -> Value {
    json!({"project": sight.project, "at": sight.at, "selected": sight.selected, "song": sight.song})
}

/// The conversation as pi keeps it.
#[derive(Clone, Debug, PartialEq)]
pub(super) struct Session {
    /// The name of its file.
    pub file: String,
    /// How many of our messages are in it. Nothing while pi is at work, or when it ended there:
    /// then nobody knows, and another file takes its place.
    pub seen: Option<usize>,
    /// The tokens of the model it was last used with. Nothing when it did not fit there.
    pub window: Option<u64>,
}

#[derive(Default)]
pub(super) struct Talk {
    pub title: String,
    /// What a model is told of the conversation, without the rules. A call and its answer are
    /// written down together.
    pub messages: Vec<Message>,
    /// What the user sees.
    pub shown: Vec<Value>,
    pub draft: String,
    /// `waiting`, `thinking`, `writing`, `working`, `asking`, `shortening` or `leaving`; nothing
    /// while it is the user's turn.
    pub state: &'static str,
    pub progress: Option<Progress>,
    /// The question to the user, with its number as `ask`, and the answer.
    pub asking: Option<Value>,
    pub agreed: Option<bool>,
    pub queued: Vec<Said>,
    /// How many tools have promised word of work that goes on.
    pub later: usize,
    /// Such words, until the present turn is over.
    words: Vec<String>,
    pub error: Option<String>,
    /// What the user had open when they last said something.
    pub sight: Sight,
    pub session: Option<Session>,
    /// Whether pi has the present turn to its end.
    pub settled: bool,
    /// The music model the service begins anew for.
    pub leaving: Option<Value>,
    pub stop: Arc<AtomicBool>,
    pub revision: u64,
    /// The revision that `shown` last changed with.
    told: u64,
    /// The last change, in seconds since 1970.
    changed: u64,
    /// The message of the reply the model is at, which its calls belong to.
    reply: Option<usize>,
    used: Option<Instant>,
}

impl Talk {
    pub fn new() -> Self {
        Self {
            // Later than any revision a page may still have of this conversation.
            revision: since_1970().as_millis() as u64,
            used: Some(Instant::now()),
            ..Self::default()
        }
    }

    /// The next turn begins, with what the user said.
    pub fn start(&mut self) -> Arc<AtomicBool> {
        self.stop = Arc::default();
        self.state = "thinking";
        (self.error, self.asking, self.agreed) = (None, None, None);
        (self.settled, self.reply) = (false, None);
        // Models want to see again what they thought only while they use tools.
        for message in &mut self.messages {
            message.thought.clear();
        }
        self.take_words();
        self.take_up(self.queued.len());
        self.stop.clone()
    }

    /// The first `count` of what waited are said now.
    pub fn take_up(&mut self, count: usize) {
        let count = count.min(self.queued.len());
        for said in self.queued.drain(..count).collect::<Vec<_>>() {
            if self.title.is_empty() {
                self.title = title(&said.text);
            }
            self.shown.push(said.shown());
            self.messages.push(said.message());
            self.sight = said.sight.after(&self.sight);
        }
    }

    /// Write down what the program has said.
    fn take_words(&mut self) {
        for word in std::mem::take(&mut self.words) {
            self.messages.push(Message::new("user", from_us(&word)));
            self.note("later", json!({"text": word}));
        }
    }

    /// The next turn begins when somebody has said something. After a stop only the user begins
    /// one, and what the program said is just written down.
    fn next(&mut self) -> Option<Arc<AtomicBool>> {
        let stopped = self.stop.load(Ordering::Acquire);
        if !self.queued.is_empty() || !stopped && !self.words.is_empty() {
            return Some(self.start());
        }
        self.take_words();
        None
    }

    /// Work that went on after its tool is over, with a word or without. A turn begins with it
    /// unless one is at work, which is told when it ends.
    pub fn over(&mut self, word: Option<String>) -> Option<Arc<AtomicBool>> {
        self.later = self.later.saturating_sub(1);
        self.words.extend(word);
        if self.state.is_empty() {
            return self.next();
        }
        None
    }

    /// The model has said this. Calls may follow.
    pub fn replied(&mut self, text: &str, thought: &str) {
        self.reply = None;
        let text = text.trim();
        if text.is_empty() && thought.is_empty() {
            return;
        }
        if !text.is_empty() {
            self.shown
                .push(json!({"role": "assistant", "text": text, "at": now()}));
        }
        self.reply = Some(self.messages.len());
        self.messages.push(Message {
            thought: thought.into(),
            ..Message::new("assistant", text)
        });
    }

    /// A tool begins its work.
    pub fn called(&mut self, call: &Call, mut step: Value) {
        let at = self.reply.unwrap_or_else(|| {
            self.messages.push(Message::new("assistant", ""));
            self.messages.len() - 1
        });
        self.reply = Some(at);
        self.messages[at].calls.push(call.clone());
        self.messages.push(Message {
            answers: Some((call.id.clone(), call.name.clone())),
            ..Message::new("tool", UNFINISHED)
        });
        step["state"] = json!("working");
        self.shown.push(step);
        self.state = "working";
    }

    /// The step that is at work, as the user sees it.
    pub fn step(&mut self) -> Option<&mut Value> {
        self.shown
            .last_mut()
            .filter(|one| one["state"] == "working")
    }

    /// The tool that was called last has told this.
    pub fn answered(&mut self, text: String) {
        self.progress = None;
        if let Some(answer) = self.messages.last_mut().filter(|one| one.role == "tool") {
            answer.text = text;
        }
    }

    /// Tell the user something that nobody said.
    pub fn note(&mut self, kind: &str, more: Value) {
        let mut note = json!({"role": "note", "kind": kind});
        for (name, value) in more.as_object().into_iter().flatten() {
            if !value.is_null() {
                note[name] = value.clone();
            }
        }
        self.shown.push(note);
    }

    /// The user wants no more of it. What waited is not said any more, and given back.
    pub fn end(&mut self) -> Vec<Said> {
        self.stop.store(true, Ordering::Release);
        if self.leaving.take().is_some() && self.state == "leaving" {
            self.state = "";
            self.take_words();
        }
        std::mem::take(&mut self.queued)
    }

    /// The service ended in the middle of a turn. It does not go on by itself: a song could be
    /// ordered twice.
    fn interrupted(&mut self) {
        for step in &mut self.shown {
            if step["state"] == "working" {
                step["state"] = json!("failed");
            }
        }
        self.note("interrupted", Value::Null);
        self.take_up(self.queued.len());
    }

    /// The turn is over: `Ok(true)` when the model came to its end. The next one begins when
    /// something was said meanwhile.
    pub fn finish(&mut self, done: Result<bool>, closing: bool) -> Option<Arc<AtomicBool>> {
        let draft = std::mem::take(&mut self.draft);
        let whole = self.messages.len();
        // What was said until the user stopped it stays. pi leaves that out of what it tells the
        // model later, so it hears it once more.
        self.replied(&draft, "");
        if self.settled
            && let Some(session) = &mut self.session
        {
            session.seen = Some(match done {
                Ok(true) => self.messages.len(),
                _ => whole,
            });
        }
        (self.progress, self.asking) = (None, None);
        if self.leaving.is_some() {
            self.state = "leaving";
            return None;
        }
        self.state = "";
        if closing {
            if !self.stop.load(Ordering::Acquire) && !matches!(done, Ok(true)) {
                self.interrupted();
            }
            return None;
        }
        self.error = done.err().map(|error| format!("{error:#}"));
        self.next()
    }

    fn kept(&self) -> Value {
        json!({"version": 1, "title": self.title, "changed": self.changed,
            "working": !self.state.is_empty() && self.state != "leaving", "leaving": self.leaving,
            "error": self.error, "sight": sight(&self.sight),
            "queued": self.queued.iter().map(Said::kept).collect::<Vec<_>>(),
            "words": self.words,
            "pi": self.session.as_ref()
                .map(|one| json!({"file": one.file, "seen": one.seen, "window": one.window})),
            "shown": self.shown,
            "messages": self.messages.iter().map(history::kept).collect::<Vec<_>>()})
    }

    fn read(mut value: Value) -> Result<Self> {
        ensure!(value["version"] == 1, "it is of another version");
        let mut list = |name: &str| match value[name].take() {
            Value::Array(list) => Ok(list),
            _ => bail!("'{name}' is missing"),
        };
        let (shown, messages, queued) = (list("shown")?, list("messages")?, list("queued")?);
        let words = list("words")?;
        let working = value["working"] == true;
        // Without a word that the turn was at its end nobody goes on.
        let leaving = Some(value["leaving"].take()).filter(|one| !one.is_null() && !working);
        let file = value["pi"]["file"].as_str().filter(|file| of_pi(file));
        let session = file.map(|file| Session {
            file: file.into(),
            seen: value["pi"]["seen"]
                .as_u64()
                .filter(|_| !working)
                .map(|seen| seen as usize),
            window: value["pi"]["window"].as_u64(),
        });
        let mut talk = Self {
            title: value["title"].as_str().unwrap_or_default().into(),
            changed: value["changed"].as_u64().unwrap_or_default(),
            error: value["error"].as_str().map(String::from),
            sight: Sight::read(&value["sight"]),
            queued: queued.iter().map(Said::read).collect(),
            words: words
                .iter()
                .filter_map(|word| word.as_str().map(String::from))
                .collect(),
            messages: messages
                .into_iter()
                .map(history::read)
                .collect::<Result<_>>()?,
            shown,
            state: if leaving.is_some() { "leaving" } else { "" },
            leaving,
            session,
            ..Self::new()
        };
        talk.told = talk.revision;
        if working {
            talk.interrupted();
        }
        if talk.state.is_empty() {
            talk.take_words();
        }
        Ok(talk)
    }

    pub fn view(&self, id: &str, since: Option<u64>) -> Value {
        if since == Some(self.revision) {
            return json!({"id": id, "revision": self.revision, "state": self.state});
        }
        let progress = self
            .progress
            .as_ref()
            .map(|one| json!({"text": one.text, "done": one.done, "total": one.total}));
        let queued: Vec<_> = self.queued.iter().map(|one| &one.text).collect();
        let mut view = json!({"id": id, "title": self.title, "revision": self.revision,
            "state": self.state, "draft": self.draft, "progress": progress, "asking": self.asking,
            "queued": queued, "later": self.later > 0, "error": self.error});
        // The clock can have been set back since the page asked last.
        if since.is_none_or(|since| since < self.told || since > self.revision) {
            view["messages"] = json!(self.shown);
        }
        view
    }

    fn head(&self) -> Head {
        Head {
            title: self.title.clone(),
            changed: self.changed,
            leaving: self.leaving.is_some(),
        }
    }
}

/// Something the model is told that nobody said.
pub(super) fn from_us(word: &str) -> String {
    format!("(From ACE Music, not from the user: {word})")
}

/// The beginning of what was said first.
fn title(text: &str) -> String {
    let line = text.trim().lines().next().unwrap_or_default().trim();
    match line.char_indices().nth(TITLE) {
        Some((end, _)) => format!("{}…", line[..end].trim_end()),
        None => line.into(),
    }
}

/// What the list shows of a conversation that is not in memory.
struct Head {
    title: String,
    changed: u64,
    leaving: bool,
}

#[derive(Default)]
struct Shelf {
    open: HashMap<String, Talk>,
    /// Those in the list. Nothing until the disk was read.
    heads: Option<HashMap<String, Head>>,
}

pub(super) struct Talks {
    root: PathBuf,
    shelf: Mutex<Shelf>,
    /// The revision of each that is on the disk. Nothing once the service has ended: then the
    /// files belong to the next one.
    written: Mutex<Option<HashMap<String, u64>>>,
}

impl Talks {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            shelf: Mutex::default(),
            written: Mutex::new(Some(HashMap::new())),
        }
    }

    pub fn folder(&self, id: &str) -> PathBuf {
        self.root.join(id)
    }

    fn shelf(&self) -> MutexGuard<'_, Shelf> {
        self.shelf.lock().unwrap()
    }

    /// The list for the page, the newest first.
    pub fn list(&self) -> Vec<Value> {
        let mut shelf = self.shelf();
        self.survey(&mut shelf);
        let Shelf { open, heads } = &*shelf;
        let mut list: Vec<_> = heads.iter().flatten().collect();
        list.sort_by_key(|(id, head)| (std::cmp::Reverse(head.changed), *id));
        list.into_iter()
            .map(|(id, head)| {
                let resting = if head.leaving { "leaving" } else { "" };
                let state = open.get(id).map_or(resting, |talk| talk.state);
                json!({"id": id, "title": head.title, "changed": head.changed, "state": state})
            })
            .collect()
    }

    /// Whether any of them waits for word from work that goes on after its tool.
    pub fn waits(&self) -> bool {
        self.shelf().open.values().any(|talk| talk.later > 0)
    }

    /// Those the service began anew for.
    pub fn leaving(&self) -> Vec<String> {
        let mut shelf = self.shelf();
        self.survey(&mut shelf);
        let heads = shelf.heads.iter().flatten();
        heads
            .filter(|(_, head)| head.leaving)
            .map(|(id, _)| id.clone())
            .collect()
    }

    /// Read once what is on the disk.
    fn survey(&self, shelf: &mut Shelf) {
        if shelf.heads.is_some() {
            return;
        }
        let mut found = Vec::new();
        for entry in fs::read_dir(&self.root).into_iter().flatten().flatten() {
            let Some(id) = entry.file_name().to_str().map(String::from) else {
                continue;
            };
            if !valid_id(&id) {
                continue;
            }
            match fs::metadata(entry.path().join(FILE)).and_then(|file| file.modified()) {
                Ok(time) => found.push((time, id)),
                // One that has just begun may have a picture and nothing else yet.
                Err(_) if shelf.open.contains_key(&id) => {}
                Err(_) => sweep(&entry.path()),
            }
        }
        found.sort();
        let mut heads = HashMap::new();
        for (_, id) in found.into_iter().rev().take(LISTED) {
            let head = match shelf.open.get(&id) {
                Some(talk) => Ok(talk.head()),
                None => read(&self.folder(&id)).map(|talk| talk.head()),
            };
            match head {
                Ok(head) => {
                    heads.insert(id, head);
                }
                Err(error) => eprintln!("Conversation {id} was passed over: {error:#}"),
            }
        }
        shelf.heads = Some(heads);
    }

    /// Begin one. It comes to the disk as soon as something is said in it.
    pub fn begin(&self) -> String {
        let id = new_id();
        self.place(&id, Talk::new());
        id
    }

    /// Put one in memory, in the place of another with this name. Only one with an id of its own
    /// is ever written.
    pub fn place(&self, id: &str, talk: Talk) {
        self.shelf().open.insert(id.into(), talk);
    }

    pub fn view(&self, id: &str, since: Option<u64>) -> Result<Value> {
        let mut shelf = self.shelf();
        Ok(self.open(&mut shelf, id)?.view(id, since))
    }

    /// Look at one that is in memory.
    pub fn look<T>(&self, id: &str, act: impl FnOnce(&Talk) -> T) -> Option<T> {
        self.shelf().open.get(id).map(act)
    }

    /// Change what is no message.
    pub fn change<T>(&self, id: &str, act: impl FnOnce(&mut Talk) -> T) -> Result<T> {
        let mut shelf = self.shelf();
        let talk = self.open(&mut shelf, id)?;
        talk.revision += 1;
        Ok(act(talk))
    }

    /// Change one, and write it to the disk.
    pub fn keep<T>(&self, id: &str, act: impl FnOnce(&mut Talk) -> T) -> Result<T> {
        let mut shelf = self.shelf();
        self.open(&mut shelf, id)?;
        Ok(self.kept(shelf, id, act))
    }

    /// `change` and `keep` for the turn that `stop` belongs to. Nothing happens when the
    /// conversation is gone or another turn has begun in it.
    pub fn at_work<T>(
        &self,
        id: &str,
        stop: &Arc<AtomicBool>,
        keep: bool,
        act: impl FnOnce(&mut Talk) -> T,
    ) -> Option<T> {
        let mut shelf = self.shelf();
        let talk = shelf.open.get_mut(id)?;
        if !Arc::ptr_eq(&talk.stop, stop) {
            return None;
        }
        if keep {
            return Some(self.kept(shelf, id, act));
        }
        talk.revision += 1;
        Some(act(talk))
    }

    fn kept<T>(
        &self,
        mut shelf: MutexGuard<'_, Shelf>,
        id: &str,
        act: impl FnOnce(&mut Talk) -> T,
    ) -> T {
        let talk = shelf.open.get_mut(id).expect("It was opened");
        talk.revision += 1;
        talk.told = talk.revision;
        talk.changed = now();
        let done = act(talk);
        if valid_id(id) {
            let (text, revision, head) = (talk.kept().to_string(), talk.revision, talk.head());
            if let Some(heads) = &mut shelf.heads {
                heads.insert(id.into(), head);
            }
            // Nobody else waits for the disk.
            drop(shelf);
            self.write(id, revision, &text);
        }
        done
    }

    fn write(&self, id: &str, revision: u64, text: &str) {
        let mut written = self.written.lock().unwrap();
        let Some(written) = written.as_mut() else {
            return;
        };
        // Another change can have overtaken this one, or the conversation is gone.
        if written.get(id).is_some_and(|before| *before >= revision) {
            return;
        }
        let folder = self.folder(id);
        let done = pi::private(&folder).and_then(|()| {
            write_atomic(&folder.join(FILE), |file| {
                Ok(file.write_all(text.as_bytes())?)
            })
        });
        match done {
            Ok(()) => {
                written.insert(id.into(), revision);
            }
            Err(error) => eprintln!("The conversation could not be saved: {error:#}"),
        }
    }

    fn open<'a>(&self, shelf: &'a mut Shelf, id: &str) -> Result<&'a mut Talk> {
        if !shelf.open.contains_key(id) {
            let folder = self.folder(id);
            ensure!(valid_id(id) && folder.join(FILE).is_file(), MISSING);
            let talk = read(&folder).context("This conversation cannot be read")?;
            if let Some(written) = self.written.lock().unwrap().as_mut() {
                ensure!(written.get(id) != Some(&GONE), MISSING);
                written.insert(id.into(), talk.revision);
                make_room(&mut shelf.open, written);
            }
            shelf.open.insert(id.into(), talk);
        }
        let talk = shelf.open.get_mut(id).context(MISSING)?;
        talk.used = Some(Instant::now());
        Ok(talk)
    }

    /// Remove one for good, and end the work in it.
    pub fn remove(&self, id: &str) -> Result<()> {
        ensure!(valid_id(id), MISSING);
        let mut shelf = self.shelf();
        if let Some(talk) = shelf.open.remove(id) {
            talk.stop.store(true, Ordering::Release);
        }
        if let Some(heads) = &mut shelf.heads {
            heads.remove(id);
        }
        // Nobody brings it back, neither with a change that is on its way nor from its file.
        if let Some(written) = self.written.lock().unwrap().as_mut() {
            written.insert(id.into(), GONE);
        }
        drop(shelf);
        let file = self.folder(id).join(FILE);
        if file.exists() {
            fs::remove_file(file)?;
        }
        self.over(id);
        Ok(())
    }

    /// The turn in it is over. When the conversation was removed meanwhile, what pi still wrote
    /// goes too.
    pub fn over(&self, id: &str) {
        let folder = self.folder(id);
        if valid_id(id) && !folder.join(FILE).exists() {
            sweep(&folder);
        }
    }

    /// Write nothing more. The next service reads the files.
    pub fn close(&self) {
        *self.written.lock().unwrap() = None;
    }
}

fn read(folder: &Path) -> Result<Talk> {
    let file = folder.join(FILE);
    ensure!(fs::metadata(&file)?.len() <= LONGEST, "it is too long");
    Talk::read(serde_json::from_slice(&fs::read(&file)?)?)
}

/// Forget those that nobody looked at for the longest time, when the disk has them as they are.
fn make_room(open: &mut HashMap<String, Talk>, written: &HashMap<String, u64>) {
    let mut resting: Vec<_> = open
        .iter()
        .filter(|(id, talk)| {
            let saved = written.get(*id).is_some_and(|saved| *saved >= talk.told);
            talk.state.is_empty() && talk.later == 0 && saved
        })
        .map(|(id, talk)| (talk.used, id.clone()))
        .collect();
    resting.sort();
    let many = resting.len().saturating_sub(OPEN - 1);
    for (_, id) in resting.into_iter().take(many) {
        open.remove(&id);
    }
}

/// Whether a file can only be a conversation as pi keeps it.
fn of_pi(name: &str) -> bool {
    let id = name.strip_prefix("pi-");
    id.and_then(|rest| rest.strip_suffix(".jsonl"))
        .is_some_and(valid_id)
}

/// The id of a picture the user added, from the name of its file.
fn picture_id(name: &str) -> Option<&str> {
    name.strip_prefix("picture-")?
        .strip_suffix(".jpg")
        .filter(|id| valid_id(id))
}

/// Whether a file can only be a picture that was added to a conversation.
pub(super) fn is_picture(name: &str) -> bool {
    picture_id(name).is_some()
}

/// Remove what is left of a conversation that is gone: pi's files and pictures. A folder with anything else in it stays.
fn sweep(folder: &Path) {
    let files: Vec<_> = fs::read_dir(folder)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .collect();
    let name = |file: &PathBuf| {
        let name = file.file_name()?.to_str()?;
        Some(of_pi(name) || is_picture(name))
    };
    if files.iter().all(|file| name(file) == Some(true)) {
        for file in &files {
            let _ = fs::remove_file(file);
        }
        let _ = fs::remove_dir(folder);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use anyhow::anyhow;

    /// A library that goes with the test.
    struct Library(PathBuf);
    impl Library {
        fn new() -> Self {
            Self(std::env::temp_dir().join(format!("acemusic-talks-{}", new_id())))
        }
        fn open(&self) -> Talks {
            Talks::new(self.0.clone())
        }
    }
    impl Drop for Library {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn say(talk: &mut Talk, text: &str) {
        talk.queued.push(Said {
            text: text.into(),
            ..Said::default()
        });
    }

    fn call() -> Call {
        Call {
            id: "c1".into(),
            name: "make_song".into(),
            given: json!({"description": "folk"}),
        }
    }

    /// Begin a conversation with a turn at work.
    fn begin(talks: &Talks, text: &str) -> (String, Arc<AtomicBool>) {
        let id = talks.begin();
        let stop = talks.keep(&id, |talk| {
            say(talk, text);
            talk.start()
        });
        (id, stop.unwrap())
    }

    fn roles(view: &Value) -> Vec<String> {
        let messages = view["messages"].as_array().unwrap().iter();
        messages
            .map(|one| {
                let kind = one["kind"].as_str().or(one["state"].as_str());
                let role = one["role"].as_str().unwrap();
                kind.map_or(role.into(), |kind| format!("{role} {kind}"))
            })
            .collect()
    }

    #[test]
    fn a_turn_that_was_cut_off_is_told_and_does_not_go_on() {
        let library = Library::new();
        let talks = library.open();
        let (id, stop) = begin(&talks, "A folk song");
        talks.at_work(&id, &stop, true, |talk| {
            talk.called(&call(), json!({"role": "step", "name": "make_song"}));
            say(talk, "Louder");
            talk.session = Some(Session {
                file: format!("pi-{}.jsonl", new_id()),
                seen: Some(1),
                window: None,
            });
        });
        // The program is killed here.
        let talks = library.open();
        assert_eq!(talks.list()[0]["state"], "");
        assert!(talks.leaving().is_empty());
        let view = talks.view(&id, None).unwrap();
        assert_eq!(
            roles(&view),
            ["user", "step failed", "note interrupted", "user"]
        );
        assert_eq!((&view["queued"], &view["state"]), (&json!([]), &json!("")));
        talks
            .change(&id, |talk| {
                // The model learns that nobody knows what became of the song.
                assert_eq!(talk.messages[2].text, UNFINISHED);
                assert_eq!(talk.messages[3].text, "Louder");
                assert_eq!(talk.session.as_ref().unwrap().seen, None);
            })
            .unwrap();
    }

    #[test]
    fn a_turn_at_its_end_is_not_cut_off_by_a_service_that_closes() {
        // Nor is one that the user stopped.
        for (done, stopped) in [(Ok(true), false), (Ok(false), true)] {
            let mut talk = Talk::new();
            say(&mut talk, "Hello");
            talk.start();
            if stopped {
                talk.end();
            }
            talk.finish(done, true);
            assert_eq!(roles(&talk.view("a", None)), ["user"]);
        }
    }

    #[test]
    fn words_that_were_stopped_are_told_to_the_model_once_more() {
        for (done, seen) in [(Ok(true), 2), (Ok(false), 1)] {
            let mut talk = Talk::new();
            say(&mut talk, "A verse");
            talk.start();
            talk.session = Some(Session {
                file: format!("pi-{}.jsonl", new_id()),
                seen: None,
                window: None,
            });
            talk.draft = "Snow falls".into();
            talk.settled = true;
            talk.finish(done, false);
            assert_eq!(talk.messages[1].text, "Snow falls");
            assert_eq!(talk.session.unwrap().seen, Some(seen));
        }
    }

    #[test]
    fn one_that_waits_for_a_music_model_goes_on_after_the_service_began_anew() {
        let library = Library::new();
        let talks = library.open();
        let (id, stop) = begin(&talks, "Use YuE2");
        talks.at_work(&id, &stop, true, |talk| {
            talk.leaving = Some(json!({"id": "yue2", "name": "YuE2"}));
            say(talk, "And sing");
            // The service closes meanwhile, which is no reason to call it cut off.
            assert!(talk.finish(Ok(false), true).is_none());
        });
        let talks = library.open();
        assert_eq!(talks.leaving(), [id.as_str()]);
        assert_eq!(talks.list()[0]["state"], "leaving");
        let view = talks.view(&id, None).unwrap();
        assert_eq!(
            (roles(&view), &view["queued"]),
            (vec!["user".into()], &json!(["And sing"]))
        );
        // Who stops it does not want it to go on.
        assert_eq!(talks.keep(&id, Talk::end).unwrap()[0].text, "And sing");
        assert!(talks.leaving().is_empty());
        assert_eq!(talks.view(&id, None).unwrap()["state"], "");
    }

    #[test]
    fn what_is_said_meanwhile_begins_the_next_turn_unless_the_user_stops_it() {
        let mut talk = Talk::new();
        say(&mut talk, "One");
        let first = talk.start();
        say(&mut talk, "Two");
        say(&mut talk, "Three");
        assert_eq!(talk.view("a", None)["queued"], json!(["Two", "Three"]));
        let next = talk.finish(Err(anyhow!("no answer")), false).unwrap();
        assert!(!Arc::ptr_eq(&first, &next));
        assert_eq!((talk.state, &talk.error), ("thinking", &None));
        assert_eq!(roles(&talk.view("a", None)), ["user", "user", "user"]);

        say(&mut talk, "Four");
        let unsaid = talk.end();
        assert_eq!(unsaid[0].text, "Four");
        // What is said after the stop is meant.
        say(&mut talk, "Five");
        assert!(talk.finish(Ok(false), false).is_some());
        assert_eq!(talk.messages.last().unwrap().text, "Five");
        assert!(talk.finish(Err(anyhow!("no answer")), false).is_none());
        assert_eq!(talk.error.as_deref(), Some("no answer"));
    }

    /// What the model is told, message by message.
    fn told(talks: &Talks, id: &str) -> Vec<String> {
        let texts = |talk: &mut Talk| {
            let texts = talk.messages.iter().map(|one| one.text.clone());
            texts.collect()
        };
        talks.change(id, texts).unwrap()
    }

    #[test]
    fn word_of_work_that_went_on_begins_a_turn_when_nothing_else_is_done() {
        let library = Library::new();
        let talks = library.open();
        let (id, stop) = begin(&talks, "Install YuE2");
        let word = |text: &str| {
            let text = text.to_owned();
            talks.keep(&id, |talk| talk.over(Some(text)))
        };
        let end = |stop: &_, done| talks.at_work(&id, stop, true, |talk| talk.finish(done, false));
        talks.change(&id, |talk| talk.later = 2).unwrap();
        // Another turn is at work, or asks the user something: it is told when that is over.
        assert!(word("YuE2 is there.").unwrap().is_none());
        let view = talks.view(&id, None).unwrap();
        assert_eq!((roles(&view).len(), &view["later"]), (1, &json!(true)));
        let stop = end(&stop, Ok(true)).unwrap().unwrap();
        assert_eq!(told(&talks, &id)[1], from_us("YuE2 is there."));
        assert!(end(&stop, Ok(true)).unwrap().is_none());

        // While it is the user's turn it goes on at once, and only once.
        let stop = word("Kokoro is there.").unwrap().unwrap();
        let view = talks.view(&id, None).unwrap();
        assert_eq!(
            (&view["state"], &view["later"]),
            (&json!("thinking"), &json!(false))
        );
        assert_eq!(roles(&view), ["user", "note later", "note later"]);
        assert_eq!(view["messages"][2]["text"], "Kokoro is there.");
        assert!(word("One more.").unwrap().is_none());
        end(&stop, Err(anyhow!("no answer"))).unwrap().unwrap();

        // One that was removed hears nothing.
        talks.remove(&id).unwrap();
        assert!(word("Too late.").is_err());
        assert!(talks.list().is_empty() && !talks.folder(&id).exists());
    }

    #[test]
    fn after_a_stop_word_of_work_is_only_written_down() {
        let library = Library::new();
        let talks = library.open();
        let word = |text: &str| Some(text.to_owned());
        // Whether the word comes before the turn has ended or after it.
        for early in [true, false] {
            let (id, stop) = begin(&talks, "Install YuE2");
            talks.keep(&id, Talk::end).unwrap();
            let over = |talk: &mut Talk| talk.over(word("YuE2 is there."));
            let end = |talk: &mut Talk| talk.finish(Ok(false), false);
            if early {
                assert!(talks.keep(&id, over).unwrap().is_none());
            }
            assert!(talks.at_work(&id, &stop, true, end).unwrap().is_none());
            if !early {
                assert!(talks.keep(&id, over).unwrap().is_none());
            }
            let view = talks.view(&id, None).unwrap();
            assert_eq!(
                (roles(&view), &view["state"]),
                (vec!["user".into(), "note later".into()], &json!(""))
            );
            // The model hears it with what the user says next.
            talks
                .keep(&id, |talk| {
                    say(talk, "Go on");
                    talk.start()
                })
                .unwrap();
            assert_eq!(
                told(&talks, &id)[1..],
                [from_us("YuE2 is there."), "Go on".into()]
            );
        }
    }

    #[test]
    fn a_promise_ends_with_the_service_and_its_word_does_not() {
        let library = Library::new();
        let talks = library.open();
        let (id, _) = begin(&talks, "Install YuE2");
        talks.change(&id, |talk| talk.later = 2).unwrap();
        assert!(
            talks
                .keep(&id, |talk| talk.over(Some("It is there.".into())))
                .unwrap()
                .is_none()
        );
        // The program is killed here.
        let view = library.open().view(&id, None).unwrap();
        assert_eq!(roles(&view), ["user", "note interrupted", "note later"]);
        assert_eq!(
            (&view["later"], &view["state"]),
            (&json!(false), &json!(""))
        );
    }

    #[test]
    fn a_file_that_cannot_be_read_stays_and_the_others_are_shown() {
        let library = Library::new();
        let talks = library.open();
        let (good, _) = begin(&talks, "Hello");
        let mut bad = Vec::new();
        for text in [
            "{\"version\": 1, \"title\": \"Ha",
            "{\"version\": 9}",
            "{\"version\": 1, \"title\": \"Half\"}",
            "",
        ] {
            let id = new_id();
            fs::create_dir_all(library.0.join(&id)).unwrap();
            fs::write(library.0.join(&id).join(FILE), text).unwrap();
            bad.push((id, text));
        }
        let talks = library.open();
        let list = talks.list();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0]["id"], json!(good));
        for (id, text) in bad {
            assert!(talks.view(&id, None).is_err());
            assert!(talks.keep(&id, |talk| talk.title.clear()).is_err());
            let now = fs::read_to_string(library.0.join(&id).join(FILE)).unwrap();
            assert_eq!(now, text);
        }
        for id in ["", "..", "../secrets", "write/../x", &new_id()] {
            assert!(talks.view(id, None).is_err(), "{id}");
        }
    }

    #[test]
    fn nothing_brings_back_a_conversation_that_was_removed_at_work() {
        let library = Library::new();
        let talks = library.open();
        let (id, stop) = begin(&talks, "Hello");
        let pi = library.0.join(&id).join(format!("pi-{}.jsonl", new_id()));
        fs::write(&pi, "{}").unwrap();
        talks.remove(&id).unwrap();
        assert!(stop.load(Ordering::Acquire));
        assert!(!library.0.join(&id).exists());
        assert!(
            talks
                .at_work(&id, &stop, true, |talk| talk.draft.clear())
                .is_none()
        );
        // A change that was on its way, and pi, come too late.
        talks.write(&id, u64::MAX - 1, "{}");
        assert!(!library.0.join(&id).exists());
        fs::create_dir_all(library.0.join(&id)).unwrap();
        fs::write(&pi, "{}").unwrap();
        talks.over(&id);
        assert!(!library.0.join(&id).exists());
        assert!(talks.list().is_empty());
        assert!(library.open().list().is_empty());
        // What is not ours is not removed with it.
        let folder = library.0.join(new_id());
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("notes.txt"), "mine").unwrap();
        assert!(library.open().list().is_empty());
        assert!(folder.join("notes.txt").exists());
    }

    #[test]
    fn a_page_gets_the_messages_only_when_there_are_new_ones() {
        let library = Library::new();
        let talks = library.open();
        let (id, stop) = begin(&talks, "Hello");
        let view = |since: Option<u64>| talks.view(&id, since).unwrap();
        let first = view(None)["revision"].as_u64();
        assert_eq!(
            view(first),
            json!({"id": id, "revision": first, "state": "thinking"})
        );
        talks.at_work(&id, &stop, false, |talk| talk.draft = "He".into());
        let draft = view(first);
        assert_eq!(
            (&draft["draft"], &draft["messages"]),
            (&json!("He"), &Value::Null)
        );
        talks.at_work(&id, &stop, true, |talk| talk.finish(Ok(true), false));
        assert_eq!(
            roles(&view(draft["revision"].as_u64())),
            ["user", "assistant"]
        );
        assert_eq!(roles(&view(Some(u64::MAX))), ["user", "assistant"]);
    }

    #[test]
    fn an_older_change_never_takes_the_place_of_a_newer_one() {
        let library = Library::new();
        let talks = library.open();
        let id = new_id();
        let now = || fs::read_to_string(library.0.join(&id).join(FILE)).unwrap();
        talks.write(&id, 7, "new");
        talks.write(&id, 6, "old");
        assert_eq!(now(), "new");
        talks.close();
        // The next service has them now.
        talks.write(&id, 8, "late");
        assert_eq!(now(), "new");
    }

    #[test]
    fn only_a_few_conversations_stay_in_memory() {
        let library = Library::new();
        let talks = library.open();
        let (busy, _) = begin(&talks, "At work");
        let ids: Vec<_> = (0..OPEN + 5)
            .map(|at| {
                let (id, stop) = begin(&talks, &format!("Talk {at}"));
                talks.at_work(&id, &stop, true, |talk| talk.finish(Ok(true), false));
                id
            })
            .collect();
        let talks = library.open();
        for id in &ids {
            talks.view(id, None).unwrap();
        }
        assert_eq!(talks.shelf().open.len(), OPEN);
        assert_eq!(talks.view(&ids[0], None).unwrap()["title"], "Talk 0");
        assert_eq!(talks.list().len(), OPEN + 6);
        assert!(talks.view(&busy, None).is_ok());
    }
}
