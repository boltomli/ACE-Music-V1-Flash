//! Separating a library song into stems with an audio.cpp separation model.
use super::*;
use std::time::{Duration, Instant};

impl Client<'_> {
    fn stem_models(state: &Value) -> Vec<(String, Value)> {
        state["models"]
            .as_object()
            .map(|list| list.iter().map(|(k, v)| (k.clone(), v.clone())).collect())
            .unwrap_or_default()
    }

    pub(super) fn separate(&self) -> Result<()> {
        self.service.for_media(self.quiet)?;
        let key = self.song_id(self.required("song"))?;
        let route = format!("/api/sessions/{key}/stems");
        let mut state = self.get(&route)?;
        if self.args.get_flag("list") {
            let models = Self::stem_models(&state);
            let text = models
                .iter()
                .map(|(id, m)| {
                    let note = if m["available"] == true {
                        ""
                    } else {
                        "  (no installed engine build runs it)"
                    };
                    format!(
                        "{id}  {}  {}{note}",
                        string(&m["family"]),
                        string(&m["license"])
                    )
                })
                .collect::<Vec<_>>()
                .join("\n");
            let text = if text.is_empty() {
                "No separation model is installed. Install one in Setup or with src/tools/audiocpp/install.py --add htdemucs".to_owned()
            } else {
                text
            };
            return self.emit(&json!({"id": key, "models": state["models"]}), text);
        }
        if self.args.get_flag("cancel") {
            let reply = self.post(&format!("{route}/cancel"), json!({}))?;
            let text = if reply["cancelled"] == true {
                "Cancelling the separation"
            } else {
                "This song is not being separated"
            };
            return self.emit(&reply, text);
        }
        let model = self.option("model");
        let reuse = state["status"] == "complete"
            && !self.args.get_flag("again")
            && model.is_none_or(|m| state["model"] == m);
        if !reuse && state["status"] != "running" {
            let mut body = json!({});
            if let Some(model) = model {
                body["model"] = json!(model);
            }
            state = self.post(&route, body)?;
            self.say(format!(
                "Separating {} with {} ({})",
                short(&key),
                string(&state["model"]),
                string(&state["license"])
            ));
        }
        let started = Instant::now();
        let mut reported = 0;
        let mut last = Value::Null;
        while state["status"] == "running" {
            std::thread::sleep(Duration::from_millis(500));
            state = self.get(&route)?;
            let seconds = started.elapsed().as_secs();
            let progress = &state["progress"];
            // Progress goes to stderr: one JSON line per change with --json; as text, a line
            // every 5% or 10 s, so a separator with a hundred chunks does not fill the screen.
            let percent = |value: &Value| (value["fraction"].as_f64().unwrap_or(0.0) * 20.0) as u64;
            if progress["total"].is_u64()
                && progress["done"] != last["done"]
                && (self.json || percent(progress) > percent(&last) || seconds >= reported + 10)
            {
                last = progress.clone();
                if self.json {
                    self.say(json!({"progress": progress}));
                } else {
                    self.say(format!("  {}", progress_text(progress, seconds)));
                }
                reported = seconds;
            } else if self.interactive() && seconds >= reported + 10 {
                reported = seconds;
                self.say(format!("  still separating ({seconds} s)"));
            }
        }
        // A run that did not finish leaves the earlier stems and reports itself beside them.
        let outcome = if state["last_attempt"].is_object() && !reuse {
            state["last_attempt"].clone()
        } else {
            state.clone()
        };
        match string(&outcome["status"]) {
            "complete" => {}
            "cancelled" => bail!("The separation was cancelled"),
            _ => bail!(
                "{}",
                outcome["error"]
                    .as_str()
                    .unwrap_or("The separation did not finish")
            ),
        }
        let mut lines = Vec::new();
        if let Some(folder) = self.option("output") {
            let folder = Path::new(folder);
            fs::create_dir_all(folder)
                .with_context(|| format!("Cannot create {}", folder.display()))?;
            let format = self.option("format").unwrap_or("flac");
            for stem in state["stems"].as_array_mut().into_iter().flatten() {
                let name = string(&stem["name"]).to_owned();
                let path = folder.join(format!("{}-{name}.{format}", short(&key)));
                let mut file = fs::File::create(&path)
                    .with_context(|| format!("Cannot write {}", path.display()))?;
                let route = format!("{}.{format}", string(&stem["export"]));
                if let Err(error) = self.service.download(&route, &mut file) {
                    drop(file);
                    let _ = fs::remove_file(&path);
                    return Err(error);
                }
                stem["file"] = json!(path.to_string_lossy());
            }
        }
        for stem in state["stems"].as_array().into_iter().flatten() {
            let place = stem["file"].as_str().unwrap_or(string(&stem["url"]));
            lines.push(format!("{:<8} {place}", string(&stem["name"])));
        }
        let mut result = json!({
            "id": key,
            "model": state["model"],
            "family": state["family"],
            "license": state["license"],
            "seconds": state["seconds"],
            "duration": state["duration"],
            "scale": state["scale"],
            "stems": state["stems"],
            "sections": state["sections"],
        });
        if reuse {
            result["reused"] = json!(true);
        }
        self.emit(&result, lines.join("\n"))
    }
}

/// "chunk 7 of 24 (29%), 40 s": the chunks a separation has done, as its model counts them.
fn progress_text(progress: &Value, seconds: u64) -> String {
    let done = progress["done"].as_u64().unwrap_or(0);
    let total = progress["total"].as_u64().unwrap_or(1).max(1);
    let percent = progress["fraction"]
        .as_f64()
        .map_or(done * 100 / total, |f| (f * 100.0).round() as u64);
    format!("chunk {done} of {total} ({percent}%), {seconds} s")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn progress_reads_as_chunks_done() {
        let progress = json!({"done": 7, "total": 24, "fraction": 0.2917});
        assert_eq!(progress_text(&progress, 40), "chunk 7 of 24 (29%), 40 s");
        assert_eq!(
            progress_text(&json!({"done": 1, "total": 4}), 3),
            "chunk 1 of 4 (25%), 3 s"
        );
    }
}
