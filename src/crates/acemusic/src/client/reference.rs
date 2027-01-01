//! Clips of library songs that give new songs their voice or style.
use super::*;
use std::time::{Duration, Instant};

impl Client<'_> {
    /// Prepare a clip, or prepare it again from another place.
    pub(super) fn reference(&self) -> Result<()> {
        let kind = self.required("as");
        let start = self.args.get_one::<f64>("start").copied();
        if start.is_some_and(|value| !value.is_finite() || value < 0.0) {
            bail!("The start must be zero or more seconds");
        }
        let lyrics = self.lyrics(None, false)?;
        if kind == "style" && !lyrics.is_empty() {
            bail!("Only a voice needs the words it sings");
        }
        self.ensure()?;
        let song = self.reference_song(self.required("song"))?;
        let clip = self.prepare_reference(&song, kind, start, &lyrics)?;
        let mut result = json!({"id": song, "kind": kind});
        for (key, value) in clip.as_object().into_iter().flatten() {
            result[key] = value.clone();
        }
        let mut text = format!(
            "{} is ready as a {kind} reference ({} to {} s)",
            short(&song),
            clip["start"],
            clip["end"]
        );
        if let Some(words) = clip["lyrics"].as_str() {
            text += &format!("\nWords:\n{words}");
        }
        self.emit(&result, text)
    }

    /// `--voice` and `--style` of a new song. A song that has no clip yet gets one first.
    pub(super) fn add_references(&self, request: &mut Value) -> Result<()> {
        for kind in ["voice", "style"] {
            let given = self.args.try_get_one::<String>(kind).ok().flatten();
            let Some(given) = given.filter(|value| !value.is_empty()) else {
                continue;
            };
            if self.get("/api/info")?["model"]
                .as_str()
                .is_some_and(|model| model != "flash")
            {
                bail!("Voice and style references require Flash");
            }
            let song = self.reference_song(given)?;
            if !self.get(&format!("/api/sessions/{song}/reference"))?[kind].is_object() {
                self.prepare_reference(&song, kind, None, "")?;
            }
            request[kind] = json!(song);
            if kind == "style" {
                let way = self.required("style-as");
                request["style_slot"] = json!(way != "turn");
                request["style_turn"] = json!(way != "slot");
            }
        }
        Ok(())
    }

    fn reference_song(&self, given: &str) -> Result<String> {
        if Path::new(given).is_file() {
            return Ok(id(&self.service.upload(given)?)?.to_string());
        }
        self.song_id(given)
    }

    fn prepare_reference(
        &self,
        song: &str,
        kind: &str,
        start: Option<f64>,
        lyrics: &str,
    ) -> Result<Value> {
        let mut request = json!({"kind": kind});
        if let Some(start) = start {
            request["start"] = json!(start);
        }
        if kind == "voice" {
            self.prepare_vocal(song, lyrics.is_empty())?;
            if !lyrics.is_empty() {
                request["lyrics"] = json!(lyrics);
            }
        }
        self.say(format!("Preparing {} as a {kind} reference…", short(song)));
        let clips = self.post(&format!("/api/sessions/{song}/reference"), request)?;
        Ok(clips[kind].clone())
    }

    /// The vocal track of a song, and its words when `words` asks for them.
    fn prepare_vocal(&self, song: &str, words: bool) -> Result<()> {
        let route = format!("/api/sessions/{song}/stems");
        let vocal = |state: &Value| {
            state["stems"]
                .as_array()
                .into_iter()
                .flatten()
                .find(|stem| {
                    !stem["derived"].is_object()
                        && ["vocal", "singing", "lead"]
                            .iter()
                            .any(|name| string(&stem["name"]).starts_with(name))
                })
                .cloned()
        };
        let mut state = self.get(&route)?;
        if state["status"] == "running" || vocal(&state).is_none() {
            if state["status"] != "running" {
                let model = installed(&state["models"], "htdemucs").context(
                    "A voice needs a separation model. Install one in Setup or with src/tools/audiocpp/install.py --add htdemucs",
                )?;
                self.say(format!("Separating {} with {model}…", short(song)));
                self.post(&route, json!({"model": model}))?;
            }
            state = self.wait_for_stems(&route, |state| state["status"] == "running")?;
            if state["last_attempt"].is_object() || state["status"] != "complete" {
                let failed = if state["last_attempt"].is_object() {
                    &state["last_attempt"]
                } else {
                    &state
                };
                bail!(
                    "{}",
                    failed["error"]
                        .as_str()
                        .unwrap_or("The separation did not finish")
                );
            }
        }
        let vocal = vocal(&state).context("This song's stems have no vocal track")?;
        if !words || vocal["lyrics"] == true {
            return Ok(());
        }
        let model = installed(&state["tools"]["asr"], "qwen3-asr").context(
            "Give the words of the clip with --lyrics, or install a lyrics recognizer with src/tools/audiocpp/install.py --add qwen3-asr",
        )?;
        self.say(format!("Reading the words with {model}…"));
        self.post(
            &format!("{route}/{}/lyrics", string(&vocal["name"])),
            json!({"model": model}),
        )?;
        let state = self.wait_for_stems(&route, |state| state["job"]["status"] == "running")?;
        if state["job"]["status"] != "complete" {
            bail!(
                "{}",
                state["job"]["error"]
                    .as_str()
                    .unwrap_or("The lyrics were not read")
            );
        }
        Ok(())
    }

    pub(super) fn wait_for_stems(
        &self,
        route: &str,
        running: impl Fn(&Value) -> bool,
    ) -> Result<Value> {
        let started = Instant::now();
        let mut reported = 0;
        loop {
            let state = self.get(route)?;
            if !running(&state) {
                return Ok(state);
            }
            let seconds = started.elapsed().as_secs();
            if seconds >= reported + 10 {
                reported = seconds;
                self.say(format!("  still working ({seconds} s)"));
            }
            std::thread::sleep(Duration::from_millis(500));
        }
    }
}

/// The usual model when it is installed, else the first one a local engine build can run.
fn installed(models: &Value, usual: &str) -> Option<String> {
    let usable: Vec<_> = models
        .as_object()?
        .iter()
        .filter(|(_, model)| model["available"] == true)
        .map(|(id, _)| id.clone())
        .collect();
    usable
        .iter()
        .find(|id| *id == usual)
        .or(usable.first())
        .cloned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_usual_model_wins_over_other_usable_ones() {
        let models = json!({
            "bs-roformer": {"available": true}, "htdemucs": {"available": true},
            "mel-roformer": {"available": false},
        });
        assert_eq!(installed(&models, "htdemucs").as_deref(), Some("htdemucs"));
        assert_eq!(
            installed(&models, "mel-roformer").as_deref(),
            Some("bs-roformer")
        );
        assert_eq!(installed(&json!({"a": {"available": false}}), "a"), None);
        assert_eq!(installed(&Value::Null, "a"), None);
    }
}
