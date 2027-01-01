//! File-backed service state beside the existing song, event and computation files.
use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs::{self, File, OpenOptions},
    io::{BufRead, BufReader, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Job {
    pub id: String,
    pub status: String,
    /// Status at Session.save's equivalent checkpoint, independent of live progress.
    #[serde(default)]
    pub saved_status: String,
    /// The queue and loaded sessions exist only for the current process.
    #[serde(skip)]
    pub enqueued: bool,
    #[serde(skip)]
    pub loaded: bool,
    pub options: Value,
    pub input: Value,
    #[serde(default)]
    pub parameter_contract: Value,
    // song.json remains the sole persisted source of library fields.
    #[serde(skip)]
    pub song: Value,
    pub attempt: String,
    pub checkpoint: Option<String>,
    /// Published audio available to playback, including progress since the last checkpoint.
    pub samples: u64,
    /// History uses the last saved cursor.
    #[serde(default)]
    pub saved_samples: u64,
    pub group_key: String,
    pub capacity: usize,
    pub updated: f64,
    #[serde(default)]
    pub elapsed: f64,
    pub intent: Option<String>,
    pub engine_seq: u64,
    /// Reserve a resume/retake ahead of ordinary queued songs.
    #[serde(default)]
    pub reserved: bool,
}

pub fn now() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs_f64()
}

impl Job {
    pub fn public_status(&self) -> &str {
        match self.status.as_str() {
            "dispatching" | "preparing" => "queued",
            "pausing" => "running",
            status => status,
        }
    }

    pub fn public(&self) -> Value {
        self.public_with_cover(matches!(self.status.as_str(), "complete" | "stopped"))
    }

    /// Library.song uses either the supplied finished flag or the existing final cover file.
    pub fn public_with_cover(&self, finished: bool) -> Value {
        let mut song = json!({
            "title": self.song["title"],
            "rating": self.song.get("rating").unwrap_or(&json!(0)),
            "workspace": self.song.get("workspace").unwrap_or(&json!("default")),
        });
        if !super::library::truthy(&song["title"]) {
            song["title"] = super::library::song(&self.options, &json!({}))["title"].clone();
        }
        let version = if super::library::truthy(&self.song["cover_upload"]) {
            let version = super::library::text(&self.song["cover_version"]);
            format!("upload{version}")
        } else if finished {
            "final".into()
        } else {
            "draft".into()
        };
        song["cover"] = json!(format!("/api/sessions/{}/cover?v={version}", self.id));
        // Only songs that have one carry a comment, so every other reply stays as it was.
        if let Some(comment) = self
            .song
            .get("comment")
            .filter(|value| super::library::truthy(value))
        {
            song["comment"] = comment.clone();
        }
        // An upload has a checkpoint only once it has been encoded into latents and tokens.
        if self.options.get("upload").is_some() && self.checkpoint.is_some() {
            song["encoded"] = json!(true);
        }
        if let Some(map) = song.as_object_mut() {
            map.remove("cover_upload");
            map.remove("cover_version");
        }
        json!({"id": self.id, "status": self.public_status(), "options": self.options, "song": song})
    }
}

/// Creation order keeps the queue stable across restart; it is not a new queue policy.
#[derive(Serialize)]
struct SavedJob {
    order: u64,
    #[serde(flatten)]
    job: Job,
}

pub struct Store {
    root: PathBuf,
    jobs: HashMap<String, SavedJob>,
    order: Vec<String>,
    next_order: u64,
    sequences: HashMap<String, u64>,
    // Live counters are not checkpoints. Keep only the latest reading per running job.
    progress: HashMap<String, Value>,
}

/// Rename a song's folder, waiting briefly for files in it to be released.
///
/// Windows refuses to move a folder while a file in it is open or mapped: the executor maps
/// `audio.f32` while it reads a playback range, an export or a cover from it. Those finish
/// within a second or two, so try again for about three seconds before reporting the error.
pub(super) fn rename_when_released(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut attempts = 0;
    loop {
        match fs::rename(from, to) {
            Err(error)
                if cfg!(windows)
                    && attempts < 30
                    && (error.kind() == std::io::ErrorKind::PermissionDenied
                        || error.raw_os_error() == Some(32)) =>
            {
                attempts += 1;
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            result => return result,
        }
    }
}

/// JSON files are written to a temporary file and then renamed into place.
/// Sync before replacement so an acknowledged state never names a partially written JSON file.
pub(super) fn write_json(path: &Path, value: &impl Serialize) -> Result<()> {
    write_atomic(path, |file| {
        serde_json::to_writer(&mut *file, value)?;
        file.write_all(b"\n")?;
        Ok(())
    })
}

pub(crate) fn write_atomic(path: &Path, write: impl FnOnce(&mut File) -> Result<()>) -> Result<()> {
    let temporary = path.with_extension(format!("{}.tmp", super::new_id()));
    let result = (|| {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)?;
        write(&mut file)?;
        file.sync_all()?;
        fs::rename(&temporary, path)?;
        #[cfg(unix)]
        File::open(path.parent().context("Missing state directory")?)?.sync_all()?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

/// The events in a song's file with their numbers. A line that was cut off, by a full disk or a
/// computer that went off, is passed over: the others still tell what happened.
pub(super) fn saved_events(file: File) -> impl Iterator<Item = (u64, Value)> {
    BufReader::new(file)
        .split(b'\n')
        .map_while(std::io::Result::ok)
        .filter_map(|line| {
            let event: Value = serde_json::from_slice(&line).ok()?;
            Some((event["seq"].as_u64()?, event))
        })
}

/// Add whole lines to a file: all of them, or none when the disk is full.
fn append(path: &Path, lines: &[u8]) -> Result<()> {
    let mut file = OpenOptions::new()
        .read(true)
        .append(true)
        .create(true)
        .open(path)?;
    let length = file.metadata()?.len();
    let mut last = *b"\n";
    if length > 0 {
        file.seek(SeekFrom::End(-1))?;
        file.read_exact(&mut last)?;
    }
    // After a line that was cut off, a new one begins.
    let written = if last == *b"\n" {
        file.write_all(lines)
    } else {
        file.write_all(&[b"\n", lines].concat())
    };
    if let Err(error) = written.and_then(|()| file.sync_all()) {
        drop(file);
        // Windows does not let a file that was opened to append be made shorter.
        let _ = OpenOptions::new()
            .write(true)
            .open(path)
            .and_then(|file| file.set_len(length));
        return Err(error.into());
    }
    Ok(())
}

impl Store {
    pub fn open(root: &Path) -> Result<Self> {
        fs::create_dir_all(root)?;
        let mut records = Vec::new();
        for entry in fs::read_dir(root)? {
            let directory = entry?.path();
            let path = directory.join("session.json");
            if !path.is_file() {
                continue;
            }
            // Deserialize the job directly: serde's flattened buffering cannot retain
            // arbitrary-precision JSON numbers while also decoding f64 timestamps.
            let value: Value = serde_json::from_slice(&fs::read(&path)?)?;
            let mut saved = SavedJob {
                order: value["order"].as_u64().context("Missing creation order")?,
                job: serde_json::from_value(value)
                    .with_context(|| format!("Cannot read {}", path.display()))?,
            };
            if directory.file_name().and_then(|name| name.to_str()) != Some(&saved.job.id)
                || !super::valid_id(&saved.job.id)
            {
                bail!("Session ID does not match {}", path.display());
            }
            let song = directory.join("song.json");
            saved.job.song = if song.is_file() {
                serde_json::from_slice(&fs::read(song)?)?
            } else {
                json!({})
            };
            // Restart restores the last computation save. It never reconstructs a queue.
            if !saved.job.saved_status.is_empty() {
                saved.job.status = saved.job.saved_status.clone();
            }
            saved.job.samples = saved.job.saved_samples;
            saved.job.reserved = false;
            saved.job.intent = None;
            records.push(saved);
        }
        records.sort_by_key(|saved| saved.order);
        let next_order = records.last().map_or(0, |saved| saved.order + 1);
        let order = records.iter().map(|saved| saved.job.id.clone()).collect();
        let jobs = records
            .into_iter()
            .map(|saved| (saved.job.id.clone(), saved))
            .collect();
        Ok(Self {
            root: root.into(),
            jobs,
            order,
            next_order,
            sequences: HashMap::new(),
            progress: HashMap::new(),
        })
    }

    pub fn get(&self, id: &str) -> Result<Job> {
        self.jobs
            .get(id)
            .map(|saved| saved.job.clone())
            .with_context(|| format!("No song {id}"))
    }

    pub fn remove(&mut self, id: &str) -> Result<()> {
        for name in ["session.json", "song.json", "events.jsonl"] {
            let path = self.root.join(id).join(name);
            if path.exists() {
                fs::remove_file(path)?;
            }
        }
        self.forget(id);
        Ok(())
    }

    fn forget(&mut self, id: &str) {
        self.jobs.remove(id);
        self.sequences.remove(id);
        self.progress.remove(id);
        self.order.retain(|key| key != id);
    }

    pub(super) fn delete_song(&mut self, id: &str, library: &Value) -> Result<()> {
        // Move the whole song out of the startup scan before unlinking any files.
        // A failed library write must leave the session playable.
        let output = self.root.parent().context("Missing output directory")?;
        let song = self.root.join(id);
        let source = output.join("cover-sources").join(id);
        let staging = output.join(format!(".deleting-{}", super::new_id()));
        let staged_song = staging.join("song");
        let staged_source = staging.join("source");
        let has_source = source.try_exists()?;
        fs::create_dir(&staging)?;
        let result = (|| {
            rename_when_released(&song, &staged_song)?;
            if has_source {
                rename_when_released(&source, &staged_source)?;
            }
            self.put_document("library", library)
        })();
        if let Err(error) = result {
            if staged_source.try_exists()? {
                fs::rename(staged_source, source)?;
            }
            if staged_song.try_exists()? {
                fs::rename(staged_song, song)?;
            }
            fs::remove_dir(staging)?;
            return Err(error);
        }
        self.forget(id);
        // The library change is committed. A cleanup error cannot restore a partially
        // unlinked song, so report the remaining directory to the service log.
        if let Err(error) = fs::remove_dir_all(&staging) {
            eprintln!("Cleaning up deleted song in {}: {error}", staging.display());
        }
        Ok(())
    }

    pub fn jobs(&self) -> Result<Vec<Job>> {
        self.order.iter().map(|id| self.get(id)).collect()
    }

    /// The songs that wait for the models, in the order of the library. The scheduler looks for
    /// them many times a second, so the rest of the library is not copied for it.
    pub fn waiting(&self) -> Vec<Job> {
        self.order
            .iter()
            .filter_map(|id| self.jobs.get(id))
            .map(|saved| &saved.job)
            .filter(|job| job.enqueued && job.status == "queued")
            .cloned()
            .collect()
    }

    /// Append the event to events.jsonl, then save the service snapshot.
    /// As in Session.emit/save, these are separate file writes, not a database transaction.
    pub fn save(&mut self, job: &Job, events: Vec<Value>) -> Result<()> {
        let directory = self.root.join(&job.id);
        fs::create_dir_all(&directory)?;
        let path = directory.join("events.jsonl");
        let mut sequence = match self.sequences.get(&job.id) {
            Some(sequence) => *sequence,
            None => Self::last_sequence(&path)?,
        };
        let mut lines = Vec::new();
        for mut event in events {
            sequence += 1;
            event["id"] = json!(job.id);
            event["seq"] = json!(sequence);
            if event.get("elapsed").is_none() {
                event["elapsed"] = json!(job.elapsed);
            }
            serde_json::to_writer(&mut lines, &event)?;
            lines.push(b'\n');
        }
        if !lines.is_empty() {
            append(&path, &lines).inspect_err(|_| {
                self.sequences.remove(&job.id);
            })?;
        }
        self.sequences.insert(job.id.clone(), sequence);
        if self
            .jobs
            .get(&job.id)
            .is_none_or(|saved| saved.job.song != job.song)
        {
            write_json(&directory.join("song.json"), &job.song)?;
        }
        self.register(job)
    }

    /// Import only service metadata; leave the song's song.json and events.jsonl bytes as they are.
    pub fn register(&mut self, job: &Job) -> Result<()> {
        let directory = self.root.join(&job.id);
        let order = self
            .jobs
            .get(&job.id)
            .map_or(self.next_order, |saved| saved.order);
        let saved = SavedJob {
            order,
            job: job.clone(),
        };
        write_json(&directory.join("session.json"), &saved)?;
        if !self.jobs.contains_key(&job.id) {
            self.next_order += 1;
            self.order.push(job.id.clone());
        }
        if !matches!(job.status.as_str(), "running" | "pausing" | "paused") {
            self.progress.remove(&job.id);
        }
        self.jobs.insert(job.id.clone(), saved);
        Ok(())
    }

    /// Loading a saved session changes its live view without writing a new checkpoint.
    pub fn mark_loaded(&mut self, id: &str) -> Result<Job> {
        let saved = self.jobs.get_mut(id).context("Missing session")?;
        saved.job.loaded = true;
        if saved.job.status == "running" {
            saved.job.status = "paused".into();
        }
        Ok(saved.job.clone())
    }

    fn last_sequence(path: &Path) -> Result<u64> {
        if !path.is_file() {
            return Ok(0);
        }
        Ok(saved_events(File::open(path)?)
            .last()
            .map_or(0, |(seq, _)| seq))
    }

    pub fn transition(&mut self, job: &mut Job, status: &str) -> Result<()> {
        job.status = status.into();
        if matches!(status, "stopped" | "failed") {
            job.updated = now();
            job.saved_status = status.into();
        }
        let events = if matches!(status, "queued" | "dispatching" | "preparing") {
            Vec::new()
        } else if status == "pausing" {
            vec![json!({"event":"status", "status":"pausing"})]
        } else {
            vec![json!({"event":"status", "status":job.public_status(), "samples":job.samples})]
        };
        self.save(job, events)
    }

    pub fn progress(&self, id: &str) -> Option<&Value> {
        self.progress.get(id)
    }

    pub fn events(&self, id: &str, since: u64) -> Result<Vec<Value>> {
        self.get(id)?;
        let file = match File::open(self.root.join(id).join("events.jsonl")) {
            // The song was just asked for and its first event is not written yet.
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            file => file?,
        };
        let mut events = Vec::new();
        for (seq, mut event) in saved_events(file) {
            if seq <= since {
                continue;
            }
            if event["event"] == "plan" {
                event
                    .as_object_mut()
                    .context("Invalid event")?
                    .remove("text");
            }
            events.push(event);
            if events.len() == 256 {
                break;
            }
        }
        Ok(events)
    }

    pub fn document(&self, name: &str, default: Value) -> Result<Value> {
        let path = self.root.join(format!("{name}.json"));
        match fs::read(path) {
            Ok(bytes) => Ok(serde_json::from_slice(&bytes)?),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(default),
            Err(error) => Err(error.into()),
        }
    }

    pub fn put_document(&self, name: &str, value: &Value) -> Result<()> {
        write_json(&self.root.join(format!("{name}.json")), value)
    }

    /// Reject stale attempts and duplicate facts before they can modify state or events.
    pub fn fact(&mut self, fact: &Value) -> Result<bool> {
        let Some(id) = fact["job"].as_str() else {
            return Ok(false);
        };
        let Ok(mut job) = self.get(id) else {
            return Ok(false);
        };
        let sequence = fact["sequence"].as_u64().unwrap_or(0);
        if fact["attempt"] != job.attempt
            || sequence <= job.engine_seq
            || !matches!(
                job.status.as_str(),
                "dispatching" | "running" | "pausing" | "preparing"
            )
        {
            return Ok(false);
        }
        if sequence != job.engine_seq + 1 {
            bail!(
                "Engine event gap for {id}: expected {}, received {sequence}",
                job.engine_seq + 1
            );
        }
        job.engine_seq = sequence;
        if let Some(elapsed) = fact["elapsed"]
            .as_f64()
            .filter(|value| value.is_finite() && *value >= 0.0)
        {
            job.elapsed = job.elapsed.max(elapsed);
        }
        let mut events = Vec::new();
        match fact["kind"].as_str().unwrap_or("") {
            "started" => {
                job.status = "running".into();
                events.push(
                    json!({"event":"status", "status":job.public_status(), "seed":fact["seed"]}),
                );
            }
            "progress" => {
                let event = fact["data"].clone();
                if event["event"] == "generation_progress" {
                    // Advance the validated engine sequence, but skip the event log
                    // and its fsync. Replaying old percentages would mislead listeners.
                    self.jobs.get_mut(id).context("Missing session")?.job = job;
                    self.progress.insert(id.to_owned(), event);
                    return Ok(true);
                }
                if event["event"] == "audio" {
                    let start = event["start"].as_u64().unwrap_or(u64::MAX);
                    let end = event["end"].as_u64().unwrap_or(0);
                    // A finished recording can take the place of what was played while it was
                    // made; it is never shorter.
                    let replaced = event["replaced"] == true && start == 0 && end >= job.samples;
                    if !replaced && (start != job.samples || end < start) {
                        bail!("Invalid committed audio range");
                    }
                    job.samples = end;
                    self.progress.remove(id);
                }
                events.push(event);
            }
            "checkpoint" => {
                let file = fact["file"].as_str().unwrap_or("");
                if file != format!("compute-{}.npz", job.attempt) {
                    bail!("Invalid checkpoint reference");
                }
                if fact["samples"].as_u64() != Some(job.samples) {
                    bail!("Checkpoint does not match committed audio");
                }
                job.checkpoint = Some(file.into());
                job.saved_samples = job.samples;
                job.saved_status = fact["status"].as_str().unwrap_or(&job.status).into();
                job.updated = now();
            }
            "finished" => {
                // A pause is acknowledged only after a checkpoint for this attempt exists.
                let saved =
                    job.checkpoint.as_deref() == Some(&format!("compute-{}.npz", job.attempt));
                job.status = match (fact["outcome"].as_str(), saved) {
                    (Some("complete"), true) => "complete",
                    (Some("paused"), true) => "paused",
                    _ => "failed",
                }
                .into();
                if job.status != "paused" {
                    job.intent = None;
                }
                if saved {
                    job.saved_status = job.status.clone();
                }
                events.push(json!({"event":"status", "status":job.status, "samples":job.samples}));
            }
            _ => bail!("Unknown execution fact"),
        }
        self.save(&job, events)?;
        Ok(true)
    }

    /// stop_after applies only after every member of the group has returned.
    /// A stopped member therefore remains paused while another member is still computing.
    pub fn finish_group(&mut self, ids: &[String]) -> Result<()> {
        for id in ids {
            let mut job = self.get(id)?;
            if job.status == "paused" && job.intent.as_deref() == Some("stop") {
                job.intent = None;
                self.transition(&mut job, "stopped")?;
            }
        }
        Ok(())
    }

    /// Never replay an uncertain GPU assignment automatically after a crash.
    pub fn recover(&mut self) -> Result<()> {
        for mut job in self.jobs()? {
            if matches!(
                job.status.as_str(),
                "running" | "pausing" | "dispatching" | "preparing"
            ) {
                // The song goes on at the ACE Music API and is paid for: resuming fetches it.
                if job.saved_status == "paused"
                    && job.options["model"] == acemusic::addons::API_MODEL
                {
                    job.samples = job.saved_samples;
                    job.intent = None;
                    self.transition(&mut job, "paused")?;
                    continue;
                }
                self.transition(&mut job, "failed")?;
                self.save(
                    &job,
                    vec![json!({
                        "event": "error",
                        "message": "Service or engine interrupted; execution was not replayed",
                    })],
                )?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TestDirectory(PathBuf);

    impl TestDirectory {
        fn new() -> Self {
            Self(std::env::temp_dir().join(format!("acemusic-store-{}", super::super::new_id())))
        }
    }

    impl Drop for TestDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn job() -> Job {
        Job {
            id: "a".repeat(32),
            status: "dispatching".into(),
            saved_status: "queued".into(),
            enqueued: true,
            loaded: true,
            options: json!({}),
            input: json!({}),
            parameter_contract: json!({}),
            song: json!({}),
            attempt: "b".repeat(32),
            checkpoint: None,
            samples: 0,
            saved_samples: 0,
            group_key: "group".into(),
            capacity: 1,
            updated: now(),
            elapsed: 0.0,
            intent: None,
            engine_seq: 0,
            reserved: false,
        }
    }

    #[test]
    fn only_the_songs_that_wait_are_handed_to_the_scheduler() {
        let directory = TestDirectory::new();
        let mut store = Store::open(&directory.0).unwrap();
        let mut waiting = Vec::new();
        for (n, status, enqueued) in [
            (1, "complete", false),
            (2, "queued", true),
            (3, "queued", false),
            (4, "running", true),
            (5, "queued", true),
        ] {
            let mut one = job();
            one.id = format!("{n:032}");
            one.status = status.into();
            one.enqueued = enqueued;
            if status == "queued" && enqueued {
                waiting.push(one.id.clone());
            }
            store.save(&one, Vec::new()).unwrap();
        }
        let found: Vec<_> = store.waiting().into_iter().map(|one| one.id).collect();
        assert_eq!(found, waiting);
    }

    #[test]
    fn progress_is_live_and_does_not_advance_the_event_cursor() -> Result<()> {
        let directory = TestDirectory::new();
        let mut store = Store::open(&directory.0)?;
        let job = job();
        store.save(&job, vec![])?;
        let mut fact = json!({"job":job.id,"attempt":job.attempt,"sequence":1,"kind":"started"});
        assert!(store.fact(&fact)?);
        fact["kind"] = json!("progress");
        for seq in 2..=3 {
            fact["sequence"] = json!(seq);
            fact["data"] =
                json!({"event":"generation_progress","stage":"dit","current":seq-1,"total":8});
            assert!(store.fact(&fact)?);
            assert!(!store.fact(&fact)?);
        }
        assert_eq!(store.progress(&job.id), Some(&fact["data"]));
        assert!(store.events(&job.id, 1)?.is_empty());
        assert!(Store::open(&directory.0)?.progress(&job.id).is_none());
        fact["sequence"] = json!(4);
        fact["data"] = json!({"event":"audio","start":0,"end":48000});
        assert!(store.fact(&fact)?);
        assert!(store.progress(&job.id).is_none());
        assert_eq!(store.events(&job.id, 1)?[0]["seq"], 2);
        Ok(())
    }

    #[test]
    fn a_song_just_asked_for_has_no_events_yet() -> Result<()> {
        let directory = TestDirectory::new();
        let mut store = Store::open(&directory.0)?;
        let job = job();
        store.save(&job, vec![])?;
        let _ = fs::remove_file(directory.0.join(&job.id).join("events.jsonl"));
        assert!(store.events(&job.id, 0)?.is_empty());
        assert!(store.events(&"c".repeat(32), 0).is_err());
        Ok(())
    }

    /// The disk was full or the computer went off in the middle of an event.
    #[test]
    fn a_half_written_event_is_passed_over() -> Result<()> {
        let directory = TestDirectory::new();
        let mut store = Store::open(&directory.0)?;
        let job = job();
        let event = |text: &str| json!({"event":"status", "text":text});
        store.save(&job, vec![event("one"), event("two")])?;
        let path = directory.0.join(&job.id).join("events.jsonl");
        let whole = fs::read(&path)?;
        let texts = |store: &Store| -> Result<Vec<(u64, String)>> {
            Ok(store
                .events(&job.id, 0)?
                .iter()
                .map(|one| {
                    (
                        one["seq"].as_u64().unwrap(),
                        one["text"].as_str().unwrap().into(),
                    )
                })
                .collect())
        };
        // Cut within a word, within a letter of several bytes, and zeros from a lost block.
        for end in [
            &b"{\"event\":\"sta"[..],
            "{\"text\":\"雨".as_bytes().split_last().unwrap().1,
            &[0; 16],
        ] {
            fs::write(&path, [&whole[..], end].concat())?;
            let mut store = Store::open(&directory.0)?;
            assert_eq!(texts(&store)?, [(1, "one".into()), (2, "two".into())]);
            store.save(&job, vec![event("three")])?;
            store.save(&job, vec![event("four")])?;
            assert_eq!(
                texts(&store)?,
                [
                    (1, "one".into()),
                    (2, "two".into()),
                    (3, "three".into()),
                    (4, "four".into())
                ]
            );
        }
        // Only the end of the line is missing: the event is there.
        fs::write(&path, &whole[..whole.len() - 1])?;
        let mut store = Store::open(&directory.0)?;
        store.save(&job, vec![event("three")])?;
        assert_eq!(
            texts(&store)?[1..],
            [(2, "two".into()), (3, "three".into())]
        );
        Ok(())
    }

    #[test]
    fn failed_library_write_restores_song_and_transcription_source() -> Result<()> {
        let directory = TestDirectory::new();
        let root = directory.0.join("versions");
        let mut store = Store::open(&root)?;
        let job = job();
        store.save(&job, vec![])?;
        let source = directory.0.join("cover-sources").join(&job.id);
        fs::create_dir_all(&source)?;
        fs::write(source.join("song.flac"), b"audio")?;
        // A directory in place of the document makes the final rename fail.
        fs::create_dir(root.join("library.json"))?;
        assert!(store.delete_song(&job.id, &json!({})).is_err());
        assert_eq!(fs::read(source.join("song.flac"))?, b"audio");
        assert!(store.get(&job.id).is_ok());
        assert!(Store::open(&root)?.get(&job.id).is_ok());
        Ok(())
    }

    #[cfg(windows)]
    #[test]
    fn deleting_waits_for_a_file_in_the_song_to_be_released() -> Result<()> {
        use std::os::windows::fs::OpenOptionsExt;
        let directory = TestDirectory::new();
        let root = directory.0.join("versions");
        let mut store = Store::open(&root)?;
        let job = job();
        store.save(&job, vec![])?;
        let audio = root.join(&job.id).join("audio.f32");
        fs::write(&audio, [0u8; 16])?;
        // As while the executor reads a playback range: the file is open and may not be
        // moved, which keeps Windows from moving its folder.
        let open = fs::OpenOptions::new()
            .read(true)
            .share_mode(1) // FILE_SHARE_READ
            .open(&audio)?;
        let release = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(300));
            drop(open);
        });
        store.delete_song(&job.id, &json!({}))?;
        release.join().unwrap();
        assert!(!root.join(&job.id).exists());
        assert!(store.get(&job.id).is_err());
        Ok(())
    }

    #[test]
    fn a_comment_is_public_only_when_the_song_has_one() -> Result<()> {
        let directory = TestDirectory::new();
        let mut store = Store::open(&directory.0)?;
        let mut song = job();
        song.song = json!({"title": "Song"});
        assert!(song.public()["song"].get("comment").is_none());
        song.song["comment"] = json!("");
        assert!(song.public()["song"].get("comment").is_none());
        song.song["comment"] = json!("Keep the second chorus");
        assert_eq!(song.public()["song"]["comment"], "Keep the second chorus");
        store.save(&song, vec![])?;
        drop(store);
        let reopened = Store::open(&directory.0)?;
        assert_eq!(
            reopened.get(&song.id)?.public()["song"]["comment"],
            "Keep the second chorus"
        );
        Ok(())
    }

    #[test]
    fn pause_requires_durable_checkpoint_and_fences_old_attempts() -> Result<()> {
        let directory = TestDirectory::new();
        let mut store = Store::open(&directory.0)?;
        let mut job = job();
        job.status = "pausing".into();
        job.intent = Some("stop".into());
        store.save(&job, vec![])?;
        let fact = json!({"job":job.id,"attempt":job.attempt,"sequence":1,"kind":"checkpoint",
                          "file":format!("compute-{}.npz",job.attempt),"samples":0});
        assert!(store.fact(&fact)?);
        assert!(!store.fact(&fact)?);
        let mut stale = fact.clone();
        stale["attempt"] = json!("old");
        stale["sequence"] = json!(2);
        assert!(!store.fact(&stale)?);
        assert!(
            store.fact(&json!({"job":job.id,"attempt":job.attempt,"sequence":2,
                                  "kind":"finished","outcome":"paused"}))?
        );
        assert_eq!(store.get(&job.id)?.status, "paused");
        store.finish_group(&[job.id.clone()])?;
        assert_eq!(store.get(&job.id)?.status, "stopped");
        assert_eq!(store.events(&job.id, 0)?.len(), 2);
        Ok(())
    }
    #[test]
    fn unacknowledged_pause_fails_and_restart_does_not_replay() -> Result<()> {
        let directory = TestDirectory::new();
        let mut store = Store::open(&directory.0)?;
        let job = job();
        store.save(&job, vec![])?;
        store.fact(&json!({"job":job.id,"attempt":job.attempt,"sequence":1,
                          "kind":"finished","outcome":"paused"}))?;
        assert_eq!(store.get(&job.id)?.status, "failed");
        store.save(&job, vec![])?;
        store.recover()?;
        assert_eq!(store.get(&job.id)?.status, "failed");
        Ok(())
    }

    #[test]
    fn files_preserve_events_collections_and_order_after_restart() -> Result<()> {
        let directory = TestDirectory::new();
        let mut store = Store::open(&directory.0)?;
        let mut first = job();
        first.song = json!({"title": "Original title", "rating": 1});
        store.save(
            &first,
            vec![json!({"event": "plan", "text": "private plan"})],
        )?;
        let mut second = first.clone();
        second.id = "c".repeat(32);
        store.save(&second, vec![])?;
        let prompts = json!({"prompts": [{"caption": "Saved prompt", "lyrics": "Words"}]});
        store.put_document("prompts", &prompts)?;
        drop(store);

        let mut reopened = Store::open(&directory.0)?;
        assert_eq!(
            reopened
                .jobs()?
                .iter()
                .map(|job| &job.id)
                .collect::<Vec<_>>(),
            vec![&first.id, &second.id]
        );
        assert_eq!(reopened.get(&first.id)?.song, first.song);
        assert_eq!(reopened.document("prompts", json!({}))?, prompts);
        reopened.save(&first, vec![json!({"event": "metadata"})])?;
        let events = reopened.events(&first.id, 0)?;
        assert_eq!(events[0]["seq"], 1);
        assert!(events[0].get("text").is_none());
        assert_eq!(events[1]["seq"], 2);

        let folder = directory.0.join(&first.id);
        let raw = fs::read_to_string(folder.join("events.jsonl"))?;
        assert!(raw.contains("private plan"));
        let metadata: Value = serde_json::from_slice(&fs::read(folder.join("session.json"))?)?;
        assert!(metadata.get("song").is_none());
        assert_eq!(
            serde_json::from_slice::<Value>(&fs::read(folder.join("song.json"))?)?,
            first.song
        );
        Ok(())
    }

    #[test]
    fn a_finished_recording_replaces_what_was_played_and_a_crash_keeps_a_paid_song() {
        let directory = TestDirectory::new();
        let mut store = Store::open(&directory.0).unwrap();
        let mut song = job();
        song.options = json!({"model": "acemusic-api"});
        let (id, attempt) = (song.id.clone(), song.attempt.clone());
        store.save(&song, vec![]).unwrap();
        let mut sequence = 0;
        let mut send = |store: &mut Store, mut fact: Value| {
            sequence += 1;
            fact["job"] = json!(id);
            fact["attempt"] = json!(attempt);
            fact["sequence"] = json!(sequence);
            store.fact(&fact)
        };
        let audio = |start: u64, end: u64, replaced: bool| {
            json!({"kind": "progress", "data":
                {"event": "audio", "start": start, "end": end, "replaced": replaced}})
        };
        assert!(send(&mut store, json!({"kind": "started"})).unwrap());
        assert!(send(&mut store, audio(0, 96000, false)).unwrap());
        let checkpoint = json!({"kind": "checkpoint", "file": format!("compute-{attempt}.npz"),
            "samples": 96000, "status": "paused"});
        assert!(send(&mut store, checkpoint).unwrap());
        assert!(send(&mut store, audio(0, 100000, true)).unwrap());
        assert_eq!(store.get(&id).unwrap().samples, 100000);
        // A recording is never replaced by a shorter one.
        assert!(send(&mut store, audio(0, 1000, true)).is_err());
        store.recover().unwrap();
        let kept = store.get(&id).unwrap();
        assert_eq!((kept.status.as_str(), kept.samples), ("paused", 96000));
    }
}
