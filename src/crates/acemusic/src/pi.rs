//! pi (https://github.com/earendil-works/pi), the program that speaks with language models that
//! run online: which release this program works with, where it is, and its installation.
//!
//! `assets/pi.json` pins one release (`src/tools/pi/write_catalog.py` writes it). Every release has
//! a folder of its own and finds its other files beside its program, so they keep their places.
//! `daemon/pi.rs` starts it.
use crate::engine_archive::{Archive, fetch_archive};
use crate::fetch::{Cancelled, Progress};
use anyhow::{Context, Result, anyhow, bail, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    env, fs,
    io::{self, Read},
    path::{Component, Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        LazyLock,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

/// Names another pi than the installed one, for a computer without a build and for tests.
pub const VARIABLE: &str = "ACEMUSIC_PI";

const EXECUTABLE: &str = if cfg!(windows) { "pi.exe" } else { "pi" };
/// Most of its files, and nothing that is read while it runs for us.
const LEFT_OUT: [&str; 3] = ["docs", "examples", "CHANGELOG.md"];
/// More than a release takes on the disk. What unpacks to more is something else.
const LARGEST: u64 = 512 << 20;
/// How long the first start may take: a virus scanner reads the whole program before it.
const START: Duration = Duration::from_secs(60);
/// How long a program that has just ended may keep its files.
const LEAVING: Duration = Duration::from_secs(3);
/// How long nothing was written to an installation's folder before it counts as left behind.
/// Until then another service may be at it.
const FORGOTTEN: Duration = Duration::from_secs(24 * 60 * 60);

#[derive(Deserialize)]
struct Catalog {
    pin: String,
    license: String,
    builds: BTreeMap<String, Archive>,
}

static CATALOG: LazyLock<Catalog> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../assets/pi.json")).expect("the pinned release")
});

fn root() -> PathBuf {
    env::var_os("HOME")
        .or_else(|| env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_default()
        .join(".local/share/acemusic/pi")
}

/// Whether another pi than the installed one was named.
pub fn own() -> bool {
    env::var_os(VARIABLE).is_some_and(|path| !path.is_empty())
}

/// The pi to start, when there is one: the named one, the pinned release, or one that an earlier
/// ACE Music installed. That one goes on working until the pinned one is there.
pub fn program() -> Option<PathBuf> {
    env::var_os(VARIABLE)
        .filter(|path| !path.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            let root = root();
            Some(root.join(installed(&root)?).join(EXECUTABLE))
        })
}

/// "1.12.0" as numbers. Nothing else in the folder has such a name.
fn version(name: &str) -> Option<[u64; 3]> {
    let parts: Option<Vec<u64>> = name.split('.').map(|part| part.parse().ok()).collect();
    parts?.try_into().ok()
}

/// The names of the folders in `root`. A link leads to something that is not ours.
fn folders(root: &Path) -> impl Iterator<Item = String> {
    let entries = fs::read_dir(root).into_iter().flatten().flatten();
    entries
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter_map(|entry| entry.file_name().into_string().ok())
}

/// The releases in `root` that have their program, the newest last.
fn releases(root: &Path) -> Vec<([u64; 3], String)> {
    let mut found: Vec<_> = folders(root)
        .filter_map(|name| Some((version(&name)?, name)))
        .filter(|(_, name)| root.join(name).join(EXECUTABLE).is_file())
        .collect();
    found.sort();
    found
}

fn has_pinned(root: &Path) -> bool {
    root.join(&CATALOG.pin).join(EXECUTABLE).is_file()
}

/// The release to use of those in `root`.
fn installed(root: &Path) -> Option<String> {
    if has_pinned(root) {
        return Some(CATALOG.pin.clone());
    }
    Some(releases(root).pop()?.1)
}

fn platform() -> String {
    format!("{}-{}", env::consts::OS, env::consts::ARCH)
}

fn archive() -> Result<&'static Archive> {
    let platform = platform();
    let archive = CATALOG.builds.get(&platform).with_context(|| {
        format!("There is no pi for this computer ({platform}). Set {VARIABLE} to your own")
    })?;
    if let Some(system) = archive.needs() {
        bail!("pi needs {system} or later. Set {VARIABLE} to your own");
    }
    Ok(archive)
}

/// What Settings show of it.
pub fn card() -> Value {
    let installed = installed(&root());
    let there = own() || installed.is_some();
    let build = CATALOG.builds.get(&platform());
    json!({"pin": CATALOG.pin, "installed": installed, "own": own(),
        "supported": there || archive().is_ok(),
        "needs_system": build.filter(|_| !there).and_then(Archive::needs),
        "size": build.map_or(0, |archive| archive.size)})
}

/// What Setup offers, in the fields of the models beside the music.
pub fn setup_card() -> Value {
    let card = card();
    json!({"pin": CATALOG.pin, "supported": card["supported"], "needs_system": card["needs_system"],
    "models": {"pi": {
        "family": "pi", "title": "pi", "variant": CATALOG.pin, "name": "pi",
        "license": CATALOG.license, "page": "https://github.com/earendil-works/pi",
        "recommended": true, "ranking": {}, "size": card["size"],
    }}})
}

/// Bytes of the pinned release while it is missing and no other pi was named.
pub fn missing_bytes() -> Result<u64> {
    if own() || has_pinned(&root()) {
        return Ok(0);
    }
    Ok(archive()?.size)
}

/// Bring the pinned release. The one before it stays: it may be answering somebody.
pub fn install(cancel: &AtomicBool, progress: &mut dyn FnMut(&Progress)) -> Result<()> {
    let root = root();
    if has_pinned(&root) {
        return Ok(());
    }
    install_from(archive()?, &root, cancel, progress)
}

/// Remove the releases beside the pinned one, after an installation. Only Windows keeps one that
/// is still at work whole. Elsewhere it would miss its files, so `tidy` removes it later.
pub fn remove_older() {
    if cfg!(windows) {
        clear(&root(), LEAVING);
    }
}

/// Remove what is of no use any more: the releases beside the pinned one, and what installations
/// left behind that ended in the middle. For the start of the service, before it starts a pi.
pub fn tidy() {
    let root = root();
    sweep(&root, FORGOTTEN);
    clear(&root, Duration::ZERO);
}

fn clear(root: &Path, patience: Duration) {
    if !has_pinned(root) {
        return;
    }
    for (_, name) in releases(root) {
        if name != CATALOG.pin {
            let _ = take_away(&root.join(name), patience);
        }
    }
}

/// Remove the folders of installations to which nothing was written for `age`.
fn sweep(root: &Path, age: Duration) {
    let old = |path: &Path| {
        let written = fs::metadata(path).and_then(|data| data.modified());
        written.is_ok_and(|time| time.elapsed().is_ok_and(|since| since >= age))
    };
    for name in folders(root) {
        let ours = |id: &str| id.len() == 32 && uuid::Uuid::try_parse(id).is_ok();
        if !name.strip_prefix('.').is_some_and(ours) {
            continue;
        }
        let folder = root.join(name);
        // A download changes the time of its file, not that of the folder.
        let mut inside = fs::read_dir(&folder).into_iter().flatten().flatten();
        if old(&folder) && inside.all(|entry| old(&entry.path())) {
            let _ = fs::remove_dir_all(folder);
        }
    }
}

/// Take every installed release away. A pi that runs is ended before this.
pub fn remove() -> Result<()> {
    remove_from(&root(), LEAVING)
}

fn remove_from(root: &Path, patience: Duration) -> Result<()> {
    let gone = releases(root)
        .into_iter()
        .try_for_each(|(_, name)| take_away(&root.join(name), patience))
        .and_then(|()| patiently(patience, || fs::remove_dir_all(root)));
    match gone {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        // Windows keeps the file of a program that runs.
        Err(error) if cfg!(windows) && error.kind() == io::ErrorKind::PermissionDenied => {
            bail!("pi is still running. End it and try again")
        }
        gone => gone.map_err(|error| anyhow!("pi could not be removed: {error}")),
    }
}

/// Remove one release. Its program is the first to go: where that is not possible because it runs,
/// nothing it needs is missing.
fn take_away(folder: &Path, patience: Duration) -> io::Result<()> {
    patiently(patience, || fs::remove_file(folder.join(EXECUTABLE)))?;
    patiently(patience, || fs::remove_dir_all(folder))
}

/// Windows refuses to move or remove files for a moment after a program has ended, and while a
/// virus scanner reads them.
fn patiently(patience: Duration, mut act: impl FnMut() -> io::Result<()>) -> io::Result<()> {
    let since = Instant::now();
    loop {
        match act() {
            Err(error)
                if cfg!(windows)
                    && error.kind() != io::ErrorKind::NotFound
                    && since.elapsed() < patience =>
            {
                thread::sleep(Duration::from_millis(50));
            }
            done => return done,
        }
    }
}

fn install_from(
    archive: &Archive,
    root: &Path,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(&Progress),
) -> Result<()> {
    sweep(root, FORGOTTEN);
    let staging = root.join(format!(".{}", uuid::Uuid::new_v4().simple()));
    fs::create_dir_all(&staging).map_err(refused)?;
    let result = (|| {
        let packed = staging.join("packed");
        let name = format!("pi · {}", CATALOG.pin);
        fetch_archive("pi", &name, archive, &packed, cancel, progress)?;
        let mut unpacking = Unpacking {
            folder: staging.join("unpacked"),
            room: LARGEST,
            cancel,
        };
        let folder = unpacking
            .run(&packed, archive.url.ends_with(".zip"))
            .map_err(unusable)?;
        try_start(&folder.join(EXECUTABLE), &staging, START, cancel)?;
        let target = root.join(&CATALOG.pin);
        if has_pinned(root) {
            // Another service has installed it meanwhile.
            return Ok(());
        }
        if target.exists() {
            // Left without its program, or it would have been used.
            fs::rename(&target, staging.join("previous")).map_err(refused)?;
        }
        patiently(LEAVING, || fs::rename(&folder, &target)).map_err(refused)
    })();
    let _ = patiently(LEAVING, || fs::remove_dir_all(&staging));
    result
}

/// The system did not let a file be written.
fn refused(error: io::Error) -> anyhow::Error {
    anyhow!("pi could not be unpacked: {error}")
}

/// Why an archive was not unpacked. What is wrong with it helps only whoever pins a release: it
/// matched its checksum, so it was published like this.
fn unusable(error: anyhow::Error) -> anyhow::Error {
    if error.is::<Cancelled>() {
        return error;
    }
    let of_the_system = |cause: &&io::Error| cause.raw_os_error().is_some();
    let mut causes = error.chain().filter_map(|cause| cause.downcast_ref());
    if let Some(cause) = causes.find(of_the_system) {
        return anyhow!("pi could not be unpacked: {cause}");
    }
    eprintln!("pi: {error:#}");
    anyhow!("The archive of pi is damaged")
}

struct Unpacking<'a> {
    folder: PathBuf,
    /// Bytes that may still be written.
    room: u64,
    cancel: &'a AtomicBool,
}

impl Unpacking<'_> {
    /// Unpack an archive; the folder its program is in.
    fn run(&mut self, packed: &Path, zipped: bool) -> Result<PathBuf> {
        fs::create_dir(&self.folder)?;
        let packed = fs::File::open(packed)?;
        if zipped {
            let mut archive = zip::ZipArchive::new(packed)?;
            for index in 0..archive.len() {
                let mut entry = archive.by_index(index)?;
                if !entry.is_dir() {
                    let path = PathBuf::from(entry.name()?.as_ref());
                    let file = !entry.is_symlink();
                    self.put(&path, file, &mut entry)?;
                }
            }
        } else {
            let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(packed));
            for entry in archive.entries()? {
                let mut entry = entry?;
                let kind = entry.header().entry_type();
                if !kind.is_dir() {
                    let path = entry.path()?.into_owned();
                    self.put(&path, kind.is_file(), &mut entry)?;
                }
            }
        }
        // The archives for macOS and Linux have a folder around everything, those for Windows none.
        let inside: Vec<_> = fs::read_dir(&self.folder)?.collect::<io::Result<_>>()?;
        let folder = match &inside[..] {
            [only] if only.path().is_dir() => only.path(),
            _ => self.folder.clone(),
        };
        ensure!(
            folder.join(EXECUTABLE).is_file(),
            "the archive holds no {EXECUTABLE}"
        );
        Ok(folder)
    }

    fn put(&mut self, path: &Path, file: bool, from: &mut impl Read) -> Result<()> {
        if self.cancel.load(Ordering::Relaxed) {
            return Err(Cancelled.into());
        }
        let Some(target) = place(&self.folder, path)? else {
            return Ok(());
        };
        ensure!(file, "the archive holds a link: {}", path.display());
        fs::create_dir_all(target.parent().context("A file without a folder")?)?;
        let mut output = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)?;
        // One byte more than there is room for tells that it does not end there.
        let written = io::copy(&mut from.take(self.room + 1), &mut output)?;
        self.room = self
            .room
            .checked_sub(written)
            .context("the archive holds more than a release of pi")?;
        #[cfg(unix)]
        if target.file_name() == Some(EXECUTABLE.as_ref()) {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&target, fs::Permissions::from_mode(0o755))?;
        }
        Ok(())
    }
}

/// Where a file of the archive belongs, or nothing when it is left out. No name leads out of
/// `folder`.
fn place(folder: &Path, path: &Path) -> Result<Option<PathBuf>> {
    let mut parts = Vec::new();
    for part in path.components() {
        let part = match part {
            Component::CurDir => continue,
            Component::Normal(part) => part.to_str(),
            _ => None,
        };
        // On Windows a colon names a drive or a second stream of a file.
        let part = part.filter(|part| !part.contains(['\\', ':']));
        parts.push(part.with_context(|| {
            format!(
                "the archive names a file outside its folder: {}",
                path.display()
            )
        })?);
    }
    // Two, for the folder that may be around everything.
    if parts.iter().take(2).any(|part| LEFT_OUT.contains(part)) {
        return Ok(None);
    }
    Ok(Some(folder.join(parts.iter().collect::<PathBuf>())))
}

/// Start it once: a missing system library shows now, and not when somebody asks for something.
fn try_start(
    program: &Path,
    staging: &Path,
    patience: Duration,
    cancel: &AtomicBool,
) -> Result<()> {
    let said = staging.join("said");
    let mut command = Command::new(program);
    crate::runtime::quiet_console(&mut command);
    let mut child = command
        .arg("--version")
        .current_dir(staging)
        .env("PI_OFFLINE", "1")
        // Not into the settings of a pi the user works with.
        .env("PI_CODING_AGENT_DIR", staging.join("agent"))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(fs::File::create(&said)?)
        .spawn()
        .map_err(|error| anyhow!("pi does not start on this computer: {error}"))?;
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
            bail!("pi does not start on this computer: it does not answer");
        }
        thread::sleep(Duration::from_millis(20));
    };
    if status.success() {
        return Ok(());
    }
    let said = String::from_utf8_lossy(&fs::read(&said)?).into_owned();
    // "/long/path/pi: error while loading shared libraries: ..."
    let named = format!("{}: ", program.display());
    let reason = said
        .lines()
        .map(|line| line.trim().trim_start_matches(&named))
        .find(|line| !line.is_empty())
        .map_or_else(
            || status.to_string(),
            |line| line.chars().take(400).collect(),
        );
    bail!("pi does not start on this computer: {reason}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fetch::testing::{Manner, serve, serve_so};
    use sha2::{Digest, Sha256};
    use std::io::Write;

    /// The folder of one test, removed after it.
    struct Folder(PathBuf);
    impl Folder {
        fn new() -> Self {
            let path = env::temp_dir().join(format!("acemusic-pi-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
        /// A release that lies there already.
        fn has(&self, release: &str) {
            let folder = self.0.join(release);
            fs::create_dir_all(&folder).unwrap();
            fs::write(folder.join(EXECUTABLE), "").unwrap();
        }
        fn names(&self) -> Vec<String> {
            files(&self.0, false)
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    /// The names in a folder, or with `deep` the paths of all files under it.
    fn files(folder: &Path, deep: bool) -> Vec<String> {
        let mut found = Vec::new();
        for entry in fs::read_dir(folder).unwrap().map(Result::unwrap) {
            let name = entry.file_name().into_string().unwrap();
            if deep && entry.path().is_dir() {
                let inner = files(&entry.path(), true);
                found.extend(inner.iter().map(|inner| format!("{name}/{inner}")));
            } else {
                found.push(name);
            }
        }
        found.sort();
        found
    }

    /// Ends well whatever it is asked: a program of the system, or a script.
    fn harmless() -> Vec<u8> {
        if cfg!(windows) {
            fs::read(env::var_os("ComSpec").unwrap()).unwrap()
        } else {
            b"#!/bin/sh\nexit 0\n".into()
        }
    }

    fn zipped(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(io::Cursor::new(Vec::new()));
        for (name, body) in entries {
            zip.start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(body).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    fn tarred(entries: &[(&str, &[u8])], links: &[(&str, &str)]) -> Vec<u8> {
        let quick = flate2::Compression::fast();
        let mut tar = tar::Builder::new(flate2::write::GzEncoder::new(Vec::new(), quick));
        for (name, body) in entries {
            let mut header = tar::Header::new_gnu();
            // Written as it is: the crate refuses to pack a name that leads out.
            header.as_gnu_mut().unwrap().name[..name.len()].copy_from_slice(name.as_bytes());
            header.set_size(body.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            tar.append(&header, *body).unwrap();
        }
        for (name, to) in links {
            let mut header = tar::Header::new_gnu();
            header.set_entry_type(tar::EntryType::Symlink);
            header.set_size(0);
            tar.append_link(&mut header, name, to).unwrap();
        }
        tar.into_inner().unwrap().finish().unwrap()
    }

    fn unpack(packed: &[u8], zipped: bool, room: u64) -> Result<Vec<String>> {
        let folder = Folder::new();
        fs::write(folder.0.join("packed"), packed).unwrap();
        let mut unpacking = Unpacking {
            folder: folder.0.join("unpacked"),
            room,
            cancel: &AtomicBool::new(false),
        };
        Ok(files(
            &unpacking.run(&folder.0.join("packed"), zipped)?,
            true,
        ))
    }

    fn published(body: &[u8], url: String) -> Archive {
        let sum = Sha256::digest(body);
        Archive {
            url: format!("{url}/pi.zip"),
            size: body.len() as u64,
            sha256: sum.iter().map(|byte| format!("{byte:02x}")).collect(),
            macos: None,
            glibc: None,
        }
    }

    fn fetch(archive: &Archive, root: &Path) -> Result<()> {
        install_from(archive, root, &AtomicBool::new(false), &mut |_| {})
    }

    #[test]
    fn the_catalog_is_whole() {
        assert!(version(&CATALOG.pin).is_some());
        for system in ["macos", "linux", "windows"] {
            for processor in ["aarch64", "x86_64"] {
                let build = &CATALOG.builds[&format!("{system}-{processor}")];
                assert!(build.url.contains(&format!("/v{}/", CATALOG.pin)));
                assert_eq!(build.url.ends_with(".zip"), system == "windows");
                assert_eq!(build.sha256.len(), 64);
                assert!(build.size < LARGEST);
            }
        }
        let mac = &CATALOG.builds["macos-aarch64"];
        assert_eq!(mac.missing(Some(12), None).unwrap(), "macOS 13");
    }

    #[test]
    fn an_older_release_is_used_until_the_pinned_one_is_there() {
        let root = Folder::new();
        assert_eq!(installed(&root.0), None);
        for name in ["1.9.0", "1.10.2", ".1.11.0", "1.11", "notes"] {
            root.has(name);
        }
        fs::create_dir(root.0.join("1.11.9")).unwrap();
        assert_eq!(installed(&root.0).as_deref(), Some("1.10.2"));
        // Without the pinned one none of them goes.
        clear(&root.0, Duration::ZERO);
        assert_eq!(releases(&root.0).len(), 2);
        root.has(&CATALOG.pin);
        root.has("999.0.0");
        assert_eq!(installed(&root.0).as_ref(), Some(&CATALOG.pin));
        clear(&root.0, Duration::ZERO);
        // What is not a release stays.
        let mut left = [".1.11.0", "1.11", "1.11.9", CATALOG.pin.as_str(), "notes"];
        left.sort();
        assert_eq!(root.names(), left);
    }

    #[test]
    fn what_a_broken_off_installation_left_is_removed_and_nothing_else() {
        let root = Folder::new();
        sweep(&root.0.join("nothing"), Duration::ZERO);
        let staging =
            |last: char| format!(".{}{last}", "0123456789abcdef".repeat(2).split_at(31).0);
        let (left, busy) = (staging('1'), staging('2'));
        for name in [
            &left,
            &busy,
            ".git",
            ".0123",
            "0123456789abcdef0123456789abcdef",
        ] {
            fs::create_dir_all(root.0.join(name).join("unpacked")).unwrap();
            fs::write(root.0.join(name).join("packed"), "data").unwrap();
        }
        root.has("1.0.0");
        // A file of this name is not a folder of ours.
        fs::write(root.0.join(staging('3')), "").unwrap();
        // Another service is writing to this one.
        let file = fs::File::options()
            .write(true)
            .open(root.0.join(&busy).join("packed"));
        let later = std::time::SystemTime::now() + FORGOTTEN;
        file.unwrap().set_modified(later).unwrap();
        let mut names = root.names();
        // An installation of today may still go on.
        sweep(&root.0, FORGOTTEN);
        assert_eq!(root.names(), names);
        sweep(&root.0, Duration::ZERO);
        names.retain(|name| *name != left);
        assert_eq!(root.names(), names);
    }

    #[test]
    fn files_keep_their_folders_and_the_documentation_stays_out() {
        let wanted = |around: &str| -> Vec<(String, &[u8])> {
            [
                EXECUTABLE,
                "package.json",
                "theme/dark.json",
                "native/win32/a.node",
                "docs/index.md",
                "examples/a/docs.ts",
                "CHANGELOG.md",
            ]
            .map(|name| (format!("{around}{name}"), &b"data"[..]))
            .into()
        };
        let mut kept = [
            "native/win32/a.node",
            "package.json",
            EXECUTABLE,
            "theme/dark.json",
        ];
        kept.sort();
        for around in ["", "pi/", "./pi/", "./"] {
            let entries = wanted(around);
            let entries: Vec<_> = entries
                .iter()
                .map(|(name, body)| (&name[..], *body))
                .collect();
            assert_eq!(unpack(&zipped(&entries), true, 99).unwrap(), kept);
            assert_eq!(unpack(&tarred(&entries, &[]), false, 99).unwrap(), kept);
        }
    }

    #[test]
    fn an_archive_does_not_reach_out_of_its_folder() {
        for name in [
            "../pi",
            "theme/../../pi",
            "/tmp/pi",
            "docs/../../pi",
            "C:/pi",
            "pi:hidden",
            "a\\..\\..\\pi",
        ] {
            let entries = [(EXECUTABLE, &b"data"[..]), (name, b"data")];
            for (packed, zip) in [(zipped(&entries), true), (tarred(&entries, &[]), false)] {
                let error = unpack(&packed, zip, 99).unwrap_err().to_string();
                assert!(error.contains("outside its folder"), "{name}: {error}");
            }
        }
        let program = [(EXECUTABLE, &b"data"[..])];
        let link = tarred(&program, &[("theme", "/etc")]);
        let error = unpack(&link, false, 99).unwrap_err().to_string();
        assert!(error.contains("a link: theme"), "{error}");
        let error = unpack(&zipped(&program), true, 3).unwrap_err().to_string();
        assert!(error.contains("holds more than"), "{error}");
        assert_eq!(unpack(&zipped(&program), true, 4).unwrap(), [EXECUTABLE]);
        let error = unpack(&zipped(&[("README.md", b"")]), true, 99).unwrap_err();
        assert!(error.to_string().contains("holds no pi"), "{error}");
    }

    #[test]
    fn a_release_replaces_the_one_before_it() {
        let root = Folder::new();
        root.has("1.0.0");
        // What a removal left behind that broke off.
        fs::create_dir_all(root.0.join(&CATALOG.pin).join("theme")).unwrap();
        let program = harmless();
        let body = zipped(&[(EXECUTABLE, &program), ("theme/dark.json", b"{}")]);
        let archive = published(&body, serve(body.clone(), Duration::ZERO, 200));
        let mut told = Vec::new();
        install_from(&archive, &root.0, &AtomicBool::new(false), &mut |step| {
            told.push(step.clone())
        })
        .unwrap();
        assert_eq!(told[0].file, format!("pi · {}", CATALOG.pin));
        assert_eq!(told.last().unwrap().bytes_done, body.len() as u64);
        assert_eq!(installed(&root.0).as_ref(), Some(&CATALOG.pin));
        // The one before it may be at work. Nothing of the download and the first start stays.
        assert_eq!(root.names(), ["1.0.0", CATALOG.pin.as_str()]);
        clear(&root.0, Duration::ZERO);
        assert_eq!(root.names(), [CATALOG.pin.as_str()]);
        let folder = root.0.join(&CATALOG.pin);
        assert_eq!(files(&folder, true), [EXECUTABLE, "theme/dark.json"]);
        remove_from(&root.0, LEAVING).unwrap();
        assert!(!root.0.exists());
        remove_from(&root.0, LEAVING).unwrap();
    }

    #[test]
    fn the_older_release_stays_when_an_update_fails() {
        let root = Folder::new();
        root.has("1.0.0");
        let kept = |error: anyhow::Error| {
            assert_eq!(root.names(), ["1.0.0"], "{error}");
            error.to_string()
        };
        let body = zipped(&[(EXECUTABLE, b"not a program")]);
        let address = || serve(body.clone(), Duration::ZERO, 200);

        let mut other = published(&body, address());
        other.sha256 = "0".repeat(64);
        let error = kept(fetch(&other, &root.0).unwrap_err());
        assert!(error.starts_with("pi could not be downloaded: "), "{error}");

        let error = kept(fetch(&published(&body, address()), &root.0).unwrap_err());
        assert!(error.starts_with("pi does not start on this"), "{error}");

        let linked = tarred(&[(EXECUTABLE, b"data")], &[("theme", "/etc")]);
        let mut archive = published(&linked, serve(linked.clone(), Duration::ZERO, 200));
        archive.url = archive.url.replace(".zip", ".tar.gz");
        let error = kept(fetch(&archive, &root.0).unwrap_err());
        assert_eq!(error, "The archive of pi is damaged");
        let full = io::Error::from_raw_os_error(if cfg!(windows) { 112 } else { 28 });
        let error = unusable(anyhow::Error::from(full).context("somewhere")).to_string();
        assert!(error.starts_with("pi could not be unpacked: "), "{error}");
        assert_eq!(
            unusable(io::Error::other("corrupt").into()).to_string(),
            "The archive of pi is damaged"
        );

        let manner = Manner {
            delay: Duration::ZERO,
            status: 200,
            pace: Some(20),
        };
        let slow = published(&body, serve_so(body.clone(), manner));
        let cancel = AtomicBool::new(false);
        let error = install_from(&slow, &root.0, &cancel, &mut |step| {
            cancel.store(step.bytes_done > 0, Ordering::Relaxed)
        })
        .unwrap_err();
        assert!(error.is::<Cancelled>(), "{error}");
        kept(error);
    }

    #[cfg(unix)]
    #[test]
    fn a_first_start_that_fails_says_why() {
        use std::os::unix::fs::PermissionsExt;
        let folder = Folder::new();
        let program = folder.0.join(EXECUTABLE);
        let start = |body: &str| {
            fs::write(&program, format!("#!/bin/sh\n{body}\n")).unwrap();
            fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
            let patience = Duration::from_millis(500);
            try_start(&program, &folder.0, patience, &AtomicBool::new(false))
        };
        start("test \"$1\" = --version && test -n \"$PI_OFFLINE\"").unwrap();
        let error =
            start("echo \"$0: error while loading shared libraries: libm.so.6\" >&2; exit 127");
        assert_eq!(
            error.unwrap_err().to_string(),
            "pi does not start on this computer: error while loading shared libraries: libm.so.6"
        );
        let error = start("exec sleep 60").unwrap_err().to_string();
        assert!(error.ends_with("it does not answer"), "{error}");
    }

    #[cfg(windows)]
    #[test]
    fn a_release_that_runs_stays_whole() {
        let root = Folder::new();
        root.has("1.0.0");
        let folder = root.0.join("1.0.0");
        fs::write(folder.join("package.json"), "{}").unwrap();
        fs::write(folder.join(EXECUTABLE), harmless()).unwrap();
        let mut running = Command::new(folder.join(EXECUTABLE))
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        let error = remove_from(&root.0, Duration::ZERO).unwrap_err();
        assert!(error.to_string().contains("still running"), "{error}");
        assert_eq!(files(&folder, true), ["package.json", EXECUTABLE]);
        running.kill().unwrap();
        running.wait().unwrap();
        remove_from(&root.0, LEAVING).unwrap();
        assert!(!root.0.exists());
    }
}
