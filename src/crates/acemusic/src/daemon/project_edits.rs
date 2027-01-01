//! Changes to a project in the words of an editor: cut here, move that after this one, take it
//! out and close the gap. An agent sends a few of them together; all are made or none, and it is
//! told what became of every clip it named. Times are seconds, or the place of another clip.
//!
//! These are the operations of the page (`src/web/project-edit.js`). Where the page would quietly
//! find another place for a clip under a person's hand, an agent hears what is in the way.
use super::new_id;
use super::project_pace::{self, Pace};
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet, HashMap};

#[path = "project_compound.rs"]
pub(super) mod compound;

const RATE: f64 = 48000.0;
const SHORTEST: u64 = 2400;
/// Seconds as an agent reads them have three decimals; edges this near to each other are meant to touch.
const NEAR: u64 = 480;
/// How many changes one request may hold.
const MOST: usize = 500;
/// The program of a code clip.
const CODE: usize = 200_000;

/// Numbers a clip may have, with their limits.
const LOOKS: [(&str, f64, f64); 19] = [
    ("volume", 0.0, 4.0),
    ("x", -4.0, 4.0),
    ("y", -4.0, 4.0),
    ("scale", 0.01, 20.0),
    ("angle", -3600.0, 3600.0),
    ("opacity", 0.0, 1.0),
    ("bright", 0.0, 4.0),
    ("contrast", 0.0, 4.0),
    ("color", 0.0, 4.0),
    ("warmth", -1.0, 1.0),
    ("tint", -1.0, 1.0),
    ("highlights", -1.0, 1.0),
    ("shadows", -1.0, 1.0),
    ("sharpen", 0.0, 1.0),
    ("grain", 0.0, 1.0),
    ("faded", 0.0, 1.0),
    ("vignette", -1.0, 1.0),
    ("speed", project_pace::SPEEDS.0, project_pace::SPEEDS.1),
    ("amount", 0.0, 1.0),
];
/// The effects, as in `src/web/project-effects.js`. The last list is of those that move to the beat.
pub(super) const EFFECTS: [&str; 21] = [
    "grade", "blur", "mosaic", "glow", "sharpen", "vignette", "mono", "negative", "film", "vhs",
    "leak", "halftone", "split", "glitch", "shake", "pulse", "flash", "radial", "wave", "mirror",
    "kaleido",
];
/// The filters, as in `src/web/project-color.js`.
pub(super) const FILTERS: [&str; 18] = [
    "clear", "airy", "vivid", "sunny", "cream", "rose", "cold", "forest", "teal", "dusk", "night",
    "neon", "cinema", "retro", "washed", "sepia", "grey", "noir",
];
const MOVING: [&str; 3] = ["shake", "pulse", "flash"];
const MASKS: [&str; 7] = ["linear", "band", "circle", "box", "heart", "star", "pen"];
/// What a sound has no use for.
const PICTURE_ONLY: [&str; 30] = [
    "x",
    "y",
    "scale",
    "angle",
    "opacity",
    "bright",
    "contrast",
    "color",
    "warmth",
    "tint",
    "highlights",
    "shadows",
    "sharpen",
    "grain",
    "faded",
    "vignette",
    "filter",
    "chroma",
    "fit",
    "enter",
    "leave",
    "loop",
    "join",
    "crop",
    "behind",
    "mask",
    "blend",
    "flipX",
    "flipY",
    "amount",
];
/// The transitions, as in `src/web/project-joins.js`.
pub(super) const JOINS: [&str; 19] = [
    "dissolve", "black", "white", "blur", "near", "far", "left", "right", "up", "down", "spin",
    "cover", "coverup", "wipe", "wipeleft", "circle", "blinds", "tear", "cells",
];
/// How a clip comes and goes, and how it moves while it is there, as in `src/web/project-edit.js`.
const MOVES: [&str; 10] = [
    "fade", "soft", "grow", "shrink", "toleft", "toright", "toup", "todown", "spin", "pop",
];
/// Ways for texts alone.
const WRITES: [&str; 2] = ["type", "letters"];
const LOOPS: [&str; 6] = ["sway", "breathe", "shake", "turn", "float", "blink"];
/// The transitions that were ways to begin a clip before.
const BEFORE: [(&str, &str); 5] = [
    ("dissolve", "dissolve"),
    ("slide", "cover"),
    ("rise", "coverup"),
    ("wipe", "wipe"),
    ("zoom", "near"),
];
const LONGEST_JOIN: u64 = 5 * RATE as u64;
/// The shapes of a project, as in `src/web/project-edit.js`.
const SHAPES: [(&str, u64, u64); 7] = [
    ("16:9", 1920, 1080),
    ("9:16", 1080, 1920),
    ("1:1", 1080, 1080),
    ("4:5", 1080, 1350),
    ("3:4", 1080, 1440),
    ("4:3", 1440, 1080),
    ("21:9", 2520, 1080),
];
/// How a value goes from one key to the next, as in the page.
const EASES: [&str; 5] = ["smooth", "line", "in", "out", "hold"];
/// Words a clip may have.
const CHOICES: [(&str, &[&str]); 4] = [
    ("fit", &["fill", "whole"]),
    ("enter", &MOVES),
    ("leave", &MOVES),
    (
        "blend",
        &[
            "normal",
            "screen",
            "add",
            "lighten",
            "multiply",
            "darken",
            "overlay",
            "soft",
            "difference",
        ],
    ),
];
pub(super) const STYLES: [&str; 7] = [
    "title", "caption", "outline", "sing", "neon", "serif", "type",
];

/// What the changes did.
#[derive(Debug, Default)]
pub(super) struct Done {
    /// The names given with `as`, and the ids they stand for.
    pub made: BTreeMap<String, Vec<String>>,
    /// Clips and tracks the request named: somebody else's newer change to one is a conflict.
    pub named: BTreeSet<String>,
    pub notes: Vec<String>,
}

/// Finds what a source needs to be played: the length of a song, the address of a file.
pub(super) type Resolve<'a> = &'a dyn Fn(&Value) -> Result<Value>;

struct Desk<'a> {
    project: &'a mut Value,
    resolve: Resolve<'a>,
    done: Done,
}

fn whole(clip: &Value, field: &str) -> u64 {
    clip[field].as_u64().unwrap_or(0)
}
fn end(clip: &Value) -> u64 {
    whole(clip, "start") + whole(clip, "length")
}
fn speed(clip: &Value) -> f64 {
    clip["speed"].as_f64().unwrap_or(1.0)
}
/// Play a clip at another mean speed: it shows the same part of its source in less or more time.
fn pace(clip: &mut Value, mean: f64) {
    let shown = whole(clip, "length") as f64 * speed(clip);
    let length = ((shown / mean).round() as u64).max(SHORTEST);
    clip["length"] = json!(length);
    clip["speed"] = json!(if clip["curve"].is_null() {
        mean
    } else {
        shown / length as f64
    });
}
fn seconds(samples: u64) -> f64 {
    (samples as f64 / RATE * 1000.0).round() / 1000.0
}
fn samples(seconds: f64) -> u64 {
    (seconds.max(0.0) * RATE).round() as u64
}

/// What a clip's source is decides the kind of track it lies on.
pub(super) fn track_kind(source: &Value) -> Option<&'static str> {
    Some(match source["kind"].as_str()? {
        "text" => "text",
        "effect" => "effect",
        "theme" | "image" | "video" | "code" | "compound" => "picture",
        "song" | "stem" | "audio" | "compoundsound" => "sound",
        // Something that is being made lies where the finished clip will.
        "pending" => match source["of"].as_str()? {
            "speech" | "sound" | "music" => "sound",
            "picture" | "video" => "picture",
            _ => return None,
        },
        _ => return None,
    })
}
/// What the sound of a source is called on a track of its own.
fn heard_kind(source: &Value) -> &'static str {
    if compound::is_compound(source) {
        "compoundsound"
    } else {
        "audio"
    }
}
/// The length of a source that has an end of its own.
fn total(clip: &Value) -> Option<u64> {
    let ends = matches!(
        clip["source"]["kind"].as_str(),
        Some("video" | "song" | "stem" | "audio" | "compound" | "compoundsound")
    );
    clip["source"]["length"].as_u64().filter(|_| ends)
}

/// Fades never meet inside a clip.
fn fit_fades(clip: &mut Value) {
    let length = whole(clip, "length");
    let (rise, fall) = (whole(clip, "fadeIn"), whole(clip, "fadeOut"));
    if rise + fall > length {
        clip["fadeIn"] = json!(rise.min(length));
        clip["fadeOut"] = json!(fall.min(length - rise.min(length)));
    }
}

/// Keys keep their place in the picture when the start of the clip moves.
fn shift_keys(clip: &mut Value, by: i64) {
    for list in clip["keys"]
        .as_object_mut()
        .into_iter()
        .flat_map(|keys| keys.values_mut())
    {
        for key in list.as_array_mut().into_iter().flatten() {
            key[0] = json!(key[0].as_i64().unwrap_or(0) + by);
        }
    }
}

impl Desk<'_> {
    fn clips(&self) -> &Vec<Value> {
        self.project["clips"].as_array().unwrap()
    }
    fn clips_mut(&mut self) -> &mut Vec<Value> {
        self.project["clips"].as_array_mut().unwrap()
    }
    fn tracks(&self) -> &Vec<Value> {
        self.project["tracks"].as_array().unwrap()
    }
    fn clip(&self, id: &str) -> &Value {
        self.clips().iter().find(|clip| clip["id"] == id).unwrap()
    }
    fn clip_mut(&mut self, id: &str) -> &mut Value {
        self.clips_mut()
            .iter_mut()
            .find(|clip| clip["id"] == id)
            .unwrap()
    }
    fn track(&self, id: &str) -> &Value {
        self.tracks()
            .iter()
            .find(|track| track["id"] == id)
            .unwrap()
    }
    fn row(&self, track: &str) -> Vec<&Value> {
        let mut row: Vec<_> = self
            .clips()
            .iter()
            .filter(|clip| clip["track"] == track)
            .collect();
        row.sort_by_key(|clip| whole(clip, "start"));
        row
    }

    /// The ids behind a name: an id, the beginning of one, or `$name` for something made before.
    fn find(&mut self, list: &str, name: &Value) -> Result<Vec<String>> {
        if let Some(names) = name.as_array() {
            let mut found = Vec::new();
            for name in names {
                for id in self.find(list, name)? {
                    if !found.contains(&id) {
                        found.push(id);
                    }
                }
            }
            ensure!(!found.is_empty(), "Name at least one of the {list}");
            return Ok(found);
        }
        let name = name
            .as_str()
            .filter(|name| !name.is_empty())
            .with_context(|| format!("Name one of the {list} by its id"))?;
        if let Some(made) = name.strip_prefix('$') {
            let ids = self
                .done
                .made
                .get(made)
                .cloned()
                .with_context(|| format!("Nothing was made as '{made}' before this"))?;
            let known = |id: &String| {
                self.project[list]
                    .as_array()
                    .is_some_and(|all| all.iter().any(|item| item["id"] == *id))
            };
            ensure!(
                ids.iter().all(known),
                "What was made as '{made}' is not on this timeline"
            );
            return Ok(ids);
        }
        let all: Vec<&str> = self.project[list]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|item| item["id"].as_str())
            .collect();
        let found: Vec<&str> = match all.iter().find(|id| **id == name) {
            Some(id) => vec![id],
            None => all.into_iter().filter(|id| id.starts_with(name)).collect(),
        };
        let kind = &list[..list.len() - 1];
        let id = match found[..] {
            [id] => id.to_owned(),
            [] => bail!("There is no {kind} {name}; read the project again"),
            _ => bail!("More than one {kind} begins with {name}"),
        };
        self.done.named.insert(format!("{list}/{id}"));
        Ok(vec![id])
    }
    fn one(&mut self, list: &str, name: &Value) -> Result<String> {
        let found = self.find(list, name)?;
        ensure!(found.len() == 1, "Name one of the {list}, not several");
        Ok(found.into_iter().next().unwrap())
    }

    /// The clips an operation is about, with those that move together with them.
    fn chosen(&mut self, op: &Value) -> Result<Vec<String>> {
        let name = if op["clips"].is_null() {
            &op["clip"]
        } else {
            &op["clips"]
        };
        let mut ids = self.find("clips", name)?;
        if op["alone"] != true {
            let links: Vec<Value> = ids
                .iter()
                .map(|id| self.clip(id)["link"].clone())
                .filter(|link| !link.is_null())
                .collect();
            let more: Vec<String> = self
                .clips()
                .iter()
                .filter(|clip| links.contains(&clip["link"]))
                .filter_map(|clip| clip["id"].as_str())
                .filter(|id| !ids.iter().any(|known| known == id))
                .map(str::to_owned)
                .collect();
            ids.extend(more);
        }
        for id in &ids {
            self.open_track(self.clip(id)["track"].as_str().unwrap_or(""))?;
        }
        Ok(ids)
    }
    fn open_track(&self, id: &str) -> Result<()> {
        ensure!(
            self.track(id)["locked"] != true,
            "Track {id} is locked; leave it as it is"
        );
        Ok(())
    }

    /// A time: seconds, `1:02.5`, `end`, `after:CLIP` or `before:CLIP`.
    fn time(&mut self, value: &Value) -> Result<u64> {
        if let Some(number) = value.as_f64() {
            ensure!(
                (0.0..=360_000.0).contains(&number),
                "{number} s is not a time of a film"
            );
            return Ok(samples(number));
        }
        let text = value
            .as_str()
            .context("A time is needed: seconds, 'end', 'after:CLIP' or 'before:CLIP'")?;
        if text == "end" {
            return Ok(self.clips().iter().map(end).max().unwrap_or(0));
        }
        if let Some((side, id)) = text.split_once(':')
            && matches!(side, "after" | "before")
        {
            let ids = self.find("clips", &json!(id))?;
            let clips = ids.iter().map(|id| self.clip(id));
            return Ok(if side == "after" {
                clips.map(end).max()
            } else {
                clips.map(|clip| whole(clip, "start")).min()
            }
            .unwrap());
        }
        let mut sum = 0.0;
        for part in text.trim_end_matches('s').split(':') {
            let part: f64 = part
                .trim()
                .parse()
                .ok()
                .filter(|part: &f64| part.is_finite() && *part >= 0.0)
                .with_context(|| format!("'{text}' is not a time"))?;
            sum = sum * 60.0 + part;
        }
        self.time(&json!(sum))
    }

    /// Place a clip exactly beside a neighbour that it nearly touches.
    fn settle(&mut self, id: &str) {
        let clip = self.clip(id).clone();
        let (start, stop) = (whole(&clip, "start"), end(&clip));
        let row = self.row(clip["track"].as_str().unwrap());
        let others = || row.iter().filter(|other| other["id"] != id);
        let before = others()
            .map(|other| end(other))
            .find(|at| at.abs_diff(start) <= NEAR);
        let start = before.unwrap_or(start);
        let after = others()
            .map(|other| whole(other, "start"))
            .find(|at| at.abs_diff(stop) <= NEAR);
        let mut length = after.map_or(whole(&clip, "length"), |at| at.saturating_sub(start));
        if let Some(total) = total(&clip) {
            let left = Pace::of(&clip).played_at(total.saturating_sub(whole(&clip, "from")) as f64);
            length = length.min(left as u64);
        }
        if length >= SHORTEST {
            let clip = self.clip_mut(id);
            if total(clip).is_some() {
                Pace::of(clip).cut(clip, 0, length as i64);
            }
            clip["start"] = json!(start);
            clip["length"] = json!(length);
        }
    }

    /// Refuse a clip that lies on another one, and say where there is room.
    fn clear(&self, ids: &[String]) -> Result<()> {
        for id in ids {
            let clip = self.clip(id);
            let track = clip["track"].as_str().unwrap();
            let row = self.row(track);
            let Some(other) = row.iter().find(|other| {
                other["id"] != id.as_str()
                    && whole(other, "start") < end(clip)
                    && end(other) > whole(clip, "start")
            }) else {
                continue;
            };
            let length = whole(clip, "length");
            let mut free = end(other);
            for next in row.iter().filter(|next| next["id"] != id.as_str()) {
                if end(next) > free && whole(next, "start") < free + length {
                    free = end(next);
                }
            }
            bail!(
                "Clip {id} ({}–{} s) would lie on clip {} ({}–{} s) of track {track}. The next free place there for {} s is {} s; or choose another track, or none for a new one",
                seconds(whole(clip, "start")),
                seconds(end(clip)),
                other["id"].as_str().unwrap_or(""),
                seconds(whole(other, "start")),
                seconds(end(other)),
                seconds(length),
                seconds(free)
            );
        }
        Ok(())
    }

    fn name(&mut self, op: &Value, ids: Vec<String>) -> Result<()> {
        if let Some(name) = op["as"].as_str() {
            ensure!(
                !name.is_empty() && !name.contains([':', '$']) && name.len() <= 60,
                "'{name}' cannot be a name"
            );
            self.done.made.insert(name.into(), ids);
        }
        Ok(())
    }

    fn new_track(&mut self, kind: &str, name: &str) -> String {
        let id = new_id()[..12].to_owned();
        let mut track = json!({"id": id, "kind": kind, "name": name, "locked": false});
        let more = if kind == "sound" {
            json!({"volume": 1, "pan": 0, "mute": false, "solo": false})
        } else {
            json!({"hidden": false})
        };
        track
            .as_object_mut()
            .unwrap()
            .extend(more.as_object().unwrap().clone());
        let tracks = self.project["tracks"].as_array_mut().unwrap();
        // A text lies over all, an effect over the topmost picture, a picture over the other
        // pictures; a sound is the last. All that is seen stays above what is heard.
        let seen = tracks
            .iter()
            .filter(|other| other["kind"] != "sound")
            .count();
        let at = match kind {
            "sound" => tracks.len(),
            "text" => 0,
            "effect" => tracks
                .iter()
                .position(|other| other["kind"] != "text")
                .unwrap_or(seen),
            _ => tracks
                .iter()
                .position(|other| other["kind"] == kind)
                .unwrap_or(seen),
        };
        tracks.insert(at, track);
        id
    }

    fn free(&self, track: &str, start: u64, length: u64) -> bool {
        self.row(track)
            .iter()
            .all(|clip| whole(clip, "start") + NEAR >= start + length || end(clip) <= start + NEAR)
    }

    /// The first track of a kind with room there: the lowest picture, the topmost sound.
    fn home(&self, kind: &str, start: u64, length: u64) -> Option<String> {
        let mut home: Vec<&str> = self
            .tracks()
            .iter()
            .filter(|track| track["kind"] == kind && track["locked"] != true)
            .filter_map(|track| track["id"].as_str())
            .collect();
        if kind == "picture" {
            home.reverse();
        }
        home.into_iter()
            .find(|id| self.free(id, start, length))
            .map(str::to_owned)
    }

    /// Put the sound of a video on a track below it; the two move together.
    fn bring_sound(&mut self, id: &str) -> String {
        let link = new_id()[..12].to_owned();
        self.clip_mut(id)["link"] = json!(link);
        let clip = self.clip(id).clone();
        let (start, length) = (whole(&clip, "start"), whole(&clip, "length"));
        let home = self
            .home("sound", start, length)
            .unwrap_or_else(|| self.new_track("sound", ""));
        let mut heard = clip["source"].clone();
        heard["kind"] = json!(heard_kind(&heard));
        let other = new_id()[..12].to_owned();
        let mut below = json!({"id": other, "track": home, "start": start, "length": length, "from": whole(&clip, "from"), "source": heard, "link": link});
        if speed(&clip) != 1.0 {
            below["speed"] = clip["speed"].clone();
        }
        for name in ["curve", "pitch"] {
            if !clip[name].is_null() {
                below[name] = clip[name].clone();
            }
        }
        self.clips_mut().push(below);
        other
    }

    /// Give a clip another source and keep all else: its place, its looks and, as far as the
    /// source goes, its length. What was being made, or was a whole recording, takes the
    /// length of the new one; the lines of a dialogue after it move along.
    fn give(&mut self, id: &str, mut source: Value) -> Result<()> {
        let old = self.clip(id).clone();
        let kind = track_kind(&source).context("This cannot be shown")?;
        ensure!(
            track_kind(&old["source"]) == Some(kind),
            "Clip {id} is on a {} track, and this belongs on a {kind} track",
            track_kind(&old["source"]).unwrap_or("different")
        );
        let sound = source["kind"] == "video" && source["sound"] == true;
        if sound {
            source.as_object_mut().unwrap().remove("sound");
        }
        let pending = old["source"]["kind"] == "pending";
        let batch = old["source"]["batch"].clone();
        if !batch.is_null() {
            source["batch"] = batch.clone();
        }
        let mut clip = old.clone();
        clip["source"] = source;
        let whole_length = total(&clip);
        let reach = |from: u64| {
            whole_length.map(|total| (total.saturating_sub(from) as f64 / speed(&old)) as u64)
        };
        let mut from = whole(&old, "from");
        if reach(from).is_some_and(|left| left < SHORTEST) || whole_length.is_none() {
            from = 0;
        }
        let was = whole(&old, "length");
        let entire = if pending {
            matches!(old["source"]["of"].as_str(), Some("speech" | "music"))
        } else {
            kind == "sound"
                && total(&old).is_some_and(|total| {
                    (total as f64 / speed(&old)) as u64 <= whole(&old, "from") + was + NEAR
                })
        };
        // Models round the length each in their own way. A hair slower fills the place; a hair
        // shorter would show black before the next clip.
        let slower = reach(from)
            .filter(|left| kind == "picture" && *left < was && was - *left <= was / 50)
            .map(|_| {
                let left = whole_length.unwrap_or(0).saturating_sub(from);
                (left as f64 / was as f64 * 1e6).floor() / 1e6
            });
        if let Some(slower) = slower {
            clip["speed"] = json!(slower);
        }
        let length = match reach(from) {
            _ if slower.is_some() => was,
            Some(left) if entire => left,
            Some(left) => was.min(left),
            None => was,
        };
        ensure!(length >= SHORTEST, "This is too short to be shown");
        clip["from"] = json!(from);
        clip["length"] = json!(length);
        // A video that is made plays its own sound, as one that a person adds does.
        if sound && pending {
            clip["own"] = json!(true);
        } else if !sound {
            clip.as_object_mut().unwrap().remove("own");
        }
        fit_fades(&mut clip);
        *self.clip_mut(id) = clip;
        let by = length as i64 - was as i64;
        let mut shifted = Vec::new();
        if by != 0 && !batch.is_null() && kind == "sound" {
            let stop = end(&old);
            for next in self.clips_mut().iter_mut().filter(|next| {
                next["track"] == old["track"]
                    && next["source"]["batch"] == batch
                    && whole(next, "start") + NEAR >= stop
            }) {
                next["start"] = json!((whole(next, "start") as i64 + by).max(0));
                shifted.extend(next["id"].as_str().map(str::to_owned));
            }
        }
        // The sound of the video that was there gives way to that of the new one.
        let own: Vec<String> = self
            .clips()
            .iter()
            .filter(|other| {
                other["id"] != id
                    && !old["link"].is_null()
                    && other["link"] == old["link"]
                    && other["source"]["kind"] == "audio"
                    && other["source"]["url"] == old["source"]["url"]
            })
            .filter_map(|other| other["id"].as_str().map(str::to_owned))
            .collect();
        if old["source"]["kind"] == "video" {
            for other in &own {
                if sound {
                    let mut heard = self.clip(id)["source"].clone();
                    heard["kind"] = json!("audio");
                    let below = self.clip_mut(other);
                    below["source"] = heard;
                    below["from"] = json!(from);
                    below["length"] = json!(length);
                    if let Some(slower) = slower {
                        below["speed"] = json!(slower);
                    }
                    fit_fades(below);
                } else {
                    self.clips_mut().retain(|clip| clip["id"] != other.as_str());
                }
            }
        }
        // Longer than there is room: it goes on a track of its own rather than over another.
        let touched: Vec<String> = std::iter::once(id.to_owned())
            .chain(own)
            .chain(shifted)
            .collect();
        for id in touched {
            let Some(clip) = self.clips().iter().find(|clip| clip["id"] == id.as_str()) else {
                continue;
            };
            if self.clear(std::slice::from_ref(&id)).is_err() {
                let (start, length) = (whole(clip, "start"), whole(clip, "length"));
                let kind = track_kind(&clip["source"]).unwrap_or("sound");
                let home = self
                    .home(kind, start, length)
                    .unwrap_or_else(|| self.new_track(kind, ""));
                self.clip_mut(&id)["track"] = json!(home);
                self.settle(&id);
            }
        }
        Ok(())
    }

    fn swap(&mut self, op: &Value) -> Result<()> {
        let id = self.one("clips", &op["clip"])?;
        self.open_track(self.clip(&id)["track"].as_str().unwrap_or(""))?;
        let source = (self.resolve)(&op["source"])?;
        self.give(&id, source)?;
        self.name(op, vec![id])
    }

    /// Set the looks, the fades and the words of a clip.
    fn dress(&mut self, id: &str, op: &Map<String, Value>, known: &[&str]) -> Result<()> {
        let mut clip = self.clip(id).clone();
        let is_text = clip["source"]["kind"] == "text";
        let seen = track_kind(&clip["source"]) != Some("sound");
        let mut op = op.clone();
        if seen && !known.contains(&"enter") {
            let was = op
                .get("enter")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_owned();
            if let Some((_, join)) = BEFORE.iter().find(|(name, _)| *name == was) {
                // What came over the clip before is a transition now; where there is none, a fade.
                let time = op.get("fadeIn").and_then(Value::as_f64).unwrap_or(0.5);
                if self.before(id).is_some() {
                    op.remove("enter");
                    op.remove("fadeIn");
                    op.insert("join".into(), json!({"id": join, "length": time}));
                } else {
                    op.insert("enter".into(), json!("fade"));
                    op.insert("fadeIn".into(), json!(time));
                }
            }
        }
        let mut moved = None;
        for (name, value) in &op {
            let name = name.as_str();
            if known.contains(&name) {
                continue;
            }
            if value.is_null() {
                clip.as_object_mut().unwrap().remove(name);
                if name == "mask"
                    && let Some(keys) = clip.get_mut("keys").and_then(Value::as_object_mut)
                {
                    keys.remove(name);
                }
                if name == "curve" {
                    pace(&mut clip, 1.0);
                }
                continue;
            }
            ensure!(
                name != "amount" || clip["source"]["kind"] == "effect",
                "Clip {id} has no 'amount': only effects do"
            );
            if name == "speed" {
                ensure!(
                    total(&clip).is_some(),
                    "Clip {id} has no speed: only songs, sounds and videos do"
                );
            }
            if let Some((_, low, high)) = LOOKS.iter().find(|(field, ..)| *field == name) {
                let number = value
                    .as_f64()
                    .filter(|value| value >= low && value <= high)
                    .with_context(|| format!("'{name}' is a number from {low} to {high}"))?;
                if name == "speed" {
                    clip.as_object_mut().unwrap().remove("curve");
                    pace(&mut clip, number);
                    continue;
                }
                clip[name] = json!(number);
            } else if is_text
                && matches!(name, "enter" | "leave")
                && WRITES.iter().any(|way| value == way)
            {
                clip[name] = value.clone();
            } else if let Some((_, words)) = CHOICES.iter().find(|(field, _)| *field == name) {
                ensure!(
                    value.as_str().is_some_and(|value| words.contains(&value)),
                    "'{name}' is one of {}",
                    words.join(", ")
                );
                clip[name] = value.clone();
            } else if name == "curve" {
                ensure!(
                    total(&clip).is_some(),
                    "Clip {id} has no speed: only songs, sounds and videos do"
                );
                let (curve, mean) = project_pace::curve(value)?;
                clip[name] = curve;
                pace(&mut clip, mean);
            } else if name == "beats" {
                ensure!(
                    total(&clip).is_some(),
                    "Clip {id} has no beats: only songs, sounds and videos do"
                );
                // They are told in seconds of the film and kept as places of the source.
                let run = Pace::of(&clip);
                let mut beats = value
                    .as_array()
                    .filter(|list| list.len() <= 5000)
                    .context("'beats' is a list of seconds of the film")?
                    .iter()
                    .map(|time| {
                        let at = time.as_f64()? * RATE - whole(&clip, "start") as f64;
                        Some((whole(&clip, "from") as f64 + run.source_at(at)).max(0.0) as u64)
                    })
                    .collect::<Option<Vec<_>>>()
                    .context("'beats' is a list of seconds of the film")?;
                beats.sort_unstable();
                beats.dedup();
                clip[name] = json!(beats);
            } else if name == "join" {
                ensure!(
                    track_kind(&clip["source"]) == Some("picture"),
                    "Only clips on a picture track have a transition"
                );
                let (id, time) = named(value, "join", &JOINS, 0.5)?;
                clip[name] = json!({"id": id, "length": samples(time)});
            } else if name == "loop" && seen {
                let (id, time) = named(value, "loop", &LOOPS, 1.0)?;
                clip[name] = json!({"id": id, "length": samples(time)});
            } else if matches!(name, "fadeIn" | "fadeOut" | "soundIn" | "soundOut") {
                let time = value
                    .as_f64()
                    .filter(|time| (0.0..=600.0).contains(time))
                    .with_context(|| format!("'{name}' is a number of seconds"))?;
                clip[name] = json!(samples(time));
            } else if name == "mask" {
                clip[name] = mask(value)?;
                // Another mask is not moved by the keys of the one before.
                if let Some(keys) = clip.get_mut("keys").and_then(Value::as_object_mut) {
                    keys.remove("mask");
                }
            } else if name == "filter" && seen {
                clip[name] = filter(value)?;
            } else if name == "chroma"
                && matches!(
                    clip["source"]["kind"].as_str(),
                    Some("video" | "image" | "code" | "compound")
                )
            {
                clip[name] = chroma(value)?;
            } else if name == "beat" && clip["source"]["kind"] == "effect" {
                ensure!(
                    MOVING.iter().any(|id| clip["source"]["id"] == *id),
                    "Only {} move to the beat",
                    MOVING.join(", ")
                );
                clip["source"]["beat"] = json!(value == true);
            } else if matches!(name, "behind" | "flipX" | "flipY" | "off" | "pitch") {
                clip[name] = json!(value == true);
            } else if name == "crop" {
                let sides = value.as_array().filter(|sides| {
                    sides.len() == 4
                        && sides.iter().all(|side| {
                            side.as_f64()
                                .is_some_and(|side| (0.0..0.95).contains(&side))
                        })
                });
                ensure!(
                    sides.is_some(),
                    "'crop' is four parts of the picture: left, top, right, bottom"
                );
                clip[name] = value.clone();
            } else if name == "keys" {
                clip[name] = json!({});
                moved = Some(value.clone());
            } else if is_text
                && matches!(name, "text" | "style" | "align" | "look")
                && (name != "look" || value.is_object())
            {
                let words: &[&str] = match name {
                    "style" => &STYLES,
                    "align" => &["left", "center", "right"],
                    _ => &[],
                };
                ensure!(
                    words.is_empty() || value.as_str().is_some_and(|value| words.contains(&value)),
                    "'{name}' is one of {}",
                    words.join(", ")
                );
                ensure!(
                    name == "look" || value.as_str().is_some_and(|text| text.len() <= 4000),
                    "'{name}' is a text"
                );
                if name == "text" {
                    // The times of the words belong to the words that were there.
                    clip["source"].as_object_mut().unwrap().remove("words");
                }
                clip["source"][name] = value.clone();
            } else if name == "code" && clip["source"]["kind"] == "code" {
                clip["source"]["code"] = code(value)?;
            } else {
                bail!("A clip of {} has no '{name}'", clip["source"]["kind"]);
            }
        }
        // After the mask, whose place its keys change.
        if let Some(moved) = moved {
            clip["keys"] = keys(&moved, &clip["mask"])?;
        }
        if seen {
            for (time, way) in [("fadeIn", "enter"), ("fadeOut", "leave")] {
                if whole(&clip, time) > 0 && clip[way].is_null() {
                    clip[way] = json!("fade");
                } else if whole(&clip, time) == 0 && op.contains_key(way) && !clip[way].is_null() {
                    clip[time] = json!(samples(0.5).min(whole(&clip, "length") / 2));
                }
            }
        }
        fit_fades(&mut clip);
        *self.clip_mut(id) = clip;
        Ok(())
    }

    /// The clip that ends where this one begins, on the same track.
    fn before(&self, id: &str) -> Option<&Value> {
        let clip = self.clip(id);
        self.clips()
            .iter()
            .find(|other| other["track"] == clip["track"] && end(other) == whole(clip, "start"))
    }

    /// A transition is only where two clips meet, and no longer than they allow.
    fn tidy(&mut self) {
        let joined: Vec<String> = self
            .clips()
            .iter()
            .filter(|clip| !clip["join"].is_null())
            .filter_map(|clip| clip["id"].as_str().map(str::to_owned))
            .collect();
        for id in joined {
            let room = self.before(&id).map_or(0, |before| {
                whole(before, "length")
                    .min(whole(self.clip(&id), "length"))
                    .min(LONGEST_JOIN)
            });
            let length = whole(&self.clip(&id)["join"], "length").min(room);
            if length >= SHORTEST {
                self.clip_mut(&id)["join"]["length"] = json!(length);
            } else {
                self.clip_mut(&id).as_object_mut().unwrap().remove("join");
                self.done.notes.push(format!(
                    "Clip {id} has no transition: it does not follow another clip without a gap"
                ));
            }
        }
    }

    fn place(&mut self, op: &Value) -> Result<()> {
        let wanted = &op["source"];
        let mut source = (self.resolve)(wanted)?;
        let kind = track_kind(&source).context(
            "'source' needs a kind: song, stem, audio, video, image, theme, effect, text or code",
        )?;
        if source["kind"] == "theme" {
            let themes = &crate::client::THEMES;
            ensure!(
                themes.iter().any(|id| source["id"] == *id),
                "A theme is one of {}",
                themes.join(", ")
            );
        }
        if kind == "effect" {
            ensure!(
                EFFECTS.iter().any(|id| source["id"] == *id),
                "An effect is one of {}",
                EFFECTS.join(", ")
            );
        }
        if source["kind"] == "code" {
            source["code"] = code(&source["code"])?;
        }
        let end_of_all = json!("end");
        let start = self.time(if op["start"].is_null() {
            &end_of_all
        } else {
            &op["start"]
        })?;
        let from = op["from"].as_f64().map_or(0, samples);
        let speed = op["speed"]
            .as_f64()
            .unwrap_or(1.0)
            .clamp(project_pace::SPEEDS.0, project_pace::SPEEDS.1);
        let left = source["length"]
            .as_u64()
            .map(|total| (total.saturating_sub(from) as f64 / speed) as u64);
        ensure!(
            left != Some(0),
            "The source ends before {} s",
            seconds(from)
        );
        let given = op["length"].as_f64().map(samples);
        let mut length = given.or(left).unwrap_or(5 * RATE as u64);
        if let Some(left) = left.filter(|left| *left < length) {
            if length - left > NEAR {
                self.done.notes.push(format!(
                    "The source has only {} s left after {} s, so the clip is that long",
                    seconds(left),
                    seconds(from)
                ));
            }
            length = left;
        }
        // Beside another clip, where there is room for it.
        let beside = match op["track"].as_str().and_then(|to| to.strip_prefix("with:")) {
            Some(clip) => {
                let clip = self.one("clips", &json!(clip))?;
                Some(self.clip(&clip)["track"].as_str().unwrap().to_owned())
            }
            None => None,
        };
        let track = if op["track"].is_null() || op["track"] == "new" || beside.is_some() {
            // Clips that will follow this one ask for `room` for all of them.
            let room = op["room"].as_f64().map_or(length, samples).max(length);
            let free = if op["track"] == "new" {
                None
            } else {
                beside
                    .filter(|id| self.track(id)["locked"] != true && self.free(id, start, length))
                    .or_else(|| self.home(kind, start, room))
            };
            free.unwrap_or_else(|| self.new_track(kind, op["track_name"].as_str().unwrap_or("")))
        } else {
            let id = self.one("tracks", &op["track"])?;
            self.open_track(&id)?;
            ensure!(
                self.track(&id)["kind"] == kind,
                "{} belongs on a {kind} track, and {id} is a {} track",
                source["kind"],
                self.track(&id)["kind"]
            );
            id
        };
        let id = op["id"]
            .as_str()
            .map_or_else(|| new_id()[..12].to_owned(), str::to_owned);
        ensure!(
            (4..=40).contains(&id.len())
                && id.bytes().all(|byte| byte.is_ascii_alphanumeric())
                && !self.clips().iter().any(|clip| clip["id"] == id.as_str()),
            "'{id}' cannot be the id of a new clip"
        );
        let mut made = vec![id.clone()];
        let sound = source["kind"] == "video" && source["sound"] == true && op["silent"] != true;
        source.as_object_mut().unwrap().remove("sound");
        let mut clip = json!({"id": id, "track": track, "start": start, "length": length, "from": from, "source": source});
        if speed != 1.0 {
            clip["speed"] = json!(speed);
        }
        self.clips_mut().push(clip);
        self.settle(&id);
        self.clear(&made)?;
        self.dress(
            &id,
            op.as_object().unwrap(),
            &[
                "op",
                "id",
                "room",
                "source",
                "start",
                "length",
                "from",
                "speed",
                "track",
                "track_name",
                "as",
                "silent",
            ],
        )?;
        if sound {
            let other = self.bring_sound(&id);
            self.clear(std::slice::from_ref(&other))?;
            made.push(other);
        }
        self.name(op, made)
    }

    fn split(&mut self, op: &Value) -> Result<()> {
        let at = self.time(&op["at"])?;
        let ids = self.chosen(op)?;
        let (mut right, mut links) = (Vec::new(), HashMap::new());
        for id in &ids {
            let clip = self.clip(id).clone();
            let (start, stop) = (whole(&clip, "start"), end(&clip));
            if at < start + SHORTEST || at + SHORTEST > stop {
                // Of a video and its sound, one may end earlier.
                if ids.len() > 1 {
                    continue;
                }
                bail!(
                    "Clip {id} lies from {} to {} s; {} s is not inside it",
                    seconds(start),
                    seconds(stop),
                    seconds(at)
                );
            }
            let done = at - start;
            let mut second = clip.clone();
            let other = new_id()[..12].to_owned();
            second["id"] = json!(other);
            second["start"] = json!(at);
            let run = Pace::of(&clip);
            run.cut(&mut second, done as i64, (stop - start) as i64);
            for name in ["fadeIn", "enter", "soundIn", "join"] {
                second.as_object_mut().unwrap().remove(name);
            }
            if let Some(link) = clip["link"].as_str() {
                let link = links
                    .entry(link.to_owned())
                    .or_insert_with(|| new_id()[..12].to_owned());
                second["link"] = json!(link);
            }
            shift_keys(&mut second, -(done as i64));
            let first = self.clip_mut(id);
            run.cut(first, 0, done as i64);
            for name in ["fadeOut", "leave", "soundOut"] {
                first.as_object_mut().unwrap().remove(name);
            }
            fit_fades(first);
            fit_fades(&mut second);
            self.clips_mut().push(second);
            right.push(other);
        }
        ensure!(
            !right.is_empty(),
            "None of these clips lies under {} s",
            seconds(at)
        );
        self.name(op, right)
    }

    fn shift(&mut self, op: &Value) -> Result<()> {
        let ids = self.chosen(op)?;
        let lead = ids[0].clone();
        let first = whole(self.clip(&lead), "start");
        let to = match (&op["to"], op["by"].as_f64()) {
            (Value::Null, Some(by)) => {
                let to = first as f64 + by * RATE;
                ensure!(to >= -(NEAR as f64), "The clip would begin before the film");
                to.max(0.0).round() as u64
            }
            (Value::Null, None) if !op["track"].is_null() => first,
            (to, _) => self.time(to)?,
        };
        let by = to as i64 - first as i64;
        for id in &ids {
            let start = whole(self.clip(id), "start") as i64 + by;
            ensure!(start >= 0, "Clip {id} would begin before the film");
            self.clip_mut(id)["start"] = json!(start);
        }
        if !op["track"].is_null() {
            let kind = self.track(self.clip(&lead)["track"].as_str().unwrap())["kind"].clone();
            let track = if op["track"] == "new" {
                self.new_track(kind.as_str().unwrap(), "")
            } else {
                self.one("tracks", &op["track"])?
            };
            self.open_track(&track)?;
            ensure!(
                self.track(&track)["kind"] == kind,
                "Clip {lead} belongs on a {} track",
                kind.as_str().unwrap_or("")
            );
            self.clip_mut(&lead)["track"] = json!(track);
        }
        if ids.len() == 1 {
            self.settle(&lead);
        }
        self.clear(&ids)
    }

    fn trim(&mut self, op: &Value) -> Result<()> {
        ensure!(
            !op["start"].is_null() || !op["end"].is_null(),
            "Say the new 'start' or 'end' of the clip"
        );
        let ids = self.chosen(op)?;
        let (from, to) = (whole(self.clip(&ids[0]), "start"), end(self.clip(&ids[0])));
        let start = if op["start"].is_null() {
            from
        } else {
            self.time(&op["start"])?
        };
        let stop = if op["end"].is_null() {
            to
        } else {
            self.time(&op["end"])?
        };
        ensure!(
            stop >= start + SHORTEST,
            "A clip lasts at least {} s",
            seconds(SHORTEST)
        );
        for id in &ids {
            let mut clip = self.clip(id).clone();
            // Only edges that lie together move together.
            let new_start = if whole(&clip, "start") == from {
                start
            } else {
                whole(&clip, "start")
            };
            let new_end = if end(&clip) == to { stop } else { end(&clip) };
            if new_end < new_start + SHORTEST {
                continue;
            }
            let moved = new_start as i64 - whole(&clip, "start") as i64;
            if let Some(total) = total(&clip) {
                let run = Pace::of(&clip);
                let place =
                    whole(&clip, "from") as i64 + run.source_at(moved as f64).round() as i64;
                ensure!(
                    place >= -(NEAR as i64),
                    "The source of clip {id} begins at {} s of the film; it cannot start earlier",
                    seconds(
                        whole(&clip, "start").saturating_sub(
                            (-run.played_at(-(whole(&clip, "from") as f64))) as u64
                        )
                    )
                );
                let last = (whole(&clip, "start") as f64
                    + run.played_at(total.saturating_sub(whole(&clip, "from")) as f64))
                    as u64;
                ensure!(
                    new_end <= last + NEAR,
                    "The source of clip {id} ends at {} s of the film; it cannot last longer",
                    seconds(last)
                );
                let was = whole(&clip, "start") as i64;
                run.cut(&mut clip, moved, new_end.min(last) as i64 - was);
            } else {
                clip["length"] = json!(new_end - new_start);
            }
            clip["start"] = json!(new_start);
            shift_keys(&mut clip, -moved);
            fit_fades(&mut clip);
            *self.clip_mut(id) = clip;
        }
        if op["ripple"] == true {
            // What follows keeps its distance to the new end, and the clip its start.
            let (cut_front, by) = (start as i64 - from as i64, stop as i64 - to as i64);
            let tracks: Vec<Value> = ids
                .iter()
                .map(|id| self.clip(id)["track"].clone())
                .collect();
            for clip in self.clips_mut() {
                let own = ids.iter().any(|id| clip["id"] == id.as_str());
                let at = whole(clip, "start") as i64;
                if own && at == start as i64 {
                    clip["start"] = json!(at - cut_front);
                } else if !own && tracks.contains(&clip["track"]) && at >= to as i64 {
                    clip["start"] = json!(at + by - cut_front);
                }
            }
        } else if ids.len() == 1 {
            self.settle(&ids[0]);
        }
        self.clear(&ids)
    }

    fn remove(&mut self, op: &Value) -> Result<()> {
        let ids = self.chosen(op)?;
        let gone: Vec<Value> = ids.iter().map(|id| self.clip(id).clone()).collect();
        self.clips_mut()
            .retain(|clip| !ids.iter().any(|id| clip["id"] == id.as_str()));
        if op["ripple"] == true {
            for clip in self.clips_mut() {
                let by: u64 = gone
                    .iter()
                    .filter(|other| {
                        other["track"] == clip["track"]
                            && whole(other, "start") < whole(clip, "start")
                    })
                    .map(|other| whole(other, "length"))
                    .sum();
                clip["start"] = json!(whole(clip, "start") - by);
            }
        }
        Ok(())
    }

    /// Open (or, with a negative length, close) room on every open track, or those named.
    fn gap(&mut self, op: &Value) -> Result<()> {
        let at = self.time(&op["at"])?;
        let by = op["length"]
            .as_f64()
            .filter(|by| by.abs() <= 36_000.0 && *by != 0.0)
            .context(
                "'length' is the number of seconds to open, or to close when it is negative",
            )?;
        let by = (by * RATE).round() as i64;
        let tracks: Vec<String> = if op["tracks"].is_null() {
            self.tracks()
                .iter()
                .filter(|track| track["locked"] != true)
                .filter_map(|track| track["id"].as_str().map(str::to_owned))
                .collect()
        } else {
            self.find("tracks", &op["tracks"])?
        };
        let mut moved = Vec::new();
        for track in &tracks {
            self.open_track(track)?;
            for clip in self.clips_mut() {
                let start = whole(clip, "start");
                if clip["track"] == track.as_str() && start + NEAR >= at {
                    let to = start as i64 + by;
                    ensure!(
                        to >= 0,
                        "There is not so much room before {} s",
                        seconds(at)
                    );
                    clip["start"] = json!(to);
                    moved.push(clip["id"].as_str().unwrap().to_owned());
                }
            }
        }
        self.clear(&moved)
    }

    fn set_track(&mut self, op: &Value) -> Result<()> {
        if let Some(kind) = op["add"].as_str() {
            ensure!(
                matches!(kind, "text" | "effect" | "picture" | "sound"),
                "A track is for text, effect, picture or sound"
            );
            let id = self.new_track(kind, "");
            self.name(op, vec![id.clone()])?;
            return self.tune(&id, op);
        }
        let id = self.one("tracks", &op["track"])?;
        if op["remove"] == true {
            self.open_track(&id)?;
            let kind = self.track(&id)["kind"].clone();
            ensure!(
                kind == "text"
                    || kind == "effect"
                    || self
                        .tracks()
                        .iter()
                        .filter(|track| track["kind"] == kind)
                        .count()
                        > 1,
                "The last {} track stays",
                kind.as_str().unwrap_or("")
            );
            self.clips_mut().retain(|clip| clip["track"] != id.as_str());
            self.project["tracks"]
                .as_array_mut()
                .unwrap()
                .retain(|track| track["id"] != id.as_str());
            return Ok(());
        }
        self.tune(&id, op)
    }
    /// Put a track right above or below another one. What is seen stays above what is heard.
    fn order(&mut self, id: &str, op: &Value) -> Result<()> {
        for side in ["above", "below"] {
            if op[side].is_null() {
                continue;
            }
            let other = self.one("tracks", &op[side])?;
            ensure!(other != id, "A track cannot lie {side} itself");
            ensure!(
                (self.track(id)["kind"] == "sound") == (self.track(&other)["kind"] == "sound"),
                "Sound tracks lie below all others"
            );
            let tracks = self.project["tracks"].as_array_mut().unwrap();
            let from = tracks.iter().position(|track| track["id"] == id).unwrap();
            let track = tracks.remove(from);
            let at = tracks
                .iter()
                .position(|track| track["id"] == other.as_str())
                .unwrap();
            tracks.insert(at + usize::from(side == "below"), track);
        }
        Ok(())
    }
    fn tune(&mut self, id: &str, op: &Value) -> Result<()> {
        self.order(id, op)?;
        let (sound, picture) = (
            self.track(id)["kind"] == "sound",
            self.track(id)["kind"] == "picture",
        );
        let mut track = self.track(id).clone();
        for (name, value) in op.as_object().unwrap() {
            let range = match (name.as_str(), sound) {
                ("op" | "add" | "track" | "as" | "above" | "below", _) => continue,
                ("name", _) => {
                    let text = value.as_str().context("'name' is a text")?;
                    track["name"] = json!(text.chars().take(40).collect::<String>());
                    continue;
                }
                // On a track of pictures it is the sound of its videos.
                ("mute", _) if sound || picture => {
                    track[name] = json!(value == true);
                    continue;
                }
                ("solo", true) | ("hidden", false) => {
                    track[name] = json!(value == true);
                    continue;
                }
                ("eq", true) => {
                    let bands = value.as_array().filter(|bands| {
                        bands.len() == 3
                            && bands.iter().all(|band| {
                                band.as_f64()
                                    .is_some_and(|band| (-12.0..=12.0).contains(&band))
                            })
                    });
                    ensure!(
                        bands.is_some(),
                        "'eq' is three numbers of dB from -12 to 12: low, middle, high"
                    );
                    track["eq"] = value.clone();
                    continue;
                }
                ("volume", true) => 0.0..=4.0,
                ("pan", true) => -1.0..=1.0,
                ("squeeze" | "space", true) => 0.0..=1.0,
                _ => bail!("Track {id} has no '{name}'"),
            };
            let number = value
                .as_f64()
                .filter(|value| range.contains(value))
                .with_context(|| {
                    format!(
                        "'{name}' is a number from {} to {}",
                        range.start(),
                        range.end()
                    )
                })?;
            track[name] = json!(number);
        }
        let at = self
            .tracks()
            .iter()
            .position(|other| other["id"] == id)
            .unwrap();
        self.project["tracks"][at] = track;
        Ok(())
    }

    fn set_project(&mut self, op: &Value) -> Result<()> {
        for (name, value) in op.as_object().unwrap() {
            match name.as_str() {
                "op" => {}
                "shape" => {
                    let (_, width, height) = SHAPES
                        .iter()
                        .find(|(name, ..)| *value == **name)
                        .with_context(|| {
                            format!(
                                "'shape' is one of {}",
                                SHAPES.map(|(name, ..)| name).join(", ")
                            )
                        })?;
                    self.project["width"] = json!(width);
                    self.project["height"] = json!(height);
                }
                "name" => {
                    let text = value.as_str().context("'name' is a text")?;
                    self.project["name"] = json!(text.chars().take(80).collect::<String>());
                }
                "fps" => {
                    ensure!(
                        [24, 25, 30, 50, 60].iter().any(|fps| *value == json!(fps)),
                        "'fps' is one of 24, 25, 30, 50, 60"
                    );
                    self.project["fps"] = value.clone();
                }
                "volume" => {
                    ensure!(
                        value.as_f64().is_some_and(|v| (0.0..=4.0).contains(&v)),
                        "'volume' is a number from 0 to 4"
                    );
                    self.project["volume"] = value.clone();
                }
                "background" => {
                    ensure!(
                        value.is_null() || is_color(value),
                        "'background' is a color such as #101010"
                    );
                    self.project["background"] = value.clone();
                }
                "marks" => {
                    let mut marks = Vec::new();
                    for (i, mark) in value
                        .as_array()
                        .filter(|marks| marks.len() <= 1000)
                        .context("'marks' is a list of {time, name}")?
                        .iter()
                        .enumerate()
                    {
                        let at = self.time(&mark["time"])?;
                        let text: String = mark["name"]
                            .as_str()
                            .unwrap_or("")
                            .chars()
                            .take(200)
                            .collect();
                        let id = mark["id"]
                            .as_str()
                            .map_or_else(|| format!("mark-{at}-{i}"), str::to_owned);
                        marks.push(json!({"id": id, "time": at, "name": text}));
                    }
                    marks.sort_by_key(|mark| mark["time"].as_u64());
                    self.project["marks"] = json!(marks);
                }
                _ => bail!("A project has no '{name}'"),
            }
        }
        Ok(())
    }

    fn set(&mut self, op: &Value) -> Result<()> {
        // A look belongs to the clips named, not to the sound linked to them.
        let mut own = op.clone();
        own["alone"] = json!(
            ["speed", "curve", "pitch"]
                .iter()
                .all(|name| op.get(*name).is_none())
        );
        let ids = self.chosen(&own)?;
        for id in &ids {
            if !op["source"].is_null() {
                let mut source = (self.resolve)(&op["source"])?;
                ensure!(
                    track_kind(&source) == track_kind(&self.clip(id)["source"]),
                    "The new source belongs on another kind of track"
                );
                source.as_object_mut().unwrap().remove("sound");
                let clip = self.clip_mut(id);
                clip["source"] = source;
                clip["from"] = json!(0);
                if let Some(total) = total(clip) {
                    let left = (total as f64 / speed(clip)) as u64;
                    if left < whole(clip, "length") {
                        clip["length"] = json!(left);
                        self.done.notes.push(format!(
                            "The new source is shorter: clip {id} now lasts {} s",
                            seconds(left)
                        ));
                    }
                }
            }
            // A name can stand for a video and its sound: looks are for the picture of the two.
            let mut skipped = vec!["op", "clip", "clips", "source", "as", "alone"];
            if ids.len() > 1 && track_kind(&self.clip(id)["source"]) == Some("sound") {
                skipped.extend(PICTURE_ONLY);
            }
            self.dress(id, op.as_object().unwrap(), &skipped)?;
        }
        self.clear(&ids)
    }

    fn act(&mut self, op: &Value) -> Result<()> {
        ensure!(op.is_object(), "A change is an object with 'op'");
        match op["op"].as_str().unwrap_or("") {
            "place" => self.place(op),
            "swap" => self.swap(op),
            "split" => self.split(op),
            "move" => self.shift(op),
            "trim" => self.trim(op),
            "remove" => self.remove(op),
            "set" => self.set(op),
            "gap" => self.gap(op),
            "track" => self.set_track(op),
            "project" => self.set_project(op),
            "compound" => self.compound(op),
            "dissolve" => self.dissolve(op),
            "inside" => self.inside(op),
            other => bail!(
                "There is no change '{other}': use place, swap, split, move, trim, remove, set, gap, track, project, compound, dissolve or inside"
            ),
        }
    }
}

/// Something with a name and a time: `"wipe"`, or `{"id": "wipe", "length": 0.5}` in seconds.
fn named<'a>(value: &Value, what: &str, names: &[&'a str], usual: f64) -> Result<(&'a str, f64)> {
    let wanted = value.as_str().or_else(|| value["id"].as_str());
    let id = names
        .iter()
        .find(|name| Some(**name) == wanted)
        .with_context(|| format!("'{what}' is one of {}", names.join(", ")))?;
    let time = match value.get("length") {
        None | Some(Value::Null) => usual,
        Some(length) => length
            .as_f64()
            .filter(|time| (0.05..=600.0).contains(time))
            .with_context(|| format!("The length of '{what}' is a number of seconds"))?,
    };
    Ok((id, time))
}

fn code(value: &Value) -> Result<Value> {
    let text = value
        .as_str()
        .filter(|text| !text.trim().is_empty())
        .context("A code clip needs its program in 'code'")?;
    ensure!(
        text.len() <= CODE,
        "The program of a clip has at most {CODE} characters"
    );
    Ok(json!(text))
}

/// The part of a clip that is seen: `{"shape": "circle", "w": 0.6, "h": 0.6, "feather": 0.2}`.
/// `"teal"` or `{"id": "teal", "amount": 0.8}`.
fn filter(value: &Value) -> Result<Value> {
    let id = value.as_str().or_else(|| value["id"].as_str());
    ensure!(
        FILTERS.iter().any(|name| Some(*name) == id),
        "'filter' is one of {}",
        FILTERS.join(", ")
    );
    let amount = value.get("amount").filter(|amount| !amount.is_null());
    let amount = amount.map_or(Some(0.8), Value::as_f64);
    ensure!(
        amount.is_some_and(|amount| (0.0..=1.0).contains(&amount)),
        "The 'amount' of a filter is a number from 0 to 1"
    );
    Ok(json!({"id": id, "amount": amount}))
}

/// `"#00ff00"` or `{"color": "#00ff00", "strength": 0.4, "feather": 0.1, "shadow": 0}`: a color that is taken out.
fn chroma(value: &Value) -> Result<Value> {
    let color = if value.is_string() {
        value
    } else {
        &value["color"]
    };
    ensure!(
        is_color(color),
        "'chroma' needs the 'color' that is taken out, such as #00ff00"
    );
    let mut out = json!({"color": color, "strength": 0.4, "feather": 0.1, "shadow": 0});
    for (name, value) in value.as_object().into_iter().flatten() {
        if name == "color" {
            continue;
        }
        ensure!(!out[name].is_null(), "'chroma' has no '{name}'");
        ensure!(
            value
                .as_f64()
                .is_some_and(|value| (0.0..=1.0).contains(&value)),
            "'{name}' of 'chroma' is a number from 0 to 1"
        );
        out[name] = value.clone();
    }
    Ok(out)
}

fn mask(value: &Value) -> Result<Value> {
    let given = value
        .as_object()
        .context("'mask' is an object with a shape")?;
    let shape = value["shape"].as_str().unwrap_or("");
    ensure!(
        MASKS.contains(&shape),
        "The shape of a mask is one of {}",
        MASKS.join(", ")
    );
    let (wide, high) = match shape {
        "box" => (1.0, 0.6),
        "band" => (0.7, 0.4),
        "pen" => (1.0, 1.0),
        _ => (0.7, 0.7),
    };
    let mut out = json!({"shape": shape, "x": 0, "y": 0, "w": wide, "h": high, "angle": 0, "feather": 0, "round": 0, "invert": false});
    for (name, value) in given {
        let (low, high) = match name.as_str() {
            "shape" => continue,
            "invert" => {
                out["invert"] = json!(value == true);
                continue;
            }
            "points" if shape == "pen" => {
                out["points"] = value
                    .as_array()
                    .filter(|list| (3..=40).contains(&list.len()))
                    .filter(|list| {
                        list.iter().all(|point| {
                            point.as_array().is_some_and(|point| {
                                matches!(point.len(), 2 | 6)
                                    && point.iter().all(|value| {
                                        value.as_f64().is_some_and(|value| value.abs() <= 8.0)
                                    })
                            })
                        })
                    })
                    .map(|list| json!(list))
                    .context("'points' of a pen mask are 3 to 40 of [x, y] or [x, y, arm in x, y, arm out x, y], in parts of the clip's shorter side from its middle")?;
                continue;
            }
            "closed" if shape == "pen" => continue,
            "x" | "y" => (-4.0, 4.0),
            "w" | "h" => (0.02, 8.0),
            "angle" => (-3600.0, 3600.0),
            "feather" | "round" => (0.0, 1.0),
            _ => bail!("A mask has no '{name}'"),
        };
        ensure!(
            value
                .as_f64()
                .is_some_and(|value| (low..=high).contains(&value)),
            "'{name}' of a mask is a number from {low} to {high}"
        );
        out[name] = value.clone();
    }
    if shape == "pen" {
        ensure!(!out["points"].is_null(), "A pen mask needs its 'points'");
        out["closed"] = json!(true);
    }
    Ok(out)
}

pub(super) fn is_color(value: &Value) -> bool {
    value.as_str().is_some_and(|text| {
        text.len() == 7 && text.starts_with('#') && text[1..].bytes().all(|b| b.is_ascii_hexdigit())
    })
}

/// `{"scale": [[0, 1], [2.5, 1.2]]}` with seconds after the start of the clip; a third part says
/// how the value goes on from there. The value of a key of `mask` has what differs from `shape`,
/// the mask of the clip.
fn keys(value: &Value, shape: &Value) -> Result<Value> {
    let mut out = Map::new();
    for (name, list) in value
        .as_object()
        .context("'keys' has a list of [seconds, value] for each name")?
    {
        let masks = name == "mask";
        ensure!(
            !masks || shape.is_object(),
            "'mask' can change over time when the clip has a mask"
        );
        let (_, low, high) = LOOKS
            .iter()
            .find(|(field, ..)| field == name && name != "speed" || masks && *field == "opacity")
            .with_context(|| format!("'{name}' cannot change over time"))?;
        let mut row = Vec::new();
        for key in list
            .as_array()
            .filter(|list| !list.is_empty() && list.len() <= 2000)
            .with_context(|| format!("The keys of '{name}' are a list of [seconds, value]"))?
        {
            let place = if masks { Some(0.0) } else { key[1].as_f64() };
            let (time, value) = key[0]
                .as_f64()
                .zip(place)
                .filter(|(time, value)| {
                    (0.0..=36_000.0).contains(time) && value >= low && value <= high
                })
                .with_context(|| {
                    format!(
                        "A key of '{name}' is [seconds, value] with a value from {low} to {high}"
                    )
                })?;
            let mut made = json!([samples(time), value]);
            if masks {
                let mut whole = shape.clone();
                for (part, value) in key[1]
                    .as_object()
                    .context("A key of 'mask' is [seconds, {x, y, w, h, angle, feather, round}]")?
                {
                    ensure!(
                        !matches!(part.as_str(), "shape" | "invert" | "closed"),
                        "'{part}' of a mask cannot change over time"
                    );
                    whole[part] = value.clone();
                }
                made[1] = mask(&whole)?;
                let parts = made[1].as_object_mut().unwrap();
                parts.retain(|part, _| !matches!(part.as_str(), "shape" | "invert" | "closed"));
            }
            if !key[2].is_null() {
                ensure!(
                    EASES.iter().any(|ease| key[2] == *ease),
                    "The third part of a key of '{name}' is one of {}",
                    EASES.join(", ")
                );
                made.as_array_mut().unwrap().push(key[2].clone());
            }
            row.push(made);
        }
        row.sort_by_key(|key| key[0].as_u64());
        row.dedup_by_key(|key| key[0].as_u64());
        out.insert(name.clone(), json!(row));
    }
    Ok(Value::Object(out))
}

/// Make the changes to `project`, all or none; the error says which one could not be made.
pub(super) fn run(project: &mut Value, ops: &Value, resolve: Resolve) -> Result<Done> {
    let list = ops
        .as_array()
        .filter(|list| !list.is_empty() && list.len() <= MOST)
        .with_context(|| format!("'ops' is a list of 1 to {MOST} changes"))?;
    let mut next = project.clone();
    let mut desk = Desk {
        project: &mut next,
        resolve,
        done: Done::default(),
    };
    for (index, op) in list.iter().enumerate() {
        if let Err(error) = desk.act(op) {
            bail!(
                "Change {} ({}): {error:#}. Nothing was changed",
                index + 1,
                op["op"].as_str().unwrap_or("?")
            );
        }
    }
    desk.tidy();
    let done = desk.done;
    *project = next;
    Ok(done)
}

/// Put what was made where it is wanted: in the clip it was made for, and in every part of it
/// that was cut off while it was being made.
pub(super) fn deliver(project: &mut Value, clip: &str, source: &Value) -> Result<()> {
    let group = &source["group"];
    let waiting: Vec<String> = project["clips"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|other| {
            other["id"] == clip
                || other["source"]["kind"] == "pending" && other["source"]["group"] == *group
        })
        .filter_map(|other| other["id"].as_str().map(str::to_owned))
        .collect();
    let mut desk = Desk {
        project,
        resolve: &|_| bail!("Not found"),
        done: Done::default(),
    };
    for id in waiting {
        desk.give(&id, source.clone())?;
    }
    Ok(())
}

/// What makes `to` out of `from`, as a patch; null when nothing differs.
pub(super) fn diff(from: &Value, to: &Value) -> Value {
    let mut patch = json!({});
    for field in super::projects::FIELDS {
        if from[field] != to[field] {
            patch["set"][field] = to[field].clone();
        }
    }
    let none = Vec::new();
    for name in ["tracks", "clips"] {
        let (old, new) = (
            from[name].as_array().unwrap_or(&none),
            to[name].as_array().unwrap_or(&none),
        );
        let before: HashMap<&str, &Value> = old
            .iter()
            .filter_map(|item| Some((item["id"].as_str()?, item)))
            .collect();
        let after: BTreeSet<&str> = new.iter().filter_map(|item| item["id"].as_str()).collect();
        for item in new {
            let id = item["id"].as_str().unwrap_or("");
            if before.get(id).is_none_or(|old| *old != item) {
                patch[name][id] = item.clone();
            }
        }
        for id in before.keys().filter(|id| !after.contains(*id)) {
            patch[name][*id] = Value::Null;
        }
    }
    let order = |project: &Value| -> Vec<Value> {
        project["tracks"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|track| track["id"].clone())
            .collect()
    };
    if order(from) != order(to) {
        patch["order"] = json!(order(to));
    }
    if patch == json!({}) {
        Value::Null
    } else {
        patch
    }
}

/// A clip in few words: times in seconds, and only what is not as usual.
pub(super) fn row(clip: &Value) -> Value {
    let mut out = json!({"id": clip["id"], "start": seconds(whole(clip, "start")), "end": seconds(end(clip))});
    let source = &clip["source"];
    out["kind"] = source["kind"].clone();
    match source["kind"].as_str().unwrap_or("") {
        "text" => {
            out["text"] = source["text"].clone();
            out["style"] = source["style"].clone();
        }
        "theme" => out["theme"] = source["id"].clone(),
        "effect" => {
            out["effect"] = source["id"].clone();
            out["beat"] = source["beat"].clone();
        }
        "code" => {
            out["name"] = source["name"].clone();
            out["code"] = json!(format!(
                "{} characters",
                source["code"].as_str().unwrap_or("").len()
            ));
        }
        "stem" => out["stem"] = source["stem"].clone(),
        "pending" => {
            out["of"] = source["of"].clone();
            out["name"] = source["name"].clone();
        }
        "compound" | "compoundsound" => {
            out["name"] = source["name"].clone();
            out["inside"] = outline(source)["tracks"].clone();
        }
        _ => out["name"] = source["name"].clone(),
    }
    if whole(clip, "from") > 0 {
        out["from"] = json!(seconds(whole(clip, "from")));
    }
    for name in ["fadeIn", "fadeOut", "soundIn", "soundOut"] {
        if whole(clip, name) > 0 {
            out[name] = json!(seconds(whole(clip, name)));
        }
    }
    for name in ["join", "loop"] {
        if !clip[name].is_null() {
            out[name] =
                json!({"id": clip[name]["id"], "length": seconds(whole(&clip[name], "length"))});
        }
    }
    if !clip["curve"].is_null() {
        out["curve"] = project_pace::name_of(clip);
    }
    if let Some(beats) = clip["beats"].as_array() {
        let (run, from) = (Pace::of(clip), whole(clip, "from") as f64);
        let seen: Vec<_> = beats
            .iter()
            .filter_map(Value::as_f64)
            .map(|beat| run.played_at(beat - from))
            .filter(|at| *at >= 0.0 && *at <= whole(clip, "length") as f64)
            .map(|at| seconds(whole(clip, "start") + at as u64))
            .collect();
        out["beats"] = json!(seen);
    }
    for name in LOOKS.iter().map(|(name, ..)| *name).chain([
        "fit", "enter", "leave", "own", "group", "behind", "crop", "link", "mask", "filter",
        "chroma", "blend", "flipX", "flipY", "off", "pitch",
    ]) {
        let usual = matches!(
            name,
            "volume" | "scale" | "opacity" | "bright" | "contrast" | "color" | "speed"
        ) && clip[name].as_f64() == Some(1.0)
            || matches!(
                name,
                "x" | "y"
                    | "angle"
                    | "warmth"
                    | "tint"
                    | "highlights"
                    | "shadows"
                    | "sharpen"
                    | "grain"
                    | "faded"
                    | "vignette"
            ) && clip[name].as_f64() == Some(0.0)
            || clip[name] == false
            || name == "blend" && clip[name] == "normal";
        if !clip[name].is_null() && !usual {
            out[name] = clip[name].clone();
        }
    }
    if let Some(keys) = clip["keys"].as_object() {
        for (name, list) in keys {
            out["keys"][name] = list
                .as_array()
                .into_iter()
                .flatten()
                .map(|key| {
                    let mut shown = key.clone();
                    shown[0] = json!(key[0].as_i64().unwrap_or(0) as f64 / RATE);
                    shown
                })
                .collect();
        }
    }
    out.as_object_mut()
        .unwrap()
        .retain(|_, value| !value.is_null());
    out
}

/// The whole project for an agent: its tracks from the topmost, each with its clips in order.
pub(super) fn outline(project: &Value) -> Value {
    let none = Vec::new();
    let clips = project["clips"].as_array().unwrap_or(&none);
    let length = clips.iter().map(end).max().unwrap_or(0);
    let mut notes = Vec::new();
    let mut shown: Vec<(u64, u64)> = Vec::new();
    let tracks: Vec<Value> = project["tracks"]
        .as_array()
        .unwrap_or(&none)
        .iter()
        .map(|track| {
            let mut own: Vec<&Value> = clips
                .iter()
                .filter(|clip| clip["track"] == track["id"])
                .collect();
            own.sort_by_key(|clip| whole(clip, "start"));
            if track["kind"] == "picture" && track["hidden"] != true {
                shown.extend(
                    own.iter()
                        .filter(|clip| clip["off"] != true)
                        .map(|clip| (whole(clip, "start"), end(clip))),
                );
            }
            let mut out = track.clone();
            out.as_object_mut().unwrap().retain(|name, value| {
                matches!(name.as_str(), "id" | "kind")
                    || !(value.is_null()
                        || *value == false
                        || *value == ""
                        || (name == "volume" && value.as_f64() == Some(1.0))
                        || (name == "pan" && value.as_f64() == Some(0.0)))
            });
            out["clips"] = own.into_iter().map(row).collect();
            out
        })
        .collect();
    // Where nothing is seen the film is black: said, because no list of clips shows it.
    shown.sort_unstable();
    let mut at = 0;
    if !shown.is_empty() {
        for (start, stop) in shown.into_iter().chain([(length, length)]) {
            if start > at + NEAR {
                notes.push(format!(
                    "No picture from {} to {} s",
                    seconds(at),
                    seconds(start)
                ));
            }
            at = at.max(stop);
        }
    }
    let mut out = json!({"name": project["name"], "width": project["width"], "height": project["height"], "fps": project["fps"],
        "volume": project["volume"], "length": seconds(length), "tracks": tracks, "notes": notes});
    if project["background"].is_string() {
        out["background"] = project["background"].clone();
    }
    if let Some(marks) = project["marks"]
        .as_array()
        .filter(|marks| !marks.is_empty())
    {
        out["marks"] = marks
            .iter()
            .map(|mark| json!({"id": mark["id"], "time": seconds(whole(mark, "time")), "name": mark["name"]}))
            .collect();
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn resolve(source: &Value) -> Result<Value> {
        let mut source = source.clone();
        if source["kind"] == "video" {
            source["length"] = json!(480_000);
            source["sound"] = json!(true);
        }
        Ok(source)
    }
    fn start() -> Value {
        json!({"version": 1, "name": "", "width": 1920, "height": 1080, "fps": 30, "volume": 1,
            "tracks": [{"id": "pic", "kind": "picture"}, {"id": "snd", "kind": "sound"}], "clips": []})
    }
    fn film() -> (Value, Done) {
        let mut project = start();
        let done = run(&mut project, &json!([
            {"op": "place", "source": {"kind": "video", "name": "a"}, "start": 0, "length": 4, "as": "a"},
            {"op": "place", "source": {"kind": "video", "name": "b"}, "start": "after:$a", "length": 4, "as": "b"},
            {"op": "place", "source": {"kind": "text", "text": "Hello"}, "start": 1, "length": 2, "y": 0.3, "as": "t"},
        ]), &resolve).unwrap();
        (project, done)
    }
    fn spans(project: &Value, track: &str) -> Vec<(f64, f64, f64)> {
        let mut found: Vec<_> = project["clips"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|clip| clip["track"] == track)
            .map(|clip| {
                (
                    seconds(whole(clip, "start")),
                    seconds(end(clip)),
                    seconds(whole(clip, "from")),
                )
            })
            .collect();
        found.sort_by(|a, b| a.0.total_cmp(&b.0));
        found
    }

    fn wish(of: &str, group: &str) -> Value {
        json!({"kind": "pending", "of": of, "name": group, "group": group, "batch": "one"})
    }
    fn made(kind: &str, group: &str, length: f64) -> Value {
        json!({"kind": kind, "url": format!("/{group}"), "name": group, "group": group, "length": samples(length)})
    }

    #[test]
    fn a_clip_gets_a_speed_that_changes_and_keeps_its_moments() {
        let mut project = start();
        run(&mut project, &json!([
            {"op": "place", "id": "sea1", "source": {"kind": "video", "name": "a"}, "start": 0, "from": 1, "length": 8, "silent": true},
            {"op": "set", "clip": "sea1", "curve": "hero", "pitch": true},
        ]), &resolve).unwrap();
        let clip = project["clips"][0].clone();
        assert!(
            (Pace::of(&clip).source_at(whole(&clip, "length") as f64) - 8.0 * RATE).abs() < 2.0
        );
        assert_eq!(project_pace::name_of(&clip), "hero");
        assert_eq!(clip["pitch"], true);
        let mut cut = project.clone();
        run(
            &mut cut,
            &json!([{"op": "split", "clip": "sea1", "at": 2}]),
            &resolve,
        )
        .unwrap();
        let second = &cut["clips"][1];
        let there = 48000.0 + Pace::of(&clip).source_at(96000.0);
        assert!((whole(second, "from") as f64 - there).abs() < 2.0);
        run(
            &mut project,
            &json!([{"op": "set", "clip": "sea", "speed": 50}]),
            &resolve,
        )
        .unwrap();
        assert!(project["clips"][0]["curve"].is_null());
        assert_eq!(whole(&project["clips"][0], "length"), samples(0.16));
        // Beats and a mask drawn by its points.
        run(&mut project, &json!([
            {"op": "set", "clip": "sea1", "speed": 2, "beats": [1.5, 0.5, 99], "mask": {"shape": "pen", "points": [[0, -0.4], [0.4, 0.4, 0.1, 0, -0.1, 0], [-0.4, 0.4]]}},
        ]), &resolve).unwrap();
        let view = outline(&project);
        assert_eq!(view["tracks"][0]["clips"][0]["beats"], json!([0.5, 1.5]));
        assert_eq!(project["clips"][0]["mask"]["closed"], true);
        assert_eq!(
            project["clips"][0]["mask"]["points"][1]
                .as_array()
                .unwrap()
                .len(),
            6
        );
        let few =
            json!([{"op": "set", "clip": "sea1", "mask": {"shape": "pen", "points": [[0, 0]]}}]);
        assert!(run(&mut project, &few, &resolve).is_err());
    }

    #[test]
    fn what_is_made_takes_the_place_that_waited_for_it() {
        let mut project = start();
        run(&mut project, &json!([
            {"op": "place", "id": "one1", "source": wish("speech", "a"), "start": 1, "length": 3, "track": "snd", "volume": 0.5},
            {"op": "place", "id": "two2", "source": wish("speech", "b"), "start": "after:one1", "length": 3, "track": "with:one1"},
            {"op": "place", "id": "far3", "source": {"kind": "video", "name": "x"}, "start": 9, "length": 4, "silent": true},
            {"op": "place", "source": {"kind": "audio", "name": "y", "length": 960_000}, "start": 8, "length": 5, "track": "snd"},
        ]), &resolve).unwrap();
        // Shorter than was thought: the next line moves up.
        deliver(&mut project, "one1", &made("audio", "a", 2.0)).unwrap();
        assert_eq!(
            spans(&project, "snd"),
            [(1.0, 3.0, 0.0), (3.0, 6.0, 0.0), (8.0, 13.0, 0.0)]
        );
        let clip = &project["clips"][0];
        assert_eq!(
            (&clip["volume"], &clip["source"]["kind"]),
            (&json!(0.5), &json!("audio"))
        );
        // Made again and longer: what no longer fits before the next clip gets a track of its own.
        deliver(&mut project, "one1", &made("audio", "a", 4.5)).unwrap();
        assert_eq!(spans(&project, "snd"), [(1.0, 5.5, 0.0), (8.0, 13.0, 0.0)]);
        let two = project["clips"]
            .as_array()
            .unwrap()
            .iter()
            .find(|clip| clip["id"] == "two2")
            .unwrap();
        assert_ne!(two["track"], "snd");
        assert_eq!(whole(two, "start"), samples(5.5));
        // A take of another model is a few frames shorter: it still reaches the next clip.
        run(&mut project, &json!([
            {"op": "place", "id": "near", "source": wish("video", "n"), "start": 20, "length": 5.063, "track": "pic"},
        ]), &resolve).unwrap();
        let mut take = made("video", "n", 5.042);
        take["sound"] = json!(true);
        deliver(&mut project, "near", &take).unwrap();
        let clips = project["clips"].as_array().unwrap();
        for clip in clips.iter().filter(|clip| clip["source"]["group"] == "n") {
            assert_eq!(whole(clip, "length"), samples(5.063));
            assert!(speed(clip) > 0.99 && speed(clip) < 1.0);
            assert!(samples(5.063) as f64 * speed(clip) <= samples(5.042) as f64);
        }
        run(
            &mut project,
            &json!([{"op": "remove", "clip": "near"}]),
            &resolve,
        )
        .unwrap();
        // A video cut in two while it was made is there in both halves, and each plays its sound.
        run(&mut project, &json!([
            {"op": "place", "id": "film", "source": wish("video", "v"), "start": 0, "length": 5, "track": "pic"},
            {"op": "split", "clip": "film", "at": 2},
        ]), &resolve).unwrap();
        let mut video = made("video", "v", 4.0);
        video["sound"] = json!(true);
        deliver(&mut project, "film", &video).unwrap();
        assert_eq!(
            spans(&project, "pic")[..2],
            [(0.0, 2.0, 0.0), (2.0, 4.0, 2.0)]
        );
        let heard = project["clips"].as_array().unwrap().iter();
        assert_eq!(
            heard
                .filter(|clip| clip["source"]["url"] == "/v" && clip["own"] == true)
                .count(),
            2
        );
        // Gone in the meantime: nothing changes.
        let before = project.clone();
        deliver(&mut project, "nobody", &made("audio", "zz", 1.0)).unwrap();
        assert_eq!(project, before);
    }

    #[test]
    fn a_clip_is_given_another_source_in_its_place() {
        let (mut project, done) = film();
        let a = &done.made["a"][0];
        run(&mut project, &json!([{"op": "set", "clip": a, "scale": 1.5}, {"op": "swap", "clip": a, "source": {"kind": "image", "url": "/i", "name": "i"}}]), &|source| Ok(source.clone())).unwrap();
        let clip = &project["clips"][0];
        assert_eq!(
            (&clip["scale"], &clip["source"]["kind"]),
            (&json!(1.5), &json!("image"))
        );
        assert_eq!(
            spans(&project, "snd"),
            [(4.0, 8.0, 0.0)],
            "the sound of the video went with it"
        );
        let error = run(&mut project, &json!([{"op": "swap", "clip": a, "source": {"kind": "audio", "url": "/s", "length": 9000}}]), &|source| Ok(source.clone()))
            .unwrap_err();
        assert!(error.to_string().contains("picture track"), "{error}");
    }

    #[test]
    fn a_film_is_built_and_cut_in_one_request() {
        let (mut project, done) = film();
        assert_eq!(done.made["a"].len(), 2, "a video brings its sound");
        assert_eq!(spans(&project, "pic"), [(0.0, 4.0, 0.0), (4.0, 8.0, 0.0)]);
        assert_eq!(spans(&project, "snd"), [(0.0, 4.0, 0.0), (4.0, 8.0, 0.0)]);
        let a = &done.made["a"][0];
        // Cut a, take the middle out, and what follows moves up with its sound.
        let done = run(&mut project, &json!([
            {"op": "split", "clip": a, "at": 1, "as": "rest"},
            {"op": "split", "clip": "$rest", "at": 2, "as": "tail"},
            {"op": "remove", "clip": "$rest", "ripple": true},
            {"op": "set", "clip": "$tail", "join": {"id": "wipe", "length": 0.5}, "keys": {"scale": [[0, 1], [1, 1.2]]}},
        ]), &resolve).unwrap();
        assert_eq!(done.made["tail"].len(), 2);
        for track in ["pic", "snd"] {
            assert_eq!(
                spans(&project, track),
                [(0.0, 1.0, 0.0), (1.0, 3.0, 2.0), (3.0, 7.0, 0.0)]
            );
        }
        let view = outline(&project);
        assert_eq!(view["length"], 7.0);
        assert_eq!(view["tracks"][0]["clips"][0]["text"], "Hello");
        assert_eq!(
            view["tracks"][1]["clips"][1]["join"],
            json!({"id": "wipe", "length": 0.5})
        );
        assert_eq!(
            view["tracks"][1]["clips"][1]["keys"]["scale"],
            json!([[0.0, 1.0], [1.0, 1.2]])
        );
    }

    #[test]
    fn a_transition_is_where_two_clips_meet() {
        let (mut project, done) = film();
        let (a, b) = (&done.made["a"][0], &done.made["b"][0]);
        let shown = |project: &Value, id: &String| {
            let view = outline(project);
            view["tracks"][1]["clips"]
                .as_array()
                .unwrap()
                .iter()
                .find(|clip| clip["id"] == id.as_str())
                .unwrap()
                .clone()
        };
        let mut change =
            |ops: Value| run(&mut project, &ops, &resolve).map(|done| (project.clone(), done));
        // By its name alone it takes half a second; it is never longer than the clips.
        let (now, _) = change(json!([{"op": "set", "clip": b, "join": "circle"}])).unwrap();
        assert_eq!(
            shown(&now, b)["join"],
            json!({"id": "circle", "length": 0.5})
        );
        let (now, _) =
            change(json!([{"op": "set", "clip": b, "join": {"id": "near", "length": 30}}]))
                .unwrap();
        assert_eq!(shown(&now, b)["join"]["length"], 4.0);
        // The words of before mean the same: over the clip before, or a fade where there is none.
        let (now, _) = change(json!([{"op": "set", "clip": b, "enter": "slide", "fadeIn": 1}, {"op": "set", "clip": a, "enter": "dissolve", "fadeIn": 1}])).unwrap();
        assert_eq!(
            shown(&now, b)["join"],
            json!({"id": "cover", "length": 1.0})
        );
        assert!(shown(&now, b)["fadeIn"].is_null());
        assert_eq!(shown(&now, a)["enter"], "fade");
        assert_eq!(shown(&now, a)["fadeIn"], 1.0);
        // Apart from the other there is none, and it is said.
        let (now, done) = change(json!([{"op": "move", "clip": b, "by": 2}])).unwrap();
        assert!(shown(&now, b)["join"].is_null());
        assert!(done.notes[0].contains("no transition"), "{:?}", done.notes);
        let (now, _) = change(
            json!([{"op": "set", "clip": b, "leave": "pop", "loop": {"id": "float", "length": 2}}]),
        )
        .unwrap();
        assert_eq!(shown(&now, b)["fadeOut"], 0.5);
        assert_eq!(
            shown(&now, b)["loop"],
            json!({"id": "float", "length": 2.0})
        );
        assert!(
            change(json!([{"op": "set", "clip": b, "join": "swirl"}]))
                .unwrap_err()
                .to_string()
                .contains("one of dissolve")
        );
    }

    #[test]
    fn tracks_lie_in_any_order_and_effects_and_masks_are_checked() {
        let mut project = start();
        let ops = json!([
            {"op": "place", "source": {"kind": "theme", "id": "ocean"}, "start": 0, "length": 8, "as": "sea"},
            {"op": "place", "source": {"kind": "text", "text": "Hi"}, "start": 0, "length": 4},
            {"op": "place", "source": {"kind": "effect", "id": "blur"}, "start": 1, "length": 3, "amount": 0.4, "mask": {"shape": "circle", "invert": true}, "as": "fx"},
            {"op": "track", "add": "picture", "name": "Over", "as": "over"},
            {"op": "set", "clip": "$sea", "blend": "screen", "flipX": true},
        ]);
        run(&mut project, &ops, &resolve).unwrap();
        let kinds = |project: &Value| -> Vec<String> {
            let tracks = project["tracks"].as_array().unwrap().iter();
            tracks
                .map(|track| track["kind"].as_str().unwrap().to_owned())
                .collect()
        };
        assert_eq!(
            kinds(&project),
            ["text", "effect", "picture", "picture", "sound"]
        );
        let (text, over) = (
            project["tracks"][0]["id"].clone(),
            project["tracks"][2]["id"].clone(),
        );
        run(
            &mut project,
            &json!([{"op": "track", "track": over, "above": text}]),
            &resolve,
        )
        .unwrap();
        assert_eq!(
            kinds(&project),
            ["picture", "text", "effect", "picture", "sound"]
        );
        assert_eq!(project["tracks"][0]["name"], "Over");
        let effect = &outline(&project)["tracks"][2]["clips"][0];
        assert_eq!(
            (&effect["effect"], &effect["amount"]),
            (&json!("blur"), &json!(0.4))
        );
        assert_eq!(
            (&effect["mask"]["w"], &effect["mask"]["invert"]),
            (&json!(0.7), &json!(true))
        );
        let before = project.clone();
        for (op, why) in [
            (
                json!({"op": "track", "track": "snd", "above": text}),
                "Sound tracks lie below",
            ),
            (
                json!({"op": "place", "source": {"kind": "effect", "id": "none"}}),
                "An effect is one of",
            ),
            (
                json!({"op": "place", "source": {"kind": "effect", "id": "blur"}, "beat": true}),
                "Only shake",
            ),
            (
                json!({"op": "place", "source": {"kind": "theme", "id": "sun"}}),
                "A theme is one of",
            ),
            (
                json!({"op": "place", "source": {"kind": "theme", "id": "ocean"}, "amount": 1}),
                "only effects do",
            ),
            (
                json!({"op": "place", "source": {"kind": "theme", "id": "ocean"}, "mask": {"shape": "cat"}}),
                "shape of a mask",
            ),
        ] {
            let error = run(&mut project, &json!([op]), &resolve).unwrap_err();
            assert!(format!("{error:#}").contains(why), "{error:#}");
            assert_eq!(project, before);
        }
    }
    #[test]
    fn colors_filters_and_a_mask_that_moves_are_checked() {
        let (mut project, done) = film();
        let id = done.made["a"][0].clone();
        let mut set = |looks: Value| {
            let mut op = json!({"op": "set", "clip": id});
            op.as_object_mut()
                .unwrap()
                .extend(looks.as_object().unwrap().clone());
            run(&mut project, &json!([op]), &resolve).map(|_| {
                project["clips"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|clip| clip["id"] == id.as_str())
                    .unwrap()
                    .clone()
            })
        };
        let clip =
            set(json!({"warmth": 0.3, "vignette": -0.5, "filter": "teal", "chroma": "#00ff00"}))
                .unwrap();
        assert_eq!(clip["filter"], json!({"id": "teal", "amount": 0.8}));
        assert_eq!(clip["chroma"]["strength"], 0.4);
        let seen = row(&clip);
        assert_eq!(
            (&seen["warmth"], &seen["filter"]["id"]),
            (&json!(0.3), &json!("teal"))
        );
        for wrong in [
            json!({"warmth": 2}),
            json!({"filter": "sharp"}),
            json!({"filter": {"id": "teal", "amount": 3}}),
            json!({"chroma": "green"}),
            json!({"chroma": {"color": "#00ff00", "spill": 1}}),
            json!({"keys": {"mask": [[0, {"x": 0.1}]]}}),
        ] {
            assert!(set(wrong.clone()).is_err(), "{wrong}");
        }
        // A key of a mask holds all of it; what is not said is as the mask of the clip has it.
        let clip = set(json!({"mask": {"shape": "circle", "w": 0.5}, "keys": {"mask": [[0, {"x": -0.2}], [1, {"x": 0.2, "h": 1}, "line"]]}})).unwrap();
        assert_eq!(clip["keys"]["mask"][0][1]["w"], 0.5);
        assert_eq!(clip["keys"]["mask"][1][0], 48000);
        assert_eq!(clip["keys"]["mask"][1][2], "line");
        assert!(clip["keys"]["mask"][1][1]["shape"].is_null());
        assert!(set(json!({"keys": {"mask": [[0, {"shape": "box"}]]}})).is_err());
        let clip = set(json!({"mask": null})).unwrap();
        assert!(clip["mask"].is_null() && clip["keys"]["mask"].is_null());
        // The sound of the videos of a track is switched off with it.
        let tracks = project["tracks"].as_array().unwrap();
        let at = tracks
            .iter()
            .position(|track| track["kind"] == "picture")
            .unwrap();
        let op = json!([{"op": "track", "track": tracks[at]["id"], "mute": true}]);
        run(&mut project, &op, &resolve).unwrap();
        assert_eq!(project["tracks"][at]["mute"], true);
    }

    #[test]
    fn marks_eases_the_ground_and_clips_that_are_off() {
        let (mut project, done) = film();
        let b = json!(
            project["clips"]
                .as_array()
                .unwrap()
                .iter()
                .find(|clip| clip["source"]["kind"] != "text"
                    && track_kind(&clip["source"]) == Some("picture"))
                .unwrap()["id"]
        );
        assert!(!done.made.is_empty());
        run(&mut project, &json!([
            {"op": "project", "background": "#102030", "shape": "4:5", "marks": [{"time": 5, "name": "drop"}, {"time": 1}]},
            {"op": "set", "clip": b, "off": true, "keys": {"scale": [[0, 1, "hold"], [1, 2]]}},
        ]), &resolve).unwrap();
        let view = outline(&project);
        assert_eq!(view["background"], "#102030");
        assert_eq!(
            (&view["width"], &view["height"]),
            (&json!(1080), &json!(1350))
        );
        assert_eq!(
            (&view["marks"][0]["time"], &view["marks"][1]["name"]),
            (&json!(1.0), &json!("drop"))
        );
        let clip = project["clips"]
            .as_array()
            .unwrap()
            .iter()
            .find(|clip| clip["id"] == b)
            .unwrap();
        assert_eq!(clip["off"], true);
        assert_eq!(
            clip["keys"]["scale"],
            json!([[0, 1.0, "hold"], [48_000, 2.0]])
        );
        for (bad, why) in [
            (json!({"op": "project", "background": "red"}), "a color"),
            (
                json!({"op": "set", "clip": b, "keys": {"scale": [[0, 1, "bounce"]]}}),
                "is one of smooth",
            ),
        ] {
            let error = run(&mut project, &json!([bad]), &resolve).unwrap_err();
            assert!(format!("{error:#}").contains(why), "{error:#}");
        }
    }

    /// The page and this program know the same effects, masks and blends.
    #[test]
    fn the_page_has_the_same_effects() {
        let page = include_str!("../../../../web/project-effects.js");
        let line = |start: &str| {
            page.split(start)
                .nth(1)
                .unwrap()
                .split("];")
                .next()
                .unwrap()
        };
        let words = |text: &str| -> Vec<String> {
            text.split('"')
                .skip(1)
                .step_by(2)
                .map(str::to_owned)
                .collect()
        };
        assert_eq!(words(line("export const EFFECTS = [")), EFFECTS);
        assert_eq!(words(line("export const MASKS = [")), MASKS);
        let colors = include_str!("../../../../web/project-color.js");
        let list = colors.split("export const FILTERS = {").nth(1).unwrap();
        let list = list.split("\n};").next().unwrap();
        let names: Vec<_> = list
            .lines()
            .filter_map(|line| line.trim().split_once(": {"))
            .map(|(name, _)| name)
            .collect();
        assert_eq!(names, FILTERS);
        let list = colors.split("export const ADJUSTED = {").nth(1).unwrap();
        for part in list.split("};").next().unwrap().split("],") {
            let Some((name, limits)) = part.trim().split_once(": [") else {
                continue;
            };
            let limits: Vec<f64> = limits
                .trim_end_matches(&[']', ',', ' ', '\n'][..])
                .split(", ")
                .map(|value| value.parse().unwrap())
                .collect();
            let (_, low, high) = LOOKS.iter().find(|(field, ..)| *field == name).unwrap();
            assert!(*low <= limits[0] && *high >= limits[1], "{name}");
        }
        assert_eq!(words(line("export const BLENDS = [")), CHOICES[3].1);
        // The transitions stand in their groups, whose names have no quotes.
        let joins = include_str!("../../../../web/project-joins.js");
        let list = joins.split("export const JOINS = {").nth(1).unwrap();
        assert_eq!(words(list.split("};").next().unwrap()), JOINS);
        let model = include_str!("../../../../web/project-edit.js");
        assert!(model.contains(&format!("export const EASES = {:?};", EASES)));
        assert!(model.contains(&format!("export const MOVES = {:?};", MOVES)));
        assert!(model.contains(&format!("export const WRITES = {:?};", WRITES)));
        assert!(model.contains(&format!("export const LOOPS = {:?};", LOOPS)));
        for (name, width, height) in SHAPES {
            assert!(
                model.contains(&format!("\"{name}\": [{width}, {height}]")),
                "{name}"
            );
        }
    }

    #[test]
    fn what_cannot_be_done_says_why_and_changes_nothing() {
        let (mut project, done) = film();
        let (a, b) = (done.made["a"][0].clone(), done.made["b"][0].clone());
        let before = project.clone();
        for (op, says) in [
            (
                json!({"op": "move", "clip": a, "to": 3}),
                "next free place there for 4 s is 8 s",
            ),
            (
                json!({"op": "split", "clip": b, "at": 1}),
                "None of these clips",
            ),
            (json!({"op": "trim", "clip": b, "end": 60}), "ends at 14 s"),
            (
                json!({"op": "trim", "clip": b, "start": 1}),
                "begins at 4 s",
            ),
            (json!({"op": "set", "clip": a, "opacity": 3}), "from 0 to 1"),
            (
                json!({"op": "set", "clip": a, "sparkle": 3}),
                "no 'sparkle'",
            ),
            (json!({"op": "remove", "clip": "nope"}), "no clip nope"),
            (
                json!({"op": "place", "source": {"kind": "text", "text": "x"}, "track": "snd"}),
                "text track",
            ),
            (
                json!({"op": "place", "source": {"kind": "code"}}),
                "needs its program",
            ),
            (json!({"op": "wish"}), "There is no change 'wish'"),
        ] {
            let error = run(
                &mut project,
                &json!([{"op": "project", "name": "New"}, op]),
                &resolve,
            )
            .err()
            .unwrap()
            .to_string();
            assert!(
                error.contains(says) && error.starts_with("Change 2"),
                "{error}"
            );
        }
        assert_eq!(project, before);
        project["tracks"][1]["locked"] = json!(true);
        let id = project["tracks"][1]["id"].clone();
        assert!(
            run(
                &mut project,
                &json!([{"op": "remove", "clip": a}]),
                &resolve
            )
            .err()
            .unwrap()
            .to_string()
            .contains(&format!("Track {} is locked", id.as_str().unwrap()))
        );
    }

    #[test]
    fn rounded_seconds_meet_exactly() {
        let mut project = start();
        run(&mut project, &json!([
            {"op": "place", "source": {"kind": "theme", "id": "ocean"}, "start": 0, "length": 3.33337},
            {"op": "place", "source": {"kind": "theme", "id": "city"}, "start": 3.333, "length": 2, "track": "pic"},
        ]), &resolve).unwrap();
        let clips = project["clips"].as_array().unwrap();
        assert_eq!(end(&clips[0]), whole(&clips[1], "start"));
        assert_eq!(outline(&project)["notes"], json!([]));
        run(
            &mut project,
            &json!([{"op": "gap", "at": 3.333, "length": 2}]),
            &resolve,
        )
        .unwrap();
        assert_eq!(
            outline(&project)["notes"],
            json!(["No picture from 3.333 to 5.333 s"])
        );
        run(
            &mut project,
            &json!([{"op": "gap", "at": 5.333, "length": -2}]),
            &resolve,
        )
        .unwrap();
        assert_eq!(outline(&project)["notes"], json!([]));
    }

    #[test]
    fn a_patch_is_what_differs() {
        let (project, _) = film();
        assert_eq!(diff(&project, &project), Value::Null);
        let mut next = project.clone();
        let id = next["clips"][0]["id"].as_str().unwrap().to_owned();
        next["clips"].as_array_mut().unwrap().remove(0);
        next["name"] = json!("Film");
        let mut clips = json!({});
        clips[&id] = Value::Null;
        assert_eq!(
            diff(&project, &next),
            json!({"set": {"name": "Film"}, "clips": clips})
        );
    }
}
