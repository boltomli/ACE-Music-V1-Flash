//! Films on many tracks from the command line: what the page's editor does, in words. The service
//! keeps the project; several agents and a person can work on it at the same time.
use super::*;

/// One request may carry this much of a file.
const PIECE: usize = 8 << 20;

fn line(clip: &Value) -> String {
    let what = ["text", "theme", "effect", "stem", "name"]
        .iter()
        .find_map(|name| clip[*name].as_str().filter(|text| !text.is_empty()))
        .unwrap_or("");
    let more: Vec<String> = clip
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(name, _)| {
            ![
                "id", "start", "end", "kind", "text", "theme", "effect", "stem", "name", "track",
                "link",
            ]
            .contains(&name.as_str())
        })
        .map(|(name, value)| format!("{name}={value}"))
        .collect();
    format!(
        "  {:<12} {:>8.3} – {:>8.3}  {:<5} {} {}",
        string(&clip["id"]),
        clip["start"].as_f64().unwrap_or(0.0),
        clip["end"].as_f64().unwrap_or(0.0),
        string(&clip["kind"]),
        truncate(&what.replace('\n', " "), 48),
        more.join(" ")
    )
    .trim_end()
    .to_owned()
}

fn notes(value: &Value) -> Vec<String> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .map(|note| format!("! {}", string(note)))
        .collect()
}

fn outline(view: &Value) -> String {
    let mut out = vec![format!(
        "{} · {} · {}×{} at {} · {} s · revision {}",
        string(&view["id"]),
        string(&view["name"]),
        view["width"],
        view["height"],
        view["fps"],
        view["length"],
        view["revision"]
    )];
    for track in view["tracks"].as_array().into_iter().flatten() {
        let more: Vec<String> = track
            .as_object()
            .into_iter()
            .flatten()
            .filter(|(name, _)| !["id", "kind", "name", "clips"].contains(&name.as_str()))
            .map(|(name, value)| format!("{name}={value}"))
            .collect();
        out.push(
            format!(
                "{} track {} {} {}",
                string(&track["kind"]),
                string(&track["id"]),
                string(&track["name"]),
                more.join(" ")
            )
            .trim_end()
            .to_owned(),
        );
        out.extend(track["clips"].as_array().into_iter().flatten().map(line));
    }
    for file in view["files"].as_array().into_iter().flatten() {
        out.push(format!(
            "file {} {}",
            string(&file["kind"]),
            string(&file["name"])
        ));
    }
    for job in view["making"].as_array().into_iter().flatten() {
        out.push(format!(
            "{} {} for clip {}: {} {}",
            string(&job["state"]),
            string(&job["kind"]),
            string(&job["clip"]),
            string(&job["name"]),
            string(&job["error"])
        ));
    }
    for agent in view["agents"].as_array().into_iter().flatten() {
        out.push(format!(
            "agent {}: {}",
            string(&agent["name"]),
            string(&agent["doing"])
        ));
    }
    out.extend(notes(&view["notes"]));
    out.join("\n")
}

impl Client<'_> {
    fn project_id(&self) -> Result<String> {
        let wanted = self
            .option("project")
            .context("Which project? See `acemusic project list`")?;
        let list = self.get("/api/projects")?;
        let all = rows(&list["projects"])?;
        let mut found: Vec<&Value> = all
            .iter()
            .filter(|project| search_fold(string(&project["name"])) == search_fold(wanted))
            .collect();
        if found.is_empty() {
            let begins = |project: &&Value| string(&project["id"]).starts_with(wanted);
            found = all.iter().filter(begins).collect();
        }
        match found[..] {
            [project] => Ok(string(&project["id"]).to_owned()),
            [] => bail!("No project {wanted}"),
            _ => bail!(
                "Several projects match {wanted}; use the id: {}",
                found
                    .iter()
                    .take(5)
                    .map(|project| format!(
                        "{} ({})",
                        short(string(&project["id"])),
                        string(&project["name"])
                    ))
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
        }
    }

    /// The list somebody gave as JSON, in a file or on standard input.
    fn listed(&self, name: &str, ask: &str) -> Result<Value> {
        let given = self
            .option("input")
            .with_context(|| format!("{ask} as JSON, a file with them, or - for standard input"))?;
        let text = if given == "-" {
            io::read_to_string(io::stdin())?
        } else if given.trim_start().starts_with(['[', '{']) {
            given.to_owned()
        } else {
            fs::read_to_string(given).with_context(|| format!("Cannot read {given}"))?
        };
        let list: Value = serde_json::from_str(&text).context("This is not JSON")?;
        Ok(if list.is_object() && list[name].is_array() {
            list[name].clone()
        } else if list.is_object() {
            json!([list])
        } else {
            list
        })
    }

    /// Speech, sounds, music, pictures and videos, made where they are wanted.
    fn make(&self, id: &str, route: &str, by: &str) -> Result<()> {
        let address = format!("{route}/make");
        if let Some(clip) = self.option("cancel") {
            let left = self.post(&address, json!({"cancel": clip, "by": by}))?;
            return self.emit(&left, format!("Stopped {clip}"));
        }
        let again = self.option("clip");
        let mut body = if self.option("kind").is_some() || again.is_some() {
            let mut one = json!({});
            for (name, value) in [
                ("kind", self.option("kind")),
                ("text", self.option("input")),
                ("model", self.option("model")),
                ("voice", self.option("voice")),
                ("clip", again),
            ] {
                if let Some(value) = value {
                    one[name] = json!(value);
                }
            }
            if let Some(seconds) = self.args.get_one::<f64>("seconds") {
                one["seconds"] = json!(seconds);
            }
            if let Some(start) = self.option("start") {
                one["start"] = start
                    .parse::<f64>()
                    .map_or_else(|_| json!(start), |seconds| json!(seconds));
            }
            one
        } else if self.option("input").is_some() {
            json!({"items": self.listed("items", "Say with --kind what the words are for, or give the clips")?})
        } else {
            let can = self.get(&address)?;
            let mut out = Vec::new();
            for kind in ["speech", "sound", "picture", "video"] {
                for model in can[kind].as_array().into_iter().flatten() {
                    let voices = model["fields"]["voice_id"]["values"]
                        .as_array()
                        .map_or_else(String::new, |list| format!(", {} voices", list.len()));
                    let billed = if model["online"] == true {
                        ", billed"
                    } else {
                        ""
                    };
                    out.push(format!(
                        "{kind:<8} {:<28} {}{voices}{billed}",
                        string(&model["id"]),
                        string(&model["name"])
                    ));
                }
            }
            out.push(match can["music"]["reason"].as_str() {
                Some(reason) => format!("music    {reason}"),
                None => "music    ready".into(),
            });
            return self.emit(&can, out.join("\n"));
        };
        body["by"] = json!(by);
        body["paid"] = json!(self.flag("paid"));
        for name in ["note", "doing"] {
            if let Some(text) = self.option(name) {
                body[name] = json!(text);
            }
        }
        let asked = self.post(&address, body)?;
        let ours = asked["clips"].as_array().cloned().unwrap_or_default();
        let mut told = String::new();
        let mut making = asked["making"].clone();
        if !self.flag("no-wait") {
            loop {
                let left: Vec<&Value> = making
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|job| ours.contains(&job["clip"]) && job["state"] != "failed")
                    .collect();
                if left.is_empty() {
                    break;
                }
                let now = format!(
                    "{} of {} to make: {}",
                    left.len(),
                    ours.len(),
                    string(&left[0]["name"])
                );
                if now != told {
                    self.say(&now);
                    told = now;
                }
                if interrupted() {
                    bail!(
                        "Still being made; see `acemusic project show {id}`, or stop a clip with make --cancel"
                    );
                }
                thread::sleep(Duration::from_millis(400));
                making = self.get(&address)?["jobs"].clone();
            }
        }
        let view = self.get(&format!("{route}/outline"))?;
        let clips: Vec<&Value> = view["tracks"]
            .as_array()
            .into_iter()
            .flatten()
            .flat_map(|track| track["clips"].as_array().into_iter().flatten())
            .filter(|clip| ours.contains(&clip["id"]))
            .collect();
        let failed: Vec<&Value> = making
            .as_array()
            .into_iter()
            .flatten()
            .filter(|job| ours.contains(&job["clip"]) && job["state"] == "failed")
            .collect();
        if let [job] = failed[..]
            && ours.len() == 1
        {
            bail!("{}", string(&job["error"]));
        }
        let mut out: Vec<String> = clips.iter().map(|clip| line(clip)).collect();
        out.extend(
            failed
                .iter()
                .map(|job| format!("! {}: {}", string(&job["clip"]), string(&job["error"]))),
        );
        let done = json!({"clips": clips, "failed": failed, "revision": view["revision"]});
        self.emit(&done, out.join("\n"))
    }

    pub(super) fn project(&self) -> Result<()> {
        self.service.for_media(self.quiet)?;
        let action = self.required("action");
        match action {
            "list" => {
                let list = self.get("/api/projects")?;
                let lines: Vec<String> = rows(&list["projects"])?
                    .iter()
                    .map(|project| {
                        format!(
                            "{}  {:>7.1} s  {:>4} clips  {}",
                            string(&project["id"]),
                            project["length"].as_f64().unwrap_or(0.0) / 48000.0,
                            project["clips"],
                            string(&project["name"])
                        )
                    })
                    .collect();
                return self.emit(&list, lines.join("\n"));
            }
            "new" => return self.new_project(),
            _ => {}
        }
        let id = self.project_id()?;
        let route = format!("/api/projects/{id}");
        let by = self.required("by");
        let number = |name: &str| self.args.get_one::<u64>(name).copied();
        let place = |name: &str| self.args.get_one::<f64>(name).copied();
        match action {
            "show" => {
                let view = self.get(&format!("{route}/outline"))?;
                self.emit(&view, outline(&view))
            }
            "edit" => {
                let ops = self.listed("ops", "Give the changes")?;
                // Sent again after a lost answer, it is not done twice.
                let request = format!("{:016x}", rand::random::<u64>());
                let mut body = json!({"ops": ops, "by": by, "request": request, "dry_run": self.flag("dry-run")});
                for name in ["note", "doing"] {
                    if let Some(text) = self.option(name) {
                        body[name] = json!(text);
                    }
                }
                if let Some(base) = number("base") {
                    body["base"] = json!(base);
                }
                let done = self.post(&format!("{route}/edits"), body)?;
                let mut out = vec![format!("revision {}", done["revision"])];
                out.extend(done["changed"].as_array().into_iter().flatten().map(line));
                for gone in done["removed"].as_array().into_iter().flatten() {
                    out.push(format!("  {} removed", string(gone)));
                }
                for (name, ids) in done["made"].as_object().into_iter().flatten() {
                    out.push(format!("  ${name} = {ids}"));
                }
                out.extend(notes(&done["notes"]));
                self.emit(&done, out.join("\n"))
            }
            "make" => self.make(&id, &route, by),
            "captions" => {
                let mut body = json!({"by": by, "clear": self.flag("clear"),
                    "what": if self.flag("lyrics") { "lyrics" } else { "speech" }});
                for name in ["model", "language"] {
                    if let Some(text) = self.option(name) {
                        body[name] = json!(text);
                    }
                }
                if let Some(clip) = self.option("clip") {
                    body["clips"] = json!([clip]);
                }
                let done = self.post(&format!("{route}/captions"), body)?;
                let mut out = Vec::new();
                for line in rows(&done["lines"])? {
                    let time = |name: &str| line[name].as_f64().unwrap_or(0.0);
                    out.push(format!(
                        "{:>8.2} – {:<8.2} {}",
                        time("start"),
                        time("end"),
                        string(&line["text"])
                    ));
                }
                self.emit(&done, out.join("\n"))
            }
            "undo" => {
                let mut body = json!({"by": by});
                if let Some(revision) = number("revision") {
                    body["revision"] = json!(revision);
                }
                let done = self.post(&format!("{route}/undo"), body)?;
                self.emit(
                    &done,
                    format!(
                        "Took back revision {}; now at {}",
                        done["undone"], done["revision"]
                    ),
                )
            }
            "join" => {
                let doing = self.option("doing").unwrap_or("");
                let here = self.post(
                    &format!("{route}/agents"),
                    json!({"by": by, "doing": doing}),
                )?;
                let lines: Vec<String> = rows(&here["agents"])?
                    .iter()
                    .map(|agent| format!("{}: {}", string(&agent["name"]), string(&agent["doing"])))
                    .collect();
                self.emit(&here, lines.join("\n"))
            }
            "changes" => {
                let since = number("since").unwrap_or(0);
                let mut log = self.get(&format!("{route}/changes?since={since}"))?;
                // Who, what and why; the clips themselves are in `show`.
                for entry in log["changes"].as_array_mut().into_iter().flatten() {
                    let ids: Vec<Value> = entry["patch"]["clips"]
                        .as_object()
                        .into_iter()
                        .flatten()
                        .map(|(id, _)| json!(id))
                        .collect();
                    *entry = json!({"revision": entry["revision"], "by": entry["by"], "note": entry["note"], "undoes": entry["undoes"], "clips": ids});
                }
                let lines: Vec<String> = rows(&log["changes"])?
                    .iter()
                    .map(|entry| {
                        format!(
                            "{:>5}  {}: {}",
                            entry["revision"],
                            string(&entry["by"]),
                            string(&entry["note"])
                        )
                    })
                    .collect();
                self.emit(&log, lines.join("\n"))
            }
            "delete" => {
                let done = self.post(&format!("{route}/delete"), json!({}))?;
                self.emit(&done, format!("Deleted {id}"))
            }
            "add" => {
                let path = Path::new(self.option("input").context("Which file?")?);
                let entry = self.add_file(&route, path)?;
                self.emit(
                    &entry,
                    format!("{} {}", string(&entry["kind"]), string(&entry["name"])),
                )
            }
            "look" => {
                let mut query = url::form_urlencoded::Serializer::new(String::new());
                query.append_pair("by", by);
                if let Some(at) = self.option("at") {
                    query.append_pair("at", at);
                }
                for name in ["from", "to"] {
                    if let Some(value) = place(name) {
                        query.append_pair(name, &value.to_string());
                    }
                }
                for name in ["count", "width"] {
                    if let Some(value) = number(name) {
                        query.append_pair(name, &value.to_string());
                    }
                }
                let output = self
                    .option("output")
                    .map_or_else(|| format!("{}.jpg", short(&id)), str::to_owned);
                let mut picture = Vec::new();
                self.service
                    .download(&format!("{route}/look?{}", query.finish()), &mut picture)?;
                fs::write(&output, &picture).with_context(|| format!("Cannot write {output}"))?;
                self.emit(&json!({"id": id, "file": output}), &output)
            }
            "export" => self.export_project(&id, &route),
            _ => bail!("Unknown action {action}"),
        }
    }

    fn new_project(&self) -> Result<()> {
        let (width, height) = match self.option("shape") {
            Some("9:16") => (1080, 1920),
            Some("1:1") => (1080, 1080),
            Some("4:5") => (1080, 1350),
            Some("3:4") => (1080, 1440),
            Some("4:3") => (1440, 1080),
            Some("21:9") => (2520, 1080),
            _ => (1920, 1080),
        };
        let name = self.option("name").unwrap_or("");
        let song = self
            .option("song")
            .map(|song| self.song_id(song))
            .transpose()?;
        let track = |kind: &str| json!({"id": format!("{:012x}", rand::random::<u64>() >> 16), "kind": kind, "name": "", "locked": false});
        let project = json!({"version": 1, "name": name, "width": width, "height": height, "fps": 30, "volume": 1,
            "tracks": [track("picture"), track("sound")], "clips": []});
        let made = self.post("/api/projects", json!({"project": project}))?;
        let route = format!("/api/projects/{}", string(&made["id"]));
        if let Some(song) = song {
            let ops = json!([{"op": "place", "source": {"kind": "song", "id": song}, "start": 0}]);
            let body = json!({"ops": ops, "by": self.required("by"), "note": "Begin with a song"});
            if let Err(error) = self.post(&format!("{route}/edits"), body) {
                let _ = self.post(&format!("{route}/delete"), json!({}));
                return Err(error);
            }
        }
        let view = self.get(&format!("{route}/outline"))?;
        self.say(format!(
            "Open it in the page: {}",
            self.service
                .address(&format!("/#project={}", string(&made["id"])))
        ));
        self.emit(&view, outline(&view))
    }

    /// Send a file in pieces, as the page does.
    fn add_file(&self, route: &str, path: &Path) -> Result<Value> {
        use std::io::Read;
        let name = path
            .file_name()
            .context("Which file?")?
            .to_string_lossy()
            .into_owned();
        let ending = path
            .extension()
            .unwrap_or_default()
            .to_string_lossy()
            .to_lowercase();
        let ending = match ending.as_str() {
            "jpeg" => "jpg",
            "m4v" => "mp4",
            "oga" => "ogg",
            other => other,
        };
        let file = format!("{:032x}.{ending}", rand::random::<u128>());
        let mut source =
            fs::File::open(path).with_context(|| format!("Cannot read {}", path.display()))?;
        let address = format!("{route}/media?file={file}");
        let (mut at, mut piece) = (0u64, Vec::new());
        loop {
            piece.clear();
            let read = (&mut source).take(PIECE as u64).read_to_end(&mut piece)?;
            if read == 0 {
                break;
            }
            self.service.send(&format!("{address}&at={at}"), &piece)?;
            at += read as u64;
        }
        self.service.send(&format!("{address}&finish={at}"), &[])?;
        let noted = self.post(
            &format!("{route}/files"),
            json!({"file": file, "name": name}),
        );
        if noted.is_err() {
            let _ = self.service.send(&format!("{address}&remove=1"), &[]);
        }
        noted
    }

    fn export_project(&self, id: &str, route: &str) -> Result<()> {
        let quality: u64 = self.required("quality").parse()?;
        let fps: Option<u64> = self.option("fps").and_then(|fps| fps.parse().ok());
        let time = |name: &str| self.args.get_one::<f64>(name);
        self.post(
            &format!("{route}/export"),
            json!({"quality": quality, "fps": fps, "from": time("from"), "to": time("to")}),
        )?;
        let mut told = -1;
        let bytes = loop {
            if interrupted() {
                bail!(Interrupted);
            }
            thread::sleep(Duration::from_millis(300));
            let state = self.get(&format!("{route}/export"))?;
            if let Some(error) = state["error"].as_str() {
                bail!("The film could not be written: {error}");
            }
            if let Some(bytes) = state["finished"].as_u64() {
                break bytes;
            }
            let percent = (state["done"].as_f64().unwrap_or(0.0) * 10.0) as i64 * 10;
            if percent > told {
                told = percent;
                self.say(format!("Writing: {percent}%"));
            }
        };
        let output = self
            .option("output")
            .map_or_else(|| format!("{}.mp4", short(id)), str::to_owned);
        let partial = format!("{output}.partial");
        let saved = fs::File::create(&partial)
            .map_err(anyhow::Error::from)
            .and_then(|mut file| self.service.download(&format!("{route}/film"), &mut file))
            .and_then(|()| Ok(fs::rename(&partial, &output)?));
        if let Err(error) = saved {
            let _ = fs::remove_file(&partial);
            return Err(error.context(format!("Cannot write {output}")));
        }
        self.emit(&json!({"id": id, "file": output, "bytes": bytes}), &output)
    }
}
