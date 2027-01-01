//! Prepare an application-owned Python environment using uv, shared by both clients.
//!
//! Setup never starts models. Environments are keyed by the bundled source revision:
//! an upgrade cannot replace packages underneath a running inference process.
use crate::{fetch::Cancelled, mirrors};
use anyhow::{Context, Result, bail};
use flate2::read::GzDecoder;
use fs2::FileExt;
use std::{
    env, fs,
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::Duration,
};

const ARCHIVE: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/runtime.tar.gz"));
const REVISION: &str = env!("ACEMUSIC_RUNTIME_REVISION");
// Setup installs with `uv sync --frozen`. A uv older than the one that wrote uv.lock reads
// its format revision as stale and stops every installation: uv 0.12.22 and later write
// revision 5, which uv.lock has. CI checks uv.lock with this version (desktop.yml, `lock`).
const UV_VERSION: &str = "0.13.12";

/// Installation location shared by the GUI and terminal, independent of cwd/Conda.
pub fn root() -> PathBuf {
    chosen_root().unwrap_or_else(usual_root)
}

/// The folder named for this process; Setup cannot change it.
pub fn fixed_root() -> Option<PathBuf> {
    let path = env::var_os("ACEMUSIC_RUNTIME_DIR").filter(|path| !path.is_empty())?;
    Some(std::path::absolute(&path).unwrap_or_else(|_| PathBuf::from(path)))
}

/// The user's own choice, for this process or in Setup.
fn chosen_root() -> Option<PathBuf> {
    fixed_root().or_else(|| Some(PathBuf::from(crate::settings::read()["runtime"].as_str()?)))
}

/// The folder made for the environments in one that holds other things.
const RUNTIME_FOLDER: &str = "acemusic-runtime";
/// The longest folder the packages were tried in on Windows: their own paths are long, and
/// together they may have 259 characters.
const LONGEST_ROOT: usize = 60;

/// Keep the environments in `folder` from now on, and say which folder that is. What was
/// installed before stays where it is; the next setup installs into the new folder.
pub fn choose_root(folder: &Path) -> Result<PathBuf> {
    let usual = usual_root();
    let folder = own_folder(&std::path::absolute(folder)?, &usual);
    let name = folder.to_str().context("Folder name is not Unicode")?;
    if cfg!(windows) && name.chars().count() > LONGEST_ROOT {
        bail!("This path is too long for Python packages: {name}");
    }
    if !writable(&folder) {
        bail!("ACE Music cannot write to {name}");
    }
    let saved = (folder != usual).then_some(name);
    crate::settings::merge(&serde_json::json!({ "runtime": saved }))?;
    Ok(folder)
}

fn own_folder(folder: &Path, usual: &Path) -> PathBuf {
    let ours = folder == usual || holds_environments(folder);
    let empty = || fs::read_dir(folder).is_ok_and(|mut files| files.next().is_none());
    // A drive itself has no name.
    if ours || (folder.file_name().is_some() && empty()) {
        return folder.to_owned();
    }
    folder.join(RUNTIME_FOLDER)
}

/// Whether environments were installed in `folder`.
pub fn holds_environments(folder: &Path) -> bool {
    folder.join("setup.lock").is_file()
}

fn usual_root() -> PathBuf {
    let home = env::var_os("HOME")
        .or_else(|| env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    let data = if cfg!(windows) {
        env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join("AppData/Local"))
    } else if cfg!(target_os = "macos") {
        home.join("Library/Application Support")
    } else {
        env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".local/share"))
    };
    data.join("acemusic/runtime")
}

fn environment(root: &Path, revision: &str) -> PathBuf {
    root.join(revision).join("venv")
}

/// The interpreter of a virtual environment or a conda environment.
///
/// A venv keeps its interpreter in `bin/` or `Scripts/`. Conda puts the base interpreter at
/// the root of the environment on Windows and in `bin/` elsewhere; it does not use
/// `Scripts/python.exe` for the one it activates, so the layout has to be probed rather
/// than assumed.
pub fn environment_python(environment: &Path) -> Option<PathBuf> {
    let candidates = if cfg!(windows) {
        ["Scripts/python.exe", "python.exe"]
    } else {
        ["bin/python", "python"]
    };
    candidates
        .iter()
        .map(|relative| environment.join(relative))
        .find(|python| python.is_file())
}

pub(crate) fn interpreter(environment: &Path) -> PathBuf {
    environment.join(if cfg!(windows) {
        "Scripts/python.exe"
    } else {
        "bin/python"
    })
}

fn ready_at(root: &Path) -> Option<PathBuf> {
    ready_named(root, REVISION)
}

fn ready_named(root: &Path, name: &str) -> Option<PathBuf> {
    let revision = root.join(name);
    let (python, marker) = if let Ok(stored) = fs::read_to_string(revision.join("active")) {
        let directory = revision.join(uuid::Uuid::parse_str(&stored).ok()?.to_string());
        (
            interpreter(&directory.join("venv")),
            directory.join("ready"),
        )
    } else {
        (
            interpreter(&environment(root, name)),
            revision.join("ready"),
        )
    };
    (python.is_file()
        && fs::read_to_string(&marker).ok().as_deref() == Some(REVISION)
        && shared_packages(marker.parent()?).is_none_or(|packages| packages.is_dir()))
    .then_some(python)
}

/// Names the packages of an earlier version's environment that this one uses.
const SHARED: &str = "shared-packages";

fn shared_packages(directory: &Path) -> Option<PathBuf> {
    let stored = fs::read_to_string(directory.join(SHARED)).ok()?;
    Some(PathBuf::from(stored.trim()))
}

/// `uv.lock` or `pyproject.toml` without the version of ACE Music itself, which every
/// release changes while the packages it needs mostly stay the same.
fn without_own_version(text: &str) -> String {
    let mut own = false;
    let mut kept = String::new();
    for line in text.lines() {
        if line.starts_with('[') {
            own = line == "[project]";
        } else if line.starts_with("name = ") {
            own |= line == "name = \"acemusic\"";
        }
        if !(own && line.starts_with("version = ")) {
            kept.push_str(line);
            kept.push('\n');
        }
    }
    kept
}

/// Installed environments of earlier versions that need exactly the packages `project`
/// needs, the newest first: each with the folder of its `ready` marker.
fn earlier_environments(base: &Path, own: &Path, project: &Path) -> Vec<(PathBuf, PathBuf)> {
    let needs = |project: &Path| -> Option<[String; 2]> {
        let read = |name| fs::read_to_string(project.join(name)).ok();
        Some([
            without_own_version(&read("uv.lock")?),
            without_own_version(&read("pyproject.toml")?),
        ])
    };
    let Some(wanted) = needs(project) else {
        return Vec::new();
    };
    let mut found = Vec::new();
    for entry in fs::read_dir(base).into_iter().flatten().flatten() {
        let revision = entry.path();
        if revision == own || needs(&revision.join("project")).as_ref() != Some(&wanted) {
            continue;
        }
        let directory = match fs::read_to_string(revision.join("active")) {
            Ok(id) => match uuid::Uuid::parse_str(&id) {
                Ok(id) => revision.join(id.to_string()),
                Err(_) => continue,
            },
            Err(_) => revision,
        };
        let marker = directory.join("ready");
        let name = entry.file_name().to_string_lossy().into_owned();
        // The marker holds the whole revision; the folder's name can be its beginning.
        if !fs::read_to_string(&marker).is_ok_and(|ready| ready.starts_with(&name)) {
            continue;
        }
        let python = interpreter(&directory.join("venv"));
        if python.is_file() {
            let time = marker.metadata().and_then(|meta| meta.modified()).ok();
            found.push((time, python, directory));
        }
    }
    found.sort_by_key(|one| std::cmp::Reverse(one.0));
    found
        .into_iter()
        .map(|(_, python, directory)| (python, directory))
        .collect()
}

/// Where an environment keeps its packages.
fn packages_of(python: &Path) -> Result<PathBuf> {
    let mut ask = Command::new(python);
    isolate(&mut ask);
    quiet_console(&mut ask);
    let output = ask
        .args([
            "-I",
            "-c",
            "import sysconfig; print(sysconfig.get_path('purelib'))",
        ])
        .stdin(Stdio::null())
        .output()?;
    let folder = PathBuf::from(String::from_utf8_lossy(&output.stdout).trim());
    if !output.status.success() || !folder.is_dir() {
        bail!("{} does not name its packages", python.display());
    }
    Ok(folder)
}

fn copy_sources(from: &Path, to: &Path, name: &str, record: &mut String) -> Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let file = entry.file_name();
        let name = format!("{name}/{}", file.to_string_lossy());
        if entry.file_type()?.is_dir() {
            copy_sources(&entry.path(), &to.join(&file), &name, record)?;
        } else {
            fs::copy(entry.path(), to.join(&file))?;
            record.push_str(&format!("{name},,\n"));
        }
    }
    Ok(())
}

/// After an update that needs the same packages, use those that are installed: a new, small
/// environment holds only this version's own code and finds everything else in the earlier
/// one. That one is not changed, so a service still running from it goes on undisturbed.
fn share_packages(
    uv: &Path,
    root: &Path,
    earlier: &Path,
    earlier_directory: &Path,
    project: &Path,
    directory: &Path,
    extras: &[&str],
) -> Result<PathBuf> {
    // Go to the packages themselves rather than through every version in between.
    let packages = match shared_packages(earlier_directory) {
        Some(packages) if packages.is_dir() => packages,
        Some(_) => bail!("The packages of the earlier version are gone"),
        None => packages_of(earlier)?,
    };
    let venv = directory.join("venv");
    let mut create = Command::new(uv);
    isolate(&mut create);
    managed_python(&mut create);
    configure_uv_cache(&mut create, root);
    quiet_console(&mut create);
    let output = create
        .args(["venv", "--clear", "--no-project", "--offline", "--python"])
        .arg(earlier)
        .arg(&venv)
        .stdin(Stdio::null())
        .output()?;
    if !output.status.success() {
        bail!("{}", String::from_utf8_lossy(&output.stderr).trim());
    }
    let python = interpreter(&venv);
    let own = packages_of(&python)?;
    let version = env!("CARGO_PKG_VERSION");
    let info = format!("acemusic-{version}.dist-info");
    let mut record = String::new();
    copy_sources(
        &project.join("acemusic"),
        &own.join("acemusic"),
        "acemusic",
        &mut record,
    )?;
    fs::create_dir_all(own.join(&info))?;
    fs::write(
        own.join(&info).join("METADATA"),
        format!("Metadata-Version: 2.1\nName: acemusic\nVersion: {version}\n"),
    )?;
    fs::write(own.join(&info).join("INSTALLER"), "acemusic\n")?;
    record.push_str(&format!(
        "{info}/METADATA,,\n{info}/INSTALLER,,\n{info}/RECORD,,\n"
    ));
    fs::write(own.join(&info).join("RECORD"), record)?;
    // addsitedir also reads the .pth files there. Its folder comes after this environment's
    // own, so this version's code is found first.
    fs::write(
        own.join("acemusic-shared.pth"),
        format!(
            "import site; site.addsitedir({})\n",
            serde_json::to_string(packages.to_str().context("Folder name is not Unicode")?)?
        ),
    )?;
    validate_python(&python, directory, extras)?;
    fs::write(
        directory.join(SHARED),
        packages.to_string_lossy().as_bytes(),
    )?;
    Ok(python)
}

pub fn ready_python() -> Option<PathBuf> {
    ready_at(&root())
}

/// The source checkout containing `cwd`, if any.
///
/// A folder that merely contains an `acemusic` directory is not a checkout: the
/// installed program creates data folders of that name, and treating one as a
/// checkout let an unrelated activated environment (a conda base, say) stand in
/// for the managed runtime. The engine module and the project file together are
/// what a real checkout has.
fn checkout_root_from(cwd: &Path) -> Option<PathBuf> {
    cwd.ancestors()
        .find(|p| p.join("acemusic/engine.py").is_file() && p.join("pyproject.toml").is_file())
        .map(Path::to_path_buf)
}

fn checkout_root() -> Option<PathBuf> {
    checkout_root_from(&env::current_dir().ok()?)
}

/// The environment kept beside the checkout. A checkout runs its own code, so its
/// own environment comes before a managed runtime that holds an installed
/// snapshot of that code.
fn checkout_venv_python() -> Option<PathBuf> {
    environment_python(&checkout_root()?.join(".venv"))
}

/// The interpreter the user activated in a shell inside the checkout.
///
/// Installers disagree on the variable they set (`VIRTUAL_ENV` for venv and uv,
/// `CONDA_PREFIX` for conda, which sets neither of the others), so all of them
/// are read. Without this a conda session looked like "no environment at all"
/// and every command started a full uv download. But an activated environment is
/// only a guess about intent - a conda base has no `acemusic` package - so it
/// ranks below a ready managed runtime; `ACEMUSIC_PYTHON` remains the explicit
/// way to choose a developer environment over the managed one.
fn activated_checkout_python() -> Option<PathBuf> {
    checkout_root()?;
    for variable in ["VIRTUAL_ENV", "CONDA_PREFIX"] {
        if let Some(prefix) = env::var_os(variable)
            && let Some(python) = environment_python(Path::new(&prefix))
        {
            return Some(python);
        }
    }
    None
}

fn choose_python(
    checkout_venv: Option<PathBuf>,
    ready: Option<PathBuf>,
    activated: Option<PathBuf>,
) -> Option<PathBuf> {
    checkout_venv.or(ready).or(activated)
}

/// The interpreter a launch should use when `ACEMUSIC_PYTHON` does not name one:
/// the checkout's own environment, then the ready managed runtime, then an
/// environment activated inside the checkout.
pub fn preferred_python() -> Option<PathBuf> {
    choose_python(
        checkout_venv_python(),
        ready_python(),
        activated_checkout_python(),
    )
}

/// A profile selects packages, never weights. XL, Turbo and SFT use the
/// same environment, and so do vLLM and the Transformers it falls back to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Profile {
    /// Same installation as Flash on Apple silicon, with explicit package checks.
    Mlx,
    Flash,
    AudioCpp,
    Yue2,
    Step10,
    Step15,
}

/// Resolve directory aliases, but preserve the venv identity at the last symlink.
pub fn same_interpreter(a: &Path, b: &Path) -> bool {
    fn identity(path: &Path) -> Option<PathBuf> {
        Some(path.parent()?.canonicalize().ok()?.join(path.file_name()?))
    }
    a == b || identity(a).zip(identity(b)).is_some_and(|(a, b)| a == b)
}

fn external_python() -> Option<PathBuf> {
    env::var_os("ACEMUSIC_PYTHON")
        .map(PathBuf::from)
        .or_else(checkout_venv_python)
}

/// A wheel-installed CLI may have an interpreter beside it, but a native
/// archive in ~/.local/bin may also sit next to an unrelated Python.
/// Probe only this implicit candidate; explicit developer interpreters retain
/// their existing semantics.
fn wheel_python_at(executable: &Path) -> Option<PathBuf> {
    let python = environment_python(executable.parent()?)?;
    let mut check = Command::new(&python);
    isolate(&mut check);
    quiet_console(&mut check);
    // Do not import the engine or initialize an accelerator to discover a wheel.
    let code = "from importlib.util import find_spec\n\
                from importlib.metadata import version\n\
                import sys\n\
                sys.exit(0 if find_spec('acemusic.engine') is not None and \
                version('acemusic') == sys.argv[1] else 1)";
    check
        .args(["-I", "-c", code, env!("CARGO_PKG_VERSION")])
        .output()
        .ok()
        .filter(|output| output.status.success())
        .map(|_| python)
}

fn wheel_python() -> Option<PathBuf> {
    let exe = fs::canonicalize(env::current_exe().ok()?).ok()?;
    wheel_python_at(&exe)
}

impl Profile {
    /// Flash and all optional generators use one native environment on Apple silicon.
    pub fn shared_mlx() -> bool {
        if !cfg!(all(target_os = "macos", target_arch = "aarch64")) {
            return false;
        }
        // The service can create or repair a managed installation. For an
        // existing external interpreter, probe the same one a launch would use.
        let profile = Self::Mlx;
        profile.python().is_none_or(|python| {
            profile.managed().as_ref() == Some(&python) || profile.has_packages(&python)
        })
    }

    pub fn preferred(self) -> Self {
        if matches!(self, Self::Yue2 | Self::Step10 | Self::Step15) && Self::shared_mlx() {
            return Self::Mlx;
        }
        self
    }

    fn name(self) -> &'static str {
        match self {
            Self::Mlx => "mlx",
            Self::Flash => "flash",
            Self::AudioCpp => "audiocpp",
            Self::Yue2 => "yue2",
            Self::Step10 => "step10",
            Self::Step15 => "step15",
        }
    }

    /// Directory name of one bundled source revision. The ready file still stores
    /// the full hash, so an upgrade does not reuse another revision's environment.
    ///
    /// Windows profile folders live under `%LOCALAPPDATA%`. The full source hash
    /// makes setuptools' in-tree build exceed the 248-character directory limit
    /// (issue #241). Twelve hex digits still name the revision. Flash and MLX keep
    /// the full hash so an installation that already works is left where it is.
    fn revision_dir(self) -> &'static str {
        if cfg!(windows) && !matches!(self, Self::Flash | Self::Mlx) {
            &REVISION[..12]
        } else {
            REVISION
        }
    }

    fn base(self, root: &Path) -> PathBuf {
        // Preserve existing Flash installations and the shared Python and uv cache.
        if matches!(self, Self::Flash | Self::Mlx) {
            return root.to_owned();
        }
        static PLATFORM: std::sync::LazyLock<String> = std::sync::LazyLock::new(|| {
            let os = env::consts::OS;
            let arch = env::consts::ARCH;
            let rocm = os == "linux"
                && rocm_setup(os, crate::hardware::detect().gpu().map(|gpu| gpu.vendor));
            let build = if rocm {
                "rocm"
            } else if os == "macos" {
                "metal"
            } else {
                "cuda"
            };
            let version = if rocm { ROCM_PYTHON } else { MANAGED_PYTHON };
            // The long form (`windows-x86_64-cuda-py3.13`) plus the source hash
            // pushes a profile build past the Windows directory limit. The build
            // flavor is enough: a Python bump changes the source hash.
            if cfg!(windows) {
                return build.to_string();
            }
            format!("{os}-{arch}-{build}-py{version}")
        });
        root.join("profiles")
            .join(PLATFORM.as_str())
            .join(self.name())
    }

    fn managed(self) -> Option<PathBuf> {
        self.managed_at(&root())
    }

    fn managed_at(self, root: &Path) -> Option<PathBuf> {
        ready_named(&self.base(root), self.revision_dir())
    }

    /// Only consider an explicitly selected interpreter or a verified installation.
    /// An arbitrary python on PATH must not make an optional model appear ready.
    pub fn python(self) -> Option<PathBuf> {
        choose_python(
            external_python(),
            self.managed(),
            activated_checkout_python(),
        )
        .or_else(|| wheel_python().filter(|python| self.has_packages(python)))
    }

    pub fn available(self) -> bool {
        self.python()
            .is_some_and(|python| self.has_packages(&python))
    }

    /// What its models cannot run without.
    fn extras(self) -> &'static [&'static str] {
        match self {
            Self::Mlx => &["mlx"],
            Self::Yue2 => &["yue2"],
            Self::Step10 => &["step15", "step10"],
            Self::Step15 => &["step15"],
            // Flash uses the platform defaults resolved during installation.
            Self::Flash => &[],
            Self::AudioCpp => &["audiocpp"],
        }
    }

    pub(crate) fn has_packages(self, python: &Path) -> bool {
        if self == Self::Flash {
            return true;
        }
        let mut check = Command::new(python);
        quiet_console(&mut check);
        if self.managed().as_deref() == Some(python) {
            isolate(&mut check);
            check.arg("-I");
        }
        // Check the same backend modules as a fresh install, without importing
        // a framework, initializing Metal or loading the model.
        let code = backend_check(self.extras());
        check
            .args(["-c", &code])
            .output()
            .is_ok_and(|out| out.status.success())
    }

    pub fn prepare(self, progress: impl FnMut(&str)) -> Result<PathBuf> {
        self.prepare_until(&AtomicBool::new(false), progress)
    }

    /// As `prepare`, until `cancel` is set. What arrived is kept for the next time.
    pub fn prepare_until(
        self,
        cancel: &AtomicBool,
        mut progress: impl FnMut(&str),
    ) -> Result<PathBuf> {
        if let Some(python) = self.python() {
            if self.has_packages(&python) {
                return Ok(python);
            }
            if external_python().is_some() || self.managed().is_none() {
                bail!(
                    "Missing {} dependencies in {}. Install the matching extras in your environment or use the managed runtime.",
                    self.name(),
                    python.display()
                );
            }
        }
        progress(&format!("Preparing the {} environment…", self.name()));
        ensure_profile(self, cancel, progress)
    }

    pub fn command(self) -> Command {
        let interpreter = self
            .python()
            .unwrap_or_else(|| PathBuf::from(if cfg!(windows) { "python" } else { "python3" }));
        let mut command = Command::new(&interpreter);
        quiet_console(&mut command);
        if self.managed().as_ref() == Some(&interpreter) {
            isolate(&mut command);
            // The executor starts its own worker interpreters with -m. Keep
            // checkout files out of those imports as well.
            command.env("PYTHONSAFEPATH", "1").arg("-I");
        }
        command
    }
}

/// Resolve the same environment for a direct serve, a background launch and
/// a settings restart. Never export a managed path as ACEMUSIC_PYTHON, which
/// would pin subsequent restarts to the original model.
#[derive(Debug, PartialEq, Eq)]
pub struct Launch {
    pub executor: Profile,
}

/// Explicit native selections override a remembered audio.cpp recipe.
pub fn uses_audiocpp(options: &serde_json::Value, saved: &serde_json::Value) -> bool {
    options["audiocpp"].is_string()
        || (saved["model"] == "audiocpp"
            && [
                "model",
                "commands",
                "step-lm",
                "step-dit",
                "step-vae",
                "backend",
                "lm-backend",
            ]
            .iter()
            .all(|name| options[*name].is_null()))
}

/// The ACE Music API makes the songs: asked for, or saved and not overridden.
pub fn uses_api(options: &serde_json::Value, saved: &serde_json::Value) -> bool {
    use crate::addons::API_MODEL;
    options["model"] == API_MODEL
        || (saved["model"] == API_MODEL
            && [
                "model",
                "audiocpp",
                "commands",
                "step-lm",
                "step-dit",
                "step-vae",
                "backend",
                "lm-backend",
            ]
            .iter()
            .all(|name| options[*name].is_null()))
}

impl Launch {
    pub fn resolve(options: &serde_json::Value, saved: &serde_json::Value) -> Self {
        if uses_api(options, saved) {
            // It loads nothing, so any environment will do; where there is none, the light
            // one without PyTorch is prepared, also on a computer without a GPU.
            let executor = if Profile::Flash.python().is_some() {
                Profile::Flash
            } else {
                Profile::AudioCpp
            };
            return Self { executor };
        }
        if uses_audiocpp(options, saved) {
            return Self {
                executor: Profile::AudioCpp,
            };
        }
        let flash = options["commands"].is_string();
        let step = options["step-lm"].is_string()
            || options["step-dit"].is_string()
            || options["step-vae"].is_string();
        let model = options["model"].as_str().unwrap_or_else(|| {
            if step {
                crate::addons::STEP_MODEL
            } else if flash {
                "flash"
            } else {
                saved["model"].as_str().unwrap_or("flash")
            }
        });
        let profile = match model {
            crate::addons::STEP_MODEL => Profile::Step15,
            "yue2" => Profile::Yue2,
            crate::addons::STEP10_MODEL => Profile::Step10,
            _ => Profile::Flash,
        };
        let force_torch = options["backend"].as_str().is_some_and(|v| v != "mlx")
            || options["audio-device"].is_string()
            || (profile != Profile::Flash
                && (options["lm-device"].is_string()
                    || options["lm-backend"].as_str().is_some_and(|v| v != "mlx")));
        let executor = if force_torch {
            profile
        } else {
            profile.preferred()
        };
        Self { executor }
    }

    pub fn prepare(&self, progress: impl FnMut(&str)) -> Result<()> {
        self.executor.prepare(progress)?;
        Ok(())
    }
}

/// Do not inherit Python import overrides from a caller's shell or notebook.
pub fn isolate(command: &mut Command) {
    host_environment(command);
    for key in ["PYTHONHOME", "PYTHONPATH", "VIRTUAL_ENV", "CONDA_PREFIX"] {
        command.env_remove(key);
    }
    command.env("PYTHONNOUSERSITE", "1").env("PYTHONUTF8", "1");
}

/// Prepare a uv command that passes `--managed-python`. uv reads `UV_PYTHON_PREFERENCE` as
/// `--python-preference` and refuses the two together, whatever the preference's value, so a
/// user who sets it in their shell would see every setup stop. `--managed-python` already
/// says which interpreters to use, so the preference is dropped for this command only.
fn managed_python(command: &mut Command) {
    command.env_remove("UV_PYTHON_PREFERENCE");
}

/// The folder uv keeps its downloads in when nothing else is said.
fn usual_uv_cache() -> Option<PathBuf> {
    let set = |name| env::var_os(name).filter(|value| !value.is_empty());
    if cfg!(windows) {
        return Some(PathBuf::from(set("LOCALAPPDATA")?).join("uv").join("cache"));
    }
    set("XDG_CACHE_HOME")
        .map(PathBuf::from)
        .or_else(|| Some(PathBuf::from(set("HOME")?).join(".cache")))
        .map(|cache| cache.join("uv"))
}

/// Whether files can be written in `folder`. On Windows a link whose target is gone can be
/// neither opened nor created (error 183), and uv stops there.
fn writable(folder: &Path) -> bool {
    let probe = folder.join(format!(".acemusic-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(folder).is_ok() && fs::write(&probe, "").is_ok() && {
        let _ = fs::remove_file(&probe);
        true
    }
}

/// The cache uv is told to use, or nothing for its usual one. The usual one stays wherever it
/// works: what earlier versions downloaded is in it. A runtime folder the user chose, often
/// on another drive, keeps its downloads too.
fn uv_cache_dir(root: &Path, chosen: bool, moved: bool, usual: Option<&Path>) -> Option<PathBuf> {
    (!chosen && (moved || !usual.is_some_and(writable))).then(|| root.join("cache"))
}

pub(crate) fn configure_uv_cache(command: &mut Command, root: &Path) {
    let set = |name| env::var_os(name).is_some_and(|value| !value.is_empty());
    if let Some(cache) = uv_cache_dir(
        root,
        set("UV_CACHE_DIR"),
        chosen_root().is_some(),
        usual_uv_cache().as_deref(),
    ) {
        command.env("UV_CACHE_DIR", cache);
    }
}

/// Child console windows are not useful inside a desktop setup screen on Windows.
/// Children also get the system's environment rather than the AppImage's.
pub fn quiet_console(command: &mut Command) {
    host_environment(command);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
}

/// Variables the AppImage runtime sets to describe itself.
const APPIMAGE_VARIABLES: [&str; 4] = ["APPDIR", "APPIMAGE", "ARGV0", "OWD"];

/// Start a system program with the system's environment when this program runs from an
/// AppImage, or was started from one.
///
/// The AppImage's start script points `LD_LIBRARY_PATH`, `PATH`, `XDG_DATA_DIRS`, the GTK,
/// GIO and GStreamer module paths and similar variables into its mounted folder, so the
/// bundled libraries are found first. Programs started from here (uv, its installer's curl,
/// Python, the service and its workers) would load those libraries instead of their own and
/// fail, for example curl with an older bundled libnghttp2. Every entry inside the mount is
/// dropped; what the variables held before stays. So is every entry inside the mount of
/// another AppImage: an updated app inherits the folder of the version that restarted it, and
/// a terminal or launcher that is an AppImage itself passes its own on.
pub fn host_environment(command: &mut Command) {
    if !cfg!(target_os = "linux") {
        return;
    }
    let appdir = env::var("APPDIR").unwrap_or_default();
    let variables = env::vars_os()
        .filter_map(|(key, value)| Some((key.into_string().ok()?, value.into_string().ok()?)));
    for (key, value) in outside_appimage(&appdir, variables) {
        match value {
            Some(value) => command.env(key, value),
            None => command.env_remove(key),
        };
    }
}

/// The changes `host_environment` makes: a new value, or `None` to remove the variable.
fn outside_appimage(
    appdir: &str,
    variables: impl IntoIterator<Item = (String, String)>,
) -> Vec<(String, Option<String>)> {
    let appdir = appdir.trim_end_matches('/');
    let inside = |entry: &str| {
        // The AppImage runtime mounts an image at `.mount_` and a few letters of its name.
        entry.split('/').any(|part| part.starts_with(".mount_"))
            || !appdir.is_empty()
                && entry
                    .strip_prefix(appdir)
                    .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
    };
    let mut changes = Vec::new();
    for (key, value) in variables {
        if APPIMAGE_VARIABLES.contains(&key.as_str()) {
            if !appdir.is_empty() {
                changes.push((key, None));
            }
            continue;
        }
        if !value.split(':').any(inside) {
            continue;
        }
        // An empty entry is one the start script made when the variable was unset before.
        let kept: Vec<&str> = value
            .split(':')
            .filter(|entry| !entry.is_empty() && !inside(entry))
            .collect();
        changes.push((key, Some(kept.join(":")).filter(|value| !value.is_empty())));
    }
    changes
}

/// How much of a failed command's output is kept for the page and the log.
const KEPT_LINES: usize = 200;

/// A setup command that ran and reported a failure, with the last lines it printed. The
/// command line has shown them already; the desktop page shows them from here.
#[derive(Debug)]
pub struct CommandFailed {
    pub status: String,
    pub output: Vec<String>,
}

impl std::fmt::Display for CommandFailed {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "Command failed ({}). See the output above; retry after fixing the reported error.",
            self.status
        )
    }
}

impl std::error::Error for CommandFailed {}

/// What a program writes, line by line to its end. A line need not be UTF-8: on Windows paths and
/// messages can come in the code page of the system. Stopping there would close the pipe, and
/// programs end when they cannot write.
pub fn lines(output: impl std::io::Read) -> impl Iterator<Item = String> {
    BufReader::new(output)
        .split(b'\n')
        .map_while(std::io::Result::ok)
        .map(|line| String::from_utf8_lossy(&line).trim_end_matches('\r').into())
}

/// Stream both pipes while the child runs, so dependency downloads cannot deadlock
/// behind a full stderr buffer and the desktop can show the same output as the CLI.
pub fn run(command: &mut Command, progress: &mut impl FnMut(&str)) -> Result<()> {
    run_until(command, &AtomicBool::new(false), progress)
}

/// As `run`, and the program is ended when `cancel` is set.
pub fn run_until(
    command: &mut Command,
    cancel: &AtomicBool,
    progress: &mut impl FnMut(&str),
) -> Result<()> {
    quiet_console(command);
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .with_context(|| command.get_program().to_string_lossy().into_owned())
        .context("Could not start the requested program")?;
    let (sender, receiver) = mpsc::channel();
    let readers: Vec<Box<dyn std::io::Read + Send>> = vec![
        Box::new(child.stdout.take().context("Missing setup stdout")?),
        Box::new(child.stderr.take().context("Missing setup stderr")?),
    ];
    for reader in readers {
        let sender = sender.clone();
        thread::spawn(move || {
            for line in lines(reader) {
                let _ = sender.send(line);
            }
        });
    }
    drop(sender);
    let mut output = std::collections::VecDeque::new();
    loop {
        if cancel.load(Ordering::Relaxed) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(Cancelled.into());
        }
        let line = match receiver.recv_timeout(Duration::from_millis(100)) {
            Ok(line) => line,
            Err(mpsc::RecvTimeoutError::Timeout) => continue,
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        };
        progress(&line);
        if output.len() == KEPT_LINES {
            output.pop_front();
        }
        output.push_back(line);
    }
    let status = child.wait()?;
    if !status.success() {
        return Err(CommandFailed {
            status: status.to_string(),
            output: output.into(),
        }
        .into());
    }
    Ok(())
}

fn uv_compatible(program: &Path) -> bool {
    let mut command = Command::new(program);
    quiet_console(&mut command);
    let Ok(output) = command.arg("--version").output() else {
        return false;
    };
    if !output.status.success() {
        return false;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let Some(version) = text
        .strip_prefix("uv ")
        .and_then(|s| s.split_whitespace().next())
    else {
        return false;
    };
    at_least(version, UV_VERSION)
}

/// Whether a uv version ("0.13.12") is the minimum one or newer.
fn at_least(version: &str, minimum: &str) -> bool {
    let parts = |text: &str| -> Vec<u32> {
        text.split('.')
            .take(3)
            .filter_map(|s| s.parse().ok())
            .collect()
    };
    let (version, minimum) = (parts(version), parts(minimum));
    version.len() == 3 && version >= minimum
}

pub(crate) fn find_uv(root: &Path, progress: &mut impl FnMut(&str)) -> Result<PathBuf> {
    let name = if cfg!(windows) { "uv.exe" } else { "uv" };
    if let Some(path) = env::var_os("ACEMUSIC_UV") {
        let path = PathBuf::from(path);
        if !uv_compatible(&path) {
            bail!("ACEMUSIC_UV must point to uv {UV_VERSION} or newer");
        }
        return Ok(path);
    }
    let mut candidates: Vec<PathBuf> = env::var_os("PATH")
        .map(|paths| env::split_paths(&paths).map(|p| p.join(name)).collect())
        .unwrap_or_default();
    // A GUI launched by Finder does not normally inherit the user's terminal PATH.
    if let Some(home) = env::var_os("HOME").or_else(|| env::var_os("USERPROFILE")) {
        candidates.push(PathBuf::from(home).join(".local/bin").join(name));
    }
    let private = root.join("tools").join(name);
    candidates.push(private.clone());
    for candidate in candidates {
        if uv_compatible(&candidate) {
            progress(&format!("Using uv: {}", candidate.display()));
            return Ok(candidate);
        }
    }
    progress("Installing uv for ACE Music (shell configuration stays unchanged)…");
    install_uv(root, progress)?;
    if !uv_compatible(&private) {
        bail!("uv installation did not produce a usable executable");
    }
    Ok(private)
}

/// uv's release for each system: the file, its size and its SHA-256 from the release's
/// sha256.sum. They change together with UV_VERSION.
const UV_FILES: [(&str, &str, &str, u64, &str); 5] = [
    (
        "macos",
        "aarch64",
        "uv-aarch64-apple-darwin.tar.gz",
        14_648_604,
        "d905e1a64548255c3ed1235fc933e5f7d0d5b7351d2b458c715d47577fe1412c",
    ),
    (
        "macos",
        "x86_64",
        "uv-x86_64-apple-darwin.tar.gz",
        17_673_278,
        "ed4e96c5b2c69dc1d3f0866ad5e3b659eeb6bd3e0f2dcf60b7c7d8fa39e77e72",
    ),
    (
        "linux",
        "x86_64",
        "uv-x86_64-unknown-linux-gnu.tar.gz",
        17_324_785,
        "0bc2e0afabc7791518b20545e54bc5dec8c401b4063ce4b5060133a73210f8ee",
    ),
    (
        "linux",
        "aarch64",
        "uv-aarch64-unknown-linux-gnu.tar.gz",
        16_358_414,
        "33566e9a9736a658745e843cae59e9d749c46b370ec1a96394a1bbae4cfc64bc",
    ),
    (
        "windows",
        "x86_64",
        "uv-x86_64-pc-windows-msvc.zip",
        15_723_714,
        "12c4aa5774d2924cbc8b9b7a6b351951f9dfc5d7f11995742ed558434114bd1d",
    ),
];

fn uv_file(os: &str, arch: &str) -> Option<(String, u64, &'static str)> {
    UV_FILES
        .iter()
        .find(|(system, machine, ..)| (*system, *machine) == (os, arch))
        .map(|(_, _, name, size, sha256)| {
            let url = format!("{UV_RELEASES}/{UV_VERSION}/{name}");
            (url, *size, *sha256)
        })
}

const UV_RELEASES: &str = "https://github.com/astral-sh/uv/releases/download";

/// Put uv into the runtime's own `tools` folder.
fn install_uv(root: &Path, progress: &mut impl FnMut(&str)) -> Result<()> {
    let (url, size, sha256) = uv_file(env::consts::OS, env::consts::ARCH).context(
        "uv has to be installed by hand on this system: https://docs.astral.sh/uv/getting-started/installation/",
    )?;
    let tools = root.join("tools");
    // With ACEMUSIC_PYTHON set, nothing has made the runtime folder yet.
    fs::create_dir_all(&tools)?;
    let packed = tools.join(format!(".uv-{}", uuid::Uuid::new_v4().simple()));
    let mut from = String::new();
    let result = crate::fetch::fetch_file(
        &url,
        "uv",
        size,
        Some(sha256),
        &packed,
        &AtomicBool::new(false),
        &mut |state| {
            if state.mirror != from {
                from.clone_from(&state.mirror);
                if !from.is_empty() {
                    progress(&format!("Downloading uv from {from}…"));
                }
            }
        },
    )
    .context("Could not download uv")
    .and_then(|()| unpack_uv(&packed, &tools));
    let _ = fs::remove_file(&packed);
    result
}

/// Take the one program out of uv's archive, whatever folder it lies in there.
fn unpack_uv(packed: &Path, tools: &Path) -> Result<()> {
    let name = if cfg!(windows) { "uv.exe" } else { "uv" };
    let fresh = tools.join(format!(".{name}.new"));
    let ours = |path: &Path| path.file_name().is_some_and(|file| file == name);
    let mut found = false;
    let mut put = |entry: &mut dyn std::io::Read| -> Result<()> {
        std::io::copy(entry, &mut fs::File::create(&fresh)?)?;
        found = true;
        Ok(())
    };
    if cfg!(windows) {
        let mut archive = zip::ZipArchive::new(fs::File::open(packed)?)?;
        for index in 0..archive.len() {
            let mut entry = archive.by_index(index)?;
            if entry.is_file() && entry.enclosed_name().is_some_and(|path| ours(&path)) {
                put(&mut entry)?;
            }
        }
    } else {
        for entry in tar::Archive::new(GzDecoder::new(fs::File::open(packed)?)).entries()? {
            let mut entry = entry?;
            if entry.header().entry_type().is_file() && ours(&entry.path()?) {
                put(&mut entry)?;
            }
        }
    }
    if !found {
        bail!("uv's archive holds no {name}");
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&fresh, fs::Permissions::from_mode(0o755))?;
    }
    fs::rename(fresh, tools.join(name))?;
    Ok(())
}

/// Let uv fetch the Python interpreter where GitHub is reached best. uv checks what it gets
/// against checksums of its own. A mirror the user has set stays.
pub(crate) fn python_mirror(command: &mut Command, turn: usize) {
    const NAME: &str = "UV_PYTHON_INSTALL_MIRROR";
    if env::var_os(NAME).is_some() {
        return;
    }
    let sample = format!("{UV_RELEASES}/{UV_VERSION}/{}", UV_FILES[0].2);
    if let Some(github) = mirrors::instead_of(mirrors::GITHUB, &sample, turn) {
        command.env(
            NAME,
            format!("{github}astral-sh/python-build-standalone/releases/download"),
        );
    }
}

/// Let `uv pip install` use the index that answers best, unless the user has set one.
pub(crate) fn package_mirror(command: &mut Command) {
    let set = ["UV_DEFAULT_INDEX", "UV_INDEX_URL", "UV_INDEX"]
        .iter()
        .any(|name| env::var_os(name).is_some());
    if !set && let Some(index) = mirrors::index() {
        command.env("UV_DEFAULT_INDEX", index);
    }
}

/// Whether uv stopped because a file did not arrive, so that another source is worth a try.
fn did_not_arrive(error: &anyhow::Error) -> bool {
    const SIGNS: [&str; 7] = [
        "failed to download",
        "failed to fetch",
        "error sending request",
        "timed out",
        "connection",
        "dns error",
        "error decoding response body",
    ];
    error.downcast_ref::<CommandFailed>().is_some_and(|failed| {
        failed.output.iter().any(|line| {
            let line = line.to_lowercase();
            SIGNS.iter().any(|sign| line.contains(sign))
        })
    })
}

/// Run uv with the packages of `uv.lock` taken from where they arrive best, and from the next
/// place when they do not arrive. The lock holds a checksum of every file, so a mirror cannot
/// change one. Afterwards it is what was published: a later version compares it with its own.
fn from_best_source(
    lock: &Path,
    cancel: &AtomicBool,
    progress: &mut impl FnMut(&str),
    mut uv: impl FnMut(usize) -> Command,
) -> Result<()> {
    let published = fs::read_to_string(lock)?;
    let turns = mirrors::turns();
    let mut turn = 0;
    let result = loop {
        let swaps = mirrors::swaps(&published, turn);
        let mut text = published.clone();
        for [official, mirror] in &swaps {
            progress(&format!(
                "Packages of {} come from {}",
                mirrors::host(official),
                mirrors::host(mirror)
            ));
            text = text.replace(official, mirror);
        }
        fs::write(lock, text)?;
        let result = run_until(&mut uv(turn), cancel, progress);
        turn += 1;
        match result {
            Err(error) if turn < turns && did_not_arrive(&error) => {
                progress("The packages did not arrive; trying another source…");
            }
            result => break result,
        }
    };
    fs::write(lock, published)?;
    result
}

fn extras(os: &str, arch: &str) -> Result<Vec<&'static str>> {
    match (os, arch) {
        ("macos", "aarch64") => Ok(vec!["mlx"]),
        ("windows", "x86_64") => Ok(vec!["vllm"]),
        ("linux", "x86_64") => Ok(vec!["pytorch", "vllm"]),
        _ => bail!(
            "Automatic setup supports Apple silicon and Windows/Linux x64 with NVIDIA GPUs. For another backend, prepare its environment and set ACEMUSIC_PYTHON."
        ),
    }
}

/// The interpreter the managed environment is created with.
///
/// The Windows and Linux dependency set is the CUDA one, whose Windows vLLM wheel is CPython
/// 3.13 x64 only; that is also the platform limit `pyproject.toml` declares for Windows.
const MANAGED_PYTHON: &str = "3.13";

/// The ROCm build of vLLM that setup installs for an AMD GPU on Linux, and its wheel index.
///
/// This is the build docs/INSTALL.md names for the manual route. It brings its own ROCm
/// PyTorch and AITER, so neither the CUDA packages of `uv.lock` nor a system ROCm is needed.
const ROCM_VLLM: &str = "vllm==0.34.0rc1.dev1108+gf8b29fab4.rocm100";
const ROCM_VLLM_INDEX: &str =
    "https://wheels.vllm.ai/rocm/f8b29fab414884206460fe63b983ca34fc6e3e9b/rocm100/";
/// The ROCm vLLM wheel is built for CPython 3.14 only.
const ROCM_PYTHON: &str = "3.14";

/// Where to turn when the automatic ROCm installation fails: the same environment by hand.
const MANUAL_ROCM: &str = "Installing the ROCm environment failed. Run setup again to retry, or \
     prepare the environment by hand as the AMD GPU section of docs/INSTALL.md shows and point \
     ACEMUSIC_PYTHON at its interpreter; the program then uses it and skips setup";

/// The same failure with that hint, unless somebody stopped the installation.
fn with_rocm_help(result: Result<()>) -> Result<()> {
    result.map_err(|error| match error.is::<Cancelled>() {
        true => error,
        false => error.context(MANUAL_ROCM),
    })
}

/// Whether setup prepares the ROCm environment instead of the locked CUDA one.
fn rocm_setup(os: &str, vendor: Option<&str>) -> bool {
    os == "linux" && vendor == Some("amd")
}

/// What an AMD GPU means for automatic setup on Windows.
///
/// On Linux an AMD GPU gets the ROCm vLLM environment (`rocm_setup`). On Windows there is no
/// vLLM build at all, so the language model runs on the captured-graph runtime
/// (`--lm-backend nanovllm`) with the ROCm build of PyTorch, whose Windows wheels are CPython
/// 3.14 x64 — outside the locked Windows resolution. That combination cannot be prepared by
/// `uv sync --frozen`, so setup stops before downloading several GB and names the manual
/// steps instead of reporting an environment that cannot start the card.
fn refuse_cuda_for_amd(os: &str, vendor: Option<&str>) -> Result<()> {
    if vendor != Some("amd") {
        return Ok(());
    }
    if os == "windows" {
        bail!(
            "Automatic setup installs the NVIDIA CUDA environment, but this computer's GPU is an AMD \
             Radeon. On Windows the language model runs on the captured-graph runtime \
             (--lm-backend nanovllm) and the DiT and decoder on PyTorch, both from the ROCm build of \
             PyTorch (torch 2.14.0+rocm10.1.0, CPython 3.14 x64), which the locked Windows \
             resolution does not carry. Prepare that environment, then point ACEMUSIC_PYTHON at its \
             interpreter; see the AMD GPU sections of docs/INSTALL.md."
        );
    }
    Ok(())
}

/// The C compiler Triton will use, chosen the way Triton chooses it: `CC`, else gcc, else clang.
fn c_compiler() -> Option<PathBuf> {
    if let Some(cc) = env::var_os("CC").filter(|value| !value.is_empty()) {
        return Some(PathBuf::from(cc));
    }
    let paths: Vec<PathBuf> = env::var_os("PATH")
        .map(|paths| env::split_paths(&paths).collect())
        .unwrap_or_default();
    ["gcc", "clang"].iter().find_map(|name| {
        paths
            .iter()
            .map(|directory| directory.join(name))
            .find(|candidate| candidate.is_file())
    })
}

/// Stop before downloading anything when Triton could not build its kernels on this machine.
///
/// The language model's Linux kernels are Triton kernels (vLLM's), and
/// Triton compiles a small C launcher with the system C compiler the first time a kernel runs.
/// A desktop Linux install often has neither a compiler nor the C library headers, and the
/// service then fails only after several GB were downloaded and the models were loading. The
/// check compiles `#include <stdlib.h>` the way that launcher needs to.
fn require_c_compiler() -> Result<()> {
    const INSTALL: &str = "Install one, then run setup again: `sudo apt install gcc` on Ubuntu \
         and Debian, `sudo dnf install gcc` on Fedora, `sudo pacman -S gcc` on Arch.";
    let Some(compiler) = c_compiler() else {
        bail!(
            "No C compiler was found. The language model's kernels are built with Triton, which \
             compiles a small C program with gcc or clang the first time it runs. {INSTALL}"
        );
    };
    let mut probe = Command::new(&compiler);
    quiet_console(&mut probe);
    let child = probe
        .args(["-fsyntax-only", "-x", "c", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn();
    let output = child.and_then(|mut child| {
        use std::io::Write;
        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(b"#include <stdlib.h>\nint main(void) { return 0; }\n")?;
        }
        child.wait_with_output()
    });
    match output {
        Ok(output) if output.status.success() => Ok(()),
        Ok(output) => bail!(
            "{} cannot compile a C program here: {}. The language model's kernels are built with \
             Triton, which needs a C compiler and the C library headers. {INSTALL}",
            compiler.display(),
            String::from_utf8_lossy(&output.stderr).trim()
        ),
        Err(error) => bail!(
            "{} could not be started ({error}). The language model's kernels are built with \
             Triton, which needs a C compiler. {INSTALL}",
            compiler.display()
        ),
    }
}

/// What a Moore Threads GPU means for automatic setup.
///
/// Automatic setup installs the locked NVIDIA CUDA environment, which no MUSA card can use.
/// The MUSA build of PyTorch, vLLM and MATE is published on Moore Threads' own wheel index and
/// does not follow this project's lock, so setup stops before downloading several GB and names
/// the document that has the manual steps.
fn refuse_musa(name: Option<&str>) -> Result<()> {
    let Some(name) = name else {
        return Ok(());
    };
    bail!(
        "Automatic setup installs the NVIDIA CUDA environment, but this computer's GPU is a \
         Moore Threads card ({name}). Its PyTorch, vLLM and MATE packages come from Moore \
         Threads' own wheel index, which this installer does not use. Prepare that environment \
         with pip, then point ACEMUSIC_PYTHON at its interpreter; the steps are in docs/MUSA.md."
    );
}

/// Explicit base setup stays independent of all downloaded model directories.
pub fn ensure(progress: impl FnMut(&str)) -> Result<PathBuf> {
    ensure_profile(Profile::Flash, &AtomicBool::new(false), progress)
}

/// Only successful installs are reusable. A failed or interrupted setup is retried.
fn publish(directory: &Path, revision: &Path) -> Result<()> {
    fs::write(directory.join("ready"), REVISION)?;
    if directory != revision {
        let temporary = revision.join("active.tmp");
        fs::write(
            &temporary,
            directory.file_name().unwrap().to_string_lossy().as_bytes(),
        )?;
        fs::rename(temporary, revision.join("active"))?;
    }
    Ok(())
}

fn ensure_profile(
    profile: Profile,
    cancel: &AtomicBool,
    mut progress: impl FnMut(&str),
) -> Result<PathBuf> {
    let root = root();
    let base = profile.base(&root);
    let platform = extras(env::consts::OS, env::consts::ARCH)?;
    let hardware = crate::hardware::detect();
    let vendor = hardware.gpu().map(|gpu| gpu.vendor);
    // audio.cpp owns GPU dependencies. Its Python extra supplies speech dictionaries.
    if profile != Profile::AudioCpp {
        refuse_musa(hardware.musa().map(|gpu| gpu.name.as_str()))?;
        refuse_cuda_for_amd(env::consts::OS, vendor)?;
    }
    let rocm = profile != Profile::AudioCpp && rocm_setup(env::consts::OS, vendor);
    let mut extras = profile.extras().to_vec();
    match profile {
        Profile::Flash => extras = platform,
        // Their language models write in the same vLLM as Flash's. An environment somebody
        // prepared without it still works: PyTorch then writes, more slowly.
        Profile::Yue2 | Profile::Step15 if platform.contains(&"vllm") => extras.push("vllm"),
        _ => {}
    }
    // Once the singing model has been installed, every environment the engine can run in
    // keeps its Mandarin reader.
    if singing_marker(&root).is_file() {
        extras.push(SINGING);
    }
    // The Windows and Linux environment is the CUDA one: several GB that only an NVIDIA
    // GPU can use. Check before downloading it on an AMD or GPU-less machine.
    if profile != Profile::AudioCpp && !cfg!(target_os = "macos") && hardware.gpus.is_empty() {
        let looked = if cfg!(windows) {
            "nvidia-smi did not answer and no AMD adapter is among the display adapters"
        } else {
            "nvidia-smi did not answer and no AMD card is in /sys/class/drm"
        };
        bail!(
            "Automatic setup installs the NVIDIA CUDA environment, but no GPU was found: {looked}. \
             With an AMD GPU the language model runs on the captured-graph runtime \
             (--lm-backend nanovllm) and the audio models on the ROCm build of PyTorch: set \
             ACEMUSIC_PYTHON to the interpreter that has PyTorch, then pass --lm-backend \
             nanovllm. Other devices use the C++ backend from a source checkout."
        );
    }
    // Only the ROCm route is checked: it is the one verified to stop without a compiler, and
    // the NVIDIA and macOS setups stay as they were.
    if rocm {
        require_c_compiler()?;
    }
    fs::create_dir_all(&root)
        .with_context(|| format!("ACE Music cannot write to {}", root.display()))?;
    let lock = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(root.join("setup.lock"))?;
    // A second GUI or terminal waits for the first setup and then reuses its result.
    let mut announced = false;
    loop {
        match lock.try_lock_exclusive() {
            Ok(()) => break,
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                if !announced {
                    progress("Waiting for the other environment setup to finish…");
                    announced = true;
                }
                thread::sleep(Duration::from_millis(200));
            }
            Err(error) => return Err(error.into()),
        }
    }
    let ready = ready_named(&base, profile.revision_dir());
    if let Some(ref python) = ready
        && profile.has_packages(python)
    {
        progress("Python environment is ready; reusing installed dependencies.");
        return Ok(python.clone());
    }
    // A damaged published installation may still be in use. Repair it in
    // a fresh directory and publish that path only after all checks pass.
    let revision = base.join(profile.revision_dir());
    let directory = if ready.is_some() || revision.join("active").exists() {
        revision.join(uuid::Uuid::new_v4().to_string())
    } else {
        revision.clone()
    };
    let venv_path = directory.join("venv");
    // An install can finish without its marker being saved (the client was closed, the disk
    // was full). The environment is then complete, so check it before asking uv to sync.
    let existing = interpreter(&venv_path);
    if ready.is_none()
        && existing.is_file()
        && validate_python(&existing, &directory, &extras).is_ok()
    {
        fs::write(directory.join("ready"), REVISION)?;
        progress(
            "Existing Python environment verified; restored its ready marker without reinstalling.",
        );
        return Ok(existing);
    }
    let uv = find_uv(&root, &mut progress)?;
    // Build beside the revision, not inside a repair folder. The repair id is a
    // UUID, and on Windows that extra segment pushes setuptools' build directory
    // past the 248-character limit. The venv still gets its own directory.
    let project = revision.join("project");
    fs::create_dir_all(&project)?;
    tar::Archive::new(GzDecoder::new(ARCHIVE)).unpack(&project)?;
    // The ROCm packages are not in uv.lock, so an earlier environment says nothing about them.
    if !rocm {
        for (earlier, earlier_directory) in earlier_environments(&base, &revision, &project) {
            match share_packages(
                &uv,
                &root,
                &earlier,
                &earlier_directory,
                &project,
                &directory,
                &extras,
            ) {
                Ok(python) => {
                    publish(&directory, &revision)?;
                    progress(
                        "The packages of the earlier version are still right; nothing to install.",
                    );
                    return Ok(python);
                }
                Err(error) => {
                    // Never leave half of it: the full installation below starts afresh.
                    let _ = fs::remove_file(directory.join(SHARED));
                    if venv_path.exists() {
                        fs::remove_dir_all(&venv_path)?;
                    }
                    progress(&format!("Installing the packages again: {error:#}"));
                }
            }
        }
    }
    let python_version = if rocm { ROCM_PYTHON } else { MANAGED_PYTHON };
    if rocm {
        // The ROCm route of docs/INSTALL.md: an interpreter of the wheel's Python version,
        // the ROCm vLLM build (with its ROCm PyTorch), then the locked packages without
        // removing those two.
        progress(&format!(
            "Preparing Python {ROCM_PYTHON} and the ROCm build of vLLM for the AMD GPU…"
        ));
        let mut venv = Command::new(&uv);
        isolate(&mut venv);
        managed_python(&mut venv);
        configure_uv_cache(&mut venv, &root);
        venv.args([
            "venv",
            "--clear",
            "--python",
            ROCM_PYTHON,
            "--managed-python",
        ])
        .arg(&venv_path)
        .env("UV_PYTHON_INSTALL_DIR", root.join("python"))
        .env("UV_PYTHON_DOWNLOADS", "automatic");
        python_mirror(&mut venv, 0);
        run_until(&mut venv, cancel, &mut progress)?;
        let mut vllm = Command::new(&uv);
        isolate(&mut vllm);
        configure_uv_cache(&mut vllm, &root);
        vllm.args(["pip", "install", "--python"])
            .arg(interpreter(&venv_path))
            .args([ROCM_VLLM, "--extra-index-url", ROCM_VLLM_INDEX]);
        with_rocm_help(run_until(&mut vllm, cancel, &mut progress))?;
    }
    progress(&format!(
        "Preparing Python {python_version} and the inference dependencies…"
    ));
    let synced = from_best_source(&project.join("uv.lock"), cancel, &mut progress, |turn| {
        let mut sync = Command::new(&uv);
        isolate(&mut sync);
        managed_python(&mut sync);
        configure_uv_cache(&mut sync, &root);
        #[cfg(target_os = "macos")]
        crate::fetch::mac_proxy::installer(&mut sync);
        sync.current_dir(&project)
            .args([
                "sync",
                "--python",
                python_version,
                "--managed-python",
                "--no-dev",
                "--no-editable",
            ])
            .env("UV_PROJECT_ENVIRONMENT", &venv_path)
            .env("UV_PYTHON_INSTALL_DIR", root.join("python"))
            .env("UV_PYTHON_DOWNLOADS", "automatic");
        if rocm {
            // Keep the ROCm vLLM and PyTorch installed above.
            sync.arg("--inexact");
        }
        // Published clients install exactly the dependency set tested with their sources: the
        // packages and the URLs uv.lock names. --frozen takes them as they are. --locked would
        // first resolve again with the user's own uv configuration, and a PyPI mirror set as
        // the default index there (common in China) makes that resolution slow and then fails
        // it, because the lock names pypi.org. CI checks that uv.lock matches pyproject.toml.
        sync.arg("--frozen");
        for extra in &extras {
            // ROCm provides its own vLLM and Torch wheels. Never resolve the CUDA
            // Torch dependency from a standard extra over an AMD installation.
            let name = match (rocm, *extra) {
                (true, "yue2") => "yue2-rocm",
                (true, "step10") => "step10",
                (true, "step15") => "step15-rocm",
                (true, SINGING) => SINGING,
                (true, _) => continue,
                (false, name) => name,
            };
            sync.args(["--extra", name]);
        }
        python_mirror(&mut sync, turn);
        sync
    });
    if rocm {
        with_rocm_help(synced)?;
    } else {
        synced?;
    }
    let python = interpreter(&venv_path);
    validate_python(&python, &directory, &extras)?;
    progress("Python environment verified.");
    publish(&directory, &revision)?;
    progress("Environment ready. Models will load when the service starts.");
    Ok(python)
}

/// Probe package metadata only. Use explicit exits so Python -O cannot
/// disable the checks when an external environment is reused.
/// The extra that singing synthesis needs: pypinyin, which reads Mandarin lyrics.
const SINGING: &str = "singing";
/// The same requirement as pyproject.toml's `singing` extra, for an environment that is
/// already installed.
const SINGING_PACKAGE: &str = "pypinyin>=0.53,<1";

fn singing_marker(root: &Path) -> PathBuf {
    root.join("extras").join(SINGING)
}

/// Written once every environment there is has the package. The other marker alone says only that
/// it was wanted: the download may have failed.
fn singing_done(root: &Path) -> PathBuf {
    root.join("extras").join("singing-installed")
}

/// Prepare singing synthesis when its model is installed rather than for everyone: add
/// pypinyin to each managed environment that is already installed, and mark the runtime so
/// that environments set up later include it. An explicitly chosen interpreter
/// (`ACEMUSIC_PYTHON`, a checkout) is left to its owner.
pub fn add_singing(cancel: &AtomicBool, mut progress: impl FnMut(&str)) -> Result<()> {
    let root = root();
    fs::create_dir_all(singing_marker(&root).parent().unwrap())?;
    fs::write(singing_marker(&root), SINGING_PACKAGE)?;
    let mut done = Vec::new();
    for profile in [
        Profile::Flash,
        Profile::AudioCpp,
        Profile::Yue2,
        Profile::Step10,
        Profile::Step15,
    ] {
        let Some(python) = ready_named(&profile.base(&root), profile.revision_dir()) else {
            continue;
        };
        if done
            .iter()
            .any(|seen: &PathBuf| same_interpreter(seen, &python))
            || has_module(&python, "pypinyin")
        {
            done.push(python);
            continue;
        }
        progress("Adding the Mandarin lyric reader for singing synthesis…");
        let uv = find_uv(&root, &mut progress)?;
        let mut install = Command::new(uv);
        isolate(&mut install);
        configure_uv_cache(&mut install, &root);
        #[cfg(target_os = "macos")]
        crate::fetch::mac_proxy::installer(&mut install);
        install
            .args(["pip", "install", "--python"])
            .arg(&python)
            .arg(SINGING_PACKAGE);
        package_mirror(&mut install);
        run_until(&mut install, cancel, &mut progress)?;
        done.push(python);
    }
    fs::write(singing_done(&root), SINGING_PACKAGE)?;
    Ok(())
}

/// Whether singing synthesis was prepared, so the service need not check again.
pub fn singing_ready() -> bool {
    singing_done(&root()).is_file()
}

fn has_module(python: &Path, name: &str) -> bool {
    let mut check = Command::new(python);
    quiet_console(&mut check);
    isolate(&mut check);
    check
        .args([
            "-I",
            "-c",
            &format!(
                "import importlib.util, sys; sys.exit(importlib.util.find_spec({name:?}) is None)"
            ),
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|status| status.success())
}

fn backend_check(extras: &[&str]) -> String {
    let mut packages = Vec::new();
    if extras.contains(&"mlx") {
        packages.extend(["mlx", "mlx_lm", "mlx_dspark", "pypinyin", "tiktoken"]);
    }
    if extras.contains(&"pytorch") || extras.contains(&"vllm") {
        packages.push("torch");
    }
    if extras.contains(&"vllm") {
        packages.push("vllm");
    }
    if extras.contains(&"step15") {
        packages.extend(["torch", "diffusers"]);
    }
    if extras.contains(&"step10") || extras.contains(&SINGING) {
        packages.push("pypinyin");
    }
    if extras.contains(&"yue2") {
        packages.extend(["torch", "tiktoken"]);
    }
    let version_check = if extras.contains(&"step15") {
        "if version('diffusers') != '0.43.0': raise SystemExit('Incompatible Diffusers')"
    } else {
        ""
    };
    format!(
        "from importlib.util import find_spec\n\
         from importlib.metadata import version\n\
         missing = [name for name in {packages:?} if find_spec(name) is None]\n\
         if missing: raise SystemExit('missing backend packages: ' + ', '.join(missing))\n\
         {version_check}"
    )
}

/// Check an environment without loading a model or allocating GPU memory: the executor and
/// its core dependencies import, and the packages of this platform's backends are installed.
fn validate_python(python: &Path, directory: &Path, extras: &[&str]) -> Result<()> {
    let code = format!(
        "import acemusic.engine, numpy, scipy, soundfile, transformers\n{}",
        backend_check(extras)
    );
    let mut check = Command::new(python);
    isolate(&mut check);
    quiet_console(&mut check);
    let output = check
        .current_dir(directory)
        .args(["-I", "-c", &code])
        .output()?;
    if !output.status.success() {
        bail!(
            "Python environment verification failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn a_line_that_is_not_utf8_does_not_end_the_log() {
        let mut said = Vec::new();
        let mut shell = Command::new("sh");
        shell.args(["-c", r"printf 'first\n\377 second\r\nthird'"]);
        run(&mut shell, &mut |line| said.push(line.to_owned())).unwrap();
        assert_eq!(said, ["first", "\u{fffd} second", "third"]);
    }

    #[cfg(unix)]
    #[test]
    fn an_installation_ends_when_it_is_cancelled() {
        let cancel = AtomicBool::new(false);
        let since = std::time::Instant::now();
        let mut shell = Command::new("sh");
        shell.args(["-c", "echo begun; exec sleep 30"]);
        let error = run_until(&mut shell, &cancel, &mut |line| {
            assert_eq!(line, "begun");
            cancel.store(true, Ordering::Relaxed);
        })
        .unwrap_err();
        assert!(error.is::<Cancelled>(), "{error:#}");
        assert!(since.elapsed() < Duration::from_secs(10));
        // What somebody stopped is not explained as an installation that failed.
        assert!(with_rocm_help(Err(error)).unwrap_err().is::<Cancelled>());
    }

    #[test]
    fn only_the_version_of_ace_music_may_differ() {
        let lock = |own: &str, other: &str| {
            format!(
                "version = 1\n[[package]]\nname = \"acemusic\"\nversion = \"{own}\"\n\
                 [[package]]\nname = \"numpy\"\nversion = \"{other}\"\n"
            )
        };
        assert_eq!(
            without_own_version(&lock("0.4.1", "2")),
            without_own_version(&lock("0.4.2", "2"))
        );
        assert_ne!(
            without_own_version(&lock("0.4.1", "2")),
            without_own_version(&lock("0.4.1", "3"))
        );
        let project = |version: &str| {
            format!(
                "[project]\nname = \"acemusic\"\nversion = \"{version}\"\n[tool.x]\nversion = \"1\"\n"
            )
        };
        assert_eq!(
            without_own_version(&project("0.4.1")),
            without_own_version(&project("0.4.2"))
        );
        assert!(without_own_version(&project("0.4.1")).contains("version = \"1\""));
    }

    fn changes(appdir: &str, variables: &[(&str, &str)]) -> Vec<(String, Option<String>)> {
        outside_appimage(
            appdir,
            variables
                .iter()
                .map(|(key, value)| (key.to_string(), value.to_string())),
        )
    }

    #[test]
    fn children_of_an_appimage_get_the_system_environment() {
        let appdir = "/tmp/.mount_ACE_Mu1x2y3/";
        let found = changes(
            appdir,
            &[
                ("LD_LIBRARY_PATH", "/tmp/.mount_ACE_Mu1x2y3/usr/lib:"),
                (
                    "PATH",
                    "/tmp/.mount_ACE_Mu1x2y3/usr/bin:/usr/local/bin:/usr/bin",
                ),
                (
                    "XDG_DATA_DIRS",
                    "/tmp/.mount_ACE_Mu1x2y3/usr/share:/usr/share::/usr/local/share",
                ),
                (
                    "GDK_PIXBUF_MODULE_FILE",
                    "/tmp/.mount_ACE_Mu1x2y3/usr/lib/gdk-pixbuf/loaders.cache",
                ),
                ("GST_PLUGIN_SYSTEM_PATH", "/tmp/.mount_ACE_Mu1x2y3"),
                ("APPDIR", "/tmp/.mount_ACE_Mu1x2y3"),
                ("APPIMAGE", "/home/user/ACE Music.AppImage"),
                ("ARGV0", "./ACE Music.AppImage"),
                ("OWD", "/home/user"),
                // Untouched: nothing inside the mount, or only a name that starts alike.
                ("HOME", "/home/user"),
                ("OTHER", "/tmp/mount_ACE_Mu1x2y3/lib"),
                ("GDK_BACKEND", "x11"),
            ],
        );
        let expected = [
            ("LD_LIBRARY_PATH", None),
            ("PATH", Some("/usr/local/bin:/usr/bin")),
            ("XDG_DATA_DIRS", Some("/usr/share:/usr/local/share")),
            ("GDK_PIXBUF_MODULE_FILE", None),
            ("GST_PLUGIN_SYSTEM_PATH", None),
            ("APPDIR", None),
            ("APPIMAGE", None),
            ("ARGV0", None),
            ("OWD", None),
        ]
        .map(|(key, value)| (key.to_string(), value.map(str::to_string)));
        assert_eq!(found, expected);
    }

    #[test]
    fn the_original_library_path_stays_for_children() {
        let found = changes(
            "/tmp/.mount_x",
            &[("LD_LIBRARY_PATH", "/tmp/.mount_x/usr/lib:/opt/cuda/lib64")],
        );
        assert_eq!(
            found,
            [(
                "LD_LIBRARY_PATH".to_string(),
                Some("/opt/cuda/lib64".to_string())
            )]
        );
    }

    #[test]
    fn the_folders_of_another_appimage_are_dropped_too() {
        // The version before an update restarted this one: its libraries come second.
        let updated = (
            "LD_LIBRARY_PATH",
            "/tmp/.mount_ACE_MuNew/usr/lib:/tmp/.mount_ACE_MuOld/usr/lib:/opt/cuda/lib64",
        );
        let kept = [(
            "LD_LIBRARY_PATH".to_string(),
            Some("/opt/cuda/lib64".to_string()),
        )];
        assert_eq!(changes("/tmp/.mount_ACE_MuNew", &[updated]), kept);
        // The command line, in a terminal that is an AppImage; its own name is not ours to hide.
        assert_eq!(changes("", &[updated, ("OWD", "/home/user")]), kept);
        // An unpacked AppImage has an ordinary folder.
        assert_eq!(
            changes(
                "/opt/ace-music",
                &[(
                    "LD_LIBRARY_PATH",
                    "/opt/ace-music/usr/lib:/tmp/.mount_a/usr/lib"
                )]
            ),
            [("LD_LIBRARY_PATH".to_string(), None)]
        );
    }

    #[test]
    fn nothing_changes_without_a_mount_folder() {
        assert!(changes("", &[("PATH", "/usr/bin")]).is_empty());
        assert!(changes("/", &[("PATH", "/usr/bin")]).is_empty());
    }

    #[test]
    fn a_uv_older_than_the_lock_file_needs_is_not_used() {
        // uv.lock is format revision 5, written by uv 0.12.22 and later.
        assert!(at_least(UV_VERSION, "0.12.22"));
        for older in ["0.9.27", "0.12.21", "0.8.13"] {
            assert!(!at_least(older, UV_VERSION), "{older}");
        }
        assert!(at_least(UV_VERSION, UV_VERSION));
        assert!(at_least("0.14.0", UV_VERSION));
        assert!(at_least("1.0.0", UV_VERSION));
        assert!(!at_least("0.13", UV_VERSION));
        let lock = include_str!("../../../../uv.lock");
        assert!(lock.lines().any(|line| line == "revision = 5"));
    }

    #[test]
    fn singing_adds_the_lyric_reader_pyproject_names() {
        assert!(backend_check(&[SINGING]).contains("pypinyin"));
        assert!(!backend_check(&["audiocpp"]).contains("pypinyin"));
        let pyproject = include_str!("../../../../pyproject.toml");
        assert!(pyproject.contains(&format!("singing = [\"{SINGING_PACKAGE}\"]")));
        // Not a base dependency: only installs with the singing model get it.
        let base = pyproject
            .split("[project.optional-dependencies]")
            .next()
            .unwrap();
        assert!(!base.contains("pypinyin"));
    }

    #[test]
    fn platform_dependencies_preserve_existing_backend_choices() {
        assert_eq!(extras("macos", "aarch64").unwrap(), ["mlx"]);
        assert_eq!(extras("windows", "x86_64").unwrap(), ["vllm"]);
        assert_eq!(extras("linux", "x86_64").unwrap(), ["pytorch", "vllm"]);
        assert!(extras("macos", "x86_64").is_err());
    }

    #[test]
    fn an_amd_gpu_gets_rocm_on_linux_and_stops_on_windows() {
        // The locked Windows resolution has no ROCm PyTorch, so setup must say so before
        // downloading there, naming the runtime that does work. On Linux setup installs the
        // ROCm build of vLLM instead of the CUDA environment.
        let windows = refuse_cuda_for_amd("windows", Some("amd"))
            .unwrap_err()
            .to_string();
        assert!(windows.contains("--lm-backend nanovllm"), "{windows}");
        assert!(windows.contains("ACEMUSIC_PYTHON"), "{windows}");
        assert!(refuse_cuda_for_amd("linux", Some("amd")).is_ok());
        assert!(rocm_setup("linux", Some("amd")));
        assert!(!rocm_setup("windows", Some("amd")));
        // NVIDIA, Apple silicon and an unknown vendor keep the locked environment.
        for vendor in [Some("nvidia"), Some("apple"), Some("intel"), None] {
            assert!(refuse_cuda_for_amd("windows", vendor).is_ok());
            assert!(refuse_cuda_for_amd("linux", vendor).is_ok());
            assert!(!rocm_setup("linux", vendor));
        }
    }

    #[test]
    fn the_rocm_vllm_build_is_the_one_install_md_names() {
        // Setup and the manual route must install the same build; the doc is what users read.
        let install = include_str!("../../../../docs/INSTALL.md");
        let version = ROCM_VLLM.strip_prefix("vllm==").unwrap();
        assert!(install.contains(version), "{version}");
        assert!(install.contains(ROCM_VLLM_INDEX), "{ROCM_VLLM_INDEX}");
        assert!(install.contains(&format!("--python {ROCM_PYTHON}")));
    }

    #[test]
    fn a_musa_gpu_refuses_the_cuda_environment() {
        // The MUSA wheels come from Moore Threads' own index and do not follow this project's
        // lock, so setup must stop before downloading the CUDA environment and name the
        // document with the manual steps.
        let message = refuse_musa(Some("MTT S5000")).unwrap_err().to_string();
        assert!(message.contains("MTT S5000"), "{message}");
        assert!(message.contains("ACEMUSIC_PYTHON"), "{message}");
        assert!(message.contains("docs/MUSA.md"), "{message}");
        // Every other machine keeps the automatic setup.
        assert!(refuse_musa(None).is_ok());
    }

    #[test]
    fn the_managed_interpreter_matches_the_locked_windows_resolution() {
        // `[tool.uv] environments` in pyproject.toml limits the Windows resolution to 3.13; a
        // different value here would leave `uv sync --frozen` no Windows packages to install.
        assert_eq!(MANAGED_PYTHON, "3.13");
    }

    #[test]
    fn selections_do_not_leak_across_models() {
        use serde_json::json;
        let saved = json!({"model": "ace-step-1.5"});
        for (cli, executor) in [
            (
                json!({"backend":"pytorch", "lm-backend":"transformers"}),
                Profile::Step15,
            ),
            (json!({"model":"ace-step-1.0"}), Profile::Step10.preferred()),
            (json!({"model":"yue2", "audio-device":"cpu"}), Profile::Yue2),
            (json!({"lm-backend":"vllm"}), Profile::Step15),
            (json!({"model":"flash"}), Profile::Flash),
            (json!({"commands":"custom"}), Profile::Flash),
            (json!({"model":"yue2"}), Profile::Yue2.preferred()),
        ] {
            assert_eq!(Launch::resolve(&cli, &saved).executor, executor);
        }
    }

    #[cfg(unix)]
    #[test]
    fn sharing_the_base_python_does_not_merge_venvs() {
        use std::os::unix::fs::symlink;
        let root = env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let first = root.join("a/python");
        let second = root.join("b/python");
        for path in [&first, &second] {
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            symlink(env::current_exe().unwrap(), path).unwrap();
        }
        assert!(!same_interpreter(&first, &second));
        assert!(same_interpreter(&first, &root.join("b/../a/python")));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_model_uses_only_a_verified_environment_of_its_own() {
        let root = env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let prepare = |profile: Profile, revision: &str| {
            let base = profile.base(&root);
            let directory = base.join(profile.revision_dir());
            let python = interpreter(&directory.join("venv"));
            fs::create_dir_all(python.parent().unwrap()).unwrap();
            fs::write(&python, b"fixture").unwrap();
            fs::write(directory.join("ready"), revision).unwrap();
            python
        };
        prepare(Profile::Step15, "outdated");
        assert_eq!(Profile::Step15.managed_at(&root), None);
        let step = prepare(Profile::Step15, REVISION);
        assert_eq!(Profile::Step15.managed_at(&root), Some(step));
        assert_eq!(Profile::Yue2.managed_at(&root), None);
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn a_long_windows_username_can_install_a_profile() {
        // Issue #241: setuptools builds the project in place, and Windows
        // refuses to create a directory longer than 248 characters (MAX_PATH
        // minus 12, kept for an 8.3 name) unless long paths are enabled.
        // The longest packaged file sits 17 characters under that directory.
        let root = Path::new(r"C:\Users\ABCDEFGHIJKLMNOPQRST\AppData\Local\acemusic\runtime");
        assert_eq!(root.as_os_str().len(), LONGEST_ROOT);
        let profile = Profile::Step15;
        assert_eq!(Profile::Flash.base(root), root);
        assert_eq!(Profile::Flash.revision_dir(), REVISION);
        assert!(
            profile
                .base(root)
                .ends_with(Path::new("profiles").join("cuda").join("step15")),
            "{}",
            profile.base(root).display()
        );
        let revision = profile.base(root).join(profile.revision_dir());
        let repair = revision.join("12345678-1234-1234-1234-123456789abc");
        let built = revision.join("project").join(
            r"build\bdist.win-amd64\wheel\acemusic\backend\pytorch\vllm_plugins\acemusic_loop-0.1.dist-info\entry_points.txt",
        );
        let installed = repair.join(
            r"venv\Lib\site-packages\acemusic\backend\pytorch\vllm_plugins\acemusic_loop-0.1.dist-info\entry_points.txt",
        );
        assert!(built.as_os_str().len() <= 259, "{}", built.display());
        assert!(
            built.parent().unwrap().as_os_str().len() <= 248,
            "{}",
            built.display()
        );
        assert!(
            installed.as_os_str().len() <= 259,
            "{}",
            installed.display()
        );
        assert!(
            installed.parent().unwrap().as_os_str().len() <= 248,
            "{}",
            installed.display()
        );
    }

    #[test]
    fn readiness_requires_both_verified_marker_and_interpreter() {
        let root = env::temp_dir().join(format!("acemusic-runtime-{}", uuid::Uuid::new_v4()));
        let python = interpreter(&environment(&root, REVISION));
        fs::create_dir_all(python.parent().unwrap()).unwrap();
        fs::write(&python, b"fixture").unwrap();
        assert!(ready_at(&root).is_none());
        fs::write(root.join(REVISION).join("ready"), "old revision").unwrap();
        assert!(ready_at(&root).is_none());
        fs::write(root.join(REVISION).join("ready"), REVISION).unwrap();
        assert_eq!(ready_at(&root), Some(python.clone()));
        fs::remove_file(python).unwrap();
        assert!(ready_at(&root).is_none());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_ready_managed_runtime_beats_an_inherited_conda_environment() {
        // Issue #65: `service start` from a conda-activated shell resolved the
        // conda base interpreter, which has no `acemusic` package, instead of
        // the ready managed runtime.
        let ready = PathBuf::from("/runtime/venv/Scripts/python.exe");
        let conda = PathBuf::from("/miniconda3/python.exe");
        assert_eq!(
            choose_python(None, Some(ready.clone()), Some(conda.clone())),
            Some(ready)
        );
        // The checkout's own environment still runs the checkout's code, and an
        // activated environment remains the fallback before any download.
        let venv = PathBuf::from("/checkout/.venv/Scripts/python.exe");
        assert_eq!(
            choose_python(
                Some(venv.clone()),
                Some(PathBuf::from("/runtime/venv/Scripts/python.exe")),
                Some(conda.clone())
            ),
            Some(venv)
        );
        assert_eq!(choose_python(None, None, Some(conda.clone())), Some(conda));
        assert_eq!(choose_python(None, None, None), None);
    }

    #[cfg(unix)]
    #[test]
    fn sibling_python_requires_a_matching_acemusic_wheel() {
        use std::os::unix::fs::PermissionsExt;
        let root = env::temp_dir().join(format!("acemusic-wheel-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let exe = root.join("acemusic");
        let python = root.join("python");
        assert_eq!(wheel_python_at(&exe), None);
        // An unrelated interpreter must not suppress managed setup.
        fs::write(&python, "#!/bin/sh\nexit 1\n").unwrap();
        fs::set_permissions(&python, fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(wheel_python_at(&exe), None);
        // A matching wheel remains supported. Check the actual probe arguments.
        fs::write(
            &python,
            format!(
                "#!/bin/sh\n[ \"$1\" = -I ] && [ \"$2\" = -c ] && \
                 [ \"$4\" = '{}' ] && case \"$3\" in *acemusic.engine*) exit 0;; esac\nexit 1\n",
                env!("CARGO_PKG_VERSION")
            ),
        )
        .unwrap();
        assert_eq!(wheel_python_at(&exe), Some(python));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn only_a_real_source_tree_counts_as_a_checkout() {
        let root = env::temp_dir().join(format!("acemusic-checkout-{}", uuid::Uuid::new_v4()));
        let nested = root.join("a/b");
        fs::create_dir_all(root.join("acemusic")).unwrap();
        fs::create_dir_all(&nested).unwrap();
        // A data folder named `acemusic` is not a checkout.
        assert_eq!(checkout_root_from(&nested), None);
        fs::write(root.join("acemusic/engine.py"), "").unwrap();
        assert_eq!(checkout_root_from(&nested), None);
        fs::write(root.join("pyproject.toml"), "").unwrap();
        assert_eq!(checkout_root_from(&nested), Some(root.clone()));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn bundled_project_is_python_only_and_contains_web_and_engine() {
        let mut archive = tar::Archive::new(GzDecoder::new(ARCHIVE));
        let mut names = Vec::new();
        for entry in archive.entries().unwrap() {
            let mut entry = entry.unwrap();
            let name = entry.path().unwrap().to_string_lossy().into_owned();
            if name == "pyproject.toml" {
                let mut text = String::new();
                std::io::Read::read_to_string(&mut entry, &mut text).unwrap();
                assert!(!text.contains("setuptools-rust"));
            }
            assert!(!name.contains("__pycache__") && !name.ends_with(".safetensors"));
            names.push(name);
        }
        assert!(names.iter().any(|n| n == "acemusic/engine.py"));
        assert!(names.iter().any(|n| n == "acemusic/data/examples.json"));
        // The page is compiled into this program; the Python environment does not need it.
        assert!(!names.iter().any(|n| n.starts_with("web/")));
    }

    #[test]
    fn the_api_is_chosen_unless_a_local_model_is_asked_for() {
        use serde_json::json;
        let api = json!({"model": "acemusic-api"});
        assert!(uses_api(&api, &json!({})));
        assert!(uses_api(&json!({}), &api));
        for option in [
            json!({"model": "flash"}),
            json!({"audiocpp": "flash-q4"}),
            json!({"backend": "mlx"}),
        ] {
            assert!(!uses_api(&option, &api), "{option}");
        }
        // It never brings the accelerator packages of another model with it.
        let executor = Launch::resolve(&api, &json!({})).executor;
        assert!(matches!(executor, Profile::Flash | Profile::AudioCpp));
    }

    #[test]
    fn the_environments_get_a_folder_of_their_own() {
        let folder = env::temp_dir().join(format!("acemusic-root-{}", uuid::Uuid::new_v4()));
        let usual = folder.join("usual");
        fs::create_dir_all(&folder).unwrap();
        assert_eq!(own_folder(&folder, &usual), folder);
        fs::write(folder.join("holiday.jpg"), "").unwrap();
        let own = folder.join(RUNTIME_FOLDER);
        assert_eq!(own_folder(&folder, &usual), own);
        // Choosing it again does not make a folder in the folder.
        fs::create_dir_all(&own).unwrap();
        fs::write(own.join("setup.lock"), "").unwrap();
        assert_eq!(own_folder(&own, &usual), own);
        assert_eq!(own_folder(&usual, &usual), usual);
        let drive = folder.ancestors().last().unwrap();
        assert_eq!(own_folder(drive, &usual), drive.join(RUNTIME_FOLDER));
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn uv_keeps_its_usual_cache_unless_it_cannot_be_used() {
        let folder = env::temp_dir().join(format!("acemusic-cache-{}", uuid::Uuid::new_v4()));
        let root = folder.join("runtime");
        let own = Some(root.join("cache"));
        let usual = folder.join("uv/cache");
        assert_eq!(uv_cache_dir(&root, false, false, Some(&usual)), None);
        assert_eq!(fs::read_dir(&usual).unwrap().count(), 0);
        // A runtime folder on another drive takes the downloads along.
        assert_eq!(uv_cache_dir(&root, false, true, Some(&usual)), own);
        assert_eq!(uv_cache_dir(&root, true, true, Some(&usual)), None);
        // Something else has the name of the folder.
        let blocked = folder.join("blocked");
        fs::write(&blocked, "").unwrap();
        assert_eq!(uv_cache_dir(&root, false, false, Some(&blocked)), own);
        assert_eq!(uv_cache_dir(&root, false, false, None), own);
        fs::remove_dir_all(folder).unwrap();
    }
}
