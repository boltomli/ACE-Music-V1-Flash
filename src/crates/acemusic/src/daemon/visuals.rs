//! The music video of a song: what the model wrote, for the page to draw, and the file the
//! page encodes. The page sends the file in pieces, so neither side holds all of it.
use super::{App, api::Reply, new_id};
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs,
    io::{ErrorKind, Seek, SeekFrom, Write},
    path::Path,
    sync::Mutex,
};

/// The last film exported from the song, and the one being written.
const VIDEO: &str = "video.mp4";
const PARTIAL: &str = "video-partial.mp4";
/// How the person cut the film, and the pictures and videos they put into it.
const EDIT: &str = "video-edit.json";
const MEDIA: &str = "video-media";
/// An edit of a long song with hundreds of cuts stays far below this.
pub(super) const EDIT_LIMIT: usize = 1 << 20;

/// The largest piece the page may send at once.
pub(super) const PIECE_LIMIT: usize = 16 << 20;

/// The tokens, latent and score behind a song's audio. A recording from elsewhere has none.
pub(super) fn model_data(
    app: &App,
    id: &str,
    checkpoint: Option<&str>,
    elapsed: f64,
) -> Result<Reply> {
    let file = format!("visuals-{}.json", new_id());
    app.engine().call(
        "visuals",
        json!({"id": id, "checkpoint": checkpoint, "seconds": elapsed, "file": file}),
    )?;
    Ok(Reply::file(
        app.root.join(id).join(file),
        "application/json; charset=utf-8",
        true,
    ))
}

/// Delete what an export left behind when its page was closed. Called while none can run.
pub(super) fn clear(root: &Path) {
    for entry in fs::read_dir(root).into_iter().flatten().flatten() {
        let _ = fs::remove_file(entry.path().join(PARTIAL));
        for file in fs::read_dir(entry.path().join(MEDIA))
            .into_iter()
            .flatten()
            .flatten()
        {
            if file.file_name().to_string_lossy().ends_with(".partial") {
                let _ = fs::remove_file(file.path());
            }
        }
    }
}

/// The exported film's size and when it was made, in seconds.
pub(super) fn made(directory: &Path) -> Option<(u64, f64)> {
    let file = fs::metadata(directory.join(VIDEO)).ok()?;
    let made = file.modified().ok()?.duration_since(std::time::UNIX_EPOCH);
    Some((file.len(), made.ok()?.as_secs_f64()))
}

/// How far the film an agent asked for is, as the browser that draws it says: its run and the state.
static MAKING: Mutex<Option<(String, Value)>> = Mutex::new(None);

/// `POST video?run=RUN&done=0.4`, `&finished=BYTES` or `&error=TEXT`.
pub(super) fn tell(query: &HashMap<String, String>) -> Value {
    let number = |key: &str| query.get(key).and_then(|value| value.parse::<f64>().ok());
    let state = json!({"done": number("done"), "finished": number("finished").map(|bytes| bytes as u64), "error": query.get("error")});
    *MAKING.lock().unwrap() = Some((query["run"].clone(), state));
    json!({"heard": true})
}

/// The state of a run, or null before its browser has said anything.
pub(super) fn making(run: &str) -> Value {
    let making = MAKING.lock().unwrap();
    making
        .as_ref()
        .filter(|(known, _)| known == run)
        .map_or(Value::Null, |(_, state)| state.clone())
}

/// The size of the exported film, or null.
pub(super) fn exported(directory: &Path) -> Value {
    fs::metadata(directory.join(VIDEO)).map_or(Value::Null, |file| json!(file.len()))
}

/// `POST video?at=N` stores a piece at byte N, `?finish=N` publishes a file of N bytes and
/// `?cancel=1` drops an unfinished one. A piece at 0 starts a new file.
pub(super) fn receive(
    directory: &Path,
    query: &HashMap<String, String>,
    body: &[u8],
) -> Result<Value> {
    store(
        &directory.join(PARTIAL),
        &directory.join(VIDEO),
        query,
        body,
    )
}

/// The mix of a project as it is sent, to be written in another format.
pub(super) fn receive_sound(
    directory: &Path,
    query: &HashMap<String, String>,
    body: &[u8],
) -> Result<Value> {
    store(
        &directory.join("mix-partial.wav"),
        &directory.join("mix.wav"),
        query,
        body,
    )
}

/// What a file the person adds may be, by the end of its name.
fn media_type(name: &str) -> Option<&'static str> {
    let (id, extension) = name.split_once('.')?;
    // The page makes the name; nothing else reaches the disk.
    if id.len() != 32
        || !id
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
    {
        return None;
    }
    Some(match extension {
        "png" => "image/png",
        "jpg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "avif" => "image/avif",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "mkv" => "video/x-matroska",
        "wav" => "audio/wav",
        "mp3" => "audio/mpeg",
        "m4a" | "aac" => "audio/mp4",
        "ogg" | "opus" => "audio/ogg",
        "flac" => "audio/flac",
        _ => return None,
    })
}

/// `POST video/media?file=NAME` with the same steps as the film, or `&remove=1`.
pub(super) fn receive_media(
    directory: &Path,
    query: &HashMap<String, String>,
    body: &[u8],
) -> Result<Value> {
    let name = query
        .get("file")
        .filter(|name| media_type(name).is_some())
        .context("Choose a picture, a video or a sound")?;
    let folder = directory.join(MEDIA);
    let file = folder.join(name);
    if query.contains_key("remove") {
        if let Err(error) = fs::remove_file(&file)
            && error.kind() != ErrorKind::NotFound
        {
            return Err(error.into());
        }
        return Ok(json!({"removed": true}));
    }
    fs::create_dir_all(&folder)?;
    let mut done = store(&folder.join(format!("{name}.partial")), &file, query, body)?;
    if let Some(size) = done.as_object_mut().and_then(|done| done.remove("video")) {
        done["bytes"] = size;
    }
    Ok(done)
}

pub(super) fn media_path(directory: &Path, name: &str) -> std::path::PathBuf {
    media_folder(directory).join(name)
}
pub(super) fn media_folder(directory: &Path) -> std::path::PathBuf {
    directory.join(MEDIA)
}

/// Whether an added file is an image, a video or a sound.
pub(super) fn media_kind(name: &str) -> Option<&'static str> {
    let media = media_type(name)?;
    ["image", "video", "audio"]
        .into_iter()
        .find(|kind| media.starts_with(kind))
}

/// A file the person added.
pub(super) fn media(directory: &Path, query: &HashMap<String, String>) -> Result<Reply> {
    let name = query.get("file").context("Not found")?;
    let kind = media_type(name).context("Not found")?;
    let path = directory.join(MEDIA).join(name);
    ensure!(path.is_file(), "Not found");
    Ok(Reply::file(path, kind, false))
}

/// The saved cuts, or null. A file that cannot be read counts as none.
pub(super) fn edit(directory: &Path) -> Value {
    fs::read(directory.join(EDIT))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or(Value::Null)
}

/// Keep the cuts as the page sends them; an empty object forgets them.
pub(super) fn save_edit(directory: &Path, edit: &Value) -> Result<Value> {
    let fields = edit.as_object().context("Not found")?;
    let path = directory.join(EDIT);
    if fields.is_empty() {
        let _ = fs::remove_file(path);
    } else {
        let partial = path.with_extension("json.partial");
        fs::write(&partial, serde_json::to_vec(edit)?)?;
        fs::rename(partial, path)?;
    }
    Ok(json!({"saved": true}))
}

fn store(
    partial: &Path,
    finished: &Path,
    query: &HashMap<String, String>,
    body: &[u8],
) -> Result<Value> {
    if query.contains_key("cancel") {
        if let Err(error) = fs::remove_file(partial)
            && error.kind() != ErrorKind::NotFound
        {
            return Err(error.into());
        }
        return Ok(json!({"cancelled": true}));
    }
    let number = |key: &str| -> Result<Option<u64>> {
        query
            .get(key)
            .map(|value| value.parse().with_context(|| format!("'{key}'")))
            .transpose()
    };
    if let Some(size) = number("finish")? {
        let written = fs::metadata(partial).map_or(0, |file| file.len());
        ensure!(
            size > 0 && written == size,
            "The video file is incomplete; export it again"
        );
        fs::rename(partial, finished)?;
        return Ok(json!({"video": size}));
    }
    let Some(at) = number("at")? else {
        bail!("Not found");
    };
    ensure!(
        !body.is_empty(),
        "The video file is incomplete; export it again"
    );
    let mut file = if at == 0 {
        fs::File::create(partial)?
    } else {
        let file = fs::OpenOptions::new().write(true).open(partial);
        let file = file.context("The video file is incomplete; export it again")?;
        // Pieces arrive in order; only the size field near the start is written twice.
        ensure!(
            at <= file.metadata()?.len(),
            "The video file is incomplete; export it again"
        );
        file
    };
    file.seek(SeekFrom::Start(at))?;
    file.write_all(body)?;
    Ok(json!({"at": at + body.len() as u64}))
}

/// The exported film, to download or to play.
pub(super) fn film(directory: &Path) -> Result<Reply> {
    let path = directory.join(VIDEO);
    ensure!(path.is_file(), "Export the video first");
    Ok(Reply::file(path, "video/mp4", false))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn query(key: &str, value: &str) -> HashMap<String, String> {
        HashMap::from([(key.into(), value.into())])
    }

    #[test]
    fn a_film_is_published_only_when_every_piece_arrived() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let folder = &root.join("song");
        fs::create_dir_all(folder).unwrap();
        assert!(film(folder).is_err());
        assert!(exported(folder).is_null());
        // A piece without its start, a gap and a short file are refused.
        assert!(receive(folder, &query("at", "3"), b"abc").is_err());
        receive(folder, &query("at", "0"), b"abcd").unwrap();
        assert!(receive(folder, &query("at", "5"), b"x").is_err());
        assert!(receive(folder, &query("finish", "6"), b"").is_err());
        receive(folder, &query("at", "4"), b"ef").unwrap();
        receive(folder, &query("at", "1"), b"B").unwrap();
        assert!(exported(folder).is_null());
        receive(folder, &query("finish", "6"), b"").unwrap();
        assert_eq!(fs::read(folder.join(VIDEO)).unwrap(), b"aBcdef");
        assert_eq!(exported(folder), json!(6));
        // A cancelled export leaves the finished film alone.
        receive(folder, &query("at", "0"), b"zz").unwrap();
        receive(folder, &query("cancel", "1"), b"").unwrap();
        receive(folder, &query("cancel", "1"), b"").unwrap();
        assert!(!folder.join(PARTIAL).exists());
        // A closed page cancels nothing; the next start does.
        receive(folder, &query("at", "0"), b"zz").unwrap();
        clear(&root);
        assert!(!folder.join(PARTIAL).exists());
        assert_eq!(exported(folder), json!(6));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn added_files_and_cuts_stay_with_the_song() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let folder = &root.join("song");
        fs::create_dir_all(folder).unwrap();
        let name = format!("{}.png", "0a".repeat(16));
        let with = |key: &str, value: &str| {
            let mut query = query("file", &name);
            query.insert(key.into(), value.into());
            query
        };
        // Only names the page makes, with a known ending, reach the disk.
        for bad in ["../video.mp4", "a.png", &format!("{}.exe", "0a".repeat(16))] {
            assert!(receive_media(folder, &query("file", bad), b"x").is_err());
            assert!(media(folder, &query("file", bad)).is_err());
        }
        receive_media(folder, &with("at", "0"), b"abc").unwrap();
        assert!(media(folder, &query("file", &name)).is_err());
        let done = receive_media(folder, &with("finish", "3"), b"").unwrap();
        assert_eq!(done, json!({"bytes": 3}));
        assert!(media(folder, &query("file", &name)).is_ok());
        // Files left half sent are cleared; finished ones stay.
        receive_media(folder, &with("at", "0"), b"zz").unwrap();
        clear(&root);
        assert_eq!(fs::read_dir(folder.join(MEDIA)).unwrap().count(), 1);
        receive_media(folder, &with("remove", "1"), b"").unwrap();
        assert!(media(folder, &query("file", &name)).is_err());

        assert!(edit(folder).is_null());
        assert!(save_edit(folder, &json!([1])).is_err());
        save_edit(folder, &json!({"clips": [1]})).unwrap();
        assert_eq!(edit(folder), json!({"clips": [1]}));
        fs::write(folder.join(EDIT), b"{").unwrap();
        assert!(edit(folder).is_null());
        save_edit(folder, &json!({})).unwrap();
        assert!(!folder.join(EDIT).exists());
        fs::remove_dir_all(root).unwrap();
    }
}
