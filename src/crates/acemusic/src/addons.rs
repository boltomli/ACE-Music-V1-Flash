//! Optional third-party components shared by the CLI and desktop setup.
//! The frozen inventory also pins the Python code run by the audio and transcription workers.
use crate::{
    fetch::{self, Hub, Progress, RemoteFile, Source},
    runtime::{self, Profile},
};
use anyhow::{Context, Result, bail};
use std::{
    fs,
    path::Path,
    process::Command,
    sync::{
        LazyLock,
        atomic::{AtomicBool, Ordering},
    },
};

#[derive(serde::Deserialize)]
struct Component {
    id: &'static str,
    repository: &'static str,
    revision: &'static str,
    directory: &'static str,
    files: Vec<RemoteFile>,
}

impl Component {
    fn present(&self, root: &Path) -> bool {
        self.files.iter().all(|file| {
            fs::metadata(root.join(self.directory).join(&file.path))
                .is_ok_and(|m| m.is_file() && m.len() == file.size)
        })
    }
}

static COMPONENTS: LazyLock<Vec<Component>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../../acemusic/data/addons.json"))
        .expect("built-in model inventory")
});

/// Songs made by the ACE Music API, with the user's own key. It has no weights here.
pub const API_MODEL: &str = "acemusic-api";
pub const API_VERSIONS: [&str; 2] = ["acemusic1.0", "acemusic1.1-preview"];
pub const STEP10_MODEL: &str = "ace-step-1.0";
pub const STEP_MODEL: &str = "ace-step-1.5";
pub const STEP_DITS: [&str; 4] = ["turbo", "sft", "xl-turbo", "xl-sft"];
pub const STEP_LMS: [&str; 2] = ["0.6B", "4B"];
pub const STEP_VAES: [&str; 2] = ["official", "scragvae"];
pub const DEFAULT_VAE: &str = "official";
pub const DEFAULT_DIT: &str = "xl-sft";
pub const DEFAULT_LM: &str = "4B";

/// A download can select several DiTs. One LM and the shared audio
/// components are counted once, regardless of order or duplicate flags.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Step15 {
    pub vae: &'static str,
    pub lm: &'static str,
    selected: [bool; 4],
}

impl Step15 {
    pub fn new(lm: &str, dits: &[&str]) -> Result<Self> {
        let lm = STEP_LMS
            .into_iter()
            .find(|name| *name == lm)
            .context("Unknown ACE-Step LM")?;
        let mut selected = [false; 4];
        if dits.is_empty() {
            bail!("Select at least one ACE-Step DiT");
        }
        for dit in dits {
            let index = STEP_DITS
                .iter()
                .position(|name| name == dit)
                .context("Unknown ACE-Step DiT")?;
            selected[index] = true;
        }
        Ok(Self {
            lm,
            selected,
            vae: DEFAULT_VAE,
        })
    }

    /// A second decoder on disk never changes a saved recipe.
    pub fn with_vae(mut self, vae: &str) -> Result<Self> {
        self.vae = STEP_VAES
            .into_iter()
            .find(|name| *name == vae)
            .context("Unknown ACE-Step VAE")?;
        Ok(self)
    }

    pub fn from_launch(launch: &serde_json::Value) -> Result<Option<Self>> {
        if launch["model"] != STEP_MODEL {
            return Ok(None);
        }
        let lm = launch["step_lm"].as_str().unwrap_or(DEFAULT_LM);
        let dit = launch["step_dit"].as_str().unwrap_or(DEFAULT_DIT);
        Self::new(lm, &[dit])?
            .with_vae(launch["step_vae"].as_str().unwrap_or(DEFAULT_VAE))
            .map(Some)
    }

    pub fn dits(self) -> Vec<&'static str> {
        STEP_DITS
            .into_iter()
            .zip(self.selected)
            .filter_map(|(id, on)| on.then_some(id))
            .collect()
    }

    fn contains(self, id: &str) -> bool {
        let decoder = if self.vae == "official" {
            "official-vae"
        } else {
            self.vae
        };
        id == "shared"
            || id == decoder
            || id == self.lm
            || STEP_DITS
                .iter()
                .zip(self.selected)
                .any(|(name, on)| on && *name == id)
    }

    pub fn installed(self, root: &Path) -> bool {
        Addons {
            step: Some(self),
            ..Default::default()
        }
        .files_present(root)
    }

    pub fn check(self, root: &Path) -> Result<()> {
        self.check_in(root, Profile::Step15.preferred())
    }

    pub fn check_in(self, root: &Path, profile: Profile) -> Result<()> {
        if !self.installed(root) || !profile.available() {
            bail!(
                "Prepare ACE-Step 1.5 with acemusic setup --model {STEP_MODEL} --step-lm {} --step-dit {} --step-vae {} --models \"{}\"",
                self.lm,
                self.dits().join(" --step-dit "),
                self.vae,
                root.display()
            );
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Default, Debug)]
pub struct Addons {
    pub step10: bool,
    pub yue2: bool,
    pub sheetsage2: bool,
    /// Encoder, tokenizer and Hissyfilter, with the BF16 language model the tokenizer adapts.
    pub audio_encoder: bool,
    pub step: Option<Step15>,
}

fn label(directory: &'static str) -> &'static str {
    if directory == "." { "lm" } else { directory }
}

impl Addons {
    fn components(self) -> impl Iterator<Item = &'static Component> {
        COMPONENTS.iter().filter(move |part| match part.id {
            "yue2" => self.yue2,
            "step10" => self.step10,
            "sheetsage2" => self.sheetsage2,
            "audio-encoder" => self.audio_encoder,
            id => self.step.is_some_and(|step| step.contains(id)),
        })
    }

    pub fn any(self) -> bool {
        self.step10 || self.yue2 || self.sheetsage2 || self.audio_encoder || self.step.is_some()
    }

    /// The folders as people read them. The BF16 language model's component is the models
    /// folder itself, because its files carry their `lm/` in the repository.
    pub fn folders(self) -> Vec<&'static str> {
        self.directories().into_iter().map(label).collect()
    }

    pub fn directories(self) -> Vec<&'static str> {
        let mut result = Vec::new();
        for part in self.components() {
            if !result.contains(&part.directory) {
                result.push(part.directory);
            }
        }
        result
    }

    pub fn bytes(self) -> u64 {
        self.components()
            .flat_map(|part| &part.files)
            .map(|file| file.size)
            .sum()
    }

    /// Keep the full selection for verification, but show only missing directories
    /// in Setup. Several repositories can contribute to the same directory.
    pub fn preview_by_directory(self, root: &Path) -> Vec<(&'static str, u64)> {
        let mut sizes = Vec::new();
        for directory in self.directories() {
            let remaining = self
                .components()
                .filter(|part| part.directory == directory)
                .map(|part| fetch::preview_bytes(&root.join(directory), &part.files))
                .sum();
            sizes.push((label(directory), remaining));
        }
        sizes
    }

    pub fn offer(self, root: &Path, folders: &mut Vec<&'static str>) -> (u64, u64) {
        folders.extend(self.folders());
        let remaining = self
            .components()
            .map(|part| fetch::remaining(&root.join(part.directory), &part.files))
            .sum();
        (self.bytes(), remaining)
    }

    /// On Apple silicon all three music models share Flash's environment.
    /// Service start prepares it once, before the engine's strict preflight.
    /// SheetSage still needs its own interpreter, even on Apple silicon.
    pub fn needs_install(self, root: &Path) -> bool {
        if !self.files_present(root) || (self.sheetsage2 && !sheet_ready(root)) {
            return true;
        }
        if Profile::shared_mlx() {
            return false;
        }
        self.step10 && !Profile::Step10.available()
            || self.yue2 && !Profile::Yue2.available()
            || self.step.is_some() && !Profile::Step15.available()
    }

    pub fn download(
        self,
        root: &Path,
        hf_token: Option<String>,
        cancel: &AtomicBool,
        progress: &mut dyn FnMut(&Progress),
    ) -> Result<()> {
        if !self.any() {
            return Ok(());
        }
        let mut hub = Hub::new(Source::HuggingFace, hf_token);
        for part in self.components() {
            hub.repository = part.repository.into();
            hub.revision = part.revision;
            fetch::download(
                &hub,
                &part.files,
                &root.join(part.directory),
                cancel,
                &mut |state| {
                    progress(&Progress {
                        file: format!("{}/{}", part.directory, state.file),
                        ..state.clone()
                    });
                },
            )
            .with_context(|| format!("Preparing {}", part.repository))?;
        }
        Ok(())
    }

    /// Verify the downloads before installing any code, even if sizes look correct.
    pub fn setup(
        self,
        root: &Path,
        hf_token: Option<String>,
        cancel: &AtomicBool,
        progress: &mut dyn FnMut(&Progress),
        mut log: impl FnMut(&str),
    ) -> Result<()> {
        self.download(root, hf_token, cancel, progress)?;
        if cancel.load(Ordering::Relaxed) {
            return Err(fetch::Cancelled.into());
        }
        let mut prepared = Vec::new();
        for (selected, profile) in [
            (self.yue2, Profile::Yue2),
            (self.step10, Profile::Step10),
            (self.step.is_some(), Profile::Step15),
        ] {
            if !selected || cancel.load(Ordering::Relaxed) {
                continue;
            }
            let profile = profile.preferred();
            if !prepared.contains(&profile) {
                profile.prepare_until(cancel, &mut log)?;
                prepared.push(profile);
            }
        }
        if self.sheetsage2 && !cancel.load(Ordering::Relaxed) {
            install_sheetsage2(root, cancel, &mut log)?;
        }
        if cancel.load(Ordering::Relaxed) {
            return Err(fetch::Cancelled.into());
        }
        Ok(())
    }

    pub(crate) fn files_present(self, root: &Path) -> bool {
        self.components().all(|part| part.present(root))
    }
}

pub fn check_step10(root: &Path) -> Result<()> {
    let selection = Addons {
        step10: true,
        ..Default::default()
    };
    if !selection.files_present(root)
        || !(Profile::Step10.preferred().available() || Profile::Step10.available())
    {
        bail!(
            "Prepare ACE-Step 1.0 with acemusic setup --model {STEP10_MODEL} --models \"{}\"",
            root.display()
        );
    }
    Ok(())
}

/// Fast preflight for Settings. Setup does the full hash verification.
pub fn check_yue2(models: &Path) -> Result<()> {
    let yue = Addons {
        yue2: true,
        ..Default::default()
    };
    if !yue.files_present(models)
        || !(Profile::Yue2.preferred().available() || Profile::Yue2.available())
    {
        bail!(
            "Install YuE2 first with acemusic setup --model yue2 --models \"{}\"",
            models.display()
        );
    }
    Ok(())
}

pub fn sheet_ready(models: &Path) -> bool {
    let sheet = Addons {
        sheetsage2: true,
        ..Default::default()
    };
    let root = models.join("sheetsage2");
    root.join("ready").is_file()
        && runtime::interpreter(&root.join(".venv")).is_file()
        && sheet.files_present(models)
}

fn install_sheetsage2(
    models: &Path,
    cancel: &AtomicBool,
    progress: &mut impl FnMut(&str),
) -> Result<()> {
    let root = models.join("sheetsage2");
    fs::create_dir_all(&root)?;
    let lock = fs::OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(false)
        .open(root.join("setup.lock"))?;
    fs2::FileExt::try_lock_exclusive(&lock).context("Another setup is already running")?;
    let venv = root.join(".venv");
    let python = runtime::interpreter(&venv);
    let check = "import torch, torchaudio, transformers, mir_eval, pretty_midi, soundfile";
    let probe = |progress: &mut _| {
        let mut cmd = Command::new(&python);
        runtime::isolate(&mut cmd);
        runtime::run(cmd.args(["-I", "-c", check]), progress)
    };
    let marker = root.join("ready");
    if marker.is_file() && python.is_file() && probe(progress).is_ok() {
        return Ok(());
    }
    let runtime_root = runtime::root();
    let uv = runtime::find_uv(&runtime_root, progress)?;
    if !python.is_file() {
        let mut create = Command::new(&uv);
        runtime::isolate(&mut create);
        runtime::configure_uv_cache(&mut create, &runtime_root);
        #[cfg(target_os = "macos")]
        crate::fetch::mac_proxy::installer(&mut create);
        create.args(["venv", "--no-project", "--python", "3.11"]);
        // PATH can contain Intel Homebrew even when the app is running natively.
        if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
            create.arg("--managed-python");
        }
        create.arg(&venv);
        runtime::python_mirror(&mut create, 0);
        runtime::run_until(&mut create, cancel, progress)?;
    }
    let mut pip = Command::new(&uv);
    runtime::isolate(&mut pip);
    runtime::configure_uv_cache(&mut pip, &runtime_root);
    #[cfg(target_os = "macos")]
    crate::fetch::mac_proxy::installer(&mut pip);
    pip.args(["pip", "install", "--python"]).arg(&python);
    // The service supplies lossless FLAC. SoundFile also works on machines
    // where the GUI process has no system FFmpeg on PATH.
    pip.arg("-r")
        .arg(root.join("SheetSage2/requirements.txt"))
        .arg("soundfile==0.13.1");
    if !cfg!(target_os = "macos") && std::env::var_os("UV_TORCH_BACKEND").is_none() {
        pip.args(["--torch-backend", "auto"]);
    }
    runtime::package_mirror(&mut pip);
    runtime::run_until(&mut pip, cancel, progress)?;
    probe(progress)?;
    fs::write(marker, "ready")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn step_recipes_share_one_lm_text_encoder_and_vae() {
        assert!(Step15::new("1B", &["sft"]).is_err());
        assert!(Step15::new("4B", &[]).is_err());
        assert!(Step15::new("4B", &["base"]).is_err());
        for lm in STEP_LMS {
            for mask in 1..16 {
                let mut requested: Vec<_> = STEP_DITS
                    .into_iter()
                    .enumerate()
                    .filter_map(|(i, dit)| (mask & (1 << i) != 0).then_some(dit))
                    .collect();
                let expected = requested.clone();
                requested.push(requested[0]);
                let step = Step15::new(lm, &requested).unwrap();
                assert_eq!(step.dits(), expected);
                let addons = Addons {
                    step: Some(step),
                    ..Default::default()
                };
                assert_eq!(addons.components().count(), 3 + expected.len());
                let mut paths = std::collections::HashSet::new();
                for part in addons.components() {
                    assert!(part.directory.starts_with("step15"));
                    assert_eq!(part.revision.len(), 40);
                    for file in &part.files {
                        assert!(paths.insert(Path::new(part.directory).join(&file.path)));
                        assert!(file.sha256.is_some() || file.git_oid.is_some());
                    }
                }
            }
        }
    }

    // This fixture only needs sparse file metadata, never hashes or weights.
    #[cfg(unix)]
    #[test]
    fn the_selected_vae_must_be_present_even_when_the_other_one_is_installed() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let step = Step15::new("4B", &["xl-sft"]).unwrap();
        let selection = Addons {
            step: Some(step),
            ..Default::default()
        };
        let stage = |part: &Component| {
            for file in &part.files {
                let path = root.join(part.directory).join(&file.path);
                fs::create_dir_all(path.parent().unwrap()).unwrap();
                fs::File::create(path).unwrap().set_len(file.size).unwrap();
            }
        };
        let community = step.with_vae("scragvae").unwrap();
        assert!(step.with_vae("invalid").is_err());
        for part in selection.components() {
            assert_ne!(part.id, "scragvae");
            stage(part);
        }
        assert!(step.installed(&root));
        assert!(!community.installed(&root));
        stage(
            COMPONENTS
                .iter()
                .find(|part| part.id == "scragvae")
                .unwrap(),
        );
        assert!(step.installed(&root) && community.installed(&root));
        fs::remove_dir_all(root.join("step15/vae")).unwrap();
        assert!(!step.installed(&root));
        assert!(community.installed(&root));
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn inspecting_reused_weights_does_not_require_installed_runtimes() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        // Use the original Step VAE and no SheetSage venv, as on a fresh install.
        for part in COMPONENTS.iter().filter(|part| {
            matches!(
                part.id,
                "official-vae" | "shared" | "4B" | "xl-sft" | "step10" | "yue2" | "sheetsage2"
            )
        }) {
            for file in &part.files {
                let path = root.join(part.directory).join(&file.path);
                fs::create_dir_all(path.parent().unwrap()).unwrap();
                fs::File::create(path).unwrap().set_len(file.size).unwrap();
            }
        }
        let scan = crate::models::inspect(&root, None);
        assert!(scan.weights.step10 && scan.weights.yue2 && scan.weights.sheetsage2);
        assert_eq!(scan.weights.step15, vec![("4B", "xl-sft", "official")]);
        assert!(!scan.sheetsage2);
        if Profile::shared_mlx() {
            let music = Addons {
                step10: true,
                yue2: true,
                step: Some(Step15::new("4B", &["xl-sft"]).unwrap()),
                ..Default::default()
            };
            assert!(scan.step10 && scan.yue2 && scan.step15 == scan.weights.step15);
            assert!(!music.needs_install(&root));
            assert!(
                Addons {
                    sheetsage2: true,
                    ..music
                }
                .needs_install(&root)
            );
        }
        // A truncated checkpoint must still show as missing.
        fs::File::create(root.join("yue2/vae/model.safetensors")).unwrap();
        let scan = crate::models::inspect(&root, None);
        assert!(!scan.weights.yue2 && !scan.yue2);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn inventory_pins_all_four_repositories() {
        let selection = Addons {
            yue2: true,
            sheetsage2: true,
            ..Default::default()
        };
        assert_eq!(selection.components().count(), 4);
        for part in selection.components() {
            assert_eq!(part.revision.len(), 40);
            assert!(part.files.iter().any(|f| f.path == "model.safetensors"));
            for file in &part.files {
                assert!(
                    file.sha256.as_ref().is_some_and(|s| s.len() == 64)
                        || file.git_oid.as_ref().is_some_and(|s| s.len() == 40)
                );
            }
        }
    }
}
