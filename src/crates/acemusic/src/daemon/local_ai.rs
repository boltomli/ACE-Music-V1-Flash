//! The assistant of the page: a language model that works with the same tools as the assistants
//! outside (`acemusic mcp`), and writes the words of the song form. This file chooses the model and
//! answers the page. The conversations are kept in `talks.rs`, and `turn.rs` does the work on what
//! the user said.
use super::{
    App,
    agent::Sight,
    new_id, own_skills, pi,
    pictures::{jpeg_size, models_root},
    song_words::Request,
    valid_id,
};
use acemusic::{
    language::{self, Model},
    llama,
};
use anyhow::{Context, Result, bail, ensure};
use base64::{Engine, prelude::BASE64_STANDARD};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    thread,
    time::{Duration, Instant},
};
use talks::{Said, Talk, Talks};

mod history;
mod talks;
mod turn;

pub(super) use turn::wake;

/// The song form's place among the conversations. It lasts as long as the service.
const FORM: &str = "write";
/// Replies in a row without a word from the user. A model that goes in circles ends here.
pub(super) const TURNS: usize = 30;
/// Errors in a row after which more tries only take time.
pub(super) const WRONG: usize = 6;
/// What a tool may tell, in letters.
const TOLD: usize = 7_000;
/// How many pictures can go with a message.
const PICTURES: usize = 4;
/// How much a model may think before one step, in bytes.
const THOUGHT: usize = 12_000;
/// How long the end of the service waits for the turns at work. pi is given half of it to end.
const END: Duration = Duration::from_secs(10);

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
    talks: Talks,
    /// How many turns are at work.
    busy: AtomicUsize,
    pull: Mutex<Pull>,
    cancel: Mutex<Arc<AtomicBool>>,
}

impl LocalAi {
    /// `library` is the folder the songs are in, which the conversations are kept beside.
    pub(super) fn new(port: u16, library: &Path) -> Self {
        pi::begin(port);
        let talks = Talks::new(library.join("assistant"));
        talks.place(FORM, Talk::new());
        Self {
            port,
            talks,
            busy: AtomicUsize::new(0),
            pull: Mutex::default(),
            cancel: Mutex::default(),
        }
    }

    /// The service is closing: a download goes on with the next one only when it is asked for.
    pub(super) fn stop(&self) {
        self.cancel.lock().unwrap().store(true, Ordering::Release);
    }

    /// The service ends: wait until the turns have written down how far they came. After this the
    /// conversations belong to the next one.
    pub(super) fn rest(&self) {
        let since = Instant::now();
        while self.busy.load(Ordering::Acquire) > 0 && since.elapsed() < END {
            thread::sleep(Duration::from_millis(20));
        }
        self.talks.close();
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

/// Every model that can write now, with those that run `online`.
fn everything(
    app: &App,
    saved: &Value,
    online: impl FnOnce() -> Vec<Model> + Send,
) -> Vec<(language::Server, Option<Vec<Model>>)> {
    language::all(own_models(app), song_model(app), online, own_address(saved))
}

/// The online model the user chose, by its id.
fn chosen_online(saved: &Value) -> Option<&str> {
    let chosen = &saved["language"];
    (chosen["server"] == language::PI)
        .then(|| chosen["model"].as_str())
        .flatten()
}

/// The online models, and whether there will soon be more. While pi starts it is not known yet
/// which there are; the chosen one is among them all the same, so that the page names no other.
fn online_models(saved: &Value) -> (Vec<Model>, bool) {
    let (mut list, starting) = pi::models_so_far();
    if let Some(id) = chosen_online(saved)
        && starting
        && list.iter().all(|one| one.id != id)
        && let Some((provider, model)) = id.split_once('/')
        && acemusic::language_providers::shown(provider, model)
    {
        list.extend(pi::named(id));
    }
    (list, starting)
}

/// `GET /api/language`: the programs that answer, their models, the chosen one, what can be
/// downloaded, and a download. `starting`: the online models are not all known yet. `missing`: the
/// online model that was chosen and is not there any more.
pub(super) fn models(app: &App) -> Value {
    let saved = acemusic::settings::read();
    let starting = AtomicBool::new(false);
    let found = everything(app, &saved, || {
        let (list, more) = online_models(&saved);
        starting.store(more, Ordering::Release);
        list
    });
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
    json!({
        "servers": found.iter().map(|(server, models)| server.shown(models.as_deref())).collect::<Vec<_>>(),
        "missing": chosen_online(&saved).filter(|_| chosen.is_none()),
        "starting": starting,
        "chosen": chosen.map(|one| json!({"server": one.server, "model": one.id, "name": one.title(), "tools": one.tools, "edits": one.edits()})),
        "address": own_address(&saved),
        "library": library,
        "pull": pull(app),
    })
}

/// Whether another conversation than the one that asks is being answered.
pub(super) fn at_work(app: &App, asks: &str) -> bool {
    let talks = app.local_ai.talks.list();
    talks
        .iter()
        .any(|talk| talk["id"] != asks && talk["state"] != "" && talk["state"] != "leaving")
}

/// Whether a conversation waits for word from work that goes on after its tool.
pub(super) fn waits(app: &App) -> bool {
    app.local_ai.talks.waits()
}

/// The download that runs, or how the last one failed.
pub(super) fn pull(app: &App) -> Value {
    let pull = app.local_ai.pull.lock().unwrap();
    if pull.model.is_empty() {
        return Value::Null;
    }
    json!({"model": pull.model, "done": pull.done, "total": pull.total,
        "running": pull.running, "error": pull.error})
}

/// `POST /api/language`: choose a model, enter an address, or download a model.
pub(super) fn configure(app: &Arc<App>, data: &Value) -> Result<Value> {
    let mut saved = language::saved_choice();
    if let (Some(server), Some(model)) = (data["server"].as_str(), data["model"].as_str()) {
        language::remember(server, model)?;
        pi::choice_changed();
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
        // `keep`: whoever writes now goes on, also a model nobody chose.
        let keep = data["keep"] == true;
        let (app, model) = (app.clone(), model.to_owned());
        thread::spawn(move || {
            let done = llama::install(&model, &root, &cancel, &mut |step| {
                let mut pull = app.local_ai.pull.lock().unwrap();
                (pull.done, pull.total) = (step.bytes_done, step.bytes);
            })
            // Who downloads a model wants to use it.
            .and_then(|()| match keep {
                true => Ok(()),
                false => Ok(language::remember(language::OWN, &model)?),
            });
            pi::choice_changed();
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

/// The model that answers now, or why there is none.
fn chosen(app: &App) -> Result<Model> {
    let saved = acemusic::settings::read();
    // Of an online model only the name is known here. The turn waits for pi to tell the rest.
    chosen_online(&saved)
        .and_then(pi::named)
        .or_else(|| language::choose(&everything(app, &saved, Vec::new), &saved["language"]))
        .context("No language model was found on this computer")
}

fn short(text: &str, most: usize) -> String {
    match text.char_indices().nth(most) {
        Some((end, _)) => format!("{}… (cut here)", &text[..end]),
        None => text.into(),
    }
}

/// `GET /api/assistant/talks`: the conversations, the newest first.
pub(super) fn list(app: &App) -> Value {
    // Whoever opens the assistant is about to say something.
    pi::ahead();
    json!({"talks": app.local_ai.talks.list()})
}

/// `GET /api/assistant?talk=…&since=…`: a conversation, or only its state while nothing is new.
/// With `place=write` it is the song form.
pub(super) fn talk(app: &App, query: &HashMap<String, String>) -> Result<Value> {
    let since = query.get("since").and_then(|text| text.parse().ok());
    let id = match query.get("place") {
        Some(place) => form(place)?,
        None => query.get("talk").context("Choose a conversation")?,
    };
    pi::ahead();
    app.local_ai.talks.view(id, since)
}

fn form(place: &str) -> Result<&'static str> {
    ensure!(place == FORM, "Not found");
    Ok(FORM)
}

/// `POST /api/assistant`: say something, answer a question, stop, try again, or name or remove a
/// conversation. Without `talk` a new one begins.
pub(super) fn say(app: &Arc<App>, data: &Value) -> Result<Value> {
    if let Some(place) = data["place"].as_str() {
        form(place)?;
        return write(app, data);
    }
    let talks = &app.local_ai.talks;
    let id = data["talk"].as_str();
    // The form has a conversation of its own, with other rules and without tools.
    ensure!(id != Some(FORM), "Choose a conversation");
    if let Some(text) = data["text"].as_str() {
        let said = said(app, text, data)?;
        let pictures = sent(&data["pictures"])?;
        if pictures.is_empty() {
            return speak(app, id, Some(said));
        }
        return show(app, id, said, pictures);
    }
    let id = id.context("Choose a conversation")?;
    if data["delete"] == true {
        talks.remove(id)?;
        return Ok(list(app));
    }
    if data["again"] == true {
        return speak(app, Some(id), None);
    }
    if data["stop"] == true {
        // What waited is dropped: whoever stops the work wants no more of it. The page can put it
        // back where it was written.
        let unsaid = talks.keep(id, Talk::end)?;
        let mut view = talks.view(id, None)?;
        view["unsaid"] = unsaid.into_iter().map(|one| one.text).collect();
        return Ok(view);
    }
    if let Some(agreed) = data["agree"].as_bool() {
        talks.change(id, |talk| {
            // An answer to an earlier question says nothing about this one.
            if talk
                .asking
                .as_ref()
                .is_some_and(|one| one["ask"] == data["ask"])
            {
                talk.agreed = Some(agreed);
            }
        })?;
    } else if let Some(title) = data["title"].as_str() {
        let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
        ensure!(!title.is_empty(), "Give it a name");
        talks.keep(id, |talk| talk.title = title.chars().take(200).collect())?;
    } else {
        bail!("Say what you want");
    }
    talks.view(id, None)
}

/// What the user says, with the songs that go with it.
fn said(app: &App, text: &str, data: &Value) -> Result<Said> {
    let mut songs = Vec::new();
    let store = app.store.lock().unwrap();
    for id in data["songs"].as_array().into_iter().flatten() {
        let song = store.get(id.as_str().unwrap_or_default())?;
        songs.push(json!({"id": song.id, "title": song.song["title"]}));
    }
    let skills = data["skills"].as_array().into_iter().flatten();
    let skills = skills.map(|name| own_skills::known(name.as_str().unwrap_or_default()));
    Ok(Said {
        text: checked(text)?,
        songs,
        skills: skills.collect::<Result<_>>()?,
        pictures: Vec::new(),
        sight: Sight::read(&data["sight"]),
    })
}

/// The pictures that come with a message, each with its title.
fn sent(given: &Value) -> Result<Vec<(String, Vec<u8>)>> {
    let given = given.as_array().map(Vec::as_slice).unwrap_or_default();
    ensure!(
        given.len() <= PICTURES,
        "At most {PICTURES} pictures can go with a message"
    );
    given
        .iter()
        .map(|one| {
            let bytes = BASE64_STANDARD
                .decode(one["data"].as_str().unwrap_or_default())
                .ok()
                .filter(|bytes| jpeg_size(bytes).is_some())
                .context("The picture must be a JPEG file")?;
            let title = one["title"].as_str().unwrap_or_default();
            let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
            let title = match title.as_str() {
                "" => "Picture".into(),
                title => title.chars().take(120).collect(),
            };
            Ok((title, bytes))
        })
        .collect()
}

/// `speak` with pictures, which are written down first. They go again when it was not heard.
fn show(
    app: &Arc<App>,
    id: Option<&str>,
    mut said: Said,
    pictures: Vec<(String, Vec<u8>)>,
) -> Result<Value> {
    let talks = &app.local_ai.talks;
    let own = match id {
        Some(id) => {
            talks.view(id, None)?;
            id.to_owned()
        }
        None => {
            chosen(app)?;
            talks.begin()
        }
    };
    let folder = talks.folder(&own);
    let mut files = Vec::new();
    let mut write = || -> Result<()> {
        pi::private(&folder)?;
        for (title, bytes) in &pictures {
            let name = format!("picture-{}.jpg", new_id());
            files.push(folder.join(&name));
            std::fs::write(folder.join(&name), bytes)?;
            said.pictures.push(json!({"title": title, "file": name}));
        }
        Ok(())
    };
    let done = write()
        .context("The picture could not be saved")
        .and_then(|()| speak(app, Some(&own), Some(said)));
    if done.is_err() {
        for file in files {
            let _ = std::fs::remove_file(file);
        }
        if id.is_none() {
            let _ = talks.remove(&own);
        }
    }
    done
}

/// `GET /api/assistant/picture?talk=…&name=…`: a picture that was added to a conversation.
pub(super) fn picture(app: &App, query: &HashMap<String, String>) -> Option<PathBuf> {
    let (talk, name) = (query.get("talk")?, query.get("name")?);
    let known = valid_id(talk) && talks::is_picture(name);
    let file = known.then(|| app.local_ai.talks.folder(talk).join(name))?;
    file.is_file().then_some(file)
}

/// The picture of a conversation that a model names by its title or the beginning of its id: the
/// title and the file. Of several with one title the last.
pub(super) fn attached(app: &App, talk: &str, wanted: &str) -> Result<(String, PathBuf)> {
    let wanted = wanted.trim().to_lowercase();
    let text = |one: &Value, name: &str| one[name].as_str().unwrap_or_default().to_owned();
    let all = app.local_ai.talks.look(talk, |talk| {
        let shown = talk.shown.iter().filter_map(|one| {
            let pictures = one["pictures"].as_array();
            pictures.filter(|_| one["role"] == "user")
        });
        let all = shown.flatten();
        all.map(|one| (text(one, "title"), text(one, "file")))
            .collect::<Vec<_>>()
    });
    let all = all.unwrap_or_default();
    ensure!(
        !all.is_empty(),
        "The user has added no picture to this conversation. They can with + below the text"
    );
    let named = all
        .iter()
        .rfind(|(title, _)| !wanted.is_empty() && title.to_lowercase() == wanted);
    let begins = |file: &str| {
        let id = file.strip_prefix("picture-").unwrap_or(file);
        wanted.len() >= 4 && (id.starts_with(&wanted) || file.starts_with(&wanted))
    };
    let found = named
        .or_else(|| all.iter().rfind(|(_, file)| begins(file)))
        .with_context(|| {
            let known = all.iter().map(|(title, file)| {
                let id = file.strip_prefix("picture-").unwrap_or(file);
                format!("{title} (id {})", id.get(..8).unwrap_or(id))
            });
            format!(
                "There is no such picture. There are: {}",
                known.collect::<Vec<_>>().join(", ")
            )
        })?;
    let file = app.local_ai.talks.folder(talk).join(&found.1);
    ensure!(file.is_file(), "This picture is not there any more");
    Ok((found.0.clone(), file))
}

fn checked(text: &str) -> Result<String> {
    let text = text.trim();
    ensure!(!text.is_empty(), "Say what you want");
    ensure!(text.chars().count() <= 8_000, "This is too long");
    Ok(text.into())
}

/// Give the assistant something to do: what was `said`, or once more what did not work. While it is
/// at work, what is said waits for the next step.
fn speak(app: &Arc<App>, id: Option<&str>, mut said: Option<Said>) -> Result<Value> {
    let talks = &app.local_ai.talks;
    let mut wait = |id: &str| {
        talks.keep(id, |talk| {
            let waits = !talk.state.is_empty();
            talk.queued.extend(said.take_if(|_| waits));
            waits
        })
    };
    if let Some(id) = id
        && wait(id)?
    {
        return talks.view(id, None);
    }
    let model = chosen(app)?;
    let id = id.map_or_else(|| talks.begin(), String::from);
    let begun = talks.keep(&id, |talk| {
        ensure!(
            said.is_some() || talk.error.is_some(),
            "There is nothing to try again"
        );
        // Somebody else can have said something meanwhile.
        let idle = talk.state.is_empty();
        if let Some(said) = said.as_ref().filter(|_| idle) {
            talk.sight = said.sight.clone();
        }
        talk.queued.extend(said);
        Ok(idle.then(|| talk.start()))
    })??;
    if let Some(stop) = begun {
        turn::begin(app, &id, Ok(model), stop);
    }
    talks.view(&id, None)
}

/// The song form: write what `text` asks for, or stop.
fn write(app: &Arc<App>, data: &Value) -> Result<Value> {
    let talks = &app.local_ai.talks;
    if data["stop"] == true {
        talks.change(FORM, Talk::end)?;
        if song_model(app).is_some() {
            app.engine().call("write_words_cancel", json!({}))?;
        }
        return talks.view(FORM, None);
    }
    let text = checked(data["text"].as_str().unwrap_or_default())?;
    Request::read(&text, data)?;
    let model = chosen(app)?;
    let stop = talks.keep(FORM, |talk| {
        ensure!(talk.state.is_empty(), "The assistant is still working");
        // The form itself holds what was written before.
        *talk = Talk::new();
        talk.queued.push(Said {
            text: text.clone(),
            ..Said::default()
        });
        Ok(talk.start())
    })??;
    turn::fill(app, model, stop, text, data.clone());
    talks.view(FORM, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_answers_are_cut_between_letters() {
        assert_eq!(short("你好世界", 2), "你好… (cut here)");
        assert_eq!(short("你好", 2), "你好");
    }
}
