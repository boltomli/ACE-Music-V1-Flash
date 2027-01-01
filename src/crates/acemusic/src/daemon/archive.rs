//! Several songs as one download: the page selects them, this makes a ZIP of their audio.

use super::{
    App,
    api::{EXPORT_FORMATS, Reply},
    new_id,
};
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::{collections::HashSet, fs, io, path::Path, time::Duration};
use zip::{CompressionMethod, ZipWriter, write::SimpleFileOptions};

const MOST: usize = 200;
/// A finished archive can be fetched again for this long. Then it is deleted.
const KEPT: Duration = Duration::from_secs(3600);

/// Export the songs named in `ids` and answer with the archive's address. Songs without audio
/// are left out and counted, and so are songs that are gone or cannot be exported.
pub(super) fn make(app: &App, data: &Value) -> Result<Value> {
    let format = data["format"].as_str().unwrap_or("flac");
    ensure!(EXPORT_FORMATS.contains(&format), "Unknown audio format");
    let ids: Vec<&str> = data["ids"]
        .as_array()
        .context("Choose songs to download")?
        .iter()
        .filter_map(Value::as_str)
        .collect();
    ensure!(!ids.is_empty(), "Choose songs to download");
    ensure!(ids.len() <= MOST, "Download at most {MOST} songs at once");
    clear(&app.root, KEPT);

    let name = format!("archive-{}.zip", new_id());
    let unfinished = app.root.join(format!("{name}.part"));
    let result = write(app, &ids, format, &unfinished);
    let songs = match result {
        Ok(songs) if songs > 0 => songs,
        other => {
            let _ = fs::remove_file(&unfinished);
            other?;
            anyhow::bail!("These songs have no audio yet");
        }
    };
    fs::rename(&unfinished, app.root.join(&name))?;
    let root = app.root.clone();
    std::thread::spawn(move || {
        std::thread::sleep(KEPT + Duration::from_secs(1));
        clear(&root, KEPT);
    });
    Ok(
        json!({"url": format!("/api/archives/{name}"), "songs": songs, "skipped": ids.len() - songs}),
    )
}

fn write(app: &App, ids: &[&str], format: &str, target: &Path) -> Result<usize> {
    let mut archive = ZipWriter::new(fs::File::create(target)?);
    // Compressed audio gains nothing from another pass.
    let options = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Stored)
        .large_file(true);
    let mut names = HashSet::new();
    let mut failed = None;
    for id in ids {
        let job = match app.get_session(id) {
            Ok(job) => job,
            // Deleted in another tab since it was selected.
            Err(error) if error.to_string().starts_with("No song") => continue,
            Err(error) => {
                failed = Some(error);
                continue;
            }
        };
        if job.samples == 0 {
            continue;
        }
        let file = format!("export-{}.{format}", new_id());
        let exported = app.root.join(id).join(&file);
        let made = app.engine().call(
            "export",
            json!({"id": id, "samples": job.samples, "format": format, "file": file}),
        );
        if let Err(error) = made {
            eprintln!("{id} is not in the archive: {error:#}");
            let _ = fs::remove_file(&exported);
            failed = Some(error);
            continue;
        }
        let title = file_name(job.song["title"].as_str().unwrap_or(""), &id[..8]);
        let name = (1..)
            .map(|n| match n {
                1 => format!("{title}.{format}"),
                n => format!("{title} ({n}).{format}"),
            })
            .find(|name| names.insert(name.to_lowercase()))
            .unwrap();
        archive.start_file(name, options)?;
        let copied =
            fs::File::open(&exported).and_then(|mut file| io::copy(&mut file, &mut archive));
        let _ = fs::remove_file(&exported);
        copied?;
    }
    archive.finish()?;
    // With nothing to download, the reason is worth more than "no audio yet".
    if let (true, Some(error)) = (names.is_empty(), failed) {
        return Err(error);
    }
    Ok(names.len())
}

/// The desktop app asks twice, once from the page and once to save, so the file stays.
pub(super) fn get(app: &App, name: &str) -> Result<Reply> {
    let id = name
        .strip_prefix("archive-")
        .and_then(|rest| rest.strip_suffix(".zip"))
        .filter(|id| id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit()));
    let path = app.root.join(name);
    ensure!(id.is_some() && path.is_file(), "This download has expired");
    let mut reply = Reply::file(path, "application/zip", false);
    reply.download = Some("attachment; filename=\"ACE Music.zip\"".into());
    Ok(reply)
}

/// Delete archives older than `kept`. The service starts by deleting them all.
pub(super) fn clear(root: &Path, kept: Duration) {
    for entry in fs::read_dir(root).into_iter().flatten().flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        let ours =
            name.starts_with("archive-") && (name.ends_with(".zip") || name.ends_with(".zip.part"));
        let old = entry
            .metadata()
            .and_then(|data| data.modified())
            .is_ok_and(|time| time.elapsed().is_ok_and(|age| age >= kept));
        if ours && old {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// A title as a file name every system accepts.
pub(super) fn file_name(title: &str, fallback: &str) -> String {
    let safe: String = title
        .chars()
        .take(80)
        .map(|c| {
            if c.is_control() || r#"/\:*?"<>|"#.contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    match safe.trim_matches([' ', '.']) {
        "" => format!("acemusic-{fallback}"),
        name => name.to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titles_become_safe_file_names() {
        assert_eq!(file_name("../夏天: 海?", "1234abcd"), "_夏天_ 海_");
        assert_eq!(file_name(" .. ", "1234abcd"), "acemusic-1234abcd");
    }

    #[test]
    fn only_old_archives_are_cleared() {
        let folder = std::env::temp_dir().join(format!("ace-archive-{}", new_id()));
        fs::create_dir(&folder).unwrap();
        let names = ["archive-a.zip", "archive-b.zip", "library.json"];
        for name in names {
            fs::write(folder.join(name), "x").unwrap();
        }
        let old = std::time::SystemTime::now() - KEPT * 2;
        for name in ["archive-a.zip", "library.json"] {
            let file = fs::File::options()
                .write(true)
                .open(folder.join(name))
                .unwrap();
            file.set_modified(old).unwrap();
        }
        clear(&folder, KEPT);
        let left = names.map(|name| folder.join(name).exists());
        assert_eq!(left, [false, true, true]);
        // The service starts without any; the songs beside them are not touched.
        clear(&folder, Duration::ZERO);
        let left = names.map(|name| folder.join(name).exists());
        fs::remove_dir_all(&folder).unwrap();
        assert_eq!(left, [false, false, true]);
    }
}
