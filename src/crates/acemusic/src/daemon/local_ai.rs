//! The assistant of the page: a language model on this computer that writes words for a song and
//! works with the same tools as the assistants outside (`acemusic mcp`). Each project has its own
//! conversation, the page beside it another, and one more place writes the song form. They last as
//! long as the service.
use super::{
    App, film_tools,
    pictures::models_root,
    song_words::{Language, Request, Want},
};
use acemusic::{
    language::{self, Message, Model, Piece},
    llama,
};
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::Duration,
};

/// The song form's place among the conversations.
const FORM: &str = "write";
/// Replies in a row without a word from the user. A model that goes in circles ends here.
const TURNS: usize = 30;
/// Errors in a row after which more tries only take time.
const WRONG: usize = 6;
/// What a tool may tell, in letters.
const TOLD: usize = 7_000;
/// How much a model may think before one step, in bytes.
const THOUGHT: usize = 12_000;
const RULES: &str = "You are the assistant inside ACE Music, a program on the user's computer that makes songs, artwork and films. You work by calling tools; you cannot do anything you have no tool for, and then you say so. \
Do what the user asks and nothing else. When something small is unclear, choose sensibly and say what you chose. Never say something is done before a tool said so. When a tool answers with an error, read it, correct the call and try again, at most three times. \
Answer in the user's language, in one to three short sentences without headings, tables or ids.";
const MUSIC: &str = "Songs: write the description yourself in English (style, instruments, mood, voice, tempo in BPM) and the lyrics in the language the user wants, each section under a tag on its own line such as [Verse], [Chorus] or [Bridge]. Leave lyrics out only for an instrumental. A finished song appears in the library by itself.";
const FILM: &str = "You are in the editor, with one project open. Its tools change that project at once and the user sees it. Times are seconds. Use the clip and track ids of the project below exactly. To make a clip longer or shorter, trim it. When the steps of a request do not depend on each other, call their tools together. To take a change back use undo_project_change.";
#[derive(Default)]
struct Talk {
    /// What the model is given, without the instructions.
    messages: Vec<Message>,
    /// What the user sees: `{"role": "user" | "assistant", "text"}` and the steps between.
    shown: Vec<Value>,
    draft: String,
    /// `thinking`, `writing`, `working` or `asking`; nothing while it is the user's turn.
    state: &'static str,
    /// What a tool that takes long says about itself.
    progress: String,
    error: Option<String>,
    revision: u64,
    stop: Arc<AtomicBool>,
    /// The user's answer to a song that costs money.
    agreed: Option<bool>,
}

#[derive(Default)]
struct Pull {
    model: String,
    done: u64,
    total: u64,
    running: bool,
    error: Option<String>,
}

pub(super) struct LocalAi {
    port: u16,
    talks: Mutex<HashMap<String, Talk>>,
    pull: Mutex<Pull>,
    cancel: Mutex<Arc<AtomicBool>>,
}

impl LocalAi {
    pub(super) fn new(port: u16) -> Self {
        Self {
            port,
            talks: Mutex::default(),
            pull: Mutex::default(),
            cancel: Mutex::default(),
        }
    }

    fn with<T>(&self, place: &str, act: impl FnOnce(&mut Talk) -> T) -> T {
        let mut talks = self.talks.lock().unwrap();
        let talk = talks.entry(place.into()).or_default();
        talk.revision += 1;
        act(talk)
    }
}

fn own_address(saved: &Value) -> Option<&str> {
    saved["language"]["address"].as_str()
}

/// The models downloaded in Setup or Settings, the recommended one first.
fn own_models(app: &App) -> Vec<Model> {
    if llama::engine().is_none() {
        return Vec::new();
    }
    let Ok(root) = models_root(app) else {
        return Vec::new();
    };
    llama::installed(&root)
        .into_iter()
        .filter_map(|id| Some((id, llama::model(id).ok()?)))
        .map(|(id, model)| Model::own(id, model.name(), model.size()))
        .collect()
}

/// ACE-Step 1.5 while it is loaded: it was also trained to write the words of its songs.
fn song_model(app: &App) -> Option<Model> {
    let info = app.info.lock().unwrap();
    (info["readiness"] == "ready" && info["model"] == "ace-step-1.5")
        .then(|| Model::of_songs("ace-step-1.5", "ACE-Step 1.5"))
}

/// Every model that can write now.
fn everything(app: &App, saved: &Value) -> Vec<(language::Server, Option<Vec<Model>>)> {
    language::all(own_models(app), song_model(app), own_address(saved))
}

/// `GET /api/language`: the programs that answer, their models, the chosen one, what can be
/// downloaded, and a download.
pub(super) fn models(app: &App) -> Value {
    let saved = acemusic::settings::read();
    let found = everything(app, &saved);
    let chosen = language::choose(&found, &saved["language"]);
    let mut library = llama::cards();
    for (id, card) in library["models"].as_object_mut().into_iter().flatten() {
        card["here"] = json!(
            found[0]
                .1
                .as_ref()
                .is_some_and(|own| own.iter().any(|one| one.id == *id))
        );
    }
    let pull = app.local_ai.pull.lock().unwrap();
    json!({
        "servers": found.iter().map(|(server, models)| server.shown(models.as_deref())).collect::<Vec<_>>(),
        "chosen": chosen.map(|one| json!({"server": one.server, "model": one.id, "name": one.title(), "tools": one.tools, "edits": one.edits()})),
        "address": own_address(&saved),
        "library": library,
        "pull": (!pull.model.is_empty()).then(|| json!({"model": pull.model, "done": pull.done,
            "total": pull.total, "running": pull.running, "error": pull.error})),
    })
}

/// `POST /api/language`: choose a model, enter an address, or download a model.
pub(super) fn configure(app: &Arc<App>, data: &Value) -> Result<Value> {
    let mut saved = language::saved_choice();
    if let (Some(server), Some(model)) = (data["server"].as_str(), data["model"].as_str()) {
        language::remember(server, model)?;
    } else if let Some(typed) = data["address"].as_str() {
        if typed.trim().is_empty() {
            saved.as_object_mut().unwrap().remove("address");
        } else {
            let address = language::address(typed)?;
            let all = language::servers(Some(&address));
            ensure!(
                all.iter()
                    .any(|one| one.address == address && one.models().is_some()),
                "No language model answers at this address"
            );
            saved["address"] = json!(address);
        }
        acemusic::settings::merge(&json!({"language": saved}))?;
    } else if let Some(model) = data["pull"].as_str() {
        llama::check(&[model.to_owned()])?;
        let root = models_root(app)?;
        let cancel = Arc::new(AtomicBool::new(false));
        {
            let mut pull = app.local_ai.pull.lock().unwrap();
            ensure!(!pull.running, "Another model is being downloaded");
            *pull = Pull {
                model: model.into(),
                running: true,
                ..Pull::default()
            };
            *app.local_ai.cancel.lock().unwrap() = cancel.clone();
        }
        let (app, model) = (app.clone(), model.to_owned());
        thread::spawn(move || {
            let done = llama::install(&model, &root, &cancel, &mut |step| {
                let mut pull = app.local_ai.pull.lock().unwrap();
                (pull.done, pull.total) = (step.bytes_done, step.bytes);
            })
            // Who downloads a model wants to use it.
            .and_then(|()| Ok(language::remember(language::OWN, &model)?));
            let mut pull = app.local_ai.pull.lock().unwrap();
            match done {
                Err(error) if !cancel.load(Ordering::Acquire) => {
                    pull.running = false;
                    pull.error = Some(format!("{error:#}"));
                }
                _ => *pull = Pull::default(),
            }
        });
    } else if data["stop"] == true {
        app.local_ai
            .cancel
            .lock()
            .unwrap()
            .store(true, Ordering::Release);
    } else {
        bail!("Choose a model");
    }
    Ok(models(app))
}

fn place(value: Option<&str>, app: &App) -> Result<String> {
    let place = value.unwrap_or_default();
    ensure!(
        place.is_empty()
            || place == FORM
            || (place
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
                && app.projects().join(place).is_dir()),
        "Not found"
    );
    Ok(place.into())
}

fn view(app: &App, place: &str, since: Option<u64>) -> Value {
    let talks = app.local_ai.talks.lock().unwrap();
    let nothing = Talk::default();
    let talk = talks.get(place).unwrap_or(&nothing);
    if since == Some(talk.revision) {
        return json!({"revision": talk.revision, "state": talk.state});
    }
    json!({"revision": talk.revision, "state": talk.state, "messages": talk.shown, "draft": talk.draft,
        "progress": talk.progress, "error": talk.error})
}

/// `GET /api/assistant?place=…&since=…`: the conversation, or only its state while nothing is new.
pub(super) fn talk(app: &App, query: &HashMap<String, String>) -> Result<Value> {
    let place = place(query.get("place").map(String::as_str), app)?;
    let since = query.get("since").and_then(|text| text.parse().ok());
    Ok(view(app, &place, since))
}

/// `POST /api/assistant`: say something, answer a question about money, stop, or begin anew.
pub(super) fn say(app: &Arc<App>, data: &Value) -> Result<Value> {
    let place = place(data["place"].as_str(), app)?;
    let ai = &app.local_ai;
    if data["stop"] == true || data["clear"] == true {
        ai.with(&place, |talk| {
            talk.stop.store(true, Ordering::Release);
            if data["clear"] == true {
                // Whoever still works on it sees its own `stop` and leaves the new one alone.
                *talk = Talk {
                    revision: talk.revision,
                    ..Talk::default()
                };
            }
        });
        if place == FORM && song_model(app).is_some() {
            app.engine().call("write_words_cancel", json!({}))?;
        }
        return Ok(view(app, &place, None));
    }
    if let Some(agreed) = data["agree"].as_bool() {
        ai.with(&place, |talk| {
            if talk.state == "asking" {
                talk.agreed = Some(agreed);
            }
        });
        return Ok(view(app, &place, None));
    }
    let text = data["text"].as_str().unwrap_or_default().trim().to_owned();
    ensure!(!text.is_empty(), "Say what you want");
    ensure!(text.chars().count() <= 8_000, "This is too long");
    Request::read(&text, data)?;
    let saved = acemusic::settings::read();
    let model = language::choose(&everything(app, &saved), &saved["language"])
        .context("No language model was found on this computer")?;
    let stop = ai.with(&place, |talk| {
        ensure!(talk.state.is_empty(), "The assistant is still working");
        if place == FORM {
            // The form itself holds what was written before.
            *talk = Talk {
                revision: talk.revision,
                ..Talk::default()
            };
        }
        talk.stop = Arc::default();
        (talk.state, talk.error, talk.agreed) = ("thinking", None, None);
        talk.shown.push(json!({"role": "user", "text": text}));
        Ok(talk.stop.clone())
    })?;
    let turn = Turn {
        app: app.clone(),
        place: place.clone(),
        model,
        stop,
        tools: crate::mcp::Server::here(Some(acemusic::address::url(ai.port)))?,
    };
    let data = data.clone();
    thread::spawn(move || {
        let done = if turn.place == FORM {
            turn.write(&text, &data)
        } else {
            turn.work(&text, &data)
        };
        turn.tell(|talk| {
            let draft = std::mem::take(&mut talk.draft);
            // What was said until the user stopped it stays.
            if !draft.trim().is_empty() {
                talk.shown.push(json!({"role": "assistant", "text": draft}));
                talk.messages.push(Message::new("assistant", draft));
            }
            talk.state = "";
            talk.progress.clear();
            talk.error = done.err().map(|error| format!("{error:#}"));
        });
    });
    Ok(view(app, &place, None))
}

/// The work on one request.
struct Turn {
    app: Arc<App>,
    place: String,
    model: Model,
    stop: Arc<AtomicBool>,
    tools: crate::mcp::Server,
}

fn short(text: &str, most: usize) -> String {
    match text.char_indices().nth(most) {
        Some((end, _)) => format!("{}… (cut here)", &text[..end]),
        None => text.into(),
    }
}

/// The tools for a place, without what is filled in here: which project, who works on it, where a
/// file goes. Money is asked of the user, never of the model.
fn tools(film: bool, sees: bool) -> Vec<Value> {
    let wanted: &[&str] = if film {
        &[
            "read_project",
            "make_for_project",
            "look_at_project",
            "undo_project_change",
            "caption_project",
            "export_project",
            "list_songs",
            "show_song",
        ]
    } else {
        &[
            "make_song",
            "list_songs",
            "show_song",
            "draw_artwork",
            "make_music_video",
            "new_project",
        ]
    };
    let Value::Array(all) = crate::mcp::tools() else {
        return Vec::new();
    };
    let own = if film {
        film_tools::tools()
    } else {
        Vec::new()
    };
    own.into_iter()
        .chain(all.into_iter().filter(|tool| {
            let name = tool["name"].as_str().unwrap_or_default();
            wanted.contains(&name) && (sees || name != "look_at_project")
        }))
        .map(|mut tool| {
            let hidden = [
                "project", "by", "folder", "paid", "note", "doing", "format", "base",
            ];
            let schema = &mut tool["inputSchema"];
            if let Some(fields) = schema["properties"].as_object_mut() {
                fields.retain(|name, _| !hidden.contains(&name.as_str()));
            }
            if let Some(needed) = schema["required"].as_array_mut() {
                needed.retain(|name| !hidden.contains(&name.as_str().unwrap_or_default()));
            }
            tool
        })
        .collect()
}

impl Turn {
    fn stopped(&self) -> bool {
        self.stop.load(Ordering::Acquire) || self.app.closing.load(Ordering::Acquire)
    }

    /// Change the conversation, unless it was begun anew meanwhile.
    fn tell(&self, act: impl FnOnce(&mut Talk)) {
        let mut talks = self.app.local_ai.talks.lock().unwrap();
        if let Some(talk) = talks
            .get_mut(&self.place)
            .filter(|talk| Arc::ptr_eq(&talk.stop, &self.stop))
        {
            talk.revision += 1;
            act(talk);
        }
    }

    fn ask(&self, messages: &[Message], tools: &[Value], think: bool) -> Result<Message> {
        self.tell(|talk| talk.state = "thinking");
        let mut thought = 0;
        let mut model = self.model.clone();
        // Kept loaded until the reply is there.
        let _using = if model.server == language::OWN {
            let root = models_root(&self.app)?;
            let using = self.app.writer.ready(&model.id, &root, || self.stopped())?;
            model.server.clone_from(&using.address);
            Some(using)
        } else {
            None
        };
        let said = language::reply(&model, messages, tools, think, |piece| {
            match piece {
                Piece::Text(text) => self.tell(|talk| {
                    talk.state = "writing";
                    talk.draft.push_str(text);
                }),
                Piece::Thought(text) => thought += text.len(),
            }
            !self.stopped() && thought < THOUGHT
        })?;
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

    fn rules(&self, data: &Value) -> String {
        let film = !self.place.is_empty();
        let mut text = format!("{RULES}\n\n{}", if film { FILM } else { MUSIC });
        if film {
            let now = self
                .tools
                .call("read_project", &json!({"project": self.place}))
                .map(|project| project.to_string())
                .unwrap_or_default();
            if now.chars().count() <= TOLD {
                text.push_str(&format!("\n\nThe project now: {now}"));
            } else {
                text.push_str("\n\nThe project is large: read_project shows it.");
            }
            if let Some(at) = data["at"].as_f64() {
                text.push_str(&format!("\nThe playhead is at {at:.2} seconds."));
            }
            if let Some(clips) = data["selected"].as_array().filter(|list| !list.is_empty()) {
                text.push_str(&format!(
                    "\nThe user has selected these clips, and means them with 'this': {}.",
                    json!(clips)
                ));
            }
        } else if let Some(song) = data["song"].as_str() {
            text.push_str(&format!(
                "\nThe song {song} is open. The user means it with 'this song'."
            ));
        }
        text
    }

    /// Answer a request, with as many steps as it needs.
    fn work(&self, text: &str, data: &Value) -> Result<()> {
        ensure!(
            self.model.tools,
            "{} cannot use tools. Choose another model in Settings",
            self.model.title()
        );
        let tools = tools(!self.place.is_empty(), self.model.vision);
        let mut messages = vec![Message::new("system", self.rules(data))];
        self.tell(|talk| {
            talk.messages.push(Message::new("user", text));
            messages.extend(talk.messages.iter().cloned());
        });
        let keep = |messages: &mut Vec<Message>, message: Message| {
            self.tell(|talk| talk.messages.push(message.clone()));
            messages.push(message);
        };
        let mut wrong = 0;
        for _ in 0..TURNS {
            ensure!(
                wrong < WRONG,
                "The assistant could not do this. Say it in another way or choose a larger model"
            );
            let said = self.ask(&messages, &tools, true)?;
            if self.stopped() {
                return Ok(());
            }
            if said.calls.is_empty() {
                ensure!(
                    !said.text.trim().is_empty(),
                    "The language model gave no answer. Try again or choose another model"
                );
                return Ok(());
            }
            self.tell(|talk| {
                talk.draft.clear();
                if !said.text.trim().is_empty() {
                    talk.shown
                        .push(json!({"role": "assistant", "text": said.text.trim()}));
                }
            });
            let calls = said.calls.clone();
            keep(&mut messages, said);
            let mut pictures = Vec::new();
            for call in calls {
                let known = tools.iter().any(|tool| tool["name"] == call.name.as_str());
                let edits = known && film_tools::has(&call.name);
                let shown = if edits { "edit_project" } else { &call.name };
                self.tell(|talk| {
                    talk.state = "working";
                    talk.shown
                        .push(json!({"role": "step", "name": shown, "state": "working"}));
                });
                let done = if self.stopped() {
                    Err(anyhow::anyhow!("Stopped by the user"))
                } else if !known {
                    Err(anyhow::anyhow!("There is no tool {}", call.name))
                } else {
                    self.call(&call.name, call.given)
                };
                self.tell(|talk| {
                    talk.progress.clear();
                    if let Some(step) = talk.shown.last_mut() {
                        step["state"] = json!(if done.is_ok() { "done" } else { "failed" });
                        match &done {
                            Ok(reply) => {
                                for (from, to) in [
                                    ("id", "id"),
                                    ("name", "title"),
                                    ("title", "title"),
                                    ("file", "file"),
                                ] {
                                    if reply[from].is_string() {
                                        step[to] = reply[from].clone();
                                    }
                                }
                            }
                            Err(error) => step["error"] = json!(short(&format!("{error:#}"), 300)),
                        }
                    }
                });
                wrong = if done.is_ok() { 0 } else { wrong + 1 };
                let answer = match done {
                    Ok(reply) if reply["picture"].is_string() => {
                        pictures.push(reply["picture"].as_str().unwrap().to_owned());
                        "The picture follows.".into()
                    }
                    Ok(reply) => short(&reply.to_string(), TOLD),
                    Err(error) => format!("Error: {}", short(&format!("{error:#}"), 2_000)),
                };
                keep(
                    &mut messages,
                    Message {
                        answers: Some((call.id, call.name)),
                        ..Message::new("tool", answer)
                    },
                );
            }
            if !pictures.is_empty() {
                // An older look at the film would only be mistaken for the film as it is.
                messages.iter_mut().for_each(|one| one.pictures.clear());
                messages.retain(|one| one.role != "user" || !one.text.is_empty());
                messages.push(Message {
                    pictures,
                    ..Message::new("user", "The frames of the film as it is now.")
                });
            }
            if self.stopped() {
                return Ok(());
            }
        }
        bail!("The assistant stopped after {TURNS} steps. Say how to go on")
    }

    /// Run a tool to its end, however long it takes.
    fn call(&self, name: &str, given: Value) -> Result<Value> {
        ensure!(given.is_object(), "The arguments are not valid JSON");
        let (name, mut given) = match film_tools::change(name, &given)? {
            Some(op) if !self.place.is_empty() => ("edit_project", json!({"ops": [op]})),
            _ => (name, given),
        };
        let film = !self.place.is_empty();
        if film {
            given["project"] = json!(self.place);
            given["by"] = json!("Assistant");
        }
        // Only the user can agree to pay.
        given.as_object_mut().unwrap().remove("paid");
        for item in given["items"].as_array_mut().into_iter().flatten() {
            item.as_object_mut().map(|item| item.remove("paid"));
        }
        // These need the graphics card, which a language model may fill.
        if matches!(
            name,
            "make_song" | "draw_artwork" | "make_for_project" | "caption_project"
        ) {
            language::unload(&self.model);
            self.app.writer.make_way();
        }
        // The library keeps songs and pictures; only films are files the user asked for.
        let passing = matches!(name, "make_song" | "draw_artwork").then(|| {
            std::env::temp_dir().join(format!("acemusic-assistant-{:016x}", rand::random::<u64>()))
        });
        if let Some(folder) = &passing {
            given["folder"] = json!(folder);
        }
        let _swept = Swept(passing.clone());
        let mut reply = match self.tools.call(name, &given) {
            Err(error) if format!("{error:#}").contains("paid") => {
                ensure!(self.agreed(), "The user does not want to pay for this");
                given["paid"] = json!(true);
                self.tools.call(name, &given)?
            }
            other => other?,
        };
        while reply["status"] == "working" {
            // What was begun is finished anyway; nobody waits for it any more.
            ensure!(!self.stopped(), "Stopped by the user");
            let progress = reply["progress"].as_str().unwrap_or_default().to_owned();
            self.tell(|talk| talk.progress = progress);
            reply = self.tools.wait(
                reply["work"].as_str().context("No work")?,
                Duration::from_secs(1),
            )?;
        }
        if reply["status"] == "done" {
            reply = reply["result"].take();
        }
        if passing.is_some() && reply.is_object() {
            let reply = reply.as_object_mut().unwrap();
            reply.retain(|name, _| !matches!(name.as_str(), "file" | "format" | "score_file"));
        }
        Ok(reply)
    }

    /// Wait for the user to say yes or no.
    fn agreed(&self) -> bool {
        self.tell(|talk| (talk.state, talk.agreed) = ("asking", None));
        loop {
            if self.stopped() {
                return false;
            }
            let answer = self
                .app
                .local_ai
                .talks
                .lock()
                .unwrap()
                .get(&self.place)
                .and_then(|talk| talk.agreed);
            if let Some(answer) = answer {
                self.tell(|talk| talk.state = "working");
                return answer;
            }
            thread::sleep(Duration::from_millis(150));
        }
    }
}

/// A folder that goes when the work with it ends.
struct Swept(Option<PathBuf>);
impl Drop for Swept {
    fn drop(&mut self) {
        if let Some(folder) = &self.0 {
            let _ = std::fs::remove_dir_all(folder);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_model_is_never_told_of_money_or_other_projects() {
        for (film, count) in [(true, 16), (false, 6)] {
            let list = tools(film, true);
            assert_eq!(list.len(), count);
            for tool in &list {
                for hidden in ["project", "by", "folder", "paid"] {
                    assert!(
                        tool["inputSchema"]["properties"][hidden].is_null(),
                        "{hidden}"
                    );
                    let needed = tool["inputSchema"]["required"].as_array();
                    assert!(needed.is_none_or(|list| list.iter().all(|one| one != hidden)));
                }
            }
        }
        assert!(
            tools(true, false)
                .iter()
                .all(|tool| tool["name"] != "look_at_project")
        );
    }

    #[test]
    fn long_answers_are_cut_between_letters() {
        assert_eq!(short("你好世界", 2), "你好… (cut here)");
        assert_eq!(short("你好", 2), "你好");
    }
}
