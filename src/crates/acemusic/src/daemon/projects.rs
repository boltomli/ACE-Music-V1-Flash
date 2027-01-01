//! The editor's projects: tracks of clips made of songs, speech, sounds, pictures and videos.
//!
//! A project belongs to no song and lives in a folder of its own. It is changed by patches: the
//! clips and tracks that are new or different, by their ids, with the revision the writer had
//! read. Several writers, a person in the page and agents beside them, can so work on one
//! project: changes to different clips are both kept, and a writer whose clip somebody else has
//! changed in the meantime is told which one, instead of overwriting it. Every patch is written
//! to a log with who made it, why, and what was there before.
use super::App;
use super::project_edits::compound;
use super::{
    api::Reply,
    new_id, project_edits, project_make, stage,
    store::{self, now},
    valid_id, visuals,
};
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Map, Value, json};
use std::{
    collections::{BTreeMap, HashMap},
    fs,
    io::{BufRead, BufReader, Write},
    path::Path,
    sync::Mutex,
    time::{Duration, Instant},
};

pub(super) const FILE: &str = "project.json";
const LOG: &str = "changes.jsonl";
const FILES: &str = "files.json";
/// A patch of a long film stays far below this.
pub(super) const PATCH_LIMIT: usize = 8 << 20;
/// Samples at 48 kHz; the page's SHORTEST.
const SHORTEST: u64 = 2400;
/// Fields of a project that a patch may set.
pub(super) const FIELDS: [&str; 7] = [
    "name",
    "width",
    "height",
    "fps",
    "volume",
    "background",
    "marks",
];

/// One writer at a time reads a project, checks the patch against it and writes it.
static WRITING: Mutex<()> = Mutex::new(());

/// `/api/projects/{id}` and what is under it.
pub(super) fn project_path(path: &str) -> Option<(&str, &str)> {
    let rest = path.strip_prefix("/api/projects/")?;
    let (id, action) = rest.split_once('/').unwrap_or((rest, ""));
    (valid_id(id)
        && matches!(
            action,
            "" | "changes"
                | "delete"
                | "copy"
                | "sound"
                | "media"
                | "film"
                | "outline"
                | "edits"
                | "undo"
                | "agents"
                | "files"
                | "look"
                | "export"
                | "make"
                | "captions"
        ))
    .then_some((id, action))
}

pub(super) fn route(
    root: &Path,
    resolve: project_edits::Resolve,
    method: &str,
    path: &str,
    query: &HashMap<String, String>,
    body: &[u8],
    data: &Value,
) -> Result<Reply> {
    if path == "/api/projects" {
        return Reply::json(match method {
            "GET" => list(root),
            _ => create(root, data)?,
        });
    }
    let (id, action) = project_path(path).context("Not found")?;
    let folder = root.join(id);
    ensure!(folder.join(FILE).is_file(), "Not found");
    Reply::json(match (method, action) {
        ("GET", "") => read(&folder)?,
        ("POST", "") => return answer(change(&folder, data)?),
        ("POST", "edits") => return answer(edits(&folder, id, data, resolve)?),
        ("POST", "undo") => return answer(undo(&folder, data)?),
        ("GET", "outline") => {
            let saved = read(&folder)?;
            let mut view = project_edits::outline(&saved["project"]);
            view["id"] = json!(id);
            view["revision"] = saved["revision"].clone();
            view["agents"] = present(id);
            view["files"] = files(&folder);
            view["making"] = project_make::jobs(id);
            // How it was made is asked for with the clip, not read with every file.
            for file in view["files"].as_array_mut().into_iter().flatten() {
                file.as_object_mut().unwrap().remove("made");
            }
            view
        }
        ("POST", "agents") => {
            greet(id, &writer(data), data["doing"].as_str());
            json!({"agents": present(id)})
        }
        ("GET", "agents") => json!({"agents": present(id)}),
        ("GET", "files") => json!({"files": files(&folder)}),
        ("POST", "files") => add_file(&folder, id, data)?,
        ("GET", "look") => {
            if let Some(by) = query.get("by") {
                greet(id, by, None);
            }
            let saved = read(&folder)?;
            return stage::look(id, &saved, query);
        }
        ("POST", "export") => stage::export(id, &read(&folder)?, data)?,
        ("GET", "export") => stage::exporting(id),
        ("GET", "changes") => {
            let since = query.get("since").and_then(|v| v.parse().ok()).unwrap_or(0);
            let mut found = changes(&folder, since)?;
            found["agents"] = present(id);
            found["making"] = project_make::jobs(id);
            found
        }
        ("POST", "delete") => {
            project_make::forget(id);
            let _writing = WRITING.lock().unwrap();
            fs::remove_dir_all(&folder)?;
            json!({"deleted": id})
        }
        ("POST", "copy") => copy(root, id, data)?,
        ("POST", "media") => visuals::receive_media(&folder, query, body)?,
        ("GET", "media") => return visuals::media(&folder, query),
        ("POST", "film") => visuals::receive(&folder, query, body)?,
        ("GET", "film") => {
            let name = read(&folder)?["project"]["name"].clone();
            let mut reply = visuals::film(&folder)?;
            let name = name.as_str().filter(|name| !name.is_empty());
            let name = percent_encoding::utf8_percent_encode(
                name.unwrap_or("video"),
                percent_encoding::NON_ALPHANUMERIC,
            );
            reply.download = Some(format!(
                "attachment; filename=\"acemusic-{}.mp4\"; filename*=UTF-8''{name}.mp4",
                &id[..8]
            ));
            return Ok(reply);
        }
        _ => bail!("Not found"),
    })
}

/// The projects, the one changed last first.
fn list(root: &Path) -> Value {
    let mut found: Vec<Value> = fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let id = entry.file_name().to_string_lossy().into_owned();
            let saved = valid_id(&id).then(|| read(&entry.path()).ok()).flatten()?;
            let project = &saved["project"];
            let clips = project["clips"].as_array()?;
            Some(
                json!({"id": id, "revision": saved["revision"], "updated": saved["updated"],
                "name": project["name"], "width": project["width"], "height": project["height"],
                "length": clips.iter().filter_map(end).max().unwrap_or(0), "clips": clips.len(),
                "face": face(clips), "film": saved["film"], "stems": saved["stems"]}),
            )
        })
        .collect();
    found.sort_by(|a, b| {
        let at = |v: &Value| v["updated"].as_f64().unwrap_or(0.0);
        at(b).total_cmp(&at(a))
    });
    json!({ "projects": found })
}

/// What a project is known by in the list: its first picture, else a theme or a song in it.
fn face(clips: &[Value]) -> Value {
    let first = |kind: &str| {
        clips
            .iter()
            .filter(|clip| clip["source"]["kind"] == kind)
            .min_by_key(|clip| clip["start"].as_u64())
    };
    ["image", "video", "theme", "song", "stem"]
        .into_iter()
        .find_map(first)
        .map(|clip| {
            let source = &clip["source"];
            json!({"kind": source["kind"], "id": source["id"], "url": source["url"]})
        })
        .or_else(|| {
            clips
                .iter()
                .filter_map(|clip| clip["source"]["clips"].as_array())
                .map(|inner| face(inner))
                .find(|face| !face.is_null())
        })
        .unwrap_or(Value::Null)
}

fn create(root: &Path, data: &Value) -> Result<Value> {
    let project = &data["project"];
    check(project)?;
    let id = new_id();
    let folder = root.join(&id);
    fs::create_dir_all(&folder)?;
    let mut saved = json!({"revision": 1, "updated": now(), "touched": {}, "project": project});
    // The song whose music video this is, so that the song finds it again.
    // The same for the project its stems are worked on in.
    for name in ["film", "stems"] {
        if let Some(song) = data[name].as_str().filter(|song| valid_id(song)) {
            saved[name] = json!(song);
        }
    }
    write(&folder, &saved)?;
    Ok(json!({"id": id, "revision": 1, "project": project}))
}

/// A project of its own that begins as another one is now. Its files are the same ones where the
/// disk can do that: they are never written again.
fn copy(root: &Path, id: &str, data: &Value) -> Result<Value> {
    let from = root.join(id);
    let saved = read(&from)?;
    let (old, new) = (format!("/api/projects/{id}/"), new_id());
    let here = |value: &Value| -> Result<Value> {
        let text = value
            .to_string()
            .replace(&old, &format!("/api/projects/{new}/"));
        Ok(serde_json::from_str(&text)?)
    };
    let mut project = here(&saved["project"])?;
    if let Some(name) = data["name"].as_str() {
        project["name"] = json!(name.chars().take(80).collect::<String>());
    }
    let folder = root.join(&new);
    let done = (|| {
        let media = visuals::media_folder(&from);
        fs::create_dir_all(visuals::media_folder(&folder))?;
        for file in fs::read_dir(media).into_iter().flatten().flatten() {
            let to = visuals::media_folder(&folder).join(file.file_name());
            if file.path().is_file() && fs::hard_link(file.path(), &to).is_err() {
                fs::copy(file.path(), &to)?;
            }
        }
        store::write_json(&folder.join(FILES), &here(&files(&from))?)?;
        write(
            &folder,
            &json!({"revision": 1, "updated": now(), "touched": {}, "project": project}),
        )
    })();
    if done.is_err() {
        let _ = fs::remove_dir_all(&folder);
    }
    done.map(|()| json!({"id": new, "revision": 1}))
}

/// The mix of a project in a format the page cannot write: it is sent as a WAV file, `format`
/// writes it as another one, and `GET` gives that once.
pub(super) fn sound(
    app: &App,
    method: &str,
    id: &str,
    query: &HashMap<String, String>,
    body: &[u8],
) -> Result<Reply> {
    let folder = app.projects().join(id);
    ensure!(folder.join(FILE).is_file(), "Not found");
    let Some(format) = query.get("format") else {
        ensure!(method == "POST", "Not found");
        return Reply::json(visuals::receive_sound(&folder, query, body)?);
    };
    ensure!(
        super::api::EXPORT_FORMATS.contains(&format.as_str()),
        "Unknown format"
    );
    let (mix, file) = (folder.join("mix.wav"), folder.join(format!("mix.{format}")));
    if method == "POST" {
        ensure!(format != "wav", "The page writes WAV files itself");
        ensure!(mix.is_file(), "Send the sound first");
        let made = app.engine().call(
            "convert",
            json!({"source": mix, "file": file, "format": format}),
        );
        let _ = fs::remove_file(&mix);
        made?;
        return Reply::json(json!({"bytes": fs::metadata(&file)?.len()}));
    }
    ensure!(file.is_file(), "Not found");
    Ok(Reply::file(file, super::api::export_media(format), true))
}

fn write(folder: &Path, saved: &Value) -> Result<()> {
    store::write_json(&folder.join(FILE), saved)
}

pub(super) fn read(folder: &Path) -> Result<Value> {
    serde_json::from_slice(&fs::read(folder.join(FILE))?).context("The project cannot be read")
}

fn end(clip: &Value) -> Option<u64> {
    clip["start"]
        .as_u64()?
        .checked_add(clip["length"].as_u64()?)
}

/// Refuse a project no page could show: whoever wrote it learns what is wrong with it.
fn check(project: &Value) -> Result<()> {
    check_at(project, 0)
}
fn check_at(project: &Value, depth: usize) -> Result<()> {
    ensure!(project["version"] == 1, "The project needs version 1");
    for (field, high) in [("width", 7680.0), ("height", 7680.0), ("fps", 120.0)] {
        let value = project[field].as_f64().unwrap_or(0.0);
        ensure!(
            value >= 1.0 && value <= high,
            "The project's {field} is out of range"
        );
    }
    ensure!(
        project["background"].is_null() || project_edits::is_color(&project["background"]),
        "The project's background is a color such as #101010"
    );
    for mark in project["marks"].as_array().into_iter().flatten() {
        ensure!(
            mark["id"].is_string() && mark["time"].is_u64(),
            "A mark needs an id and a time in whole samples"
        );
    }
    let mut tracks = HashMap::new();
    for track in project["tracks"]
        .as_array()
        .context("The project has no tracks")?
    {
        let id = track["id"].as_str().context("A track has no id")?;
        let kind = track["kind"].as_str().unwrap_or("");
        ensure!(
            matches!(kind, "text" | "effect" | "picture" | "sound"),
            "Track {id} has an unknown kind"
        );
        ensure!(
            tracks.insert(id, kind).is_none(),
            "Two tracks have the id {id}"
        );
    }
    let mut rows: BTreeMap<&str, Vec<(u64, u64, &str)>> = BTreeMap::new();
    let mut seen = std::collections::HashSet::new();
    for clip in project["clips"]
        .as_array()
        .context("The project has no clips")?
    {
        let id = clip["id"].as_str().context("A clip has no id")?;
        ensure!(seen.insert(id), "Two clips have the id {id}");
        let start = clip["start"]
            .as_u64()
            .with_context(|| format!("Clip {id} needs a start in whole samples"))?;
        ensure!(
            clip["length"]
                .as_u64()
                .is_some_and(|length| length >= SHORTEST),
            "Clip {id} needs a length of at least {SHORTEST} samples"
        );
        ensure!(
            clip["from"].is_null() || clip["from"].is_u64(),
            "Clip {id} needs its place in the source in whole samples"
        );
        let track = clip["track"].as_str().unwrap_or("");
        let kind = tracks
            .get(track)
            .with_context(|| format!("Clip {id} is on a track that does not exist"))?;
        ensure!(
            project_edits::track_kind(&clip["source"]) == Some(*kind),
            "Clip {id} does not belong on a {kind} track"
        );
        if compound::is_compound(&clip["source"]) {
            let source = &clip["source"];
            ensure!(
                depth < compound::DEEPEST,
                "Compound clips can lie at most {} deep in each other",
                compound::DEEPEST
            );
            ensure!(
                source["id"].is_string() && source["length"].is_u64(),
                "Compound clip {id} needs an id and a length"
            );
            check_at(&compound::inside_of(source, &project["fps"]), depth + 1)
                .with_context(|| format!("Inside of clip {id}"))?;
        }
        ensure!(
            depth == 0 || clip["source"]["kind"] != "pending",
            "Clip {id} is still being made; it cannot lie in a compound"
        );
        // A page plays what it finds here, so only this service's own files are allowed.
        if let Some(url) = clip["source"]["url"].as_str() {
            ensure!(
                (url.starts_with("/api/sessions/") || url.starts_with("/api/projects/"))
                    && !url.contains(".."),
                "Clip {id} shows a file from elsewhere"
            );
        }
        rows.entry(track)
            .or_default()
            .push((start, end(clip).context("Clip is too long")?, id));
    }
    for row in rows.values_mut() {
        row.sort_unstable();
        for pair in row.windows(2) {
            ensure!(
                pair[1].0 >= pair[0].1,
                "Clips {} and {} overlap on one track",
                pair[0].2,
                pair[1].2
            );
        }
    }
    Ok(())
}

/// Put the new and changed `items` in a list of things with ids; null takes one out. What was
/// there before is noted in `before`.
fn merge(
    list: &mut Vec<Value>,
    items: &Map<String, Value>,
    before: &mut Map<String, Value>,
) -> Result<()> {
    for (id, item) in items {
        let at = list.iter().position(|other| other["id"] == id.as_str());
        before.insert(id.clone(), at.map_or(Value::Null, |at| list[at].clone()));
        match (at, item.is_null()) {
            (Some(at), true) => {
                list.remove(at);
            }
            (None, true) => {}
            (at, false) => {
                ensure!(item["id"] == id.as_str(), "The id inside {id} differs");
                match at {
                    Some(at) => list[at] = item.clone(),
                    None => list.push(item.clone()),
                }
            }
        }
    }
    Ok(())
}

fn answer(value: Value) -> Result<Reply> {
    let refused = !value["conflicts"].is_null();
    let mut reply = Reply::json(value)?;
    if refused {
        reply.status = 409;
    }
    Ok(reply)
}

/// Who works on which project now, and at what: name, words, last seen.
type Crew = BTreeMap<String, (String, Instant)>;
static CREWS: Mutex<BTreeMap<String, Crew>> = Mutex::new(BTreeMap::new());
/// An agent that has done nothing for so long has gone.
const GONE: Duration = Duration::from_secs(600);

pub(super) fn greet(id: &str, by: &str, doing: Option<&str>) {
    let mut crews = CREWS.lock().unwrap();
    let crew = crews.entry(id.to_owned()).or_default();
    let name: String = by.trim().chars().take(60).collect();
    if name.is_empty() || matches!(name.as_str(), "page" | "cli") {
        return;
    }
    if doing == Some("") {
        crew.remove(&name);
        return;
    }
    let entry = crew
        .entry(name)
        .or_insert_with(|| (String::new(), Instant::now()));
    entry.1 = Instant::now();
    if let Some(doing) = doing {
        entry.0 = doing.chars().take(200).collect();
    }
}

fn present(id: &str) -> Value {
    let mut crews = CREWS.lock().unwrap();
    let Some(crew) = crews.get_mut(id) else {
        return json!([]);
    };
    crew.retain(|_, (_, seen)| seen.elapsed() < GONE);
    crew.iter()
        .map(|(name, (doing, seen))| json!({"name": name, "doing": doing, "idle": seen.elapsed().as_secs()}))
        .collect()
}

/// The files added to a project, also those that lie on no track yet.
pub(super) fn files(folder: &Path) -> Value {
    fs::read(folder.join(FILES))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_else(|| json!([]))
}

/// Note what a sent file is, so that a change can name it. Its length and size are read by the
/// stage when the writer does not know them. `remove` takes one off the list again; what was made
/// of it can still be brought back by an undo, so the file itself stays as long as the project.
fn add_file(folder: &Path, id: &str, data: &Value) -> Result<Value> {
    if let Some(url) = data["remove"].as_str() {
        let _writing = WRITING.lock().unwrap();
        let mut list = files(folder);
        let known = list.as_array_mut().context("The files cannot be read")?;
        known.retain(|other| other["url"] != url);
        store::write_json(&folder.join(FILES), &list)?;
        return Ok(json!({"files": list}));
    }
    let file = data["file"].as_str().context("Name the file")?;
    let kind = visuals::media_kind(file).context("Choose a picture, a video or a sound")?;
    ensure!(
        visuals::media_path(folder, file).is_file(),
        "The file is not here yet"
    );
    let url = format!("/api/projects/{id}/media?file={file}");
    let mut entry =
        json!({"kind": kind, "url": url, "name": data["name"].as_str().unwrap_or(file)});
    let known = data["length"].as_u64().filter(|length| *length >= SHORTEST);
    if let Some(length) = known.filter(|_| kind != "image") {
        entry["length"] = json!(length);
        let size = |name: &str| {
            data[name]
                .as_u64()
                .filter(|size| (1..=65536).contains(size))
        };
        if let (true, Some(width), Some(height)) =
            (data["kind"] != "audio", size("width"), size("height"))
        {
            entry["width"] = json!(width);
            entry["height"] = json!(height);
            entry["sound"] = json!(data["sound"] != false);
        } else {
            entry["kind"] = json!("audio");
        }
    } else if kind != "image" {
        let facts = stage::probe(&url)?;
        let length = facts["seconds"].as_f64().unwrap_or(0.0) * 48000.0;
        ensure!(length >= SHORTEST as f64, "This file cannot be played");
        entry["length"] = json!(length.round() as u64);
        if facts["width"].as_u64().is_some_and(|width| width > 0) {
            entry["width"] = facts["width"].clone();
            entry["height"] = facts["height"].clone();
            entry["sound"] = facts["sound"].clone();
        } else {
            entry["kind"] = json!("audio");
        }
    }
    let _writing = WRITING.lock().unwrap();
    let mut list = files(folder);
    let known = list.as_array_mut().context("The files cannot be read")?;
    known.retain(|other| other["url"] != entry["url"]);
    known.push(entry.clone());
    store::write_json(&folder.join(FILES), &list)?;
    Ok(entry)
}

/// Keep something that was made, and put it into the clips that wait for it. The clip may be
/// gone by then: it is among the files all the same.
pub(super) fn deliver(
    folder: &Path,
    clip: &str,
    mut entry: Value,
    by: &str,
    note: &str,
) -> Result<()> {
    let _writing = WRITING.lock().unwrap();
    let mut list = files(folder);
    let known = list.as_array_mut().context("The files cannot be read")?;
    // Several tries of one clip are told apart by a number.
    let tries = known
        .iter()
        .filter(|other| other["group"] == entry["group"])
        .count();
    if tries > 0 {
        entry["name"] = json!(format!(
            "{} ({})",
            entry["name"].as_str().unwrap_or(""),
            tries + 1
        ));
    }
    known.push(entry.clone());
    store::write_json(&folder.join(FILES), &list)?;
    let saved = read(folder)?;
    let mut project = saved["project"].clone();
    project_edits::deliver(&mut project, clip, &entry)?;
    let mut patch = project_edits::diff(&saved["project"], &project);
    if patch.is_null() {
        return Ok(());
    }
    patch["base"] = saved["revision"].clone();
    patch["by"] = json!(by);
    patch["note"] = json!(note);
    commit(folder, saved, &patch).map(|_| ())
}

/// Take out clips that wait for something nobody makes any more.
pub(super) fn withdraw(folder: &Path, group: &str, by: &str) -> Result<()> {
    let _writing = WRITING.lock().unwrap();
    let saved = read(folder)?;
    let mut patch = json!({"base": saved["revision"], "by": by, "note": "Stopped making a clip"});
    for clip in saved["project"]["clips"].as_array().into_iter().flatten() {
        if clip["source"]["kind"] == "pending" && clip["source"]["group"] == group {
            patch["clips"][clip["id"].as_str().unwrap_or("")] = Value::Null;
        }
    }
    if patch["clips"].is_null() {
        return Ok(());
    }
    commit(folder, saved, &patch).map(|_| ())
}

/// The source of a file by its name, address or the beginning of its stored name.
pub(super) fn find_file(root: &Path, id: &str, wanted: &str) -> Result<Value> {
    let list = files(&root.join(id));
    let found: Vec<&Value> = list
        .as_array()
        .into_iter()
        .flatten()
        .filter(|file| {
            file["name"] == wanted
                || file["url"] == wanted
                || file["url"]
                    .as_str()
                    .and_then(|url| url.split_once("?file="))
                    .is_some_and(|(_, name)| name == wanted)
        })
        .collect();
    // Two files of one name: the one added last.
    found
        .last()
        .map(|file| (*file).clone())
        .with_context(|| format!("The project has no file '{wanted}'; add it first"))
}

/// Several changes in the words of an editor, all made or none. See project_edits.rs.
pub(super) fn edits(
    folder: &Path,
    id: &str,
    data: &Value,
    resolve: project_edits::Resolve,
) -> Result<Value> {
    let by = writer(data);
    greet(id, &by, data["doing"].as_str());
    let _writing = WRITING.lock().unwrap();
    let saved = read(folder)?;
    let revision = saved["revision"].as_u64().unwrap_or(1);
    // The same request sent again, because its answer was lost, is not done twice.
    let request = data["request"]
        .as_str()
        .filter(|request| !request.is_empty());
    if let Some(done) = request.and_then(|request| saved["requests"].get(request)) {
        return Ok(done.clone());
    }
    let base = data["base"].as_u64().unwrap_or(revision);
    ensure!(base <= revision, "The project has no revision {base}");
    let mut project = saved["project"].clone();
    let done = project_edits::run(&mut project, &data["ops"], resolve)?;
    let touched = |name: &&String| saved["touched"][*name].as_u64().is_some_and(|at| at > base);
    let conflicts: Vec<&String> = done.named.iter().filter(touched).collect();
    if !conflicts.is_empty() {
        let now: Vec<Value> = conflicts
            .iter()
            .filter_map(|name| name.strip_prefix("clips/"))
            .filter_map(|id| {
                saved["project"]["clips"]
                    .as_array()?
                    .iter()
                    .find(|clip| clip["id"] == id)
            })
            .map(project_edits::row)
            .collect();
        return Ok(
            json!({"error": format!("Somebody else changed this since revision {base}. Nothing was changed. Now, at revision {revision}: {}", json!(now)), "conflicts": conflicts, "now": now, "revision": revision}),
        );
    }
    let mut patch = project_edits::diff(&saved["project"], &project);
    let mut reply = json!({"revision": revision, "notes": done.notes, "made": done.made, "changed": [], "removed": []});
    let clips = project["clips"].as_array().unwrap();
    for (id, clip) in patch["clips"].as_object().into_iter().flatten() {
        if clip.is_null() {
            reply["removed"].as_array_mut().unwrap().push(json!(id));
        } else if let Some(clip) = clips.iter().find(|clip| clip["id"] == id.as_str()) {
            let mut row = project_edits::row(clip);
            row["track"] = clip["track"].clone();
            reply["changed"].as_array_mut().unwrap().push(row);
        }
    }
    let length = project_edits::outline(&project);
    reply["length"] = length["length"].clone();
    for note in length["notes"].as_array().into_iter().flatten() {
        reply["notes"].as_array_mut().unwrap().push(note.clone());
    }
    if patch.is_null() {
        return Ok(reply);
    }
    if data["dry_run"] == true {
        check(&project)?;
        reply["dry_run"] = json!(true);
        return Ok(reply);
    }
    patch["base"] = json!(revision);
    patch["by"] = json!(by);
    patch["note"] = data["note"].clone();
    reply["revision"] = json!(revision + 1);
    let mut saved = saved;
    if let Some(request) = request {
        if !saved["requests"].is_object()
            || saved["requests"]
                .as_object()
                .is_some_and(|known| known.len() >= 64)
        {
            saved["requests"] = json!({});
        }
        saved["requests"][request] = reply.clone();
    }
    commit(folder, saved, &patch)?;
    Ok(reply)
}

/// Take back a change: the one named, or the last of this writer that still stands.
fn undo(folder: &Path, data: &Value) -> Result<Value> {
    let by = writer(data);
    let log = changes(folder, 0)?;
    let log = log["changes"].as_array().context("Nothing to take back")?;
    let now = read(folder)?["project"].clone();
    // A clip that was placed and is gone since, or the other way round: that is taken back already.
    let still = |entry: &Value| {
        let before = &entry["before"];
        let same = |name: &str, id: &str, was: &Value| {
            let there = now[name].as_array().into_iter().flatten();
            there
                .clone()
                .find(|item| item["id"] == id)
                .unwrap_or(&Value::Null)
                == was
        };
        ["set", "order"].iter().any(|name| !before[*name].is_null())
            || ["tracks", "clips"].iter().any(|name| {
                before[*name]
                    .as_object()
                    .into_iter()
                    .flatten()
                    .any(|(id, was)| !same(name, id, was))
            })
    };
    let undone: Vec<&Value> = log.iter().map(|entry| &entry["undoes"]).collect();
    let entry = log
        .iter()
        .rev()
        .find(|entry| match data["revision"].as_u64() {
            Some(revision) => entry["revision"] == revision,
            None => {
                entry["by"] == by.as_str()
                    && entry["undoes"].is_null()
                    && !undone.contains(&&entry["revision"])
                    && still(entry)
            }
        })
        .context("There is no change to take back")?;
    let mut patch = json!({"base": entry["revision"], "by": by, "undoes": entry["revision"],
        "note": format!("Took back: {}", entry["note"].as_str().unwrap_or("a change"))});
    for name in ["set", "tracks", "order", "clips"] {
        if !entry["before"][name].is_null() {
            patch[name] = entry["before"][name].clone();
        }
    }
    let mut done = change(folder, &patch)?;
    if done["conflicts"].is_null() {
        done["undone"] = entry["revision"].clone();
    }
    Ok(done)
}

/// Apply a patch: `{base, by, note, set, tracks, order, clips}`. `base` is the revision the
/// writer read. Replies with the new revision, or with the ids somebody else changed since.
fn change(folder: &Path, patch: &Value) -> Result<Value> {
    let _writing = WRITING.lock().unwrap();
    commit(folder, read(folder)?, patch)
}

/// Write a patch over the project just read. The writer holds the lock.
fn commit(folder: &Path, mut saved: Value, patch: &Value) -> Result<Value> {
    let revision = saved["revision"].as_u64().unwrap_or(1);
    let base = patch["base"]
        .as_u64()
        .context("Say which revision the change is made to")?;
    ensure!(base <= revision, "The project has no revision {base}");
    let none = Map::new();
    let part = |name: &str| patch[name].as_object().unwrap_or(&none);
    let (set, tracks, clips) = (part("set"), part("tracks"), part("clips"));
    let order = patch["order"].as_array();
    // Ids are the project's own names, so a field and a clip can share one table.
    let mut names: Vec<String> = [("set", set), ("tracks", tracks), ("clips", clips)]
        .iter()
        .flat_map(|(name, items)| items.keys().map(move |key| format!("{name}/{key}")))
        .collect();
    if order.is_some() {
        names.push("order".into());
    }
    ensure!(!names.is_empty(), "The change is empty");
    let changed = |name: &String| saved["touched"][name].as_u64().is_some_and(|at| at > base);
    let conflicts: Vec<&String> = names.iter().filter(|name| changed(name)).collect();
    if !conflicts.is_empty() {
        return Ok(
            json!({"error": "Somebody else changed this in the meantime", "conflicts": conflicts, "revision": revision}),
        );
    }
    let project = &mut saved["project"];
    let mut before = json!({});
    for (field, value) in set {
        ensure!(FIELDS.contains(&field.as_str()), "A project has no {field}");
        before["set"][field] = project[field].clone();
        project[field] = value.clone();
    }
    for (name, items) in [("tracks", tracks), ("clips", clips)] {
        if items.is_empty() {
            continue;
        }
        let mut was = Map::new();
        merge(
            project[name]
                .as_array_mut()
                .context("The project cannot be read")?,
            items,
            &mut was,
        )?;
        before[name] = Value::Object(was);
    }
    if let Some(order) = order {
        let list = project["tracks"]
            .as_array_mut()
            .context("The project cannot be read")?;
        before["order"] = list.iter().map(|track| track["id"].clone()).collect();
        // A track the writer had not heard of keeps its place at the end.
        list.sort_by_key(|track| {
            order
                .iter()
                .position(|id| *id == track["id"])
                .unwrap_or(usize::MAX)
        });
    }
    // Two changes that are fine alone can still put two clips on one place.
    if let Err(error) = check(project) {
        if base < revision {
            return Ok(
                json!({"error": error.to_string(), "conflicts": names, "revision": revision}),
            );
        }
        return Err(error);
    }
    let next = revision + 1;
    let updated = now();
    let mut entry = json!({"revision": next, "time": updated, "by": writer(patch), "patch": {}, "before": before});
    if let Some(note) = patch["note"].as_str() {
        entry["note"] = json!(note.chars().take(300).collect::<String>());
    }
    if !patch["undoes"].is_null() {
        entry["undoes"] = patch["undoes"].clone();
    }
    for name in ["set", "tracks", "order", "clips"] {
        if !patch[name].is_null() {
            entry["patch"][name] = patch[name].clone();
        }
    }
    if !saved["touched"].is_object() {
        saved["touched"] = json!({});
    }
    for name in &names {
        saved["touched"][name] = json!(next);
    }
    saved["revision"] = json!(next);
    saved["updated"] = json!(updated);
    // The log first: a revision without its entry could not be followed by another writer.
    let mut log = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(folder.join(LOG))?;
    writeln!(log, "{entry}")?;
    write(folder, &saved)?;
    Ok(json!({"revision": next, "merged": base < revision}))
}

pub(super) fn writer(patch: &Value) -> String {
    let by = patch["by"].as_str().unwrap_or("").trim();
    if by.is_empty() {
        "page".into()
    } else {
        by.chars().take(60).collect()
    }
}

/// The changes after a revision, for a page or an agent that follows the project.
fn changes(folder: &Path, since: u64) -> Result<Value> {
    let revision = read(folder)?["revision"].as_u64().unwrap_or(1);
    let mut found = Vec::new();
    if since < revision
        && let Ok(file) = fs::File::open(folder.join(LOG))
    {
        for line in BufReader::new(file).lines() {
            // An entry whose project was not written, or half an entry, is not a change.
            let Ok(entry) = serde_json::from_str::<Value>(&line?) else {
                continue;
            };
            let at = entry["revision"].as_u64().unwrap_or(0);
            if at > since && at <= revision {
                found.retain(|other: &Value| other["revision"] != entry["revision"]);
                found.push(entry);
            }
        }
    }
    Ok(json!({"revision": revision, "changes": found}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn clip(id: &str, track: &str, start: u64, length: u64) -> Value {
        json!({"id": id, "track": track, "start": start, "length": length, "from": 0, "source": {"kind": "video", "url": "/api/projects/x/media?file=y.mp4"}})
    }

    fn project() -> Value {
        json!({"version": 1, "name": "Film", "width": 1920, "height": 1080, "fps": 30, "volume": 1,
            "tracks": [{"id": "p", "kind": "picture"}, {"id": "s", "kind": "sound"}],
            "clips": [clip("a", "p", 0, 48000), clip("b", "p", 48000, 48000)]})
    }

    struct Folder(PathBuf);
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn started() -> (Folder, PathBuf) {
        let root = Folder(std::env::temp_dir().join(uuid::Uuid::new_v4().to_string()));
        let made = create(&root.0, &json!({"project": project()})).unwrap();
        let folder = root.0.join(made["id"].as_str().unwrap());
        (root, folder)
    }

    #[test]
    fn two_writers_keep_both_changes_unless_they_touch_the_same_clip() {
        let (root, folder) = started();
        let done = change(&folder, &json!({"base": 1, "by": "agent", "note": "later", "clips": {"b": clip("b", "p", 96000, 48000)}})).unwrap();
        assert_eq!(done, json!({"revision": 2, "merged": false}));
        // The other writer has only read revision 1.
        let done = change(
            &folder,
            &json!({"base": 1, "clips": {"a": clip("a", "p", 0, 24000)}}),
        )
        .unwrap();
        assert_eq!(done, json!({"revision": 3, "merged": true}));
        let refused = change(&folder, &json!({"base": 1, "clips": {"b": null}})).unwrap();
        assert_eq!(refused["conflicts"], json!(["clips/b"]));
        // Alone each is fine; together they would lie on each other.
        let refused = change(
            &folder,
            &json!({"base": 2, "clips": {"c": clip("c", "p", 100000, 48000)}}),
        )
        .unwrap();
        assert_eq!(refused["conflicts"], json!(["clips/c"]));
        let saved = read(&folder).unwrap();
        assert_eq!(saved["revision"], 3);
        assert_eq!(
            saved["project"]["clips"],
            json!([clip("a", "p", 0, 24000), clip("b", "p", 96000, 48000)])
        );
        let log = changes(&folder, 1).unwrap();
        assert_eq!(log["changes"].as_array().unwrap().len(), 2);
        assert_eq!(log["changes"][0]["by"], "agent");
        assert_eq!(
            log["changes"][0]["before"]["clips"]["b"],
            clip("b", "p", 48000, 48000)
        );
        assert_eq!(changes(&folder, 3).unwrap()["changes"], json!([]));
        assert_eq!(list(&root.0)["projects"][0]["length"], 144000);
    }

    #[test]
    fn a_song_finds_the_project_of_its_music_video_after_changes() {
        let (root, folder) = started();
        assert_eq!(list(&root.0)["projects"][0]["film"], Value::Null);
        let project = read(&folder).unwrap()["project"].clone();
        let song = "0123456789abcdef0123456789abcdef";
        let made = create(&root.0, &json!({"project": project, "film": song})).unwrap();
        let id = made["id"].as_str().unwrap();
        change(
            &root.0.join(id),
            &json!({"base": 1, "clips": {"b": clip("b", "p", 96000, 48000)}}),
        )
        .unwrap();
        let all = list(&root.0);
        let film = all["projects"]
            .as_array()
            .unwrap()
            .iter()
            .find(|one| one["film"] == song)
            .unwrap();
        assert_eq!(
            (film["id"].as_str().unwrap(), &film["revision"]),
            (id, &json!(2))
        );
        // What is no song is not kept.
        let made = create(&root.0, &json!({"project": project, "film": "../x"})).unwrap();
        let saved = read(&root.0.join(made["id"].as_str().unwrap())).unwrap();
        assert_eq!(saved["film"], Value::Null);
    }

    #[test]
    fn a_project_nobody_could_show_is_refused_and_nothing_is_written() {
        let (_root, folder) = started();
        let mut outside = clip("c", "p", 200000, 48000);
        outside["source"]["url"] = json!("https://example.com/a.mp4");
        for bad in [
            json!({"base": 1}),
            json!({"clips": {"a": null}}),
            json!({"base": 9, "clips": {"a": null}}),
            json!({"base": 1, "clips": {"c": clip("c", "p", 10, 48000)}}),
            json!({"base": 1, "clips": {"c": clip("c", "s", 200000, 48000)}}),
            json!({"base": 1, "clips": {"c": clip("c", "none", 200000, 48000)}}),
            json!({"base": 1, "clips": {"c": clip("d", "p", 200000, 48000)}}),
            json!({"base": 1, "clips": {"c": clip("c", "p", 200000, 5)}}),
            json!({"base": 1, "clips": {"c": outside}}),
            json!({"base": 1, "tracks": {"p": null}}),
            json!({"base": 1, "set": {"path": "x"}}),
            json!({"base": 1, "set": {"fps": 0}}),
        ] {
            assert!(change(&folder, &bad).is_err(), "{bad}");
        }
        assert_eq!(read(&folder).unwrap()["revision"], 1);
        assert!(!folder.join(LOG).exists());
        assert!(create(&folder, &json!({"project": {"version": 1}})).is_err());
    }

    #[test]
    fn what_is_gone_already_is_not_taken_back_again() {
        let (_root, folder) = started();
        let first = clip("one", "p", 4_800_000, 48000);
        let mut wish = clip("two", "p", 9_600_000, 48000);
        wish["source"] = json!({"kind": "pending", "of": "video", "name": "x", "group": "g"});
        change(
            &folder,
            &json!({"base": 1, "by": "Ana", "note": "first", "clips": {"one": first}}),
        )
        .unwrap();
        change(
            &folder,
            &json!({"base": 2, "by": "Ana", "note": "wish", "clips": {"two": wish}}),
        )
        .unwrap();
        withdraw(&folder, "g", "cli").unwrap();
        // The clip that was being made has been stopped: the change before it is the last one.
        assert_eq!(undo(&folder, &json!({"by": "Ana"})).unwrap()["undone"], 2);
        assert!(undo(&folder, &json!({"by": "Ana"})).is_err());
    }

    #[test]
    fn tracks_can_be_added_and_put_in_order() {
        let (_root, folder) = started();
        change(&folder, &json!({"base": 1, "tracks": {"q": {"id": "q", "kind": "picture"}}, "order": ["q", "p", "s"], "set": {"name": "New"}})).unwrap();
        let saved = read(&folder).unwrap();
        let ids: Vec<_> = saved["project"]["tracks"]
            .as_array()
            .unwrap()
            .iter()
            .map(|track| track["id"].clone())
            .collect();
        assert_eq!(ids, ["q", "p", "s"]);
        assert_eq!(saved["project"]["name"], "New");
        assert!(
            change(&folder, &json!({"base": 1, "order": ["p"]})).unwrap()["conflicts"].is_array()
        );
    }

    #[test]
    fn only_known_paths_reach_a_project() {
        let id = new_id();
        assert_eq!(
            project_path(&format!("/api/projects/{id}/media")),
            Some((id.as_str(), "media"))
        );
        assert_eq!(
            project_path(&format!("/api/projects/{id}")),
            Some((id.as_str(), ""))
        );
        for bad in [
            "/api/projects/../x",
            "/api/projects/",
            &format!("/api/projects/{id}/project.json"),
        ] {
            assert_eq!(project_path(bad), None);
        }
    }
}
