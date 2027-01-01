//! The assistant's tools for what is sung and played in a song: its stems, another voice, other
//! words, and what is written down of them. They run on the models of audio.cpp, one task at a
//! time for each song, as in the editor. A new voice becomes a new song, and the old one stays.
use super::{Desk, Done, Progress, library};
use crate::daemon::{agent::tool, archive::file_name, stems};
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use std::{thread, time::Duration};

pub(super) fn tools() -> Vec<Value> {
    let text = |about: &str| json!({"type": "string", "description": about});
    let song = text("Song id or exact title");
    let model = text("Id of an installed model for this. Usually left out");
    let pitch = json!({"type": "integer", "minimum": -24, "maximum": 24, "description": "Semitones up or down: 12 when a woman sings a man's part"});
    let title = text("Title of the new song");
    vec![
        tool(
            "separate_song",
            "Split a song into stems, such as vocals, drums, bass and other. They stay with the song, and a project can place them.",
            &["song"],
            json!({"song": song, "model": model}),
        ),
        tool(
            "change_voice",
            "Let the singer of another song sing a song, as a new song. Words and music stay.",
            &["song", "voice"],
            json!({"song": song, "voice": text("Song whose singer is to sing"), "pitch": pitch, "title": title, "model": model}),
        ),
        tool(
            "sing_words",
            "Let other words be sung on the melody of a song, as a new song. The music stays. Chinese words, and sounds such as oh or la; for others use replace_part.",
            &["song", "lyrics"],
            json!({"song": song, "lyrics": text("All words of the song, line for line, with about as many syllables as before"),
                "voice": text("Song whose singer is to sing; the song's own when left out"), "pitch": pitch, "title": title, "model": model}),
        ),
        tool(
            "transcribe_song",
            "Write down the words of a song with the second each line begins at, or the notes of a track as a MIDI file.",
            &["song"],
            json!({"song": song, "what": {"type": "string", "enum": ["words", "notes"], "default": "words"},
                "track": text("For notes: a stem of the song, or 'mix' for all of it. The vocals when left out"), "model": model}),
        ),
    ]
}

pub(super) fn has(name: &str) -> bool {
    tools().iter().any(|tool| tool["name"] == name)
}

pub(super) fn call(desk: &dyn Desk, name: &str, given: &Value) -> Result<Done> {
    let work = Work::on(desk, given)?;
    match name {
        "separate_song" => work.separate(given["model"].as_str().filter(|id| !id.is_empty())),
        "transcribe_song" if given["what"] == "notes" => work.notes(given),
        "transcribe_song" => work.words(given),
        _ => work.sing(name == "sing_words", given),
    }
}

/// What a kind of model does, for a computer that has none, and the ones that are taken first.
fn kind(kind: &str, track: &str) -> (&'static str, &'static [&'static str]) {
    match kind {
        "sep" => ("splits songs into stems", &["htdemucs"]),
        "svc" => ("changes the voice of a singer", &["soulx"]),
        "svs" => ("sings new words", &["soulx"]),
        "asr" => ("writes down what is sung", &["qwen3"]),
        _ => (
            "writes down notes",
            match track {
                "drums" => &["dettato", "muscriptor"],
                "mix" | "bass" | "other" => &["muscriptor", "dettato"],
                _ => &["rosvot", "muscriptor"],
            },
        ),
    }
}

/// The model for a task: the one that was asked for, or the usual one of those that can run.
fn chosen(all: &Value, what: &str, track: &str, wanted: &Value) -> Result<String> {
    let (does, usual) = kind(what, track);
    // The one the user chose with use_model comes before the usual ones.
    let saved = crate::daemon::saved_settings()["audio_tools"][what].take();
    let ready: Vec<(&String, &Value)> = all
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(_, model)| model["available"] == true)
        .collect();
    let first = |family: &&str| {
        let named = |(id, model): &&(&String, &Value)| {
            [Some(id.as_str()), model["family"].as_str()]
                .into_iter()
                .flatten()
                .any(|name| name.contains(*family))
        };
        ready.iter().find(named)
    };
    let known = || {
        let names: Vec<&str> = ready.iter().map(|(id, _)| id.as_str()).collect();
        names.join(", ")
    };
    ensure!(
        !ready.is_empty(),
        "No model here {does}. list_models shows whether one can be installed"
    );
    if let Some(wanted) = wanted.as_str().filter(|id| !id.is_empty()) {
        ensure!(
            ready.iter().any(|(id, _)| *id == wanted),
            "No model '{wanted}' here {does}. There is {}",
            known()
        );
        return Ok(wanted.into());
    }
    let quick = || ready.iter().find(|(_, model)| model["slow"] != true);
    let found = ready.iter().find(|(id, _)| saved == id.as_str());
    let found = found
        .or_else(|| usual.iter().find_map(first))
        .or_else(quick)
        .or(ready.first());
    Ok(found.context("No model")?.0.clone())
}

fn names(state: &Value) -> Vec<&Value> {
    let stems = state["stems"].as_array().into_iter().flatten();
    stems.map(|stem| &stem["name"]).collect()
}

/// The separated voice of a song. One that was made from it is another voice.
fn vocal(state: &Value) -> Result<String> {
    state["stems"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|stem| !stem["derived"].is_object())
        .filter_map(|stem| stem["name"].as_str())
        .find(|name| stems::is_voice(name))
        .map(String::from)
        .context("Nobody was found singing in this song")
}

/// The tracks of a new song: all stems as they were separated, with `voice` for `old`.
fn mix(state: &Value, old: &str, voice: &str) -> Vec<Value> {
    state["stems"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|stem| !stem["derived"].is_object())
        .map(|stem| {
            json!({"name": if stem["name"] == old { json!(voice) } else { stem["name"].clone() }})
        })
        .collect()
}

/// `1:05 words`, as a model reads the lines of a song in few letters.
fn line(line: &Value) -> String {
    let at = line["start"].as_f64().unwrap_or(0.0);
    format!(
        "{}:{:04.1} {}",
        (at / 60.0) as u64,
        at % 60.0,
        line["text"].as_str().unwrap_or_default()
    )
}

/// The work on one song of the library.
struct Work<'a> {
    desk: &'a dyn Desk,
    id: String,
    title: String,
}

impl<'a> Work<'a> {
    fn on(desk: &'a dyn Desk, given: &Value) -> Result<Self> {
        Self::song(desk, given["song"].as_str().unwrap_or_default())
    }

    fn song(desk: &'a dyn Desk, wanted: &str) -> Result<Self> {
        let (id, title) = library::song(desk, wanted)?;
        Ok(Self { desk, id, title })
    }

    fn ask(&self, method: &str, action: &str, data: &Value) -> Result<Value> {
        let reply = stems::route(self.desk.app(), method, &self.id, action, data)?;
        Ok(serde_json::from_slice(&reply.body)?)
    }

    /// Wait until nothing runs for this song. What was begun here ends when the user stops it.
    fn finished(&self, text: &str, ours: bool) -> Result<Value> {
        loop {
            let state = self.ask("GET", "stems", &Value::Null)?;
            let running = [&state, &state["job"]]
                .into_iter()
                .find(|task| task["status"] == "running");
            let Some(task) = running else {
                return Ok(state);
            };
            if self.desk.stopped() {
                ensure!(
                    ours,
                    "Stopped by the user before this began. Other work on this song goes on"
                );
                self.ask("POST", "stems/cancel", &json!({}))?;
                bail!("Stopped by the user. This work was ended and made nothing");
            }
            let part = task["progress"]["fraction"].as_f64();
            self.desk.progress(Progress {
                text: text.into(),
                done: (part.unwrap_or(0.0) * 1000.0) as u64,
                total: part.map_or(0, |_| 1000),
            });
            thread::sleep(Duration::from_millis(500));
        }
    }

    /// The song in stems, which are made when there are none, or none of the model asked for.
    fn separated(&self, model: Option<&str>) -> Result<Value> {
        let text = format!("Splitting {} into stems", self.title);
        let state = self.finished(&text, false)?;
        if state["status"] == "complete" && model.is_none_or(|model| state["model"] == model) {
            return Ok(state);
        }
        let model = chosen(&state["models"], "sep", "", &json!(model))?;
        self.ask("POST", "stems", &json!({"model": model}))?;
        let state = self.finished(&text, true)?;
        // A run that failed leaves the stems of the one before it.
        let failed = [&state["last_attempt"], &state]
            .into_iter()
            .find(|run| run["status"].is_string() && run["status"] != "complete");
        if let Some(run) = failed {
            bail!(
                "{} could not be split into stems: {}",
                self.title,
                run["error"].as_str().unwrap_or("it was cancelled")
            );
        }
        Ok(state)
    }

    /// Run a model on a track to its end.
    fn task(&self, action: &str, data: &Value, text: &str) -> Result<Value> {
        self.ask("POST", action, data)?;
        let state = self.finished(text, true)?;
        let job = &state["job"];
        ensure!(
            job["status"] == "complete",
            "{}",
            job["error"].as_str().unwrap_or("This was cancelled")
        );
        Ok(state)
    }

    fn separate(&self, model: Option<&str>) -> Result<Done> {
        let state = self.separated(model)?;
        let names = names(&state);
        Ok(Done {
            told: json!({"id": library::brief(&self.id), "title": self.title, "stems": names}),
            card: json!({"stems": {"song": self.id, "title": self.title, "names": names}}),
            picture: None,
        })
    }

    /// The words that are heard in a song, written down once.
    fn heard(&self, state: &Value, wanted: &Value) -> Result<Value> {
        let voice = vocal(state)?;
        let action = format!("stems/{voice}/lyrics");
        let known = state["stems"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|stem| stem["name"] == voice && stem["lyrics"] == true);
        if !known {
            let model = chosen(&state["tools"]["asr"], "asr", &voice, wanted)?;
            let text = format!("Writing down the words of {}", self.title);
            self.task(&action, &json!({"model": model}), &text)?;
        }
        self.ask("GET", &action, &Value::Null)
    }

    fn words(&self, given: &Value) -> Result<Done> {
        let heard = self.heard(&self.separated(None)?, &given["model"])?;
        let lines: Vec<String> = heard["lines"]
            .as_array()
            .into_iter()
            .flatten()
            .map(line)
            .collect();
        ensure!(!lines.is_empty(), "No words were heard in {}", self.title);
        Ok(Done {
            told: json!({"id": library::brief(&self.id), "language": heard["language"], "words": lines.join("\n")}),
            ..Done::default()
        })
    }

    fn notes(&self, given: &Value) -> Result<Done> {
        let track = given["track"].as_str().filter(|name| !name.is_empty());
        let (state, track) = if track == Some("mix") {
            (self.finished("", false)?, "mix".to_owned())
        } else {
            let state = self.separated(None)?;
            let track = track.map_or_else(|| vocal(&state), |name| Ok(name.to_owned()))?;
            let names = names(&state);
            ensure!(
                names.iter().any(|name| **name == track),
                "{} has no stem '{track}'. It has {}, and 'mix' is all of it",
                self.title,
                json!(names)
            );
            (state, track)
        };
        let model = chosen(&state["tools"]["midi"], "midi", &track, &given["model"])?;
        let action = format!("stems/{track}/notes");
        let text = format!("Writing down the notes of {}", self.title);
        self.task(&action, &json!({"model": model}), &text)?;
        let parts: Vec<Value> = self.ask("GET", &action, &Value::Null)?["parts"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|part| json!({"name": part["name"], "notes": part["notes"].as_array().map_or(0, Vec::len)}))
            .collect();
        let folder = self.desk.app().root.join(&self.id).join("notes");
        let file = self.desk.commands().keep(
            &format!("{} - {track}.mid", file_name(&self.title, &self.id[..8])),
            &std::fs::read(folder.join(format!("{track}.mid")))?,
        )?;
        let mut told = super::kept(&json!(file));
        told["track"] = json!(track);
        told["parts"] = json!(parts);
        Ok(Done {
            told,
            card: json!({"file": file}),
            picture: None,
        })
    }

    /// Another voice, or other words, over the music as it is.
    fn sing(&self, words: bool, given: &Value) -> Result<Done> {
        let mut wish = json!({});
        if words {
            let lyrics = given["lyrics"].as_str().unwrap_or_default().trim();
            ensure!(!lyrics.is_empty(), "'lyrics' is needed");
            wish["lyrics"] = json!(lyrics);
        }
        // Found before anything is split, which takes a while.
        let other = match given["voice"].as_str().filter(|name| !name.is_empty()) {
            Some(name) => Some(Self::song(self.desk, name)?),
            None => None,
        };
        let kind = if words { "svs" } else { "svc" };
        let state = self.finished("", false)?;
        wish["model"] = json!(chosen(&state["tools"][kind], kind, "", &given["model"])?);
        let state = self.separated(None)?;
        let track = vocal(&state)?;
        let singer = other.as_ref().unwrap_or(self);
        let theirs = match &other {
            Some(other) => other.separated(None)?,
            None => state.clone(),
        };
        wish["reference"] = json!({"song": singer.id, "track": vocal(&theirs)?});
        // To sing with a voice, a model has to know what it sings in its own song.
        if words && singer.lyrics()?.is_empty() {
            singer.heard(&theirs, &Value::Null)?;
        }
        if let Some(pitch) = given["pitch"].as_f64().filter(|pitch| *pitch != 0.0) {
            wish["pitch_shift"] = json!(pitch);
        }
        let action = format!("stems/{track}/{}", if words { "sing" } else { "convert" });
        let sung = self.task(&action, &wish, &format!("Singing {}", self.title))?;
        let voice = sung["job"]["output"].as_str().context("No voice")?;
        let title = match given["title"].as_str().map(str::trim) {
            Some(title) if !title.is_empty() => title.to_owned(),
            _ if singer.id == self.id => format!("{} (2)", self.title),
            _ => format!("{} ({})", self.title, singer.title),
        };
        let made = self.ask(
            "POST",
            "stems/save",
            &json!({"tracks": mix(&state, &track, voice), "title": title}),
        )?;
        let id = made["id"].as_str().context("No song")?;
        library::made(self.desk.app(), id, &Value::Null)
    }

    /// The words this song was made with, or that were written to it.
    fn lyrics(&self) -> Result<String> {
        let job = self.desk.app().store.lock().unwrap().get(&self.id)?;
        let lyrics = job.options["lyrics"].as_str().unwrap_or_default();
        Ok(lyrics.trim().to_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn models(list: &[(&str, bool)]) -> Value {
        let known = list.iter().map(|(id, available)| {
            (
                (*id).to_owned(),
                json!({"family": id.replace('-', "_"), "available": available, "slow": id.starts_with("slow")}),
            )
        });
        Value::Object(known.collect())
    }

    #[test]
    fn a_task_takes_the_usual_model_that_can_run() {
        let take = |list: &[(&str, bool)], kind: &str, track: &str, wanted: Value| {
            chosen(&models(list), kind, track, &wanted).map_err(|error| error.to_string())
        };
        let here = [
            ("a-roformer", true),
            ("htdemucs", true),
            ("slow-one", true),
            ("broken", false),
        ];
        assert_eq!(take(&here, "sep", "", json!(null)).unwrap(), "htdemucs");
        assert_eq!(
            take(&here, "sep", "", json!("a-roformer")).unwrap(),
            "a-roformer"
        );
        let told = take(&here, "sep", "", json!("broken")).unwrap_err();
        assert!(
            told.ends_with("There is a-roformer, htdemucs, slow-one"),
            "{told}"
        );
        assert_eq!(
            take(&[("slow-one", true), ("z", true)], "sep", "", json!(null)).unwrap(),
            "z"
        );
        let notes = [("dettato", true), ("muscriptor", true), ("rosvot", true)];
        for (track, model) in [
            ("vocals", "rosvot"),
            ("bass", "muscriptor"),
            ("drums", "dettato"),
        ] {
            assert_eq!(take(&notes, "midi", track, json!("")).unwrap(), model);
        }
        let told = take(&[("broken", false)], "svc", "", json!(null)).unwrap_err();
        assert!(told.contains("list_models"), "{told}");
    }

    #[test]
    fn a_new_voice_takes_the_place_of_the_old_one_and_of_no_other() {
        let state = json!({"stems": [{"name": "vocals"}, {"name": "drums"},
            {"name": "vocals-sung", "derived": {"from": "vocals"}}]});
        assert_eq!(vocal(&state).unwrap(), "vocals");
        assert_eq!(
            mix(&state, "vocals", "vocals-svc"),
            [json!({"name": "vocals-svc"}), json!({"name": "drums"})]
        );
        assert!(vocal(&json!({"stems": [{"name": "drums"}]})).is_err());
    }
}
