//! Every model the program can use, whichever part of it runs the model: one list, one way to
//! download one and one way to use it. The page asks here, and so does the assistant.
use super::{App, audiocpp, local_ai, pictures, project_make, stage, switch, write_settings};
use acemusic::{addons::API_MODEL, language, runtime::Profile, settings::LORA_SLOTS};
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};

mod install;
mod list;

pub(super) use install::{Shop, State, cancel, cost, running, size, start, state, states};
pub(super) use list::{KINDS, Model, Way, all};

/// `GET /api/models`: every model, and the downloads.
pub(super) fn overview(app: &App) -> Result<Value> {
    let models: Vec<_> = all(app)?.iter().map(Model::shown).collect();
    let installs: Vec<_> = states(app).iter().map(install::State::shown).collect();
    Ok(json!({"models": models, "installs": installs}))
}

/// `POST /api/models`: `install` downloads a model, `cancel` stops that, and `use` takes an
/// installed one into use. Another music model starts the service again.
pub(super) fn configure(app: &Arc<App>, data: &Value) -> Result<Value> {
    if let Some(id) = data["install"].as_str() {
        start(app, &find(app, id)?)?;
    } else if let Some(id) = data["cancel"].as_str() {
        cancel(app, id)?;
    } else if let Some(id) = data["use"].as_str() {
        if choose(app, &find(app, id)?, "", || {})? == Chosen::Restarting {
            return Ok(json!({"restarting": true}));
        }
    } else {
        bail!("Give install, cancel or use with the id of a model");
    }
    overview(app)
}

pub(super) fn find(app: &App, id: &str) -> Result<Model> {
    let mut all = all(app)?;
    let at = all
        .iter()
        .position(|model| model.id == id)
        .with_context(|| format!("There is no model {id}"))?;
    Ok(all.swap_remove(at))
}

#[derive(Debug, PartialEq)]
pub(super) enum Chosen {
    /// It was in use before.
    Already,
    Now,
    /// The service begins anew with it.
    Restarting,
}

/// Whether a model can be taken into use now. `talk` is the conversation that wants it, if one does.
pub(super) fn check(app: &App, model: &Model, talk: &str) -> Result<()> {
    if !model.installed && model.online {
        bail!(
            "{} needs a key of its provider, which the user enters in Settings",
            model.name
        );
    }
    ensure!(model.installed, "{} is not installed", model.name);
    if let Some(reason) = &model.reason {
        bail!("{} cannot run here: {reason}", model.name);
    }
    if model.kind == "music" {
        ensure!(
            app.launch["model_source"] != "cli",
            "The service was started with a fixed music model, so it cannot be changed here"
        );
        if let Some(work) = at_work(app, talk)? {
            bail!(
                "{work}. The service begins anew with another music model, so it can be changed when that is done"
            );
        }
    }
    Ok(())
}

/// A folder with models that the user has already.
pub(super) struct Folder {
    pub path: PathBuf,
    /// Its music model takes the place of the one in use, which cannot be used from there.
    flash: bool,
}

/// The folder with models that `typed` means, once it is known that it can be used. What is wrong
/// with it is told without what is in it: a model that runs elsewhere may hear it.
pub(super) fn folder(app: &App, typed: &str, talk: &str) -> Result<Folder> {
    let typed = typed.trim().trim_matches(['"', '\'', '`']);
    let path = Path::new(typed);
    // The address of another computer would be told who the user is.
    ensure!(
        path.is_absolute() && !typed.starts_with("\\\\") && !typed.starts_with("//"),
        "Give the full path of a folder on this computer, as the user wrote it"
    );
    let path = acemusic::models::holder(path).context(
        "No models that ACE Music can use were found there. Flash needs the folders lm, dit and decoder, each with its config.json",
    )?;
    ensure!(
        app.launch["model_source"] != "cli",
        "The service was started with a fixed music model, so it cannot be changed here"
    );
    if let Some(work) = at_work(app, talk)? {
        bail!(
            "{work}. The service begins anew with another folder, so it can be changed when that is done"
        );
    }
    let flash = acemusic::models::inspect(&path, None).complete
        && list::no_packages(acemusic::hardware::known(), Profile::Flash).is_none();
    let kept = match app.launch["model"].as_str() {
        Some(API_MODEL) => acemusic::online::songs_ready(),
        None | Some("flash") => true,
        // They are parts beside each other, so another folder seldom has them.
        Some(_) => !flash,
    };
    Ok(Folder {
        path,
        flash: flash && !kept,
    })
}

/// Whether models are looked for there already, and nothing would change.
pub(super) fn looks_there(app: &App, folder: &Folder) -> bool {
    let now = app.settings.lock().unwrap()["models"].clone();
    !folder.flash
        && now
            .as_str()
            .is_some_and(|now| same_file(Path::new(now), &folder.path))
}

fn same_file(one: &Path, other: &Path) -> bool {
    matches!((one.canonicalize(), other.canonicalize()), (Ok(one), Ok(other)) if one == other)
}

/// Look for models there from now on. The service begins anew; `leaving` hears the music model.
pub(super) fn move_to(app: &App, folder: &Folder, leaving: impl FnOnce(&Model)) -> Result<()> {
    let id = match folder.flash {
        true => "flash".into(),
        false => list::loaded(&app.launch),
    };
    let model = find(app, &id)?;
    let mut data = app.settings.lock().unwrap().clone();
    data["models"] = json!(folder.path);
    if folder.flash {
        data["launch"] = launch(&app.launch["saved"], &json!({"model": "flash"}));
    }
    switch::change(app, &data, || leaving(&model))
}

/// What would end with the service, and be lost.
fn at_work(app: &App, talk: &str) -> Result<Option<String>> {
    let clips = project_make::ordered();
    let work = if clips > 0 {
        format!("Clips for a project are still being made ({clips})")
    } else if !app.current_group()?.is_empty() {
        "A song is being made".into()
    } else if app.pictures.ordered() {
        "Pictures or video clips are being made".into()
    } else if app.pictures.working() || !app.separations.idle() {
        "A model for tracks, voices or lyrics is at work".into()
    } else if let Some(running) = states(app).iter().find(|state| state.running()) {
        format!("{} is still being downloaded", running.id)
    } else if stage::writes() {
        "A film is being written".into()
    } else if local_ai::waits(app) {
        "Something begun in a conversation is still being made".into()
    } else if local_ai::at_work(app, talk) {
        "Another conversation is being answered".into()
    } else {
        return Ok(None);
    };
    Ok(Some(work))
}

/// Use a model for its kind. `leaving` runs right before the service ends for it.
pub(super) fn choose(
    app: &Arc<App>,
    model: &Model,
    talk: &str,
    leaving: impl FnOnce(),
) -> Result<Chosen> {
    if model.used {
        return Ok(Chosen::Already);
    }
    check(app, model, talk)?;
    let root = pictures::models_root(app)?;
    match &model.way {
        Way::Flash => play(app, &json!({"model": "flash"}), leaving)?,
        Way::Parts(_, launch) | Way::Songs(launch) => play(app, launch, leaving)?,
        Way::Audio if model.kind == "music" => play(
            app,
            &json!({"model": "audiocpp", "audiocpp": model.id}),
            leaving,
        )?,
        Way::Audio => audiocpp::choose(&root, &model.id)?,
        Way::Picture | Way::Clips => {
            pictures::configure(app, &json!({"model": model.id}))?;
        }
        Way::Writer => {
            local_ai::configure(app, &json!({"server": language::OWN, "model": model.id}))?;
        }
        Way::Cover => write_settings(&json!({"sheetsage2": root.join("sheetsage2")}))?,
        // Used wherever a recording is edited, as soon as it is there.
        Way::Encoder => return Ok(Chosen::Already),
    }
    Ok(match model.kind {
        "music" => Chosen::Restarting,
        _ => Chosen::Now,
    })
}

/// Make songs with another model, as the page changes it: the tuning stays and the LoRA goes.
fn play(app: &App, model: &Value, leaving: impl FnOnce()) -> Result<()> {
    let mut data = app.settings.lock().unwrap().clone();
    data["launch"] = launch(&app.launch["saved"], model);
    switch::change(app, &data, leaving)
}

fn launch(saved: &Value, model: &Value) -> Value {
    let mut next = json!({"mode": "auto"});
    let fields = next.as_object_mut().unwrap();
    for part in [saved, model] {
        fields.extend(part.as_object().cloned().unwrap_or_default());
    }
    for (slot, strength) in LORA_SLOTS {
        fields.remove(slot);
        fields.remove(strength);
    }
    next
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn another_music_model_keeps_the_tuning_and_leaves_the_lora() {
        let saved = json!({"mode": "manual", "loop_depth": 3, "model": "flash", "lora": "a.safetensors",
            "lora_scale": 0.5, "dit_lora": "b.safetensors", "dit_lora_scale": 1.0});
        assert_eq!(
            launch(&saved, &json!({"model": "yue2"})),
            json!({"mode": "manual", "loop_depth": 3, "model": "yue2"})
        );
        assert_eq!(
            launch(&Value::Null, &json!({"model": "flash"})),
            json!({"mode": "auto", "model": "flash"})
        );
    }
}
