//! The skills the user has added to the assistant: folders with a `SKILL.md`, as
//! https://agentskills.io describes them, copied to `skills` beside the settings. pi finds them
//! there itself (`pi-bridge.mjs`) and tells a model the name and description of each; a model of
//! this computer is told the same by `agent/skills.rs`. The text and the files beside it are read
//! one by one with `read_skill`, when they are needed. Nothing in a skill is ever run.
use super::new_id;
use anyhow::{Context, Result, bail, ensure};
use base64::{Engine, prelude::BASE64_STANDARD};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
};

const FILE: &str = "SKILL.md";
/// What can be added at once: files, and bytes of all of them.
const FILES: usize = 400;
const BYTES: usize = 16 * 1024 * 1024;
/// The largest file that is read to a model, in bytes, and how much of it at once, in letters.
const LONGEST: u64 = 1024 * 1024;
const PART: usize = 6_000;
/// How many of the other files of a skill are named.
const NAMED: usize = 60;
const NONE: &str =
    "No skill was found in this folder. It needs a file SKILL.md with a name and a description";

pub(super) struct Skill {
    pub name: String,
    /// What it does and when to use it.
    pub about: String,
    folder: PathBuf,
}

/// Where they are. pi looks there too.
pub(super) fn root() -> PathBuf {
    acemusic::settings::path().with_file_name("skills")
}

pub(super) fn all() -> Vec<Skill> {
    list(&root())
}

fn list(root: &Path) -> Vec<Skill> {
    let mut found: Vec<_> = fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| !entry.file_name().to_string_lossy().starts_with('.'))
        .filter_map(|entry| {
            let folder = entry.path();
            let (name, about, _) = described(&fs::read_to_string(folder.join(FILE)).ok()?)?;
            Some(Skill {
                name,
                about,
                folder,
            })
        })
        .collect();
    found.sort_by_key(|skill| skill.name.to_lowercase());
    found
}

fn find(root: &Path, name: &str) -> Option<Skill> {
    let same = |skill: &Skill| skill.name.eq_ignore_ascii_case(name.trim());
    list(root).into_iter().find(same)
}

/// The skill with this name, as it is written there.
pub(super) fn known(name: &str) -> Result<String> {
    let skill = find(&root(), name).context("This skill is not there any more")?;
    Ok(skill.name)
}

/// `GET /api/assistant/skills`
pub(super) fn overview() -> Value {
    let skills = all();
    let skills = skills
        .iter()
        .map(|skill| json!({"name": skill.name, "about": skill.about}));
    json!({"skills": skills.collect::<Vec<_>>()})
}

/// `POST /api/assistant/skills`: `files`, each with its `path` in the folder that was chosen and
/// its `data`, or the name of one to `remove`.
pub(super) fn change(data: &Value) -> Result<Value> {
    let mut added = Vec::new();
    if let Some(name) = data["remove"].as_str() {
        if let Some(skill) = find(&root(), name) {
            fs::remove_dir_all(skill.folder)?;
        }
    } else {
        let files = data["files"].as_array().context(NONE)?;
        ensure!(files.len() <= FILES, "This folder has too many files");
        let mut read = Vec::new();
        for file in files {
            let path = parts(file["path"].as_str().unwrap_or_default())?;
            let bytes = BASE64_STANDARD.decode(file["data"].as_str().unwrap_or_default());
            read.push((path, bytes.context("The folder could not be read")?));
        }
        added = add(&root(), &read)?;
    }
    let mut now = overview();
    now["added"] = json!(added);
    Ok(now)
}

/// The parts of a path inside a folder. One that leads out of it, or that a system takes for
/// something else than a file, is refused.
fn parts(path: &str) -> Result<Vec<String>> {
    let parts: Vec<_> = path.split('/').map(String::from).collect();
    let fine = |part: &String| {
        !part.is_empty()
            && part.len() <= 200
            && !part.starts_with('.')
            && !part.ends_with(['.', ' '])
            && !part.contains(|c: char| c.is_control() || "\\:<>\"|?*".contains(c))
    };
    ensure!(
        parts.len() <= 12 && parts.iter().all(fine),
        "This is not a file of a skill: {path}"
    );
    Ok(parts)
}

/// Copy every skill there is in these files. One with the same name makes place.
fn add(root: &Path, files: &[(Vec<String>, Vec<u8>)]) -> Result<Vec<String>> {
    ensure!(
        files.iter().map(|(_, bytes)| bytes.len()).sum::<usize>() <= BYTES,
        "This folder is too large for a skill"
    );
    let mut roots: Vec<&[String]> = files
        .iter()
        .filter_map(|(path, _)| path.split_last())
        .filter(|(file, _)| *file == FILE)
        .map(|(_, folder)| folder)
        .collect();
    roots.sort_by_key(|folder| folder.len());
    let mut skills: Vec<&[String]> = Vec::new();
    for folder in roots {
        // One inside another is a part of it.
        if !skills.iter().any(|outer| folder.starts_with(outer)) {
            skills.push(folder);
        }
    }
    let mut ready = Vec::new();
    for folder in skills {
        let own: Vec<_> = files
            .iter()
            .filter_map(|(path, bytes)| Some((path.strip_prefix(folder)?, bytes)))
            .collect();
        let text = own.iter().find(|(path, _)| *path == [FILE]);
        let text = text.and_then(|(_, bytes)| std::str::from_utf8(bytes).ok());
        let (name, _, _) = text.and_then(described).context(NONE)?;
        ensure!(
            super::agent::guide(&name).is_none(),
            "ACE Music has a skill named {name} already. Give yours another name"
        );
        ready.push((name, own));
    }
    ensure!(!ready.is_empty(), NONE);
    let mut added = Vec::new();
    for (name, own) in ready {
        let new = root.join(format!(".{}", new_id()));
        let written = write(&new, &own).and_then(|()| {
            let before = find(root, &name).map(|skill| skill.folder);
            let place = match &before {
                Some(folder) => folder.clone(),
                None => free(root, &name),
            };
            if before.is_some() {
                fs::remove_dir_all(&place)?;
            }
            Ok(fs::rename(&new, place)?)
        });
        if let Err(error) = written {
            let _ = fs::remove_dir_all(&new);
            return Err(error.context("The skill could not be saved"));
        }
        added.push(name);
    }
    Ok(added)
}

fn write(folder: &Path, files: &[(&[String], &Vec<u8>)]) -> Result<()> {
    for (path, bytes) in files {
        let file = path
            .iter()
            .fold(folder.to_owned(), |at, part| at.join(part));
        fs::create_dir_all(file.parent().unwrap_or(folder))?;
        fs::write(file, bytes)?;
    }
    Ok(())
}

/// A folder nobody has for a skill with this name.
fn free(root: &Path, name: &str) -> PathBuf {
    let plain: String = name
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { ' ' })
        .collect();
    let plain = plain.split_whitespace().collect::<Vec<_>>().join("-");
    let place = root.join(&plain);
    // Such as `con` or `nul`, which are no files on Windows.
    if plain.len() < 5 || place.exists() {
        return root.join(format!("{plain}-{}", &new_id()[..8]).trim_start_matches('-'));
    }
    place
}

/// The name, the description and the instructions of a `SKILL.md`.
fn described(text: &str) -> Option<(String, String, &str)> {
    let text = text.trim_start_matches('\u{feff}').trim_start();
    let (first, rest) = text.split_once('\n')?;
    if first.trim_end() != "---" {
        return None;
    }
    let mut at = 0;
    let mut body = None;
    let mut fields: Vec<(&str, String)> = Vec::new();
    for line in rest.split_inclusive('\n') {
        at += line.len();
        let line = line.trim_end();
        if line == "---" {
            body = Some(&rest[at..]);
            break;
        }
        if line.starts_with([' ', '\t']) {
            // It goes on, or a text begins below its name.
            if let Some((_, value)) = fields.last_mut() {
                *value = format!("{value} {}", line.trim()).trim().into();
            }
        } else if let Some((name, value)) = line.split_once(':') {
            let value = value.trim();
            let block = ["|", ">", "|-", ">-", "|+", ">+"].contains(&value);
            fields.push((name, if block { "" } else { value }.into()));
        }
    }
    let field = |wanted: &str| {
        let (_, value) = fields.iter().find(|(name, _)| *name == wanted)?;
        let bare = |sign: char| value.strip_prefix(sign)?.strip_suffix(sign);
        let value = match (bare('"'), bare('\'')) {
            (Some(text), _) => text.replace("\\\"", "\"").replace("\\\\", "\\"),
            (_, Some(text)) => text.replace("''", "'"),
            _ => value.clone(),
        };
        let value = value.split_whitespace().collect::<Vec<_>>().join(" ");
        (!value.is_empty()).then_some(value)
    };
    let name = field("name").filter(|name| name.chars().count() <= 64)?;
    let about = field("description")?.chars().take(1_024).collect();
    Some((name, about, body?.trim()))
}

/// What a model reads of a skill: its instructions, or one of its files, in parts of a length that
/// has room in an answer.
pub(super) fn text(name: &str, file: &str, part: usize) -> Result<Option<String>> {
    read(&root(), name, file, part)
}

fn read(root: &Path, name: &str, file: &str, part: usize) -> Result<Option<String>> {
    let Some(skill) = find(root, name) else {
        return Ok(None);
    };
    let others = files(&skill.folder);
    let file = file.trim().trim_start_matches("./").replace('\\', "/");
    let main = file.is_empty() || file == FILE;
    let missing = || {
        let known = others.join(", ");
        format!(
            "The skill {} has no file '{file}'. It has: {known}",
            skill.name
        )
    };
    let path = if main {
        skill.folder.join(FILE)
    } else {
        ensure!(others.contains(&file), missing());
        parts(&file)?
            .iter()
            .fold(skill.folder.clone(), |at, part| at.join(part))
    };
    ensure!(
        fs::metadata(&path).with_context(missing)?.len() <= LONGEST,
        "'{file}' is too long to read"
    );
    let Ok(whole) = String::from_utf8(fs::read(&path)?) else {
        bail!("'{file}' is no text");
    };
    let whole = match described(&whole) {
        Some((_, _, body)) if main => body.to_owned(),
        _ => whole,
    };
    let pieces = pieces(&whole);
    let many = pieces.len();
    let part = part.clamp(1, many);
    let mut told = String::new();
    if main && part == 1 && !others.is_empty() {
        let more = match others.len().saturating_sub(NAMED) {
            0 => String::new(),
            more => format!(" and {more} more"),
        };
        told = format!(
            "(Its other files, to read with 'file' when the instructions need them: {}{more}. Scripts cannot be run here: do with your tools what can be done with them.)\n\n",
            others[..others.len().min(NAMED)].join(", ")
        );
    }
    told += pieces[part - 1];
    if part < many {
        told += &format!(
            "\n\n(Part {part} of {many}. Read on with 'part': {})",
            part + 1
        );
    }
    Ok(Some(told))
}

/// The files beside `SKILL.md`, by their paths.
fn files(folder: &Path) -> Vec<String> {
    fn walk(folder: &Path, before: &str, found: &mut Vec<String>) {
        for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
            let name = format!("{before}{}", entry.file_name().to_string_lossy());
            // A link could lead out of it.
            match entry.file_type() {
                Ok(kind) if kind.is_dir() => walk(&entry.path(), &format!("{name}/"), found),
                Ok(kind) if kind.is_file() && name != FILE => found.push(name),
                _ => {}
            }
        }
    }
    let mut found = Vec::new();
    walk(folder, "", &mut found);
    found.sort();
    found
}

/// A text in parts that end with a line, unless one line is longer than that.
fn pieces(text: &str) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut rest = text;
    while let Some((most, _)) = rest.char_indices().nth(PART) {
        let end = rest[..most].rfind('\n').map_or(most, |line| line + 1);
        parts.push(&rest[..end]);
        rest = &rest[end..];
    }
    parts.push(rest);
    parts
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(path: &str, text: &str) -> (Vec<String>, Vec<u8>) {
        (parts(path).unwrap(), text.into())
    }

    fn skill(name: &str) -> String {
        format!("---\nname: {name}\ndescription: What {name} does\n---\n# {name}\nDo it.")
    }

    #[test]
    fn the_head_of_a_skill_is_read_however_it_is_written() {
        for (head, about) in [
            (
                "name: a\ndescription: Plain: with a colon",
                "Plain: with a colon",
            ),
            (
                "description: \"In \\\"quotes\\\"\"\nname: 'a'",
                "In \"quotes\"",
            ),
            (
                "name: a\ndescription: >-\n  Over two\n  lines\nlicense: MIT",
                "Over two lines",
            ),
            (
                "name: a\nmetadata:\n  name: b\ndescription: Goes\n  on",
                "Goes on",
            ),
        ] {
            let text = format!("---\n{head}\n---\n\n# Body\n---\nmore").replace('\n', "\r\n");
            let (name, told, body) = described(&text).unwrap();
            assert_eq!((&*name, &*told), ("a", about), "{head}");
            assert!(body.starts_with("# Body") && body.ends_with("more"));
        }
        for wrong in [
            "# No head",
            "---\nname: a\n---\n",
            "---\nname: a\ndescription: b\n",
        ] {
            assert!(described(wrong).is_none(), "{wrong}");
        }
    }

    #[test]
    fn a_folder_is_copied_with_every_skill_in_it_and_one_of_the_same_name_makes_place() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path();
        let first = [
            file("mine/lofi/SKILL.md", &skill("lofi-beats")),
            file("mine/lofi/references/drums.md", "Kick"),
            file("mine/lofi/inner/SKILL.md", &skill("inner")),
            file("mine/other/SKILL.md", &skill("写歌")),
            file("mine/README.md", "Nothing"),
        ];
        assert_eq!(add(root, &first).unwrap().len(), 2);
        let names = |root| {
            list(root)
                .into_iter()
                .map(|one| one.name)
                .collect::<Vec<_>>()
        };
        assert_eq!(names(root), ["lofi-beats", "写歌"]);
        let told = read(root, "Lofi-Beats", "", 1).unwrap().unwrap();
        assert!(
            told.contains("inner/SKILL.md, references/drums.md"),
            "{told}"
        );
        assert!(told.ends_with("# lofi-beats\nDo it."), "{told}");
        let part = read(root, "lofi-beats", "./references/drums.md", 1).unwrap();
        assert_eq!(part.unwrap(), "Kick");

        add(root, &[file("SKILL.md", &skill("lofi-beats"))]).unwrap();
        assert_eq!(names(root), ["lofi-beats", "写歌"]);
        assert!(read(root, "lofi-beats", "references/drums.md", 1).is_err());
        assert!(read(root, "gone", "", 1).unwrap().is_none());
        assert_eq!(
            fs::read_dir(root).unwrap().count(),
            2,
            "nothing else is left"
        );
    }

    #[test]
    fn nothing_leads_out_of_a_skill_or_takes_the_place_of_a_guide() {
        for wrong in [
            "../a", "a/../b", "/a", "a//b", "C:/a", "a\\b", ".git/x", "a/nul:", "",
        ] {
            assert!(parts(wrong).is_err(), "{wrong}");
        }
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join("keys.json"), "secret").unwrap();
        let skills = root.path().join("skills");
        add(&skills, &[file("a/SKILL.md", &skill("a"))]).unwrap();
        for wrong in ["../../keys.json", "..\\..\\keys.json", "../keys.json"] {
            assert!(read(&skills, "a", wrong, 1).is_err(), "{wrong}");
        }
        assert!(add(&skills, &[file("a/SKILL.md", &skill("songwriting"))]).is_err());
        assert_eq!(
            add(&skills, &[file("a/README.md", "x")])
                .unwrap_err()
                .to_string(),
            NONE
        );
    }

    #[test]
    fn a_long_skill_is_read_part_by_part_and_whole() {
        let root = tempfile::tempdir().unwrap();
        let lines: String = (0..2_000).map(|at| format!("Line {at} 雪\n")).collect();
        let text = format!("---\nname: long\ndescription: Long\n---\n{lines}");
        add(root.path(), &[file("SKILL.md", &text)]).unwrap();
        let mut whole = String::new();
        for part in 1.. {
            let told = read(root.path(), "long", "SKILL.md", part)
                .unwrap()
                .unwrap();
            assert!(told.chars().count() < 6_200);
            match told.split_once("\n\n(Part ") {
                Some((piece, _)) => whole += piece,
                None => {
                    whole += &told;
                    break;
                }
            }
        }
        assert_eq!(whole, lines.trim_end());
        assert_eq!(pieces(&"x".repeat(PART * 2 + 1)).len(), 3);
    }
}
