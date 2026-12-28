//! Drawing artwork for a library song with an image model.
use super::*;
use std::time::Duration;

impl Client<'_> {
    pub(super) fn picture(&self) -> Result<()> {
        self.service.for_media(self.quiet)?;
        if self.flag("list") {
            return self.picture_models();
        }
        if let Some(model) = self.option("install") {
            return self.install_picture_model(model);
        }
        if self.flag("engines") {
            return self.picture_engines();
        }
        if let Some(version) = self.option("engine") {
            return self.use_picture_engine(version);
        }
        let key = self.song_id(self.required("song"))?;
        let route = format!("/api/sessions/{key}/pictures");
        if self.flag("cancel") {
            let reply = self.post(&format!("{route}/cancel"), json!({}))?;
            return self.emit(&reply, "No more pictures are drawn for this song");
        }
        let mut body = json!({"count": self.args.get_one::<u64>("count")});
        for name in ["style", "scene", "shape", "model", "last"] {
            if let Some(value) = self.option(name) {
                body[name] = json!(value);
            }
        }
        let video = self.flag("video");
        if video {
            body["kind"] = json!("video");
        }
        if let Some(names) = self.option("from") {
            if !video {
                bail!("--from needs --video");
            }
            body["from"] = names.split(',').map(str::trim).collect();
        }
        if let Some(seconds) = self.args.get_one::<u64>("seconds") {
            body["seconds"] = json!(seconds);
        }
        if let Some(seed) = self.args.get_one::<i64>("seed") {
            body["seed"] = json!(seed);
        }
        let before = self.get(&route)?;
        let known = |state: &Value, url: &Value| {
            let list = state["pictures"].as_array();
            list.is_some_and(|list| list.iter().any(|picture| picture["url"] == *url))
        };
        let mut state = self.post(&route, body)?;
        let mut told = String::new();
        while state["status"] != "idle" {
            let text = if state["status"] == "waiting" {
                "Waiting until the song is done".to_owned()
            } else {
                format!(
                    "Drawing {} of {}",
                    (state["done"].as_u64().unwrap_or(0) + 1)
                        .min(state["total"].as_u64().unwrap_or(1)),
                    state["total"]
                )
            };
            if text != told {
                self.say(if self.json {
                    json!({"status": state["status"], "done": state["done"], "total": state["total"]})
                        .to_string()
                } else {
                    text.clone()
                });
                told = text;
            }
            std::thread::sleep(Duration::from_millis(500));
            state = self.get(&route)?;
        }
        if let Some(error) = state["error"].as_str() {
            bail!("{error}");
        }
        // The list is newest first; print in the order they were drawn.
        let mut drawn: Vec<Value> = state["pictures"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|picture| !known(&before, &picture["url"]))
            .cloned()
            .collect();
        drawn.reverse();
        if drawn.is_empty() {
            bail!("The drawing was cancelled");
        }
        if let Some(folder) = self.option("output") {
            let folder = Path::new(folder);
            fs::create_dir_all(folder)
                .with_context(|| format!("Cannot create {}", folder.display()))?;
            for (index, picture) in drawn.iter_mut().enumerate() {
                let path = folder.join(format!(
                    "{}-{}.{}",
                    short(&key),
                    index + 1,
                    string(&picture["url"]).rsplit('.').next().unwrap_or("jpg")
                ));
                let mut file = fs::File::create(&path)
                    .with_context(|| format!("Cannot write {}", path.display()))?;
                self.service.download(string(&picture["url"]), &mut file)?;
                picture["file"] = json!(path.to_string_lossy());
            }
        }
        if self.flag("use") && !video {
            let name = string(&drawn[0]["name"]);
            self.post(&format!("{route}/{name}/use"), json!({}))?;
            drawn[0]["used"] = json!(true);
        }
        let lines: Vec<&str> = drawn
            .iter()
            .map(|picture| picture["file"].as_str().unwrap_or(string(&picture["url"])))
            .collect();
        self.emit(&json!({"id": key, "pictures": drawn}), lines.join("\n"))
    }

    fn picture_models(&self) -> Result<()> {
        let value = self.get("/api/pictures")?;
        let mut lines = Vec::new();
        if let Some(reason) = value["reason"].as_str() {
            lines.push(reason.to_owned());
        }
        for model in value["models"].as_array().into_iter().flatten() {
            let note = if model["online"] == true {
                let lengths: Vec<u64> = model["video"]["lengths"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_u64)
                    .collect();
                let lengths = match lengths[..] {
                    [first, .., last] if last - first + 1 == lengths.len() as u64 => {
                        format!("{first} to {last}")
                    }
                    _ => lengths
                        .iter()
                        .map(u64::to_string)
                        .collect::<Vec<_>>()
                        .join(", "),
                };
                let key = match model["installed"] == true {
                    true => "",
                    false => ", needs an API key",
                };
                format!("online, {lengths} seconds{key}")
            } else if model["installed"] == true {
                "installed".to_owned()
            } else {
                let size = model["download"].as_f64().unwrap_or(0.0) / 1e9;
                format!("{size:.1} GB to download")
            };
            let parts = [string(&model["name"]), string(&model["license"]), &note];
            let parts: Vec<_> = parts.into_iter().filter(|part| !part.is_empty()).collect();
            lines.push(format!("{:<24} {}", string(&model["id"]), parts.join("  ")));
        }
        let styles: Vec<&str> = value["styles"]
            .as_array()
            .into_iter()
            .flatten()
            .map(string)
            .collect();
        for problem in value["problems"].as_array().into_iter().flatten() {
            lines.push(format!("Not listed: {}", string(problem)));
        }
        lines.push(format!("Styles: {}", styles.join(", ")));
        self.emit(&value, lines.join("\n"))
    }

    fn install_picture_model(&self, model: &str) -> Result<()> {
        let ready = |state: &Value| {
            let models = state["models"].as_array();
            models.is_some_and(|list| {
                let mut rows = list.iter();
                rows.any(|row| row["id"] == model && row["installed"] == true)
            }) && state["engine"] == true
        };
        let mut state = self.get("/api/pictures")?;
        if !ready(&state) {
            state = self.post("/api/pictures", json!({"install": model}))?;
            state = self.follow_picture_download(state)?;
        }
        if !ready(&state) {
            bail!("The download was cancelled");
        }
        self.emit(&state, format!("{model} is installed"))
    }

    fn follow_picture_download(&self, mut state: Value) -> Result<Value> {
        let mut told = u64::MAX;
        while state["install"]["status"] == "running" {
            let install = &state["install"];
            let bytes = install["bytes"].as_u64().unwrap_or(0).max(1);
            let percent = install["bytes_done"].as_u64().unwrap_or(0) * 100 / bytes;
            if told == u64::MAX || percent >= told + 5 {
                told = percent;
                self.say(if self.json {
                    json!({"progress": install}).to_string()
                } else {
                    format!("  {percent}% of {:.1} GB", bytes as f64 / 1e9)
                });
            }
            std::thread::sleep(Duration::from_secs(1));
            state = self.get("/api/pictures")?;
        }
        if let Some(error) = state["install"]["error"].as_str() {
            bail!("{error}");
        }
        Ok(state)
    }

    fn picture_engines(&self) -> Result<()> {
        let state = self.get("/api/pictures")?;
        let published = self.get("/api/pictures/versions")?;
        let note = |id: &str| match (state["version"] == id, state["recommended_version"] == id) {
            (true, true) => "  in use, recommended",
            (true, false) => "  in use",
            (false, true) => "  recommended",
            _ => "",
        };
        let mut lines: Vec<String> = state["versions"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|id| format!("{:<24} installed{}", string(id), note(string(id))))
            .collect();
        for item in published["versions"].as_array().into_iter().flatten() {
            if item["installed"] == false {
                let (id, size) = (
                    string(&item["version"]),
                    item["size"].as_f64().unwrap_or(0.0),
                );
                let day = string(&item["published"]);
                lines.push(format!(
                    "{id:<24} {day}, {:.0} MB to download{}",
                    size / 1e6,
                    note(id)
                ));
            }
        }
        let value = json!({"versions": state["versions"], "version": state["version"],
            "recommended": state["recommended_version"], "published": published["versions"]});
        self.emit(&value, lines.join("\n"))
    }

    fn use_picture_engine(&self, version: &str) -> Result<()> {
        let there = |state: &Value| {
            let list = state["versions"].as_array();
            list.is_some_and(|list| list.iter().any(|id| id == version))
        };
        if !there(&self.get("/api/pictures")?) {
            let state = self.post("/api/pictures", json!({"install_version": version}))?;
            if !there(&self.follow_picture_download(state)?) {
                bail!("The download was cancelled");
            }
        }
        let state = self.post("/api/pictures", json!({"version": version}))?;
        self.emit(&state, format!("Pictures are drawn with sd.cpp {version}"))
    }
}
