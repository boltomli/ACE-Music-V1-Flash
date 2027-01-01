//! The work on what the user said. The steps of a model of this computer are taken here, those of
//! one that runs online are pi's; the tools run here for both, and both write down what happens
//! in the same conversation, so that either can go on where the other stopped.
use super::{
    FORM, THOUGHT, TOLD, TURNS, WRONG, chosen, history, short,
    talks::{Said, Session, Talk, from_us},
};
use crate::daemon::{
    App,
    agent::{self, Desk, Done, Progress, Sight},
    logs, new_id,
    pi::{self, Answer, News},
    pictures::models_root,
    projects,
    song_words::{Language, Request, Want},
    valid_id,
};
use acemusic::language::{self, Call, Message, Model, Piece};
use anyhow::{Result, anyhow, bail, ensure};
use base64::{Engine, prelude::BASE64_STANDARD};
use serde_json::{Value, json};
use std::{
    cell::{Cell, RefCell},
    collections::VecDeque,
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

/// How soon the service begins anew after a tool said so.
const SOON: Duration = Duration::from_secs(20);
/// The memory an online model needs for the rules, the tools and a conversation, in tokens. In a
/// smaller one there is no room for a reply.
const SMALLEST: u64 = 16_384;
/// What pi takes for the memory of a model that nobody knows it of, in tokens.
const GUESSED: u64 = 128_000;
/// The first line of how things stand. pi-bridge.mjs finds it in what the user said before.
const STANDING: &str = "(From ACE Music, not from the user: how things stand now.)";
/// What a tool is told that asked the user something.
const SOMETHING_ELSE: &str = "The user wrote something instead of yes or no, and it follows. Nothing was ordered or downloaded. If they agree, call the tool again: only the button in the panel counts as a yes.";
/// How much of a request is shown with a step, in letters.
const ABOUT: usize = 120;
/// Where a tool is told what it is about, the most telling first.
const ASKED: [&str; 15] = [
    "description",
    "scene",
    "text",
    "title",
    "name",
    "what",
    "search",
    "query",
    "words",
    "prompt",
    "lyrics",
    "model",
    "skill",
    "song",
    "id",
];

/// How many pictures of the user a model is shown at most. Each takes the room of a long text.
const SEEN: usize = 4;
/// What a model is told that does not see.
const BLIND: &str = "(From ACE Music, not from the user: you cannot see the attached picture, because the language model in use does not take pictures. Say so if it matters what is in it. use_picture works with it all the same.)";

/// Counted while it works, so that the service can wait for the end.
struct Busy(Arc<App>);

impl Busy {
    fn new(app: &Arc<App>) -> Self {
        app.local_ai.busy.fetch_add(1, Ordering::AcqRel);
        Self(app.clone())
    }
}

impl Drop for Busy {
    fn drop(&mut self) {
        self.0.local_ai.busy.fetch_sub(1, Ordering::AcqRel);
    }
}

/// Answer what the user said, and what they say meanwhile. Returns at once.
pub(super) fn begin(app: &Arc<App>, id: &str, model: Result<Model>, stop: Arc<AtomicBool>) {
    let (busy, id) = (Busy::new(app), id.to_owned());
    thread::spawn(move || {
        let app = &busy.0;
        let mut next = Some((model, stop));
        while let Some((model, stop)) = next {
            let done = model
                .and_then(|model| Turn::new(app, &id, model, stop.clone()))
                .and_then(Turn::run);
            next = finish(app, &id, &stop, done).map(|stop| (chosen(app), stop));
        }
        app.local_ai.talks.over(&id);
        stay(app, &id);
    });
}

/// Fill the song form with what `data` asks for. Returns at once.
pub(super) fn fill(app: &Arc<App>, model: Model, stop: Arc<AtomicBool>, idea: String, data: Value) {
    let busy = Busy::new(app);
    thread::spawn(move || {
        let app = &busy.0;
        let done = Turn::new(app, FORM, model, stop.clone()).and_then(|mut turn| {
            turn.look_up()?;
            if !turn.stopped() {
                turn.write(&idea, &data)?;
            }
            Ok(true)
        });
        finish(app, FORM, &stop, done);
    });
}

fn finish(
    app: &App,
    id: &str,
    stop: &Arc<AtomicBool>,
    done: Result<bool>,
) -> Option<Arc<AtomicBool>> {
    let closing = app.closing.load(Ordering::Acquire);
    app.local_ai
        .talks
        .at_work(id, stop, true, |talk| talk.finish(done, closing))
        .flatten()
}

/// Wait until the service begins anew, when a tool said that it will. The next one goes on with
/// the conversation. When it does not, that happens here.
fn stay(app: &Arc<App>, id: &str) {
    let since = Instant::now();
    let leaving = || {
        let look = |talk: &Talk| talk.state == "leaving";
        app.local_ai.talks.look(id, look) == Some(true)
    };
    while leaving() && !app.closing.load(Ordering::Acquire) {
        if since.elapsed() > SOON {
            return go_on(app, id);
        }
        thread::sleep(Duration::from_millis(100));
    }
}

/// Let the conversations go on that the service has begun anew for, as soon as it is known what
/// became of the music model.
pub(in crate::daemon) fn wake(app: &Arc<App>) {
    let busy = Busy::new(app);
    thread::spawn(move || {
        let app = &busy.0;
        let waiting = app.local_ai.talks.leaving();
        if waiting.is_empty() || !decided(app) {
            return;
        }
        for id in waiting {
            go_on(app, &id);
        }
    });
}

/// Wait until the music model is loaded or not. `false` when the service ends before that, or
/// begins anew once more with the model of before.
fn decided(app: &App) -> bool {
    let mut failed: Option<Instant> = None;
    while !app.closing.load(Ordering::Acquire) {
        match app.info.lock().unwrap()["readiness"].as_str() {
            Some("ready" | "cold") => return true,
            // The model of before is loaded again soon after this, if there was one.
            Some("failed") if failed.get_or_insert_with(Instant::now).elapsed().as_secs() > 0 => {
                return true;
            }
            _ => {}
        }
        thread::sleep(Duration::from_millis(100));
    }
    false
}

/// Tell the model what became of the change, and let it go on.
fn go_on(app: &Arc<App>, id: &str) {
    let failure = failure(app).map(|why| logs::clean(app, &why));
    let begun = app.local_ai.talks.keep(id, |talk| {
        let wanted = talk.leaving.take()?;
        let wanted = [&wanted["name"], &wanted["id"], &wanted]
            .into_iter()
            .find_map(Value::as_str)
            .unwrap_or("The model")
            .to_owned();
        talk.messages.push(Message::new(
            "user",
            outcome(&wanted, failure.as_deref(), &loaded(app)),
        ));
        match failure {
            None => talk.note("model_ready", json!({"name": wanted})),
            Some(why) => talk.note("model_failed", json!({"name": wanted, "error": why})),
        }
        Some(talk.start())
    });
    match begun {
        Ok(Some(stop)) => begin(app, id, chosen(app), stop),
        Ok(None) => {}
        Err(error) => eprintln!("Conversation {id} does not go on: {error:#}"),
    }
}

/// What the model is told of the change.
fn outcome(wanted: &str, failure: Option<&str>, loaded: &str) -> String {
    let word = match failure {
        None => format!("{wanted} is the music model now. Go on with what the user asked."),
        Some(why) => format!(
            "{wanted} could not be loaded: {why}. {loaded} Tell the user, and do not try the same again unless they ask."
        ),
    };
    from_us(&word)
}

/// Why the music model that was chosen last is not loaded.
fn failure(app: &App) -> Option<String> {
    let info = app.info.lock().unwrap();
    let (why, launch) = (&info["failure"]["cause"], &app.launch);
    let text = |why: &Value| why.as_str().unwrap_or("it did not start").to_owned();
    if info["readiness"] == "failed" {
        Some(text(why))
    } else if launch["model_restored"] == true {
        Some(text(&launch["model_error"]))
    } else {
        launch["lora_error"].as_str().map(String::from)
    }
}

/// A sentence about the music model that is there.
fn loaded(app: &App) -> String {
    if app.info.lock().unwrap()["readiness"] == "failed" {
        return "No music model is loaded.".into();
    }
    let name = match app.launch["model"].as_str().unwrap_or("flash") {
        "flash" => "ACE Music V1 Flash",
        "yue2" => "YuE2",
        "ace-step-1.5" => "ACE-Step 1.5",
        name => name,
    };
    format!("{name} is loaded as before.")
}

/// A text for the model, with how things stand.
fn standing(text: &str, now: &str) -> String {
    if now.trim().is_empty() {
        return text.into();
    }
    format!("{text}\n\n{STANDING}\n{now}")
}

/// Leave of every file in the reply of a tool only its name. `clean` does it for what went wrong.
fn without_folders(reply: &mut Value, clean: &dyn Fn(&str) -> String) {
    match reply {
        Value::Object(fields) => {
            for (name, value) in fields {
                let told = match (name.as_str(), value.as_str()) {
                    ("file" | "score_file", Some(path)) => Path::new(path)
                        .file_name()
                        .map(|name| name.to_string_lossy().into_owned())
                        .unwrap_or_default(),
                    ("error" | "problem" | "cause", Some(why)) => clean(why),
                    _ => {
                        without_folders(value, clean);
                        continue;
                    }
                };
                *value = json!(told);
            }
        }
        Value::Array(items) => items
            .iter_mut()
            .for_each(|item| without_folders(item, clean)),
        _ => {}
    }
}

/// What the user sees of a tool. Of all files only the one that was written for them is shown with
/// its folder.
fn card(mut card: Value, clean: &dyn Fn(&str) -> String) -> Value {
    let Some(fields) = card.as_object_mut() else {
        return Value::Null;
    };
    let file = fields.remove("file").filter(Value::is_string);
    without_folders(&mut card, clean);
    if let Some(file) = file {
        card["file"] = file;
    }
    card
}

/// Whether a text only names something for a program.
fn an_id(text: &str) -> bool {
    let digits = text.bytes().any(|letter| letter.is_ascii_digit());
    let hex = |letter: u8| letter.is_ascii_hexdigit() || letter == b'-';
    text.len() >= 6 && digits && text.bytes().all(hex)
}

/// What a tool was asked for, in the words that tell the most, and how many more things there are.
/// `title` finds the name of a song or clip.
fn about(given: &Value, title: &dyn Fn(&str) -> Option<String>) -> Option<String> {
    let list = ["items", "ops"]
        .iter()
        .find_map(|list| given[list].as_array());
    let parts = list.map_or(std::slice::from_ref(given), Vec::as_slice);
    let words = parts.iter().find_map(|part| subject(part, title));
    let words = words.map(|words| {
        let words = words.split_whitespace().collect::<Vec<_>>().join(" ");
        match words.char_indices().nth(ABOUT - 1) {
            Some((end, _)) if words.chars().count() > ABOUT => format!("{}…", &words[..end]),
            _ => words,
        }
    });
    match (words, parts.len()) {
        (Some(words), many @ 2..) => Some(format!("{words} + {}", many - 1)),
        (None, many @ 2..) => Some(format!("× {many}")),
        (words, _) => words,
    }
}

/// What a request is about, or one of several changes: its words, the clip it changes, or a kind.
fn subject(part: &Value, title: &dyn Fn(&str) -> Option<String>) -> Option<String> {
    // What is placed in a film says it one step further in.
    let said = |name: &&str| part["source"][name].as_str().or(part[name].as_str());
    let words = ASKED.iter().find_map(|name| {
        let text = said(name)?.trim();
        match text {
            "" => None,
            id if an_id(id) => title(id),
            text => Some(text.to_owned()),
        }
    });
    let clip = || {
        let clips = &part["clips"];
        let id = [&part["clip"], clips, &clips[0]];
        title(id.into_iter().find_map(Value::as_str)?)
    };
    words
        .or_else(clip)
        .or_else(|| part["kind"].as_str().map(String::from))
}

/// The file pi goes on with, for a model with a memory of `window` tokens. A new one when it is not
/// known what is in the old one, or when that may be too long: pi has the model itself shorten a
/// conversation, which one with less memory than before refuses, and then everything after it.
fn session<'a>(folder: &Path, talk: &'a mut Talk, window: u64) -> &'a Session {
    let old = talk.session.take_if(|one| {
        let fits = one.window.is_some_and(|before| before <= window);
        !fits || one.seen.is_none() || !pi::opens(&folder.join(&one.file))
    });
    if let Some(old) = old {
        let _ = fs::remove_file(folder.join(old.file));
    }
    let session = talk.session.get_or_insert_with(|| Session {
        file: format!("pi-{}.jsonl", new_id()),
        seen: Some(0),
        window: None,
    });
    session.window = Some(window);
    session
}

/// The work on one request.
struct Turn {
    app: Arc<App>,
    id: String,
    model: Model,
    stop: Arc<AtomicBool>,
    tools: crate::mcp::Server,
    sight: RefCell<Sight>,
    /// Whether the service begins anew after the tool that was called last.
    leaving: Cell<bool>,
}

impl Turn {
    fn new(app: &Arc<App>, id: &str, model: Model, stop: Arc<AtomicBool>) -> Result<Self> {
        let sight = app.local_ai.talks.look(id, |talk| talk.sight.clone());
        let address = acemusic::address::url(app.local_ai.port);
        Ok(Self {
            app: app.clone(),
            id: id.into(),
            model,
            stop,
            tools: crate::mcp::Server::here(Some(address))?.hasty(),
            sight: RefCell::new(sight.unwrap_or_default()),
            leaving: Cell::new(false),
        })
    }

    /// Whether nobody waits for more. A turn that ends for another music model is not stopped by
    /// the end of the service, which belongs to it.
    fn stopped(&self) -> bool {
        self.stop.load(Ordering::Acquire)
            || (self.app.closing.load(Ordering::Acquire) && !self.leaving.get())
    }

    /// Change the conversation, unless it is gone.
    fn tell<T>(&self, act: impl FnOnce(&mut Talk) -> T) -> Option<T> {
        let talks = &self.app.local_ai.talks;
        talks.at_work(&self.id, &self.stop, false, act)
    }

    /// The same for what is to be there tomorrow.
    fn keep<T>(&self, act: impl FnOnce(&mut Talk) -> T) -> Option<T> {
        let talks = &self.app.local_ai.talks;
        talks.at_work(&self.id, &self.stop, true, act)
    }

    /// Learn what an online model can do. One that is not there is told to the user, and no other
    /// takes its place.
    fn look_up(&mut self) -> Result<()> {
        if self.model.server == language::PI
            && let Some(model) = pi::find(&self.model.id, || self.stopped())?
        {
            self.model = model;
        }
        Ok(())
    }

    /// `true` when the model came to its end.
    fn run(mut self) -> Result<bool> {
        self.look_up()?;
        if self.stopped() {
            // To read the project starts a program, which can take long while pi starts too.
            return Ok(false);
        }
        ensure!(
            self.model.tools,
            "{} cannot use tools. Choose another model in Settings",
            self.model.title()
        );
        if self.model.server != language::PI {
            return self.work();
        }
        if let Some(context) = self.model.context.filter(|context| *context < SMALLEST) {
            bail!(
                "{} can keep only {context} tokens in mind, too few for the assistant. Choose a model with at least {SMALLEST}",
                self.model.title()
            );
        }
        self.ask_pi()
    }

    fn clean(&self, text: &str) -> String {
        logs::clean(&self.app, text)
    }

    fn ask(&self, messages: &[Message], tools: &[Value], think: bool) -> Result<Message> {
        let own = self.model.server == language::OWN;
        let mut thought = 0;
        // The music models take their memory while they warm up. What is left is known after that.
        while (own || self.model.here()) && self.app.warming() && !self.stopped() {
            self.tell(|talk| talk.state = "waiting");
            thread::sleep(Duration::from_millis(200));
        }
        self.tell(|talk| talk.state = "thinking");
        let mut model = self.model.clone();
        let taken = || self.app.card_taken();
        // Kept loaded until the reply is there.
        let using = if own {
            let root = models_root(&self.app)?;
            let using = self
                .app
                .writer
                .ready(&model.id, &root, taken, || self.stopped())?;
            model.server.clone_from(&using.address);
            Some(using)
        } else {
            model.aside = model.here() && taken();
            self.app.guest.came(&model);
            None
        };
        let said = language::reply(&model, messages, tools, think, |piece| {
            match piece {
                Piece::Text(text) => {
                    self.tell(|talk| {
                        talk.state = "writing";
                        talk.draft.push_str(text);
                    });
                }
                Piece::Thought(text) => thought += text.len(),
            }
            !self.stopped() && thought < THOUGHT
        });
        if using.is_some_and(|using| using.taken()) && !self.stopped() {
            // A song could not wait any longer. The reply begins again beside it.
            self.tell(|talk| talk.draft.clear());
            return self.ask(messages, tools, think);
        }
        let said = said?;
        let nothing = said.calls.is_empty() && said.text.trim().is_empty();
        if think && nothing && !self.stopped() {
            // Small models can think in circles. Without thinking they come to the point.
            return self.ask(messages, tools, false);
        }
        Ok(said)
    }

    /// Fill the song form.
    fn write(&self, idea: &str, data: &Value) -> Result<()> {
        let request = Request::read(idea, data)?;
        if self.model.server == language::SONG_MODEL {
            return self.write_with_the_song_model(&request);
        }
        if self.model.server == language::PI {
            let folder = Swept(pi::passing(self.app.local_ai.port).join(new_id()));
            let request = pi::Request {
                model: &self.model,
                file: &folder.0.join("talk.jsonl"),
                rules: &request.rules(),
                tools: &[],
                text: &request.message(),
                pictures: &[],
                think: false,
            };
            pi::work(&request, &Hands::new(self, &[]))?;
            return Ok(());
        }
        let said = self.ask(
            &[
                Message::new("system", request.rules()),
                Message::new("user", request.message()),
            ],
            &[],
            false,
        )?;
        ensure!(
            self.stopped() || !said.text.trim().is_empty(),
            "The language model wrote nothing. Try again or choose another model"
        );
        self.tell(|talk| talk.draft = said.text);
        Ok(())
    }

    /// ACE-Step 1.5 answers at once, not piece by piece, after the song that is being made.
    fn write_with_the_song_model(&self, request: &Request) -> Result<()> {
        ensure!(
            !request.changes(),
            "{} writes new lyrics but cannot change them. Choose a writing model for that",
            self.model.title()
        );
        self.tell(|talk| talk.state = "thinking");
        let said = self.app.engine().call(
            "write_words",
            json!({"idea": request.idea, "caption": request.caption, "lyrics": request.lyrics,
                "want": match request.want {
                    Want::Song => "song",
                    Want::Caption => "caption",
                    Want::Lyrics => "lyrics",
                },
                "instrumental": request.instrumental,
                // Told of none it takes any language.
                "language": request.language().map_or("en", Language::code)}),
        )?;
        let text = |name: &str| said[name].as_str().unwrap_or_default().to_owned();
        self.tell(|talk| {
            talk.draft = match request.want {
                Want::Song => format!("{}\n---\n{}", text("caption"), text("lyrics")),
                Want::Caption => text("caption"),
                Want::Lyrics => text("lyrics"),
            };
            if said["stopped"] == true {
                talk.draft.clear();
            }
        });
        Ok(())
    }

    /// Answer with a model of this computer, with as many steps as it needs.
    fn work(&self) -> Result<bool> {
        let (mut turns, mut wrong) = (0, 0);
        // How things stand for what is open, and the last look at the film with its place among
        // the messages. An older one would only be mistaken for the film as it is.
        let mut stands: Option<(Sight, String)> = None;
        let mut film: Option<(usize, Vec<String>)> = None;
        while turns < TURNS {
            ensure!(
                wrong < WRONG,
                "The assistant could not do this. Say it in another way or choose a larger model"
            );
            if self.took_more() {
                (turns, wrong, stands) = (0, 0, None);
            }
            turns += 1;
            let sight = self.sight.borrow().clone();
            if stands.as_ref().is_none_or(|(before, _)| *before != sight) {
                stands = Some((sight.clone(), agent::now(&self.app, &sight)));
            }
            let now = stands.as_ref().map_or("", |(_, now)| now);
            let tools = agent::tools(&sight, &self.model);
            let rules = agent::rules(&self.app, &sight, &self.model);
            let messages = self.request(&rules, &tools, now, &film);
            let said = self.ask(&messages, &tools, true)?;
            if self.stopped() {
                return Ok(false);
            }
            if said.calls.is_empty() {
                ensure!(
                    !said.text.trim().is_empty(),
                    "The language model gave no answer. Try again or choose another model"
                );
                return Ok(true);
            }
            self.keep(|talk| {
                talk.draft.clear();
                talk.replied(&said.text, &said.thought);
            });
            let mut pictures = Vec::new();
            for call in &said.calls {
                match self.step(call, &tools, &mut || true) {
                    Ok(answer) => {
                        wrong = 0;
                        pictures.extend(answer.picture);
                    }
                    Err(_) => wrong += 1,
                }
            }
            if !pictures.is_empty() {
                film = self
                    .tell(|talk| talk.messages.len())
                    .map(|at| (at, pictures));
            }
            if self.stopped() || self.leaving.get() {
                return Ok(false);
            }
        }
        bail!("The assistant stopped after {TURNS} steps. Say how to go on")
    }

    /// What the user said meanwhile belongs to the request now.
    fn took_more(&self) -> bool {
        let waits = self.waiting();
        if waits {
            self.take_up(usize::MAX);
        }
        waits
    }

    /// Whether the user has said something that the model has not heard yet.
    fn waiting(&self) -> bool {
        let waits = |talk: &Talk| !talk.queued.is_empty();
        self.app.local_ai.talks.look(&self.id, waits) == Some(true)
    }

    /// The model hears the first `count` of what waited. From here on what the user had open when
    /// they said it is what the work is about.
    fn take_up(&self, count: usize) {
        let sight = self.keep(|talk| {
            talk.take_up(count);
            talk.sight.clone()
        });
        if let Some(sight) = sight {
            self.sight.replace(sight);
        }
    }

    /// The conversation for a model of this computer, as much of it as has room.
    fn request(
        &self,
        rules: &str,
        tools: &[Value],
        now: &str,
        film: &Option<(usize, Vec<String>)>,
    ) -> Vec<Message> {
        let talks = &self.app.local_ai.talks;
        let said = talks.look(&self.id, |talk| talk.messages.clone());
        let mut messages = said.unwrap_or_default();
        if let Some(last) = messages.iter_mut().rfind(|one| one.role == "user") {
            last.text = standing(&last.text, now);
        }
        if self.model.vision {
            let looks = |pictures, text| Message {
                pictures,
                ..Message::new("user", text)
            };
            let film = film.as_ref().map(|(at, pictures)| {
                let look = looks(pictures.clone(), "The frames of the film as it is now.");
                (*at, look)
            });
            let mut all: Vec<_> = film.into_iter().collect();
            let mut left = SEEN;
            for (at, one) in messages.iter().enumerate().rev() {
                let shown = self.pictures(&one.attached, &mut left);
                if !shown.is_empty() {
                    all.push((
                        at + 1,
                        looks(shown, "The pictures the user attached above."),
                    ));
                }
            }
            // From the end, so that the places before stay as they are.
            all.sort_by_key(|(at, _)| std::cmp::Reverse(*at));
            for (at, look) in all {
                messages.insert(at.min(messages.len()), look);
            }
        } else if let Some(last) = messages.iter_mut().rfind(|one| !one.attached.is_empty()) {
            last.text += &format!("\n{BLIND}");
        }
        messages.insert(0, Message::new("system", rules));
        let (messages, gone) = history::fitted(messages, language::room(&self.model, tools));
        let known = |talk: &Talk| talk.shown.iter().any(|one| one["kind"] == "shortened");
        if gone && talks.look(&self.id, known) == Some(false) {
            self.keep(|talk| talk.note("shortened", Value::Null));
        }
        messages
    }

    /// The pictures in these files as base64, as many as are `left` to show.
    fn pictures(&self, files: &[String], left: &mut usize) -> Vec<String> {
        let folder = self.app.local_ai.talks.folder(&self.id);
        let files = files.iter().take(*left);
        let shown: Vec<_> = files
            .filter_map(|file| fs::read(folder.join(file)).ok())
            .map(|bytes| BASE64_STANDARD.encode(bytes))
            .collect();
        *left -= shown.len();
        shown
    }

    /// What goes to pi of pictures with a text: themselves, or that the model cannot see them.
    fn with_pictures(&self, mut text: String, files: &[String]) -> (String, Vec<String>) {
        if files.is_empty() {
            return (text, Vec::new());
        }
        if !self.model.vision {
            text += &format!("\n{BLIND}");
            return (text, Vec::new());
        }
        // The last ones are what it is about.
        let last = &files[files.len().saturating_sub(SEEN)..];
        (text, self.pictures(last, &mut SEEN.clone()))
    }

    /// Let pi answer, which takes the steps itself and asks for a tool with each of them.
    fn ask_pi(&self) -> Result<bool> {
        let sight = self.sight.borrow().clone();
        let tools = agent::tools(&sight, &self.model);
        let rules = agent::rules(&self.app, &sight, &self.model);
        let now = agent::now(&self.app, &sight);
        let folder = self.app.local_ai.talks.folder(&self.id);
        // Beside the time before there has to be room for the work.
        let room = self.model.context.unwrap_or(32_768).min(64_000) / 4;
        let begun = self.tell(|talk| {
            let session = session(&folder, talk, self.model.context.unwrap_or(GUESSED));
            let (file, seen) = (folder.join(&session.file), session.seen.unwrap_or_default());
            let missed = talk.messages.get(seen..).unwrap_or_default();
            let files: Vec<_> = missed.iter().flat_map(|one| one.attached.clone()).collect();
            (file, history::news(&talk.messages, seen, room), files)
        });
        let Some((file, text, files)) = begun else {
            return Ok(false);
        };
        let (text, pictures) = self.with_pictures(text, &files);
        let request = pi::Request {
            model: &self.model,
            file: &file,
            rules: &rules,
            tools: &tools,
            text: &standing(&text, &now),
            pictures: &pictures,
            think: true,
        };
        pi::work(&request, &Hands::new(self, &tools))
    }

    /// What the user calls a song of the library, or a clip of the project that is open.
    fn title(&self, id: &str) -> Option<String> {
        if let Ok(job) = self.app.store.lock().unwrap().get(id) {
            return job.song["title"].as_str().map(String::from);
        }
        let project = self.sight.borrow().project.clone();
        if !valid_id(&project) {
            return None;
        }
        let saved = projects::read(&self.app.projects().join(project)).ok()?;
        let clips = saved["project"]["clips"].as_array()?;
        let same = |clip: &&Value| clip["id"].as_str().is_some_and(|own| own.starts_with(id));
        let source = &clips.iter().find(same)?["source"];
        let name = source["text"].as_str().or(source["name"].as_str());
        name.map(String::from)
    }

    /// One use of a tool, which the user sees and the conversation keeps. Errors are short enough
    /// for a model, which has to be `there` when something is paid for.
    fn step(
        &self,
        call: &Call,
        tools: &[Value],
        there: &mut dyn FnMut() -> bool,
    ) -> Result<Answer> {
        let tool = tools.iter().find(|tool| tool["name"] == call.name.as_str());
        let mut step = json!({"role": "step", "name": shown(&call.name, tool.is_some())});
        let about = match call.name.as_str() {
            "read_skill" => {
                let name = call.given["name"].as_str().unwrap_or_default();
                Some(agent::guide(name).unwrap_or(name).to_owned())
            }
            _ => about(&call.given, &|id| self.title(id)),
        };
        if let Some(about) = about {
            step["about"] = json!(about);
        }
        self.keep(|talk| talk.called(call, step));
        let done = if self.stopped() {
            Err(anyhow!("Stopped by the user"))
        } else if self.leaving.get() {
            Err(anyhow!(
                "Not done yet: the music model changes first. Do it after that"
            ))
        } else if let Some(tool) = tool {
            let seat = Seat {
                turn: self,
                there: RefCell::new(there),
            };
            let done = agent::call(&seat, tool, call.given.clone());
            if done.is_err() && self.leaving.replace(false) {
                self.tell(|talk| talk.leaving = None);
            }
            done
        } else {
            Err(anyhow!("There is no tool {}", call.name))
        };
        let clean = |text: &str| self.clean(text);
        let (state, text, picture) = match done {
            Ok(Done {
                mut told,
                card: shown,
                picture,
            }) => {
                without_folders(&mut told, &clean);
                let text = match told.as_str() {
                    Some(text) => text.to_owned(),
                    None => told.to_string(),
                };
                let state = json!({"state": "done", "card": card(shown, &clean)});
                (state, Ok(short(&text, TOLD)), picture)
            }
            Err(error) => {
                let why = clean(&format!("{error:#}"));
                let state = json!({"state": "failed", "error": short(&why, 300)});
                (state, Err(short(&why, 2_000)), None)
            }
        };
        self.keep(|talk| {
            if let (Some(step), Some(state)) = (talk.step(), state.as_object()) {
                for (name, value) in state.iter().filter(|(_, value)| !value.is_null()) {
                    step[name] = value.clone();
                }
            }
            talk.answered(match &text {
                Ok(text) => text.clone(),
                Err(why) => format!("Error: {why}"),
            });
        });
        match text {
            Ok(text) => Ok(Answer { text, picture }),
            Err(why) => bail!(why),
        }
    }

    /// Ask the user, and wait for yes or no. Without a model that is `there` nothing is ordered: it
    /// would not learn of it, and order it again.
    fn agreed(&self, mut question: Value, there: &mut dyn FnMut() -> bool) -> Result<bool> {
        self.tell(|talk| {
            // A number no question had before, not even one before the service began anew.
            question["ask"] = json!(talk.revision);
            // What is paid for has a line of its own in the words of the order.
            if let (Some(step), Some(name)) = (talk.step(), question["name"].as_str())
                && (question["items"].is_null() || step["about"].is_null())
            {
                step["about"] = json!(name);
            }
            (talk.state, talk.agreed) = ("asking", None);
            talk.asking = Some(question);
        });
        let answer = loop {
            if self.stopped() {
                break Ok(false);
            }
            if !there() {
                break Err(anyhow!(pi::ENDED));
            }
            let talks = &self.app.local_ai.talks;
            if let Some(answer) = talks.look(&self.id, |talk| talk.agreed).flatten() {
                break Ok(answer);
            }
            if self.waiting() {
                break Err(anyhow!(SOMETHING_ELSE));
            }
            thread::sleep(Duration::from_millis(150));
        };
        let declined = !matches!(answer, Ok(true)) && !self.stopped() && there();
        self.keep(|talk| {
            (talk.state, talk.asking) = ("working", None);
            if declined && let Some(step) = talk.step() {
                step["declined"] = json!(true);
            }
        });
        answer
    }
}

/// The name the user sees a tool under.
fn shown(name: &str, known: bool) -> &str {
    if known { agent::shown(name) } else { name }
}

/// A tool at work for a turn. For what is paid the model has to be `there`.
struct Seat<'a> {
    turn: &'a Turn,
    there: RefCell<&'a mut dyn FnMut() -> bool>,
}

impl Desk for Seat<'_> {
    fn app(&self) -> &Arc<App> {
        &self.turn.app
    }
    fn talk(&self) -> &str {
        &self.turn.id
    }
    fn commands(&self) -> &crate::mcp::Server {
        &self.turn.tools
    }
    fn sight(&self) -> Sight {
        self.turn.sight.borrow().clone()
    }
    fn turn_to(&self, project: &str) {
        let sight = Sight {
            project: project.into(),
            ..Sight::default()
        };
        self.turn.sight.replace(sight.clone());
        self.turn.tell(|talk| talk.sight = sight);
    }
    fn stopped(&self) -> bool {
        self.turn.stopped()
    }
    fn progress(&self, progress: Progress) {
        self.turn.tell(|talk| talk.progress = Some(progress));
    }
    fn agreed(&self, question: Value) -> Result<bool> {
        self.turn.agreed(question, &mut **self.there.borrow_mut())
    }
    fn waiting(&self) -> bool {
        self.turn.waiting()
    }
    fn later(&self) -> Box<dyn FnOnce(String) + Send> {
        let mut promise = Promise {
            app: self.turn.app.clone(),
            id: self.turn.id.clone(),
            open: self.turn.tell(|talk| talk.later += 1).is_some(),
        };
        Box::new(move |word| promise.end(Some(word)))
    }
    fn leave(&self, model: Value) {
        self.turn.leaving.set(true);
        self.turn.tell(|talk| talk.leaving = Some(model));
    }
}

/// Word of work that goes on after its tool, for the conversation it was begun in.
struct Promise {
    app: Arc<App>,
    id: String,
    open: bool,
}

impl Promise {
    /// Say it, or take the promise back. A conversation that was removed meanwhile hears nothing.
    fn end(&mut self, word: Option<String>) {
        if !std::mem::take(&mut self.open) || self.app.closing.load(Ordering::Acquire) {
            return;
        }
        let talks = &self.app.local_ai.talks;
        let begun = match word {
            Some(word) => talks.keep(&self.id, |talk| talk.over(Some(word))),
            None => talks.change(&self.id, |talk| talk.over(None)),
        };
        if let Ok(Some(stop)) = begun {
            begin(&self.app, &self.id, chosen(&self.app), stop);
        }
    }
}

impl Drop for Promise {
    fn drop(&mut self) {
        self.end(None);
    }
}

/// What pi is given of a turn: the tools it may ask for, and an ear.
struct Hands<'a> {
    turn: &'a Turn,
    tools: &'a [Value],
    /// How many of the texts that wait pi was given each time, and has not told the model.
    given: RefCell<VecDeque<usize>>,
}

impl<'a> Hands<'a> {
    fn new(turn: &'a Turn, tools: &'a [Value]) -> Self {
        Self {
            turn,
            tools,
            given: RefCell::default(),
        }
    }
}

impl pi::Host for Hands<'_> {
    fn stopped(&self) -> bool {
        self.turn.stopped()
    }

    fn over(&self) -> bool {
        self.turn.leaving.get()
    }

    fn settled(&self) {
        self.turn.tell(|talk| talk.settled = true);
    }

    fn hear(&self, news: News) {
        match news {
            News::Whole(true) => {
                self.turn.keep(|talk| {
                    let said = std::mem::take(&mut talk.draft);
                    talk.replied(&said, "");
                });
            }
            News::Cut => {
                self.turn.keep(|talk| {
                    let said = std::mem::take(&mut talk.draft);
                    talk.replied(&said, "");
                    talk.note("cut", Value::Null);
                });
            }
            News::Shortening => {
                self.turn.keep(|talk| {
                    // The answer is whole, and what follows can take long.
                    let said = std::mem::take(&mut talk.draft);
                    talk.replied(&said, "");
                    talk.state = "shortening";
                });
            }
            News::Taken => {
                let count = self.given.borrow_mut().pop_front();
                // After a stop other texts wait there.
                if !self.turn.stopped() {
                    self.turn.take_up(count.unwrap_or_default());
                }
            }
            News::Full => {
                self.turn.tell(|talk| {
                    if let Some(session) = &mut talk.session {
                        session.window = None;
                    }
                });
            }
            news => {
                self.turn.tell(|talk| match news {
                    News::Text(text) => {
                        talk.state = "writing";
                        talk.draft.push_str(text);
                    }
                    News::Asked | News::Broken => {
                        talk.draft.clear();
                        talk.state = "thinking";
                        // From here on pi writes more down than was read here, until it settles.
                        if let Some(session) = &mut talk.session {
                            session.seen = None;
                        }
                    }
                    // The last words are taken when the turn ends.
                    _ => {}
                });
            }
        }
    }

    fn call(&self, call: Call, there: &mut dyn FnMut() -> bool) -> Result<Answer> {
        self.turn.step(&call, self.tools, there)
    }

    fn refused(&self, name: &str, why: &str) {
        let known = self.tools.iter().any(|tool| tool["name"] == name);
        let why = if known {
            short(&self.turn.clean(why), 300)
        } else {
            format!("There is no tool {name}")
        };
        let step =
            json!({"role": "step", "name": shown(name, known), "state": "failed", "error": why});
        self.turn.keep(|talk| talk.shown.push(step));
    }

    fn more(&self) -> Option<(String, Vec<String>)> {
        let before: usize = self.given.borrow().iter().sum();
        let talks = &self.turn.app.local_ai.talks;
        let (texts, files, sight) = talks.look(&self.turn.id, |talk| {
            let new = || talk.queued.iter().skip(before);
            let texts = new().map(|said| said.told());
            let files = new().flat_map(Said::files).map(String::from);
            let sight = |before: Sight, said: &Said| said.sight.clone().after(&before);
            let sight = talk.queued.iter().fold(talk.sight.clone(), sight);
            (texts.collect::<Vec<_>>(), files.collect::<Vec<_>>(), sight)
        })?;
        if texts.is_empty() {
            return None;
        }
        self.given.borrow_mut().push_back(texts.len());
        // More calls of the same reply can follow, which are about what was open before.
        let now = agent::now(&self.turn.app, &sight);
        let (text, pictures) = self.turn.with_pictures(texts.join("\n\n"), &files);
        Some((standing(&text, &now), pictures))
    }
}

/// A folder that goes when the work with it ends.
struct Swept(PathBuf);
impl Drop for Swept {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_provider_learns_the_names_of_files_and_not_their_folders() {
        let folder = std::env::temp_dir();
        let mut reply = json!({"id": "a", "title": "/ la la", "file": folder.join("Song.mp4"),
            "pictures": [{"file": folder.join("a-1.jpg"), "seed": 3}, {"file": "b.png"}],
            "making": [{"error": "no room in /home/ann"}, {"error": null}]});
        let clean = |why: &str| why.replace("/home/ann", "~");
        without_folders(&mut reply, &clean);
        assert_eq!(
            reply,
            json!({"id": "a", "title": "/ la la", "file": "Song.mp4",
                "pictures": [{"file": "a-1.jpg", "seed": 3}, {"file": "b.png"}],
                "making": [{"error": "no room in ~"}, {"error": null}]})
        );
        let mut status = json!({"state": "failed", "problem": "/home/ann/lm is broken",
            "failure": {"cause": "/home/ann/lm is broken"}});
        without_folders(&mut status, &clean);
        assert_eq!(
            status,
            json!({"state": "failed", "problem": "~/lm is broken", "failure": {"cause": "~/lm is broken"}})
        );
    }

    #[test]
    fn a_card_shows_the_folder_of_an_export_and_of_nothing_else() {
        let file = std::env::temp_dir().join("Film.mp4");
        let same = |text: &str| text.to_owned();
        let export = json!({"file": file});
        assert_eq!(card(export.clone(), &same), export);
        assert_eq!(
            card(json!({"film": {"song": "a", "file": file}}), &same),
            json!({"film": {"song": "a", "file": "Film.mp4"}})
        );
        assert_eq!(card(Value::Null, &same), Value::Null);
        assert_eq!(card(json!("a"), &same), Value::Null);
    }

    #[test]
    fn a_step_tells_what_it_is_about_and_never_an_id() {
        let song = "0123456789abcdef0123456789abcdef";
        let title = |id: &str| match id {
            "a1" => Some("Verse one".to_owned()),
            id => (id == song).then(|| "Snow".to_owned()),
        };
        let about = |given: Value| about(&given, &title);
        for (given, says) in [
            (
                json!({"lyrics": "[Verse]\nla", "description": " slow\n folk "}),
                Some("slow folk"),
            ),
            (json!({"song": song}), Some("Snow")),
            (json!({"song": song, "title": "Rain"}), Some("Rain")),
            (json!({"song": "ffffffffffffffffffffffffffffff00"}), None),
            (json!({"kind": "song", "what": song}), Some("Snow")),
            (
                json!({"items": [{"kind": "video", "text": "A lake"}]}),
                Some("A lake"),
            ),
            (json!({"clip": "a1", "start": 3}), Some("Verse one")),
            (json!({"clip": "b2", "start": 3}), None),
            (
                json!({"ops": [{"op": "gap", "at": 3}, {"op": "set", "clips": ["a1", "b2"], "fadeIn": 1}]}),
                Some("Verse one + 1"),
            ),
            (
                json!({"ops": [{"op": "remove", "clip": "b2"}, {"op": "gap", "at": 3}]}),
                Some("× 2"),
            ),
            (
                json!({"ops": [{"op": "place", "id": "c3", "source": {"kind": "theme", "id": "ocean"}}]}),
                Some("ocean"),
            ),
            (json!({"kind": "voice", "installed": true}), Some("voice")),
            (json!({"description": ""}), None),
            (json!({}), None),
        ] {
            assert_eq!(about(given).as_deref(), says);
        }
        let long = about(json!({"text": "雪".repeat(500)})).unwrap();
        assert_eq!(long.chars().count(), ABOUT);
        assert!(long.ends_with('…'));
        let fits = "雪".repeat(ABOUT);
        assert_eq!(about(json!({"text": fits})), Some(fits));
    }

    #[test]
    fn a_file_of_pi_is_used_only_while_it_is_known_what_is_in_it() {
        let folder = std::env::temp_dir().join(format!("acemusic-talk-{}", new_id()));
        fs::create_dir_all(&folder).unwrap();
        let write = |name: &str, cwd: &Path| {
            let head = json!({"type": "session", "cwd": cwd});
            fs::write(folder.join(name), format!("{head}\n")).unwrap();
        };
        let mut talk = Talk::new();
        let session = |talk: &mut Talk| super::session(&folder, talk, 32_000).clone();
        let begun = session(&mut talk);
        assert_eq!(begun.seen, Some(0));
        write(&begun.file, &folder);
        talk.session.as_mut().unwrap().seen = Some(4);
        assert_eq!(session(&mut talk).seen, Some(4));

        // It ended in the middle of its work.
        talk.session.as_mut().unwrap().seen = None;
        let next = session(&mut talk);
        assert_ne!(next.file, begun.file);
        assert!(!folder.join(&begun.file).exists());

        // pi opens none that was begun in a folder that is gone.
        write(&next.file, &folder.join("gone"));
        talk.session.as_mut().unwrap().seen = Some(4);
        assert_eq!(session(&mut talk).seen, Some(0));
        fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn the_bridge_knows_the_line_that_tells_how_things_stand() {
        let bridge = include_str!("../pi-bridge.mjs");
        assert!(bridge.contains(&format!("\"{STANDING}\"")));
    }

    #[test]
    fn the_ids_of_songs_are_known_from_words() {
        assert!(an_id("0123456789abcdef0123456789abcdef"));
        for words in ["Snow", "decade", "bad", "1999", "90 BPM"] {
            assert!(!an_id(words), "{words}");
        }
    }
}
