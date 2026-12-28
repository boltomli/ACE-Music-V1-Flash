//! Captions: what is said in a project, written down by a model on this computer.
//!
//! What is heard is the mix of the clips somebody speaks in, so the times of the words are
//! already those of the film. The page brings that sound itself and puts the lines on the
//! timeline, where they can be undone like any change; for an agent the stage makes the sound
//! and the service places the lines.
use super::{App, api::Reply, audiocpp, new_id, project_make, projects, stage, visuals};
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::{fs, path::Path, sync::Arc};

/// Lines placed in one change; a long film takes several.
const LINES: usize = 400;

pub(super) fn route(app: &Arc<App>, method: &str, project: &str, data: &Value) -> Result<Reply> {
    let folder = app.projects().join(project);
    ensure!(folder.join(projects::FILE).is_file(), "Not found");
    let models = project_make::models(app)?;
    if method == "GET" {
        return Reply::json(json!({
            "models": audiocpp::tools(&models, "asr"), "engine": audiocpp::engine_installed(),
        }));
    }
    if let Some(job) = data["cancel"].as_str() {
        return Reply::json(app.engine().call("speak_cancel", json!({"job": job}))?);
    }
    let what = data["what"].as_str().unwrap_or("speech");
    ensure!(
        ["speech", "lyrics"].contains(&what),
        "'what' is speech or lyrics"
    );
    let language = &data["language"];
    ensure!(
        language.is_null()
            || language.as_str().is_some_and(|name| {
                (1..=32).contains(&name.len())
                    && name.bytes().all(|b| b.is_ascii_alphabetic() || b == b' ')
            }),
        "'language' is its English name, such as Chinese"
    );
    let known = audiocpp::tools(&models, "asr");
    let model = match data["model"].as_str() {
        Some(model) => model.to_owned(),
        None => known
            .as_object()
            .and_then(|list| list.iter().find(|(_, model)| model["available"] == true))
            .map(|(id, _)| id.clone())
            .context("Install a lyrics transcription model first: `acemusic download` lists them, and Settings, Models has them too")?,
    };
    let plan = audiocpp::resolve_tool(&models, &model, "asr", project_make::build(app).as_deref())?;
    // An agent may name a clip by the beginning of its id.
    let mut clips = data["clips"].clone();
    if let Some(wanted) = clips.as_array_mut() {
        let saved = projects::read(&folder)?;
        for name in wanted {
            let short = name.as_str().filter(|name| name.len() > 3);
            let found = saved["project"]["clips"]
                .as_array()
                .into_iter()
                .flatten()
                .find(|clip| {
                    short.is_some_and(|short| {
                        clip["id"].as_str().is_some_and(|id| id.starts_with(short))
                    })
                })
                .with_context(|| format!("There is no clip {name}"))?;
            *name = found["id"].clone();
        }
    }
    let given = data["file"].as_str();
    let path = match given {
        Some(name) => {
            ensure!(
                visuals::media_kind(name) == Some("audio") && name.ends_with(".wav"),
                "'file' is a WAV file added to the project"
            );
            let path = visuals::media_path(&folder, name);
            ensure!(path.is_file(), "Not found");
            path
        }
        None => {
            let sound = stage::voice(project, &projects::read(&folder)?, what == "lyrics", &clips)?;
            ensure!(!sound.is_empty(), "Nobody can be heard in these clips");
            let path = visuals::media_path(&folder, &format!("{}.wav", new_id()));
            fs::create_dir_all(path.parent().unwrap())?;
            fs::write(&path, sound)?;
            path
        }
    };
    let job = data["job"].as_str().map_or_else(new_id, str::to_owned);
    app.make_way();
    let heard = app.engine().call(
        "listen",
        json!({"job": job, "recipe": plan["recipe"], "server": plan["server"], "file": path, "language": language}),
    );
    let _ = fs::remove_file(&path);
    let mut heard = heard?;
    heard["model"] = json!(model);
    if given.is_none() {
        place(&folder, project, data, &mut heard)?;
    }
    Reply::json(heard)
}

/// Put the lines on a text track of their own, and with `clear` take the older ones away.
fn place(folder: &Path, project: &str, data: &Value, heard: &mut Value) -> Result<()> {
    let lines = heard["lines"].as_array().cloned().unwrap_or_default();
    ensure!(!lines.is_empty(), "No voice was heard");
    let by = projects::writer(data);
    let mut ops = Vec::new();
    if data["clear"] == true {
        let saved = projects::read(folder)?;
        let old: Vec<&Value> = saved["project"]["clips"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|clip| clip["source"]["caption"] == true)
            .map(|clip| &clip["id"])
            .collect();
        if !old.is_empty() {
            ops.push(json!({"op": "remove", "clip": old}));
        }
    }
    let first = new_id()[..12].to_owned();
    for (index, line) in lines.iter().enumerate() {
        let number = |name: &str| line[name].as_f64().unwrap_or(0.0);
        let mut op = json!({
            "op": "place", "start": number("start"),
            "length": ((number("end") - number("start")) * 1000.0).floor().max(100.0) / 1000.0,
            "source": {"kind": "text", "text": line["text"], "style": "caption", "caption": true}, "y": 0.34,
        });
        if index == 0 {
            op["id"] = json!(first);
            op["track"] = json!("new");
            op["track_name"] = data["track_name"]
                .as_str()
                .map_or_else(|| json!("Captions"), |name| json!(name));
        } else {
            op["track"] = json!(format!("with:{first}"));
        }
        ops.push(op);
    }
    for part in ops.chunks(LINES) {
        let change = json!({"ops": part, "by": by, "note": "Captions"});
        let done = projects::edits(folder, project, &change, &|source| Ok(source.clone()))?;
        heard["revision"] = done["revision"].clone();
    }
    Ok(())
}
