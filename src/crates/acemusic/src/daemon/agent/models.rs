//! The assistant's tools for models: which there are, how one is installed, and how one is used.
//! The list and the downloads are those of `shop.rs`, which the page shows too.
use super::super::{
    App,
    shop::{self, Chosen, KINDS, Way, size},
};
use super::{Desk, Done, Progress, Sight, tool};
use acemusic::{
    hardware::{self, Hardware},
    language,
};
use anyhow::{Result, anyhow, bail, ensure};
use serde_json::{Value, json};
use std::{
    collections::BTreeSet,
    sync::{Mutex, atomic::Ordering},
    thread,
    time::Duration,
};

pub(super) fn tools(_sight: &Sight, _model: &language::Model) -> Vec<Value> {
    every_tool()
}

pub(super) fn every_tool() -> Vec<Value> {
    let id = || json!({"type": "string", "description": "The id from list_models"});
    vec![
        tool(
            "list_models",
            "The models of this computer and those that can be installed. Without fields: for every kind what is in use, installed and suggested. Look here before you name a model or an id.",
            &[],
            json!({
                "kind": {"type": "string", "enum": KINDS.map(|(kind, _)| kind), "description": "Only models of this kind"},
                "installed": {"type": "boolean", "description": "true for only what is installed"},
                "search": {"type": "string", "description": "Words of a name, such as \"kokoro\""},
            }),
        ),
        tool(
            "install_model",
            "Download a model and what runs it. The user is shown the size and the license and decides. It takes minutes, so install only what is needed for what the user wants. When it goes on by itself, you are told how it ends.",
            &["id"],
            json!({
                "id": id(),
                "cancel": {"type": "boolean", "description": "true to stop the download of it that runs"},
            }),
        ),
        tool(
            "use_model",
            "Use an installed model for its kind from now on. Another music model starts the music service again, which takes a minute or two; the conversation goes on after it.",
            &["id"],
            json!({"id": id()}),
        ),
        tool(
            "use_model_folder",
            "Look for models in a folder the user already has on this computer, instead of downloading them. Only with a path the user wrote. The user is asked, and the service starts again; the conversation goes on after it. When the music model in use does not work from there, its Flash is taken.",
            &["folder"],
            json!({"folder": {"type": "string", "description": "The full path, exactly as the user wrote it"}}),
        ),
    ]
}

pub(super) fn has(name: &str) -> bool {
    every_tool().iter().any(|tool| tool["name"] == name)
}

pub(super) fn call(desk: &dyn Desk, name: &str, given: Value) -> Result<Done> {
    let id = given["id"].as_str().unwrap_or_default().trim();
    match name {
        "list_models" => list(desk, &given),
        "install_model" if given["cancel"] == true => {
            shop::cancel(desk.app(), id)?;
            Ok(told(
                "The download is being stopped. What arrived is kept for the next time.",
            ))
        }
        "install_model" => install(desk, id),
        "use_model" => use_model(desk, id),
        "use_model_folder" => use_folder(desk, given["folder"].as_str().unwrap_or_default()),
        _ => bail!("There is no tool {name}"),
    }
}

fn told(text: impl Into<String>) -> Done {
    Done {
        told: json!(text.into()),
        ..Done::default()
    }
}

fn card<'a>(models: impl IntoIterator<Item = &'a shop::Model>) -> Value {
    let list: Vec<_> = models.into_iter().map(short).collect();
    if list.is_empty() {
        return Value::Null;
    }
    json!({"models": list})
}

fn short(model: &shop::Model) -> Value {
    json!({"id": model.id, "name": model.name, "kind": model.kind,
        "installed": model.installed, "used": model.used})
}

/// Lines a small model still keeps in mind.
const LINES: usize = 20;
/// The models of a list that the user sees as cards.
const SHOWN: usize = 6;
/// What is told of a kind the program has no models for.
const NOTHING: &str = "this version of the program offers none, so do not look further";

fn list(desk: &dyn Desk, given: &Value) -> Result<Done> {
    let all = shop::all(desk.app())?;
    let kind = given["kind"].as_str().filter(|kind| !kind.is_empty());
    let search = given["search"].as_str().unwrap_or_default().to_lowercase();
    let running: Vec<_> = shop::states(desk.app())
        .into_iter()
        .filter(|state| state.running())
        .map(|state| format!("\n{} is being downloaded{}.", state.id, so_far(&state)))
        .collect();
    if kind.is_none() && search.is_empty() && given["installed"] != true {
        return Ok(Done {
            told: json!(format!(
                "{}\n{}{}",
                computer(hardware::known()),
                outline(&all),
                running.concat()
            )),
            card: card(all.iter().filter(|model| model.used)),
            picture: None,
        });
    }
    let mut found: Vec<_> = all
        .iter()
        .filter(|model| kind.is_none_or(|kind| model.kind == kind))
        .filter(|model| given["installed"] != true || model.installed)
        .filter(|model| {
            let named = format!("{} {}", model.id, model.name).to_lowercase();
            search.split_whitespace().all(|word| named.contains(word))
        })
        .collect();
    if found.is_empty() {
        let kind = kind.filter(|kind| all.iter().all(|model| model.kind != *kind));
        return Ok(told(match kind {
            Some(kind) => format!("Models for {kind}: {NOTHING}."),
            None => "There is no such model.".into(),
        }));
    }
    // Only the first are told, so those that are here and those to begin with come first.
    found.sort_by_key(|model| (!model.used, !model.installed, !model.recommended));
    let mut lines: Vec<_> = found
        .iter()
        .take(LINES)
        .map(|model| line(model, found.len() <= 8))
        .collect();
    if found.len() > LINES {
        lines.push(format!(
            "and {} more; search for a name to see them",
            found.len() - LINES
        ));
    }
    Ok(Done {
        told: json!(lines.join("\n") + &running.concat()),
        card: card(found.into_iter().take(SHOWN)),
        picture: None,
    })
}

/// What the models would run on.
fn computer(here: &Hardware) -> String {
    let gigabytes = |bytes: u64| format!("{:.0} GB", bytes as f64 / (1u64 << 30) as f64);
    let memory = here.ram_bytes.map(gigabytes);
    let card = match here.gpu() {
        Some(gpu) if here.unified_memory => format!("{}, which shares its memory", gpu.name),
        Some(gpu) => format!("{} with {}", gpu.name, gigabytes(gpu.total_bytes)),
        None => "none that models can use".into(),
    };
    let memory = memory.map_or(String::new(), |memory| format!("; memory: {memory}"));
    format!("Graphics card of this computer: {card}{memory}.")
}

/// A line for each kind.
fn outline(all: &[shop::Model]) -> String {
    let mut lines = vec![];
    for (kind, purpose) in KINDS {
        let models = || all.iter().filter(|model| model.kind == kind);
        let mut parts = vec![];
        if let Some(model) = models().find(|model| model.used) {
            parts.push(format!("in use {} ({})", model.id, model.name));
        }
        let mut here: Vec<_> = models()
            .filter(|model| model.installed && !model.used)
            .map(|model| match model.online {
                true => format!("{} (online)", model.id),
                false => model.id.clone(),
            })
            .collect();
        if here.len() > 6 {
            let more = here.split_off(6).len();
            parts.push(format!("installed {} and {more} more", here.join(", ")));
        } else if !here.is_empty() {
            parts.push(format!("installed {}", here.join(", ")));
        }
        // Whoever has one that does the work needs no other.
        let suggested = models()
            .find(|model| model.recommended && model.reason.is_none())
            .filter(|_| models().all(|model| !model.installed));
        if let Some(model) = suggested {
            parts.push(format!("suggested {} ({})", model.id, price(model)));
        }
        if parts.is_empty() {
            parts.push(match models().count() {
                0 => NOTHING.into(),
                count => format!("nothing installed, {count} to choose from"),
            });
        }
        lines.push(format!("{kind} ({purpose}): {}", parts.join("; ")));
    }
    lines.join("\n")
}

fn price(model: &shop::Model) -> String {
    let packages = if model.packages {
        " and Python packages"
    } else {
        ""
    };
    match model.bytes {
        Some(bytes) => format!("{}{packages}", size(bytes)),
        None => format!("size known before the download{packages}"),
    }
}

fn line(model: &shop::Model, detailed: bool) -> String {
    let mut parts = vec![];
    match (model.used, model.installed, model.online) {
        (true, ..) => parts.push("in use".into()),
        (_, true, true) => parts.push("ready, online".into()),
        (_, true, false) => parts.push("installed".into()),
        (_, false, true) => parts.push("online, needs the user's key in Settings".into()),
        (_, false, false) => parts.push(price(model)),
    }
    if model.online {
        parts.push("costs the user money".into());
    } else {
        parts.push(model.terms());
    }
    if model.recommended {
        parts.push("suggested".into());
    }
    if model.gated {
        parts.push("only with a Hugging Face account that accepted its terms".into());
    }
    if let Some(reason) = &model.reason {
        parts.push(format!("cannot run here: {reason}"));
    }
    if detailed {
        parts.extend(model.note.map(String::from));
        parts.push(model.about.chars().take(200).collect());
    }
    parts.retain(|part: &String| !part.is_empty());
    format!("{} | {} | {}", model.id, model.name, parts.join("; "))
}

/// The model with this id, or the ids it may have been meant for.
fn find(desk: &dyn Desk, id: &str) -> Result<shop::Model> {
    let mut all = shop::all(desk.app())?;
    let wanted = id.to_lowercase();
    if let Some(at) = all.iter().position(|model| {
        [&model.id, &model.name]
            .iter()
            .any(|one| one.to_lowercase() == wanted)
    }) {
        return Ok(all.swap_remove(at));
    }
    let near = near(&wanted, all.iter().map(|model| model.id.as_str()));
    if near.is_empty() {
        bail!("There is no model {id}. Look for its id with list_models");
    }
    bail!("There is no model {id}. Did you mean {}?", near.join(", "))
}

/// Ids that share the most with what was asked for.
fn near<'a>(wanted: &str, ids: impl Iterator<Item = &'a str>) -> Vec<&'a str> {
    let words = |text: &'a str| text.split(|c: char| !c.is_ascii_alphanumeric());
    let asked: Vec<_> = wanted
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|word| word.len() > 1)
        .collect();
    let mut found: Vec<_> = ids
        .map(|id| {
            let shared = words(id).filter(|word| asked.contains(word)).count();
            (shared, id)
        })
        .filter(|(shared, _)| *shared > 0)
        .collect();
    found.sort_by_key(|(shared, id)| (usize::MAX - shared, id.len()));
    found.into_iter().take(5).map(|(_, id)| id).collect()
}

fn install(desk: &dyn Desk, id: &str) -> Result<Done> {
    let (app, model) = (desk.app(), find(desk, id)?);
    if model.installed {
        return Ok(Done {
            told: json!(format!("{} is ready already. {}", model.name, next(&model))),
            card: card([&model]),
            picture: None,
        });
    }
    ensure!(
        !model.online,
        "{} runs online and needs no download, but a key of its provider, which the user enters in Settings. Never ask for the key here",
        model.name
    );
    if let Some(reason) = &model.reason {
        bail!("{} cannot run here: {reason}", model.name);
    }
    if !shop::running(app, &model)? {
        desk.progress(Progress {
            text: model.name.clone(),
            ..Progress::default()
        });
        let question = json!({"kind": "install", "name": model.name, "bytes": shop::cost(app, &model)?,
            "license": model.terms(), "packages": model.packages});
        if !desk.agreed(question)? {
            return Ok(told(format!(
                "The user does not want to download {}. Go on without it, and do not ask for it again unless they do.",
                model.name
            )));
        }
        shop::start(app, &model)?;
    } else if PROMISED.lock().unwrap().contains(&promise(desk, &model.id))
        && let Some(state) = shop::state(app, &model.id)
    {
        return Ok(told(goes_on(&model.name, &state)));
    }
    let (app, id) = (app.clone(), model.id.clone());
    follow(desk, &model, move || look(&app, &id))
}

/// What there is to see of a download.
enum Look {
    Comes(shop::State),
    There(Box<shop::Model>),
    Stopped,
    Failed(String),
}

fn look(app: &App, id: &str) -> Look {
    let state = shop::state(app, id);
    if app.closing.load(Ordering::Acquire) {
        return Look::Stopped;
    }
    match state.as_ref().map(|state| state.status.as_str()) {
        Some("running") => return Look::Comes(state.unwrap_or_default()),
        Some("failed") => {
            return Look::Failed(state.and_then(|state| state.error).unwrap_or_default());
        }
        Some("cancelled") => return Look::Stopped,
        _ => {}
    }
    match shop::find(app, id) {
        Ok(model) if model.installed => Look::There(model.into()),
        // A writing model that was stopped leaves the list of downloads.
        Ok(_) if state.is_none() => Look::Stopped,
        Ok(_) => Look::Failed(
            "it is not complete. The download can be started again and goes on where it ended"
                .into(),
        ),
        Err(error) => Look::Failed(format!("{error:#}")),
    }
}

/// Wait for a download, and tell how far it has come.
fn follow(
    desk: &dyn Desk,
    model: &shop::Model,
    look: impl Fn() -> Look + Send + 'static,
) -> Result<Done> {
    let name = &model.name;
    loop {
        let state = match look() {
            Look::Comes(state) => state,
            Look::There(now) => {
                return Ok(Done {
                    told: json!(arrived(&now)),
                    card: card([&*now]),
                    picture: None,
                });
            }
            Look::Stopped => {
                return Ok(told(format!(
                    "The download of {name} was stopped. What arrived is kept for the next time."
                )));
            }
            Look::Failed(why) => bail!(failed(name, &why)),
        };
        if desk.stopped() {
            return Ok(told(format!(
                "Nobody waits for it any more, but {name} goes on downloading. list_models shows when it is there."
            )));
        }
        if desk.waiting() {
            tell_later(desk, model, look);
            return Ok(told(goes_on(name, &state)));
        }
        desk.progress(progress(name, &state));
        thread::sleep(PAUSE);
    }
}

const PAUSE: Duration = Duration::from_millis(500);

/// The conversations that are told when a download ends, each with the id of the model.
static PROMISED: Mutex<BTreeSet<(String, String)>> = Mutex::new(BTreeSet::new());

fn promise(desk: &dyn Desk, id: &str) -> (String, String) {
    (desk.talk().into(), id.into())
}

/// Let the conversation go on, and tell it how the download ends. Whoever stops the download, or
/// the service, knows it already.
fn tell_later(desk: &dyn Desk, model: &shop::Model, look: impl Fn() -> Look + Send + 'static) {
    let (tell, name, promise) = (desk.later(), model.name.clone(), promise(desk, &model.id));
    PROMISED.lock().unwrap().insert(promise.clone());
    thread::spawn(move || {
        let end = loop {
            match look() {
                Look::Comes(_) => thread::sleep(PAUSE),
                Look::There(now) => break Some(arrived(&now)),
                Look::Stopped => break None,
                Look::Failed(why) => break Some(failed(&name, &why)),
            }
        };
        PROMISED.lock().unwrap().remove(&promise);
        if let Some(end) = end {
            tell(end);
        }
    });
}

fn goes_on(name: &str, state: &shop::State) -> String {
    format!(
        "{name} goes on downloading by itself{}. You are told when it is there. Do not start it again.",
        so_far(state)
    )
}

fn arrived(model: &shop::Model) -> String {
    format!("{} is installed. {}", model.name, next(model))
}

fn failed(name: &str, why: &str) -> String {
    format!("{name} could not be installed: {why}")
}

fn so_far(state: &shop::State) -> String {
    match state.bytes {
        0 => String::new(),
        bytes => format!(" ({} of {})", size(state.done), size(bytes)),
    }
}

/// What the user sees meanwhile. Numbers go with it only while something arrives.
fn progress(name: &str, state: &shop::State) -> Progress {
    let (done, total) = (state.done, state.bytes);
    let text = if !state.text.is_empty() {
        format!("Setting up Python for {name}")
    } else if state.checking {
        format!("Checking {name}")
    } else if total > 0 && done >= total {
        format!("Unpacking {name}")
    } else {
        let text = match total {
            0 => name.into(),
            _ => format!("{name} · {} / {}", size(done), size(total)),
        };
        return Progress { text, done, total };
    };
    Progress {
        text,
        ..Progress::default()
    }
}

/// What comes after the download.
fn next(model: &shop::Model) -> String {
    let purpose = purpose(model.kind);
    let next = match model.kind {
        _ if model.used => {
            format!(
                "It is the chosen one for {purpose} already: go straight on, without use_model."
            )
        }
        "writing" => {
            "The user can choose it below the text field of this panel; you cannot change it."
                .into()
        }
        _ => format!(
            "It is not the chosen one for {purpose} yet: use_model {} changes that.",
            model.id
        ),
    };
    match model.note {
        Some(note) => format!("{next} {note}"),
        None => next,
    }
}

fn purpose(kind: &str) -> &'static str {
    KINDS
        .iter()
        .find_map(|(one, purpose)| (*one == kind).then_some(*purpose))
        .unwrap_or("its kind")
}

fn use_folder(desk: &dyn Desk, typed: &str) -> Result<Done> {
    let app = desk.app();
    let folder = shop::folder(app, typed, desk.talk())?;
    if shop::looks_there(app, &folder) {
        return Ok(told(
            "Models are looked for in this folder already. list_models shows what is there.",
        ));
    }
    if !desk.agreed(json!({"kind": "folder", "name": folder.path}))? {
        return Ok(told(
            "The user does not want this folder. Nothing was changed.",
        ));
    }
    shop::move_to(app, &folder, |model| desk.leave(short(model)))?;
    Ok(Done {
        told: json!(
            "Models are looked for in this folder from now on. The music service begins anew, and the conversation goes on when it is ready."
        ),
        ..Done::default()
    })
}

fn use_model(desk: &dyn Desk, id: &str) -> Result<Done> {
    let (app, model) = (desk.app(), find(desk, id)?);
    ensure!(
        !matches!(model.way, Way::Writer),
        "The user chooses the model that writes, below the text field of this panel. Tell them, and go on"
    );
    ensure!(
        model.installed || model.online,
        "{} is not installed. install_model {} downloads it; if the user has its files, use_model_folder takes their folder",
        model.name,
        model.id
    );
    // What speaks against another music model does not pass by trying again.
    let final_word = |error: anyhow::Error| match model.kind {
        "music" => anyhow!("{error:#}. Tell the user, and do not try again now"),
        _ => error,
    };
    if model.online && !model.used {
        shop::check(app, &model, desk.talk()).map_err(final_word)?;
        // Whatever is made with it costs money from now on, also what the user orders by hand.
        let name = format!("{} · {}", model.name, model.provider);
        if !desk.agreed(json!({"kind": "pay", "name": name, "from_now_on": true}))? {
            return Ok(told(format!(
                "The user does not want to pay for {}. Nothing was changed. Go on without it, and do not ask for it again unless they do.",
                model.name
            )));
        }
    }
    let mut now = model.clone();
    now.used = true;
    let chosen =
        shop::choose(app, &model, desk.talk(), || desk.leave(short(&now))).map_err(final_word)?;
    let (name, purpose) = (&model.name, purpose(model.kind));
    let text = match chosen {
        Chosen::Already => format!("{name} is in use for {purpose} already. Nothing changed."),
        Chosen::Now => format!("{name} is used for {purpose} from now on."),
        Chosen::Restarting => format!(
            "The music service begins anew with {name}. The conversation goes on when it is ready."
        ),
    };
    Ok(Done {
        told: json!(text),
        card: card([&now]),
        picture: None,
    })
}

#[cfg(test)]
mod tests {
    use super::super::testing::Table;
    use super::*;
    use std::time::Instant;

    #[test]
    fn a_wrong_id_leads_to_the_right_one() {
        let ids = [
            "flash",
            "ace-step-1.5-4b-xl-sft",
            "cpp-tts-kokoro_82m_q8_0",
            "htdemucs",
        ];
        assert_eq!(near("kokoro", ids.into_iter()), ["cpp-tts-kokoro_82m_q8_0"]);
        assert_eq!(
            near("ace-step xl", ids.into_iter()),
            ["ace-step-1.5-4b-xl-sft"]
        );
        assert!(near("suno", ids.into_iter()).is_empty());
    }

    fn model(used: bool) -> shop::Model {
        let mut model = shop::Model::new("klein", "Klein", "picture", Way::Picture);
        (model.installed, model.used) = (true, used);
        model
    }

    fn comes(done: u64) -> shop::State {
        let mut state = shop::State::default();
        (state.bytes, state.done) = (5_000_000_000, done);
        state
    }

    /// The looks at a download, one after the other. The last one stays.
    fn looks(first: Look, last: impl Fn() -> Look + Send) -> impl Fn() -> Look + Send {
        let first = Mutex::new(Some(first));
        move || first.lock().unwrap().take().unwrap_or_else(&last)
    }

    fn until(done: impl Fn() -> bool) {
        let since = Instant::now();
        while !done() {
            assert!(since.elapsed() < Duration::from_secs(20));
            thread::sleep(Duration::from_millis(20));
        }
    }

    #[test]
    fn a_download_is_waited_for_while_nobody_writes() {
        let desk = Table::default();
        let there = looks(Look::Comes(comes(2_000_000_000)), || {
            Look::There(model(true).into())
        });
        let done = follow(&desk, &model(false), there).unwrap();
        let text = done.told.as_str().unwrap();
        assert!(
            text.contains("is installed") && text.contains("without use_model"),
            "{text}"
        );
        assert_eq!(done.card["models"][0]["used"], true);
        assert_eq!(desk.shown.borrow()[0].text, "Klein · 2.0 GB / 5.0 GB");
        assert!(desk.heard.lock().unwrap().is_empty());
    }

    #[test]
    fn who_writes_meanwhile_is_answered_and_told_later() {
        let ends: [fn() -> Look; 3] = [
            || Look::There(model(false).into()),
            || Look::Failed("the disk is full".into()),
            || Look::Stopped,
        ];
        let words = [
            "use_model klein",
            "could not be installed: the disk is full",
            "",
        ];
        for ((talk, end), words) in ["one", "two", "three"].into_iter().zip(ends).zip(words) {
            let desk = Table {
                talk,
                writes: true,
                ..Table::default()
            };
            let done = follow(&desk, &model(false), looks(Look::Comes(comes(1)), end)).unwrap();
            assert!(
                done.told
                    .as_str()
                    .unwrap()
                    .contains("Do not start it again")
            );
            assert!(done.card.is_null());
            until(|| !PROMISED.lock().unwrap().contains(&promise(&desk, "klein")));
            if words.is_empty() {
                thread::sleep(Duration::from_millis(100));
                assert!(desk.heard.lock().unwrap().is_empty(), "who stops it knows");
            } else {
                until(|| !desk.heard.lock().unwrap().is_empty());
                assert!(desk.heard.lock().unwrap()[0].contains(words));
            }
        }
    }

    #[test]
    fn a_stop_leaves_the_download_and_promises_nothing() {
        let desk = Table {
            talk: "stopped",
            writes: true,
            stops: true,
            ..Table::default()
        };
        let done = follow(&desk, &model(false), || Look::Comes(comes(1))).unwrap();
        assert!(done.told.as_str().unwrap().contains("Nobody waits"));
        assert!(!PROMISED.lock().unwrap().contains(&promise(&desk, "klein")));
    }

    #[test]
    fn the_user_sees_what_is_left_to_do() {
        let seen = |state: shop::State| {
            let seen = progress("Klein", &state);
            (seen.text, seen.done, seen.total)
        };
        assert_eq!(seen(shop::State::default()), ("Klein".into(), 0, 0));
        let half = seen(comes(2_500_000_000));
        assert_eq!(
            half,
            (
                "Klein · 2.5 GB / 5.0 GB".into(),
                2_500_000_000,
                5_000_000_000
            )
        );
        assert_eq!(seen(comes(5_000_000_000)), ("Unpacking Klein".into(), 0, 0));
        let mut checking = comes(1);
        checking.checking = true;
        assert_eq!(seen(checking), ("Checking Klein".into(), 0, 0));
        let mut python = comes(5_000_000_000);
        python.text = "Installing packages".into();
        assert_eq!(seen(python), ("Setting up Python for Klein".into(), 0, 0));
    }

    #[test]
    fn the_tools_are_short_enough_for_a_small_model() {
        let all = serde_json::to_string(&every_tool()).unwrap();
        assert!(all.len() < 3200, "{}", all.len());
    }
}
