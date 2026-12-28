//! A browser without a window: it draws and encodes pictures as the page does.
use anyhow::{Context, Result};
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    thread,
    time::Duration,
};

/// Where the browsers that can draw without a window are, installed or not.
pub fn browsers() -> Vec<PathBuf> {
    let mut found = Vec::new();
    if cfg!(target_os = "macos") {
        for root in [
            PathBuf::from("/Applications"),
            crate::service::home().join("Applications"),
        ] {
            for name in [
                "Google Chrome",
                "Microsoft Edge",
                "Chromium",
                "Brave Browser",
            ] {
                found.push(root.join(format!("{name}.app/Contents/MacOS/{name}")));
            }
        }
    } else if cfg!(windows) {
        for root in ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"] {
            let Some(root) = std::env::var_os(root).map(PathBuf::from) else {
                continue;
            };
            for name in [
                "Google/Chrome",
                "Microsoft/Edge",
                "BraveSoftware/Brave-Browser",
            ] {
                let file = match name {
                    "Google/Chrome" => "chrome.exe",
                    "Microsoft/Edge" => "msedge.exe",
                    _ => "brave.exe",
                };
                found.push(root.join(name).join("Application").join(file));
            }
        }
    } else {
        let path = std::env::var_os("PATH").unwrap_or_default();
        for name in [
            "google-chrome",
            "google-chrome-stable",
            "microsoft-edge",
            "chromium",
            "chromium-browser",
            "brave-browser",
        ] {
            found.extend(std::env::split_paths(&path).map(|folder| folder.join(name)));
        }
    }
    found
}

/// A browser that draws without a window, with a profile of its own that is deleted again.
pub struct Hidden {
    child: Child,
    profile: PathBuf,
}

impl Hidden {
    /// Whether it still runs.
    pub fn alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }
}

impl Drop for Hidden {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        // Its helpers may hold a file for a moment.
        for _ in 0..10 {
            if fs::remove_dir_all(&self.profile).is_ok() || !self.profile.exists() {
                break;
            }
            thread::sleep(Duration::from_millis(100));
        }
    }
}

pub fn hidden(browser: &Path, address: &str) -> Result<Hidden> {
    let profile =
        std::env::temp_dir().join(format!("acemusic-video-{:016x}", rand::random::<u64>()));
    fs::create_dir_all(&profile)?;
    let child = Command::new(browser)
        .args([
            "--headless=new",
            "--mute-audio",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-extensions",
            "--disable-sync",
            // It keeps no passwords, so it has nothing to ask the system's keychain for.
            "--use-mock-keychain",
            "--password-store=basic",
            "--enable-unsafe-swiftshader",
        ])
        .arg(format!("--user-data-dir={}", profile.display()))
        .arg(address)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
    match child {
        Ok(child) => Ok(Hidden { child, profile }),
        Err(error) => {
            let _ = fs::remove_dir_all(&profile);
            Err(error).with_context(|| format!("Cannot start {}", browser.display()))
        }
    }
}
