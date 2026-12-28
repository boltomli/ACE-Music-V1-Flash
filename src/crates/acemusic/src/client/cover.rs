//! Uploading a song for a cover and setting up SheetSage2.
use super::*;

impl Client<'_> {
    pub(super) fn upload(&self) -> Result<()> {
        self.ensure()?;
        let result = self.service.upload(self.required("file"))?;
        let value = json!({
            "id": result["id"],
            "title": result["song"]["title"],
            "caption": result["options"].get("caption").unwrap_or(&json!("")),
            "lyrics": result["options"].get("lyrics").unwrap_or(&json!("")),
        });
        let suffix = if string(&value["lyrics"]).is_empty() {
            ""
        } else {
            "  (lyrics read from the file)"
        };
        self.emit(
            &value,
            format!("{}  {}{suffix}", id(&result)?, string(&value["title"])),
        )
    }

    /// Latents and music tokens for an upload, which arrives as audio only.
    pub(super) fn encode(&self) -> Result<()> {
        self.ensure()?;
        let key = self.song_id(self.required("song"))?;
        self.say("Encoding the song (a running generation finishes first)…");
        let result = self.post(&format!("/api/sessions/{key}/encode"), json!({}))?;
        self.emit(
            &json!({"id": key, "frames": result["frames"], "seconds": result["seconds"]}),
            format!(
                "Song {} is encoded: {:.1} s of audio in {:.1} s.",
                short(&key),
                result["frames"].as_f64().unwrap_or(0.0) / 25.0,
                result["seconds"].as_f64().unwrap_or(0.0)
            ),
        )
    }

    pub(super) fn sheetsage2(&self) -> Result<()> {
        // A check never starts the service: that could install the Python environment.
        if self.service.reachable()?.is_none() {
            bail!(
                "No ACE Music service answers at {}. Start it with `acemusic service start`, then check SheetSage2.",
                self.service.host
            );
        }
        let result = if let Some(folder) = self.option("folder") {
            self.say("Checking SheetSage2 (the first run can take a minute)…");
            let path = if folder == "~" {
                crate::service::home()
            } else if let Some(suffix) = folder.strip_prefix("~/") {
                crate::service::home().join(suffix)
            } else {
                PathBuf::from(folder)
            };
            let path = std::path::absolute(path)?;
            self.post("/api/cover/setup", json!({"folder":path}))?
        } else {
            self.get("/api/cover")?
        };
        if self.json {
            return self.emit(&result, "");
        }
        if result["ready"] == true {
            self.emit(
                &result,
                format!(
                    "SheetSage2 is ready in {} ({}).",
                    string(&result["folder"]),
                    string(&result["device"])
                ),
            )
        } else {
            let prefix = if string(&result["folder"]).is_empty() {
                String::new()
            } else {
                format!(
                    "SheetSage2 does not work in {}: {}\n\n",
                    string(&result["folder"]),
                    result["error"].as_str().unwrap_or("None")
                )
            };
            self.emit(&result, format!("{prefix}{SHEETSAGE_GUIDE}"))?;
            bail!(crate::ReportedFailure);
        }
    }
}
