//! A published build of an engine that runs beside the music models: what it needs of this
//! computer, its download with a pinned size and checksum, and a first start that shows a
//! missing system library before gigabytes of weights are fetched for it.
use crate::fetch::{self, Cancelled, Progress};
use anyhow::{Context, Result, anyhow, bail};
use serde::Deserialize;
use std::{
    io::Read,
    path::Path,
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};

#[derive(Deserialize, Clone)]
pub struct Archive {
    pub url: String,
    pub size: u64,
    pub sha256: String,
    /// The oldest macOS the published build starts on.
    pub macos: Option<u32>,
    /// The oldest glibc it starts on: 38 for 2.38.
    pub glibc: Option<u32>,
}

impl Archive {
    /// The system this build needs, when this computer's is older.
    pub fn needs(&self) -> Option<String> {
        self.missing(macos_major(), glibc_minor())
    }

    pub(crate) fn missing(&self, macos: Option<u32>, glibc: Option<u32>) -> Option<String> {
        let older = |needed: Option<u32>, found: Option<u32>| {
            needed.zip(found).filter(|(needed, found)| found < needed)
        };
        older(self.macos, macos)
            .map(|(needed, _)| format!("macOS {needed}"))
            .or_else(|| {
                older(self.glibc, glibc).map(|(needed, _)| {
                    let ubuntu = if needed > 35 { "24.04" } else { "22.04" };
                    format!("Ubuntu {ubuntu} (glibc 2.{needed})")
                })
            })
    }
}

#[cfg(all(target_os = "linux", target_env = "gnu"))]
fn glibc_minor() -> Option<u32> {
    // SAFETY: returns a constant string of the C library.
    let version = unsafe { std::ffi::CStr::from_ptr(libc::gnu_get_libc_version()) };
    let mut parts = version.to_str().ok()?.split('.');
    let major: u32 = parts.next()?.parse().ok()?;
    let minor = parts.next()?.parse().ok()?;
    Some(if major > 2 { u32::MAX } else { minor })
}

#[cfg(not(all(target_os = "linux", target_env = "gnu")))]
fn glibc_minor() -> Option<u32> {
    None
}

#[cfg(target_os = "macos")]
fn macos_major() -> Option<u32> {
    static FOUND: std::sync::OnceLock<Option<u32>> = std::sync::OnceLock::new();
    *FOUND.get_or_init(|| {
        let output = Command::new("/usr/bin/sw_vers")
            .arg("-productVersion")
            .output()
            .ok()?;
        String::from_utf8(output.stdout)
            .ok()?
            .split('.')
            .next()?
            .trim()
            .parse()
            .ok()
    })
}

#[cfg(not(target_os = "macos"))]
fn macos_major() -> Option<u32> {
    None
}

/// How long an engine may take to say its version. A virus scanner reads all of it first.
pub const START: Duration = Duration::from_secs(120);

/// Start the engine once: a missing system library shows now, with its name.
///
/// `engine` begins the sentences somebody reads: "The picture engine".
pub fn try_start(
    engine: &str,
    program: &Path,
    patience: Duration,
    cancel: &AtomicBool,
) -> Result<()> {
    let mut command = Command::new(program);
    crate::runtime::quiet_console(&mut command);
    let mut child = command
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .with_context(|| format!("{engine} could not be started"))?;
    let mut errors = child.stderr.take().expect("the errors are piped");
    let reader = thread::spawn(move || {
        let mut said = Vec::new();
        let _ = errors.read_to_end(&mut said);
        said
    });
    let since = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait()? {
            break status;
        }
        let stopped = cancel.load(Ordering::Relaxed);
        if stopped || since.elapsed() > patience {
            let _ = child.kill();
            let _ = child.wait();
            if stopped {
                return Err(Cancelled.into());
            }
            bail!("{engine} does not start on this computer: it does not answer");
        }
        thread::sleep(Duration::from_millis(20));
    };
    if status.success() {
        return Ok(());
    }
    let errors = reader.join().unwrap_or_default();
    let errors = String::from_utf8_lossy(&errors);
    let reason = errors
        .lines()
        .find(|line| !line.trim().is_empty())
        .map_or_else(
            || status.to_string(),
            |line| {
                // "/long/path/sd-cli: error while loading shared libraries: ..."
                line.split_once(": ")
                    .map_or(line, |(_, rest)| rest)
                    .trim()
                    .into()
            },
        );
    bail!("{engine} does not start on this computer: {reason}")
}

/// Fetch `archive` to `target`. `name` is what the progress calls it.
pub fn fetch_archive(
    engine: &str,
    name: &str,
    archive: &Archive,
    target: &Path,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(&Progress),
) -> Result<()> {
    fetch::fetch_file(
        &archive.url,
        name,
        archive.size,
        Some(&archive.sha256),
        target,
        cancel,
        progress,
    )
    .map_err(|error| {
        if error.is::<fetch::Cancelled>() {
            error
        } else {
            anyhow!("{engine} could not be downloaded: {error}")
        }
    })
}
