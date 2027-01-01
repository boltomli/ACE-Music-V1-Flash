//! Stems of a library song: separation through an audio.cpp `sep` model, the files the
//! Studio page plays and the score of each stem.
//!
//! `stems.json` beside the song records the last separation; the stems themselves live
//! in `stems/`. A new separation writes `stems-partial/` and replaces `stems/` only when
//! it has finished, so the page never sees a half-written set.
//!
//! Track tasks work on one track of a separated song, one at a time per song and one
//! model process at a time in the executor: transcription to MIDI (`notes/NAME.mid` and
//! `notes/NAME.json`), voice conversion and singing synthesis (a new track in `stems/`
//! whose record names the track it came from). `job` in `stems.json` is the last one.
use super::{
    App,
    api::Reply,
    new_id, saved_settings,
    store::{now, rename_when_released, write_json},
};
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, atomic::AtomicBool},
};

const STATE: &str = "stems.json";
const FOLDER: &str = "stems";
const PARTIAL: &str = "stems-partial";
/// The stems there were, while new ones take their place.
const OLD: &str = "stems-old";
/// Lyrics a recognizer heard in a track, one JSON file per track.
const LYRICS: &str = "lyrics";
/// Written by the model executor while a separation or track task runs (acemusic/progress.py).
const PROGRESS: &str = "progress.json";

/// Separations running in this process: song ID to its task.
#[derive(Default)]
pub(super) struct Running(std::sync::Mutex<HashMap<String, Task>>);

/// The engine knows a task by an ID of its own: a cancel that comes too late for one must not
/// stop the next one of the same song.
struct Task {
    job: String,
    cancelled: bool,
}

impl Task {
    fn new(job: &str) -> Self {
        Self {
            job: job.to_owned(),
            cancelled: false,
        }
    }
}

impl Running {
    pub(super) fn idle(&self) -> bool {
        self.0.lock().unwrap().is_empty()
    }
}

/// A stem name as the executor writes it: also a file name and a URL segment.
pub(super) fn valid_stem(name: &str) -> bool {
    let bytes = name.as_bytes();
    (1..=32).contains(&bytes.len())
        && bytes[0].is_ascii_alphanumeric()
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'_' | b'-'))
}

/// The part of `/api/sessions/{id}/` that names a stem route.
pub(super) fn valid_action(action: &str) -> bool {
    let Some(rest) = action.strip_prefix("stems") else {
        return false;
    };
    let Some(rest) = rest.strip_prefix('/') else {
        return rest.is_empty();
    };
    if matches!(rest, "cancel" | "references" | "save") {
        return true;
    }
    rest.strip_suffix(".opus")
        .filter(|name| !name.contains('/'))
        .or_else(|| rest.strip_suffix("/score"))
        .or_else(|| rest.strip_suffix("/notes"))
        .or_else(|| rest.strip_suffix("/notes.mid"))
        .or_else(|| rest.strip_suffix("/lyrics"))
        .or_else(|| rest.strip_suffix("/convert"))
        .or_else(|| rest.strip_suffix("/sing"))
        .or_else(|| rest.strip_suffix("/delete"))
        .or_else(|| export_format(rest).map(|(name, _)| name))
        .is_some_and(valid_stem)
}

/// `NAME/audio.FORMAT`: one track in a download format.
fn export_format(rest: &str) -> Option<(&str, &str)> {
    let (name, file) = rest.split_once('/')?;
    let format = file.strip_prefix("audio.")?;
    super::api::EXPORT_FORMATS
        .contains(&format)
        .then_some((name, format))
}

fn read_state(directory: &Path) -> Value {
    fs::read(directory.join(STATE))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_else(|| json!({"status": "none"}))
}

const STOPPED: &str = "The service stopped during separation. Separate again";
const JOB_STOPPED: &str = "The service stopped during this task. Run it again";

/// Put right what a service left behind that ended in the middle of a separation or a track task:
/// the stems there were come back, and the song can be worked on again. Called while none can run.
pub(super) fn recover(root: &Path) {
    for entry in fs::read_dir(root).into_iter().flatten().flatten() {
        let folder = entry.path();
        if let Err(error) = recover_song(&folder) {
            eprintln!(
                "Could not put the stems of {} right: {error}",
                folder.display()
            );
        }
    }
}

fn recover_song(folder: &Path) -> Result<()> {
    let _ = fs::remove_dir_all(folder.join(PARTIAL));
    let mut record = read_state(folder);
    let (target, old) = (folder.join(FOLDER), folder.join(OLD));
    let separating = record["status"] == "running";
    if old.is_dir() {
        // Until the record of the new stems is written, the old ones are those that count.
        if separating || !target.is_dir() {
            if target.is_dir() {
                fs::remove_dir_all(&target)?;
            }
            fs::rename(&old, &target)?;
        } else {
            fs::remove_dir_all(&old)?;
        }
    }
    if separating {
        record["status"] = json!("failed");
        record["error"] = json!(STOPPED);
        let previous = record["previous"].take();
        record = attempted(previous, record);
    } else if record["job"]["status"] == "running" {
        record["job"]["status"] = json!("failed");
        record["job"]["error"] = json!(JOB_STOPPED);
    } else {
        return Ok(());
    }
    write_json(&folder.join(STATE), &record)
}

/// The record after a separation that made nothing: that of the stems there are, with a note of
/// the attempt, or the attempt alone when there are none.
fn attempted(previous: Value, record: Value) -> Value {
    if !previous.is_object() {
        return record;
    }
    let mut kept = previous;
    kept["last_attempt"] = json!({"status": record["status"], "model": record["model"],
        "error": record["error"], "finished": record["finished"]});
    kept
}

/// Put the new stems in the place of the old ones. Those stay beside them in `OLD` until the new
/// record is written, and come back at once when this does not work.
fn replace(folder: &Path) -> Result<()> {
    let (target, old) = (folder.join(FOLDER), folder.join(OLD));
    if target.exists() {
        rename_when_released(&target, &old)?;
    }
    if let Err(error) = rename_when_released(&folder.join(PARTIAL), &target) {
        if old.exists() {
            fs::rename(&old, &target)?;
        }
        return Err(error.into());
    }
    Ok(())
}

/// The last separation of a song, as the page and the CLI read it.
fn state(app: &App, id: &str, directory: &Path) -> Value {
    let mut value = read_state(directory);
    let running = app.separations.0.lock().unwrap().contains_key(id);
    if value["job"]["status"] == "running" && !running {
        value["job"]["status"] = json!("failed");
        value["job"]["error"] = json!(JOB_STOPPED);
    }
    if running && (value["status"] == "running" || value["job"]["status"] == "running") {
        // Chunks done of the running separation or track task, as its model counts them.
        if let Some(progress) = fs::read(directory.join(PROGRESS))
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
            .filter(Value::is_object)
        {
            if value["status"] == "running" {
                value["progress"] = progress;
            } else {
                value["job"]["progress"] = progress;
            }
        }
    }
    if value["status"] == "running" && !running {
        value["status"] = json!("failed");
        value["error"] = json!(STOPPED);
    }
    if let Some(map) = value.as_object_mut() {
        map.remove("previous");
    }
    if let Some(stems) = value.get_mut("stems").and_then(Value::as_array_mut) {
        for stem in stems {
            let name = stem["name"].as_str().unwrap_or_default().to_owned();
            stem["url"] = json!(format!("/api/sessions/{id}/stems/{name}.opus"));
            stem["export"] = json!(format!("/api/sessions/{id}/stems/{name}/audio"));
            stem["score"] = json!(directory.join(FOLDER).join(format!("{name}.abc")).is_file());
            stem["notes"] = json!(
                directory
                    .join("notes")
                    .join(format!("{name}.json"))
                    .is_file()
            );
            stem["lyrics"] = json!(
                directory
                    .join(LYRICS)
                    .join(format!("{name}.json"))
                    .is_file()
            );
        }
    }
    value
}

fn models_root(app: &App) -> Result<PathBuf> {
    Ok(PathBuf::from(
        app.settings.lock().unwrap()["models"]
            .as_str()
            .context("Missing models directory")?,
    ))
}

/// The tempo and metre the song was made with, for bar-aligned section markers.
fn metadata(app: &App, id: &str) -> Value {
    let store = app.store.lock().unwrap();
    let mut found = json!({});
    let mut since = 0;
    while let Ok(events) = store.events(id, since) {
        if events.is_empty() {
            break;
        }
        for event in events {
            since = event["seq"].as_u64().unwrap_or(since + 1);
            if event["event"] == "metadata" && event["metadata"].is_object() {
                found = event["metadata"].clone();
            }
        }
    }
    found
}

fn start(app: &Arc<App>, id: &str, directory: &Path, data: &Value) -> Result<Value> {
    let job = app.store.lock().unwrap().get(id)?;
    if !matches!(job.status.as_str(), "complete" | "stopped") || job.samples == 0 {
        bail!("Wait until the song has finished");
    }
    let root = models_root(app)?;
    let model = chosen_model(app, super::audiocpp::SEPARATION, data)?;
    let preferred = app.launch["audiocpp_version"]
        .as_str()
        .map(String::from)
        .or_else(|| {
            saved_settings()["launch"]["audiocpp_version"]
                .as_str()
                .map(String::from)
        });
    let plan = super::audiocpp::resolve_separator(&root, &model, preferred.as_deref())?;
    let job_id = new_id();
    {
        let mut running = app.separations.0.lock().unwrap();
        if running.contains_key(id) {
            bail!("This song is already being separated");
        }
        running.insert(id.to_owned(), Task::new(&job_id));
    }
    // What an earlier one could not put right because the disk was full.
    if let Err(error) = recover_song(directory) {
        app.separations.0.lock().unwrap().remove(id);
        return Err(error);
    }
    app.make_way();
    let mut record = json!({
        "status": "running",
        "model": model,
        "family": plan["family"],
        "license": plan["license"],
        "version": plan["version"],
        "started": now(),
    });
    // A failed or cancelled run leaves the finished stems in place; keep their record.
    let mut previous = read_state(directory);
    if previous["status"] != "complete" {
        previous = Value::Null;
    } else if let Some(map) = previous.as_object_mut() {
        map.remove("last_attempt");
    }
    // A service that ends before this is done finds the stems there were in the record.
    record["previous"] = previous.clone();
    if let Err(error) = write_json(&directory.join(STATE), &record) {
        app.separations.0.lock().unwrap().remove(id);
        return Err(error);
    }
    record
        .as_object_mut()
        .expect("the record")
        .remove("previous");
    let task = json!({
        "job": job_id,
        "id": id,
        "samples": job.samples,
        "folder": PARTIAL,
        "recipe": plan["recipe"],
        "server": plan["server"],
        "metadata": metadata(app, id),
    });
    let worker = app.clone();
    let song = id.to_owned();
    let folder = directory.to_owned();
    std::thread::spawn(move || {
        let _ = fs::remove_dir_all(folder.join(PARTIAL));
        worker.clear_writers();
        let result = worker.engine().call("separate", task);
        let cancelled = worker
            .separations
            .0
            .lock()
            .unwrap()
            .get(&song)
            .is_some_and(|task| task.cancelled);
        record["finished"] = json!(now());
        match result {
            Ok(reply) if !cancelled => match replace(&folder) {
                Ok(()) => {
                    record["status"] = json!("complete");
                    for key in ["stems", "scale", "gain", "sections", "seconds", "duration"] {
                        record[key] = reply[key].clone();
                    }
                }
                Err(error) => {
                    let _ = fs::remove_dir_all(folder.join(PARTIAL));
                    record["status"] = json!("failed");
                    record["error"] = json!(error.to_string());
                }
            },
            outcome => {
                let _ = fs::remove_dir_all(folder.join(PARTIAL));
                record["status"] = json!(if cancelled { "cancelled" } else { "failed" });
                if let Err(error) = outcome
                    && !cancelled
                {
                    record["error"] = json!(error.to_string());
                }
            }
        }
        let complete = record["status"] == "complete";
        if !complete {
            record = attempted(previous, record);
        }
        if folder.is_dir() {
            match write_json(&folder.join(STATE), &record) {
                Ok(()) if complete => {
                    let _ = fs::remove_dir_all(folder.join(OLD));
                }
                Ok(()) => {}
                Err(error) => eprintln!("Could not record the separation of {song}: {error}"),
            }
        }
        worker.separations.0.lock().unwrap().remove(&song);
    });
    Ok(state(app, id, directory))
}

fn score(app: &App, id: &str, directory: &Path, name: &str, transcribe: bool) -> Result<Value> {
    let cached = directory.join(FOLDER).join(format!("{name}.abc"));
    let timed = directory.join(FOLDER).join(format!("{name}.notes.json"));
    if let Ok(abc) = fs::read_to_string(&cached) {
        let notes = fs::read(&timed)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
            .unwrap_or_else(|| json!([]));
        return Ok(json!({"abc": abc, "notes": notes, "source": "sheetsage2", "stem": name}));
    }
    if !transcribe {
        return Ok(json!({"abc": null, "stem": name}));
    }
    let file = directory.join(FOLDER).join(format!("{name}.opus"));
    if !file.is_file() {
        bail!("No stem {name}. Separate the song first");
    }
    let folder = saved_settings()["sheetsage2"]
        .as_str()
        .unwrap_or("")
        .to_owned();
    if folder.is_empty()
        || app
            .engine()
            .call("cover_check", json!({"folder": folder}))?["ready"]
            != true
    {
        bail!("Install SheetSage2 first");
    }
    let job = app.store.lock().unwrap().get(id)?;
    let _held = app.take_card();
    let result = app.engine().call(
        "score",
        json!({
            "id": id,
            "samples": job.samples,
            "folder": folder,
            "stem": format!("{FOLDER}/{name}.opus"),
            "scale": read_state(directory)["scale"],
        }),
    )?;
    let abc = result["abc"].as_str().unwrap_or_default();
    if directory.join(FOLDER).is_dir() {
        fs::write(&timed, serde_json::to_vec(&result["notes"])?)?;
        fs::write(&cached, abc)?;
    }
    Ok(json!({
        "abc": abc,
        "notes": result["notes"],
        "source": "sheetsage2",
        "stem": name,
        "transcribe_seconds": result["transcribe_seconds"],
    }))
}

/// One stem as a download, at the song's level and through the song's listening gain.
fn export(app: &App, id: &str, directory: &Path, name: &str, format: &str) -> Result<Reply> {
    let record = read_state(directory);
    let track = format!("{FOLDER}/{name}.opus");
    if record["status"] != "complete" || !directory.join(&track).is_file() {
        bail!("No stem {name}. Separate the song first");
    }
    let job = app.store.lock().unwrap().get(id)?;
    let filename = format!("export-{}.{format}", new_id());
    app.engine().call(
        "track_export",
        json!({
            "id": id,
            "samples": job.samples,
            "track": track,
            "scale": record["scale"],
            "gain": record["gain"],
            "format": format,
            "file": filename,
        }),
    )?;
    let mut reply = Reply::file(
        directory.join(filename),
        super::api::export_media(format),
        true,
    );
    let title = job.song["title"].as_str().unwrap_or(&id[..8]);
    let encoded = percent_encoding::utf8_percent_encode(
        &format!("{title} - {name}"),
        percent_encoding::NON_ALPHANUMERIC,
    )
    .to_string();
    reply.download = Some(format!(
        "attachment; filename=\"acemusic-{}-{name}.{format}\"; filename*=UTF-8''{encoded}.{format}",
        &id[..8]
    ));
    Ok(reply)
}

/// The installed models of every track tool, for the Studio's pickers.
fn tool_lists(app: &App) -> Value {
    let Ok(root) = models_root(app) else {
        return json!({});
    };
    json!({
        "midi": super::audiocpp::tools(&root, "midi"),
        "svc": super::audiocpp::tools(&root, "svc"),
        "svs": super::audiocpp::tools(&root, "svs"),
        "asr": super::audiocpp::tools(&root, "asr"),
    })
}

fn preferred_build(app: &App) -> Option<String> {
    app.launch["audiocpp_version"]
        .as_str()
        .map(String::from)
        .or_else(|| {
            saved_settings()["launch"]["audiocpp_version"]
                .as_str()
                .map(String::from)
        })
}

/// The model to run for one tool: the one asked for, the chosen one, or the only one installed.
fn chosen_model(app: &App, kind: &str, data: &Value) -> Result<String> {
    if let Some(model) = data["model"].as_str() {
        return Ok(model.to_owned());
    }
    let root = models_root(app)?;
    if let Some(model) = super::audiocpp::chosen(&root, kind) {
        return Ok(model);
    }
    let name = super::audiocpp::tool_name(kind);
    match super::audiocpp::tools(&root, kind).as_object() {
        Some(list) if !list.is_empty() => bail!("Choose a {name} model"),
        _ => bail!("Install an audio.cpp {name} model first"),
    }
}

/// A track the executor can read: `mix` is the song itself, other names are its stems.
fn source(id: &str, record: &Value, name: &str) -> Result<Value> {
    if name == "mix" {
        return Ok(json!({"song": true}));
    }
    if record["status"] != "complete"
        || !record["stems"]
            .as_array()
            .is_some_and(|stems| stems.iter().any(|stem| stem["name"] == name))
    {
        bail!("No stem {name}. Separate the song first");
    }
    Ok(json!({"file": format!("{id}/{FOLDER}/{name}.opus"), "scale": record["scale"]}))
}

/// A voice reference: an uploaded recording of this song, or a track of a library song.
fn reference(app: &App, id: &str, data: &Value) -> Result<Value> {
    let given = &data["reference"];
    if let Some(file) = given["upload"].as_str() {
        if !file.starts_with("ref-") || !valid_stem(file) {
            bail!("Invalid voice reference");
        }
        let path = format!("{id}/references/{file}.f32");
        if !app.root.join(&path).is_file() {
            bail!("Upload the voice reference again");
        }
        return Ok(json!({"file": path}));
    }
    let song = given["song"].as_str().context("Choose a voice reference")?;
    let track = given["track"].as_str().unwrap_or("vocals");
    if !super::valid_id(song) || !(track == "mix" || valid_stem(track)) {
        bail!("Invalid voice reference");
    }
    let job = app.store.lock().unwrap().get(song)?;
    let mut value = source(song, &read_state(&app.root.join(song)), track)
        .context("Separate the reference song first: its vocal track is the voice")?;
    if track == "mix" {
        value = json!({"file": format!("{song}/audio.f32"), "samples": job.samples});
    }
    Ok(value)
}

/// A free name for a derived track: `vocals-svc`, `vocals-svc-2`, ...
fn derived_name(record: &Value, base: &str) -> String {
    let taken = |name: &str| {
        record["stems"]
            .as_array()
            .is_some_and(|stems| stems.iter().any(|stem| stem["name"] == name))
    };
    let stem: String = base.chars().take(24).collect();
    if !taken(&stem) {
        return stem;
    }
    (2..100)
        .map(|n| format!("{stem}-{n}"))
        .find(|name| !taken(name))
        .unwrap_or_else(|| format!("{stem}-{}", &new_id()[..4]))
}

/// Start one track task in the background; the record's `job` reports it.
fn run_task(
    app: &Arc<App>,
    id: &str,
    directory: &Path,
    kind: &str,
    track: &str,
    data: &Value,
) -> Result<Value> {
    let song = app.store.lock().unwrap().get(id)?;
    if !matches!(song.status.as_str(), "complete" | "stopped") || song.samples == 0 {
        bail!("Wait until the song has finished");
    }
    let record = read_state(directory);
    if record["status"] == "running" || record["job"]["status"] == "running" {
        bail!("Wait for the current task on this song to finish");
    }
    let model = chosen_model(app, kind, data)?;
    let root = models_root(app)?;
    let plan = super::audiocpp::resolve_tool(&root, &model, kind, preferred_build(app).as_deref())?;
    let job_id = new_id();
    let mut task = json!({
        "job": job_id,
        "id": id,
        "samples": song.samples,
        "track": track,
        "source": source(id, &record, track)?,
        "recipe": plan["recipe"],
        "server": plan["server"],
        "model": model,
        "license": plan["license"],
    });
    let mut job = json!({
        "kind": kind, "track": track, "status": "running", "model": model,
        "family": plan["family"], "license": plan["license"], "started": now(),
    });
    match kind {
        // A vocal keeps only its sung notes: the executor drops what falls outside the
        // passages voice activity detection finds, and other instruments' parts.
        "midi" => task["vocal"] = json!(vocal(&record, track)),
        "asr" => {
            if let Some(language) = data["language"].as_str() {
                if language.is_empty()
                    || language.len() > 32
                    || !language
                        .bytes()
                        .all(|b| b.is_ascii_alphabetic() || b == b' ')
                {
                    bail!("Invalid language");
                }
                task["language"] = json!(language);
            }
        }
        "svc" => {
            if track == "mix" {
                bail!("Choose the vocal track: voice conversion keeps the accompaniment");
            }
            task["reference"] = reference(app, id, data)?;
            task["scale"] = record["scale"].clone();
            let output = derived_name(
                &record,
                &format!(
                    "{track}-{}",
                    plan["family"].as_str().unwrap_or("svc").replace('_', "-")
                ),
            );
            task["output"] = json!(output);
            job["output"] = json!(output);
            job["reference"] = data["reference"].clone();
            if let Some(shift) = data["pitch_shift"].as_f64() {
                if !(-24.0..=24.0).contains(&shift) {
                    bail!("Choose a pitch shift between -24 and 24 semitones");
                }
                task["options"] = json!({"pitch_shift": shift});
            }
        }
        "svs" => {
            if track == "mix" {
                bail!("Choose the vocal track: singing synthesis keeps the accompaniment");
            }
            // The notes and word boundaries of both voices come from ROSVOT.
            let rosvot = super::audiocpp::tools(&root, "midi")
                .as_object()
                .and_then(|list| {
                    list.iter()
                        .find(|(_, item)| item["family"] == "rosvot" && item["available"] == true)
                        .map(|(id, _)| id.clone())
                })
                .context("Install ROSVOT first: it reads the notes the new voice sings")?;
            let notes = super::audiocpp::resolve_tool(
                &root,
                &rosvot,
                "midi",
                preferred_build(app).as_deref(),
            )?;
            task["notes_recipe"] = notes["recipe"].clone();
            task["notes_server"] = notes["server"].clone();
            let lyrics = data["lyrics"]
                .as_str()
                .map(str::to_owned)
                .or_else(|| song.options["lyrics"].as_str().map(str::to_owned))
                .filter(|text| !text.trim().is_empty())
                .or_else(|| heard_lyrics(directory, track))
                .context("Write the lyrics to sing")?;
            if lyrics.chars().count() > 4096 {
                bail!("The lyrics must fit 4096 characters");
            }
            task["lyrics"] = json!(lyrics);
            task["reference"] = reference(app, id, data)?;
            // Words given for the reference win: a library song may be sung in a language the
            // synthesis cannot read, or its transcription may be wrong.
            let given = data["reference"]["lyrics"]
                .as_str()
                .filter(|t| !t.trim().is_empty());
            let mut reference_lyrics = match (given, data["reference"]["song"].as_str()) {
                (Some(text), _) => json!(text),
                (None, Some(other)) => {
                    app.store.lock().unwrap().get(other)?.options["lyrics"].clone()
                }
                (None, None) => Value::Null,
            };
            // A reference song written without lyrics, an upload say, may have had them
            // transcribed from its vocal in the Studio.
            if reference_lyrics
                .as_str()
                .is_none_or(|t| t.trim().is_empty())
                && let Some(other) = data["reference"]["song"].as_str()
                && let Some(heard) = heard_lyrics(
                    &app.root.join(other),
                    data["reference"]["track"].as_str().unwrap_or("vocals"),
                )
            {
                reference_lyrics = json!(heard);
            }
            if reference_lyrics
                .as_str()
                .is_none_or(|t| t.trim().is_empty())
            {
                bail!("Give the lyrics the reference voice sings");
            }
            task["reference_lyrics"] = reference_lyrics;
            task["scale"] = record["scale"].clone();
            let output = derived_name(&record, &format!("{track}-sung"));
            task["output"] = json!(output);
            job["output"] = json!(output);
            job["reference"] = data["reference"].clone();
            job["edited_lyrics"] = json!(data["lyrics"].is_string());
            if let Some(shift) = data["pitch_shift"].as_f64() {
                if !(-24.0..=24.0).contains(&shift) {
                    bail!("Choose a pitch shift between -24 and 24 semitones");
                }
                task["options"] = json!({"pitch_shift": shift});
            }
        }
        _ => bail!("Unsupported track task"),
    }
    {
        let mut running = app.separations.0.lock().unwrap();
        if running.contains_key(id) {
            bail!("Wait for the current task on this song to finish");
        }
        running.insert(id.to_owned(), Task::new(&job_id));
    }
    app.make_way();
    let mut saved = record.clone();
    saved["job"] = job.clone();
    if let Err(error) = write_json(&directory.join(STATE), &saved) {
        app.separations.0.lock().unwrap().remove(id);
        return Err(error);
    }
    let worker = app.clone();
    let song_id = id.to_owned();
    let folder = directory.to_owned();
    let track = track.to_owned();
    let kind = job["kind"].clone();
    std::thread::spawn(move || {
        worker.clear_writers();
        // A singing model installed before the app prepared singing synthesis, or by the
        // command line: add the lyric reader to the app's environments on first use.
        let prepared = if kind == "svs" && !acemusic::runtime::singing_ready() {
            acemusic::runtime::add_singing(&AtomicBool::new(false), |_| {})
        } else {
            Ok(())
        };
        // A cancel while the environment was being prepared: start no model.
        let asked = |w: &App| {
            w.separations
                .0
                .lock()
                .unwrap()
                .get(&song_id)
                .is_some_and(|task| task.cancelled)
        };
        let result = prepared.and_then(|()| {
            if asked(&worker) {
                bail!("Cancelled")
            }
            worker.engine().call("track_task", task)
        });
        let cancelled = worker
            .separations
            .0
            .lock()
            .unwrap()
            .get(&song_id)
            .is_some_and(|task| task.cancelled);
        // Re-read: nothing else writes this song's record while the task runs.
        let mut record = read_state(&folder);
        job["finished"] = json!(now());
        match result {
            Ok(reply) if !cancelled => {
                job["status"] = json!("complete");
                job["seconds"] = reply["seconds"].clone();
                if kind == "midi" {
                    // These notes are the model's own: an edit from now on goes back to them.
                    for end in ["original.json", "original.mid"] {
                        let _ =
                            fs::remove_file(folder.join("notes").join(format!("{track}.{end}")));
                    }
                }
                if let Some(output) = reply["name"].as_str()
                    && let Some(stems) = record["stems"].as_array_mut()
                {
                    stems.retain(|stem| stem["name"] != output);
                    stems.push(json!({
                        "name": output,
                        "peak": reply["peak"],
                        "rms": reply["rms"],
                        "derived": {"from": track, "kind": job["kind"], "model": job["model"],
                                    "family": job["family"], "license": job["license"],
                                    "reference": job["reference"]},
                    }));
                }
                for key in [
                    "parts",
                    "notes",
                    "segments",
                    "reference_seconds",
                    "lines",
                    "voiced",
                ] {
                    if !reply[key].is_null() {
                        job[key] = reply[key].clone();
                    }
                }
            }
            outcome => {
                job["status"] = json!(if cancelled { "cancelled" } else { "failed" });
                if let Err(error) = outcome
                    && !cancelled
                {
                    job["error"] = json!(error.to_string());
                }
                if let Some(output) = job["output"].as_str() {
                    let _ = fs::remove_file(folder.join(FOLDER).join(format!("{output}.opus")));
                }
            }
        }
        record["job"] = job;
        if folder.is_dir()
            && let Err(error) = write_json(&folder.join(STATE), &record)
        {
            eprintln!("Could not record the track task of {song_id}: {error}");
        }
        worker.separations.0.lock().unwrap().remove(&song_id);
    });
    Ok(state(app, id, directory))
}

/// Whether a stem is a separated voice, by its name.
pub(super) fn is_voice(name: &str) -> bool {
    ["vocal", "singing", "lead"]
        .iter()
        .any(|p| name.starts_with(p))
}

/// Whether a track is a voice: a vocal stem, or a voice made from one.
fn vocal(record: &Value, track: &str) -> bool {
    is_voice(track)
        || record["stems"].as_array().is_some_and(|stems| {
            stems.iter().any(|stem| {
                stem["name"] == track && stem["derived"]["from"].as_str().is_some_and(is_voice)
            })
        })
}

/// The lyrics a recognizer heard in one track, with the time of each line and word.
fn lyrics(directory: &Path, name: &str) -> Result<Value> {
    let path = directory.join(LYRICS).join(format!("{name}.json"));
    let bytes =
        fs::read(&path).with_context(|| format!("No lyrics for {name}. Transcribe them first"))?;
    Ok(serde_json::from_slice(&bytes)?)
}

/// The transcribed lyrics of a track as lines of text, if any were heard.
fn heard_lyrics(directory: &Path, track: &str) -> Option<String> {
    if !valid_stem(track) {
        return None;
    }
    let lines = lyrics(directory, track).ok()?["lines"]
        .as_array()?
        .iter()
        .filter_map(|line| line["text"].as_str())
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    (!lines.is_empty()).then_some(lines)
}

fn separated_voice(record: &Value) -> Option<&str> {
    record["stems"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|stem| !stem["derived"].is_object())
        .filter_map(|stem| stem["name"].as_str())
        .find(|name| vocal(record, name))
}

/// The track a song's words are read from: its separated voice, else the song itself.
fn sung_track(record: &Value) -> &str {
    separated_voice(record)
        .filter(|_| record["status"] == "complete")
        .unwrap_or("mix")
}

/// The words heard in a song (`heard`) and in which `track`, the `source` they would be read
/// from now, and the `job` that reads them.
pub(super) fn words(app: &App, id: &str) -> Value {
    let directory = app.root.join(id);
    let mut state = state(app, id, &directory);
    let source = sung_track(&state).to_owned();
    let found = [source.as_str(), "mix"]
        .into_iter()
        .find_map(|track| Some((track, lyrics(&directory, track).ok()?)));
    let (track, heard) = found.map_or((Value::Null, Value::Null), |(track, heard)| {
        (json!(track), heard)
    });
    let job = Some(state["job"].take())
        .filter(|job| job["kind"] == "asr" && job["track"] == source.as_str());
    json!({"heard": heard, "track": track, "source": source, "job": job})
}

/// Read a song's words, with the usual recognizer unless `data` names another.
pub(super) fn listen(app: &Arc<App>, id: &str, data: &Value) -> Result<Value> {
    let directory = app.root.join(id);
    let mut data = data.clone();
    if data["model"].is_null()
        && let Some(model) = super::audiocpp::usual(&models_root(app)?, "asr")
    {
        data = json!({"model": model, "language": data["language"]});
    }
    let record = read_state(&directory);
    run_task(app, id, &directory, "asr", sung_track(&record), &data)
}

/// The separated vocal of a song as a track the executor can read, and its transcribed words.
pub(super) fn voice(id: &str, directory: &Path) -> Result<(Value, Value)> {
    let record = read_state(directory);
    let name = separated_voice(&record)
        .context("Separate this song first: its vocal track is the voice")?;
    let heard = lyrics(directory, name).unwrap_or(Value::Null);
    Ok((source(id, &record, name)?, heard))
}

/// The notes a transcription model wrote for one track.
fn notes(directory: &Path, name: &str) -> Result<Value> {
    let path = directory.join("notes").join(format!("{name}.json"));
    let bytes =
        fs::read(&path).with_context(|| format!("No notes for {name}. Transcribe it first"))?;
    let mut value: Value = serde_json::from_slice(&bytes)?;
    value["track"] = json!(name);
    Ok(value)
}

/// Notes changed in the piano roll, or `{"revert": true}` to go back to what the model wrote.
///
/// The first edit keeps the model's own files as `NAME.original.json` and `.mid`; the edited
/// notes replace `NAME.json`, and the page writes the MIDI file of edited notes itself.
fn edit_notes(directory: &Path, name: &str, data: &Value) -> Result<Value> {
    let folder = directory.join("notes");
    let current = folder.join(format!("{name}.json"));
    let original = folder.join(format!("{name}.original.json"));
    let (mid, original_mid) = (
        folder.join(format!("{name}.mid")),
        folder.join(format!("{name}.original.mid")),
    );
    if data["revert"] == true {
        if original.is_file() {
            fs::rename(&original, &current)?;
            if original_mid.is_file() {
                fs::rename(&original_mid, &mid)?;
            }
        }
        return notes(directory, name);
    }
    let parts = data["parts"].as_array().context("Send the edited parts")?;
    let mut value: Value = serde_json::from_slice(
        &fs::read(&current).with_context(|| format!("No notes for {name}. Transcribe it first"))?,
    )?;
    let old = value["parts"].as_array().cloned().unwrap_or_default();
    let mut edited = Vec::with_capacity(parts.len());
    for (index, part) in parts.iter().enumerate() {
        let mut list = Vec::new();
        for note in part["notes"].as_array().context("Every part needs notes")? {
            let fields = note
                .as_array()
                .context("A note is [start, end, pitch, velocity]")?;
            let number = |i: usize| fields.get(i).and_then(Value::as_f64);
            let (Some(start), Some(end), Some(pitch)) = (number(0), number(1), number(2)) else {
                bail!("A note is [start, end, pitch, velocity]");
            };
            ensure!(
                start.is_finite() && end > start && (0.0..=127.0).contains(&pitch),
                "A note must end after it starts, at a MIDI pitch"
            );
            let velocity = number(3).unwrap_or(100.0).clamp(1.0, 127.0).round() as u8;
            list.push(json!([start, end, pitch.round() as u8, velocity]));
        }
        ensure!(list.len() <= 200_000, "Too many notes");
        let mut kept = old.get(index).cloned().unwrap_or_else(|| json!({}));
        kept["notes"] = json!(list);
        edited.push(kept);
    }
    if !original.exists() {
        fs::copy(&current, &original)?;
        if mid.is_file() {
            fs::rename(&mid, &original_mid)?;
        }
    } else {
        let _ = fs::remove_file(&mid);
    }
    value["parts"] = json!(edited);
    value["edited"] = json!(true);
    write_json(&current, &value)?;
    notes(directory, name)
}

/// A recording uploaded as a voice reference for this song's voice conversion.
pub(super) fn upload_reference(app: &App, id: &str, body: &[u8]) -> Result<Value> {
    app.store.lock().unwrap().get(id)?;
    if body.is_empty() {
        bail!("The voice reference must be smaller than 50 MB");
    }
    let folder = app.root.join(id).join("references");
    fs::create_dir_all(&folder)?;
    let file = format!("ref-{}", &new_id()[..12]);
    fs::write(folder.join(format!("{file}.upload")), body)?;
    let mut reply = app
        .engine()
        .call("reference", json!({"id": id, "file": file}))?;
    reply["upload"] = json!(file);
    Ok(reply)
}

/// Remove a track this song's tasks made. Separated stems stay: separate again instead.
fn delete(directory: &Path, name: &str) -> Result<Value> {
    let mut record = read_state(directory);
    let stems = record["stems"].as_array_mut().context("No stems")?;
    let Some(index) = stems.iter().position(|stem| stem["name"] == name) else {
        bail!("No track {name}");
    };
    if stems[index]["derived"].is_null() {
        bail!("Only tracks made in the Studio can be removed; separate again to replace the stems");
    }
    stems.remove(index);
    let _ = fs::remove_file(directory.join(FOLDER).join(format!("{name}.opus")));
    for file in [
        format!("{name}.json"),
        format!("{name}.mid"),
        format!("{name}.original.json"),
        format!("{name}.original.mid"),
    ] {
        let _ = fs::remove_file(directory.join("notes").join(file));
    }
    let _ = fs::remove_file(directory.join(LYRICS).join(format!("{name}.json")));
    write_json(&directory.join(STATE), &record)?;
    Ok(json!({"deleted": name}))
}

/// A Studio mix saved as a new library song that remembers the song it came from.
fn save(app: &App, id: &str, directory: &Path, data: &Value) -> Result<Value> {
    let record = read_state(directory);
    let source_job = app.store.lock().unwrap().get(id)?;
    let list = data["tracks"]
        .as_array()
        .context("Choose the tracks to keep")?;
    if list.is_empty() || list.len() > 32 {
        bail!("Choose between 1 and 32 tracks");
    }
    let mut tracks = Vec::new();
    for item in list {
        let name = item["name"].as_str().context("Missing track name")?;
        let volume = item["volume"].as_f64().unwrap_or(1.0);
        if !(0.0..=2.0).contains(&volume) {
            bail!("Choose a volume between 0 and 2");
        }
        tracks.push(json!({"source": source(id, &record, name)?, "volume": volume, "name": name}));
    }
    let title = data["title"]
        .as_str()
        .map(|t| t.trim().chars().take(120).collect::<String>())
        .filter(|t| !t.is_empty())
        .unwrap_or_else(|| {
            format!(
                "{} (Studio)",
                source_job.song["title"].as_str().unwrap_or("Song")
            )
        });
    app.save_version(
        id,
        &title,
        json!({
            "tracks": tracks,
            "samples": source_job.samples,
        }),
    )
}

/// The address of one stem of a song, and how loud it is played beside the others.
pub(super) fn playable(app: &App, id: &str, name: &str) -> Result<(String, f64)> {
    let state = state(app, id, &app.root.join(id));
    let none = Vec::new();
    let stems = state["stems"].as_array().unwrap_or(&none);
    let found = stems.iter().find(|stem| stem["name"] == name);
    let Some(url) = found.and_then(|stem| stem["url"].as_str()) else {
        let names: Vec<&str> = stems
            .iter()
            .filter_map(|stem| stem["name"].as_str())
            .collect();
        bail!(
            "This song has no stem '{name}'{}",
            if names.is_empty() {
                "; separate it first".to_owned()
            } else {
                format!("; it has {}", names.join(", "))
            }
        );
    };
    let scale = state["scale"].as_f64().filter(|scale| *scale > 0.0);
    Ok((url.to_owned(), 1.0 / scale.unwrap_or(1.0)))
}

/// `/api/sessions/{id}/stems...` for a song in the library.
pub(super) fn route(
    app: &Arc<App>,
    method: &str,
    id: &str,
    action: &str,
    data: &Value,
) -> Result<Reply> {
    let directory = app.root.join(id);
    // Reject unknown songs the same way as the other song routes.
    app.store.lock().unwrap().get(id)?;
    let rest = action.strip_prefix("stems").unwrap_or_default();
    let rest = rest.strip_prefix('/').unwrap_or(rest);
    match (method, rest) {
        ("GET", "") => {
            let mut value = state(app, id, &directory);
            if let Ok(root) = models_root(app) {
                value["models"] = super::audiocpp::separators(&root);
            }
            value["tools"] = tool_lists(app);
            value["engine"] = json!(super::audiocpp::engine_installed());
            value["transcription"] = json!(
                saved_settings()["sheetsage2"]
                    .as_str()
                    .is_some_and(|folder| !folder.is_empty())
            );
            Reply::json(value)
        }
        ("POST", "") => {
            if read_state(&directory)["job"]["status"] == "running" {
                bail!("Wait for the current task on this song to finish");
            }
            Reply::json(start(app, id, &directory, data)?)
        }
        ("POST", "save") => Reply::json(save(app, id, &directory, data)?),
        ("POST", "cancel") => {
            let asked = app.separations.0.lock().unwrap().get_mut(id).map(|task| {
                task.cancelled = true;
                task.job.clone()
            });
            if let Some(job) = &asked {
                app.engine().call("separate_cancel", json!({"job": job}))?;
            }
            Reply::json(json!({"cancelled": asked.is_some()}))
        }
        (method, file) if file.ends_with(".opus") && !file.contains('/') && method == "GET" => {
            let path = directory.join(FOLDER).join(file);
            if !path.is_file() {
                bail!("Not found");
            }
            Ok(Reply::file(path, "audio/ogg", false))
        }
        (method, file) if method == "GET" && export_format(file).is_some() => {
            let (name, format) = export_format(file).unwrap();
            export(app, id, &directory, name, format)
        }
        ("GET", file) if file.ends_with("/notes") => {
            Reply::json(notes(&directory, file.trim_end_matches("/notes"))?)
        }
        ("POST", file) if file.ends_with("/notes") => {
            let name = file.trim_end_matches("/notes");
            if data.get("parts").is_some() || data["revert"] == true {
                return Reply::json(edit_notes(&directory, name, data)?);
            }
            Reply::json(run_task(app, id, &directory, "midi", name, data)?)
        }
        ("GET", file) if file.ends_with("/notes.mid") => {
            let name = file.trim_end_matches("/notes.mid");
            let path = directory.join("notes").join(format!("{name}.mid"));
            if !path.is_file() {
                bail!("No notes for {name}. Transcribe it first");
            }
            let mut reply = Reply::file(path, "audio/midi", true);
            reply.download = Some(format!(
                "attachment; filename=\"acemusic-{}-{name}.mid\"",
                &id[..8]
            ));
            Ok(reply)
        }
        ("GET", file) if file.ends_with("/lyrics") => {
            Reply::json(lyrics(&directory, file.trim_end_matches("/lyrics"))?)
        }
        ("POST", file) if file.ends_with("/lyrics") => {
            let name = file.trim_end_matches("/lyrics");
            if name == "mix" {
                bail!("Choose the vocal track: lyrics are read from the separated voice");
            }
            Reply::json(run_task(app, id, &directory, "asr", name, data)?)
        }
        ("POST", file) if file.ends_with("/convert") => Reply::json(run_task(
            app,
            id,
            &directory,
            "svc",
            file.trim_end_matches("/convert"),
            data,
        )?),
        ("POST", file) if file.ends_with("/sing") => Reply::json(run_task(
            app,
            id,
            &directory,
            "svs",
            file.trim_end_matches("/sing"),
            data,
        )?),
        ("POST", file) if file.ends_with("/delete") => {
            if read_state(&directory)["job"]["status"] == "running" {
                bail!("Wait for the current task on this song to finish");
            }
            Reply::json(delete(&directory, file.trim_end_matches("/delete"))?)
        }
        (method, file) if file.ends_with("/score") => {
            let name = file.trim_end_matches("/score");
            Reply::json(score(app, id, &directory, name, method == "POST")?)
        }
        _ => bail!("Not found"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stem_routes_accept_only_plain_names() {
        for action in [
            "stems",
            "stems/cancel",
            "stems/vocals.opus",
            "stems/drums/score",
            "stems/other_2.opus",
            "stems/bass/audio.m4a",
            "stems/bass/audio.wav",
            "stems/bass/audio.opus",
            "stems/bass/audio.ogg",
            "stems/references",
            "stems/save",
            "stems/vocals/notes",
            "stems/mix/notes",
            "stems/vocals/notes.mid",
            "stems/vocals/convert",
            "stems/vocals/sing",
            "stems/vocals/lyrics",
            "stems/vocals-soulx-singer/delete",
        ] {
            assert!(valid_action(action), "{action}");
        }
        for action in [
            "stems/",
            "stemsx",
            "stems/../song.json",
            "stems/Vocals.opus",
            "stems/a b.opus",
            "stems/vocals.wav",
            "stems/vocals.flac",
            "stems/vocals/audio.aac",
            "stems/vocals/audio",
            "stems/../audio.wav",
            "stems/.opus",
            "stems/vocals/score/x",
            "stems/-x.opus",
            "stems/../x/notes",
            "stems/Vocals/convert",
            "stems/vocals/notes.json",
            "stems/references/x",
            "stems/../x/lyrics",
            "stems/Vocals/lyrics",
        ] {
            assert!(!valid_action(action), "{action}");
        }
    }

    fn song() -> std::path::PathBuf {
        let folder = std::env::temp_dir().join(format!("acemusic-stems-{}", new_id()));
        stem(&folder, FOLDER, "old");
        write_json(
            &folder.join(STATE),
            &json!({"status": "complete", "stems": [{"name": "old"}]}),
        )
        .unwrap();
        folder
    }

    fn stem(folder: &Path, place: &str, name: &str) {
        fs::create_dir_all(folder.join(place)).unwrap();
        fs::write(folder.join(place).join(format!("{name}.opus")), name).unwrap();
    }

    fn there(folder: &Path, place: &str) -> Vec<String> {
        let mut names: Vec<_> = fs::read_dir(folder.join(place))
            .into_iter()
            .flatten()
            .map(|one| one.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn old_stems_stay_until_the_new_ones_are_in_their_place() {
        let folder = song();
        // There is nothing new to put there.
        assert!(replace(&folder).is_err());
        assert_eq!(there(&folder, FOLDER), ["old.opus"]);
        assert!(!folder.join(OLD).exists());
        stem(&folder, PARTIAL, "new");
        replace(&folder).unwrap();
        assert_eq!(there(&folder, FOLDER), ["new.opus"]);
        assert_eq!(there(&folder, OLD), ["old.opus"]);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_service_that_ended_leaves_the_stems_its_record_names() {
        let previous = json!({"status": "complete", "stems": [{"name": "old"}]});
        let running = json!({"status": "running", "previous": previous});
        for (record, files, kept) in [
            // Ended between the two moves, and after them but before the record was written.
            (Some(&running), vec![(OLD, "old")], "old"),
            (Some(&running), vec![(OLD, "old"), (FOLDER, "new")], "old"),
            // The record was written; only the old files are left over.
            (None, vec![(OLD, "older"), (FOLDER, "old")], "old"),
            // It had only begun.
            (
                Some(&running),
                vec![(FOLDER, "old"), (PARTIAL, "new")],
                "old",
            ),
        ] {
            let folder = song();
            fs::remove_dir_all(folder.join(FOLDER)).unwrap();
            for (place, name) in files {
                stem(&folder, place, name);
            }
            if let Some(record) = record {
                write_json(&folder.join(STATE), record).unwrap();
            }
            recover_song(&folder).unwrap();
            assert_eq!(there(&folder, FOLDER), [format!("{kept}.opus")]);
            assert!(!folder.join(OLD).exists() && !folder.join(PARTIAL).exists());
            let after = read_state(&folder);
            assert_eq!(after["status"], "complete");
            assert_eq!(after["stems"][0]["name"], "old");
            assert_eq!(after["last_attempt"]["error"].is_string(), record.is_some());
            assert!(after.get("previous").is_none());
            fs::remove_dir_all(folder).unwrap();
        }
    }

    #[test]
    fn vocal_tracks_are_stems_and_voices_made_from_them() {
        let record = json!({"stems": [{"name": "vocals"}, {"name": "drums"},
            {"name": "vocals-sung", "derived": {"from": "vocals"}},
            {"name": "voice-2", "derived": {"from": "vocals"}}]});
        for track in ["vocals", "singing_voice", "lead", "vocals-sung", "voice-2"] {
            assert!(vocal(&record, track), "{track}");
        }
        for track in ["drums", "mix", "instrumental", "other"] {
            assert!(!vocal(&record, track), "{track}");
        }
    }

    #[test]
    fn heard_lyrics_are_lines_of_text() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(root.join(LYRICS)).unwrap();
        let heard = json!({"model": "qwen3-asr", "lines": [
            {"start": 1.0, "end": 2.0, "text": " Hello world "}, {"start": 3.0, "end": 4.0, "text": ""},
            {"start": 5.0, "end": 6.0, "text": "这是歌"}]});
        fs::write(root.join(LYRICS).join("vocals.json"), heard.to_string()).unwrap();
        assert_eq!(
            heard_lyrics(&root, "vocals").as_deref(),
            Some("Hello world\n这是歌")
        );
        assert_eq!(lyrics(&root, "vocals").unwrap()["model"], "qwen3-asr");
        assert!(heard_lyrics(&root, "drums").is_none());
        assert!(heard_lyrics(&root, "../lyrics/vocals").is_none());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn derived_tracks_get_free_names() {
        let record = json!({"stems": [{"name": "vocals"}, {"name": "vocals-seed-vc"}]});
        assert_eq!(
            derived_name(&record, "vocals-soulx-singer"),
            "vocals-soulx-singer"
        );
        assert_eq!(derived_name(&record, "vocals-seed-vc"), "vocals-seed-vc-2");
        let long = "a".repeat(40);
        assert_eq!(derived_name(&record, &long).len(), 24);
        assert!(valid_stem(&derived_name(&record, "vocals-seed-vc")));
    }

    #[test]
    fn sources_name_the_song_or_one_of_its_stems() {
        let record = json!({"status": "complete", "scale": 0.9, "stems": [{"name": "vocals"}]});
        assert_eq!(source("a", &record, "mix").unwrap(), json!({"song": true}));
        assert_eq!(
            source("a", &record, "vocals").unwrap(),
            json!({"file": "a/stems/vocals.opus", "scale": 0.9})
        );
        assert!(source("a", &record, "drums").is_err());
        assert!(source("a", &json!({"status": "none"}), "vocals").is_err());
    }

    #[test]
    fn edited_notes_keep_the_model_s_and_can_go_back() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let folder = root.join("notes");
        fs::create_dir_all(&folder).unwrap();
        let written = json!({"model": "rosvot", "parts": [
            {"name": "Singing", "program": 0, "drums": false, "notes": [[0.5, 1.0, 60, 90]]}]});
        fs::write(folder.join("vocals.json"), written.to_string()).unwrap();
        fs::write(folder.join("vocals.mid"), b"MThd").unwrap();

        let edit = json!({"parts": [{"notes": [[0.5, 1.25, 62.4, 300], [2.0, 2.5, 64]]}]});
        let edited = edit_notes(&root, "vocals", &edit).unwrap();
        assert_eq!(edited["edited"], true);
        assert_eq!(
            edited["parts"][0]["name"], "Singing",
            "the part keeps what the model said about it"
        );
        assert_eq!(
            edited["parts"][0]["notes"],
            json!([[0.5, 1.25, 62, 127], [2.0, 2.5, 64, 100]])
        );
        assert!(folder.join("vocals.original.json").is_file());
        assert!(folder.join("vocals.original.mid").is_file());
        assert!(
            !folder.join("vocals.mid").exists(),
            "the page writes the MIDI file of edited notes"
        );

        // A second edit keeps the first original.
        edit_notes(&root, "vocals", &json!({"parts": [{"notes": []}]})).unwrap();
        let original: Value =
            serde_json::from_slice(&fs::read(folder.join("vocals.original.json")).unwrap())
                .unwrap();
        assert_eq!(original["parts"][0]["notes"], json!([[0.5, 1.0, 60, 90]]));

        let back = edit_notes(&root, "vocals", &json!({"revert": true})).unwrap();
        assert_eq!(back["parts"][0]["notes"], json!([[0.5, 1.0, 60, 90]]));
        assert!(back["edited"].is_null());
        assert!(folder.join("vocals.mid").is_file());
        assert!(!folder.join("vocals.original.json").exists());

        for bad in [
            json!({"parts": [{"notes": [[1.0, 0.5, 60]]}]}),
            json!({"parts": [{"notes": [[0.0, 0.5, 200]]}]}),
            json!({}),
        ] {
            assert!(edit_notes(&root, "vocals", &bad).is_err(), "{bad}");
        }
        fs::remove_dir_all(&root).unwrap();
    }
}
