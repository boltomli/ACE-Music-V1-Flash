//! `acemusic mcp`: the commands of this program as tools for an assistant (Model Context Protocol
//! over standard input and output). Every tool runs this same program, so what an assistant can do
//! is what the command line does. Assistants give a call a minute or so: work that takes longer
//! goes on by itself and is asked for again with `check_work`.
use anyhow::{Context, Result, bail};
use base64::{Engine, prelude::BASE64_STANDARD};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs,
    io::{self, BufRead, Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Arc, Condvar, Mutex},
    thread,
    time::{Duration, Instant},
};

const WAIT: Duration = Duration::from_secs(40);
/// What stands in the place of a song or clip that would cost the user money, until there is a yes.
const SONG_BILLED: &str = "Nothing was ordered. This song would be made online by the ACE Music API and billed to the user's key (prices: https://acemusic.ai/api-docs/pricing/). Ask the user, and after a clear yes call make_song again with paid: true";
pub const CLIPS_BILLED: &str = "This is made online and billed to the user's account. Ask the user first, then ask again with 'paid'";
const VERSIONS: [&str; 3] = ["2025-11-25", "2025-06-18", "2025-03-26"];
const INSTRUCTIONS: &str = "Makes songs, song covers, artwork and music videos with ACE Music on this computer, with the music model the user chose there. When that is a model of the ACE Music API (status then says billed), songs are made online and each one costs the user money: tell the user so, get a clear yes, and only then call make_song with paid. Never order a song again because it is slow or paused; continue_song gets one that was already ordered. Do not ask for an API key in the conversation: the user enters it in Settings > Providers on the ACE Music page. Write the description yourself in English: style, instruments, mood, voice and tempo. Write lyrics with section tags such as [Verse] and [Chorus]; leave them out for an instrumental. A finished song is changed with remix_song (another style), retake_song (another ending) and replace_part (one part of it); each makes a new song and keeps the old one. A song takes from under a minute to several minutes. When a tool answers with a `work` id, call check_work with it until the status is done. Give the user the path of each finished file. For a music video, make or find the song first.";

const EDITING: &str = "Change a project. Times are seconds, or 'end', 'after:CLIP', 'before:CLIP'. A clip is named by its id, or by '$name' when an earlier op of the same request made it 'as' that name. \
Ops: \
place {source, start, length?, from?, track?, as?, and any look}: source is {kind:'song', id}, {kind:'stem', id, stem}, {kind:'video'|'image'|'audio', file}, {kind:'theme', id}, {kind:'effect', id} (changes every layer under its track: grade, blur, mosaic, glow, sharpen, vignette, mono, negative, film, vhs, leak, halftone, split, glitch, shake, pulse, flash, radial, wave, mirror, kaleido; amount 0 to 1), {kind:'text', text, style?} or {kind:'code', code, name?}. Without a track it goes where there is room. \
swap {clip, source}: another source in its place, such as an earlier try. split {clip, at, as?}: 'as' names the right half. move {clip, to | by, track?}. trim {clip, start?, end?, ripple?}. remove {clip | clips, ripple?}: with ripple what follows closes the gap. \
set {clip | clips, ...looks}: volume, fadeIn, fadeOut, speed (0.1 to 100), curve montage|hero|bullet|jump|flashin|flashout or [[0, speed],...,[1, speed]] (0.1 to 10), pitch (true lets it follow the speed), beats [seconds of the film], x, y (parts of the frame from its middle), scale, angle, opacity, fit fill|whole, behind, crop, bright, contrast, color (1 is as it was), warmth, tint, highlights, shadows, vignette (-1 to 1), sharpen, grain, faded (0 to 1), filter {id, amount} (clear|airy|vivid|sunny|cream|rose|cold|forest|teal|dusk|night|neon|cinema|retro|washed|sepia|grey|noir), chroma '#rrggbb' or {color, strength, feather, shadow} (takes a color such as a green wall out), join {id, length} (the transition from the clip that ends where this one begins: dissolve, black, white, blur, near, far, left, right, up, down, spin, cover, coverup, wipe, wipeleft, circle, blinds, tear, cells; clips keep their lengths; null takes it away), enter and leave fade|soft|grow|shrink|toleft|toright|toup|todown|spin|pop, for a text also type|letters (how a clip comes and goes, for the time of fadeIn and fadeOut), loop {id sway|breathe|shake|turn|float|blink, length}, keys {scale:[[seconds, value, ease?],...]} (ease smooth|line|in|out|hold; a key of mask is {x, y, w, h, angle, feather, round}, what differs from the mask), off (true keeps the clip where it is, neither seen nor heard), blend screen|add|lighten|multiply|darken|overlay|soft|difference, flipX, flipY, mask {shape linear|band|circle|box|heart|star|pen, x, y, w, h, angle, feather, round, invert, points for pen: 3 to 40 of [x, y] or [x, y, in x, in y, out x, out y] in parts of the shorter side from the middle} (null takes it away), text, style title|caption|outline|sing|neon|serif|type, align, code, source. \
gap {at, length, tracks?}: open or, when negative, close time. track {add:'picture'|'effect'|'sound'|'text', name?, as?, above?, below?} or {track, above | below another track, name, volume, pan, mute, solo, hidden, eq, squeeze, space, remove}. project {name, shape 16:9|9:16|1:1|4:5|3:4|4:3|21:9, fps, volume, background '#rrggbb', marks [{time, name}]}. \
compound {clips, name, as?}: one clip of some, with tracks of its own; it is seen, heard and changed like a video. inside {clip, ops}: changes in a compound, times from its own start; copies change along. dissolve {clip}: back on the tracks. \
A code clip is JavaScript with function draw(canvas, at) that draws the frame for at.time: at has time, seconds, progress, frame, fps, width, height and sound {level, bass, mid, high, beat} of the song under it; it has no network.";

#[derive(Default)]
struct Work {
    progress: String,
    /// The beginning of the id of the song it makes, once that is begun.
    song: Option<String>,
    program: Option<Arc<Mutex<Child>>>,
    result: Option<Result<Value, String>>,
}

type Shared = Arc<(Mutex<Work>, Condvar)>;

#[derive(Clone)]
pub struct Server {
    program: PathBuf,
    folder: PathBuf,
    /// The service the commands talk to, when they are not to look for it.
    host: Option<String>,
    /// How long a tool that takes long is waited for at first.
    first: Duration,
    works: Arc<Mutex<HashMap<String, Shared>>>,
}

pub fn tools() -> Value {
    let song = json!({"type": "string", "description": "Song id, unique id prefix or exact title"});
    let folder = json!({"type": "string", "description": "Folder to save in. Default: the ACE Music folder in the user's music folder"});
    let format = json!({"type": "string", "enum": ["flac", "mp3", "wav", "m4a", "opus", "ogg"], "default": "flac"});
    let seed = json!({"type": "integer", "description": "The same seed with the same words makes the same music; another one when left out"});
    let project = json!({"type": "string", "description": "Project id or exact name"});
    let by = json!({"type": "string", "description": "Your name in this project, the same each time. Agents that work together each have their own"});
    // A clip to make for a project.
    let wish = json!({"type": "object", "properties": {
                "kind": {"type": "string", "enum": ["speech", "sound", "music", "picture", "video"]},
                "text": {"type": "string", "description": "The words to say, or in English what is heard or seen: subject, movement, light, camera"},
                "model": {"type": "string"}, "voice": {"type": "string"}, "speed": {"type": "number"},
                "seconds": {"type": "number", "description": "Not for speech, which is as long as its words"},
                "lyrics": {"type": "string", "description": "For music"},
                "from": {"description": "What a video begins with: a time of the film, a picture file of the project, or '$name' of an earlier item. A clip after a video goes on from its last frame"},
                "last": {"description": "What a video ends with, for models that can"},
                "start": {"description": "Seconds, 'end' or 'after:CLIP'"}, "track": {"type": "string"},
                "as": {"type": "string", "description": "A name for later items of this request"},
                "clip": {"type": "string", "description": "Make this clip again: what is left out stays as it was, and its earlier tries are kept"}}});
    let mut all = vec![];
    let songs = json!([
        {"name": "make_song", "description": "Make a new song from a description and optional lyrics, or a cover of an existing song. Saves an audio file.",
         "inputSchema": {"type": "object", "required": ["description"], "properties": {
            "description": {"type": "string", "description": "Style, instruments, mood, voice and tempo, in English, for example: warm indie folk, fingerpicked guitar, soft female vocal, 96 BPM"},
            "lyrics": {"type": "string", "description": "Lyrics with section tags such as [Verse] and [Chorus]. Leave out for an instrumental"},
            "seconds": {"type": "number", "minimum": 5, "maximum": 600, "description": "Length to aim for. The model chooses when left out"},
            "cover": {"type": "string", "description": "Keep the melody and chords of this library song or audio file. Needs SheetSage2"},
            "voice": {"type": "string", "description": "Library song or audio file whose singer sings the new lyrics; not together with cover. Flash model only"},
            "style": {"type": "string", "description": "Library song or audio file whose sound the new song follows. Flash model only"},
            "seed": seed,
            "format": format,
            "paid": {"type": "boolean", "description": "Needed when the model runs online and songs are billed. Set it only after the user was told and agreed to pay for this song"},
            "folder": folder}}},
        {"name": "continue_song", "description": "Continue a paused song and save its audio file. A song ordered online is fetched, not ordered and billed again.",
         "inputSchema": {"type": "object", "required": ["song"], "properties": {"song": song,
            "format": format,
            "folder": folder}}},
        {"name": "remix_song", "description": "Make a library song again in another style, with its melody and words, as a new song. Flash model only; a song without a score needs SheetSage2.",
         "inputSchema": {"type": "object", "required": ["song", "description"], "properties": {"song": song,
            "description": {"type": "string", "description": "The new style in English, with instruments, drums and bass, and what should be gone"},
            "lyrics": {"type": "string", "description": "Other words to sing; those of the song when left out"},
            "instrumental": {"type": "boolean", "default": false, "description": "Nobody sings: an instrument plays the melody"},
            "melody_only": {"type": "boolean", "default": false, "description": "Keep the melody and choose new chords"},
            "bpm": {"type": "number", "minimum": 30, "maximum": 300, "description": "New tempo"},
            "speed": {"type": "number", "minimum": 0.5, "maximum": 2, "description": "1.2 is 20% faster; not together with bpm"},
            "style": {"type": "string", "description": "Library song or audio file whose sound the new song follows"},
            "seed": seed, "format": format, "folder": folder}}},
        {"name": "retake_song", "description": "Keep the beginning of a finished song and make the rest again, as a new song. Flash model only.",
         "inputSchema": {"type": "object", "required": ["song", "at"], "properties": {"song": song,
            "at": {"type": "number", "minimum": 0, "description": "Seconds to keep"},
            "lyrics": {"type": "string", "description": "All lyrics of the song, with those of the rest changed; as they were when left out"},
            "description": {"type": "string", "description": "Another style for the rest"},
            "seed": seed, "format": format, "folder": folder}}},
        {"name": "replace_part", "description": "Make one part of a finished song again, put new music between two moments, or cut a part out, as a new song. The rest keeps its sound. Flash model only.",
         "inputSchema": {"type": "object", "required": ["song", "from", "to"], "properties": {"song": song,
            "from": {"type": "number", "minimum": 0, "description": "Start of the part in seconds. At 0 the part can only be cut out"},
            "to": {"type": "number", "minimum": 0, "description": "End of the part in seconds; the same as 'from' puts new music there"},
            "length": {"type": "number", "minimum": 0, "description": "Seconds of new music: as long as the part when left out, 0 cuts it out"},
            "lyrics": {"type": "string", "description": "All lyrics of the song, with those of this part changed"},
            "description": {"type": "string", "description": "Another style for this part"},
            "seed": seed, "format": format, "folder": folder}}},
        {"name": "rename_song", "description": "Give a library song another title.",
         "inputSchema": {"type": "object", "required": ["song", "title"], "properties": {"song": song, "title": {"type": "string"}}}},
        {"name": "export_song", "description": "Save a library song as an audio file.",
         "inputSchema": {"type": "object", "required": ["song"], "properties": {"song": song, "format": format, "folder": folder}}},
        {"name": "separate_song", "description": "Split a library song into stems, such as vocals, drums, bass and other, with an installed separation model, and save a file of each. The stems stay with the song too, for projects.",
         "inputSchema": {"type": "object", "required": ["song"], "properties": {"song": song,
            "model": {"type": "string", "description": "Id of an installed separation model, needed only when there are several"},
            "format": format, "folder": folder}}},
        {"name": "make_music_video", "description": "Make a music video (MP4) of a finished library song, drawn from its sound in one or more themes that change with the song's sections. Without themes, the cuts the user made on the page are used, or themes are chosen.",
         "inputSchema": {"type": "object", "required": ["song"], "properties": {
            "song": song,
            "themes": {"type": "array", "items": {"type": "string", "enum": crate::client::THEMES.as_slice()}, "description": "Themes in the order they appear. 'still', 'gallery' and 'blocks' show the song's own pictures"},
            "shape": {"type": "string", "enum": ["16:9", "9:16", "1:1"], "default": "16:9"},
            "clips": {"type": "boolean", "default": false, "description": "Fill the video with the clips a video model made for this song (draw_artwork with video) instead of themes"},
            "seconds": {"type": "integer", "enum": [0, 15, 30, 60], "default": 0, "description": "Only the best part of this length; 0 is the whole song"},
            "quality": {"type": "string", "enum": ["720", "1080", "2160"], "default": "1080"},
            "folder": folder}}},
        {"name": "draw_artwork", "description": "Draw pictures for a library song with an image model on this computer and make the first one its cover. They also appear in the 'still', 'gallery' and 'blocks' video themes. With 'video', a video model makes clips of a few seconds instead, for make_music_video with 'clips'; that takes minutes. Needs an installed image or video model.",
         "inputSchema": {"type": "object", "required": ["song"], "properties": {
            "song": song,
            "scene": {"type": "string", "description": "What to draw, in English: one clear subject, no words to be written on it. Chosen from the song when left out"},
            "style": {"type": "string", "enum": acemusic::pictures::STYLES, "description": "One that suits the song when left out"},
            "count": {"type": "integer", "minimum": 1, "maximum": 8, "description": "4 pictures or 1 clip when left out"},
            "shape": {"type": "string", "enum": ["square", "wide", "tall"], "description": "Square when left out, wide for video"},
            "video": {"type": "boolean", "default": false, "description": "Make video clips instead of pictures; the cover stays"},
            "model": {"type": "string", "description": "Id of an image or video model that is installed, or of an online video model with a key. The one in use when left out"},
            "from": {"type": "array", "items": {"type": "string"}, "description": "For video: names of this song's pictures the clips begin with"},
            "last": {"type": "string", "description": "For online video models: the picture of this song the clips end with"},
            "seconds": {"type": "integer", "description": "For online video models: length of a clip"},
            "paid": {"type": "boolean", "description": "Needed when the video model runs online and clips are billed. Set it only after the user was told and agreed to pay for these clips"},
            "folder": folder}}}
    ]);
    let films = json!([
        {"name": "list_projects", "description": "The film projects: many tracks of songs, stems, speech, sounds, pictures, videos, themes, texts and code.", "annotations": {"readOnlyHint": true}, "inputSchema": {"type": "object", "properties": {}}},
        {"name": "new_project", "description": "Begin a film project, empty or with a library song. The user can watch it grow in the ACE Music page.",
         "inputSchema": {"type": "object", "properties": {"name": {"type": "string"}, "song": song, "shape": {"type": "string", "enum": ["16:9", "9:16", "1:1", "4:5", "3:4", "4:3", "21:9"], "default": "16:9"}}}},
        {"name": "read_project", "description": "The tracks and clips of a project, times in seconds, with its revision, its files, and the agents at work on it and what each does.", "annotations": {"readOnlyHint": true},
         "inputSchema": {"type": "object", "required": ["project"], "properties": {"project": project}}},
        {"name": "edit_project", "description": format!("{EDITING} Themes: {}.", crate::client::THEMES.join(", ")),
         "inputSchema": {"type": "object", "required": ["project", "by", "ops"], "properties": {"project": project, "by": by,
            "ops": {"type": "array", "items": {"type": "object", "required": ["op"], "additionalProperties": true, "properties": {"op": {"type": "string", "enum": ["place", "swap", "split", "move", "trim", "remove", "set", "gap", "track", "project", "compound", "dissolve", "inside"]}}}, "description": "The changes in order; all are made or none"},
            "base": {"type": "integer", "description": "The revision you decided on. A clip somebody else has changed since is then not overwritten"},
            "note": {"type": "string", "description": "What the change is for, in a few words; the user sees it"},
            "doing": {"type": "string", "description": "Your part of the work, shown to the user and the other agents"},
            "dry_run": {"type": "boolean", "default": false, "description": "Say what would happen and change nothing"}}}},
        {"name": "make_for_project", "description": "Make speech, sound effects, music, pictures or video clips right on the timeline of a project. Each clip takes its place at once and is filled when it is ready; meanwhile go on editing, move or trim it by its id. read_project lists what is still in the making and what failed. Clips of one request follow each other unless they have a start. Without items it tells which models are here.",
         "inputSchema": {"type": "object", "required": ["project"], "properties": {"project": project, "by": by,
            "items": {"type": "array", "maxItems": 40, "items": wish},
            "cancel": {"type": "string", "description": "Stop making this clip"},
            "note": {"type": "string"}, "doing": {"type": "string"},
            "paid": {"type": "boolean", "description": "Needed for models that run online. Set it only after the user was told and agreed to pay"}}}},
        {"name": "look_at_project", "description": "See the film: one picture with its frames at some times, each with its time written on it. Every agent sees the same picture the user sees. Look after a group of changes, at the times they touch.", "annotations": {"readOnlyHint": true},
         "inputSchema": {"type": "object", "required": ["project"], "properties": {"project": project, "by": by,
            "at": {"type": "array", "items": {"type": "number"}, "description": "Times in seconds, at most 48"},
            "from": {"type": "number"}, "to": {"type": "number"}, "count": {"type": "integer", "minimum": 1, "maximum": 48, "description": "Frames spread evenly from 'from' to 'to'; 12 when left out"},
            "width": {"type": "integer", "minimum": 80, "maximum": 1920, "description": "Width of each frame"}}}},
        {"name": "add_file_to_project", "description": "Add a picture, video or sound file of this computer to a project. Then place it with edit_project by its name.",
         "inputSchema": {"type": "object", "required": ["project", "file"], "properties": {"project": project, "file": {"type": "string", "description": "Full path"}}}},
        {"name": "undo_project_change", "description": "Take back your last change to a project, or the one of a revision. What others did stays.",
         "inputSchema": {"type": "object", "required": ["project", "by"], "properties": {"project": project, "by": by, "revision": {"type": "integer"}}}},
        {"name": "caption_project", "description": "Write down what is said in a project, or with lyrics what is sung, and put it on a text track of captions. Runs on this computer and can take minutes.",
         "inputSchema": {"type": "object", "required": ["project", "by"], "properties": {"project": project, "by": by, "clip": {"type": "string", "description": "Listen to this clip alone"}, "language": {"type": "string", "description": "Its English name; found by itself otherwise"}, "lyrics": {"type": "boolean"}, "clear": {"type": "boolean", "description": "Take the captions away that are there"}}}},
        {"name": "export_project", "description": "Write a project as an MP4 file.",
         "inputSchema": {"type": "object", "required": ["project"], "properties": {"project": project, "quality": {"type": "string", "enum": ["480", "720", "1080", "1440", "2160"], "default": "1080"}, "fps": {"type": "string", "enum": ["24", "25", "30", "50", "60"], "description": "Those of the project when left out"}, "from": {"type": "number"}, "to": {"type": "number"}, "folder": folder}}},
        {"name": "check_work", "description": "Wait for a song, video or artwork that is still being made, and get its result.", "annotations": {"readOnlyHint": true},
         "inputSchema": {"type": "object", "required": ["work"], "properties": {"work": {"type": "string"}}}},
        {"name": "list_songs", "description": "The newest songs in the user's library.", "annotations": {"readOnlyHint": true},
         "inputSchema": {"type": "object", "properties": {"limit": {"type": "integer", "minimum": 1, "maximum": 100, "default": 20}}}},
        {"name": "show_song", "description": "A song's description, lyrics, tempo, key and length.", "annotations": {"readOnlyHint": true},
         "inputSchema": {"type": "object", "required": ["song"], "properties": {"song": song}}},
        {"name": "status", "description": "Whether the music models are loaded, what is being made, and whether songs are made online and billed.", "annotations": {"readOnlyHint": true},
         "inputSchema": {"type": "object", "properties": {}}}
    ]);
    for mut list in [songs, films] {
        all.append(list.as_array_mut().unwrap());
    }
    all.into()
}

/// What a command tells somebody at a terminal, in the words of these tools.
fn in_tools(said: &str) -> String {
    let said = said.trim();
    // What is said of a mistyped option ends with where to find help.
    let text = match said.strip_prefix("error: ") {
        Some(wrong) => wrong.split("\n\n").next().unwrap_or(wrong),
        None => said.strip_prefix("Error: ").unwrap_or(said),
    };
    if text.contains("acemusic setup --sheetsage2") {
        return "This needs SheetSage2, which reads the melody of a song and is not installed"
            .into();
    }
    let tool = |words: &str| {
        Some(match words.strip_prefix("acemusic ")?.split(' ').next()? {
            "list" => "list_songs",
            "resume" => "continue_song",
            "export" => "export_song",
            "run" => "make_song with 'cover'",
            "picture" => "draw_artwork with 'video'",
            _ => return None,
        })
    };
    let mut out = String::new();
    for (index, part) in text.split('`').enumerate() {
        match tool(part).filter(|_| index % 2 == 1) {
            Some(tool) => out.push_str(tool),
            None if index % 2 == 1 => out.push_str(&format!("`{part}`")),
            None => out.push_str(part),
        }
    }
    // Models are installed on the page, and this program has no such folder there.
    out.replace(
        " in Setup or with src/tools/audiocpp/install.py --add htdemucs",
        " first",
    )
    .replace(" with src/tools/audiocpp/install.py --add qwen3-asr", "")
}

/// The beginning of the id in `Song ID: …`, which a command says of the song it has begun.
fn song_in(line: &str) -> Option<&str> {
    let (id, _) = line.strip_prefix("Song ")?.split_once(": ")?;
    (id.len() == 8 && id.bytes().all(|b| b.is_ascii_hexdigit())).then_some(id)
}

/// A name in `folder` that nothing has yet.
fn free(folder: &Path, name: &str) -> PathBuf {
    let path = Path::new(name);
    let stem = path
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    let end = path
        .extension()
        .map(|end| format!(".{}", end.to_string_lossy()))
        .unwrap_or_default();
    (1..)
        .map(|n| {
            folder.join(if n == 1 {
                name.to_owned()
            } else {
                format!("{stem} {n}{end}")
            })
        })
        .find(|path| !path.exists())
        .unwrap()
}

/// Move what a command saved in its own folder to the user's, and name the new places in its reply.
fn collect(from: &Path, to: &Path, reply: &mut Value) -> Result<()> {
    let mut moved = Vec::new();
    for entry in fs::read_dir(from)?.flatten() {
        let target = free(to, &entry.file_name().to_string_lossy());
        fs::rename(entry.path(), &target)?;
        moved.push((entry.path(), target));
    }
    fn rename(value: &mut Value, from: &Path, moved: &[(PathBuf, PathBuf)]) {
        match value {
            Value::Object(fields) => {
                for (name, value) in fields.iter_mut() {
                    if let (true, Some(file)) = (
                        ["file", "score_file"].contains(&name.as_str()),
                        value.as_str(),
                    ) {
                        let file = from.join(file);
                        if let Some((_, target)) = moved.iter().find(|(old, _)| *old == file) {
                            *value = json!(target.to_string_lossy());
                        }
                    } else {
                        rename(value, from, moved);
                    }
                }
            }
            Value::Array(items) => items.iter_mut().for_each(|item| rename(item, from, moved)),
            _ => {}
        }
    }
    rename(reply, from, &moved);
    Ok(())
}

impl Server {
    pub fn new(program: PathBuf, folder: PathBuf) -> Self {
        Self {
            program,
            folder,
            host: None,
            first: WAIT,
            works: Arc::default(),
        }
    }

    /// For somebody who asks again at once and wants to hear of a stop meanwhile.
    pub fn hasty(mut self) -> Self {
        self.first = Duration::ZERO;
        self
    }

    /// The tools of this program itself, whose files go to the user's music folder.
    pub fn here(host: Option<String>) -> Result<Self> {
        let home = crate::service::home();
        let music = [home.join("Music"), home.clone()]
            .into_iter()
            .find(|folder| folder.is_dir())
            .unwrap_or(home);
        Ok(Self {
            host,
            ..Self::new(std::env::current_exe()?, music.join("ACE Music"))
        })
    }

    fn command(&self, arguments: &[String]) -> Command {
        let mut command = Command::new(&self.program);
        command
            .args(arguments)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if let Some(host) = &self.host {
            command.env("ACEMUSIC_HOST", host);
        }
        command
    }

    /// Run a command and give its JSON. `told` hears the lines it prints meanwhile.
    fn run(command: Command, told: impl Fn(String) + Send + 'static) -> Result<Value> {
        let program = Self::start(command)?;
        Self::follow(&program, told)
    }

    fn start(mut command: Command) -> Result<Arc<Mutex<Child>>> {
        let child = command.spawn().context("Cannot start acemusic")?;
        Ok(Arc::new(Mutex::new(child)))
    }

    fn follow(program: &Mutex<Child>, told: impl Fn(String) + Send + 'static) -> Result<Value> {
        let (errors, mut output) = {
            let mut program = program.lock().unwrap();
            (
                program.stderr.take().unwrap(),
                program.stdout.take().unwrap(),
            )
        };
        let reader = thread::spawn(move || {
            let (mut last, mut wrong) = (String::new(), String::new());
            for line in acemusic::runtime::lines(errors) {
                // What went wrong is said last, and can take several lines.
                if !wrong.is_empty() || line.starts_with("Error: ") || line.starts_with("error: ") {
                    wrong.push_str(&line);
                    wrong.push('\n');
                } else if !line.trim().is_empty() {
                    last = line.trim().to_owned();
                    told(last.clone());
                }
            }
            if wrong.is_empty() { last } else { wrong }
        });
        let mut text = String::new();
        // It is not waited for while it runs: nobody could end it then.
        output.read_to_string(&mut text)?;
        let status = program.lock().unwrap().wait()?;
        let last = reader.join().unwrap_or_default();
        if !status.success() {
            bail!(
                "{}",
                if last.is_empty() {
                    "The command failed".into()
                } else {
                    in_tools(&last)
                }
            );
        }
        serde_json::from_str(&text).context("acemusic gave an unreadable reply")
    }

    /// Run a command that reads `text` from its input: a command line has a limit, a film has none.
    fn send(&self, arguments: &[String], text: String) -> Result<Value> {
        let mut command = self.command(arguments);
        let (from, mut to) = io::pipe()?;
        command.stdin(from);
        let writer = thread::spawn(move || to.write_all(text.as_bytes()));
        let done = Self::run(command, |_| {});
        // A command that ended early did not read all of it, and has said why.
        let _ = writer.join();
        done
    }

    fn ask(&self, arguments: &[&str]) -> Result<Value> {
        Self::run(
            self.command(
                &arguments
                    .iter()
                    .map(|text| (*text).to_owned())
                    .collect::<Vec<_>>(),
            ),
            |_| {},
        )
    }

    /// Begin something long. Its files are written beside each other first, then moved.
    fn begin(&self, arguments: Vec<String>, folder: Option<&str>) -> Result<Value> {
        let folder = folder.map_or_else(|| self.folder.clone(), PathBuf::from);
        if !folder.is_absolute() {
            bail!("The folder needs its full path");
        }
        let id = format!("{:08x}", rand::random::<u32>());
        let own = folder.join(format!(".acemusic-{id}"));
        fs::create_dir_all(&own)
            .with_context(|| format!("Cannot write in {}", folder.display()))?;
        let mut command = self.command(&arguments);
        command.current_dir(&own);
        let program = Self::start(command).inspect_err(|_| {
            let _ = fs::remove_dir_all(&own);
        })?;
        let work: Shared = Arc::default();
        work.0.lock().unwrap().program = Some(program.clone());
        self.works.lock().unwrap().insert(id.clone(), work.clone());
        thread::spawn(move || {
            let hears = work.clone();
            let told = move |line: String| {
                let mut work = hears.0.lock().unwrap();
                if let Some(song) = song_in(&line) {
                    work.song = Some(song.to_owned());
                }
                work.progress = line;
            };
            let done = Self::follow(&program, told)
                .and_then(|mut reply| collect(&own, &folder, &mut reply).map(|()| reply));
            let _ = fs::remove_dir_all(&own);
            let mut state = work.0.lock().unwrap();
            state.program = None;
            state.result = Some(done.map_err(|error| format!("{error:#}")));
            work.1.notify_all();
        });
        self.wait(&id, self.first)
    }

    /// The beginning of the id of the song that is made by the work `id`, once there is one.
    pub fn begun(&self, id: &str) -> Option<String> {
        let work = self.works.lock().unwrap().get(id).cloned()?;
        work.0.lock().unwrap().song.clone()
    }

    /// End a command. What it has asked the service for already goes on there.
    pub fn end(&self, id: &str) {
        let work = self.works.lock().unwrap().get(id).cloned();
        if let Some(program) = work.and_then(|work| work.0.lock().unwrap().program.clone()) {
            let _ = program.lock().unwrap().kill();
        }
    }

    pub fn wait(&self, id: &str, limit: Duration) -> Result<Value> {
        let work = self
            .works
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .context("Nothing is being made under this id. list_songs shows finished songs")?;
        let until = Instant::now() + limit;
        let mut state = work.0.lock().unwrap();
        while state.result.is_none() {
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Ok(
                    json!({"status": "working", "work": id, "progress": state.progress, "next": "Call check_work with this id"}),
                );
            }
            state = work.1.wait_timeout(state, left).unwrap().0;
        }
        match state.result.as_ref().unwrap() {
            Ok(result) => Ok(json!({"status": "done", "result": result})),
            Err(error) => bail!("{error}"),
        }
    }

    /// Keep a file for the user, and say where it is.
    pub fn keep(&self, name: &str, bytes: &[u8]) -> Result<String> {
        fs::create_dir_all(&self.folder)?;
        let path = free(&self.folder, name);
        fs::write(&path, bytes).with_context(|| format!("Cannot write {}", path.display()))?;
        Ok(path.to_string_lossy().into_owned())
    }

    /// Whether a song made now costs the user money: by the running service, else by the saved model.
    fn billed(&self) -> bool {
        match self.ask(&["ps", "--json"]) {
            Ok(state) if state["running"] == true => state["billed"] == true,
            _ => acemusic::settings::read()["launch"]["model"] == acemusic::addons::API_MODEL,
        }
    }

    /// The video model that makes the clips of a song, which is the one in use unless another is
    /// `wanted`, and whether they cost the user money.
    fn films(&self, wanted: Option<&str>) -> Result<(String, bool)> {
        let all = self.ask(&["picture", "--json", "--list"])?;
        let id = wanted.unwrap_or(all["video_model"].as_str().unwrap_or_default());
        let mut models = all["models"].as_array().into_iter().flatten();
        let online = models.any(|model| model["id"] == id && model["online"] == true);
        Ok((id.into(), online))
    }

    pub fn call(&self, name: &str, given: &Value) -> Result<Value> {
        let text = |key: &str| {
            given[key]
                .as_str()
                .map(str::trim)
                .filter(|text| !text.is_empty())
        };
        let needed = |key: &str| text(key).with_context(|| format!("'{key}' is needed"));
        let mut run: Vec<String> = Vec::new();
        // Clips of a video model are made by draw_artwork and laid out by make_music_video.
        for (tool, key, option) in [
            ("draw_artwork", "video", "video"),
            ("make_music_video", "clips", "clips"),
            ("remix_song", "instrumental", "instrumental"),
            ("remix_song", "melody_only", "melody-only"),
        ] {
            if name == tool && given[key] == true {
                run.push(format!("--{option}"));
            }
        }
        // One word for each option, so that a value that starts with '-' stays a value.
        let mut add = |name: &str, value: Option<String>| {
            if let Some(value) = value {
                run.push(format!("--{name}={value}"))
            }
        };
        let number = |key: &str| {
            given[key]
                .as_f64()
                .map(|value| value.to_string())
                .or_else(|| text(key).map(str::to_owned))
        };
        let own = |key: &str| text(key).map(str::to_owned);
        let head = |command: &str| vec![command.to_owned(), "--json".to_owned()];
        match name {
            "make_song" => {
                add("lyrics", own("lyrics"));
                add("duration", number("seconds"));
                for key in ["cover", "voice", "style", "format"] {
                    add(key, own(key));
                }
                add("seed", number("seed"));
                let words = [
                    head("run"),
                    run,
                    vec!["--".into(), needed("description")?.into()],
                ]
                .concat();
                if given["paid"] != true && self.billed() {
                    bail!(SONG_BILLED);
                }
                self.begin(words, text("folder"))
            }
            "continue_song" | "remix_song" | "retake_song" | "replace_part" | "export_song"
            | "separate_song" => {
                let command = match name {
                    "continue_song" => "resume",
                    "remix_song" => "remix",
                    "retake_song" => "retake",
                    "replace_part" => "replace",
                    "export_song" => "export",
                    _ => "separate",
                };
                let mut words = vec!["--".to_owned(), needed("song")?.into()];
                if name == "remix_song" {
                    words.push(needed("description")?.into());
                } else {
                    add("description", own("description"));
                }
                for key in ["lyrics", "style", "model", "format"] {
                    add(key, own(key));
                }
                for key in ["at", "from", "to", "length", "bpm", "speed", "seed"] {
                    add(key, number(key));
                }
                if name == "separate_song" {
                    run.push("--output=.".into());
                }
                self.begin([head(command), run, words].concat(), text("folder"))
            }
            "rename_song" => {
                add("title", Some(needed("title")?.to_owned()));
                let words = vec!["--".into(), needed("song")?.into()];
                Self::run(self.command(&[head("edit"), run, words].concat()), |_| {})
            }
            "make_music_video" => {
                let themes: Vec<&str> = given["themes"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .collect();
                add("themes", (!themes.is_empty()).then(|| themes.join(",")));
                add("ratio", own("shape"));
                add("length", number("seconds"));
                add("quality", own("quality"));
                let words = [
                    head("video"),
                    run,
                    vec!["--".into(), needed("song")?.into()],
                ]
                .concat();
                self.begin(words, text("folder"))
            }
            "draw_artwork" => {
                let video = given["video"] == true;
                for key in ["scene", "style", "shape", "last"] {
                    add(key, own(key));
                }
                // A clip takes minutes, or money.
                add("count", number("count").or(video.then(|| "1".into())));
                add("seconds", number("seconds"));
                let from: Vec<&str> = given["from"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .collect();
                add("from", (!from.is_empty()).then(|| from.join(",")));
                let mut model = own("model");
                if video && given["paid"] != true {
                    let (id, billed) = self.films(model.as_deref())?;
                    if billed {
                        bail!(CLIPS_BILLED);
                    }
                    // Nor is it another one by the time the clips are made.
                    model = Some(id).filter(|id| !id.is_empty());
                }
                add("model", model);
                let words = [
                    head("picture"),
                    run,
                    vec![
                        "--use".into(),
                        "--output=.".into(),
                        "--".into(),
                        needed("song")?.into(),
                    ],
                ]
                .concat();
                self.begin(words, text("folder"))
            }
            "list_projects" => {
                let all = self.ask(&["project", "--json", "list"])?;
                let projects = all["projects"].as_array().into_iter().flatten();
                let seconds = |project: &Value| project["length"].as_f64().unwrap_or(0.0) / 48000.0;
                Ok(projects
                    .map(|project| {
                        json!({"id": project["id"], "name": project["name"], "clips": project["clips"],
                            "seconds": (seconds(project) * 10.0).round() / 10.0})
                    })
                    .collect())
            }
            "new_project" => {
                add("name", own("name"));
                add("song", own("song"));
                add("shape", own("shape"));
                Self::run(
                    self.command(&[head("project"), run, vec!["new".into()]].concat()),
                    |_| {},
                )
            }
            "read_project"
            | "edit_project"
            | "make_for_project"
            | "undo_project_change"
            | "caption_project"
            | "add_file_to_project"
            | "export_project" => {
                for key in [
                    "by", "note", "doing", "quality", "fps", "cancel", "language", "model", "clip",
                ] {
                    add(key, own(key));
                }
                for key in ["base", "revision", "from", "to"] {
                    add(key, number(key));
                }
                if given["dry_run"] == true {
                    run.push("--dry-run".into());
                }
                for key in ["lyrics", "clear"] {
                    if given[key] == true {
                        run.push(format!("--{key}"));
                    }
                }
                if name == "make_for_project" {
                    run.push("--no-wait".into());
                    if given["paid"] == true {
                        run.push("--paid".into());
                    }
                }
                let mut words = vec!["--".to_owned()];
                let (action, last) = match name {
                    "read_project" => ("show", None),
                    "edit_project" => {
                        if !given["ops"].is_array() {
                            bail!("'ops' is a list of changes");
                        }
                        ("edit", Some(given["ops"].to_string()))
                    }
                    "make_for_project" => (
                        "make",
                        given["items"]
                            .is_array()
                            .then(|| given["items"].to_string()),
                    ),
                    "undo_project_change" => ("undo", None),
                    "caption_project" => ("captions", None),
                    "add_file_to_project" => ("add", None),
                    _ => ("export", None),
                };
                words.extend([action.into(), needed("project")?.into()]);
                if name == "add_file_to_project" {
                    words.push(needed("file")?.into());
                } else if last.is_some() {
                    words.push("-".into());
                }
                let words = [head("project"), run, words].concat();
                match last {
                    Some(list) => self.send(&words, list),
                    None if name == "export_project" => self.begin(words, text("folder")),
                    None => Self::run(self.command(&words), |_| {}),
                }
            }
            "look_at_project" => {
                let times: Vec<String> = given["at"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(Value::to_string)
                    .collect();
                add("at", (!times.is_empty()).then(|| times.join(",")));
                add("by", own("by"));
                for key in ["from", "to", "count", "width"] {
                    add(key, number(key));
                }
                let file = std::env::temp_dir()
                    .join(format!("acemusic-look-{:016x}.jpg", rand::random::<u64>()));
                add("output", Some(file.to_string_lossy().into_owned()));
                let words = vec!["--".into(), "look".into(), needed("project")?.into()];
                Self::run(
                    self.command(&[head("project"), run, words].concat()),
                    |_| {},
                )?;
                let picture = fs::read(&file);
                let _ = fs::remove_file(&file);
                Ok(json!({"picture": BASE64_STANDARD.encode(picture?)}))
            }
            "check_work" => self.wait(needed("work")?, WAIT),
            "list_songs" => self.ask(&[
                "list",
                "--json",
                "--limit",
                &given["limit"]
                    .as_u64()
                    .unwrap_or(20)
                    .clamp(1, 100)
                    .to_string(),
            ]),
            "show_song" => self.ask(&["show", "--json", "--", needed("song")?]),
            "status" => self.ask(&["ps", "--json"]),
            _ => bail!("Unknown tool {name}"),
        }
    }

    /// The reply to one message, or none to a notification.
    pub fn answer(&self, message: &Value) -> Option<Value> {
        let id = message.get("id").filter(|id| !id.is_null())?;
        let given = &message["params"];
        let result = match message["method"].as_str().unwrap_or_default() {
            "initialize" => {
                let wanted = given["protocolVersion"].as_str().unwrap_or_default();
                let version = VERSIONS
                    .iter()
                    .find(|version| **version == wanted)
                    .unwrap_or(&VERSIONS[0]);
                json!({"protocolVersion": version, "capabilities": {"tools": {}}, "instructions": INSTRUCTIONS,
                    "serverInfo": {"name": "acemusic", "title": "ACE Music", "version": env!("CARGO_PKG_VERSION")}})
            }
            "ping" => json!({}),
            "tools/list" => json!({"tools": tools()}),
            "tools/call" => match self.call(
                given["name"].as_str().unwrap_or_default(),
                &given["arguments"],
            ) {
                Ok(value) if value["picture"].is_string() => {
                    json!({"content": [{"type": "image", "data": value["picture"], "mimeType": "image/jpeg"}]})
                }
                Ok(value) => {
                    json!({"content": [{"type": "text", "text": serde_json::to_string_pretty(&value).unwrap()}]})
                }
                Err(error) => {
                    json!({"content": [{"type": "text", "text": format!("{error:#}")}], "isError": true})
                }
            },
            method => {
                return Some(
                    json!({"jsonrpc": "2.0", "id": id, "error": {"code": -32601, "message": format!("Method not found: {method}")}}),
                );
            }
        };
        Some(json!({"jsonrpc": "2.0", "id": id, "result": result}))
    }
}

fn say(value: &Value) {
    let mut out = io::stdout().lock();
    let _ = writeln!(out, "{value}").and_then(|()| out.flush());
}

/// Serve until the assistant closes the connection. What is being made then is finished anyway.
pub fn serve() -> Result<()> {
    let server = Server::here(None)?;
    // What was asked before the input ended is still answered.
    thread::scope(|calls| -> Result<()> {
        for line in io::stdin().lock().lines() {
            let line = line?;
            if line.trim().is_empty() {
                continue;
            }
            let Ok(message) = serde_json::from_str::<Value>(&line) else {
                say(
                    &json!({"jsonrpc": "2.0", "id": null, "error": {"code": -32700, "message": "Parse error"}}),
                );
                continue;
            };
            let server = &server;
            // A call may wait; others are answered meanwhile.
            calls.spawn(move || {
                if let Some(reply) = server.answer(&message) {
                    say(&reply);
                }
            });
        }
        Ok(())
    })?;
    let works: Vec<Shared> = server.works.lock().unwrap().values().cloned().collect();
    for work in works {
        let mut state = work.0.lock().unwrap();
        while state.result.is_none() {
            state = work.1.wait(state).unwrap();
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_introduces_itself_and_lists_its_tools() {
        let server = Server::new("acemusic".into(), std::env::temp_dir());
        let hello = server.answer(&json!({"id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}})).unwrap();
        assert_eq!(hello["result"]["protocolVersion"], "2025-06-18");
        let newer = server.answer(&json!({"id": 1, "method": "initialize", "params": {"protocolVersion": "2099-01-01"}})).unwrap();
        assert_eq!(newer["result"]["protocolVersion"], VERSIONS[0]);
        assert!(
            server
                .answer(&json!({"method": "notifications/initialized"}))
                .is_none()
        );
        let list = server
            .answer(&json!({"id": "a", "method": "tools/list"}))
            .unwrap();
        assert_eq!(list["id"], "a");
        assert_eq!(list["result"]["tools"].as_array().unwrap().len(), 24);
        assert_eq!(
            server
                .answer(&json!({"id": 2, "method": "resources/list"}))
                .unwrap()["error"]["code"],
            -32601
        );
        for call in [
            json!({"name": "make_song", "arguments": {}}),
            json!({"name": "rm"}),
            json!({"name": "check_work", "arguments": {"work": "x"}}),
        ] {
            assert_eq!(
                server
                    .answer(&json!({"id": 3, "method": "tools/call", "params": call}))
                    .unwrap()["result"]["isError"],
                true
            );
        }
    }

    #[test]
    fn finished_files_never_replace_the_users() {
        let root = std::env::temp_dir().join(format!("acemusic-mcp-{:x}", rand::random::<u64>()));
        let own = root.join(".own");
        fs::create_dir_all(&own).unwrap();
        fs::write(root.join("Song.flac"), "theirs").unwrap();
        fs::write(own.join("Song.flac"), "new").unwrap();
        fs::write(own.join("a-1.jpg"), "p").unwrap();
        let mut reply = json!({"file": "Song.flac", "pictures": [{"file": "./a-1.jpg"}]});
        collect(&own, &root, &mut reply).unwrap();
        assert_eq!(
            reply["file"],
            json!(root.join("Song 2.flac").to_string_lossy())
        );
        assert_eq!(
            reply["pictures"][0]["file"],
            json!(root.join("a-1.jpg").to_string_lossy())
        );
        assert_eq!(
            fs::read_to_string(root.join("Song.flac")).unwrap(),
            "theirs"
        );
        fs::remove_dir_all(root).unwrap();
    }
}
