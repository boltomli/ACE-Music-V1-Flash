//! Client-side workflows and result formatting; all model operations use the HTTP API.
use crate::{Interrupted, interrupted, score, service::Service, terminal};
mod cover;
mod lyrics;
mod output;
mod pictures;
mod profile;
mod project;
mod prompts;
mod reference;
mod service_control;
mod songs;
mod stems;
mod video;
use anyhow::{Context, Result, bail};
use clap::ArgMatches;
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    fs,
    io::{self, IsTerminal, Read, Write},
    path::{Path, PathBuf},
    thread,
    time::{Duration, Instant},
};
use unicode_casefold::UnicodeCaseFold;
pub(crate) use video::THEMES;

const EXAMPLES: &str = include_str!("../../../../acemusic/data/examples.json");
const FINISHED: &[&str] = &["complete", "stopped", "failed", "paused"];
const SHEETSAGE_GUIDE: &str = include_str!("../assets/sheetsage2.txt");

pub struct Client<'a> {
    args: &'a ArgMatches,
    service: Service,
    quiet: bool,
    json: bool,
}

fn string(value: &Value) -> &str {
    value.as_str().unwrap_or("")
}
fn rows(value: &Value) -> Result<&Vec<Value>> {
    value
        .as_array()
        .context("Expected a JSON array from the service")
}
fn id(value: &Value) -> Result<&str> {
    value["id"]
        .as_str()
        .context("Service response has no song ID")
}
fn is_combining_or_format(c: char) -> bool {
    matches!(
        c,
        '\u{0300}'..='\u{036F}'
            | '\u{0610}'..='\u{061A}'
            | '\u{061C}'
            | '\u{064B}'..='\u{065F}'
            | '\u{0670}'
            | '\u{06D6}'..='\u{06ED}'
            | '\u{200B}'..='\u{200F}'
            | '\u{202A}'..='\u{202E}'
            | '\u{2066}'..='\u{2069}'
            | '\u{FEFF}'
    )
}
fn cell_width(value: &str) -> usize {
    value
        .chars()
        .filter(|c| !is_combining_or_format(*c))
        .count()
}
fn search_fold(text: &str) -> String {
    let mut out = String::new();
    for c in text.case_fold() {
        match c {
            '\u{064B}'..='\u{065F}'
            | '\u{0670}'
            | '\u{06D6}'..='\u{06ED}'
            | '\u{0640}'
            | '\u{061C}'
            | '\u{200B}'..='\u{200F}'
            | '\u{202A}'..='\u{202E}'
            | '\u{2066}'..='\u{2069}'
            | '\u{FEFF}' => {}
            'أ' | 'إ' | 'آ' | 'ٱ' => out.push('ا'),
            '٠'..='٩' => {
                out.push(char::from_u32('0' as u32 + (c as u32 - '٠' as u32)).unwrap_or(c))
            }
            '۰'..='۹' => {
                out.push(char::from_u32('0' as u32 + (c as u32 - '۰' as u32)).unwrap_or(c))
            }
            _ => out.push(c),
        }
    }
    out
}
fn short(value: &str) -> String {
    value.chars().take(8).collect()
}
fn truncate(value: &str, n: usize) -> String {
    let mut out = String::new();
    let mut base_count = 0usize;
    for c in value.chars() {
        if is_combining_or_format(c) {
            if base_count > 0 {
                out.push(c);
            }
        } else {
            if base_count >= n {
                break;
            }
            base_count += 1;
            out.push(c);
        }
    }
    out
}
fn duration(seconds: &Value) -> String {
    let value = seconds.as_f64().unwrap_or(0.0).round_ties_even() as u64;
    format!("{}:{:02}", value / 60, value % 60)
}
fn round_seconds(samples: u64) -> f64 {
    (samples as f64 / 480.0).round_ties_even() / 100.0
}

fn table(headers: &[&str], records: Vec<Vec<String>>) -> String {
    let mut widths: Vec<_> = headers.iter().map(|s| cell_width(s)).collect();
    for row in &records {
        for (index, value) in row.iter().enumerate() {
            widths[index] = widths[index].max(cell_width(value));
        }
    }
    std::iter::once(headers.iter().map(|s| s.to_string()).collect())
        .chain(records)
        .map(|row: Vec<String>| {
            row.iter()
                .enumerate()
                .map(|(i, v)| format!("{v}{}", " ".repeat(widths[i] - cell_width(v))))
                .collect::<Vec<_>>()
                .join("   ")
                .trim_end()
                .to_string()
        })
        .collect::<Vec<_>>()
        .join("\n")
}

impl<'a> Client<'a> {
    pub fn new(args: &'a ArgMatches) -> Result<Self> {
        Ok(Self {
            args,
            service: Service::new()?,
            quiet: args.get_flag("quiet"),
            json: args.get_flag("json"),
        })
    }
    fn option(&self, name: &str) -> Option<&str> {
        self.args
            .try_get_one::<String>(name)
            .ok()
            .flatten()
            .map(String::as_str)
    }
    fn flag(&self, name: &str) -> bool {
        self.args
            .try_get_one::<bool>(name)
            .ok()
            .flatten()
            .copied()
            .unwrap_or(false)
    }
    fn required(&self, name: &str) -> &str {
        self.option(name).expect("clap validated required argument")
    }
    fn say(&self, text: impl std::fmt::Display) {
        if !self.quiet {
            eprintln!("{text}");
        }
    }
    fn interactive(&self) -> bool {
        terminal::enabled(self.quiet, self.json)
    }
    fn emit(&self, value: &Value, text: impl AsRef<str>) -> Result<()> {
        let mut stdout = io::stdout().lock();
        if self.json {
            writeln!(stdout, "{}", serde_json::to_string_pretty(value)?)?;
        } else if !text.as_ref().is_empty() {
            writeln!(stdout, "{}", text.as_ref())?;
        }
        Ok(())
    }
    fn get(&self, path: &str) -> Result<Value> {
        self.service.call("GET", path, None)
    }
    fn post(&self, path: &str, value: Value) -> Result<Value> {
        self.service.call("POST", path, Some(&value))
    }
    fn ensure(&self) -> Result<()> {
        self.service.ensure(self.quiet)
    }

    pub fn execute(&self, name: &str) -> Result<()> {
        if matches!(
            name,
            "run" | "resume" | "retake" | "replace" | "remix" | "rerender" | "export"
        ) {
            // Reject invalid export options before queuing any model work.
            score::format(self.option("score-format"), self.option("score-output"))?;
            if self.option("score-output") == Some("-") {
                bail!(
                    "--score-output needs a file path; stdout is reserved for the audio or result"
                );
            }
            let binary_stdout = self.option("output") == Some("-")
                || (self.option("output").is_none() && !io::stdout().is_terminal() && !self.json);
            if binary_stdout
                && self.option("score-format").is_some()
                && self.option("score-output").is_none()
            {
                bail!("Set --score-output FILE when audio is written to stdout");
            }
        }
        match name {
            "examples" => self.examples(),
            "profile" => self.profile(),
            "ps" => self.ps(),
            "service-stop" => self.shutdown(),
            "service-start" => self.start_service(),
            "run" => self.run(),
            "prompt" => self.prompt(),
            "list" => self.list(),
            "show" => self.show(),
            "score" => self.score(),
            "lyrics" => self.timed_lyrics(),
            "separate" => self.separate(),
            "picture" => self.picture(),
            "video" => self.video(),
            "project" => self.project(),
            "pause" | "stop" | "resume" => self.control(name),
            "retake" => self.retake(),
            "replace" => self.replace(),
            "remix" => self.remix(),
            "rerender" => self.rerender(),
            "encode" => self.encode(),
            "reference" => self.reference(),
            "export" => self.export(),
            "upload" => self.upload(),
            "edit" => self.edit(),
            "plan" => self.plan(),
            "sheetsage2" => self.sheetsage2(),
            _ => bail!("Unknown command {name}"),
        }
    }

    fn library(&self, limit: usize) -> Result<Vec<Value>> {
        let mut result = Vec::new();
        loop {
            let page = self.get(&format!("/api/sessions?offset={}", result.len()))?;
            let items = rows(&page["sessions"])?;
            result.extend_from_slice(items);
            if page["more"] != true || (limit > 0 && result.len() >= limit) {
                break;
            }
            if items.is_empty() {
                bail!("The service returned an empty page with more=true");
            }
        }
        if limit > 0 {
            result.truncate(limit);
        }
        Ok(result)
    }

    fn song_id(&self, reference: &str) -> Result<String> {
        if reference.len() == 32
            && reference
                .bytes()
                .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
        {
            return Ok(reference.into());
        }
        let wanted = search_fold(reference);
        let (mut found, mut begun) = (Vec::new(), Vec::new());
        let mut unique = HashSet::new();
        for row in self.library(0)? {
            let key = id(&row)?;
            if !unique.insert(key.to_string()) {
                continue;
            }
            if search_fold(string(&row["title"])) == wanted {
                found.push(row);
            } else if key.starts_with(reference) {
                begun.push(row);
            }
        }
        // A title such as "2024" can also be how the ids of other songs begin.
        if found.is_empty() {
            found = begun;
        }
        match found.len() {
            0 => bail!("No song matches '{reference}'. `acemusic list` shows the library."),
            1 => Ok(id(&found[0])?.into()),
            count => bail!(
                "'{reference}' matches {count} songs: {}. Give more of the id.",
                found
                    .iter()
                    .take(5)
                    .map(|r| format!("{} ({})", short(string(&r["id"])), string(&r["title"])))
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
        }
    }

    fn details(&self, key: &str) -> Result<Value> {
        let song = self.get(&format!("/api/sessions/{key}"))?;
        let mut events = Vec::new();
        let status = loop {
            let page = self.get(&format!(
                "/api/sessions/{key}/events?since={}",
                events.len()
            ))?;
            let items = rows(&page["events"])?;
            events.extend_from_slice(items);
            if items.len() < 256 {
                break page["status"].clone();
            }
        };
        let plan = events
            .iter()
            .rev()
            .find(|e| e["event"] == "metadata")
            .map(|e| e["metadata"].clone())
            .unwrap_or(json!({}));
        let score = events
            .iter()
            .rev()
            .find(|e| e["event"] == "abc" || e["event"] == "abc_final")
            .map(|e| string(&e["text"]).trim())
            .unwrap_or("");
        let samples = events
            .iter()
            .filter(|e| e["event"] == "audio")
            .filter_map(|e| e["end"].as_u64())
            .max()
            .unwrap_or(0);
        let options = &song["options"];
        Ok(
            json!({"id":key, "title":song["song"]["title"], "status":status, "seconds":round_seconds(samples),
            "caption":options.get("caption").unwrap_or(&json!("")), "lyrics":options.get("lyrics").unwrap_or(&json!("")),
            "seed":options["seed"], "uploaded":options["upload"], "plan":plan, "score":score,
            "workspace":song["song"]["workspace"], "rating":song["song"]["rating"]}),
        )
    }

    fn follow(&self, key: &str, stop_on_interrupt: bool) -> Result<String> {
        self.follow_on(key, stop_on_interrupt, 0)
    }

    /// Follow a song that goes on. What went wrong in the first `before` events is over.
    fn follow_on(&self, key: &str, stop_on_interrupt: bool, before: usize) -> Result<String> {
        let mut seen = 0;
        let mut plan_shown = false;
        let mut progress = self.interactive().then(terminal::Progress::new);
        if let Some(display) = progress.as_mut()
            && let Ok(Some(abc)) = self.args.try_get_one::<bool>("abc")
        {
            display.set_score_requested(
                *abc || self.option("score").is_some() || self.option("cover").is_some(),
            );
        }
        loop {
            if interrupted() {
                // Clear the live row before stop confirmations or HTTP errors are printed.
                drop(progress.take());
                if stop_on_interrupt {
                    self.post(&format!("/api/sessions/{key}/stop"), json!({}))?;
                    self.say(format!("Stopped song {}", short(key)));
                }
                bail!(Interrupted);
            }
            let page = self.get(&format!("/api/sessions/{key}/events?since={seen}"))?;
            for (place, event) in rows(&page["events"])?.iter().enumerate() {
                if event["event"] == "error" && seen + place < before {
                    continue;
                }
                if let Some(display) = progress.as_mut() {
                    if event["event"] == "error" {
                        bail!("{}", string(&event["message"]));
                    }
                    if event["event"] != "metadata" || !plan_shown {
                        display.event(event);
                    }
                    plan_shown |= event["event"] == "metadata";
                    continue;
                }
                match string(&event["event"]) {
                    "metadata" if !plan_shown => {
                        plan_shown = true;
                        self.say(format!("Plan: {}", event["metadata"]));
                    }
                    "stage_end" if event["stage"] == "abc" => {
                        self.say(format!("Score: {}", string(&event["reason"])))
                    }
                    "audio" => self.say(format!(
                        "Audio: {:.1} s",
                        event["end"].as_f64().unwrap_or(0.0) / 48000.0
                    )),
                    "warning" => self.say(format!("Warning: {}", string(&event["message"]))),
                    "error" => bail!("{}", string(&event["message"])),
                    _ => {}
                }
            }
            seen += rows(&page["events"])?.len();
            let status = string(&page["status"]);
            if FINISHED.contains(&status) {
                if let Some(display) = progress.as_mut() {
                    display.finish(status);
                }
                return Ok(status.into());
            }
            if let Some(display) = progress.as_mut() {
                display.draw(status);
            }
            thread::sleep(Duration::from_millis(500));
        }
    }
}

fn read_text(path: &str) -> Result<String> {
    let text = if path == "-" {
        let mut text = String::new();
        io::stdin().read_to_string(&mut text)?;
        text
    } else {
        fs::read_to_string(path).with_context(|| format!("Cannot read {path}"))?
    };
    Ok(normalize_newlines(text))
}

fn normalize_newlines(text: String) -> String {
    // Universal newlines: Windows lyric files (CRLF) read the same as Unix ones.
    text.replace("\r\n", "\n").replace('\r', "\n")
}

fn stdin_ready() -> bool {
    if io::stdin().is_terminal() {
        return false;
    }
    #[cfg(unix)]
    {
        // poll checks readiness without consuming input or hanging on an idle agent pipe.
        let mut descriptor = libc::pollfd {
            fd: libc::STDIN_FILENO,
            events: libc::POLLIN,
            revents: 0,
        };
        unsafe { libc::poll(&mut descriptor, 1, 200) > 0 }
    }
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Storage::FileSystem::{
            FILE_TYPE_DISK, FILE_TYPE_PIPE, GetFileType,
        };
        use windows_sys::Win32::System::Pipes::PeekNamedPipe;
        let handle = io::stdin().as_raw_handle();
        if handle.is_null() {
            return false;
        }
        match unsafe { GetFileType(handle) } {
            // A redirected file is read to its end without waiting.
            FILE_TYPE_DISK => true,
            FILE_TYPE_PIPE => {
                // The same question poll answers on Unix: is there something to read
                // within 200 ms, without consuming it or waiting on an idle agent pipe?
                let deadline = std::time::Instant::now() + std::time::Duration::from_millis(200);
                loop {
                    let mut available = 0u32;
                    let peeked = unsafe {
                        PeekNamedPipe(
                            handle,
                            std::ptr::null_mut(),
                            0,
                            std::ptr::null_mut(),
                            &mut available,
                            std::ptr::null_mut(),
                        )
                    };
                    // A failed peek is a writer that has closed: reading ends at once.
                    if peeked == 0 || available > 0 {
                        return true;
                    }
                    if std::time::Instant::now() >= deadline {
                        return false;
                    }
                    std::thread::sleep(std::time::Duration::from_millis(10));
                }
            }
            _ => false,
        }
    }
    #[cfg(not(any(unix, windows)))]
    {
        false
    }
}
