//! Commands that make, list, inspect and steer songs.
use super::*;

impl Client<'_> {
    pub(super) fn lyrics(&self, fallback: Option<&str>, auto_stdin: bool) -> Result<String> {
        if let Some(path) = self.option("lyrics-file") {
            return read_text(path);
        }
        if let Some(value) = self.option("lyrics").or(fallback) {
            return Ok(value.into());
        }
        if auto_stdin && stdin_ready() {
            return read_text("-");
        }
        Ok(String::new())
    }

    pub(super) fn song_score(&self, key: &str) -> Result<Value> {
        self.say("Getting the song's score (SheetSage2 transcribes songs that have none)…");
        self.post(&format!("/api/sessions/{key}/score"), json!({}))
            .map_err(|e| {
                if e.to_string().contains("Install SheetSage2") {
                    anyhow::anyhow!(SHEETSAGE_GUIDE)
                } else {
                    e
                }
            })
    }

    /// The request `run` and `plan` send. Everything checkable comes before ensure().
    fn song_request(&self, music: bool) -> Result<Value> {
        let chosen = self
            .option("example")
            .map(|n| self.example(n))
            .transpose()?;
        let description = self
            .option("description")
            .filter(|s| !s.is_empty())
            .or_else(|| chosen.as_ref().and_then(|r| r["caption"].as_str()))
            .context("Give a description, or --example ID (see `acemusic examples`)")?;
        // Everything checkable here comes before ensure(), which may start the service
        // and prepare its Python environment: a mistyped option must not cost that.
        let lyrics = self.lyrics(chosen.as_ref().and_then(|r| r["lyrics"].as_str()), true)?;
        let duration = self.args.get_one::<f64>("duration").copied();
        // serde_json maps NaN/Infinity to null; reject them before that can change the request.
        if duration.is_some_and(|value| !value.is_finite()) {
            bail!("duration must be finite");
        }
        let score = self
            .option("score")
            .map(|path| fs::read_to_string(path).with_context(|| format!("Cannot read {path}")))
            .transpose()?;
        // Stdin belongs to the lyrics, so the plan description comes from text or a named file.
        let plan_caption = match self.option("plan-caption-file") {
            Some("-") => bail!("--plan-caption-file needs a file; stdin is for the lyrics"),
            Some(path) => Some(read_text(path)?),
            None => self.option("plan-caption").map(String::from),
        }
        .map(|text| text.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|text| !text.is_empty());
        let plan = self.option("plan").map(read_plan).transpose()?;
        // `plan` shares these inputs but has no --plan-caption-prompt.
        let caption_prompt = self
            .args
            .try_get_one::<bool>("plan-caption-prompt")
            .ok()
            .flatten()
            == Some(&true);
        let has_caption =
            plan_caption.is_some() || plan.iter().flatten().any(|(k, _)| k == "caption");
        if caption_prompt && !has_caption {
            bail!(
                "--plan-caption-prompt needs a description from --plan-caption, --plan-caption-file or the plan file"
            );
        }
        self.ensure()?;
        let mut request = json!({
            "caption": description,
            "lyrics": lyrics,
            "abc": self.flag("abc"),
            "music": music,
            "streaming": !self.flag("whole-song"),
            "concurrency": self.args.try_get_one::<u8>("concurrency").ok().flatten().copied().unwrap_or(1),
        });
        if let Some(value) = self.args.get_one::<i64>("seed") {
            request["seed"] = json!(value);
        }
        self.add_hissyfilter(&mut request)?;
        // `plan` shares these inputs but has no --no-think.
        let no_think = self.args.try_get_one::<bool>("no-think").ok().flatten() == Some(&true);
        if no_think {
            request["think"] = json!(false);
        }
        if let Some(value) = duration {
            request["duration"] = json!(value);
        }
        if let Some(text) = score {
            request["score"] = json!(normalize_newlines(text));
        }
        if let Some(text) = plan_caption {
            request["plan_caption"] = json!(text);
        }
        // A plan file fixes each field it has; --duration wins over its duration.
        for (key, value) in plan.into_iter().flatten() {
            let key = if key == "caption" {
                "plan_caption"
            } else {
                key.as_str()
            };
            if key != "duration" || request.get("duration").is_none() {
                request[key] = value;
            }
        }
        if caption_prompt {
            request["plan_caption_prompt"] = json!(true);
        }
        // Reject unsupported requests before uploading a cover or starting a song.
        if (!music || self.option("plan").is_some() || has_caption)
            && self.get("/api/info")?["model"]
                .as_str()
                .is_some_and(|model| model != "flash")
        {
            bail!("Plan editing requires Flash");
        }
        if no_think && self.get("/api/info")?["model"].as_str() != Some("ace-step-1.5") {
            bail!("--no-think requires ACE-Step 1.5");
        }
        if let Some(reference) = self.option("cover") {
            let info = self.get("/api/info")?;
            let model = info["model"].as_str().unwrap_or("flash");
            if model == "audiocpp" {
                bail!("Switch to the recommended backend to use Cover");
            }
            if model == "ace-step-1.0" {
                bail!("ACE-Step 1.0 does not support covers");
            }
            let api = model == acemusic::addons::API_MODEL;
            if api && info["supports_score"] != true {
                bail!("Covers with the ACE Music API require its V1.1 Preview model");
            }
            let source = if Path::new(reference).is_file() {
                id(&self.service.upload(reference)?)?.to_string()
            } else {
                self.song_id(reference)?
            };
            if model == "ace-step-1.5" {
                // 1.5 derives its own 5 Hz codes from the recording. It needs
                // neither SheetSage2 nor the source song's existing ABC.
                request["reference_id"] = json!(source);
            } else {
                let score = self.song_score(&source)?;
                request["score"] = score["abc"].clone();
                if request.get("duration").is_none() {
                    let seconds = score["seconds"].as_f64().unwrap_or(0.0);
                    request["duration"] = if api {
                        json!(seconds.ceil().clamp(30.0, 360.0))
                    } else if model == "yue2" {
                        json!(seconds.ceil().clamp(1.0, 360.0))
                    } else {
                        json!((seconds * 100.0).round_ties_even() / 100.0)
                    };
                }
            }
            if string(&request["lyrics"]).is_empty() {
                request["lyrics"] =
                    self.get(&format!("/api/sessions/{source}"))?["options"]["lyrics"].clone();
            }
        }
        if request["duration"]
            .as_f64()
            .is_some_and(|seconds| seconds > 600.0)
        {
            request["duration"] = json!(600.0);
        }
        if !string(&request["score"]).is_empty() {
            request["abc"] = json!(true);
        }
        self.add_references(&mut request)?;
        Ok(request)
    }

    pub(super) fn run(&self) -> Result<()> {
        let request = self.song_request(true)?;
        let created = self.post("/api/sessions", request)?;
        let key = id(&created)?;
        if self.interactive() {
            terminal::song(&short(key), string(&created["song"]["title"]));
        } else {
            self.say(format!(
                "Song {}: {}",
                short(key),
                string(&created["song"]["title"])
            ));
        }
        self.finish(key, &self.follow(key, true)?)
    }

    /// Write a plan to edit and give back to `run --plan`: a new one, which stops before any
    /// music, or with --from the plan of a song already made.
    pub(super) fn plan(&self) -> Result<()> {
        let key = if let Some(song) = self.option("from") {
            self.ensure()?;
            self.song_id(song)?
        } else {
            let created = self.post("/api/sessions", self.song_request(false)?)?;
            let key = id(&created)?.to_string();
            self.say(format!("Planning song {}…", short(&key)));
            let status = self.follow(&key, true)?;
            if status != "complete" {
                bail!("Song {} ended as {status}", short(&key));
            }
            key
        };
        let song = self.details(&key)?;
        if song["plan"].as_object().is_none_or(|m| m.is_empty()) {
            bail!("Song {} has no plan", short(&key));
        }
        let text = plan_text(&song);
        let file = match self.option("output").filter(|path| *path != "-") {
            Some(path) => {
                fs::write(path, &text).with_context(|| format!("Cannot write {path}"))?;
                Some(
                    crate::service::canonical(path)?
                        .to_string_lossy()
                        .into_owned(),
                )
            }
            None => None,
        };
        let result = json!({"id": key, "seed": song["seed"], "plan": song["plan"], "file": file});
        match &file {
            Some(path) => self.emit(&result, format!("Plan saved: {path}")),
            None => self.emit(&result, text.trim_end()),
        }
    }

    pub(super) fn list(&self) -> Result<()> {
        self.service.for_media(self.quiet)?;
        let values = self.library(*self.args.get_one::<usize>("limit").unwrap_or(&20))?;
        let text = if values.is_empty() {
            "The library is empty.".into()
        } else {
            table(
                &["ID", "TITLE", "LENGTH", "STATUS", "MODIFIED"],
                values
                    .iter()
                    .map(|r| {
                        let time = chrono::DateTime::from_timestamp(
                            r["updated"].as_f64().unwrap_or(0.0) as i64,
                            0,
                        )
                        .map(|t| {
                            t.with_timezone(&chrono::Local)
                                .format("%Y-%m-%d %H:%M")
                                .to_string()
                        })
                        .unwrap_or_default();
                        vec![
                            short(string(&r["id"])),
                            truncate(string(&r["title"]), 40),
                            duration(&r["seconds"]),
                            string(&r["status"]).into(),
                            time,
                        ]
                    })
                    .collect(),
            )
        };
        self.emit(&json!(values), text)
    }

    pub(super) fn show(&self) -> Result<()> {
        self.service.for_media(self.quiet)?;
        let song = self.details(&self.song_id(self.required("song"))?)?;
        for field in ["score", "lyrics", "caption"] {
            if self.flag(field) {
                return self.emit(&json!({field:song[field]}), string(&song[field]));
            }
        }
        let mut text = format!(
            "Title      {}\nID         {}\nStatus     {}\nLength     {}",
            string(&song["title"]),
            string(&song["id"]),
            string(&song["status"]),
            duration(&song["seconds"])
        );
        if !song["uploaded"].is_null() && song["uploaded"] != false {
            text.push_str(&format!("\nUploaded   {}", song["uploaded"]));
        }
        if song["plan"].as_object().is_some_and(|m| !m.is_empty()) {
            let facts: Vec<_> = ["bpm", "keyscale", "timesignature", "duration"]
                .iter()
                .filter_map(|k| {
                    song["plan"].get(*k).map(|v| {
                        format!(
                            "{k} {}",
                            v.as_str()
                                .map(str::to_string)
                                .unwrap_or_else(|| v.to_string())
                        )
                    })
                })
                .collect();
            text.push_str(&format!("\nPlan       {}", facts.join(", ")));
        }
        let score = string(&song["score"]);
        text.push_str(&format!(
            "\nScore      {}\n\nDescription\n  {}\n\nLyrics\n  {}",
            if score.is_empty() {
                "none".into()
            } else {
                format!("yes, {} bar lines", score.matches('|').count())
            },
            if string(&song["caption"]).is_empty() {
                "(none)"
            } else {
                string(&song["caption"])
            },
            if string(&song["lyrics"]).is_empty() {
                "(none)".into()
            } else {
                string(&song["lyrics"]).replace('\n', "\n  ")
            }
        ));
        self.emit(&song, text)
    }

    pub(super) fn score(&self) -> Result<()> {
        let output = self.option("output");
        let kind = score::format(self.option("format"), output)?;
        if output == Some("-") && self.json {
            bail!("Use a score file with --json; stdout cannot contain both score data and JSON");
        }
        self.ensure()?;
        let key = self.song_id(self.required("song"))?;
        let mut result = self.song_score(&key)?;
        // Keep the existing plain ABC stdout contract; converted formats default
        // to a file so a MIDI payload cannot accidentally be printed on a terminal.
        if output.is_none() && kind == "abc" {
            return self.emit(&result, string(&result["abc"]));
        }
        let bytes = score::encode(string(&result["abc"]), &kind)?;
        if output == Some("-") {
            let mut stdout = io::stdout().lock();
            stdout.write_all(&bytes)?;
            stdout.flush()?;
            return Ok(());
        }
        let default = format!("{}.{}", short(&key), score::extension(&kind));
        let path = score::save(Path::new(output.unwrap_or(&default)), &bytes)?;
        result["file"] = json!(path);
        result["format"] = json!(kind);
        self.emit(&result, path)
    }

    pub(super) fn current(&self, statuses: &[&str]) -> Result<String> {
        let info = self.get("/api/info")?;
        if statuses.contains(&"running")
            && let Some(key) = info["current"].as_str().filter(|s| !s.is_empty())
        {
            return Ok(key.into());
        }
        self.library(40)?
            .iter()
            .find(|r| statuses.contains(&string(&r["status"])))
            .and_then(|r| r["id"].as_str())
            .map(str::to_string)
            .with_context(|| format!("No song is {}; name one", statuses.join(" or ")))
    }

    pub(super) fn control(&self, action: &str) -> Result<()> {
        if action == "resume" {
            self.ensure()?;
        } else if self.service.reachable()?.is_none() {
            // Pausing or stopping cannot create work or load models. Only a
            // resume needs the startup/readiness path used by generation.
            bail!(
                "No ACE Music service answers at {}; no song was changed.",
                self.service.host
            );
        }
        let statuses: &[&str] = match action {
            "resume" => &["paused"],
            "stop" => &["running", "queued", "pausing", "paused"],
            _ => &["running", "queued", "pausing"],
        };
        let key = if let Some(value) = self.option("song") {
            self.song_id(value)?
        } else {
            self.current(statuses)?
        };
        let address = format!("/api/sessions/{key}");
        if action == "resume" {
            let page = self.get(&format!("{address}/events"))?;
            let before = super::rows(&page["events"])?.len();
            self.post(&format!("{address}/resume"), json!({}))?;
            return self.finish(&key, &self.follow_on(&key, false, before)?);
        }
        let reply = self.post(&format!("{address}/{action}"), json!({}))?;
        let mut status = string(&reply["status"]).to_string();
        for _ in 0..240 {
            if !["running", "queued", "pausing"].contains(&status.as_str()) {
                break;
            }
            if interrupted() {
                bail!(Interrupted);
            }
            thread::sleep(Duration::from_millis(500));
            status = string(&self.get(&format!("/api/sessions/{key}"))?["status"]).into();
        }
        self.emit(
            &json!({"id":key,"status":status}),
            format!("Song {}: {status}", short(&key)),
        )
    }

    fn new_seed(&self) -> i64 {
        self.args
            .get_one::<i64>("seed")
            .copied()
            .unwrap_or_else(|| (rand::random::<u32>() % (i32::MAX as u32)) as i64)
    }

    fn add_hissyfilter(&self, request: &mut Value) -> Result<()> {
        // `plan` shares the inputs of `run` but renders no audio.
        let strength = self.args.try_get_one::<f64>("hissyfilter").ok().flatten();
        if let Some(strength) = strength {
            if !(0.0..=1.0).contains(strength) {
                bail!("Hissyfilter strength must be between 0 and 1");
            }
            request["hissyfilter"] = json!(strength);
        }
        Ok(())
    }

    /// New audio for the same music tokens: no language model runs.
    pub(super) fn rerender(&self) -> Result<()> {
        let mut request = json!({"rerender":true,"seed":self.new_seed()});
        if let Some(strength) = self.args.get_one::<f64>("strength") {
            if !(*strength > 0.0 && *strength <= 1.0) {
                bail!("Variation strength must be above 0 and at most 1");
            }
            request["strength"] = json!(strength);
        }
        self.add_hissyfilter(&mut request)?;
        self.ensure()?;
        let source = self.song_id(self.required("song"))?;
        let reply = self.post(&format!("/api/sessions/{source}/retake"), request)?;
        let key = id(&reply)?;
        self.say(format!(
            "Song {}: the audio of {} made again",
            short(key),
            short(&source)
        ));
        self.finish(key, &self.follow(key, false)?)
    }

    pub(super) fn retake(&self) -> Result<()> {
        self.ensure()?;
        let source = self.song_id(self.required("song"))?;
        let at = self.args.get_one::<f64>("at").context("Missing --at")?;
        if !at.is_finite() {
            bail!("retake cut must be finite");
        }
        let mut request = json!({"seconds":at,"seed":self.new_seed()});
        self.add_text(&mut request)?;
        self.add_hissyfilter(&mut request)?;
        let reply = self.post(&format!("/api/sessions/{source}/retake"), request)?;
        let key = id(&reply)?;
        self.say(format!(
            "Song {}: {} kept up to {at} s, the rest written again",
            short(key),
            short(&source)
        ));
        self.finish(key, &self.follow(key, false)?)
    }

    /// A description and lyrics for the new music, when given.
    fn add_text(&self, request: &mut Value) -> Result<()> {
        if let Some(value) = self.option("description") {
            request["caption"] = json!(value);
        }
        if self.option("lyrics-file").is_some() || self.option("lyrics").is_some() {
            request["lyrics"] = json!(self.lyrics(None, false)?);
        }
        Ok(())
    }

    /// A new song from the score of one in the library, in the style the description gives.
    pub(super) fn remix(&self) -> Result<()> {
        let description = self.required("description").trim();
        if description.is_empty() {
            bail!("Describe the new style");
        }
        let bpm = self.args.get_one::<f64>("bpm").copied();
        if bpm.is_some_and(|value| !(30.0..=300.0).contains(&value)) {
            bail!("The tempo must be between 30 and 300 BPM");
        }
        let speed = self.args.get_one::<f64>("speed").copied();
        if speed.is_some_and(|value| !(0.5..=2.0).contains(&value)) {
            bail!("The speed must be between 0.5 and 2");
        }
        let lyrics = self.lyrics(None, false)?;
        // The plan takes the description as it is: the model's own version of it tends to
        // drift towards another style.
        let mut request = json!({"caption":description,"plan_caption":description,"abc":true,"music":true,"seed":self.new_seed()});
        if let Some(bpm) = bpm {
            request["score_bpm"] = json!(bpm);
        }
        if let Some(speed) = speed {
            request["score_speed"] = json!(speed);
        }
        if self.args.get_flag("melody-only") {
            request["score_chords"] = json!(false);
        }
        let instrumental = self.args.get_flag("instrumental");
        if instrumental {
            request["score_instrumental"] = json!(true);
        }
        self.ensure()?;
        if self.get("/api/info")?["model"]
            .as_str()
            .is_some_and(|model| model != "flash")
        {
            bail!("Remix requires Flash; other models make a cover with `acemusic run --cover`");
        }
        let source = self.song_id(self.required("song"))?;
        let score = self.song_score(&source)?;
        request["score"] = score["abc"].clone();
        let seconds = score["seconds"].as_f64().unwrap_or(0.0);
        request["duration"] = json!((seconds * 100.0).round_ties_even() / 100.0);
        request["lyrics"] = if instrumental {
            json!("[Instrumental]")
        } else if lyrics.is_empty() {
            self.get(&format!("/api/sessions/{source}"))?["options"]["lyrics"].clone()
        } else {
            json!(lyrics)
        };
        if string(&request["lyrics"]).trim().is_empty() {
            self.say("This song has no lyrics, so the remix is made without words. Add them with --lyrics-file.");
        }
        self.add_references(&mut request)?;
        let reply = self.post("/api/sessions", request)?;
        let key = id(&reply)?;
        self.say(format!("Song {}: {} remixed", short(key), short(&source)));
        self.finish(key, &self.follow(key, false)?)
    }

    /// New music between two times of a finished song; the rest keeps its audio.
    pub(super) fn replace(&self) -> Result<()> {
        let seconds = |name| self.args.get_one::<f64>(name).copied();
        let from = seconds("from").context("Missing --from")?;
        let to = seconds("to").context("Missing --to")?;
        let length = seconds("length");
        if [Some(from), Some(to), length]
            .iter()
            .flatten()
            .any(|value| !value.is_finite() || *value < 0.0)
        {
            bail!("Section times must be zero or more seconds");
        }
        if from > to {
            bail!("The section ends before it starts");
        }
        if from == 0.0 && length != Some(0.0) {
            bail!(
                "New music needs some of the song before it. The start can only be cut (--length 0)"
            );
        }
        let mut request = json!({"seconds":from,"until":to,"seed":self.new_seed()});
        if let Some(length) = length {
            request["length"] = json!(length);
        }
        if let Some(line) = self.args.get_one::<u32>("next-line") {
            request["next_line"] = json!(line);
        }
        self.add_text(&mut request)?;
        self.add_hissyfilter(&mut request)?;
        self.ensure()?;
        let source = self.song_id(self.required("song"))?;
        let reply = self.post(&format!("/api/sessions/{source}/retake"), request)?;
        let key = id(&reply)?;
        let (new, old) = (short(key), short(&source));
        self.say(match length {
            Some(0.0) => format!("Song {new}: {old} without {from} to {to} s"),
            _ if from == to => format!("Song {new}: {old} with new music at {from} s"),
            _ => format!("Song {new}: {from} to {to} s of {old} written again"),
        });
        self.finish(key, &self.follow(key, false)?)
    }

    pub(super) fn edit(&self) -> Result<()> {
        self.service.for_media(self.quiet)?;
        let key = self.song_id(self.required("song"))?;
        let mut changes = json!({});
        if let Some(value) = self.option("title") {
            changes["title"] = json!(value);
        }
        if let Some(value) = self.option("description") {
            changes["caption"] = json!(value);
        }
        if self.option("lyrics-file").is_some() || self.option("lyrics").is_some() {
            changes["lyrics"] = json!(self.lyrics(None, false)?);
        }
        if changes.as_object().is_none_or(|m| m.is_empty()) {
            bail!("Nothing to change: give --title, --description, --lyrics or --lyrics-file");
        }
        self.post(&format!("/api/sessions/{key}/song"), changes)?;
        self.emit(
            &self.details(&key)?,
            format!("Song {} updated", short(&key)),
        )
    }
}

/// Plan fields in the order the model writes them.
const PLAN_FIELDS: [&str; 6] = [
    "bpm",
    "caption",
    "duration",
    "keyscale",
    "language",
    "timesignature",
];

/// A song's plan as a file to edit: one `field: value` line each, the description unwrapped.
fn plan_text(song: &Value) -> String {
    let mut text = format!(
        "# Plan of song {} (seed {}). Edit any value; delete a line to let the model choose it.\n\
         # Use with: acemusic run \"description\" --lyrics-file words.txt --plan this-file\n",
        short(string(&song["id"])),
        song["seed"]
    );
    for key in PLAN_FIELDS {
        if let Some(value) = song["plan"].get(key) {
            if key == "language" && !value.is_string() {
                // The model's unquoted `language: no` reaches here as false: no code to keep.
                continue;
            }
            let mut value = value
                .as_str()
                .map(str::to_string)
                .unwrap_or_else(|| value.to_string());
            if key == "language" {
                // The DiT reads only the first code of a list such as "en, ko"; the file holds one.
                value = value
                    .split(',')
                    .next()
                    .unwrap_or_default()
                    .trim()
                    .to_string();
                if value.is_empty() {
                    continue;
                }
            }
            let mut value = value.split_whitespace().collect::<Vec<_>>().join(" ");
            if key == "caption" && value.starts_with(['\'', '"']) {
                // read_plan takes outer quotes off; quote the caption so its own survive.
                value = format!("'{}'", value.replace('\'', "''"));
            }
            text.push_str(&format!("{key}: {value}\n"));
        }
    }
    text
}

/// Read a plan file into request values. Also reads the model's wrapped YAML: an indented line
/// continues the value above it, and a quoted value loses its quotes.
fn read_plan(path: &str) -> Result<Vec<(String, Value)>> {
    if path == "-" {
        bail!("--plan needs a file; stdin is for the lyrics");
    }
    let mut fields: Vec<(String, String)> = Vec::new();
    for line in read_text(path)?.lines() {
        // A comment starts the line; an indented `#` continues the value above it.
        if line.trim().is_empty() || line.starts_with('#') {
            continue;
        }
        if line.starts_with([' ', '\t']) {
            let (_, value) = fields
                .last_mut()
                .with_context(|| format!("{path}: indented line before any field"))?;
            value.push(' ');
            value.push_str(line.trim());
            continue;
        }
        let (key, value) = line
            .split_once(':')
            .with_context(|| format!("{path}: expected `field: value`, found {line:?}"))?;
        let key = key.trim();
        if !PLAN_FIELDS.contains(&key) {
            bail!(
                "{path}: unknown plan field {key:?}; fields are {}",
                PLAN_FIELDS.join(", ")
            );
        }
        if fields.iter().any(|(k, _)| k == key) {
            bail!("{path}: {key} is given twice");
        }
        fields.push((key.into(), value.trim().into()));
    }
    let mut out = Vec::new();
    for (key, value) in fields {
        let value = unquote(&value);
        if value.is_empty() {
            continue;
        }
        let number = |low: f64, high: f64| -> Result<Value> {
            let n: f64 = value
                .parse()
                .ok()
                .filter(|n: &f64| n.is_finite() && (low..=high).contains(n))
                .with_context(|| format!("{path}: {key} must be a number from {low} to {high}"))?;
            Ok(if n.fract() == 0.0 {
                json!(n as i64)
            } else {
                json!(n)
            })
        };
        let value = match key.as_str() {
            // The service's limits: anything it accepts, and so any plan it writes, reads back.
            "bpm" => number(0.08, 300.0)?,
            "duration" => number(0.08, 600.0)?,
            "timesignature" => {
                // The plan writes the metre as its numerator: 4 for 4/4.
                let top = value.split('/').next().unwrap_or_default().trim();
                if top.is_empty() || !top.chars().all(|c| c.is_ascii_digit()) {
                    bail!("{path}: timesignature must be a number such as 3 or 4");
                }
                json!(top)
            }
            "language" => {
                // The vocal language as one code; the model's "unknown" leaves the choice to it.
                let code = value.to_ascii_lowercase();
                if matches!(code.as_str(), "unknown" | "und" | "n/a" | "none" | "null") {
                    continue;
                }
                if !(2..=3).contains(&code.len()) || !code.chars().all(|c| c.is_ascii_lowercase()) {
                    bail!("{path}: language must be one code such as en or ko, found {value:?}");
                }
                json!(code)
            }
            "keyscale" => json!(keyscale(&value).with_context(|| {
                format!(
                    "{path}: keyscale must read like \"B♭ minor\" or \"F# major\", found {value:?}"
                )
            })?),
            _ => json!(value.split_whitespace().collect::<Vec<_>>().join(" ")),
        };
        out.push((key, value));
    }
    Ok(out)
}

fn unquote(value: &str) -> String {
    let v = value.trim();
    if v.len() >= 2 && v.starts_with('\'') && v.ends_with('\'') {
        return v[1..v.len() - 1].replace("''", "'");
    }
    if v.len() >= 2 && v.starts_with('"') && v.ends_with('"') {
        return v[1..v.len() - 1].replace("\\\"", "\"");
    }
    v.into()
}

/// A key spelled the way the plan writes it: "B♭ minor", "F# major".
fn keyscale(value: &str) -> Option<String> {
    let mut words = value.split_whitespace();
    let (note, mode) = (words.next()?, words.next()?.to_lowercase());
    if words.next().is_some() || !matches!(mode.as_str(), "major" | "minor") {
        return None;
    }
    let mut chars = note.chars();
    let letter = chars.next()?.to_ascii_uppercase();
    let accidental = match chars.as_str() {
        "" => "",
        "#" | "♯" => "#",
        "b" | "♭" => "♭",
        _ => return None,
    };
    ('A'..='G')
        .contains(&letter)
        .then(|| format!("{letter}{accidental} {mode}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plan_file_reads_written_and_wrapped_plans() {
        let dir = std::env::temp_dir().join(format!("acemusic-plan-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("plan.yaml");
        fs::write(
            &path,
            "# comment\nbpm: 100\ncaption: A funk track: horns,\n  then a quiet bridge.\nduration: 240\nkeyscale: Bb minor\ntimesignature: 4/4\n",
        )
        .unwrap();
        let plan = read_plan(path.to_str().unwrap()).unwrap();
        assert_eq!(
            plan,
            vec![
                ("bpm".into(), json!(100)),
                (
                    "caption".into(),
                    json!("A funk track: horns, then a quiet bridge.")
                ),
                ("duration".into(), json!(240)),
                ("keyscale".into(), json!("B♭ minor")),
                ("timesignature".into(), json!("4")),
            ]
        );
        fs::write(&path, "tempo: 100\n").unwrap();
        assert!(read_plan(path.to_str().unwrap()).is_err());
        fs::write(&path, "keyscale: H minor\n").unwrap();
        assert!(read_plan(path.to_str().unwrap()).is_err());
        fs::write(&path, "language: EN\n").unwrap();
        assert_eq!(
            read_plan(path.to_str().unwrap()).unwrap(),
            vec![("language".into(), json!("en"))]
        );
        fs::write(&path, "language: unknown\n").unwrap();
        assert!(read_plan(path.to_str().unwrap()).unwrap().is_empty());
        fs::write(&path, "language: en, ko\n").unwrap();
        assert!(read_plan(path.to_str().unwrap()).is_err());
        let song = json!({"id": "0123456789abcdef", "seed": 7, "plan": {"bpm": 100, "caption": "Two\nlines", "keyscale": "F# minor", "language": "en, ko"}});
        fs::write(&path, plan_text(&song)).unwrap();
        assert_eq!(
            read_plan(path.to_str().unwrap()).unwrap(),
            vec![
                ("bpm".into(), json!(100)),
                ("caption".into(), json!("Two lines")),
                ("keyscale".into(), json!("F# minor")),
                ("language".into(), json!("en")),
            ]
        );
        // Quotes of the caption's own, a model's unquoted `language: no` (false), and the
        // service's short lengths all survive the round trip.
        let song = json!({"id": "0123456789abcdef", "seed": 7, "plan": {"bpm": 0.5, "caption": "\"Quoted\" and 'kept'", "duration": 5, "language": false}});
        fs::write(&path, plan_text(&song)).unwrap();
        assert_eq!(
            read_plan(path.to_str().unwrap()).unwrap(),
            vec![
                ("bpm".into(), json!(0.5)),
                ("caption".into(), json!("\"Quoted\" and 'kept'")),
                ("duration".into(), json!(5)),
            ]
        );
        // An indented line starting with # continues the caption; a comment starts the line.
        fs::write(&path, "caption: Verse in A,\n  #1 hit chorus\n# note\n").unwrap();
        assert_eq!(
            read_plan(path.to_str().unwrap()).unwrap(),
            vec![("caption".into(), json!("Verse in A, #1 hit chorus"))]
        );
        fs::remove_dir_all(dir).unwrap();
    }
}
