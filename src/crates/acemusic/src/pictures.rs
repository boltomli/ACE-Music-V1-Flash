//! Pictures and short video clips drawn on this computer with stable-diffusion.cpp: its
//! versions, the models and how they are installed, and the command that draws one.
//!
//! `assets/pictures.json` lists every image and video model on offer, with each file pinned by
//! revision, size and SHA-256 (`src/tools/sdcpp/write_catalog.py` writes it), and the
//! recommended engine release. Weights go into `sd.cpp/` in the models folder, where a
//! `<name>.json` recipe adds a model of the user's own. Engine versions stay side by side in
//! a private folder of this program. A request only names a model or an installed version,
//! never a path or a program.
use crate::engine_archive::{Archive, START, fetch_archive, try_start};
use crate::fetch::{self, Hub, Progress, RemoteFile, Source};
use crate::settings::valid_audiocpp_id as valid_id;
use anyhow::{Context, Result, anyhow, bail, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    env, fs, io,
    path::{Path, PathBuf},
    process::Command,
    sync::{LazyLock, atomic::AtomicBool},
};

mod scenes;
pub use scenes::{STYLES, Scene, along, compose, compose_clip, style_for, suggest};

/// A program to use instead of the installed versions, for a computer without a build.
/// Read from the environment the service was started with.
pub const ENGINE_VARIABLE: &str = "ACEMUSIC_SD_CLI";
/// The setting that holds the version chosen in place of the recommended one.
pub const VERSION: &str = "sdcpp_version";
/// How messages call it.
const ENGINE: &str = "The picture engine";
const EXTERNAL: &str = "external";
const RELEASES: &str = "https://api.github.com/repos/leejet/stable-diffusion.cpp/releases";
const DOWNLOADS: &str = "https://github.com/leejet/stable-diffusion.cpp/releases/download/";
const EXECUTABLE: &str = if cfg!(windows) {
    "sd-cli.exe"
} else {
    "sd-cli"
};
/// The files a model is made of, by the engine's option for each.
const PARTS: [&str; 12] = [
    "model",
    "diffusion-model",
    "llm",
    "vae",
    "clip_l",
    "clip_g",
    "t5xxl",
    "tokenizer",
    "llm_vision",
    "high-noise-diffusion-model",
    "audio-vae",
    "embeddings-connectors",
];
/// Sampling settings a model may carry. None of them names a file.
const OPTIONS: [&str; 12] = [
    "sampling-method",
    "scheduler",
    "sigmas",
    "flow-shift",
    "guidance",
    "extra-sample-args",
    "linear-scale",
    "attn-scale",
    "high-noise-steps",
    "high-noise-cfg-scale",
    "vae-tile-size",
    "vae-tile-overlap",
];
const GIB: f64 = (1u64 << 30) as f64;

#[derive(Deserialize)]
pub struct Catalog {
    pub pin: String,
    pub fetched: String,
    engine: BTreeMap<String, Archive>,
    pub families: BTreeMap<String, Family>,
    pub models: BTreeMap<String, Model>,
    files: BTreeMap<String, Weight>,
}

/// The glibc a Linux build made on this Ubuntu needs. The 24.04 builds ask for 2.38.
fn ubuntu_glibc(name: &str) -> Option<u32> {
    let (_, rest) = name.split_once("-Ubuntu-")?;
    match rest.split('-').next()? {
        "22.04" => Some(35),
        "24.04" => Some(38),
        _ => None,
    }
}

/// How a model draws: shared by every download size of a family, and by the user's recipes.
/// The catalog says all of it, and `src/tools/sdcpp/checks.json` records the pictures drawn
/// with exactly these settings.
#[derive(Deserialize, Clone)]
pub struct Settings {
    pub steps: u32,
    pub cfg: f64,
    /// The side of a square picture the model was made for, when it is not 1024.
    pub side: Option<u32>,
    #[serde(default)]
    options: BTreeMap<String, String>,
    /// False for a model that draws blank pictures with Metal's tensor operations.
    #[serde(default = "yes")]
    metal_tensor: bool,
    /// What one clip is, for a model that makes video. Without it the model draws pictures.
    pub clip: Option<Clip>,
}

/// A clip as the model was made for it, lying on its long side.
#[derive(Deserialize, Clone, Copy)]
pub struct Clip {
    pub frames: u32,
    pub fps: u32,
    pub width: u32,
    pub height: u32,
}

impl Clip {
    pub fn seconds(&self) -> f64 {
        f64::from(self.frames) / f64::from(self.fps)
    }

    /// Width and height for a shape: 1 is wide, -1 tall and 0 a square with as many dots.
    pub fn fit(&self, shape: i8) -> (u32, u32) {
        match shape {
            0 => {
                let side = f64::from(self.width * self.height).sqrt() as u32 / 32 * 32;
                (side, side)
            }
            1.. => (self.width, self.height),
            _ => (self.height, self.width),
        }
    }
}

#[derive(Deserialize)]
pub struct Family {
    pub title: String,
    pub about: String,
    #[serde(default)]
    pub recommended: bool,
    pub license: String,
    /// yes, conditional or no; absent when nobody states it.
    pub commercial: Option<String>,
    /// A license condition said before the download.
    pub terms: Option<String>,
    pub tags: Vec<String>,
    pub page: String,
    pub ranking: Value,
    pub settings: Settings,
}

/// One download size of a family.
#[derive(Deserialize)]
pub struct Model {
    pub family: String,
    pub variant: String,
    files: BTreeMap<String, String>,
}

#[derive(Deserialize)]
struct Weight {
    repository: String,
    revision: String,
    path: String,
    size: u64,
    sha256: String,
    /// A folder of its own, for a file name several repositories use.
    folder: Option<String>,
    /// The revision with the file's folder in the repository.
    #[serde(skip)]
    from: String,
}

fn yes() -> bool {
    true
}

static CATALOG: LazyLock<Catalog> = LazyLock::new(|| {
    let mut catalog: Catalog =
        serde_json::from_str(include_str!("../assets/pictures.json")).expect("the pinned catalog");
    for weight in catalog.files.values_mut() {
        weight.from = match weight.path.rsplit_once('/') {
            Some((folder, _)) => format!("{}/{folder}", weight.revision),
            None => weight.revision.clone(),
        };
    }
    catalog
});

pub fn catalog() -> &'static Catalog {
    &CATALOG
}

pub fn model(id: &str) -> Result<&'static Model> {
    CATALOG
        .models
        .get(id)
        .with_context(|| format!("Unknown picture model: {id}"))
}

/// The recommended picture model, or the recommended video model.
pub fn recommended(video: bool) -> &'static str {
    CATALOG
        .models
        .iter()
        .find(|(id, model)| {
            **id == model.family && model.family().recommended && model.video() == video
        })
        .map(|(id, _)| id.as_str())
        .expect("one family of each kind is recommended")
}

impl Weight {
    fn remote(&self) -> RemoteFile {
        RemoteFile {
            path: self.path.rsplit('/').next().unwrap_or_default().into(),
            size: self.size,
            sha256: Some(self.sha256.clone()),
            git_oid: None,
        }
    }

    fn folder(&self, models: &Path) -> PathBuf {
        let root = weights_folder(models);
        match &self.folder {
            Some(folder) => root.join(folder),
            None => root,
        }
    }

    fn remaining(&self, models: &Path) -> u64 {
        fetch::preview_bytes(&self.folder(models), &[self.remote()])
    }
}

pub fn weights_folder(models: &Path) -> PathBuf {
    models.join("sd.cpp")
}

impl Model {
    pub fn family(&self) -> &'static Family {
        &CATALOG.families[&self.family]
    }

    /// The family's name, with the download size where there is a choice.
    pub fn name(&self) -> String {
        format!("{} · {}", self.family().title, self.variant)
    }

    /// Whether it makes video clips and not pictures.
    pub fn video(&self) -> bool {
        self.family().settings.clip.is_some()
    }

    fn weights(&self) -> impl Iterator<Item = &'static Weight> {
        self.files.values().map(|name| &CATALOG.files[name])
    }

    pub fn size(&self) -> u64 {
        self.weights().map(|file| file.size).sum()
    }

    /// Bytes still to fetch. Models share text encoders and decoders, which are kept once.
    pub fn remaining(&self, models: &Path) -> u64 {
        self.weights().map(|file| file.remaining(models)).sum()
    }

    pub fn present(&self, models: &Path) -> bool {
        self.remaining(models) == 0
    }

    fn install(
        &'static self,
        models: &Path,
        cancel: &AtomicBool,
        progress: &mut dyn FnMut(&Progress),
    ) -> Result<()> {
        let total = self.size();
        let mut before = 0;
        for weight in self.weights() {
            let mut hub = Hub::new(Source::HuggingFace, None);
            hub.repository = weight.repository.clone();
            hub.revision = &weight.from;
            fetch::download(
                &hub,
                &[weight.remote()],
                &weight.folder(models),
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
}

/// A model that can draw: every file is in the models folder.
pub struct Ready {
    pub name: String,
    pub license: String,
    pub settings: Settings,
    files: Vec<(String, PathBuf)>,
}

impl Ready {
    /// The picture's size for this model: one made for smaller pictures keeps the shape.
    pub fn fit(&self, width: u32, height: u32) -> (u32, u32) {
        let side = self.settings.side.unwrap_or(1024);
        let fit = |length: u32| (length * side / 1024).div_ceil(16) * 16;
        (fit(width), fit(height))
    }

    /// The same model with the engine's guard against overflow, unless it has one.
    pub fn guarded(&self) -> Option<Ready> {
        let mut settings = self.settings.clone();
        if GUARD
            .iter()
            .any(|name| settings.options.contains_key(*name))
        {
            return None;
        }
        settings
            .options
            .extend(GUARD.map(|name| (name.into(), "0.0078125".into())));
        Some(Ready {
            name: self.name.clone(),
            license: self.license.clone(),
            settings,
            files: self.files.clone(),
        })
    }
}

/// The options against overflow in the matrix products of quantized models. Whether one
/// overflows depends on the GPU too, so a model that is fine on ours can need them elsewhere.
const GUARD: [&str; 2] = ["linear-scale", "attn-scale"];

/// Whether a JPEG is one flat color, which is what an overflow leaves. Such a file holds a
/// quarter of a bit per pixel at most; the emptiest real picture we drew holds half a bit.
pub fn blank(picture: &Path, width: u32, height: u32) -> bool {
    fs::read(picture).is_ok_and(|bytes| {
        bytes.starts_with(&[0xff, 0xd8])
            && (bytes.len() as u64) * 32 < u64::from(width) * u64::from(height)
    })
}

/// A model of the user's own: `MODELS/sd.cpp/<name>.json` names its files, relative to that
/// folder. With `like`, the ID of a catalog model, it draws like that one: what the recipe
/// leaves out, settings and shared files, comes from there.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Recipe {
    name: Option<String>,
    license: Option<String>,
    like: Option<String>,
    #[serde(default)]
    files: BTreeMap<String, PathBuf>,
    steps: Option<u32>,
    cfg: Option<f64>,
    side: Option<u32>,
    #[serde(default)]
    options: BTreeMap<String, String>,
    metal_tensor: Option<bool>,
}

const MAIN: [&str; 2] = ["model", "diffusion-model"];

fn recipe(id: &str, models: &Path) -> Result<Ready> {
    let folder = weights_folder(models);
    let text = fs::read(folder.join(format!("{id}.json")))
        .with_context(|| format!("Unknown picture model: {id}"))?;
    let own: Recipe = serde_json::from_slice(&text)
        .map_err(|error| anyhow!("{id}.json cannot be read: {error}"))?;
    let like = own.like.as_deref().map(model).transpose()?;
    let mut settings = match like {
        Some(like) => like.family().settings.clone(),
        None => Settings {
            steps: own
                .steps
                .with_context(|| format!("{id}.json needs \"steps\", or \"like\""))?,
            cfg: own
                .cfg
                .with_context(|| format!("{id}.json needs \"cfg\", or \"like\""))?,
            side: None,
            options: BTreeMap::new(),
            metal_tensor: true,
            clip: None,
        },
    };
    settings.steps = own.steps.unwrap_or(settings.steps);
    settings.cfg = own.cfg.unwrap_or(settings.cfg);
    settings.side = own.side.or(settings.side);
    settings.metal_tensor = own.metal_tensor.unwrap_or(settings.metal_tensor);
    settings.options.extend(own.options);
    ensure!(
        (1..=200).contains(&settings.steps),
        "{id}.json: \"steps\" goes from 1 to 200"
    );
    ensure!(
        (0.0..=30.0).contains(&settings.cfg),
        "{id}.json: \"cfg\" goes from 0 to 30"
    );
    ensure!(
        settings
            .side
            .is_none_or(|side| (256..=2048).contains(&side)),
        "{id}.json: \"side\" goes from 256 to 2048"
    );
    for (name, value) in &settings.options {
        ensure!(
            OPTIONS.contains(&name.as_str()),
            "{id}.json: unknown option \"{name}\"; known are {}",
            OPTIONS.join(", ")
        );
        ensure!(
            !value.is_empty() && !value.starts_with('-'),
            "{id}.json: option \"{name}\" has no usable value"
        );
    }
    let mut files: BTreeMap<String, PathBuf> = BTreeMap::new();
    for (part, name) in like.iter().flat_map(|like| &like.files) {
        // The recipe's own weights take the place of the other model's, whatever their kind.
        if MAIN.contains(&part.as_str()) && MAIN.iter().any(|main| own.files.contains_key(*main)) {
            continue;
        }
        let weight = &CATALOG.files[name];
        files.insert(
            part.clone(),
            weight.folder(models).join(weight.remote().path),
        );
    }
    for (part, file) in own.files {
        ensure!(
            PARTS.contains(&part.as_str()),
            "{id}.json: unknown part \"{part}\"; known are {}",
            PARTS.join(", ")
        );
        files.insert(part, folder.join(file));
    }
    ensure!(
        MAIN.iter().any(|main| files.contains_key(*main)),
        "{id}.json names no \"model\" or \"diffusion-model\" file"
    );
    if let Some(file) = files.values().find(|file| !file.is_file()) {
        let name = file.strip_prefix(&folder).unwrap_or(file).display();
        match like {
            Some(like) => bail!(
                "{id}.json: {name} is missing; downloading {} brings the files they share",
                like.name()
            ),
            None => bail!("{id}.json: {name} is missing"),
        }
    }
    let license = like.map_or("Your own model", |like| &like.family().license);
    Ok(Ready {
        name: own.name.unwrap_or_else(|| id.into()),
        license: own.license.unwrap_or_else(|| license.into()),
        settings,
        files: files.into_iter().collect(),
    })
}

/// The user's own models by ID, each ready to draw or with what is wrong with its recipe.
pub fn own(models: &Path) -> BTreeMap<String, Result<Ready>> {
    fs::read_dir(weights_folder(models))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let id = name.strip_suffix(".json").filter(|id| valid_id(id))?;
            let ready = match CATALOG.models.contains_key(id) {
                true => Err(anyhow!("{id}.json has the ID of a model in the library")),
                false => recipe(id, models),
            };
            Some((id.to_owned(), ready))
        })
        .collect()
}

/// A downloaded model of the catalog or one of the user's own.
pub fn ready(id: &str, models: &Path) -> Result<Ready> {
    if let Some(model) = CATALOG.models.get(id) {
        ensure!(model.present(models), "Download {} first", model.name());
        let files = model.files.iter().map(|(part, name)| {
            let weight = &CATALOG.files[name];
            (
                part.clone(),
                weight.folder(models).join(weight.remote().path),
            )
        });
        return Ok(Ready {
            name: model.name(),
            license: model.family().license.clone(),
            settings: model.family().settings.clone(),
            files: files.collect(),
        });
    }
    ensure!(valid_id(id), "Unknown picture model: {id}");
    recipe(id, models)
}

fn engine_root() -> PathBuf {
    env::var_os("HOME")
        .or_else(|| env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_default()
        .join(".local/share/acemusic/sdcpp")
}

fn chosen_engine() -> Option<PathBuf> {
    env::var_os(ENGINE_VARIABLE)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

fn executable(version: &str) -> PathBuf {
    engine_root().join(version).join(EXECUTABLE)
}

/// The installed versions, the recommended one first and then the newest. Several stay side
/// by side; a folder the user made with their own build counts too.
pub fn versions() -> Vec<String> {
    if chosen_engine().is_some() {
        return vec![EXTERNAL.into()];
    }
    let mut found: Vec<String> = fs::read_dir(engine_root())
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|id| id != EXTERNAL && valid_id(id) && executable(id).is_file())
        .collect();
    sort_versions(&mut found);
    found
}

fn sort_versions(found: &mut [String]) {
    let number = |tag: &str| tag.split('-').nth(1).and_then(|n| n.parse::<u64>().ok());
    found.sort_by_key(|id| {
        (
            *id != CATALOG.pin,
            std::cmp::Reverse(number(id)),
            id.clone(),
        )
    });
}

/// The version that draws: the chosen one while it is installed, else the recommended one,
/// else the newest installed.
pub fn version() -> Option<String> {
    pick(versions(), crate::settings::read()[VERSION].as_str())
}

fn pick(installed: Vec<String>, saved: Option<&str>) -> Option<String> {
    let found = installed.iter().find(|id| Some(id.as_str()) == saved);
    found.or(installed.first()).cloned()
}

/// Draw with an installed version from now on.
pub fn use_version(id: &str) -> Result<()> {
    ensure!(
        versions().iter().any(|found| found == id),
        "This sd.cpp version is not installed: {id}"
    );
    // The recommended version is not written down, so a later ACE Music moves with its own.
    let value = if id == CATALOG.pin || id == EXTERNAL {
        Value::Null
    } else {
        json!(id)
    };
    Ok(crate::settings::merge(&json!({VERSION: value}))?)
}

/// The engine to draw with, when there is one.
pub fn engine() -> Option<PathBuf> {
    match chosen_engine() {
        Some(path) => path.is_file().then_some(path),
        None => version().map(|id| executable(&id)),
    }
}

/// A published version of the engine that runs on this computer.
#[derive(Clone)]
pub struct Release {
    pub tag: String,
    pub published: String,
    archive: Archive,
}

impl Release {
    pub fn card(&self) -> Value {
        json!({"version": self.tag, "published": self.published, "size": self.archive.size,
            "installed": executable(&self.tag).is_file()})
    }
}

/// The newest published versions with a build for this computer, asked from GitHub when the
/// user looks for them. The tests set the address.
pub fn releases() -> Result<Vec<Release>> {
    let url = env::var("ACEMUSIC_SDCPP_RELEASES").unwrap_or_else(|_| RELEASES.into());
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(std::time::Duration::from_secs(30)))
        .proxy(fetch::proxy())
        .build()
        .into();
    let value: Value = agent
        .get(format!("{url}?per_page=12"))
        .header("User-Agent", "acemusic")
        .call()
        .and_then(|mut reply| reply.body_mut().read_json())
        .map_err(|error| anyhow!("Could not look for sd.cpp versions: {error}"))?;
    let platform = format!("{}-{}", env::consts::OS, env::consts::ARCH);
    let list = value
        .as_array()
        .context("Could not read the list of sd.cpp versions")?;
    Ok(list
        .iter()
        .filter_map(|entry| release(entry, &platform))
        .collect())
}

fn release(entry: &Value, platform: &str) -> Option<Release> {
    let tag = entry["tag_name"]
        .as_str()
        .filter(|tag| valid_id(tag) && *tag != EXTERNAL)?;
    let fits = |name: &str| match platform {
        "macos-aarch64" => name.contains("-bin-Darwin-macOS-") && name.ends_with("-arm64.zip"),
        "linux-x86_64" => name.contains("-bin-Linux-") && name.ends_with("-x86_64-vulkan.zip"),
        "windows-x86_64" => name.ends_with("-bin-win-vulkan-x64.zip"),
        _ => false,
    };
    let asset = entry["assets"]
        .as_array()?
        .iter()
        .find(|asset| asset["name"].as_str().is_some_and(fits))?;
    let url = asset["browser_download_url"].as_str()?;
    let sha256 = asset["digest"].as_str()?.strip_prefix("sha256:")?;
    if !url.starts_with(DOWNLOADS) || sha256.len() != 64 {
        return None;
    }
    let macos = asset["name"]
        .as_str()?
        .split_once("-macOS-")
        .and_then(|(_, rest)| rest.split(['.', '-']).next()?.parse().ok());
    Some(Release {
        tag: tag.into(),
        published: entry["published_at"].as_str()?.get(..10)?.into(),
        archive: Archive {
            url: url.into(),
            size: asset["size"].as_u64()?,
            sha256: sha256.into(),
            macos,
            glibc: ubuntu_glibc(asset["name"].as_str()?),
        },
    })
}

/// Install one published version beside the others. It draws only after it is chosen.
pub fn install_version(
    tag: &str,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(&Progress),
) -> Result<()> {
    if executable(tag).is_file() {
        return Ok(());
    }
    let archive = if tag == CATALOG.pin {
        archive()?.clone()
    } else {
        let found = releases()?.into_iter().find(|release| release.tag == tag);
        let found = found.with_context(|| {
            format!("sd.cpp {tag} is not among the newest versions with a build for this computer")
        })?;
        starts(&found.archive)?;
        found.archive
    };
    install_engine(tag, &archive, &engine_root(), cancel, progress)
}

fn archive() -> Result<&'static Archive> {
    let platform = format!("{}-{}", env::consts::OS, env::consts::ARCH);
    let archive = CATALOG.engine.get(&platform).with_context(|| {
        format!("There is no picture engine for this computer ({platform}). Set ACEMUSIC_SD_CLI to your own sd-cli")
    })?;
    starts(archive)?;
    Ok(archive)
}

fn starts(archive: &Archive) -> Result<()> {
    if let Some(system) = archive.needs() {
        bail!("Drawing pictures needs {system} or later. Set ACEMUSIC_SD_CLI to your own sd-cli");
    }
    Ok(())
}

/// Why this computer cannot draw pictures, or `None` when it can.
pub fn unsupported() -> Option<String> {
    if engine().is_some() {
        return None;
    }
    archive().err().map(|error| error.to_string())
}

/// Why a model of the catalog cannot run here. Memory shared with the GPU holds all of a
/// model's weights at once, so one larger than the whole memory always fails, after a
/// download of tens of gigabytes. Elsewhere the weights visit the GPU part by part.
pub fn too_large(id: &str, hardware: &crate::hardware::Hardware) -> Option<String> {
    let model = CATALOG.models.get(id)?;
    let weights: u64 = model
        .files
        .values()
        .map(|name| CATALOG.files[name].size)
        .sum();
    let memory = hardware.ram_bytes.filter(|_| hardware.unified_memory)?;
    (weights >= memory).then(|| {
        format!(
            "{} needs more than {} GiB of memory; this computer has {}",
            CATALOG.families[&model.family].title,
            (weights as f64 / GIB).round(),
            (memory as f64 / GIB).round()
        )
    })
}

/// The system the engine needs, when this computer has an older one.
pub fn needs_system() -> Option<String> {
    if engine().is_some() {
        return None;
    }
    CATALOG
        .engine
        .get(&format!("{}-{}", env::consts::OS, env::consts::ARCH))?
        .needs()
}

/// The models of one kind that can draw from this folder: the catalog's and the user's own.
pub fn installed(models: &Path, video: bool) -> Vec<String> {
    CATALOG
        .models
        .iter()
        .filter(|(_, model)| model.video() == video && model.present(models))
        .map(|(id, _)| id.clone())
        .chain(
            own(models)
                .into_iter()
                .filter_map(|(id, ready)| Some((id, ready.ok()?)))
                .filter(|(_, ready)| ready.settings.clip.is_some() == video)
                .map(|(id, _)| id),
        )
        .collect()
}

/// What Setup offers and shows before a download, in the fields of audio.cpp's cards.
pub fn cards() -> Value {
    let models: serde_json::Map<_, _> = CATALOG
        .models
        .iter()
        .map(|(id, model)| (id.clone(), card(model)))
        .collect();
    json!({
        "pin": CATALOG.pin, "fetched": CATALOG.fetched,
        "version": version(), "supported": unsupported().is_none(),
        "needs_system": needs_system(), "models": models,
    })
}

/// One model as the pages show it.
pub fn card(model: &Model) -> Value {
    let family = model.family();
    let mut ranking = family.ranking.clone();
    ranking["commercial"] = json!(family.commercial);
    json!({
        "family": model.family, "title": family.title, "variant": model.variant,
        "name": model.name(), "description": family.about, "license": family.license,
        "page": family.page, "terms": family.terms, "tags": family.tags,
        "recommended": family.recommended, "ranking": ranking,
        "steps": family.settings.steps, "size": model.size(),
        "video": family.settings.clip.map(|clip| clip_card(&clip)),
    })
}

/// What one clip of a video model is, for the pages.
pub fn clip_card(clip: &Clip) -> Value {
    json!({"seconds": clip.seconds(), "fps": clip.fps, "width": clip.width, "height": clip.height})
}

/// Several models chosen together in Setup. Files they share are counted and kept once.
pub struct Selection(Vec<&'static str>);

impl Selection {
    pub fn new(ids: &[String]) -> Result<Self> {
        let mut chosen = Vec::new();
        for id in ids {
            let (id, _) = CATALOG
                .models
                .get_key_value(id)
                .with_context(|| format!("Unknown picture model: {id}"))?;
            if !chosen.contains(&id.as_str()) {
                chosen.push(id.as_str());
            }
        }
        // Before anything is fetched, not after gigabytes of weights.
        if let (false, Some(reason)) = (chosen.is_empty(), unsupported()) {
            bail!(reason);
        }
        let hardware = crate::hardware::detect();
        if let Some(reason) = chosen.iter().find_map(|id| too_large(id, &hardware)) {
            bail!(reason);
        }
        Ok(Self(chosen))
    }

    /// Bytes of the engine while it is missing.
    pub fn engine_bytes(&self) -> Result<u64> {
        if self.0.is_empty() || engine().is_some() {
            return Ok(0);
        }
        Ok(archive()?.size)
    }

    /// Each model with the bytes of its files not counted for an earlier one: all, and
    /// those still to fetch.
    pub fn sizes(&self, models: &Path) -> Vec<(&'static str, u64, u64)> {
        let mut seen = std::collections::HashSet::new();
        self.0
            .iter()
            .map(|&id| {
                let files: Vec<&Weight> = CATALOG.models[id]
                    .files
                    .values()
                    .map(|name| (name, &CATALOG.files[name]))
                    .filter(|(name, _)| seen.insert(name.as_str()))
                    .map(|(_, weight)| weight)
                    .collect();
                let left = files.iter().map(|file| file.remaining(models)).sum();
                (id, files.iter().map(|file| file.size).sum(), left)
            })
            .collect()
    }

    pub fn install(
        &self,
        models: &Path,
        cancel: &AtomicBool,
        progress: &mut dyn FnMut(&Progress),
    ) -> Result<()> {
        for id in &self.0 {
            install(id, models, cancel, progress)?;
        }
        Ok(())
    }

    /// The model to draw with after the installation: the one already in use when it was
    /// chosen again, else the recommended one, else the first.
    pub fn preferred(&self, saved: Option<&str>, video: bool) -> Option<&'static str> {
        let kind = || {
            let ids = self.0.iter().copied();
            ids.filter(|id| CATALOG.models[*id].video() == video)
        };
        let chosen = |id: &str| kind().find(|found| *found == id);
        saved
            .and_then(chosen)
            .or_else(|| chosen(recommended(video)))
            .or_else(|| kind().next())
    }
}

/// Bytes an installation of `id` downloads, engine included.
/// Bytes of the engine while it is missing.
pub fn engine_bytes() -> u64 {
    match engine() {
        Some(_) => 0,
        None => archive().map_or(0, |archive| archive.size),
    }
}

pub fn install(
    id: &str,
    models: &Path,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(&Progress),
) -> Result<()> {
    let model = model(id)?;
    if engine().is_none() {
        install_engine(&CATALOG.pin, archive()?, &engine_root(), cancel, progress)?;
    }
    model.install(models, cancel, progress)
}

fn install_engine(
    tag: &str,
    archive: &Archive,
    root: &Path,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(&Progress),
) -> Result<()> {
    fs::create_dir_all(root)?;
    let staging = root.join(format!(".{}", uuid::Uuid::new_v4().simple()));
    fs::create_dir(&staging)?;
    let result = (|| {
        let zip = staging.join("engine.zip");
        fetch_archive(
            ENGINE,
            &format!("sd.cpp · {tag}"),
            archive,
            &zip,
            cancel,
            progress,
        )?;
        let folder = staging.join("engine");
        unpack(&zip, &folder)?;
        ensure!(
            folder.join(EXECUTABLE).is_file(),
            "The picture engine's archive holds no {EXECUTABLE}"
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

/// The release archives are flat. Only plain file names are taken from them, and the
/// server program is left out: nothing here starts it.
fn unpack(zip: &Path, folder: &Path) -> Result<()> {
    fs::create_dir(folder)?;
    let mut archive = zip::ZipArchive::new(fs::File::open(zip)?)?;
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index)?;
        if entry.is_dir() {
            continue;
        }
        let path = entry
            .enclosed_name()
            .context("The picture engine's archive names a file outside its folder")?;
        let name = path
            .file_name()
            .and_then(|name| name.to_str())
            .context("Unusable file name in the picture engine's archive")?
            .to_owned();
        ensure!(
            !entry.is_symlink(),
            "The picture engine's archive holds a link"
        );
        if name.starts_with("sd-server") || name.starts_with("start-server") {
            continue;
        }
        let target = folder.join(&name);
        let mut output = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)?;
        io::copy(&mut entry, &mut output)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = if name == EXECUTABLE { 0o755 } else { 0o644 };
            fs::set_permissions(&target, fs::Permissions::from_mode(mode))?;
        }
    }
    Ok(())
}

/// One picture or clip to draw.
pub struct Drawing<'a> {
    pub model: &'a Ready,
    pub prompt: &'a str,
    pub width: u32,
    pub height: u32,
    pub seed: u32,
    /// A picture that a clip begins with.
    pub image: Option<&'a Path>,
    pub output: &'a Path,
}

/// GPU memory a picture may use, in GiB. The music models stay loaded, so only what is free
/// counts, less a reserve; the engine splits its work to stay inside. FLUX.2 klein drew in
/// 2.2 GiB on an H100 in the time it takes with 3.4.
pub fn memory_budget(free_bytes: Option<u64>) -> Option<f64> {
    free_bytes.map(|free| ((free as f64 / GIB - 1.0) * 10.0).floor().max(20.0) / 10.0)
}

pub fn command(drawing: &Drawing, hardware: &crate::hardware::Hardware) -> Result<Command> {
    let engine = engine().context("Install the picture engine first")?;
    let settings = &drawing.model.settings;
    let mut command = Command::new(engine);
    crate::runtime::quiet_console(&mut command);
    for (part, file) in &drawing.model.files {
        command.arg(format!("--{part}")).arg(file);
    }
    command.args(["--cfg-scale", &settings.cfg.to_string()]);
    if !settings.options.contains_key("sampling-method") {
        command.args(["--sampling-method", "euler"]);
    }
    for (name, value) in &settings.options {
        command.arg(format!("--{name}")).arg(value);
    }
    for (option, value) in [
        ("--steps", settings.steps),
        ("--width", drawing.width),
        ("--height", drawing.height),
        ("--seed", drawing.seed),
    ] {
        command.arg(option).arg(value.to_string());
    }
    if let Some(clip) = &settings.clip {
        command.args(["--mode", "vid_gen"]);
        command.args(["--video-frames", &clip.frames.to_string()]);
        command.args(["--fps", &clip.fps.to_string()]);
        // All frames are decoded together: in pieces they fit an ordinary graphics card.
        command.args(["--vae-tiling", "--diffusion-fa"]);
        if let Some(image) = drawing.image {
            command.arg("--init-img").arg(image);
        }
    }
    if !hardware.unified_memory {
        // Weights wait in system memory and visit the GPU one part at a time.
        command.arg("--offload-to-cpu");
        if let Some(budget) = memory_budget(hardware.gpu().and_then(|gpu| gpu.free_bytes)) {
            command.args(["--max-vram", &budget.to_string()]);
        }
    }
    if cfg!(target_os = "macos") && !settings.metal_tensor {
        command.env("GGML_METAL_TENSOR_DISABLE", "1");
    }
    command
        .arg("--prompt")
        .arg(drawing.prompt)
        .arg("--output")
        .arg(drawing.output);
    Ok(command)
}

/// The step a progress line has reached: `|====>   | 2/4 - 3.24it/s` gives (2, 4). Loading
/// draws the same bar over its tensors, so only a bar over `steps` counts.
pub fn step(line: &str, steps: u32) -> Option<u32> {
    bar(line).and_then(|(done, total)| (total == steps).then_some(done))
}

/// Any progress bar: how far it is, and out of how many.
pub fn bar(line: &str) -> Option<(u32, u32)> {
    let (_, rest) = line.rsplit_once('|')?;
    let (done, rest) = rest.split_once('/')?;
    let total: u32 = rest
        .split(|c: char| !c.is_ascii_digit())
        .next()?
        .parse()
        .ok()?;
    let done: u32 = done.trim().parse().ok()?;
    (done <= total && total > 0).then_some((done, total))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fetch::Cancelled;
    use std::io::Write;
    use std::sync::atomic::Ordering;

    #[test]
    fn the_catalog_is_pinned_and_names_only_plain_files() {
        assert_eq!(recommended(false), "flux2-klein");
        assert_eq!(recommended(true), "fastwan-5b");
        let digest = |text: &str| text.len() == 64 && text.bytes().all(|b| b.is_ascii_hexdigit());
        for archive in CATALOG.engine.values() {
            assert!(digest(&archive.sha256) && archive.url.contains(&CATALOG.pin));
        }
        for (name, file) in &CATALOG.files {
            assert!(digest(&file.sha256) && file.size > 0, "{name}");
            assert_eq!(file.revision.len(), 40);
            let kept = Path::new(name).components().count();
            assert_eq!(kept, 1 + usize::from(file.folder.is_some()), "{name}");
            assert!(name.ends_with(&file.remote().path) && !name.contains(".."));
        }
        for (id, family) in &CATALOG.families {
            assert!(
                CATALOG.models[id].family == *id,
                "the first size has the family's ID"
            );
            let settings = &family.settings;
            assert!(
                settings
                    .options
                    .keys()
                    .all(|name| OPTIONS.contains(&name.as_str()))
            );
            assert!(matches!(
                family.commercial.as_deref(),
                None | Some("yes" | "conditional" | "no")
            ));
            assert_eq!(
                family.commercial.as_deref() == Some("conditional"),
                family.terms.is_some()
            );
        }
        for (id, model) in &CATALOG.models {
            assert!(valid_id(id), "{id}");
            assert!(CATALOG.families.contains_key(&model.family));
            assert!(
                model
                    .files
                    .keys()
                    .all(|part| PARTS.contains(&part.as_str()))
            );
            assert!(
                model.files.contains_key("model") || model.files.contains_key("diffusion-model")
            );
        }
    }

    #[test]
    fn a_recipe_adds_a_model_and_names_only_known_options() {
        let models = env::temp_dir().join(format!("acemusic-recipe-{}", uuid::Uuid::new_v4()));
        let folder = weights_folder(&models);
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("mine.safetensors"), b"x").unwrap();
        let write = |id: &str, text: &str| fs::write(folder.join(id), text).unwrap();
        write(
            "mine.json",
            r#"{"name":"Mine","files":{"model":"mine.safetensors"},"steps":25,"cfg":7,"side":512}"#,
        );
        write(
            "gone.json",
            r#"{"files":{"model":"gone.safetensors"},"steps":25,"cfg":7}"#,
        );
        write(
            "part.json",
            r#"{"files":{"model":"mine.safetensors","output":"mine.safetensors"},"steps":25,"cfg":7}"#,
        );
        write(
            "option.json",
            r#"{"files":{"model":"mine.safetensors"},"steps":25,"cfg":7,"options":{"output":"x"}}"#,
        );
        write(
            "flux2-klein.json",
            r#"{"files":{"model":"mine.safetensors"},"steps":25,"cfg":7}"#,
        );
        write(
            "typo.json",
            r#"{"files":{"model":"mine.safetensors"},"step":25,"cfg":7}"#,
        );
        write(
            "half.json",
            r#"{"files":{"model":"mine.safetensors"},"steps":25}"#,
        );
        assert_eq!(installed(&models, false), ["mine"]);
        let wrong = own(&models);
        for (id, reason) in [
            ("gone", "gone.safetensors is missing"),
            ("part", "unknown part \"output\""),
            ("option", "unknown option \"output\""),
            ("typo", "unknown field `step`"),
            ("half", "needs \"cfg\""),
            ("flux2-klein", "has the ID of a model in the library"),
        ] {
            let error = format!("{:#}", wrong[id].as_ref().err().unwrap());
            assert!(
                error.contains(&format!("{id}.json")) && error.contains(reason),
                "{error}"
            );
        }
        let mine = ready("mine", &models).unwrap();
        assert_eq!((mine.name.as_str(), mine.settings.cfg), ("Mine", 7.0));
        assert_eq!(
            (mine.fit(1024, 1024), mine.fit(1280, 720)),
            ((512, 512), (640, 368))
        );
        for id in ["gone", "part", "option", "../mine", "flux2-klein"] {
            assert!(ready(id, &models).is_err(), "{id}");
        }
        fs::remove_dir_all(models).unwrap();
    }

    #[test]
    fn a_clip_keeps_its_dots_in_every_shape_and_begins_with_a_picture() {
        let clip = CATALOG.families["fastwan-5b"].settings.clip.unwrap();
        assert_eq!((clip.fit(1), clip.fit(-1)), ((832, 480), (480, 832)));
        let (side, _) = clip.fit(0);
        assert!(side % 32 == 0 && side * side <= 832 * 480);
        assert_eq!(clip.seconds().round(), 5.0);
        let words = compose_clip("photo", "A tree", "", 1).unwrap();
        assert!(
            words.contains("A tree. One continuous shot. The camera glides"),
            "{words}"
        );
    }

    #[test]
    fn a_recipe_like_a_catalog_model_takes_its_settings_and_shared_files() {
        let models = env::temp_dir().join(format!("acemusic-like-{}", uuid::Uuid::new_v4()));
        let folder = weights_folder(&models);
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("tuned.gguf"), b"x").unwrap();
        fs::write(
            folder.join("tuned.json"),
            r#"{"like":"hidream-o1-dev","files":{"diffusion-model":"tuned.gguf"},"steps":12}"#,
        )
        .unwrap();
        let tuned = ready("tuned", &models).unwrap();
        let base = &CATALOG.models["hidream-o1-dev"].family().settings;
        assert_eq!((tuned.settings.steps, tuned.settings.cfg), (12, base.cfg));
        assert_eq!(tuned.settings.options, base.options);
        // Its own weights stand in for the model's single file.
        assert_eq!(tuned.files.len(), 1);
        assert_eq!(tuned.files[0].0, "diffusion-model");
        assert_eq!(tuned.license, "MIT");
        fs::write(
            folder.join("tuned.json"),
            r#"{"like":"flux2-klein","files":{"diffusion-model":"tuned.gguf"}}"#,
        )
        .unwrap();
        let error = ready("tuned", &models).err().unwrap().to_string();
        assert!(error.contains("downloading FLUX.2 klein 4B"), "{error}");
        fs::remove_dir_all(models).unwrap();
    }

    #[test]
    fn an_empty_picture_is_told_from_a_dark_one_and_guarded_once() {
        let path = env::temp_dir().join(format!("acemusic-blank-{}.jpg", uuid::Uuid::new_v4()));
        let mut picture = vec![0xff, 0xd8];
        picture.resize(29_400, 0); // one flat color at 1024 x 1024
        fs::write(&path, &picture).unwrap();
        assert!(blank(&path, 1024, 1024));
        picture.resize(68_301, 0); // the darkest picture a model drew
        fs::write(&path, &picture).unwrap();
        assert!(!blank(&path, 1024, 1024));
        fs::remove_file(path).unwrap();
        let ready = |id: &str| Ready {
            name: id.into(),
            license: String::new(),
            settings: CATALOG.models[id].family().settings.clone(),
            files: vec![],
        };
        let guarded = ready("flux2-klein").guarded().unwrap();
        assert_eq!(guarded.settings.options["linear-scale"], "0.0078125");
        assert!(guarded.guarded().is_none() && ready("hidream-o1-dev").guarded().is_none());
    }

    #[test]
    fn versions_stay_side_by_side_and_the_chosen_one_draws() {
        let mut found: Vec<String> = [
            "master-90-aaaaaaa",
            &CATALOG.pin,
            "mine",
            "master-1300-bbbbbbb",
        ]
        .map(String::from)
        .into();
        sort_versions(&mut found);
        assert_eq!(
            found,
            [
                &CATALOG.pin,
                "master-1300-bbbbbbb",
                "master-90-aaaaaaa",
                "mine"
            ]
        );
        assert_eq!(pick(found.clone(), Some("mine")).unwrap(), "mine");
        assert_eq!(pick(found.clone(), Some("removed")).unwrap(), CATALOG.pin);
        assert_eq!(
            pick(found[1..].to_vec(), None).unwrap(),
            "master-1300-bbbbbbb"
        );
        assert_eq!(pick(vec![], Some("mine")), None);
        assert!(use_version("../outside").is_err());
    }

    #[test]
    fn a_release_is_taken_only_with_a_build_a_checksum_and_its_own_address() {
        let entry = |url: &str, digest: &str| {
            json!({
            "tag_name": "master-1300-bbbbbbb", "published_at": "2026-12-20T10:00:00Z", "assets": [
                {"name": "sd-master-bbbbbbb-bin-Linux-Ubuntu-24.04-x86_64.zip", "size": 1, "digest": digest, "browser_download_url": url},
                {"name": "sd-master-bbbbbbb-bin-Darwin-macOS-26.7.3-arm64.zip", "size": 5, "digest": digest, "browser_download_url": url},
            ]})
        };
        let (url, digest) = (
            format!("{DOWNLOADS}master-1300-bbbbbbb/x.zip"),
            format!("sha256:{}", "a".repeat(64)),
        );
        let found = release(&entry(&url, &digest), "macos-aarch64").unwrap();
        assert_eq!(
            (
                found.archive.macos,
                found.archive.size,
                found.published.as_str()
            ),
            (Some(26), 5, "2026-12-20")
        );
        // Linux needs the Vulkan build, which this release does not have.
        assert!(release(&entry(&url, &digest), "linux-x86_64").is_none());
        assert!(
            release(
                &entry("https://example.com/x.zip", &digest),
                "macos-aarch64"
            )
            .is_none()
        );
        assert!(release(&entry(&url, "sha256:short"), "macos-aarch64").is_none());
    }

    #[test]
    fn models_chosen_together_count_a_shared_file_once() {
        let folder = env::temp_dir().join(format!("acemusic-sizes-{}", uuid::Uuid::new_v4()));
        let shared = CATALOG.files[&CATALOG.models["flux2-klein"].files["llm"]].size;
        assert_eq!(
            CATALOG.files[&CATALOG.models["z-image-turbo"].files["llm"]].size, shared,
            "both read the same text encoder"
        );
        let both = Selection(vec!["flux2-klein", "z-image-turbo"]);
        let sizes = both.sizes(&folder);
        let alone = CATALOG.models["z-image-turbo"].size();
        assert_eq!(sizes[1], ("z-image-turbo", alone - shared, alone - shared));
        assert!(installed(&folder, false).is_empty());
        assert!(Selection::new(&["../flux2-klein".into()]).is_err());
        // The model in use stays when it is chosen again, else the recommended one is used.
        assert_eq!(
            both.preferred(Some("z-image-turbo"), false),
            Some("z-image-turbo")
        );
        assert_eq!(
            both.preferred(Some("flux3-klein"), false),
            Some("flux2-klein")
        );
        assert_eq!(
            Selection(vec!["flux3-klein"]).preferred(None, false),
            Some("flux3-klein")
        );
        assert_eq!(
            Selection(vec![]).preferred(Some("flux2-klein"), false),
            None
        );
        // A picture model is not chosen for video, nor the other way round.
        assert_eq!(both.preferred(None, true), None);
        let mixed = Selection(vec!["ltx-23", "flux2-klein"]);
        assert_eq!(mixed.preferred(None, true), Some("ltx-23"));
        assert_eq!(mixed.preferred(None, false), Some("flux2-klein"));
    }

    #[test]
    fn progress_counts_sampling_steps_only() {
        assert_eq!(step("  |=====>    | 2/4 -   3.24it/s", 4), Some(2));
        assert_eq!(step("  |#####     | 28/298 -   1.42GB/s", 4), None);
        assert_eq!(step("[I] sampling started: steps=4", 4), None);
    }

    #[test]
    fn a_model_larger_than_shared_memory_is_refused() {
        // Issue 310: a clip on a Mac with 16 GiB ended in "exit status: 1".
        let mut mac = crate::hardware::Hardware {
            os: "macos",
            arch: "aarch64",
            ram_bytes: Some(16 << 30),
            unified_memory: true,
            gpus: Vec::new(),
            simulated: false,
        };
        assert_eq!(
            too_large("ltx-23", &mac).unwrap(),
            "LTX-2.3 distilled needs more than 24 GiB of memory; this computer has 16"
        );
        assert_eq!(too_large("flux2-klein", &mac), None);
        mac.unified_memory = false;
        assert_eq!(too_large("ltx-23", &mac), None);
    }

    #[test]
    fn a_picture_leaves_the_music_models_their_memory() {
        let gib = |value: u64| Some(value << 30);
        assert_eq!(memory_budget(gib(24)), Some(23.0));
        assert_eq!(memory_budget(gib(1)), Some(2.0));
        assert_eq!(memory_budget(None), None);
    }

    #[test]
    fn an_older_system_is_told_before_the_download() {
        let linux = &CATALOG.engine["linux-x86_64"];
        assert_eq!(linux.glibc, Some(38));
        assert_eq!(
            linux.missing(None, Some(35)).unwrap(),
            "Ubuntu 24.04 (glibc 2.38)"
        );
        assert!(linux.missing(None, Some(38)).is_none());
        assert!(linux.missing(None, None).is_none());
        let mac = &CATALOG.engine["macos-aarch64"];
        assert_eq!(mac.missing(Some(15), None).unwrap(), "macOS 26");
        assert!(
            CATALOG.engine["windows-x86_64"]
                .missing(None, None)
                .is_none()
        );
        let name = "sd-master-bbbbbbb-bin-Linux-Ubuntu-24.04-x86_64-vulkan.zip";
        assert_eq!(ubuntu_glibc(name), Some(38));
    }

    #[cfg(unix)]
    #[test]
    fn an_engine_that_cannot_start_says_which_library_is_missing() {
        use std::os::unix::fs::PermissionsExt;
        let path = env::temp_dir().join(format!("acemusic-start-{}", uuid::Uuid::new_v4()));
        let write = |body: &str| {
            fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
            fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
        };
        let within = |patience, cancel| {
            let patience = std::time::Duration::from_secs(patience);
            try_start(ENGINE, &path, patience, &AtomicBool::new(cancel))
        };
        let try_start = |cancel| within(60, cancel);
        write("echo version 1");
        try_start(false).unwrap();
        write("echo \"$0: error while loading shared libraries: libgomp.so.1\" >&2; exit 127");
        let error = try_start(false).unwrap_err().to_string();
        assert!(
            error.ends_with("computer: error while loading shared libraries: libgomp.so.1"),
            "{error}"
        );
        // One that hangs is ended, and so is one that nobody waits for any more.
        write("exec sleep 60");
        let error = within(1, false).unwrap_err().to_string();
        assert!(error.ends_with("it does not answer"), "{error}");
        assert!(try_start(true).unwrap_err().is::<Cancelled>());
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn a_silent_engine_download_stops_when_asked() {
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/x.zip", server.local_addr().unwrap());
        let (done, wait) = std::sync::mpsc::channel::<()>();
        let serving = std::thread::spawn(move || {
            let (mut stream, _) = server.accept().unwrap();
            let _ = io::Read::read(&mut stream, &mut [0; 4096]);
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\n0123456789")
                .unwrap();
            let _ = wait.recv();
        });
        let archive = Archive {
            url,
            size: 100,
            sha256: String::new(),
            macos: None,
            glibc: None,
        };
        let target = env::temp_dir().join(format!("acemusic-silent-{}", uuid::Uuid::new_v4()));
        let cancel = AtomicBool::new(false);
        let error = fetch_archive(ENGINE, "test", &archive, &target, &cancel, &mut |state| {
            if state.bytes_done == 10 {
                cancel.store(true, Ordering::Release);
            }
        })
        .unwrap_err();
        assert!(error.is::<Cancelled>(), "{error}");
        done.send(()).unwrap();
        serving.join().unwrap();
        fs::remove_file(target).unwrap();
    }

    #[test]
    fn unpacking_keeps_files_inside_and_leaves_the_server_out() {
        let folder = env::temp_dir().join(format!("acemusic-zip-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&folder).unwrap();
        let write = |name: &str, entries: &[&str]| {
            let path = folder.join(name);
            let mut zip = zip::ZipWriter::new(fs::File::create(&path).unwrap());
            for entry in entries {
                zip.start_file(*entry, zip::write::SimpleFileOptions::default())
                    .unwrap();
                zip.write_all(b"x").unwrap();
            }
            zip.finish().unwrap();
            path
        };
        let good = write("good.zip", &[EXECUTABLE, "sd-server", "lib.so"]);
        unpack(&good, &folder.join("good")).unwrap();
        assert!(folder.join("good").join(EXECUTABLE).is_file());
        assert!(!folder.join("good/sd-server").exists());
        let bad = write("bad.zip", &["../../outside"]);
        assert!(unpack(&bad, &folder.join("bad")).is_err());
        fs::remove_dir_all(folder).unwrap();
    }
}
