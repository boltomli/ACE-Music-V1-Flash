//! The logs as the page shows, copies, exports and reports them.
//!
//! What leaves this module may end up in a public issue, so names, private folders and
//! keys are taken out here, once, before any of it reaches the page.
use super::{App, service_log};
use anyhow::Result;
use serde_json::{Value, json};
use std::{
    fs,
    io::{Read, Seek, SeekFrom},
    path::Path,
};

/// Lines the page shows, and how much of each file is read for them.
const LINES: usize = 400;
const TAIL: u64 = 2 << 20;

fn tail(path: &Path) -> Option<String> {
    let mut file = fs::File::open(path).ok()?;
    let length = file.metadata().ok()?.len();
    let from = length.saturating_sub(TAIL);
    file.seek(SeekFrom::Start(from)).ok()?;
    let mut bytes = Vec::new();
    file.take(TAIL).read_to_end(&mut bytes).ok()?;
    let text = String::from_utf8_lossy(&bytes);
    // The first line of a cut file is a piece of one.
    Some(match text.split_once('\n') {
        Some((_, rest)) if from > 0 => rest.to_string(),
        _ => text.into_owned(),
    })
}

/// A graphics library names every program it compiles: hundreds of lines that say nothing.
fn noise(line: &str) -> bool {
    line.trim().is_empty() || line.starts_with("ggml_metal_library_compile_pipeline")
}

fn faulty(line: &str) -> bool {
    let lower = line.to_lowercase();
    [
        "error",
        "failed",
        "traceback",
        "panicked",
        "exited",
        "out of memory",
        "| warn",
    ]
    .iter()
    .any(|word| lower.contains(word))
}

fn ends_path(c: char) -> bool {
    c.is_whitespace()
        || matches!(
            c,
            '"' | '\'' | ',' | ';' | ')' | '(' | '>' | '<' | '|' | ']' | '`'
        )
}

/// Which secrets and private places a text may name.
struct Private {
    /// Folders with a short name of their own, longest first.
    folders: Vec<(String, &'static str)>,
    user: Option<String>,
}

impl Private {
    fn of(app: &App) -> Self {
        let mut folders = Vec::new();
        for (value, name) in [
            (app.launch_options["models"].as_str(), "<models>"),
            (app.launch_options["out"].as_str(), "<songs>"),
            (app.root.to_str(), "<songs>"),
        ] {
            if let Some(folder) = value.map(|v| v.trim_end_matches(['/', '\\']))
                && Path::new(folder).is_absolute()
                && Path::new(folder).components().count() > 2
            {
                folders.push((folder.to_string(), name));
            }
        }
        let home = crate::service::home();
        if home.components().count() > 1 {
            folders.push((home.to_string_lossy().into_owned(), "~"));
        }
        folders.sort_by_key(|(folder, _)| std::cmp::Reverse(folder.len()));
        let user = home
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .filter(|name| name.chars().count() > 2 && name != "root");
        Self { folders, user }
    }

    fn clean(&self, line: &str) -> String {
        let mut text = line.to_string();
        for (folder, name) in &self.folders {
            text = replace_folder(&text, folder, name);
        }
        for home in ["/Users/", "/home/", "/Volumes/", "/media/", "\\Users\\"] {
            text = hide_after(&text, home, |c| ends_path(c) || c == '/' || c == '\\', "…");
        }
        text = shorten_home(&text);
        for key in ["hf_", "sk-", "ghp_", "gho_", "github_pat_", "Bearer "] {
            text = hide_after(
                &text,
                key,
                |c| !(c.is_alphanumeric() || "-_.".contains(c)),
                "…",
            );
        }
        if let Some(user) = &self.user {
            text = replace_word(&text, user, "<user>");
        }
        text.split_inclusive(char::is_whitespace)
            .map(|word| if mail(word) { "<email> " } else { word })
            .collect::<String>()
            .trim_end()
            .to_string()
    }
}

/// `folder` as a whole path or the start of one, not the start of a longer name.
fn replace_folder(text: &str, folder: &str, name: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find(folder) {
        let after = &rest[at + folder.len()..];
        out.push_str(&rest[..at]);
        let whole = after
            .chars()
            .next()
            .is_none_or(|c| c == '/' || c == '\\' || c == ':' || ends_path(c));
        out.push_str(if whole { name } else { folder });
        rest = after;
    }
    out + rest
}

/// Replace what follows each `start`, up to a character `end` accepts.
fn hide_after(text: &str, start: &str, end: impl Fn(char) -> bool, with: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find(start) {
        // `task-…` is not a key: one begins a word.
        let begins = !start.ends_with(['-', '_'])
            || !rest[..at]
                .chars()
                .next_back()
                .is_some_and(char::is_alphanumeric);
        let from = at + start.len();
        let length = rest[from..].find(&end).unwrap_or(rest.len() - from);
        out.push_str(&rest[..from]);
        let hidden = begins && length > 0;
        out.push_str(if hidden {
            with
        } else {
            &rest[from..from + length]
        });
        rest = &rest[from + length..];
    }
    out + rest
}

/// `~/a/b/c.log` keeps its first sign and its last name: folders tell what someone works on.
fn shorten_home(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find(['~']) {
        let length = rest[at..].find(ends_path).unwrap_or(rest.len() - at);
        let path = &rest[at..at + length];
        out.push_str(&rest[..at]);
        let names: Vec<_> = path
            .split(['/', '\\'])
            .filter(|name| !name.is_empty())
            .collect();
        if names.len() > 2 {
            out.push_str("~/…/");
            out.push_str(names[names.len() - 1]);
        } else {
            out.push_str(path);
        }
        rest = &rest[at + length..];
    }
    out + rest
}

fn replace_word(text: &str, word: &str, with: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find(word) {
        let after = &rest[at + word.len()..];
        let inside = rest[..at]
            .chars()
            .next_back()
            .is_some_and(char::is_alphanumeric)
            || after.chars().next().is_some_and(char::is_alphanumeric);
        out.push_str(&rest[..at]);
        out.push_str(if inside { word } else { with });
        rest = after;
    }
    out + rest
}

fn mail(word: &str) -> bool {
    word.trim()
        .split_once('@')
        .is_some_and(|(name, host)| !name.is_empty() && host.contains('.') && !host.contains('/'))
}

fn lines(app: &App, text: &str) -> Vec<String> {
    let private = Private::of(app);
    text.lines()
        .filter(|line| !noise(line))
        .map(|line| private.clean(line))
        .collect()
}

/// The program, the computer and what runs on it, in English for whoever reads the report.
fn system(app: &App) -> Value {
    let info = app.info.lock().unwrap().clone();
    let hardware = app.hardware.lock().unwrap().clone();
    let platform = hardware["platform"].as_str().map_or_else(
        || format!("{} {}", std::env::consts::OS, std::env::consts::ARCH),
        String::from,
    );
    let mut rows = vec![
        json!(["ACE Music", env!("CARGO_PKG_VERSION")]),
        json!(["System", platform]),
    ];
    let mut add = |name: &str, value: &Value| {
        let value = value
            .as_str()
            .map(String::from)
            .or_else(|| value.as_f64().map(|n| n.to_string()));
        if let Some(value) = value.filter(|value| !value.is_empty()) {
            rows.push(json!([name, value]));
        }
    };
    add("Computer", &hardware["device"]);
    for gpu in app.launch["hardware"]["gpus"]
        .as_array()
        .into_iter()
        .flatten()
    {
        let gib = gpu["total_bytes"].as_f64().unwrap_or(0.0) / 1073741824.0;
        let name = gpu["name"].as_str().unwrap_or("");
        add("GPU", &json!(format!("{name}, {gib:.0} GiB")));
    }
    add("Model", &info["model"]);
    add("Language model", &info["lm_backend"]);
    add("Audio", &info["audio_backend"]);
    add("Precision", &info["flash_precision"]);
    add("Models are", &info["readiness"]);
    json!(rows)
}

/// `GET /api/logs`: the last lines, for the page and for a report.
pub(super) fn recent(app: &App, errors: bool) -> Result<Value> {
    let text = service_log().and_then(|path| tail(&path));
    let mut found = lines(app, text.as_deref().unwrap_or(""));
    if errors {
        found.retain(|line| faulty(line));
    }
    let from = found.len().saturating_sub(LINES);
    let marked: Vec<_> = found[from..]
        .iter()
        .map(|line| json!({"text": line, "error": faulty(line)}))
        .collect();
    // A service started in a terminal writes there and has no file.
    Ok(json!({"available": text.is_some(), "lines": marked, "system": system(app)}))
}

/// `GET /api/logs/export`: the service's log, the installer's and the model processes'.
pub(super) fn export(app: &App) -> Result<String> {
    let mut out = String::new();
    for row in system(app).as_array().into_iter().flatten() {
        out += &format!(
            "{}: {}\n",
            row[0].as_str().unwrap_or(""),
            row[1].as_str().unwrap_or("")
        );
    }
    let mut files = Vec::new();
    if let Some(log) = service_log() {
        files.push(log.with_file_name("setup.log"));
        files.push(log);
    }
    if let Ok(folder) = fs::read_dir(app.root.join("logs")) {
        let mut own: Vec<_> = folder
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| path.extension().is_some_and(|kind| kind == "log"))
            .collect();
        own.sort();
        files.extend(own);
    }
    for path in files {
        let Some(text) = tail(&path) else { continue };
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        out += &format!("\n===== {name} =====\n{}\n", lines(app, &text).join("\n"));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn private() -> Private {
        Private {
            folders: vec![
                ("/Users/mona/work/secret/weights".into(), "<models>"),
                ("/Users/mona".into(), "~"),
            ],
            user: Some("mona".into()),
        }
    }

    #[test]
    fn a_line_loses_names_folders_and_keys() {
        for (line, expected) in [
            (
                "loading /Users/mona/work/secret/weights/dit, ready",
                "loading <models>/dit, ready",
            ),
            (
                "(see /Users/mona/client/album/logs/lm.log); next",
                "(see ~/…/lm.log); next",
            ),
            ("cache at /Users/mona/Music", "cache at ~/Music"),
            ("moved to /Users/monalisa/x", "moved to /Users/…/x"),
            ("on /Volumes/Private/x.wav", "on /Volumes/…/x.wav"),
            (r"C:\Users\Ann\song.wav", r"C:\Users\…\song.wav"),
            ("token hf_AbC123 refused", "token hf_… refused"),
            ("Authorization: Bearer abc.def-1", "Authorization: Bearer …"),
            ("task-12 sk-proj-99z", "task-12 sk-…"),
            ("user mona, monad", "user <user>, monad"),
            ("mail me at a.b@example.com", "mail me at <email>"),
            (
                "song d5e6a36a complete: 12 s",
                "song d5e6a36a complete: 12 s",
            ),
        ] {
            assert_eq!(private().clean(line), expected);
        }
    }

    #[test]
    fn faults_are_told_from_progress_and_noise() {
        assert!(faulty("17:29 | ERROR | engine | model warm-up failed"));
        assert!(!faulty("12:32 | INFO | pipeline | decoder window 0-768"));
        assert!(noise("ggml_metal_library_compile_pipeline: loaded x"));
        assert!(!noise("Warmup dit: warmed"));
    }

    #[test]
    fn a_long_file_is_read_from_a_whole_line() {
        let path = std::env::temp_dir().join(format!("acemusic-log-{}", std::process::id()));
        fs::write(&path, format!("{}\nlast line\n", "x".repeat(TAIL as usize))).unwrap();
        assert_eq!(tail(&path).unwrap(), "last line\n");
        fs::remove_file(path).unwrap();
        assert!(tail(Path::new("/nonexistent/log")).is_none());
    }
}
