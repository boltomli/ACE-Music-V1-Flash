//! Download the model files a launch configuration needs, from Hugging Face or ModelScope,
//! without Python: the command line and the desktop launcher fetch them before the
//! environment exists. A file is written beside its final name and renamed once its size
//! and SHA-256 match, so an interrupted download resumes and a folder never holds a
//! half-written model under its real name.
use crate::mirrors::{self, Place};
use crate::plan::{Precision, Runtime};
use anyhow::{Context, Result, bail};
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    env, fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        Mutex, OnceLock,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, SystemTime},
};

mod pieces;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    HuggingFace,
    ModelScope,
}

impl Source {
    pub fn name(self) -> &'static str {
        match self {
            Source::HuggingFace => "huggingface",
            Source::ModelScope => "modelscope",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        [Source::HuggingFace, Source::ModelScope]
            .into_iter()
            .find(|source| source.name() == text)
    }

    /// The models' repository on this hub: the organization is named differently on each.
    /// ACEMUSIC_MODEL_REPOSITORY names another.
    pub fn repository(self) -> &'static str {
        match self {
            Source::HuggingFace => "ACE-Music/ACE-Music-V1-Flash",
            Source::ModelScope => "ACEMusic/ACE-Music-V1-Flash",
        }
    }

    /// The variable a token for this hub is read from.
    pub fn token_variable(self) -> &'static str {
        match self {
            Source::HuggingFace => "HF_TOKEN",
            Source::ModelScope => "MODELSCOPE_API_TOKEN",
        }
    }
}

fn home() -> PathBuf {
    env::var_os("HOME")
        .or_else(|| env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_default()
}

/// Where models are downloaded when no folder was chosen or saved.
pub fn default_directory() -> PathBuf {
    env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| home().join(".local/share"))
        .join("acemusic")
        .join("models")
}

/// One hub, one repository and the token to read it with.
#[derive(Clone, Debug)]
pub struct Hub {
    pub source: Source,
    pub endpoint: String,
    pub repository: String,
    pub revision: &'static str,
    pub token: Option<String>,
    /// The other hub may answer in place of this one: nobody asked for either.
    pub either: bool,
}

impl Hub {
    /// The hub as the user's environment describes it: HF_ENDPOINT or MODELSCOPE_DOMAIN for
    /// a mirror, and a token from the hub's variable or, for Hugging Face, the file its
    /// own tools save after a login. `token` replaces what the environment gives.
    pub fn new(source: Source, token: Option<String>) -> Self {
        let variable = |name: &str| env::var(name).ok().filter(|value| !value.trim().is_empty());
        let endpoint = match source {
            Source::HuggingFace => {
                variable("HF_ENDPOINT").unwrap_or_else(|| "https://huggingface.co".into())
            }
            Source::ModelScope => variable("MODELSCOPE_DOMAIN")
                .map(|domain| format!("https://{domain}"))
                .unwrap_or_else(|| "https://modelscope.cn".into()),
        };
        let saved = || {
            if source != Source::HuggingFace {
                return None;
            }
            let file = variable("HF_TOKEN_PATH")
                .map(PathBuf::from)
                .unwrap_or_else(|| {
                    variable("HF_HOME")
                        .map(PathBuf::from)
                        .unwrap_or_else(|| home().join(".cache/huggingface"))
                        .join("token")
                });
            fs::read_to_string(file).ok()
        };
        let token = token
            .or_else(|| variable(source.token_variable()))
            .or_else(saved)
            .map(|text| text.trim().to_string())
            .filter(|text| !text.is_empty());
        Hub {
            revision: "main",
            source,
            endpoint: endpoint.trim_end_matches('/').to_string(),
            repository: variable("ACEMUSIC_MODEL_REPOSITORY")
                .unwrap_or_else(|| source.repository().into()),
            token,
            either: false,
        }
    }

    /// The hub to download the music models from: the named one, else the one that answers
    /// best from here, Hugging Face first. `token` is for the named one, or Hugging Face.
    pub fn of(source: Option<Source>, token: Option<String>) -> Self {
        let mut hub = Hub::new(source.unwrap_or(Source::HuggingFace), token);
        hub.either = source.is_none();
        hub
    }

    /// Where a file of this repository can be had, best first. The addresses beside this
    /// hub's own are its mirrors and, for `either`, the other hub: they hold the same files.
    fn places(&self, path: &str) -> Vec<Place> {
        self.with_mirrors(|hub| hub.url(path))
    }

    fn with_mirrors(&self, url: impl Fn(&Hub) -> String) -> Vec<Place> {
        let mut places = mirrors::places(&url(self), self.token.clone());
        if self.either {
            let other = Hub::new(Source::ModelScope, None);
            let place = Place {
                token: other.token.clone(),
                ..Place::mirror(url(&other))
            };
            places.insert(1, place);
        }
        mirrors::best_first(places)
    }

    /// Every file of the repository, with its size and, where the hub gives one, SHA-256.
    pub fn list(&self) -> Result<Vec<RemoteFile>> {
        let mut failure = None;
        for place in self.with_mirrors(Hub::listing) {
            match self.list_from(&place) {
                Ok(files) => return Ok(files),
                Err(error) => {
                    // What the hub itself says is what the user can do something about.
                    let refused = error.is::<Refused>();
                    if failure.is_none() || place.official {
                        failure = Some(error);
                    }
                    if refused && place.official {
                        break;
                    }
                }
            }
        }
        Err(failure.unwrap_or_else(|| anyhow::anyhow!("No address for {}", self.repository)))
    }

    fn listing(&self) -> String {
        match self.source {
            Source::HuggingFace => format!(
                "{}/api/models/{}/tree/{}?recursive=true",
                self.endpoint, self.repository, self.revision
            ),
            Source::ModelScope => format!(
                "{}/api/v1/models/{}/repo/files?Revision=master&Recursive=true",
                self.endpoint, self.repository
            ),
        }
    }

    fn list_from(&self, place: &Place) -> Result<Vec<RemoteFile>> {
        let listing: Value = open(place, &self.repository, 0)?
            .body_mut()
            .with_config()
            .limit(64 << 20)
            .read_json()
            .context("The hub's file list could not be read")?;
        let files = if listing.is_array() {
            parse_hugging_face(&listing)
        } else {
            parse_model_scope(&listing)
        };
        if files.is_empty() {
            bail!("{} lists no files for {}", place.host(), self.repository);
        }
        Ok(files)
    }

    fn url(&self, path: &str) -> String {
        let encoded = |text: &str| {
            percent_encoding::utf8_percent_encode(text, percent_encoding::NON_ALPHANUMERIC)
                .to_string()
        };
        match self.source {
            Source::HuggingFace => format!(
                "{}/{}/resolve/{}/{}",
                self.endpoint,
                self.repository,
                self.revision,
                path.split('/').map(encoded).collect::<Vec<_>>().join("/")
            ),
            Source::ModelScope => format!(
                "{}/api/v1/models/{}/repo?Revision=master&FilePath={}",
                self.endpoint,
                self.repository,
                encoded(path)
            ),
        }
    }
}

/// The proxy for an address: macOS has one of its own for plain HTTP.
pub(crate) fn proxy_for(url: &str) -> Option<ureq::Proxy> {
    #[cfg(target_os = "macos")]
    if url.starts_with("http://") {
        return mac_proxy::proxy("HTTP");
    }
    let _ = url;
    proxy()
}

/// Ask a place for a file, from byte `from` on. `repository` is what a refusal names.
fn open(place: &Place, repository: &str, from: u64) -> Result<ureq::http::Response<ureq::Body>> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(20)))
        .timeout_recv_response(Some(Duration::from_secs(30)))
        .http_status_as_error(false)
        .proxy(proxy_for(&place.url))
        .build()
        .into();
    // The address as the user knows it: "https://huggingface.co".
    let endpoint = || {
        let end = place.url.len()
            - place
                .url
                .split_once("://")
                .map_or(0, |(_, rest)| rest.len())
            + place.host().len();
        place.url[..end].to_string()
    };
    let mut request = agent.get(&place.url);
    if let Some(token) = &place.token {
        request = request.header("Authorization", format!("Bearer {token}"));
    }
    if from > 0 {
        request = request.header("Range", format!("bytes={from}-"));
    }
    let response = request.call().map_err(|error| Unreachable {
        endpoint: endpoint(),
        reason: error.to_string(),
    })?;
    match response.status().as_u16() {
        200 | 206 => Ok(response),
        status @ (401 | 403 | 404) => Err(Refused {
            endpoint: endpoint(),
            repository: repository.into(),
            status,
            token: place.token.is_some(),
        }
        .into()),
        // Too many requests, or a server that is ill: asked again, and elsewhere.
        status @ (429 | 500..) => Err(Busy {
            endpoint: endpoint(),
            status,
        }
        .into()),
        status => bail!("{} answered HTTP {status}", endpoint()),
    }
}

/// The hub answered that this repository may not be read: it is private and the token is
/// missing or not allowed, or it does not exist there.
#[derive(Debug)]
pub struct Refused {
    pub endpoint: String,
    pub repository: String,
    pub status: u16,
    /// Whether a token was sent.
    pub token: bool,
}
impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "{} did not give access to {} (HTTP {}). {}",
            self.endpoint,
            self.repository,
            self.status,
            if self.token {
                "The token may not be allowed to read this repository."
            } else {
                "The repository is private or does not exist there; a token is needed."
            }
        )
    }
}
impl std::error::Error for Refused {}

/// No answer from the hub: no connection, a proxy that is not used, a name that does not
/// resolve.
#[derive(Debug)]
pub struct Unreachable {
    pub endpoint: String,
    pub reason: String,
}
impl std::fmt::Display for Unreachable {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Could not reach {}: {}", self.endpoint, self.reason)
    }
}
impl std::error::Error for Unreachable {}

/// The server answered that it cannot serve now.
#[derive(Debug)]
pub struct Busy {
    pub endpoint: String,
    pub status: u16,
}
impl std::fmt::Display for Busy {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{} answered HTTP {}", self.endpoint, self.status)
    }
}
impl std::error::Error for Busy {}

/// The bytes come so slowly that another address is worth a try.
#[derive(Debug)]
struct TooSlow {
    pace: f64,
}
impl std::fmt::Display for TooSlow {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "only {:.0} KB arrive in a second", self.pace / 1000.0)
    }
}
impl std::error::Error for TooSlow {}

/// "host:port" out of the Windows setting, which is that or "http=host:port;https=…".
/// Tested on every platform; used on Windows only.
#[cfg(any(windows, test))]
fn proxy_server(setting: &str) -> Option<String> {
    let entries: Vec<&str> = setting.split(';').map(str::trim).collect();
    let named = |scheme: &str| {
        entries
            .iter()
            .find_map(|entry| entry.strip_prefix(scheme)?.strip_prefix('='))
    };
    let server = named("https").or(named("http")).or(entries
        .first()
        .copied()
        .filter(|entry| !entry.contains('=')))?;
    let server = server.trim_start_matches("http://");
    (!server.is_empty()).then(|| format!("http://{server}"))
}

#[cfg(windows)]
fn system_proxy() -> Option<ureq::Proxy> {
    use std::os::windows::process::CommandExt;
    // The proxy set in Windows' settings: a program started from the desktop has no
    // HTTPS_PROXY, and the browser the user downloads with follows this one.
    let output = std::process::Command::new("reg")
        .args([
            "query",
            r"HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings",
        ])
        .creation_flags(0x0800_0000) // no console window
        .output()
        .ok()?;
    let listing = String::from_utf8_lossy(&output.stdout);
    let value = |name: &str| {
        listing.lines().find_map(|line| {
            let mut fields = line.split_whitespace();
            (fields.next()? == name).then(|| fields.nth(1).map(str::to_string))?
        })
    };
    if value("ProxyEnable")?
        .trim_start_matches("0x")
        .parse::<u32>()
        .ok()?
        == 0
    {
        return None;
    }
    ureq::Proxy::new(&proxy_server(&value("ProxyServer")?)?).ok()
}

#[cfg(target_os = "macos")]
pub(crate) mod mac_proxy;

#[cfg(target_os = "macos")]
pub fn proxy() -> Option<ureq::Proxy> {
    mac_proxy::proxy("HTTPS")
}

#[cfg(not(any(windows, target_os = "macos")))]
fn system_proxy() -> Option<ureq::Proxy> {
    None
}

/// The proxy to download through: the usual variables, else the system's setting.
#[cfg(not(target_os = "macos"))]
pub fn proxy() -> Option<ureq::Proxy> {
    static FOUND: std::sync::OnceLock<Option<ureq::Proxy>> = std::sync::OnceLock::new();
    FOUND
        .get_or_init(|| ureq::Proxy::try_from_env().or_else(system_proxy))
        .clone()
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, serde::Deserialize)]
pub struct RemoteFile {
    /// Relative to the repository and to the models folder, with forward slashes.
    pub path: String,
    pub size: u64,
    pub sha256: Option<String>,
    /// Hugging Face identifies small (non-LFS) files by their Git blob hash.
    pub git_oid: Option<String>,
}

fn parse_hugging_face(listing: &Value) -> Vec<RemoteFile> {
    listing
        .as_array()
        .into_iter()
        .flatten()
        .filter(|entry| entry["type"] == "file")
        .filter_map(|entry| {
            Some(RemoteFile {
                path: entry["path"].as_str()?.to_string(),
                size: entry["lfs"]["size"].as_u64().or(entry["size"].as_u64())?,
                git_oid: entry["oid"]
                    .as_str()
                    .filter(|oid| oid.len() == 40)
                    .map(str::to_owned),
                sha256: entry["lfs"]["oid"].as_str().map(str::to_string),
            })
        })
        .collect()
}

fn parse_model_scope(listing: &Value) -> Vec<RemoteFile> {
    listing["Data"]["Files"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|entry| entry["Type"] == "blob")
        .filter_map(|entry| {
            Some(RemoteFile {
                path: entry["Path"].as_str()?.to_string(),
                size: entry["Size"].as_u64()?,
                git_oid: None,
                sha256: entry["Sha256"]
                    .as_str()
                    .filter(|text| text.len() == 64)
                    .map(str::to_string),
            })
        })
        .collect()
}

/// The language models MLX quantized ahead of time, one per width (`src/tools/quantize_lm_mlx.py`).
pub const MLX_FOLDERS: [&str; 2] = ["lm-mlx-4bit", "lm-mlx-8bit"];

/// The folder MLX quantized ahead of time for this precision, if it has one: 4 and 8 bits.
/// At any other precision MLX loads the BF16 `lm`.
pub fn mlx_folder(precision: Precision) -> Option<&'static str> {
    match precision {
        Precision::Int4 => Some(MLX_FOLDERS[0]),
        Precision::Int8 => Some(MLX_FOLDERS[1]),
        _ => None,
    }
}

/// The language model MLX loads at this precision from `root`, as the executor chooses it:
/// the folder quantized ahead of time when it is installed, otherwise `lm`.
pub fn mlx_target(root: &Path, precision: Precision) -> PathBuf {
    mlx_folder(precision)
        .map(|name| root.join(name))
        .filter(|folder| folder.join("config.json").is_file())
        .unwrap_or_else(|| root.join("lm"))
}

/// Map a local target to its known repository folder, not a prefix match.
pub fn published_mlx_target(path: &Path, remote: &[RemoteFile]) -> Option<&'static str> {
    let local = path.file_name()?;
    MLX_FOLDERS
        .into_iter()
        .chain(["lm"])
        .find(|name| std::ffi::OsStr::new(name) == local && published(remote, name))
}

/// The runtime whose folders a download fetches on this system.
///
/// An AMD GPU on Linux samples the language model in vLLM, which reads a checkpoint
/// quantized beforehand (`lm-int4`, `lm-int8`) exactly as it does on an NVIDIA GPU. Without
/// this, `acemusic download --precision int4` fetched the bfloat16 `lm` there and the
/// 4-bit benchmark still had nothing to load. On Windows the captured-graph runtime packs
/// the released `lm` as it loads, so that folder is the right one at every precision.
pub fn folder_runtime(runtime: Runtime, os: &str) -> Runtime {
    if runtime == Runtime::Rocm && crate::plan::rocm_language_model(os) == "vllm" {
        Runtime::Vllm
    } else {
        runtime
    }
}

/// Whether the hub holds a folder of that name.
pub fn published(remote: &[RemoteFile], folder: &str) -> bool {
    remote.iter().any(|file| {
        file.path
            .strip_prefix(folder)
            .is_some_and(|rest| rest.starts_with('/'))
    })
}

/// The draft model that goes with a language-model folder. With vLLM the FP8 and MXFP8
/// language models have drafters quantized the same way (`drafter-fp8`, `drafter-mxfp8`);
/// every other one, and MLX, which quantizes as it loads, uses the BF16 `drafter`. The BF16
/// one stands in when the matching one is not `available` (published, or installed).
pub fn drafter_folder(
    runtime: Runtime,
    lm: &str,
    available: impl Fn(&str) -> bool,
) -> &'static str {
    let matching = match (runtime, lm) {
        (Runtime::Vllm, "lm-fp8") => "drafter-fp8",
        (Runtime::Vllm, "lm-mxfp8") => "drafter-mxfp8",
        _ => "drafter",
    };
    if available(matching) {
        matching
    } else {
        "drafter"
    }
}

/// The repository folders a configuration loads, given what the repository holds: the
/// language model at the wanted precision or the nearest published one, the DiT and the
/// audio decoder; on Apple silicon the language model MLX quantized ahead of time for the
/// precision (`lm` at 16 bits, or when it is not published) and the draft model MLX
/// decodes with.
pub fn folders(runtime: Runtime, precision: Precision, remote: &[RemoteFile]) -> Vec<&'static str> {
    let published = |folder: &str| published(remote, folder);
    match runtime {
        Runtime::Mlx => {
            // 1.1 GB at 4 bits and 2.1 GB at 8 bits, against 3.9 GB for `lm`.
            let lm = mlx_folder(precision)
                .filter(|folder| published(folder))
                .unwrap_or("lm");
            vec![lm, "drafter", "dit", "decoder"]
        }
        // The captured-graph runtime packs the released checkpoint as it loads. Linux, where
        // vLLM samples instead, arrives here as `Runtime::Vllm` (`folder_runtime`).
        Runtime::Rocm => vec!["lm", "dit", "decoder"],
        Runtime::Vllm => {
            let lm = std::iter::once(precision)
                .chain(precision.substitutes().iter().copied())
                .map(Precision::directory)
                .find(|folder| published(folder))
                .unwrap_or("lm");
            vec![lm, "dit", "decoder"]
        }
    }
}

/// Keep already-installed precision variants and draft models on the same release.
/// A new installation still downloads only the hardware-recommended folders.
pub fn include_installed(folders: &mut Vec<&'static str>, remote: &[RemoteFile], root: &Path) {
    let names = Precision::ALL
        .into_iter()
        .map(|precision| precision.directory())
        .chain(MLX_FOLDERS)
        .chain(["drafter", "drafter-fp8", "drafter-mxfp8"]);
    for name in names {
        if !folders.contains(&name)
            && root.join(name).join("model.safetensors").is_file()
            && published(remote, name)
        {
            folders.push(name);
        }
    }
}

/// What V1 Flash takes from the hub.
pub struct Flash {
    pub hub: Hub,
    pub folders: Vec<&'static str>,
    pub files: Vec<RemoteFile>,
}

impl Flash {
    /// In the wanted precision, or in the one that suits this computer, with whatever else of the
    /// model is installed in `root`.
    pub fn wanted(
        root: &Path,
        precision: Option<Precision>,
        token: Option<String>,
    ) -> Result<Self> {
        let hub = Hub::of(None, token);
        let plan = crate::plan::recommend(&crate::hardware::detect());
        let runtime = plan.as_ref().map_or(Runtime::Vllm, |plan| plan.runtime);
        let precision = precision
            .or(plan.as_ref().map(|plan| plan.precision))
            .unwrap_or(Precision::Bf16);
        let remote = hub.list()?;
        let mut folders = folders(runtime, precision, &remote);
        include_installed(&mut folders, &remote, root);
        let files = select(&remote, &folders);
        Ok(Self {
            hub,
            folders,
            files,
        })
    }
}

/// The files of the chosen folders.
pub fn select(remote: &[RemoteFile], folders: &[&str]) -> Vec<RemoteFile> {
    remote
        .iter()
        .filter(|file| {
            folders.iter().any(|folder| {
                file.path
                    .strip_prefix(folder)
                    .is_some_and(|rest| rest.starts_with('/'))
            })
        })
        .cloned()
        .collect()
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Progress {
    /// The file being fetched or checked.
    pub file: String,
    pub checking: bool,
    pub files_done: usize,
    pub files: usize,
    pub bytes_done: u64,
    pub bytes: u64,
    /// Attempts in a row that brought nothing: the connection is being tried again.
    pub retries: u32,
    /// The mirror the file comes from; empty for the official address.
    pub mirror: String,
}

fn local(root: &Path, file: &RemoteFile) -> Result<PathBuf> {
    // A listing is data from the network: it never names a place outside the folder.
    if file
        .path
        .split('/')
        .any(|part| part.is_empty() || part == "." || part == ".." || part.contains(['\\', ':']))
    {
        bail!("The hub lists a file with an unusable name: {}", file.path);
    }
    Ok(file
        .path
        .split('/')
        .fold(root.to_path_buf(), |path, part| path.join(part)))
}

fn partial(target: &Path, file: &RemoteFile) -> PathBuf {
    let mut name = target.file_name().unwrap_or_default().to_os_string();
    // A resumed download must belong to the same hub object even if its size is unchanged.
    if let Some(digest) = file.sha256.as_ref().or(file.git_oid.as_ref())
        && matches!(digest.len(), 40 | 64)
        && digest.bytes().all(|b| b.is_ascii_hexdigit())
    {
        name.push(".");
        name.push(digest);
    }
    name.push(".part");
    target.with_file_name(name)
}

/// Bytes of `files` that `root` does not hold yet, counting what interrupted downloads
/// left behind as held.
pub fn remaining(root: &Path, files: &[RemoteFile]) -> u64 {
    estimate_bytes(root, files, false)
}

/// Setup requests a new estimate on every checkbox change. Avoid reading entire
/// checkpoints here. Installation still hashes every file before reusing it.
pub fn preview_bytes(root: &Path, files: &[RemoteFile]) -> u64 {
    estimate_bytes(root, files, true)
}

fn estimate_bytes(root: &Path, files: &[RemoteFile], preview: bool) -> u64 {
    files
        .iter()
        .map(|file| estimate_file(root, file, preview).0)
        .sum()
}

fn estimate_file(root: &Path, file: &RemoteFile, preview: bool) -> (u64, &'static str) {
    let Ok(target) = local(root, file) else {
        return (file.size, "unusable path");
    };
    let present = if preview && file.size >= 16 * 1024 * 1024 {
        fs::metadata(&target).is_ok_and(|m| m.is_file() && m.len() == file.size)
    } else {
        file.estimated_match(&target).unwrap_or(false)
    };
    if present {
        return (0, "present");
    }
    let resumed = fs::metadata(partial(&target, file))
        .map(|data| data.len())
        .unwrap_or(0);
    let reason = if resumed != 0 {
        "incomplete download"
    } else if target.exists() {
        "different size or checksum"
    } else {
        "missing"
    };
    (file.size.saturating_sub(resumed), reason)
}

#[derive(Serialize)]
pub struct MissingFile<'a> {
    pub path: &'a str,
    pub bytes: u64,
    pub reason: &'static str,
}

/// Detail the same transfer estimate used by remaining(), without a second check.
pub fn missing_files<'a>(root: &Path, files: &'a [RemoteFile]) -> Vec<MissingFile<'a>> {
    files
        .iter()
        .filter_map(|file| {
            let (bytes, reason) = estimate_file(root, file, false);
            (bytes != 0).then_some(MissingFile {
                path: &file.path,
                bytes,
                reason,
            })
        })
        .collect()
}

#[derive(Debug)]
pub struct Cancelled;
impl std::fmt::Display for Cancelled {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "The download was stopped; what arrived is kept and will be continued"
        )
    }
}
impl std::error::Error for Cancelled {}

/// Hash an LFS object directly or a small Git blob with its object header.
fn file_digest<D: Digest>(
    path: &Path,
    cancel: &AtomicBool,
    mut hasher: D,
    checked: &mut dyn FnMut(u64),
) -> Result<String> {
    let mut file = fs::File::open(path)?;
    let mut total = 0;
    let mut buffer = vec![0u8; 1 << 20];
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err(Cancelled.into());
        }
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
        total += read as u64;
        if total % (32 << 20) == 0 {
            checked(total);
        }
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

/// Reuse a content check while the file and the expected hub object stay unchanged.
#[derive(PartialEq)]
struct CheckedObject {
    modified: SystemTime,
    size: u64,
    expected: String,
}

impl RemoteFile {
    fn matches(&self, path: &Path, cancel: &AtomicBool) -> Result<bool> {
        self.check_with_progress(path, cancel, &mut |_| {})
    }

    fn check_with_progress(
        &self,
        path: &Path,
        cancel: &AtomicBool,
        checked: &mut dyn FnMut(u64),
    ) -> Result<bool> {
        let Ok(metadata) = fs::metadata(path) else {
            return Ok(false);
        };
        if metadata.len() != self.size {
            return Ok(false);
        }
        let Some(expected) = self.sha256.as_ref().or(self.git_oid.as_ref()) else {
            return Ok(true);
        };
        let actual = if self.sha256.is_some() {
            file_digest(path, cancel, Sha256::new(), checked)?
        } else {
            let mut hash = sha1::Sha1::new();
            hash.update(format!("blob {}\0", self.size));
            file_digest(path, cancel, hash, checked)?
        };
        Ok(actual == *expected)
    }

    /// The UI polls remaining bytes. Cache only this estimate; installing files
    /// always checks their contents, even on filesystems with coarse timestamps.
    fn estimated_match(&self, path: &Path) -> Result<bool> {
        let Ok(metadata) = fs::metadata(path) else {
            return Ok(false);
        };
        if metadata.len() != self.size {
            return Ok(false);
        }
        let Some(expected) = self.sha256.as_ref().or(self.git_oid.as_ref()) else {
            return Ok(true);
        };
        let key = metadata.modified().ok().map(|modified| CheckedObject {
            modified,
            size: self.size,
            expected: expected.clone(),
        });
        static CHECKS: OnceLock<Mutex<HashMap<PathBuf, (CheckedObject, bool)>>> = OnceLock::new();
        let checks = CHECKS.get_or_init(Mutex::default);
        if let Some(ref key) = key
            && let Some((last, result)) = checks.lock().unwrap().get(path)
            && last == key
        {
            return Ok(*result);
        }
        let result = self.matches(path, &AtomicBool::new(false))?;
        if let Some(key) = key {
            checks
                .lock()
                .unwrap()
                .insert(path.to_owned(), (key, result));
        }
        Ok(result)
    }
}

/// An inference service can share a model folder with other readers. The
/// installer takes its write lease only after all replacements are verified.
pub fn model_read_lease(root: &Path) -> Result<Option<fs::File>> {
    let lock_path = root.join(".acemusic-models.lock");
    let file = match fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(&lock_path)
    {
        Ok(file) => file,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(err)
            if err.kind() == std::io::ErrorKind::PermissionDenied
                || err.kind() == std::io::ErrorKind::ReadOnlyFilesystem =>
        {
            // A read-only release may have been installed with no lock file.
            match fs::File::open(&lock_path) {
                Ok(file) => file,
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
                Err(err) => return Err(err.into()),
            }
        }
        Err(err) => return Err(err.into()),
    };
    fs2::FileExt::try_lock_shared(&file).context("The model downloader is activating an update")?;
    Ok(Some(file))
}

/// How long a connection may bring nothing before it is given up and opened again.
const STALL: Duration = Duration::from_secs(45);

/// Hand over a reply's body piece by piece. Reading happens on a thread of its own, so a
/// connection that went silent is still cancelled at once and given up after `stall`.
pub(crate) fn pump(
    response: ureq::http::Response<ureq::Body>,
    stall: Duration,
    cancel: &AtomicBool,
    take: &mut dyn FnMut(&[u8]) -> Result<()>,
) -> Result<()> {
    let (sender, receiver) = std::sync::mpsc::sync_channel::<std::io::Result<Vec<u8>>>(4);
    std::thread::spawn(move || {
        let mut reader = response.into_body().into_reader();
        loop {
            let mut buffer = vec![0u8; 1 << 20];
            let piece = match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(read) => {
                    buffer.truncate(read);
                    Ok(buffer)
                }
                Err(error) => Err(error),
            };
            let failed = piece.is_err();
            // The receiver is gone once this connection was given up.
            if sender.send(piece).is_err() || failed {
                break;
            }
        }
    });
    let mut quiet = std::time::Instant::now();
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err(Cancelled.into());
        }
        match receiver.recv_timeout(Duration::from_millis(250)) {
            Ok(piece) => {
                take(&piece?)?;
                quiet = std::time::Instant::now();
            }
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                if quiet.elapsed() > stall {
                    return Err(std::io::Error::new(
                        std::io::ErrorKind::TimedOut,
                        format!("no data arrived for {} s", stall.as_secs()),
                    )
                    .into());
                }
            }
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => return Ok(()),
        }
    }
}

/// How long a download puts up with an address.
#[derive(Clone, Copy)]
struct Patience {
    /// Without a byte.
    stall: Duration,
    /// Over how long its pace is measured.
    window: Duration,
}

const PATIENCE: Patience = Patience {
    stall: STALL,
    window: Duration::from_secs(15),
};
/// Bytes a second below which another address is tried, when there is one.
const SLOW: f64 = 256.0 * 1024.0;
/// What is left is worth a change of address when it takes longer than this.
const WORTH: f64 = 60.0;

/// One attempt at one file: continue the partial file, or start it. The body is read on
/// a thread of its own, so a connection that stops sending is noticed and left behind
/// instead of being waited on. `hurry` leaves one that crawls as well.
#[allow(clippy::too_many_arguments)]
fn attempt(
    place: &Place,
    repository: &str,
    file: &RemoteFile,
    part: &Path,
    patience: Patience,
    hurry: bool,
    cancel: &AtomicBool,
    arrived: &mut dyn FnMut(u64),
) -> Result<()> {
    let mut held = fs::metadata(part).map(|data| data.len()).unwrap_or(0);
    if held > file.size {
        held = 0;
    }
    if held < file.size {
        let response = open(place, repository, held)?;
        // A server that ignores the range sends the whole file again.
        if response.status().as_u16() == 200 {
            held = 0;
        }
        let mut output = fs::OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(false)
            .open(part)?;
        output.set_len(held)?;
        std::io::Seek::seek(&mut output, std::io::SeekFrom::End(0))?;
        arrived(held);
        let (mut since, mut then) = (std::time::Instant::now(), held);
        pump(response, patience.stall, cancel, &mut |piece| {
            held += piece.len() as u64;
            if held > file.size {
                bail!("{} is larger than published", file.path);
            }
            output.write_all(piece)?;
            arrived(held);
            if hurry && since.elapsed() >= patience.window {
                let pace = (held - then) as f64 / since.elapsed().as_secs_f64();
                if pace < SLOW && (file.size - held) as f64 > pace * WORTH {
                    return Err(TooSlow { pace }.into());
                }
                (since, then) = (std::time::Instant::now(), held);
            }
            Ok(())
        })?;
        output.flush()?;
        // A connection closed early is a dropped one: what arrived is continued.
        if held < file.size {
            return Err(std::io::Error::new(
                std::io::ErrorKind::UnexpectedEof,
                format!("{} stopped at {held} of {} bytes", file.path, file.size),
            )
            .into());
        }
    }
    Ok(())
}

/// Bring one file to `part` and check it. A dropped, stalled or refused connection is opened
/// again and continues from what arrived, at the next place when there is one; what a mirror
/// sent wrongly is fetched from the official address.
#[allow(clippy::too_many_arguments)]
fn bring(
    mut places: Vec<Place>,
    repository: &str,
    file: &RemoteFile,
    part: &Path,
    patience: Patience,
    cancel: &AtomicBool,
    state: &mut Progress,
    progress: &mut dyn FnMut(&Progress),
) -> Result<()> {
    let all = places.clone();
    let before = state.bytes_done;
    let held = || fs::metadata(part).map(|data| data.len()).unwrap_or(0);
    let (mut at, mut breaks, mut mirrored) = (0, 0, false);
    let mut failure: Option<anyhow::Error> = None;
    loop {
        let place = places.get(at).context("No address to download from")?;
        state.mirror = if place.official {
            String::new()
        } else {
            place.host().into()
        };
        mirrored |= !place.official;
        let alone = places.len() == 1;
        let untried = places
            .iter()
            .any(|other| other != place && mirrors::pace(other.host()).is_none());
        let had = held();
        let result = attempt(
            place,
            repository,
            file,
            part,
            Patience {
                // Somewhere else is tried before the same place again.
                stall: if alone {
                    patience.stall
                } else {
                    patience.stall.min(patience.window)
                },
                ..patience
            },
            untried,
            cancel,
            &mut |held| {
                state.bytes_done = before + held;
                progress(state);
            },
        );
        let Err(error) = result else {
            state.retries = 0;
            state.checking = true;
            progress(state);
            let right = file.matches(part, cancel)?;
            state.checking = false;
            if right {
                if places[at] != all[0] {
                    mirrors::prefer(&all, places[at].host());
                }
                return Ok(());
            }
            fs::remove_file(part)?;
            places.retain(|place| place.official);
            if !mirrored || places.is_empty() {
                bail!(
                    "{} did not match its checksum and was removed; download it again",
                    file.path
                );
            }
            // A mirror can be behind, or answer with a page of its own.
            (at, mirrored) = (0, false);
            continue;
        };
        if let Some(TooSlow { pace }) = error.downcast_ref() {
            mirrors::note_pace(place.host(), *pace);
            // One that was not tried yet, else the fastest of all.
            let pace_of = |index: &usize| mirrors::pace(places[*index].host());
            at = (0..places.len())
                .find(|index| pace_of(index).is_none())
                .or_else(|| {
                    (0..places.len()).max_by(|a, b| {
                        pace_of(a)
                            .unwrap_or(0.0)
                            .total_cmp(&pace_of(b).unwrap_or(0.0))
                    })
                })
                .unwrap_or(0);
            continue;
        }
        if error.is::<Refused>() && !place.official && !alone {
            // This mirror does not have the file.
            places.remove(at);
            at %= places.len();
            continue;
        }
        let again = error.is::<std::io::Error>() || error.is::<Unreachable>() || error.is::<Busy>();
        let moved = held() > had;
        // Only attempts that brought nothing count against the download.
        state.retries = if moved { 1 } else { state.retries + 1 };
        // The official address's own words tell the user more than a mirror's.
        if place.official || failure.is_none() {
            failure = Some(error);
        } else if !again {
            return Err(error);
        }
        if !again || state.retries as usize > 3 + places.len() {
            return Err(failure.expect("an attempt failed"));
        }
        progress(state);
        // The same place goes on after a break in the middle, once.
        breaks += 1;
        if !alone && (!moved || breaks % 2 == 0) {
            at = (at + 1) % places.len();
            if at > 0 {
                continue;
            }
        }
        for _ in 0..(8 * state.retries) {
            if cancel.load(Ordering::Relaxed) {
                return Err(Cancelled.into());
            }
            std::thread::sleep(Duration::from_millis(250));
        }
    }
}

/// Bring one published file to `target`, whose size is known and usually its SHA-256.
/// `name` is what the progress calls it.
pub fn fetch_file(
    url: &str,
    name: &str,
    size: u64,
    sha256: Option<&str>,
    target: &Path,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(&Progress),
) -> Result<()> {
    let file = RemoteFile {
        path: name.into(),
        size,
        sha256: sha256.map(str::to_owned),
        git_oid: None,
    };
    let mut state = Progress {
        file: name.into(),
        files: 1,
        bytes: size,
        ..Progress::default()
    };
    progress(&state);
    let mut places = mirrors::best_first(mirrors::places(url, None));
    pieces::ahead(&mut places, &file, target, cancel, &mut state, progress)?;
    bring(
        places, name, &file, target, PATIENCE, cancel, &mut state, progress,
    )?;
    state.files_done = 1;
    progress(&state);
    Ok(())
}

/// Fetch `files` into `root`. Files matching the published size and digest are kept as they
/// are. `progress` is called as bytes arrive; `cancel` stops between two reads and keeps
/// what arrived.
pub fn download(
    hub: &Hub,
    files: &[RemoteFile],
    root: &Path,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(&Progress),
) -> Result<()> {
    download_from(
        hub,
        files,
        files.iter().map(|file| file.path.as_str()),
        root,
        cancel,
        progress,
    )
}

/// The verified files would replace some that a running service holds. They are kept, so the
/// same download finishes at once when the service has stopped.
#[derive(Debug)]
pub struct ModelsInUse;

impl std::fmt::Display for ModelsInUse {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("The verified model update is ready. Stop the running service and repeat the download to activate it")
    }
}

impl std::error::Error for ModelsInUse {}

/// Download a package whose repository paths differ from its installed layout.
/// Paths are in file order. Verification, resuming and activation use the local names.
pub fn download_from<'a>(
    hub: &Hub,
    files: &[RemoteFile],
    source_paths: impl ExactSizeIterator<Item = &'a str>,
    root: &Path,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(&Progress),
) -> Result<()> {
    download_patiently(
        &|path| hub.places(path),
        &hub.repository,
        files,
        source_paths,
        root,
        PATIENCE,
        cancel,
        progress,
    )
}

/// Lock a file for this process alone, waiting up to a second. A program started at the moment
/// the holder before this one let go has a copy of the lock until that program runs.
fn exclusive(file: &fs::File) -> std::io::Result<()> {
    for _ in 0..20 {
        if fs2::FileExt::try_lock_exclusive(file).is_ok() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    fs2::FileExt::try_lock_exclusive(file)
}

#[allow(clippy::too_many_arguments)]
fn download_patiently<'a>(
    places: &dyn Fn(&str) -> Vec<Place>,
    repository: &str,
    files: &[RemoteFile],
    source_paths: impl ExactSizeIterator<Item = &'a str>,
    root: &Path,
    patience: Patience,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(&Progress),
) -> Result<()> {
    if files.len() != source_paths.len() {
        bail!("Expected one source path per download");
    }
    fs::create_dir_all(root)
        .with_context(|| format!("Cannot create the models folder {}", root.display()))?;
    let lock = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(root.join(".acemusic-download.lock"))?;
    exclusive(&lock).context("Another model download is using this folder")?;
    let mut staged = Vec::new();
    let mut required = Vec::with_capacity(files.len());
    let mut needed = 0u64;
    for file in files {
        let target = local(root, file)?;
        // A directory may take minutes to verify. Replace the previous
        // component's completed progress before reading the next large file.
        let mut checking = Progress {
            checking: true,
            file: file.path.clone(),
            bytes: file.size,
            files: 1,
            ..Progress::default()
        };
        progress(&checking);
        let changed = !file.check_with_progress(&target, cancel, &mut |bytes| {
            checking.bytes_done = bytes;
            progress(&checking);
        })?;
        if changed {
            let held = fs::metadata(partial(&target, file)).map_or(0, |meta| meta.len());
            needed += file.size.saturating_sub(held);
        }
        required.push(changed);
    }
    if let Ok(free) = fs2::available_space(root)
        && free < needed
    {
        bail!(
            "{} has {:.1} GiB free and the models need {:.1} GiB more",
            root.display(),
            free as f64 / (1u64 << 30) as f64,
            needed as f64 / (1u64 << 30) as f64
        );
    }
    let mut state = Progress {
        files: files.len(),
        bytes: files.iter().map(|file| file.size).sum(),
        ..Progress::default()
    };
    for ((file, changed), source_path) in files.iter().zip(required).zip(source_paths) {
        let target = local(root, file)?;
        let before = state.bytes_done;
        state.file = file.path.clone();
        state.checking = false;
        progress(&state);
        if changed {
            fs::create_dir_all(target.parent().expect("a file has a folder"))?;
            let part = partial(&target, file);
            bring(
                places(source_path),
                repository,
                file,
                &part,
                patience,
                cancel,
                &mut state,
                progress,
            )?;
            staged.push((part, target));
        }
        state.files_done += 1;
        state.bytes_done = before + file.size;
        state.checking = false;
        progress(&state);
    }
    // Keep the working set usable throughout network errors and cancellation.
    // Rename on the same filesystem only after every replacement has verified.
    if staged.is_empty() {
        return Ok(());
    }
    let activation = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(root.join(".acemusic-models.lock"))?;
    // A running service reads what was there when it started. Files that are all new to the
    // folder change nothing for it, so they are added beside it; replacing one needs the lease.
    if exclusive(&activation).is_err() && staged.iter().any(|(_, target)| target.exists()) {
        return Err(ModelsInUse.into());
    }
    for (part, target) in staged {
        fs::rename(part, target)?;
    }
    Ok(())
}

/// Small servers for the tests of downloads.
#[cfg(test)]
pub(crate) mod testing {
    use std::{
        io::{BufRead, BufReader, Write},
        net::TcpListener,
        time::Duration,
    };

    /// How a server sends a file.
    #[derive(Clone, Copy)]
    pub struct Manner {
        pub delay: Duration,
        pub status: u16,
        /// Bytes a second; as fast as it goes when there is none.
        pub pace: Option<usize>,
    }

    pub fn serve(body: Vec<u8>, delay: Duration, status: u16) -> String {
        serve_so(
            body,
            Manner {
                delay,
                status,
                pace: None,
            },
        )
    }

    /// Serve one file at every path, with ranges; the server's address.
    pub fn serve_so(body: Vec<u8>, manner: Manner) -> String {
        serve_with(body, manner, None)
    }

    /// What some servers do with a request for a part of a file.
    #[derive(Clone, Copy)]
    pub enum Oddly {
        /// They send all of it.
        WholeFile,
        /// They close every third connection before the end.
        EveryThirdDropped,
    }

    pub fn serve_oddly(body: Vec<u8>, oddly: Oddly) -> String {
        let manner = Manner {
            delay: Duration::ZERO,
            status: 200,
            pace: None,
        };
        serve_with(body, manner, Some(oddly))
    }

    fn serve_with(body: Vec<u8>, manner: Manner, oddly: Option<Oddly>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for (count, stream) in listener.incoming().enumerate() {
                let (Ok(mut stream), body) = (stream, body.clone()) else {
                    continue;
                };
                std::thread::spawn(move || {
                    let (mut from, mut to) = (0usize, body.len());
                    let mut line = String::new();
                    let mut reader = BufReader::new(stream.try_clone().unwrap());
                    while reader.read_line(&mut line).is_ok_and(|read| read > 2) {
                        if let Some(range) = line.to_ascii_lowercase().strip_prefix("range: bytes=")
                        {
                            let (first, last) = range.trim().split_once('-').unwrap();
                            from = first.parse().unwrap_or(0);
                            to = last.parse().map_or(to, |last: usize| to.min(last + 1));
                        }
                        line.clear();
                    }
                    if matches!(oddly, Some(Oddly::WholeFile)) {
                        (from, to) = (0, body.len());
                    }
                    std::thread::sleep(manner.delay);
                    let status = match manner.status {
                        200 if (from, to) != (0, body.len()) => 206,
                        status => status,
                    };
                    let mut rest = if status < 300 { &body[from..to] } else { &[] };
                    let _ = write!(
                        stream,
                        "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n",
                        rest.len()
                    );
                    if status == 206 {
                        let (last, all) = (to - 1, body.len());
                        let _ = write!(stream, "Content-Range: bytes {from}-{last}/{all}\r\n");
                    }
                    let _ = stream.write_all(b"\r\n");
                    if matches!(oddly, Some(Oddly::EveryThirdDropped)) && count % 3 == 2 {
                        rest = &rest[..rest.len() / 2];
                    }
                    match manner.pace {
                        None => {
                            let _ = stream.write_all(rest);
                        }
                        Some(pace) => {
                            for piece in rest.chunks((pace / 20).max(1)) {
                                if stream.write_all(piece).is_err() {
                                    return;
                                }
                                std::thread::sleep(Duration::from_millis(50));
                            }
                        }
                    }
                });
            }
        });
        address
    }
}

#[cfg(test)]
mod tests {
    use super::testing::{Manner, serve as serve_as, serve_so};
    use super::*;
    use serde_json::json;
    use std::io::{BufRead, BufReader};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    fn file(path: &str, size: u64) -> RemoteFile {
        RemoteFile {
            path: path.into(),
            size,
            git_oid: None,
            sha256: None,
        }
    }

    #[test]
    fn reports_only_outstanding_bytes_and_why_each_file_needs_transfer() {
        let root = folder("plan-details");
        fs::create_dir_all(root.join("lm-mlx-8bit")).unwrap();
        fs::write(root.join("lm-mlx-8bit/config.json"), b"{}").unwrap();
        fs::write(root.join("lm-mlx-8bit/model.safetensors"), b"x").unwrap();
        fs::create_dir_all(root.join("decoder")).unwrap();
        fs::write(root.join("decoder/model.safetensors.part"), b"123").unwrap();
        let manifest = [
            file("lm-mlx-8bit/config.json", 2),
            file("lm-mlx-8bit/model.safetensors", 9),
            file("lm-mlx-8bit/tokenizer.json", 4),
            file("decoder/model.safetensors", 7),
        ];
        let missing = missing_files(&root, &manifest);
        assert_eq!(missing.len(), 3);
        assert_eq!(
            (missing[0].path, missing[0].reason, missing[0].bytes),
            (
                "lm-mlx-8bit/model.safetensors",
                "different size or checksum",
                9
            )
        );
        assert_eq!((missing[1].reason, missing[1].bytes), ("missing", 4));
        assert_eq!(
            (missing[2].reason, missing[2].bytes),
            ("incomplete download", 4)
        );
        assert_eq!(remaining(&root, &manifest), 17);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn same_length_git_blobs_require_the_published_contents() {
        let root = folder("git-blob");
        fs::create_dir_all(&root).unwrap();
        let target = root.join("config.json");
        let mut expected = file("config.json", 3);
        // Git's object id for the three bytes "abc" includes the "blob 3" header.
        expected.git_oid = Some("f2ba8f84ab5c1bce84a7b441cb1959cfc7093b7f".into());
        fs::write(&target, b"old").unwrap();
        assert!(!expected.matches(&target, &AtomicBool::new(false)).unwrap());
        let stamp = fs::metadata(&target).unwrap().modified().unwrap();
        assert!(!expected.estimated_match(&target).unwrap());
        fs::write(&target, b"abc").unwrap();
        // Replicate an equal-length replacement with the same modification time.
        fs::OpenOptions::new()
            .write(true)
            .open(&target)
            .unwrap()
            .set_modified(stamp)
            .unwrap();
        assert!(expected.matches(&target, &AtomicBool::new(false)).unwrap());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn both_hubs_listings_become_files() {
        let hugging_face = json!([
            {"type": "directory", "path": "lm", "size": 0},
            {"type": "file", "path": "lm/config.json", "size": 12, "oid": "abc"},
            {"type": "file", "path": "lm/model.safetensors", "size": 135,
             "lfs": {"oid": "f".repeat(64), "size": 4096}},
        ]);
        assert_eq!(
            parse_hugging_face(&hugging_face),
            vec![
                file("lm/config.json", 12),
                RemoteFile {
                    path: "lm/model.safetensors".into(),
                    size: 4096,
                    git_oid: None,
                    sha256: Some("f".repeat(64))
                },
            ]
        );
        let model_scope = json!({"Code": 200, "Data": {"Files": [
            {"Type": "tree", "Path": "dit", "Size": 0},
            {"Type": "blob", "Path": "dit/config.json", "Size": 7, "Sha256": "a".repeat(64)},
        ]}});
        assert_eq!(
            parse_model_scope(&model_scope),
            vec![RemoteFile {
                path: "dit/config.json".into(),
                size: 7,
                git_oid: None,
                sha256: Some("a".repeat(64))
            }]
        );
    }

    #[test]
    fn each_language_model_gets_the_drafter_quantized_like_it() {
        let all = |_: &str| true;
        for (lm, drafter) in [
            ("lm", "drafter"),
            ("lm-int8", "drafter"),
            ("lm-int4", "drafter"),
            ("lm-fp8", "drafter-fp8"),
            ("lm-mxfp8", "drafter-mxfp8"),
        ] {
            assert_eq!(drafter_folder(Runtime::Vllm, lm, all), drafter, "{lm}");
        }
        // MLX quantizes the BF16 drafter as it loads it.
        assert_eq!(drafter_folder(Runtime::Mlx, "lm", all), "drafter");
        // The BF16 drafter stands in where the matching one is not published or installed.
        assert_eq!(
            drafter_folder(Runtime::Vllm, "lm-fp8", |folder| folder == "drafter"),
            "drafter"
        );
        let remote: Vec<RemoteFile> = ["drafter-fp8/config.json", "drafter/config.json"]
            .iter()
            .map(|path| file(path, 1))
            .collect();
        assert!(published(&remote, "drafter-fp8"));
        assert!(!published(&remote, "drafter-mxfp8"));
        // "drafter" is not taken for a prefix of "drafter-fp8".
        assert!(!published(&remote[..1], "drafter"));
    }

    #[test]
    fn the_folders_follow_the_configuration_and_what_is_published() {
        let remote: Vec<RemoteFile> = [
            "lm/config.json",
            "lm-int8/config.json",
            "lm-int4/config.json",
            "lm-mlx-4bit/config.json",
            "drafter/config.json",
            "drafter-music/config.json",
            "dit/config.json",
            "decoder/config.json",
            "README.md",
        ]
        .iter()
        .map(|path| file(path, 1))
        .collect();
        let chosen = |runtime, precision| folders(runtime, precision, &remote);
        assert_eq!(
            chosen(Runtime::Vllm, Precision::Int8),
            ["lm-int8", "dit", "decoder"]
        );
        assert_eq!(
            chosen(Runtime::Vllm, Precision::Bf16),
            ["lm", "dit", "decoder"]
        );
        // Not published: the nearest one that needs no more memory, as the service loads.
        assert_eq!(
            chosen(Runtime::Vllm, Precision::Mxfp8),
            ["lm-int4", "dit", "decoder"]
        );
        // Apple silicon: the folder MLX quantized ahead of time, else `lm`.
        assert_eq!(
            chosen(Runtime::Mlx, Precision::Int4),
            ["lm-mlx-4bit", "drafter", "dit", "decoder"]
        );
        assert_eq!(
            chosen(Runtime::Mlx, Precision::Int8),
            ["lm", "drafter", "dit", "decoder"]
        );
        assert_eq!(
            chosen(Runtime::Mlx, Precision::Bf16),
            ["lm", "drafter", "dit", "decoder"]
        );
        assert_eq!(
            published_mlx_target(Path::new("existing models/lm"), &remote),
            Some("lm")
        );
        assert_eq!(
            published_mlx_target(Path::new("existing models/lm-mlx-8bit"), &remote),
            None
        );
        // An AMD GPU: vLLM's quantized folder on Linux, the released one on Windows.
        assert_eq!(
            folders(
                folder_runtime(Runtime::Rocm, "linux"),
                Precision::Int4,
                &remote
            ),
            ["lm-int4", "dit", "decoder"]
        );
        assert_eq!(
            folders(
                folder_runtime(Runtime::Rocm, "windows"),
                Precision::Int4,
                &remote
            ),
            ["lm", "dit", "decoder"]
        );
        let files = select(&remote, &["lm", "drafter"]);
        // "lm" takes neither lm-int8, lm-mlx-4bit nor the README, "drafter" not drafter-music.
        assert_eq!(
            files
                .iter()
                .map(|file| file.path.as_str())
                .collect::<Vec<_>>(),
            ["lm/config.json", "drafter/config.json"]
        );
    }

    #[test]
    fn a_listing_cannot_name_a_place_outside_the_folder() {
        let root = Path::new("models");
        for path in ["../x", "lm/../../x", "/etc/x", "lm//x", "C:/x", "lm\\..\\x"] {
            assert!(local(root, &file(path, 1)).is_err(), "{path}");
        }
        assert_eq!(
            local(root, &file("dit/tokenizer/vocab.json", 1)).unwrap(),
            root.join("dit").join("tokenizer").join("vocab.json")
        );
    }

    /// A hub of one file. It serves ranges, and cuts the first reply short when asked to,
    /// to stand in for a dropped connection.
    fn serve(content: Vec<u8>, cut_first: bool) -> (String, Arc<Mutex<Vec<String>>>) {
        serve_with(content, cut_first, false)
    }

    fn serve_with(
        content: Vec<u8>,
        cut_first: bool,
        hang: bool,
    ) -> (String, Arc<Mutex<Vec<String>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let ranges = Arc::new(Mutex::new(Vec::new()));
        let seen = ranges.clone();
        std::thread::spawn(move || {
            let mut first = cut_first;
            let mut held = Vec::new();
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut range = String::new();
                let mut line = String::new();
                while reader.read_line(&mut line).is_ok_and(|read| read > 2) {
                    if let Some(value) = line.to_ascii_lowercase().strip_prefix("range: bytes=") {
                        range = value.trim().to_string();
                    }
                    line.clear();
                }
                seen.lock().unwrap().push(range.clone());
                let from: usize = range.trim_end_matches('-').parse().unwrap_or(0);
                let body = &content[from..];
                let status = if from > 0 {
                    "206 Partial Content"
                } else {
                    "200 OK"
                };
                let _ = write!(
                    stream,
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let sent = if std::mem::take(&mut first) {
                    body.len() / 2
                } else {
                    body.len()
                };
                let _ = stream.write_all(&body[..sent]);
                // Kept open and silent: a connection that stops sending without closing.
                if hang && sent < body.len() {
                    held.push(stream);
                }
            }
        });
        (endpoint, ranges)
    }

    #[test]
    fn a_connection_that_stops_sending_is_left_and_continued() {
        let content: Vec<u8> = (0..200_000u32).map(|value| (value % 199) as u8).collect();
        let (endpoint, ranges) = serve_with(content.clone(), true, true);
        let root = folder("stall");
        let files = [RemoteFile {
            path: "dit/weights.safetensors".into(),
            size: content.len() as u64,
            git_oid: None,
            sha256: Some(checksum(&content)),
        }];
        let mut retried = 0;
        download_patiently(
            &|path| hub(endpoint.clone()).places(path),
            "owner/name",
            &files,
            files.iter().map(|file| file.path.as_str()),
            &root,
            Patience {
                stall: Duration::from_millis(600),
                ..PATIENCE
            },
            &AtomicBool::new(false),
            &mut |state| retried = retried.max(state.retries),
        )
        .unwrap();
        assert_eq!(
            fs::read(root.join("dit").join("weights.safetensors")).unwrap(),
            content
        );
        assert_eq!(retried, 1);
        assert_eq!(
            *ranges.lock().unwrap(),
            ["".to_string(), "100000-".to_string()]
        );
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_refusal_is_told_apart_from_no_answer() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut line = String::new();
                while reader.read_line(&mut line).is_ok_and(|read| read > 2) {
                    line.clear();
                }
                let _ = stream.write_all(
                    b"HTTP/1.1 401 Unauthorized
Content-Length: 0
Connection: close

",
                );
            }
        });
        let refused = hub(endpoint).list().unwrap_err();
        let refused = refused.downcast_ref::<Refused>().expect("a refusal");
        assert_eq!((refused.status, refused.token), (401, false));
        // Nothing listens here.
        let silent = hub("http://127.0.0.1:9".into()).list().unwrap_err();
        assert!(silent.is::<Unreachable>());
    }

    #[test]
    fn the_windows_proxy_setting_is_read_in_both_its_forms() {
        assert_eq!(
            proxy_server("127.0.0.1:7890").as_deref(),
            Some("http://127.0.0.1:7890")
        );
        assert_eq!(
            proxy_server("http=10.0.0.1:80;https=10.0.0.2:443;ftp=10.0.0.3:21").as_deref(),
            Some("http://10.0.0.2:443")
        );
        assert_eq!(
            proxy_server("http=10.0.0.1:80").as_deref(),
            Some("http://10.0.0.1:80")
        );
        assert_eq!(proxy_server("socks=10.0.0.1:1080"), None);
        assert_eq!(proxy_server(""), None);
    }

    #[test]
    fn each_hub_has_its_own_repository_name() {
        // ModelScope's organization is ACEMusic; Hugging Face's name answers 404 there.
        assert_eq!(
            Source::HuggingFace.repository(),
            "ACE-Music/ACE-Music-V1-Flash"
        );
        assert_eq!(
            Source::ModelScope.repository(),
            "ACEMusic/ACE-Music-V1-Flash"
        );
    }

    fn hub(endpoint: String) -> Hub {
        Hub {
            revision: "main",
            source: Source::HuggingFace,
            endpoint,
            repository: "owner/name".into(),
            token: None,
            either: false,
        }
    }

    fn folder(name: &str) -> PathBuf {
        let root = env::temp_dir().join(format!("acemusic-fetch-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        root
    }

    fn checksum(content: &[u8]) -> String {
        Sha256::digest(content)
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect()
    }

    #[test]
    fn package_files_keep_their_own_source_paths() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let mut requests = Vec::new();
            for body in ["A", "B"] {
                let (mut stream, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(&stream);
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                requests.push(line.split_whitespace().nth(1).unwrap().to_owned());
                while reader.read_line(&mut line).unwrap() > 2 {
                    line.clear();
                }
                write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Length: 1\r\nConnection: close\r\n\r\n{body}"
                )
                .unwrap();
            }
            requests
        });
        let root = folder("mapped");
        let files = [
            RemoteFile {
                sha256: Some(checksum(b"A")),
                ..file("model", 1)
            },
            RemoteFile {
                sha256: Some(checksum(b"B")),
                ..file("aligner/model", 1)
            },
        ];
        download_from(
            &hub(endpoint),
            &files,
            ["ASR/model", "ForcedAligner/model"].into_iter(),
            &root,
            &AtomicBool::new(false),
            &mut |_| {},
        )
        .unwrap();
        assert_eq!(
            server.join().unwrap(),
            [
                "/owner/name/resolve/main/ASR/model",
                "/owner/name/resolve/main/ForcedAligner/model",
            ]
        );
        assert_eq!(fs::read(root.join("model")).unwrap(), b"A");
        assert_eq!(fs::read(root.join("aligner/model")).unwrap(), b"B");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_dropped_connection_continues_and_the_file_is_checked() {
        let content: Vec<u8> = (0..300_000u32).map(|value| (value % 251) as u8).collect();
        let (endpoint, ranges) = serve(content.clone(), true);
        let root = folder("resume");
        let files = [RemoteFile {
            path: "dit/weights.safetensors".into(),
            size: content.len() as u64,
            git_oid: None,
            sha256: Some(checksum(&content)),
        }];
        let target = root.join("dit/weights.safetensors");
        fs::create_dir_all(target.parent().unwrap()).unwrap();
        fs::write(&target, vec![0; content.len()]).unwrap();
        assert_eq!(remaining(&root, &files), content.len() as u64);
        let mut last = Progress::default();
        download(
            &hub(endpoint),
            &files,
            &root,
            &AtomicBool::new(false),
            &mut |state| last = state.clone(),
        )
        .unwrap();
        let target = root.join("dit").join("weights.safetensors");
        assert_eq!(fs::read(&target).unwrap(), content);
        assert!(!partial(&target, &files[0]).exists());
        assert_eq!(
            (last.files_done, last.bytes_done),
            (1, content.len() as u64)
        );
        // The second request asked for the rest only.
        assert_eq!(
            *ranges.lock().unwrap(),
            ["".to_string(), "150000-".to_string()]
        );
        assert_eq!(remaining(&root, &files), 0);
        // Nothing is asked for again once the file is there.
        download(
            &hub("http://127.0.0.1:9".into()),
            &files,
            &root,
            &AtomicBool::new(false),
            &mut |_| {},
        )
        .unwrap();
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_running_service_gets_new_files_and_keeps_those_it_holds() {
        let content = b"new weights".to_vec();
        let (endpoint, _) = serve(content.clone(), false);
        let root = folder("held");
        let named = |path: &str| {
            [RemoteFile {
                sha256: Some(checksum(&content)),
                ..file(path, content.len() as u64)
            }]
        };
        let get = |files: &[RemoteFile]| {
            download(
                &hub(endpoint.clone()),
                files,
                &root,
                &AtomicBool::new(false),
                &mut |_| {},
            )
        };
        let old = root.join("dit/model.safetensors");
        fs::create_dir_all(old.parent().unwrap()).unwrap();
        fs::write(&old, b"old weights").unwrap();
        let service = model_read_lease(&root).unwrap();
        get(&named("audio-encoder/model.safetensors")).unwrap();
        assert_eq!(
            fs::read(root.join("audio-encoder/model.safetensors")).unwrap(),
            content
        );
        let files = named("dit/model.safetensors");
        assert!(get(&files).unwrap_err().is::<ModelsInUse>());
        assert_eq!(fs::read(&old).unwrap(), b"old weights");
        drop(service);
        // The verified file waited beside the old one: nothing is fetched again.
        download(
            &hub("http://127.0.0.1:9".into()),
            &files,
            &root,
            &AtomicBool::new(false),
            &mut |_| {},
        )
        .unwrap();
        assert_eq!(fs::read(&old).unwrap(), content);
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_file_that_fails_its_checksum_is_removed() {
        let content = b"not the weights".to_vec();
        let (endpoint, _) = serve(content.clone(), false);
        let root = folder("checksum");
        let files = [RemoteFile {
            path: "lm/model.safetensors".into(),
            size: content.len() as u64,
            git_oid: None,
            sha256: Some("0".repeat(64)),
        }];
        let error = download(
            &hub(endpoint),
            &files,
            &root,
            &AtomicBool::new(false),
            &mut |_| {},
        )
        .unwrap_err();
        assert!(error.to_string().contains("did not match its checksum"));
        let target = root.join("lm").join("model.safetensors");
        assert!(!target.exists() && !partial(&target, &files[0]).exists());
        fs::remove_dir_all(&root).unwrap();
    }

    /// Fetch `content` from these places in this order; what the progress said the mirror was.
    fn from_places(name: &str, content: &[u8], places: Vec<Place>) -> (Result<()>, Vec<String>) {
        let root = folder(name);
        let files = [RemoteFile {
            path: "model".into(),
            size: content.len() as u64,
            git_oid: None,
            sha256: Some(checksum(content)),
        }];
        let mut mirrors = Vec::new();
        let result = download_patiently(
            &|_| places.clone(),
            "owner/name",
            &files,
            ["model"].into_iter(),
            &root,
            Patience {
                stall: Duration::from_secs(5),
                window: Duration::from_millis(400),
            },
            &AtomicBool::new(false),
            &mut |state| {
                if mirrors.last() != Some(&state.mirror) {
                    mirrors.push(state.mirror.clone());
                }
            },
        );
        if result.is_ok() {
            assert_eq!(fs::read(root.join("model")).unwrap(), content);
        }
        fs::remove_dir_all(root).unwrap();
        (result, mirrors)
    }

    #[test]
    fn a_download_changes_to_another_place_and_goes_on_where_it_was() {
        let content: Vec<u8> = (0..2_000_000u32).map(|value| (value % 241) as u8).collect();
        // Crawls: at this pace the file would take forty seconds.
        let slow = serve_so(
            content.clone(),
            Manner {
                delay: Duration::ZERO,
                status: 200,
                pace: Some(20_000),
            },
        );
        let (good, ranges) = serve(content.clone(), false);
        let places = vec![
            Place::official(format!("{slow}/f"), None),
            Place::mirror(format!("{good}/f")),
        ];
        let begun = std::time::Instant::now();
        let (result, mirrors) = from_places("crawls", &content, places);
        result.unwrap();
        assert!(begun.elapsed() < Duration::from_secs(10));
        assert_eq!(mirrors.last().unwrap(), mirrors::host(&good));
        let asked = ranges.lock().unwrap();
        let from: usize = asked[0].trim_end_matches('-').parse().unwrap();
        assert!(from > 0, "what the slow one sent is kept");
    }

    #[test]
    fn a_place_that_is_busy_or_has_no_such_file_is_passed_over() {
        let content = vec![5u8; 1000];
        for status in [404, 429, 503] {
            let bad = serve_as(content.clone(), Duration::ZERO, status);
            let good = serve_as(content.clone(), Duration::ZERO, 200);
            let places = vec![
                Place::mirror(format!("{bad}/f")),
                Place::official(format!("{good}/f"), None),
            ];
            from_places(&format!("passed-{status}"), &content, places)
                .0
                .unwrap();
        }
        // The hub's own refusal is final: a mirror would not know more.
        let refusing = serve_as(content.clone(), Duration::ZERO, 401);
        let good = serve_as(content.clone(), Duration::ZERO, 200);
        let places = vec![
            Place::official(format!("{refusing}/f"), None),
            Place::mirror(format!("{good}/f")),
        ];
        let (result, _) = from_places("refused", &content, places);
        assert!(result.unwrap_err().is::<Refused>());
    }

    #[test]
    fn a_wrong_file_of_a_mirror_is_fetched_from_the_official_address() {
        let content = vec![5u8; 1000];
        let wrong = serve_as(vec![6u8; 1000], Duration::ZERO, 200);
        let good = serve_as(content.clone(), Duration::ZERO, 200);
        let places = vec![
            Place::mirror(format!("{wrong}/f")),
            Place::official(format!("{good}/f"), None),
        ];
        from_places("wrong", &content, places).0.unwrap();
        let places = vec![Place::mirror(format!("{wrong}/f"))];
        let (result, _) = from_places("wrong-alone", &content, places);
        assert!(result.unwrap_err().to_string().contains("checksum"));
    }

    #[test]
    fn either_hub_serves_the_music_models_and_only_the_own_one_gets_the_token() {
        let mut hub = hub("https://huggingface.co".into());
        hub.token = Some("secret".into());
        let all = |hub: &Hub| -> Vec<(String, bool)> {
            let mut found: Vec<_> = hub
                .places("lm/model")
                .into_iter()
                .map(|place| {
                    let secret = place.token.as_deref() == Some("secret");
                    (place.host().to_string(), secret)
                })
                .collect();
            found.sort();
            found
        };
        mirrors::prefer(&mirrors::places("https://huggingface.co/x", None), "");
        assert_eq!(
            all(&hub),
            [
                ("hf-mirror.com".to_string(), false),
                ("huggingface.co".into(), true)
            ]
        );
        hub.either = true;
        mirrors::prefer(
            &[
                Place::official("https://huggingface.co/x", None),
                Place::mirror("https://hf-mirror.com/x"),
                Place::mirror("https://modelscope.cn/x"),
            ],
            "",
        );
        assert_eq!(
            all(&hub),
            [
                ("hf-mirror.com".to_string(), false),
                ("huggingface.co".into(), true),
                ("modelscope.cn".into(), false)
            ]
        );
    }

    #[test]
    fn stopping_keeps_what_arrived() {
        let content = vec![7u8; 4 << 20];
        let (endpoint, _) = serve(content.clone(), false);
        let root = folder("stop");
        let files = [file("decoder/decoder.safetensors", content.len() as u64)];
        let cancel = AtomicBool::new(false);
        let error = download(&hub(endpoint), &files, &root, &cancel, &mut |state| {
            if state.bytes_done > 0 {
                cancel.store(true, Ordering::Relaxed);
            }
        })
        .unwrap_err();
        assert!(error.is::<Cancelled>());
        let target = root.join("decoder").join("decoder.safetensors");
        assert!(!target.exists());
        let held = fs::metadata(partial(&target, &files[0])).unwrap().len();
        assert!(held > 0 && held < content.len() as u64);
        assert_eq!(remaining(&root, &files), content.len() as u64 - held);
        fs::remove_dir_all(&root).unwrap();
    }
}
