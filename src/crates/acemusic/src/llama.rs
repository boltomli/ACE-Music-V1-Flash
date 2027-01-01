//! The language models that write songs on this computer, and llama.cpp, which runs them.
//!
//! `assets/writers.json` lists the models with every file pinned by revision, size and SHA-256,
//! and one release of llama.cpp (`src/tools/llamacpp/write_catalog.py` writes it). Weights go
//! into `llama.cpp/` in the models folder, the engine into a private folder of this program.
//! The service starts and stops it (`daemon/writer.rs`).
use crate::engine_archive::{Archive, START, fetch_archive, try_start};
use crate::fetch::{self, Hub, Progress, RemoteFile, Source};
use anyhow::{Context, Result, bail, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    env, fs,
    io::{self, Read},
    path::{Path, PathBuf},
    sync::{
        LazyLock,
        atomic::{self, AtomicBool},
    },
};

/// A `llama-server` to use instead of the installed one, for a computer without a build.
pub const ENGINE_VARIABLE: &str = "ACEMUSIC_LLAMA_SERVER";
/// How messages call it.
const ENGINE: &str = "The writing engine";
const EXECUTABLE: &str = if cfg!(windows) {
    "llama-server.exe"
} else {
    "llama-server"
};

#[derive(Deserialize)]
struct Catalog {
    pin: String,
    fetched: String,
    engine: BTreeMap<String, Archive>,
    families: BTreeMap<String, Family>,
    models: BTreeMap<String, Model>,
}

#[derive(Deserialize)]
struct Family {
    title: String,
    about: String,
    #[serde(default)]
    recommended: bool,
    license: String,
    commercial: String,
    languages: Vec<String>,
    page: String,
    ranking: Value,
}

/// One download size of a family.
#[derive(Deserialize)]
pub struct Model {
    family: String,
    variant: String,
    files: Vec<Weight>,
}

#[derive(Deserialize)]
struct Weight {
    repository: String,
    revision: String,
    path: String,
    size: u64,
    sha256: String,
}

static CATALOG: LazyLock<Catalog> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../assets/writers.json")).expect("the pinned catalog")
});

pub fn model(id: &str) -> Result<&'static Model> {
    CATALOG
        .models
        .get(id)
        .with_context(|| format!("Unknown writing model: {id}"))
}

pub fn weights_folder(models: &Path) -> PathBuf {
    models.join("llama.cpp")
}

impl Weight {
    fn name(&self) -> &str {
        self.path.rsplit('/').next().unwrap_or_default()
    }

    fn remote(&self) -> RemoteFile {
        RemoteFile {
            path: self.name().into(),
            size: self.size,
            sha256: Some(self.sha256.clone()),
            git_oid: None,
        }
    }
}

impl Model {
    fn family(&self) -> &'static Family {
        &CATALOG.families[&self.family]
    }

    /// "Qwen3.5 9B"
    pub fn name(&self) -> String {
        format!("{} {}", self.family().title, self.variant)
    }

    pub fn size(&self) -> u64 {
        self.files.iter().map(|file| file.size).sum()
    }

    /// Bytes still to fetch.
    pub fn remaining(&self, models: &Path) -> u64 {
        let files: Vec<_> = self.files.iter().map(Weight::remote).collect();
        fetch::preview_bytes(&weights_folder(models), &files)
    }

    /// Whether every file is there and checked: a download has its own name until then.
    pub fn present(&self, models: &Path) -> bool {
        let folder = weights_folder(models);
        self.files.iter().all(|file| {
            fs::metadata(folder.join(file.name())).is_ok_and(|there| there.len() == file.size)
        })
    }

    /// What the engine opens: the first file names the others.
    pub fn path(&self, models: &Path) -> PathBuf {
        weights_folder(models).join(self.files[0].name())
    }
}

fn engine_root() -> PathBuf {
    env::var_os("HOME")
        .or_else(|| env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_default()
        .join(".local/share/acemusic/llamacpp")
}

/// The engine to write with, when there is one: the pinned release, else one that an earlier
/// ACE Music installed. That one goes on working until a model is downloaded the next time.
pub fn engine() -> Option<PathBuf> {
    if let Some(own) = env::var_os(ENGINE_VARIABLE).filter(|value| !value.is_empty()) {
        return Some(PathBuf::from(own)).filter(|path| path.is_file());
    }
    engine_in(&engine_root())
}

fn engine_in(root: &Path) -> Option<PathBuf> {
    let pinned = root.join(&CATALOG.pin).join(EXECUTABLE);
    if pinned.is_file() {
        return Some(pinned);
    }
    let number = |name: &str| name.strip_prefix('b')?.parse::<u64>().ok();
    fs::read_dir(root)
        .ok()?
        .flatten()
        .filter_map(|entry| Some((number(entry.file_name().to_str()?)?, entry.path())))
        .map(|(number, folder)| (number, folder.join(EXECUTABLE)))
        .filter(|(_, program)| program.is_file())
        .max()
        .map(|(_, program)| program)
}

fn vulkan(name: &str) -> bool {
    name.contains("ggml-vulkan")
}

/// Whether the engine reaches the graphics card through Vulkan.
pub fn uses_vulkan() -> bool {
    engine()
        .and_then(|program| fs::read_dir(program.parent()?).ok())
        .is_some_and(|files| {
            files
                .flatten()
                .any(|file| file.file_name().to_str().is_some_and(vulkan))
        })
}

/// The installed engine without its Vulkan library, for a graphics driver that crashes it. The
/// driver is started even with `--device none`, as long as the library lies beside the program.
pub fn engine_without_vulkan() -> Result<PathBuf> {
    let program = engine().context("Install the writing model first")?;
    without_vulkan(
        program
            .parent()
            .context("The writing engine has no folder")?,
    )
}

fn without_vulkan(folder: &Path) -> Result<PathBuf> {
    let (root, name) = folder
        .parent()
        .zip(folder.file_name().and_then(|name| name.to_str()))
        .context("The writing engine has no folder")?;
    let target = root.join(format!("{name}-cpu"));
    if target.join(EXECUTABLE).is_file() {
        return Ok(target.join(EXECUTABLE));
    }
    let staging = root.join(format!(".{}", uuid::Uuid::new_v4().simple()));
    fs::create_dir(&staging)?;
    let result: Result<PathBuf> = (|| {
        for file in fs::read_dir(folder)?.flatten() {
            let name = file.file_name();
            if name.to_str().is_some_and(vulkan) {
                continue;
            }
            // The same files under a second name, where the disk can do that.
            let to = staging.join(&name);
            if fs::hard_link(file.path(), &to).is_err() {
                fs::copy(file.path(), &to)?;
            }
        }
        if target.exists() {
            fs::remove_dir_all(&target)?;
        }
        fs::rename(&staging, &target)?;
        Ok(target.join(EXECUTABLE))
    })();
    let _ = fs::remove_dir_all(&staging);
    result.context("The writing engine could not be prepared for the processor")
}

fn archive() -> Result<&'static Archive> {
    let platform = format!("{}-{}", env::consts::OS, env::consts::ARCH);
    let archive = CATALOG.engine.get(&platform).with_context(|| {
        format!("There is no writing engine for this computer ({platform}). Set {ENGINE_VARIABLE} to your own llama-server")
    })?;
    if let Some(system) = archive.needs() {
        bail!(
            "Writing with a model on this computer needs {system} or later. Set {ENGINE_VARIABLE} to your own llama-server"
        );
    }
    Ok(archive)
}

/// Why this computer cannot run a writing model, or `None` when it can.
pub fn unsupported() -> Option<String> {
    if engine().is_some() {
        return None;
    }
    archive().err().map(|error| error.to_string())
}

/// The system the engine needs, when this computer has an older one.
fn needs_system() -> Option<String> {
    if engine().is_some() {
        return None;
    }
    CATALOG
        .engine
        .get(&format!("{}-{}", env::consts::OS, env::consts::ARCH))?
        .needs()
}

/// The model to write with after these were installed: the one in use when it is among them,
/// else the recommended one, else the first.
pub fn preferred(ids: &[String]) -> Option<&str> {
    let saved = crate::settings::read();
    let saved = Some(&saved["language"]).filter(|choice| choice["server"] == crate::language::OWN);
    let chosen =
        |wanted: &dyn Fn(&str) -> bool| ids.iter().map(String::as_str).find(|id| wanted(id));
    chosen(&|id| saved.is_some_and(|choice| choice["model"] == id))
        .or_else(|| chosen(&recommended))
        .or_else(|| chosen(&|_| true))
}

/// The models that can write from this folder, the recommended one first.
pub fn installed(models: &Path) -> Vec<&'static str> {
    let mut found: Vec<_> = CATALOG
        .models
        .iter()
        .filter(|(_, model)| model.present(models))
        .map(|(id, _)| id.as_str())
        .collect();
    found.sort_by_key(|id| !recommended(id));
    found
}

fn recommended(id: &str) -> bool {
    let model = &CATALOG.models[id];
    model.family().recommended && id == model.family
}

/// Why a model cannot run here. Its weights must fit into the memory; what does not fit on
/// the graphics card is computed by the processor.
fn too_large(id: &str, memory: Option<u64>) -> Option<String> {
    const GIB: f64 = (1u64 << 30) as f64;
    let model = CATALOG.models.get(id)?;
    let (size, memory) = (model.size(), memory?);
    (size >= memory).then(|| {
        format!(
            "{} needs more than {} GiB of memory; this computer has {}",
            model.name(),
            (size as f64 / GIB).round(),
            (memory as f64 / GIB).round()
        )
    })
}

/// What Setup and Settings offer, in the fields of audio.cpp's cards.
pub fn cards() -> Value {
    let memory = crate::hardware::known().ram_bytes;
    let models: serde_json::Map<_, _> = CATALOG
        .models
        .iter()
        .map(|(id, model)| {
            let family = model.family();
            let mut ranking = family.ranking.clone();
            ranking["commercial"] = json!(family.commercial);
            let card = json!({
                "family": model.family, "title": family.title, "variant": model.variant,
                "name": model.name(), "description": family.about, "license": family.license,
                "page": family.page, "languages": family.languages,
                "recommended": recommended(id), "ranking": ranking, "size": model.size(),
                // This computer's memory, when the model does not fit into it.
                "memory": memory.filter(|_| too_large(id, memory).is_some()),
            });
            (id.clone(), card)
        })
        .collect();
    json!({"pin": CATALOG.pin, "fetched": CATALOG.fetched,
        "supported": unsupported().is_none(), "needs_system": needs_system(), "models": models})
}

/// Refuse models that cannot run here, before anything is fetched.
pub fn check(ids: &[String]) -> Result<()> {
    if ids.is_empty() {
        return Ok(());
    }
    for id in ids {
        model(id)?;
    }
    if let Some(reason) = unsupported() {
        bail!(reason);
    }
    let memory = crate::hardware::known().ram_bytes;
    if let Some(reason) = ids.iter().find_map(|id| too_large(id, memory)) {
        bail!(reason);
    }
    Ok(())
}

/// Whether the engine in use is the user's own.
pub fn own_engine() -> bool {
    env::var_os(ENGINE_VARIABLE).is_some_and(|value| !value.is_empty())
}

/// Bytes of the engine while it is missing, or older than the pinned one.
pub fn engine_bytes() -> Result<u64> {
    if own_engine() || engine_root().join(&CATALOG.pin).join(EXECUTABLE).is_file() {
        return Ok(0);
    }
    match archive() {
        Ok(archive) => Ok(archive.size),
        // This computer goes on with the one it has.
        Err(_) if engine().is_some() => Ok(0),
        Err(error) => Err(error),
    }
}

/// Install a model, and the engine when it is missing or older than the pinned one.
pub fn install(
    id: &str,
    models: &Path,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(&Progress),
) -> Result<()> {
    let model = model(id)?;
    let root = engine_root();
    if !own_engine() && !root.join(&CATALOG.pin).join(EXECUTABLE).is_file() {
        let update = archive().and_then(|archive| install_engine(archive, &root, cancel, progress));
        // An older engine still runs the model.
        if update.is_err() && (cancel.load(atomic::Ordering::Relaxed) || engine_in(&root).is_none())
        {
            update?;
        }
    }
    let total = model.size();
    let mut before = 0;
    for weight in &model.files {
        let mut hub = Hub::new(Source::HuggingFace, None);
        hub.repository = weight.repository.clone();
        hub.revision = &weight.revision;
        fetch::download_from(
            &hub,
            &[weight.remote()],
            [weight.path.as_str()].into_iter(),
            &weights_folder(models),
            cancel,
            &mut |step| {
                let mut all = step.clone();
                all.bytes = total;
                all.bytes_done = before + step.bytes_done.min(weight.size);
                progress(&all);
            },
        )?;
        before += weight.size;
    }
    Ok(())
}

fn install_engine(
    archive: &Archive,
    root: &Path,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(&Progress),
) -> Result<()> {
    let tag = &CATALOG.pin;
    fs::create_dir_all(root)?;
    let staging = root.join(format!(".{}", uuid::Uuid::new_v4().simple()));
    fs::create_dir(&staging)?;
    let result = (|| {
        let packed = staging.join("packed");
        let name = format!("llama.cpp · {tag}");
        fetch_archive(ENGINE, &name, archive, &packed, cancel, progress)?;
        let folder = staging.join("engine");
        fs::create_dir(&folder)?;
        if archive.url.ends_with(".zip") {
            unzip(&packed, &folder)?;
        } else {
            untar(&packed, &folder)?;
        }
        ensure!(
            folder.join(EXECUTABLE).is_file(),
            "The writing engine's archive holds no {EXECUTABLE}"
        );
        // Before gigabytes of weights are fetched for it.
        try_start(ENGINE, &folder.join(EXECUTABLE), START, cancel)?;
        let target = root.join(tag);
        if target.exists() {
            // Left without its program, or it would have been used.
            fs::rename(&target, staging.join("previous"))?;
        }
        fs::rename(folder, target)?;
        Ok(())
    })();
    let _ = fs::remove_dir_all(&staging);
    result
}

/// Whether a file of the archive is needed: the server, the libraries it loads and the
/// licenses. The other programs stay out.
fn wanted(name: &str) -> bool {
    name == EXECUTABLE
        || name.starts_with("LICENSE")
        || name.ends_with(".dll")
        || name.ends_with(".dylib")
        || name.contains(".so")
}

/// Everything lies in one folder of the archive, and only plain file names are taken from it.
fn plain(path: &Path) -> Result<String> {
    path.file_name()
        .and_then(|name| name.to_str())
        .map(str::to_owned)
        .context("Unusable file name in the writing engine's archive")
}

fn put(entry: &mut impl Read, folder: &Path, name: &str) -> Result<()> {
    let target = folder.join(name);
    let mut output = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)?;
    io::copy(entry, &mut output)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = if name == EXECUTABLE { 0o755 } else { 0o644 };
        fs::set_permissions(&target, fs::Permissions::from_mode(mode))?;
    }
    Ok(())
}

fn unzip(packed: &Path, folder: &Path) -> Result<()> {
    let mut archive = zip::ZipArchive::new(fs::File::open(packed)?)?;
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index)?;
        if entry.is_dir() {
            continue;
        }
        let path = entry
            .enclosed_name()
            .context("The writing engine's archive names a file outside its folder")?;
        ensure!(
            !entry.is_symlink(),
            "The writing engine's archive holds a link"
        );
        let name = plain(&path)?;
        if wanted(&name) {
            put(&mut entry, folder, &name)?;
        }
    }
    Ok(())
}

fn untar(packed: &Path, folder: &Path) -> Result<()> {
    let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(fs::File::open(packed)?));
    let mut links = Vec::new();
    for entry in archive.entries()? {
        let mut entry = entry?;
        let kind = entry.header().entry_type();
        if kind.is_dir() {
            continue;
        }
        let name = plain(&entry.path()?)?;
        if !wanted(&name) {
            continue;
        }
        if kind.is_symlink() {
            // A library's shorter names: libllama.so -> libllama.so.1 -> libllama.so.1.2.0
            let to = entry.link_name()?.context("A link to nothing")?;
            ensure!(
                to.components().count() == 1,
                "The writing engine's archive links to a file outside its folder"
            );
            links.push((name, plain(&to)?));
            continue;
        }
        ensure!(
            kind.is_file(),
            "The writing engine's archive holds more than files"
        );
        put(&mut entry, folder, &name)?;
    }
    for (name, to) in links {
        link(&to, &folder.join(name))?;
    }
    Ok(())
}

#[cfg(unix)]
fn link(to: &str, name: &Path) -> Result<()> {
    Ok(std::os::unix::fs::symlink(to, name)?)
}

/// The archives for Windows are zip files, which hold no links.
#[cfg(not(unix))]
fn link(to: &str, name: &Path) -> Result<()> {
    bail!(
        "The writing engine's archive holds a link: {} to {to}",
        name.display()
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_catalog_is_whole() {
        for (id, model) in &CATALOG.models {
            assert!(CATALOG.families.contains_key(&model.family), "{id}");
            let plain = |b: u8| b.is_ascii_alphanumeric() || b".-".contains(&b);
            assert!(id.bytes().all(plain), "{id}");
            assert!(!model.files.is_empty());
            for file in &model.files {
                assert!(file.name().ends_with(".gguf"));
                assert_eq!((file.sha256.len(), file.revision.len()), (64, 40));
            }
        }
        let first: Vec<_> = CATALOG.models.keys().filter(|id| recommended(id)).collect();
        assert_eq!(first, ["qwen3.5-9b"]);
        for platform in ["macos-aarch64", "linux-x86_64", "windows-x86_64"] {
            assert_eq!(CATALOG.engine[platform].sha256.len(), 64);
        }
        let parts = &CATALOG.models["qwen4-35b-a3b"];
        assert!(
            parts
                .path(Path::new("m"))
                .ends_with("llama.cpp/Qwen4-35B-A3B-UD-Q4_K_M-00001-of-00002.gguf")
        );
    }

    #[test]
    fn a_model_larger_than_the_memory_is_not_offered() {
        let gib = 1u64 << 30;
        let said = too_large("qwen4-35b-a3b", Some(16 * gib)).unwrap();
        assert_eq!(
            said,
            "Qwen4 35B-A3B needs more than 33 GiB of memory; this computer has 16"
        );
        assert_eq!(too_large("qwen3.5-9b", Some(16 * gib)), None);
        assert_eq!(too_large("qwen4-35b-a3b", None), None);
    }

    #[test]
    fn an_older_engine_is_used_until_the_pinned_one_is_there() {
        let root = env::temp_dir().join(format!("acemusic-llama-{}", uuid::Uuid::new_v4()));
        assert_eq!(engine_in(&root), None);
        for tag in ["b900", "b12000", "note"] {
            fs::create_dir_all(root.join(tag)).unwrap();
            fs::write(root.join(tag).join(EXECUTABLE), "").unwrap();
        }
        assert_eq!(engine_in(&root), Some(root.join("b12000").join(EXECUTABLE)));
        let pinned = root.join(&CATALOG.pin);
        fs::create_dir_all(&pinned).unwrap();
        fs::write(pinned.join(EXECUTABLE), "").unwrap();
        assert_eq!(engine_in(&root), Some(pinned.join(EXECUTABLE)));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn the_engine_for_a_broken_graphics_driver_has_everything_but_vulkan() {
        let root = env::temp_dir().join(format!("acemusic-llama-{}", uuid::Uuid::new_v4()));
        let folder = root.join(&CATALOG.pin);
        fs::create_dir_all(&folder).unwrap();
        for name in [
            EXECUTABLE,
            "ggml-vulkan.dll",
            "libggml-vulkan.so",
            "ggml-cpu.dll",
        ] {
            fs::write(folder.join(name), name).unwrap();
        }
        let program = without_vulkan(&folder).unwrap();
        let names = |folder: &Path| {
            let mut names: Vec<_> = fs::read_dir(folder)
                .unwrap()
                .map(|entry| entry.unwrap().file_name().into_string().unwrap())
                .collect();
            names.sort();
            names
        };
        assert_eq!(
            names(program.parent().unwrap()),
            ["ggml-cpu.dll", EXECUTABLE]
        );
        assert_eq!(without_vulkan(&folder).unwrap(), program);
        // The complete one stays the engine, and nothing else is left behind.
        assert_eq!(names(&folder).len(), 4);
        assert_eq!(names(&root).len(), 2);
        assert_eq!(engine_in(&root), Some(folder.join(EXECUTABLE)));
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn only_the_server_and_its_libraries_are_taken_from_the_archive() {
        let folder = env::temp_dir().join(format!("acemusic-llama-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(folder.join("out")).unwrap();
        let pack = |name: &str, links: &[(&str, &str)]| {
            let path = folder.join(name);
            let file = fs::File::create(&path).unwrap();
            let mut tar = tar::Builder::new(flate2::write::GzEncoder::new(
                file,
                flate2::Compression::fast(),
            ));
            for name in ["llama-server", "llama-cli", "libllama.so.1.2.0", "LICENSE"] {
                let mut header = tar::Header::new_gnu();
                header.set_size(4);
                header.set_mode(0o777);
                tar.append_data(&mut header, format!("llama-b1/{name}"), &b"data"[..])
                    .unwrap();
            }
            for (name, to) in links {
                let mut header = tar::Header::new_gnu();
                header.set_entry_type(tar::EntryType::Symlink);
                header.set_size(0);
                tar.append_link(&mut header, format!("llama-b1/{name}"), to)
                    .unwrap();
            }
            tar.into_inner().unwrap().finish().unwrap();
            path
        };
        let good = pack("good", &[("libllama.so", "libllama.so.1.2.0")]);
        untar(&good, &folder.join("out")).unwrap();
        let mut names: Vec<_> = fs::read_dir(folder.join("out"))
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        assert_eq!(
            names,
            [
                "LICENSE",
                "libllama.so",
                "libllama.so.1.2.0",
                "llama-server"
            ]
        );
        assert_eq!(
            fs::read_to_string(folder.join("out/libllama.so")).unwrap(),
            "data"
        );
        let bad = pack("bad", &[("libllama.so", "../../etc/passwd")]);
        fs::create_dir(folder.join("bad-out")).unwrap();
        assert!(untar(&bad, &folder.join("bad-out")).is_err());
        fs::remove_dir_all(folder).unwrap();
    }
}
