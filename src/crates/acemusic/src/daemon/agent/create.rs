//! The assistant's tools for songs, voices, pictures and films. Most are those of `mcp.rs`, as a
//! model of the page sees them: who works on a project, where a file goes and what costs money is
//! filled in here or asked of the user. `voices.rs` has those that run on the models for tracks,
//! `library.rs` finds songs and projects by what a model calls them.
use super::{Desk, Done, Progress, Sight, tool};
use crate::daemon::{film_tools, local_ai};
use acemusic::language::Model;
use anyhow::{Context, Result, anyhow, bail, ensure};
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    thread,
    time::Duration,
};

mod aside;
mod library;
mod pay;
mod voices;

use aside::{Away, aside};

/// Filled in here, or asked of the user.
const HIDDEN: [&str; 8] = [
    "by", "folder", "paid", "note", "doing", "format", "base", "dry_run",
];
/// The tools whose new song can be given a name at once.
const TITLED: [&str; 2] = ["make_song", "remix_song"];
/// What a small model can do without: with fewer fields it makes fewer mistakes.
const RARE: [&str; 8] = [
    "project",
    "seed",
    "model",
    "quality",
    "last",
    "speed",
    "melody_only",
    "width",
];
/// Shorter words for a small model, which has little room.
const BRIEFLY: [(&str, &str); 9] = [
    (
        "make_music_video",
        "Make a music video (MP4) of a song from themes that change with its sections. They are chosen when left out.",
    ),
    (
        "draw_artwork",
        "Draw pictures for a song; the first becomes its cover. With 'video', make short clips instead, which takes minutes.",
    ),
    (
        "remix_song",
        "Make a song again in another style, with its melody and words, as a new song. Flash model only.",
    ),
    (
        "replace_part",
        "Make one part of a song again, put new music in, or cut a part out, as a new song. Flash model only.",
    ),
    ("list_projects", "The film projects."),
    (
        "read_project",
        "The tracks, clips and files of the project, times in seconds, and what is still being made.",
    ),
    (
        "make_for_project",
        "Make speech, sounds, music, pictures or video clips on the timeline. Each takes its place at once and is filled when it is ready. Without items it tells which models are here.",
    ),
    (
        "look_at_project",
        "See the film: one picture with its frames at some times. Look after a group of changes.",
    ),
    ("undo_project_change", "Take back your last change."),
];
/// The tools that work on a project, besides the plain ones of `film_tools.rs`.
const FILM: [&str; 7] = [
    "read_project",
    "edit_project",
    "make_for_project",
    "look_at_project",
    "undo_project_change",
    "caption_project",
    "export_project",
];
/// What makes a song with the music model.
const SONGS: [&str; 5] = [
    "make_song",
    "continue_song",
    "remix_song",
    "retake_song",
    "replace_part",
];
/// The other commands that take long.
const SLOW: [&str; 5] = [
    "draw_artwork",
    "make_music_video",
    "export_song",
    "export_project",
    "caption_project",
];

/// Every tool, with all its fields.
fn all() -> Vec<Value> {
    let own = vec![
        tool(
            "list_songs",
            "The songs of the library, newest first. Every tool takes a song by its id or exact title.",
            &[],
            json!({"search": {"type": "string", "description": "Only songs with these words in the title or description"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 100, "default": 20}}),
        ),
        tool(
            "show_song",
            "Description, lyrics, tempo, key and length of a song, and the names of its pictures, clips and stems.",
            &["song"],
            json!({"song": {"type": "string", "description": "Song id or exact title"}}),
        ),
        tool(
            "use_picture",
            "Use a picture the user attached to a message: with 'song' as its cover, without as a file of the open project, to be placed there by the name you are told.",
            &["picture"],
            json!({"picture": {"type": "string", "description": "Its id"},
                "song": {"type": "string", "description": "Song id or exact title"}}),
        ),
        tool(
            "open_project",
            "Open another project for the user, and work on that one from now on.",
            &["project"],
            json!({"project": {"type": "string", "description": "Id or exact name"}}),
        ),
        tool(
            "status",
            "Whether the music model is loaded, what is being made, and whether songs are billed.",
            &[],
            json!({}),
        ),
    ];
    let Value::Array(mut all) = crate::mcp::tools() else {
        return own;
    };
    let mut own: Vec<Value> = own.into_iter().chain(voices::tools()).collect();
    all.retain(|tool| {
        // Here the work is waited for, and no file of the computer is opened.
        !["check_work", "add_file_to_project"].contains(&name(tool))
            && own.iter().all(|one| name(one) != name(tool))
    });
    all.append(&mut own);
    all
}

fn name(tool: &Value) -> &str {
    tool["name"].as_str().unwrap_or_default()
}

/// A tool as the models of the page see it.
fn plain(mut tool: Value) -> Value {
    fn reword(value: &mut Value) {
        match value {
            Value::String(text) => {
                for (old, new) in [
                    (" or audio file", ""),
                    (" Saves an audio file.", ""),
                    (" and save its audio file", ""),
                    (", unique id prefix", ""),
                    (
                        "Save a library song as an audio file.",
                        "Save a library song as an audio file. It lands in Music/ACE Music of the user. No other place is possible, but the user can move it.",
                    ),
                ] {
                    *text = text.replace(old, new);
                }
            }
            Value::Array(items) => items.iter_mut().for_each(reword),
            Value::Object(fields) => fields.values_mut().for_each(reword),
            _ => {}
        }
    }
    reword(&mut tool);
    let known = name(&tool).to_owned();
    without(&mut tool, |field| {
        HIDDEN.contains(&field) && !(known == "export_song" && field == "format")
    });
    if TITLED.contains(&known.as_str()) {
        tool["inputSchema"]["properties"]["title"] = json!({"type": "string", "description": "A name for the new song, in the language of its lyrics"});
    }
    // It works on the open project, unless it names another.
    if FILM.contains(&known.as_str()) {
        let schema = &mut tool["inputSchema"];
        schema["properties"]["project"]["description"] =
            json!("Id or exact name. The open project when left out");
        schema["required"]
            .as_array_mut()
            .unwrap()
            .retain(|field| field != "project");
    }
    tool.as_object_mut().unwrap().remove("annotations");
    tool
}

/// Take fields out of a tool.
fn without(tool: &mut Value, left: impl Fn(&str) -> bool) {
    let schema = &mut tool["inputSchema"];
    if let Some(fields) = schema["properties"].as_object_mut() {
        fields.retain(|field, _| !left(field));
    }
    if let Some(needed) = schema.get_mut("required").and_then(Value::as_array_mut) {
        needed.retain(|field| !field.as_str().is_some_and(&left));
    }
}

/// The same tool in few letters, for a small model.
fn small(mut tool: Value) -> Value {
    fn bare(value: &mut Value) {
        if let Some(fields) = value.as_object_mut() {
            fields.retain(|field, value| {
                !["default", "minimum", "maximum", "maxItems"].contains(&field.as_str())
                    && !(field == "description" && *value == "Song id or exact title")
            });
            fields.values_mut().for_each(bare);
        }
    }
    let known = name(&tool).to_owned();
    without(&mut tool, |field| {
        RARE.contains(&field) && known != "open_project"
            || known == "draw_artwork" && ["from", "seconds"].contains(&field)
    });
    bare(&mut tool["inputSchema"]);
    if let Some((_, about)) = BRIEFLY.iter().find(|(tool, _)| *tool == known) {
        tool["description"] = json!(about);
    }
    tool
}

/// The tools for a small model, which loses its way in many: those for what is open.
fn few(film: bool, sees: bool) -> Vec<Value> {
    let wanted = |tool: &str| {
        if film {
            FILM.contains(&tool) && tool != "edit_project"
                || ["list_songs", "show_song", "separate_song", "use_picture"].contains(&tool)
        } else {
            !FILM.contains(&tool)
        }
    };
    let plainly = if film {
        film_tools::tools()
    } else {
        Vec::new()
    };
    let others = all()
        .into_iter()
        .filter(|tool| wanted(name(tool)))
        .map(|tool| small(plain(tool)));
    plainly
        .into_iter()
        .chain(others)
        .filter(|tool| sees || name(tool) != "look_at_project")
        .collect()
}

pub(super) fn tools(sight: &Sight, model: &Model) -> Vec<Value> {
    if !model.small() {
        let mut all = every_tool();
        all.retain(|tool| model.vision || name(tool) != "look_at_project");
        all
    } else {
        few(!sight.project.is_empty(), model.vision)
    }
}

pub(super) fn every_tool() -> Vec<Value> {
    all().into_iter().map(plain).collect()
}

/// The name the user sees a tool under.
pub(super) fn shown(name: &str) -> &str {
    if film_tools::has(name) {
        "edit_project"
    } else {
        name
    }
}

/// The fields of a tool that name a song.
fn song_fields(name: &str) -> &'static [&'static str] {
    match name {
        "make_song" => &["cover", "voice", "style"],
        "remix_song" => &["song", "style"],
        _ => &["song"],
    }
}

/// Put ids in the place of titles. The command line takes a file as well where it takes a song, and
/// an id is never one.
fn name_songs(desk: &dyn Desk, name: &str, given: &mut Value) -> Result<()> {
    for field in song_fields(name) {
        let Some(wanted) = given[*field]
            .as_str()
            .filter(|text| !text.trim().is_empty())
        else {
            continue;
        };
        let found = library::song(desk, wanted).map_err(|error| match *field {
            "song" => error,
            field => anyhow!("'{field}' is a song of the library. {error}. A recording is uploaded by the user on the page first"),
        })?;
        given[*field] = json!(found.0);
    }
    Ok(())
}

/// Wait until the music model is there, and load it when nobody has. False when the user writes
/// something meanwhile.
fn ready(desk: &dyn Desk) -> Result<bool> {
    let app = desk.app();
    loop {
        let info = app.info()?;
        match info["readiness"].as_str() {
            Some("cold") => app.wake()?,
            Some("warming") => {}
            Some("failed") => bail!(
                "The music model could not be loaded: {}. {}",
                info["failure"]["cause"]
                    .as_str()
                    .unwrap_or("the log of the service says why"),
                match info["failure"]["kind"].as_str() {
                    Some("graphics" | "memory") =>
                        "It helps to close other programs that need much memory, or to use a smaller model: list_models, use_model",
                    _ => "Another model may work: list_models, use_model",
                }
            ),
            _ => return app.require_ready().map(|()| true),
        }
        ensure!(
            !desk.stopped(),
            "Stopped by the user before anything was made. The music model goes on loading"
        );
        if desk.waiting() {
            return Ok(false);
        }
        desk.progress(Progress {
            text: "The models are warming up".into(),
            ..Progress::default()
        });
        thread::sleep(Duration::from_millis(500));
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

pub(super) fn call(desk: &dyn Desk, name: &str, given: Value) -> Result<Done> {
    used(desk, name, given).map_err(|error| {
        // The commands say only that a model is missing. Here one can be had.
        let said = format!("{error:#}");
        let asks = |part: &str| part.starts_with("Download ") || part.starts_with("Install ");
        if said.split(": ").any(asks) || said.contains("is not installed") {
            return anyhow!(
                "{said}. list_models shows which there are, and install_model asks the user"
            );
        }
        error
    })
}

fn used(desk: &dyn Desk, name: &str, mut given: Value) -> Result<Done> {
    let app = desk.app();
    name_songs(desk, name, &mut given)?;
    match name {
        "list_songs" => return library::list(app, &given),
        "show_song" => {
            return library::show(desk, given["song"].as_str().context("'song' is needed")?);
        }
        "open_project" => return library::open(desk, &given),
        "use_picture" => return use_picture(desk, &given),
        "status" => return library::status(app),
        name if voices::has(name) => {
            let tool = name.to_owned();
            return aside(desk, name, move |away| voices::call(away, &tool, &given));
        }
        _ => {}
    }
    let change = film_tools::change(name, &given)?;
    let (name, mut given) = match change {
        Some(op) => ("edit_project", json!({"ops": [op]})),
        None => (name, given),
    };
    if FILM.contains(&name) {
        given["project"] = json!(match given["project"].as_str() {
            Some(wanted) if !wanted.trim().is_empty() => library::project(desk, wanted)?.0,
            _ => desk.sight().project,
        });
        ensure!(
            given["project"] != "",
            "No project is open. list_projects shows them, open_project opens one, and new_project begins one"
        );
        given["by"] = json!("Assistant");
        if let Some(ops) = given.get_mut("ops") {
            library::name_sources(desk, ops)?;
        }
    }
    if name == "draw_artwork" {
        // They are told with the ending they are served with.
        for field in ["last", "from"] {
            let names = given
                .get_mut(field)
                .into_iter()
                .flat_map(|field| match field {
                    Value::Array(names) => names.as_mut_slice(),
                    one => std::slice::from_mut(one),
                });
            for picture in names {
                *picture = json!(picture.as_str().and_then(|name| name.split('.').next()));
            }
        }
    }
    let mut items = given["items"].as_array().into_iter().flatten();
    if items.any(|item| item["kind"] == "music") && !ready(desk)? {
        return Ok(Done {
            told: json!(
                "The music model is still loading, and the user wrote something, which follows. Nothing was ordered yet"
            ),
            ..Done::default()
        });
    }
    if let Some(answer) = pay::declined(desk, name, &mut given)? {
        return Ok(answer);
    }
    if SONGS.contains(&name) || SLOW.contains(&name) {
        let tool = name.to_owned();
        return aside(desk, name, move |away| make(away, &tool, given));
    }
    if name == "make_for_project" {
        app.writers_gone();
    }
    let reply = desk.commands().call(name, &given)?;
    done(desk, name, &given, reply)
}

/// Put a picture of the user where they want it.
fn use_picture(desk: &dyn Desk, given: &Value) -> Result<Done> {
    let wanted = given["picture"].as_str().unwrap_or_default();
    let (title, file) = local_ai::attached(desk.app(), desk.talk(), wanted)?;
    if let Some(song) = given["song"].as_str().filter(|song| !song.is_empty()) {
        let app = desk.app();
        app.set_cover(song, Some(("jpg", &std::fs::read(file)?)), None)?;
        let job = library::job(app, song).context("The song is gone")?;
        let mut card = library::card(&job);
        card["cover"] = json!({"song": job.id});
        return Ok(Done {
            told: json!(format!(
                "It is the cover of {} now. The user can take it back beside the song",
                library::title(&job)
            )),
            card,
            picture: None,
        });
    }
    let project = desk.sight().project;
    ensure!(
        !project.is_empty(),
        "Name the 'song' it is the cover of, or open a project first: open_project, new_project"
    );
    // In the project it has the name the user knows it by.
    let folder =
        std::env::temp_dir().join(format!("acemusic-assistant-{:016x}", rand::random::<u64>()));
    std::fs::create_dir_all(&folder)?;
    let _swept = Swept(Some(folder.clone()));
    let stem = title.rsplit_once('.').map_or(&*title, |(stem, _)| stem);
    let letter = |one: char| {
        if one.is_alphanumeric() || " -_".contains(one) {
            one
        } else {
            '_'
        }
    };
    let stem: String = stem.chars().take(60).map(letter).collect();
    let stem = match stem.trim() {
        "" => "picture",
        stem => stem,
    };
    let copy = folder.join(format!("{stem}.jpg"));
    std::fs::copy(file, &copy)?;
    let added = desk.commands().call(
        "add_file_to_project",
        &json!({"project": project, "file": copy, "by": "Assistant"}),
    )?;
    Ok(Done {
        told: json!({"file": added["name"], "kind": added["kind"], "next": "It is among the files of the project. Place it on the timeline by this name"}),
        ..Done::default()
    })
}

/// Run a command that takes long.
fn make(desk: &Away, name: &str, mut given: Value) -> Result<Done> {
    let app = desk.app();
    let sings = SONGS.contains(&name);
    if sings {
        ready(desk)?;
    }
    // These need the graphics card, which a language model may fill.
    if sings && !app.songs_online() || matches!(name, "draw_artwork" | "caption_project") {
        app.writers_gone();
    }
    // The library keeps songs and pictures; only films and exports are files the user asked for.
    let passing = (sings || name == "draw_artwork").then(|| {
        std::env::temp_dir().join(format!("acemusic-assistant-{:016x}", rand::random::<u64>()))
    });
    if let Some(folder) = &passing {
        given["folder"] = json!(folder);
    }
    let _swept = Swept(passing);
    if TITLED.contains(&name) {
        let title = given
            .as_object_mut()
            .and_then(|given| given.remove("title"));
        desk.title(title.as_ref().and_then(Value::as_str).unwrap_or_default());
    }
    let reply = desk.run(name, &given).map_err(|error| {
        if given["paid"] == true && !sings {
            return anyhow!(
                "{error:#}. Some of it may be paid for. Tell the user before you order it again"
            );
        }
        error
    })?;
    done(desk, name, &given, reply)
}

/// What the model is told of a file. The user sees where it is and can open it.
fn kept(file: &Value) -> Value {
    let name = file.as_str().and_then(|file| Path::new(file).file_name());
    json!({"file": name.map(|name| name.to_string_lossy()), "where": "ACE Music in the user's music folder"})
}

/// What the model is told of a reply, and what the user sees of it.
fn done(desk: &dyn Desk, name: &str, given: &Value, reply: Value) -> Result<Done> {
    let id = reply["id"].as_str().unwrap_or_default();
    let file = &reply["file"];
    let (told, card) = match name {
        "draw_artwork" => {
            let pictures = reply["pictures"].as_array().into_iter().flatten();
            let names: Vec<String> = pictures.filter_map(library::served).collect();
            let kind = if given["video"] == true {
                "clips"
            } else {
                "pictures"
            };
            let job = library::job(desk.app(), id).context("The song is gone")?;
            let title = library::title(&job);
            (
                json!({"id": library::brief(id), "title": title, kind: names}),
                json!({kind: {"song": id, "title": title, "names": names}}),
            )
        }
        "make_music_video" => (
            kept(file),
            json!({"film": {"song": id, "title": reply["title"], "file": file}}),
        ),
        "list_projects" => {
            let rows = reply.as_array().into_iter().flatten().cloned();
            let rows = rows.map(|mut row| {
                row["id"] = json!(row["id"].as_str().map(library::brief));
                row
            });
            (rows.collect(), Value::Null)
        }
        "export_song" | "export_project" => (kept(file), json!({"file": file})),
        "new_project" => {
            desk.turn_to(id);
            let title = &reply["name"];
            (
                json!({"id": library::brief(id), "name": title, "next": "It is open now"}),
                json!({"project": {"id": id, "title": title}}),
            )
        }
        "look_at_project" => {
            return Ok(Done {
                told: json!("The picture follows."),
                picture: reply["picture"].as_str().map(String::from),
                ..Done::default()
            });
        }
        name if SONGS.contains(&name) || name == "rename_song" => {
            return library::made(desk.app(), id, &reply["plan"]);
        }
        _ => (reply, Value::Null),
    };
    Ok(Done {
        told,
        card,
        picture: None,
    })
}

#[cfg(test)]
mod tests {
    use super::super::allowed;
    use super::*;
    use acemusic::language::Kind;

    fn model(kind: Kind, vision: bool) -> Model {
        Model {
            server: String::new(),
            kind,
            id: "m".into(),
            name: None,
            tools: true,
            vision,
            thinks: false,
            context: None,
            size: None,
            aside: false,
        }
    }

    fn names(tools: &[Value]) -> Vec<&str> {
        tools.iter().map(name).collect()
    }

    #[test]
    fn pi_has_every_tool_whatever_is_open() {
        let open = Sight {
            project: "a".into(),
            ..Sight::default()
        };
        let pi = tools(&Sight::default(), &model(Kind::Pi, true));
        assert_eq!(pi, tools(&open, &model(Kind::Pi, true)));
        let mut known = names(&pi);
        known.sort();
        let every = "caption_project change_voice continue_song draw_artwork edit_project \
            export_project export_song list_projects list_songs look_at_project \
            make_for_project make_music_video make_song new_project open_project \
            read_project remix_song rename_song replace_part retake_song separate_song \
            show_song sing_words status transcribe_song undo_project_change use_picture";
        assert_eq!(known.join(" "), every);
        let blind = tools(&open, &model(Kind::Pi, false));
        assert_eq!(blind.len() + 1, pi.len());
        assert!(!names(&blind).contains(&"look_at_project"));
    }

    #[test]
    fn a_small_model_gets_what_fits_what_is_open_in_few_letters() {
        for (film, has, lacks) in [
            (true, "place", "make_song"),
            (true, "separate_song", "edit_project"),
            (false, "change_voice", "place"),
            (false, "open_project", "read_project"),
        ] {
            let sight = Sight {
                project: if film { "a".into() } else { String::new() },
                ..Sight::default()
            };
            let list = tools(&sight, &model(Kind::Own, true));
            assert!(names(&list).contains(&has), "{has}");
            assert!(!names(&list).contains(&lacks), "{lacks}");
            let letters = serde_json::to_string(&list).unwrap().len();
            assert!(letters < 9700, "{film}: {letters}");
        }
    }

    #[test]
    fn a_model_is_never_told_of_money_or_of_who_it_is() {
        let lists = [few(true, true), few(false, true), every_tool()];
        for (small, tool) in lists
            .iter()
            .enumerate()
            .flat_map(|(at, list)| list.iter().map(move |tool| (at < 2, tool)))
        {
            let schema = &tool["inputSchema"];
            let needed = schema["required"].as_array();
            for hidden in ["by", "folder", "paid", "base"] {
                assert!(schema["properties"][hidden].is_null(), "{hidden}");
                assert!(needed.is_none_or(|list| list.iter().all(|one| one != hidden)));
            }
            // It works on the open project, unless a large model names another.
            if name(tool) != "open_project" {
                assert!(!small || schema["properties"]["project"].is_null());
                assert!(needed.is_none_or(|list| list.iter().all(|one| one != "project")));
            }
        }
    }

    #[test]
    fn a_model_decides_only_what_it_was_shown() {
        let given = |film: bool, name: &str, given: Value| {
            let list = few(film, true);
            let tool = list.iter().find(|tool| tool["name"] == name).unwrap();
            allowed(name, &tool["inputSchema"], given).map_err(|error| error.to_string())
        };
        for (film, name, wrong) in [
            (false, "make_song", json!({"folder": "/tmp"})),
            (false, "make_song", json!({"paid": true})),
            (true, "export_project", json!({"folder": "/tmp"})),
            (true, "read_project", json!({"project": "another"})),
            (true, "look_at_project", json!({"by": "Claude"})),
            (true, "make_for_project", json!({"clip": "a"})),
            (
                true,
                "make_for_project",
                json!({"items": [{"kind": "video"}, {"paid": true}]}),
            ),
            (true, "caption_project", json!({"model": "/tmp/x"})),
        ] {
            let (field, _) = match wrong["items"][1].as_object() {
                Some(item) => item.iter().next().unwrap(),
                None => wrong.as_object().unwrap().iter().next().unwrap(),
            };
            let told = given(film, name, wrong.clone()).unwrap_err();
            let says = format!("{name} has no '{field}'. Leave it out. It has ");
            assert!(told.contains(&says), "{told}");
        }
        // What it leaves open is no wish, and a text stays a text whatever it says.
        let open =
            json!({"description": "--output=/tmp/x", "lyrics": null, "folder": "", "paid": null});
        assert_eq!(
            given(false, "make_song", open).unwrap(),
            json!({"description": "--output=/tmp/x", "lyrics": null})
        );
        let items = json!({"items": [{"kind": "video", "from": 1.5, "as": "a"}, {"last": "$a"}]});
        assert_eq!(
            given(true, "make_for_project", items.clone()).unwrap(),
            items
        );
    }

    #[test]
    fn a_large_model_writes_every_change_of_a_film_in_one_list() {
        let every = every_tool();
        let tool = every.iter().find(|tool| name(tool) == "edit_project");
        let schema = &tool.unwrap()["inputSchema"];
        let given = json!({"ops": [{"op": "set", "clip": "a", "join": {"id": "wipe", "length": 1}},
            {"op": "inside", "clip": "b", "ops": [{"op": "split", "clip": "c", "at": 2}]}]});
        assert_eq!(
            allowed("edit_project", schema, given.clone()).unwrap(),
            given
        );
        assert!(allowed("edit_project", schema, json!({"by": "Someone"})).is_err());
    }

    #[test]
    fn no_tool_is_said_to_take_a_file_of_the_computer() {
        for tool in every_tool() {
            let text = tool.to_string().to_lowercase();
            for word in ["audio file.", "or audio file", "full path", "folder"] {
                let export = name(&tool) == "export_song" && word == "audio file.";
                assert!(export || !text.contains(word), "{word}: {text}");
            }
        }
    }
}
