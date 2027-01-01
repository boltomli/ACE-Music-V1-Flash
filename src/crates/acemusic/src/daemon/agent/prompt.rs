//! What the assistant is told: its rules, which stay the same as long as the model does, and with
//! each message how things stand.
use super::{Sight, skills};
use crate::daemon::{
    App, audiocpp, logs, pictures::models_root, project_edits, project_make, projects,
    saved_settings, valid_id,
};
use acemusic::{
    addons::{API_MODEL, STEP_MODEL, STEP10_MODEL},
    language::Model,
    online, pictures,
};
use serde_json::{Value, json};
use std::path::Path;

const RULES: &str = include_str!("../../../assets/assistant/rules.md");
/// For models with a small window.
const SHORT: &str = include_str!("../../../assets/assistant/rules-short.md");
/// The rules speak of the state by these words.
const HEAD: &str = "How things stand now";
/// What a project may take, in letters. It goes with every message, so that several of them have
/// to fit into the window of a small model; `read_project` shows more.
const TOLD: usize = 4_000;
/// How many names are given of one kind of model.
const NAMES: usize = 4;

#[cfg(test)]
pub(super) const TEXTS: [(&str, &str); 2] = [("The rules", RULES), ("The short rules", SHORT)];

pub(super) fn rules(_app: &App, _sight: &Sight, model: &Model) -> String {
    if model.server == acemusic::language::PI {
        // It knows the skills of the user itself.
        return told(model);
    }
    told(model) + &skills::added()
}

/// Nothing in it may depend on the moment: a provider keeps what it has read only while the
/// beginning of a conversation stays the same.
fn told(model: &Model) -> String {
    let rules = if skills::small(model) { SHORT } else { RULES };
    format!("{}\n{}", rules.trim_end(), skills::index(model))
}

pub(super) fn now(app: &App, sight: &Sight) -> String {
    let open = open(app, sight);
    let profiling = app.profiles.lock().unwrap().active();
    let busy = !app.assigned_jobs.lock().unwrap().is_empty();
    let mut info = app.info.lock().unwrap().clone();
    // It can be a line of a log, with the folders of the user.
    if let Some(cause) = info["failure"]["cause"].as_str() {
        info["failure"]["cause"] = json!(logs::clean(app, cause));
    }
    let mut lines = vec![format!("{HEAD} (from the program, not the user's words):")];
    lines.extend(open);
    let key = online::songs_ready();
    lines.push(music(&app.launch, &info, key, profiling, busy));
    if let Ok(root) = models_root(app) {
        let mut found = installed(&root);
        // A model that is loaded can lie in another folder.
        let speaks = matches!(info["audio_kind"].as_str(), Some("tts" | "sfx"));
        let sings = info["readiness"] == "ready" && !speaks;
        found.retain(|(kind, names)| !(*kind == "songs" && names.is_empty() && sings));
        lines.extend(kinds(&found));
    }
    lines.join("\n")
}

/// The project and the song that are open.
fn open(app: &App, sight: &Sight) -> Vec<String> {
    let mut lines = Vec::new();
    if let Some(view) = project(app, &sight.project) {
        lines.push(film(&view, sight));
    }
    if let Ok(job) = app.store.lock().unwrap().get(&sight.song) {
        let shown = job.public();
        lines.push(song(
            &job.id,
            shown["song"]["title"].as_str().unwrap_or_default(),
            job.samples as f64 / 48000.0,
            job.public_status(),
            job.options.get("upload").is_some(),
        ));
    }
    if lines.is_empty() {
        lines.push("No song and no project is open.".into());
    }
    lines
}

fn song(id: &str, title: &str, seconds: f64, status: &str, upload: bool) -> String {
    let what = if upload { "uploaded song" } else { "song" };
    let state = match status {
        "complete" => format!("{seconds:.0} s"),
        "queued" => "waiting to be made".into(),
        "running" => "still being made".into(),
        other => format!("{other} at {seconds:.0} s"),
    };
    format!("The {what} {} is open: id {id}, {state}.", json!(title))
}

fn project(app: &App, id: &str) -> Option<Value> {
    if !valid_id(id) {
        return None;
    }
    let folder = app.projects().join(id);
    let saved = projects::read(&folder).ok()?;
    let mut view = project_edits::outline(&saved["project"]);
    view["files"] = projects::files(&folder)
        .as_array()
        .into_iter()
        .flatten()
        .map(|file| json!({"kind": file["kind"], "name": named(file, &|name| logs::clean(app, name))}))
        .collect();
    view["making"] = project_make::jobs(id);
    Some(view)
}

/// A name a file can be placed by. When its own tells who the user is, it is the one it is stored
/// under.
fn named(file: &Value, clean: &dyn Fn(&str) -> String) -> String {
    let name = file["name"].as_str().unwrap_or_default();
    let stored = file["url"]
        .as_str()
        .and_then(|url| url.split_once("?file="));
    match stored {
        Some((_, stored)) if clean(name) != name => stored.into(),
        _ => name.into(),
    }
}

/// The open project with what the user looks at in it.
fn film(view: &Value, sight: &Sight) -> String {
    let mut whole = view.clone();
    if let Some(fields) = whole.as_object_mut() {
        fields.retain(|_, value| value.as_array().is_none_or(|list| !list.is_empty()));
    }
    let whole = whole.to_string();
    let mut text = if whole.chars().count() <= TOLD {
        format!("The project {} is open: {whole}", sight.project)
    } else {
        format!(
            "The project {} is open. It is large, so here are its tracks and the clips nearest \
             to the playhead; read_project shows all: {}",
            sight.project,
            nearest(view, sight)
        )
    };
    if let Some(at) = sight.at {
        text.push_str(&format!("\nThe playhead is at {at:.2} s."));
    }
    if !sight.selected.is_empty() {
        text.push_str(&format!("\nSelected clips: {}.", sight.selected.join(", ")));
    }
    text
}

/// What fits of a large project: its tracks, the selected clips, and those around the playhead.
fn nearest(view: &Value, sight: &Sight) -> Value {
    let at = sight.at.unwrap_or(0.0);
    let mut clips = Vec::new();
    let mut tracks = Vec::new();
    for track in view["tracks"].as_array().into_iter().flatten() {
        let own = track["clips"].as_array().map_or(&[][..], Vec::as_slice);
        let mut shown = track.clone();
        shown["clips"] = json!(own.len());
        tracks.push(shown);
        for clip in own {
            let mut clip = clip.clone();
            clip["track"] = track["id"].clone();
            // What is in a compound clip has a list of its own.
            clip.as_object_mut().unwrap().remove("inside");
            clips.push(clip);
        }
    }
    let away = |clip: &Value| {
        let side = |name: &str| clip[name].as_f64().unwrap_or(0.0);
        let selected = sight.selected.iter().any(|id| clip["id"] == id.as_str());
        match selected {
            true => -1.0,
            false => (side("start") - at).max(at - side("end")).max(0.0),
        }
    };
    clips.sort_by(|a, b| away(a).total_cmp(&away(b)));
    let mut out = json!({"name": view["name"], "width": view["width"], "height": view["height"],
        "fps": view["fps"], "length": view["length"], "tracks": tracks});
    let mut room = TOLD.saturating_sub(out.to_string().chars().count());
    clips.retain(|clip| {
        let size = clip.to_string().chars().count();
        let fits = size <= room;
        room = if fits { room - size } else { 0 };
        fits
    });
    let start = |clip: &Value| clip["start"].as_f64().unwrap_or(0.0);
    clips.sort_by(|a, b| start(a).total_cmp(&start(b)));
    out["clips"] = json!(clips);
    out
}

/// The model that makes the songs: which one it is, what it can do, and whether it is loaded.
fn music(launch: &Value, info: &Value, key: bool, profiling: bool, busy: bool) -> String {
    let text = |name: &str| launch[name].as_str().unwrap_or_default();
    if text("model") == API_MODEL && !key {
        return "Music model: none that can be used. The ACE Music API is selected, but the user has entered no key for it, so no song can be made. Do not offer it as available: use_model takes an installed model, use_model_folder a folder with models the user has, install_model downloads one, or the user enters a key in Settings, under Providers.".into();
    }
    let needs = "remix_song, retake_song and replace_part need Flash";
    let (name, can) = match text("model") {
        STEP_MODEL => (
            format!("ACE-Step 1.5 ({}, {})", text("step_dit"), text("step_lm")),
            format!("songs of 10 to 600 s and covers straight from a recording; {needs}"),
        ),
        STEP10_MODEL => (
            "ACE-Step 1.0".into(),
            format!("new songs of 10 to 240 s, no covers; {needs}"),
        ),
        "yue2" => (
            "YuE2".into(),
            format!("songs up to 360 s and covers; {needs}"),
        ),
        "audiocpp" => (
            text("audiocpp").into(),
            match info["audio_kind"].as_str() {
                Some("tts") => "speech and no songs: use_model changes to one for songs".into(),
                Some("sfx") => "sounds and no songs: use_model changes to one for songs".into(),
                _ => format!("new songs, no covers; {needs}"),
            },
        ),
        API_MODEL => {
            let new = text("api_model") == "acemusic1.1-preview";
            (
                format!("ACE Music {}", if new { "V1.1 Preview" } else { "V1" }),
                format!(
                    "songs of 30 to 360 s{}; {needs}",
                    if new { " and covers" } else { ", no covers" }
                ),
            )
        }
        _ => (
            "Flash".into(),
            "songs up to 600 s, covers, remixes, retakes and replaced parts".into(),
        ),
    };
    let state = match info["readiness"].as_str() {
        _ if profiling => "busy with a performance profile, so no song can be made now".into(),
        Some("cold") => "not loaded; making a song loads it".into(),
        Some("warming") => "still loading".into(),
        Some("failed") => {
            let cause = info["failure"]["cause"].as_str().unwrap_or("unknown cause");
            let cause: String = cause.chars().take(300).collect();
            format!("could not be loaded: {cause}")
        }
        _ => "ready".to_owned(),
    };
    let mut line = format!("Music model: {name}, {state}. It makes {can}.");
    if text("model") == API_MODEL {
        line.push_str(" It runs online and the user pays for every song.");
    }
    if busy {
        line.push_str(" A song is being made at the moment.");
    }
    line
}

type Kinds = Vec<(&'static str, Vec<String>)>;

/// What is installed of each kind of model, by id, found from the files alone.
fn installed(root: &Path) -> Kinds {
    let mut audio = json!({});
    audiocpp::inventory(&mut audio, root);
    let audio = &audio["audiocpp"];
    let runs = |id: &str| {
        let builds = audio["supported"].as_object().into_iter().flatten();
        builds
            .filter_map(|(_, names)| names.as_array())
            .any(|names| names.iter().any(|name| name == id))
    };
    let resident = |kind: &str| -> Vec<String> {
        let models = audio["models"].as_object().into_iter().flatten();
        models
            .filter(|(id, one)| **one == kind && runs(id))
            .map(|(id, _)| id.clone())
            .collect()
    };
    let tool = |kind: &str| -> Vec<String> {
        let models = audiocpp::tools(root, kind);
        let models = models.as_object().into_iter().flatten();
        models
            .filter(|(_, model)| model["available"] == true)
            .map(|(id, _)| id.clone())
            .collect()
    };
    let drawn = |video: bool| match pictures::engine() {
        Some(_) => pictures::installed(root, video),
        None => Vec::new(),
    };
    let found = acemusic::models::inspect(root, None);
    let part = |here: bool, name: &str| Vec::from_iter(here.then(|| name.to_owned()));
    let far = online::providers();
    let keyed = |songs: bool| {
        let mut far = far.as_array().into_iter().flatten();
        far.any(|provider| provider["songs"] == songs && provider["key"] == true)
    };
    let score = saved_settings()["sheetsage2"]
        .as_str()
        .is_some_and(|folder| !folder.is_empty());
    let mut songs = part(!found.precisions.is_empty() && found.dit, "Flash");
    songs.extend(part(!found.step15.is_empty(), "ACE-Step 1.5"));
    songs.extend(part(found.step10, "ACE-Step 1.0"));
    songs.extend(part(found.yue2, "YuE2"));
    songs.extend(resident("music"));
    songs.extend(part(keyed(true), "ACE Music online, billed"));
    let mut clips = drawn(true);
    clips.extend(part(keyed(false), "online models, billed"));
    vec![
        ("songs", songs),
        ("pictures", drawn(false)),
        ("video clips", clips),
        ("speech", resident("tts")),
        ("sound effects", resident("sfx")),
        ("separating stems", tool("sep")),
        ("another voice", tool("svc")),
        ("singing new words", tool("svs")),
        ("writing down lyrics", tool("asr")),
        ("writing down notes", tool("midi")),
        ("scores for covers", part(score, "SheetSage2")),
        (
            "changing uploads",
            part(found.weights.audio_encoder, "audio encoder"),
        ),
    ]
}

/// Two lines at most: the kinds that are here with their models, and those that are not.
fn kinds(kinds: &Kinds) -> Vec<String> {
    let few = |names: &[String]| match names.len() {
        0..=NAMES => names.join(", "),
        many => format!("{} and {} more", names[..NAMES].join(", "), many - NAMES),
    };
    let here: Vec<String> = kinds
        .iter()
        .filter(|(_, names)| !names.is_empty())
        .map(|(kind, names)| format!("{kind} ({})", few(names)))
        .collect();
    let missing: Vec<&str> = kinds
        .iter()
        .filter(|(_, names)| names.is_empty())
        .map(|(kind, _)| *kind)
        .collect();
    [
        ("Models installed for", here.join(", ")),
        ("No model yet for", missing.join(", ")),
    ]
    .into_iter()
    .filter(|(_, list)| !list.is_empty())
    .map(|(what, list)| format!("{what}: {list}."))
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pi() -> Model {
        Model::of_pi(&json!({"provider": "far", "id": "away"}), None).unwrap()
    }

    fn near() -> Model {
        Model::own("near", "Near".into(), 0)
    }

    /// A project of `count` clips of ten seconds, one after another.
    fn view(count: usize) -> Value {
        let clips: Vec<Value> = (0..count)
            .map(|n| {
                json!({"id": format!("clip-{n}"), "start": n * 10, "end": n * 10 + 10,
                "kind": "text", "text": "A line that is sung here", "style": "sing"})
            })
            .collect();
        json!({"name": "Night", "width": 1920, "height": 1080, "fps": 30, "length": count * 10,
            "tracks": [{"id": "words", "kind": "text", "name": "Words", "clips": clips}],
            "notes": [], "files": [], "making": []})
    }

    #[test]
    fn the_rules_are_the_same_for_every_request_of_a_model() {
        for model in [pi(), near()] {
            assert_eq!(told(&model), told(&model));
            let other = Model {
                id: "other".into(),
                name: Some("Other".into()),
                ..model.clone()
            };
            assert_eq!(told(&model), told(&other));
            assert!(told(&model).contains("read_skill"));
            assert!(told(&model).contains("- songwriting: "));
            assert!(told(&model).contains(HEAD));
        }
        assert!(told(&pi()).starts_with(RULES.trim_end()));
        assert!(told(&near()).starts_with(SHORT.trim_end()));
    }

    #[test]
    fn a_small_model_is_told_less() {
        let (far, near) = (told(&pi()).len(), told(&near()).len());
        assert!(far < 8_000, "{far}");
        assert!(near < 4_200, "{near}");
    }

    #[test]
    fn a_song_is_named_with_its_title_and_how_far_it_is() {
        let made = song("71e7", "Rain", 0.0, "running", false);
        assert_eq!(
            made,
            r#"The song "Rain" is open: id 71e7, still being made."#
        );
        assert_eq!(
            song("71e7", "Say \"when\"", 183.4, "complete", false),
            r#"The song "Say \"when\"" is open: id 71e7, 183 s."#
        );
        let upload = song("71e7", "Demo", 12.0, "paused", true);
        assert_eq!(
            upload,
            r#"The uploaded song "Demo" is open: id 71e7, paused at 12 s."#
        );
    }

    #[test]
    fn a_small_project_is_told_whole() {
        let sight = Sight {
            at: Some(12.5),
            selected: vec!["clip-1".into()],
            ..Sight::default()
        };
        let told = film(&view(2), &sight);
        assert!(told.contains("clip-0") && told.contains("clip-1"));
        assert!(!told.contains("\"files\""), "{told}");
        assert!(told.ends_with("The playhead is at 12.50 s.\nSelected clips: clip-1."));
    }

    #[test]
    fn of_a_large_project_the_clips_around_the_playhead_are_told() {
        let sight = Sight {
            at: Some(2_005.0),
            selected: vec!["clip-3".into()],
            ..Sight::default()
        };
        let told = film(&view(400), &sight);
        assert!(told.chars().count() < TOLD + 400, "{}", told.len());
        assert!(told.contains("read_project"));
        assert!(told.find("\"clip-3\"") < told.find("\"clip-200\""));
        for near in [
            "\"clip-3\"",
            "\"clip-200\"",
            "\"clip-201\"",
            "\"clips\":400",
        ] {
            assert!(told.contains(near), "{near}");
        }
        for far in ["\"clip-0\"", "\"clip-399\""] {
            assert!(!told.contains(far), "{far}");
        }
    }

    #[test]
    fn the_music_model_is_told_with_its_state_and_what_it_cannot_do() {
        let ready = json!({"readiness": "ready"});
        let flash = music(&json!({"backend": "pytorch"}), &ready, true, false, false);
        assert!(flash.starts_with("Music model: Flash, ready. "), "{flash}");
        assert!(!flash.contains("need Flash") && !flash.contains("pays"));

        let cold = json!({"readiness": "cold"});
        let step = json!({"model": "ace-step-1.5", "step_lm": "4B", "step_dit": "xl-sft"});
        let cold = music(&step, &cold, true, false, true);
        assert!(
            cold.starts_with("Music model: ACE-Step 1.5 (xl-sft, 4B), not loaded; "),
            "{cold}"
        );
        assert!(cold.contains("replace_part need Flash"));
        assert!(cold.ends_with("A song is being made at the moment."));

        let failed = json!({"readiness": "failed", "failure": {"cause": "out of memory"}});
        let failed = music(&json!({"model": "yue2"}), &failed, true, false, false);
        assert!(failed.contains("YuE2, could not be loaded: out of memory."));

        let voice = json!({"model": "audiocpp", "audiocpp": "kokoro"});
        let info = json!({"readiness": "ready", "audio_kind": "tts"});
        assert!(music(&voice, &info, true, false, false).contains("no songs"));
    }

    #[test]
    fn the_user_pays_only_for_songs_made_online() {
        let ready = json!({"readiness": "ready"});
        for (version, name, covers) in [
            ("acemusic1.0", "V1,", ", no covers;"),
            ("acemusic1.1-preview", "V1.1 Preview,", " and covers;"),
        ] {
            let online = json!({"model": API_MODEL, "api_model": version});
            let told = music(&online, &ready, true, false, false);
            assert!(told.contains("the user pays for every song"), "{told}");
            assert!(told.contains(name) && told.contains(covers), "{told}");
            let told = music(&online, &ready, false, false, false);
            assert!(told.contains("no key"), "{told}");
            assert!(!told.contains("pays"), "it cannot be used: {told}");
        }
    }

    #[test]
    fn installed_and_missing_models_take_a_line_each() {
        let names = |list: &[&str]| list.iter().map(|name| name.to_string()).collect();
        let list: Kinds = vec![
            ("songs", names(&["Flash"])),
            ("pictures", names(&["a", "b", "c", "d", "e", "f"])),
            ("speech", vec![]),
            ("video clips", vec![]),
        ];
        assert_eq!(
            kinds(&list),
            [
                "Models installed for: songs (Flash), pictures (a, b, c, d and 2 more).",
                "No model yet for: speech, video clips."
            ]
        );
        assert_eq!(kinds(&vec![("songs", names(&["Flash"]))]).len(), 1);
    }

    #[test]
    fn a_file_with_the_name_of_the_user_can_still_be_placed() {
        let clean = |name: &str| name.replace("mona", "<user>");
        let file = |name: &str| json!({"name": name, "url": "/api/projects/a/media?file=71e7.wav"});
        assert_eq!(named(&file("rain.wav"), &clean), "rain.wav");
        assert_eq!(named(&file("mona sings.wav"), &clean), "71e7.wav");
    }

    #[test]
    fn an_empty_folder_has_no_models_of_its_own() {
        let root = std::env::temp_dir().join(format!("ace-prompt-{}", crate::daemon::new_id()));
        std::fs::create_dir_all(&root).unwrap();
        let found = installed(&root);
        for (kind, names) in &found {
            let own = names
                .iter()
                .any(|name| !name.contains("online") && name != "SheetSage2");
            assert!(!own, "{kind}: {names:?}");
        }
        std::fs::remove_dir_all(root).unwrap();
    }
}
