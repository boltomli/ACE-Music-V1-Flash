//! The assistants on this computer (ChatGPT, Claude, …) and the skill that tells them how to use
//! this program.
//!
//! Each reads skills from a folder in the home folder and looks there by itself, so connecting one
//! is putting the skill of this repository into that folder, and nothing of its settings is touched.
//! The copy names the program to run: inside a desktop app it is not on the PATH.
use anyhow::{Context, Result, bail};
use serde_json::{Value, json};
use std::{
    env, fs,
    path::{Path, PathBuf},
};

const NAME: &str = "acemusic";
const FILES: [(&str, &str); 5] = [
    (
        "SKILL.md",
        include_str!("../../../../../skills/acemusic/SKILL.md"),
    ),
    (
        "references/cli.md",
        include_str!("../../../../../skills/acemusic/references/cli.md"),
    ),
    (
        "references/http-api.md",
        include_str!("../../../../../skills/acemusic/references/http-api.md"),
    ),
    (
        "references/service.md",
        include_str!("../../../../../skills/acemusic/references/service.md"),
    ),
    (
        "references/workflows.md",
        include_str!("../../../../../skills/acemusic/references/workflows.md"),
    ),
];
/// Stands in a copy made here, before the program it names.
const MARK: &str =
    "On this computer, run this program wherever a command below begins with `acemusic`:";

struct Assistant {
    id: &'static str,
    name: &'static str,
    /// Where it reads skills, below the home folder.
    skills: &'static str,
    /// The folder, the apps and the commands it is known by.
    folder: &'static str,
    apps: &'static [&'static str],
    commands: &'static [&'static str],
}

const ALL: [Assistant; 4] = [
    // The ChatGPT app and Codex share their skills.
    Assistant {
        id: "chatgpt",
        name: "ChatGPT",
        skills: ".agents/skills",
        folder: ".codex",
        apps: &["ChatGPT", "Codex"],
        commands: &["codex"],
    },
    // So do Claude Code and the Code part of the Claude app.
    Assistant {
        id: "claude",
        name: "Claude",
        skills: ".claude/skills",
        folder: ".claude",
        apps: &["Claude"],
        commands: &["claude"],
    },
    Assistant {
        id: "cursor",
        name: "Cursor",
        skills: ".cursor/skills",
        folder: ".cursor",
        apps: &["Cursor"],
        commands: &["cursor-agent"],
    },
    Assistant {
        id: "gemini",
        name: "Gemini CLI",
        skills: ".gemini/skills",
        folder: ".gemini",
        apps: &[],
        commands: &["gemini"],
    },
];

struct Computer {
    home: PathBuf,
    path: Vec<PathBuf>,
}

impl Computer {
    fn new() -> Self {
        let home = crate::service::home();
        let mut path: Vec<PathBuf> =
            env::split_paths(&env::var_os("PATH").unwrap_or_default()).collect();
        // A desktop app is started with a short PATH.
        path.extend([
            home.join(".local/bin"),
            "/opt/homebrew/bin".into(),
            "/usr/local/bin".into(),
        ]);
        Self { home, path }
    }

    fn found(&self, one: &Assistant) -> bool {
        let ends: &[&str] = if cfg!(windows) {
            &[".exe", ".cmd"]
        } else {
            &[""]
        };
        let command = || {
            one.commands.iter().any(|name| {
                self.path.iter().any(|folder| {
                    ends.iter()
                        .any(|end| folder.join(format!("{name}{end}")).is_file())
                })
            })
        };
        let app = || {
            cfg!(target_os = "macos")
                && one.apps.iter().any(|name| {
                    [
                        PathBuf::from("/Applications"),
                        self.home.join("Applications"),
                    ]
                    .iter()
                    .any(|folder| folder.join(format!("{name}.app")).is_dir())
                })
        };
        self.home.join(one.folder).is_dir() || command() || app()
    }

    fn skill(&self, one: &Assistant) -> PathBuf {
        self.home.join(one.skills).join(NAME)
    }

    /// The skill as it stands in the assistant's folder, put there by us or by hand.
    fn text(&self, one: &Assistant) -> Option<String> {
        fs::read_to_string(self.skill(one).join("SKILL.md")).ok()
    }

    fn state(&self, program: &Path) -> Value {
        let list = ALL.iter().filter(|one| self.found(one)).map(|one| {
            // A copy whose program was moved or deleted does nothing.
            let connected = self
                .text(one)
                .is_some_and(|text| named(&text).is_none_or(|program| program.is_file()));
            json!({"id": one.id, "name": one.name, "connected": connected})
        });
        // For an assistant that is not in the list.
        json!({"assistants": list.collect::<Vec<_>>(), "command": format!("\"{}\" mcp", program.display())})
    }

    fn connect(&self, one: &Assistant, program: &Path, host: Option<&str>) -> Result<()> {
        let folder = self.skill(one);
        for (name, text) in FILES {
            let file = folder.join(name);
            fs::create_dir_all(file.parent().context("No folder")?)
                .with_context(|| format!("Cannot write in {}", folder.display()))?;
            let text = if name == "SKILL.md" {
                copy(text, program, host)?
            } else {
                text.to_owned()
            };
            if fs::read_to_string(&file).is_ok_and(|before| before == text) {
                continue;
            }
            // It may be read at any moment, so it appears in one step.
            let next = file.with_extension("new");
            fs::write(&next, text)?;
            fs::rename(next, file)?;
        }
        Ok(())
    }

    /// Take the skill out again. Files somebody added to its folder stay.
    fn disconnect(&self, one: &Assistant) -> Result<()> {
        let folder = self.skill(one);
        if folder.is_symlink() {
            return fs::remove_file(folder).context("The skill cannot be removed");
        }
        for (name, _) in FILES {
            match fs::remove_file(folder.join(name)) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                    return Err(error).context("The skill cannot be removed");
                }
                _ => {}
            }
        }
        // Only empty folders go.
        let _ = fs::remove_dir(folder.join("references"));
        let _ = fs::remove_dir(folder);
        Ok(())
    }

    /// Bring copies up to date that name this program, or one that is gone.
    fn refresh(&self, program: &Path, host: Option<&str>) {
        for one in &ALL {
            let ours = self
                .text(one)
                .as_deref()
                .and_then(named)
                .is_some_and(|known| known == program || !known.exists());
            if ours && let Err(error) = self.connect(one, program, host) {
                eprintln!("The skill of {} was not updated: {error:#}", one.name);
            }
        }
    }
}

/// The skill with the program it runs here, below its title.
fn copy(text: &str, program: &Path, host: Option<&str>) -> Result<String> {
    let title = text.find("\n# ").context("The skill has no title")? + 1;
    let after = title + text[title..].find('\n').context("The skill has no text")? + 1;
    let service = host
        .map(|host| format!("\nSet `ACEMUSIC_HOST={host}` for it.\n"))
        .unwrap_or_default();
    Ok(format!(
        "{}\n{MARK}\n\n```\n\"{}\"\n```\n{service}{}",
        &text[..after],
        program.display(),
        &text[after..]
    ))
}

/// The program a copy of ours names.
fn named(text: &str) -> Option<PathBuf> {
    let line = text
        .split_once(MARK)?
        .1
        .lines()
        .find(|line| line.starts_with('"'))?;
    Some(PathBuf::from(line.trim_matches('"')))
}

/// The program an assistant runs later. Where this one is only mounted for now (an AppImage, or an
/// app opened straight from a download), the place of a copy that stays.
fn program(this: &Path) -> PathBuf {
    let passing = this
        .components()
        .any(|part| part.as_os_str() == "AppTranslocation")
        || env::var_os("APPDIR").is_some_and(|folder| this.starts_with(folder));
    if passing {
        acemusic::address::config_dir()
            .join("bin")
            .join(this.file_name().unwrap_or_default())
    } else {
        this.to_owned()
    }
}

fn keep(this: &Path, program: &Path) -> Result<()> {
    if this != program {
        fs::create_dir_all(program.parent().context("No folder")?)?;
        let next = program.with_extension("new");
        fs::copy(this, &next)?;
        fs::rename(next, program)?;
    }
    Ok(())
}

/// Where this service answers, when it is not the usual address.
fn host() -> Option<String> {
    let (host, explicit) = acemusic::address::locate();
    explicit.then_some(host)
}

/// `GET /api/assistants`
pub(super) fn state() -> Result<Value> {
    Ok(Computer::new().state(&program(&env::current_exe()?)))
}

/// `POST /api/assistants` with `{"id": …, "connect": true or false}`
pub(super) fn change(data: &Value) -> Result<Value> {
    let (computer, this) = (Computer::new(), env::current_exe()?);
    let program = program(&this);
    let one = ALL
        .iter()
        .find(|one| data["id"] == one.id)
        .context("Unknown assistant")?;
    match data["connect"].as_bool() {
        Some(true) => {
            keep(&this, &program)?;
            computer.connect(one, &program, host().as_deref())?;
        }
        Some(false) => computer.disconnect(one)?,
        None => bail!("Missing connect"),
    }
    Ok(computer.state(&program))
}

/// After an update the copies tell of the new version.
pub(super) fn refresh() {
    if let Ok(this) = env::current_exe() {
        let program = program(&this);
        if program.exists() && keep(&this, &program).is_ok() {
            Computer::new().refresh(&program, host().as_deref());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_skill_comes_and_goes_and_nothing_else_changes() {
        let home = env::temp_dir().join(format!("acemusic-assistants-{:x}", rand::random::<u64>()));
        let computer = Computer {
            home: home.clone(),
            path: vec![],
        };
        fs::create_dir_all(home.join(".gemini")).unwrap();
        let one = ALL.iter().find(|one| one.id == "gemini").unwrap();
        let program = env::current_exe().unwrap();
        let connected = || {
            computer.state(&program)["assistants"]
                .as_array()
                .unwrap()
                .iter()
                .any(|one| one["id"] == "gemini" && one["connected"] == true)
        };
        assert!(!connected());
        computer.connect(one, &program, None).unwrap();
        assert!(connected());
        let folder = home.join(".gemini/skills/acemusic");
        let text = fs::read_to_string(folder.join("SKILL.md")).unwrap();
        assert!(text.starts_with("---\nname: acemusic\n"));
        assert_eq!(named(&text).unwrap(), program);
        assert!(FILES.iter().all(|(name, _)| folder.join(name).is_file()));

        // Copies that name a program that is gone are brought back; another installation's are left.
        computer.connect(one, &home.join("gone"), None).unwrap();
        assert!(!connected());
        computer.refresh(&program, Some("http://127.0.0.1:9"));
        assert!(connected());
        assert!(
            computer
                .text(one)
                .unwrap()
                .contains("ACEMUSIC_HOST=http://127.0.0.1:9")
        );
        let other = home.join("other");
        fs::write(&other, "").unwrap();
        computer.connect(one, &other, None).unwrap();
        computer.refresh(&program, None);
        assert_eq!(named(&computer.text(one).unwrap()).unwrap(), other);

        fs::write(folder.join("mine.md"), "notes").unwrap();
        computer.disconnect(one).unwrap();
        assert!(
            !connected() && folder.join("mine.md").is_file() && !folder.join("references").exists()
        );
        fs::remove_file(folder.join("mine.md")).unwrap();
        computer.connect(one, &program, None).unwrap();
        computer.disconnect(one).unwrap();
        assert!(!folder.exists() && home.join(".gemini/skills").is_dir());
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn a_skill_installed_by_hand_counts_and_a_link_is_only_unlinked() {
        assert!(FILES.iter().all(|(_, text)| named(text).is_none()));
        #[cfg(unix)]
        {
            let home =
                env::temp_dir().join(format!("acemusic-assistants-{:x}", rand::random::<u64>()));
            let computer = Computer {
                home: home.clone(),
                path: vec![],
            };
            let (kept, skills) = (home.join("kept"), home.join(".claude/skills"));
            fs::create_dir_all(&kept).unwrap();
            fs::create_dir_all(&skills).unwrap();
            fs::write(kept.join("SKILL.md"), FILES[0].1).unwrap();
            std::os::unix::fs::symlink(&kept, skills.join(NAME)).unwrap();
            let one = ALL.iter().find(|one| one.id == "claude").unwrap();
            assert!(computer.text(one).is_some());
            computer.disconnect(one).unwrap();
            assert!(computer.text(one).is_none() && kept.join("SKILL.md").is_file());
            fs::remove_dir_all(home).unwrap();
        }
    }
}
