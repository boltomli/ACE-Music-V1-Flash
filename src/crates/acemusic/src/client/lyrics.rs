//! The lyrics of a library song with the time each line is sung.
use super::*;

impl Client<'_> {
    pub(super) fn timed_lyrics(&self) -> Result<()> {
        self.service.for_media(self.quiet)?;
        let key = self.song_id(self.required("song"))?;
        let route = format!("/api/sessions/{key}/timed-lyrics");
        let mut state = self.get(&route)?;
        let empty = |state: &Value| state["lines"].as_array().is_none_or(Vec::is_empty);
        let named = self.option("model").is_some() || self.option("language").is_some();
        if state["job"]["status"] == "running"
            || empty(&state)
            || named
            || self.args.get_flag("again")
        {
            if state["job"]["status"] != "running" {
                let mut body = json!({});
                for name in ["model", "language"] {
                    if let Some(value) = self.option(name) {
                        body[name] = json!(value);
                    }
                }
                state = self.post(&route, body)?;
                self.say(format!(
                    "Listening to {} with {}…",
                    short(&key),
                    string(&state["job"]["model"])
                ));
            }
            state = self.wait_for_stems(&route, |state| state["job"]["status"] == "running")?;
            if state["job"]["status"] != "complete" {
                bail!(
                    "{}",
                    state["job"]["error"]
                        .as_str()
                        .unwrap_or("The lyrics were not read")
                );
            }
        }
        if empty(&state) {
            bail!("None of these lyrics were heard in the song");
        }
        let lines = rows(&state["lines"])?;
        let estimated = lines
            .iter()
            .filter(|line| line["estimated"] == true)
            .count();
        self.say(format!(
            "{} of {} lines have a time, {estimated} of them estimated",
            lines.len(),
            state["sung"]
        ));
        let mut text = Vec::new();
        self.service.download(&format!("{route}.lrc"), &mut text)?;
        match self.option("output").filter(|output| *output != "-") {
            Some(output) => {
                let path = score::save(Path::new(output), &text)?;
                state["file"] = json!(path);
                self.emit(&state, path)
            }
            None => self.emit(&state, String::from_utf8(text)?.trim_end()),
        }
    }
}
