//! Turn the computer's recommended plan, the saved choices and this launch's flags into
//! what the model executor is started with.
//!
//! Order of precedence, per setting: a flag of this launch, an environment variable the
//! user set, the saved manual choice, the recommendation. A setting nobody chose and no
//! plan covers stays at the executor's own default.
use acemusic::hardware::Hardware;
use acemusic::models::mlx_precision;
use acemusic::plan::{self, Plan, Precision, Runtime};
use serde_json::{Value, json};
use std::path::Path;

/// What the user gave on the command line for this launch.
#[derive(Default)]
pub struct Flags {
    pub precision: Option<Precision>,
    /// `--bits` was given for this launch.
    pub bits: bool,
    /// The MLX width last applied with the page's precision switch (4, 8 or 16), from the
    /// settings file's `mlx_bits`.
    pub mlx_bits: Option<u8>,
    pub target: Option<std::path::PathBuf>,
    pub explicit_drafter: bool,
    pub music_drafter_target: Option<std::path::PathBuf>,
    pub staged: bool,
    pub kv_cache: bool,
    pub gpu_memory_utilization: bool,
    /// An explicit audio or language model device uses the caller's CUDA numbering.
    pub explicit_device: bool,
    /// A backend, worker commands or a proxy that the plan does not describe.
    pub other_runtime: bool,
    /// What an earlier start could not hold in memory (`fallback.rs`).
    pub smaller: super::fallback::Smaller,
}

pub struct Launch {
    /// Executor arguments to add to those the flags already give.
    pub arguments: Vec<String>,
    /// Environment variables for the executor and its workers.
    pub environment: Vec<(String, String)>,
    pub staged: bool,
    /// For `GET /api/launch` and the log: what was found, recommended and applied.
    pub report: Value,
}

/// The staged 4B LM is unloaded before DiT, so its peak is independent of XL.
/// YuE2 shares the AR prefix with NAR and benefits from the same 8-bit floor.
pub fn music_mlx_bits(step_lm: Option<&str>, staged: bool, ram: Option<u64>) -> &'static str {
    let minimum = if step_lm.is_none() || staged { 16 } else { 24 };
    if step_lm == Some("0.6B") || ram.is_some_and(|bytes| bytes >= (minimum << 30)) {
        "8"
    } else {
        "4"
    }
}

/// ACE-Step 1.5 stages the LM and DiT when the caller, the saved or recommended plan, or the
/// unified-memory floor asks to keep peak memory down. On other cards the model process also
/// does so by itself where the two do not fit together (`song_lm.py`).
pub fn step15_staged(
    cli_staged: bool,
    planned_staged: bool,
    low_vram: bool,
    auto_mlx: bool,
    ram: Option<u64>,
) -> bool {
    cli_staged
        || low_vram
        || planned_staged
        || (auto_mlx && ram.is_some_and(|bytes| bytes < 24 << 30))
}

/// Each depth uses its own cache layout. Resolve the choice before starting workers.
pub fn core_depth(
    flag: Option<u8>,
    env: Option<&str>,
    saved: &Value,
) -> anyhow::Result<(u8, &'static str)> {
    if let Some(depth) = flag {
        return Ok((depth, "cli"));
    }
    if let Some(text) = env {
        let depth = text
            .parse::<u8>()
            .ok()
            .filter(|n| (1..=3).contains(n))
            .ok_or_else(|| anyhow::anyhow!("ACEMUSIC_LOOP_DEPTH must be 1, 2 or 3"))?;
        return Ok((depth, "env"));
    }
    if let Some(value) = saved.get("loop_depth") {
        let depth = value
            .as_u64()
            .filter(|n| (1..=3).contains(n))
            .ok_or_else(|| anyhow::anyhow!("Saved loop_depth must be 1, 2 or 3"))?;
        return Ok((depth as u8, "settings"));
    }
    Ok((2, "default"))
}

const SWITCHES: [(&str, &str); 3] = [
    ("low_vram", "ACEMUSIC_LOW_VRAM"),
    ("split_vocab", "ACEMUSIC_SPLIT_VOCAB"),
    ("decoder_half", "ACEMUSIC_DECODER_HALF"),
];

/// `saved` is the settings file's `launch` object: `{"mode": "auto" | "manual" | "off", ...}`
/// with, in manual mode, any of `settings::LAUNCH_CHOICES`. `environment` reads a variable
/// of this process.
pub fn decide(
    hardware: &Hardware,
    flags: &Flags,
    saved: &Value,
    models: &Path,
    environment: &dyn Fn(&str) -> Option<String>,
) -> Launch {
    let recommended = plan::recommend(hardware);
    let mode = match saved["mode"].as_str() {
        Some("manual") => "manual",
        Some("off") => "off",
        _ => "auto",
    };
    let mut report = json!({
        "hardware": hardware,
        "recommended": recommended,
        "mode": mode,
        "applied": Value::Null,
        "notes": [],
    });
    let mut launch = Launch {
        arguments: vec![],
        environment: vec![],
        // An explicit --staged also applies when automatic configuration is off.
        staged: flags.staged,
        report: Value::Null,
    };
    // A Moore Threads card has no measured row to plan with, but its workers are known: the
    // MUSA build of vLLM, PyTorch audio, and the released drafter when `drafter/` is
    // installed. That is the configuration the MUSA measurements were taken with, so the
    // drafter is on by default here, unlike the NVIDIA rows whose plan decides. The
    // environment itself is prepared by hand; docs/MUSA.md has the steps.
    if recommended.is_none()
        && hardware.musa().is_some()
        && mode == "auto"
        && !flags.other_runtime
        && environment("ACEMUSIC_AUTO_CONFIG").as_deref() != Some("0")
    {
        let mut applied = serde_json::Map::new();
        let mut notes: Vec<String> = Vec::new();
        launch.arguments.extend([
            "--backend".into(),
            "pytorch".into(),
            "--lm-backend".into(),
            "vllm".into(),
        ]);
        applied.insert("language_model".into(), json!("vllm"));
        applied.insert("audio".into(), json!("pytorch"));
        let drafter = models.join("drafter");
        if flags.explicit_drafter || flags.smaller.no_drafter {
            // The caller named one, and the executor already has the flag; or it failed.
        } else if drafter.join("model.safetensors").is_file()
            && drafter.join("config.json").is_file()
        {
            launch
                .arguments
                .extend(["--drafter".into(), drafter.to_string_lossy().into_owned()]);
            applied.insert("drafter".into(), json!(drafter));
        } else {
            notes
                .push("No draft model in MODELS/drafter; the language model decodes alone.".into());
        }
        launch.staged = flags.staged || flags.smaller.staged;
        applied.insert("staged".into(), json!(launch.staged));
        report["applied"] = Value::Object(applied);
        report["notes"] = json!(notes);
        launch.report = report;
        return launch;
    }
    let off = mode == "off"
        || flags.other_runtime
        || environment("ACEMUSIC_AUTO_CONFIG").as_deref() == Some("0")
        || (recommended.is_none() && mode != "manual");
    // The page's precision switch remains a user choice when hardware tuning is off.
    // Keep explicit CLI settings and unrelated backends out of this selection.
    let mlx = recommended
        .as_ref()
        .is_some_and(|plan| plan.runtime == Runtime::Mlx);
    let saved_bits = if flags.smaller.precision {
        Some(4)
    } else {
        flags.mlx_bits.filter(|bits| mlx_precision(*bits).is_some())
    };
    let width = if mlx && !flags.other_runtime && !flags.bits {
        acemusic::models::flash_mlx_width(models, saved_bits, flags.target.is_some())
            .filter(|bits| saved_bits.is_some() || *bits != 4)
    } else {
        None
    };
    if let Some(bits) = width {
        launch.arguments.extend(["--bits".into(), bits.to_string()]);
    }
    if off {
        if let Some(precision) = width.and_then(mlx_precision) {
            report["applied"]["precision"] = json!(precision.name());
        }
        launch.report = report;
        return launch;
    }
    let mut notes: Vec<String> = recommended
        .as_ref()
        .map(|plan| plan.notes.clone())
        .unwrap_or_default();
    // The recommendation as a JSON object, with the saved manual choices laid over it.
    let mut chosen = recommended
        .as_ref()
        .map(|plan: &Plan| json!(plan))
        .unwrap_or_else(|| json!({}));
    if mode == "manual" {
        for (key, value) in saved.as_object().into_iter().flatten() {
            if value.is_null() || !acemusic::settings::LAUNCH_CHOICES.contains(&key.as_str()) {
                continue;
            }
            // The page checks what it saves; a hand-edited file may still hold a value that
            // cannot be used. It is ignored, and the note says so.
            match acemusic::settings::check_launch_choice(key, value) {
                Ok(()) => chosen[key] = value.clone(),
                Err(error) => {
                    notes.push(format!("Ignoring the saved launch choice {key}: {error}"))
                }
            }
        }
    }
    if flags.smaller.staged {
        // The plan's budgets, which are replaced here.
        notes.retain(|note| !note.starts_with("The KV cache is limited to"));
        let total = hardware.gpu().map(|gpu| gpu.total_bytes);
        for (key, value) in plan::taking_turns(total).as_object().into_iter().flatten() {
            // A small card has less for the audio models and vLLM already.
            let least = |now: f64, new: f64| json!(now.min(new));
            chosen[key] = match (chosen[key].as_f64(), value.as_f64()) {
                (Some(now), Some(new)) if value.is_f64() && now > 0.0 => least(now, new),
                _ => value.clone(),
            };
        }
    }
    if flags.smaller.precision
        && let Some(now) = chosen["precision"].as_str().and_then(Precision::parse)
        && let Some(lighter) = plan::lighter(models, now)
    {
        chosen["precision"] = json!(lighter);
    }
    if flags.smaller.no_drafter {
        chosen["with_drafter"] = json!(false);
    }
    let with_drafter = chosen["with_drafter"].as_bool();
    let mut applied = serde_json::Map::new();

    if mlx {
        if let Some(bits) = width
            && let Some(precision) = mlx_precision(bits)
        {
            if let Some(wanted) = saved_bits
                && wanted != bits
            {
                notes.push(format!(
                    "No {wanted}-bit MLX weights in this folder. Loading {bits}-bit."
                ));
            }
            applied.insert("precision".into(), json!(precision.name()));
        }
        launch.staged = flags.staged || chosen["staged"].as_bool().unwrap_or(false);
        applied.insert("staged".into(), json!(launch.staged));
        report["applied"] = Value::Object(applied);
        report["notes"] = json!(notes);
        launch.report = report;
        return launch;
    }
    if recommended
        .as_ref()
        .is_some_and(|plan| plan.runtime == Runtime::Rocm)
    {
        // Linux runs the ROCm build of vLLM; Windows has no vLLM build, so it runs the
        // captured-graph runtime from the released checkpoint. Both choices are stated, so
        // the executor cannot fall back to a runtime this host does not have.
        let language_model = plan::rocm_language_model(hardware.os);
        launch.arguments.extend([
            "--backend".into(),
            "pytorch".into(),
            "--lm-backend".into(),
            language_model.into(),
        ]);
        applied.insert("language_model".into(), json!(language_model));
        applied.insert("audio".into(), json!("pytorch"));
        launch.staged = flags.staged || chosen["staged"].as_bool().unwrap_or(false);
        applied.insert("staged".into(), json!(launch.staged));
        // vLLM's defaults assume it owns the card: its memory share is 0.92 and its cache
        // 12 GiB. The DiT and the decoder are resident beside it, so the plan's smaller
        // budgets are passed unless the caller named its own.
        if language_model == "vllm" {
            // vLLM reads the checkpoint of the wanted precision from its own folder, as it
            // does on an NVIDIA card; without --target the executor loads the bfloat16 one.
            let wanted = flags
                .precision
                .or_else(|| chosen["precision"].as_str().and_then(Precision::parse));
            if flags.target.is_none()
                && let Some(wanted) = wanted
            {
                let (folder, loaded, note) = plan::resolve_target(models, wanted);
                notes.extend(note);
                if let Some(folder) = folder {
                    if loaded != Some(Precision::Bf16) {
                        launch
                            .arguments
                            .extend(["--target".into(), folder.to_string_lossy().into_owned()]);
                    }
                    applied.insert("precision".into(), json!(loaded));
                    applied.insert("target".into(), json!(folder));
                }
            }
            if !flags.kv_cache
                && let Some(bytes) = chosen["kv_cache_memory_bytes"].as_u64()
                && bytes > 0
            {
                launch
                    .arguments
                    .extend(["--kv-cache-memory-bytes".into(), bytes.to_string()]);
                applied.insert("kv_cache_memory_bytes".into(), json!(bytes));
            }
            if !flags.gpu_memory_utilization
                && let Some(share) = chosen["gpu_memory_utilization"].as_f64()
                && share > 0.0
            {
                launch
                    .arguments
                    .extend(["--gpu-memory-utilization".into(), share.to_string()]);
                applied.insert("gpu_memory_utilization".into(), json!(share));
            }
        } else if language_model == "nanovllm" && !flags.bits && flags.target.is_none() {
            // Nano-vLLM packs MODELS/lm at load time. Only pass an explicit choice:
            // otherwise a pre-packed checkpoint determines its own width.
            let wanted = flags.precision.or_else(|| {
                if mode == "manual"
                    && saved["precision"].is_string()
                    && environment("ACEMUSIC_NANOVLLM_BITS").is_none()
                {
                    // Lowered already when the models did not start with the saved one.
                    chosen["precision"].as_str().and_then(Precision::parse)
                } else {
                    None
                }
            });
            if let Some(precision) = wanted {
                let bits = match precision {
                    Precision::Int4 => Some("4"),
                    Precision::Int8 => Some("8"),
                    Precision::Bf16 => Some("16"),
                    Precision::Fp8 | Precision::Mxfp8 => None,
                };
                if let Some(bits) = bits {
                    launch.arguments.extend(["--bits".into(), bits.into()]);
                    applied.insert("precision".into(), json!(precision));
                } else {
                    notes.push(format!(
                        "Nano-vLLM cannot pack {}. Keeping the checkpoint default.",
                        precision.name()
                    ));
                }
            }
        }
        let set = |name: &str, value: String, launch: &mut Launch| {
            if environment(name).is_none() {
                launch.environment.push((name.into(), value));
                true
            } else {
                false
            }
        };
        for (field, variable) in SWITCHES {
            // The decoder's float16 default already covers the card; only a small one
            // needs the models taking turns.
            if field == "decoder_half" {
                continue;
            }
            let wanted = chosen[field].as_bool().unwrap_or(false);
            let effective = match environment(variable) {
                Some(value) => value == "1",
                None => {
                    if wanted {
                        set(variable, "1".into(), &mut launch);
                    }
                    wanted
                }
            };
            applied.insert(field.into(), json!(effective));
        }
        if chosen["low_vram"].as_bool().unwrap_or(false)
            && let Some(gib) = chosen["audio_vram_gib"].as_f64()
            && set("ACEMUSIC_AUDIO_VRAM_GIB", gib.to_string(), &mut launch)
        {
            applied.insert("audio_vram_gib".into(), json!(gib));
        }
        compile_audio(&chosen, environment, &mut launch, &mut applied);
        report["applied"] = Value::Object(applied);
        report["notes"] = json!(notes);
        launch.report = report;
        return launch;
    }
    // Both workers default to CUDA device zero. Present the planned card as device
    // zero to the executor and its children without changing the service environment.
    if !flags.explicit_device
        && environment("CUDA_VISIBLE_DEVICES").is_none()
        && hardware
            .gpus
            .iter()
            .filter(|gpu| gpu.vendor == "nvidia")
            .count()
            > 1
        && let Some(gpu) = hardware.gpu()
        && let Some(uuid) = &gpu.cuda_uuid
    {
        launch
            .environment
            .push(("CUDA_VISIBLE_DEVICES".into(), uuid.clone()));
        applied.insert("gpu_index".into(), json!(gpu.index));
    }
    let mut target = flags.target.clone().unwrap_or_else(|| models.join("lm"));
    if flags.target.is_none() {
        let wanted = flags
            .precision
            .or_else(|| chosen["precision"].as_str().and_then(Precision::parse));
        if let Some(wanted) = wanted {
            let (folder, loaded, note) = plan::resolve_target(models, wanted);
            notes.extend(note);
            if let Some(folder) = folder {
                target = folder.clone();
                // The executor finds the full-precision model by itself.
                if loaded != Some(Precision::Bf16) {
                    launch
                        .arguments
                        .extend(["--target".into(), folder.to_string_lossy().into_owned()]);
                }
                applied.insert("precision".into(), json!(loaded));
                applied.insert("target".into(), json!(folder));
            }
        }
    }
    launch.staged = flags.staged || chosen["staged"].as_bool().unwrap_or(false);
    applied.insert("staged".into(), json!(launch.staged));
    let mut managed_drafter = false;
    let prepared = !flags.explicit_drafter
        && flags.music_drafter_target.as_ref().is_some_and(|prepared| {
            target == *prepared
                || target
                    .canonicalize()
                    .is_ok_and(|path| Some(path) == prepared.canonicalize().ok())
        });
    if prepared && with_drafter == Some(false) {
        if !flags.smaller.no_drafter {
            notes.push(
                "The prepared drafter is off (with_drafter: false); the language model decodes alone."
                    .into(),
            );
        }
    } else if !prepared && !flags.explicit_drafter && with_drafter == Some(true) {
        notes.push(
            "with_drafter is true, but no drafter is prepared for this language model; \
             `acemusic setup --with-drafter` prepares one."
                .into(),
        );
    } else if prepared {
        let cache = target.join(".acemusic/drafter");
        if cache.join("model.safetensors").is_file() && cache.join("config.json").is_file() {
            launch
                .arguments
                .extend(["--drafter".into(), cache.to_string_lossy().into_owned()]);
            applied.insert("drafter".into(), json!(cache));
            managed_drafter = true;
        } else {
            notes.push(
                "The optional drafter cache is missing. Continuing with the language model alone."
                    .into(),
            );
        }
    }
    if !flags.kv_cache
        && let Some(bytes) = chosen["kv_cache_memory_bytes"].as_u64()
    {
        // DSpark verifies a block at a time and needs more than the 512 MiB plain-decoding preset.
        let bytes =
            if managed_drafter && !(mode == "manual" && saved["kv_cache_memory_bytes"].is_u64()) {
                bytes.max(1 << 30)
            } else {
                bytes
            };
        launch
            .arguments
            .extend(["--kv-cache-memory-bytes".into(), bytes.to_string()]);
        applied.insert("kv_cache_memory_bytes".into(), json!(bytes));
    }
    if !flags.gpu_memory_utilization
        && let Some(share) = chosen["gpu_memory_utilization"].as_f64()
    {
        launch
            .arguments
            .extend(["--gpu-memory-utilization".into(), share.to_string()]);
        applied.insert("gpu_memory_utilization".into(), json!(share));
    }
    // A variable the user set, to any value, is theirs.
    let set = |name: &str, value: String, launch: &mut Launch| {
        if environment(name).is_none() {
            launch.environment.push((name.into(), value));
            true
        } else {
            false
        }
    };
    for (field, variable) in SWITCHES {
        let wanted = chosen[field].as_bool().unwrap_or(false);
        let effective = match environment(variable) {
            Some(value) => value == "1",
            None => {
                // CUDA decodes in FP16 by default. An explicit opt-out needs a zero.
                if wanted || (field == "decoder_half" && chosen[field] == false) {
                    set(variable, if wanted { "1" } else { "0" }.into(), &mut launch);
                }
                wanted
            }
        };
        applied.insert(field.into(), json!(effective));
    }
    if chosen["low_vram"].as_bool().unwrap_or(false)
        && let Some(gib) = chosen["audio_vram_gib"].as_f64()
        && set("ACEMUSIC_AUDIO_VRAM_GIB", gib.to_string(), &mut launch)
    {
        applied.insert("audio_vram_gib".into(), json!(gib));
    }
    compile_audio(&chosen, environment, &mut launch, &mut applied);
    if cfg!(windows) {
        // The Windows build of vLLM has no FlashInfer sampler, and its logs are UTF-8.
        set("VLLM_USE_FLASHINFER_SAMPLER", "0".into(), &mut launch);
        set("PYTHONUTF8", "1".into(), &mut launch);
    }
    report["applied"] = Value::Object(applied);
    report["notes"] = json!(notes);
    launch.report = report;
    launch
}

/// The saved `compile_audio` choice as `ACEMUSIC_COMPILE` for the PyTorch audio workers.
/// Without it nothing is set, so the executor keeps its own default; a variable the user
/// set wins, as for the memory switches.
fn compile_audio(
    chosen: &Value,
    environment: &dyn Fn(&str) -> Option<String>,
    launch: &mut Launch,
    applied: &mut serde_json::Map<String, Value>,
) {
    let Some(wanted) = chosen["compile_audio"].as_bool() else {
        return;
    };
    let effective = match environment("ACEMUSIC_COMPILE") {
        Some(value) => value == "1",
        None => {
            let value = if wanted { "1" } else { "0" };
            launch
                .environment
                .push(("ACEMUSIC_COMPILE".into(), value.into()));
            wanted
        }
    };
    applied.insert("compile_audio".into(), json!(effective));
}

/// One line for the service log.
pub fn summary(report: &Value) -> String {
    let gpus = report["hardware"]["gpus"].as_array();
    // Windows lists an integrated adapter before the discrete one; name the one that plans.
    let gpu = gpus
        .and_then(|gpus| {
            gpus.iter()
                .find(|gpu| matches!(gpu["vendor"].as_str(), Some("nvidia" | "apple" | "amd")))
        })
        .or_else(|| gpus.and_then(|gpus| gpus.first()))
        .unwrap_or(&Value::Null);
    let device = match gpu["name"].as_str() {
        Some(name) => format!(
            "{name}, {:.1} GiB",
            gpu["total_bytes"].as_f64().unwrap_or(0.0) / (1u64 << 30) as f64
        ),
        None => "no supported GPU found".into(),
    };
    let applied = &report["applied"];
    if applied.is_null() {
        return format!("Launch configuration: {device}; nothing chosen automatically");
    }
    if let Some(language) = applied["language_model"].as_str() {
        // A ROCm launch names both runtimes, because neither is the executor's default.
        let precision = match applied["precision"].as_str() {
            Some(precision) => format!(" at {precision}"),
            None => String::new(),
        };
        let drafter = applied["drafter"]
            .as_str()
            .map(|path| format!(", drafter {path}"))
            .unwrap_or_default();
        return format!(
            "Launch configuration ({}): {device}; language model on {language}{precision}{drafter}, audio on {}",
            report["mode"].as_str().unwrap_or("auto"),
            applied["audio"].as_str().unwrap_or("default"),
        );
    }
    let switches: Vec<&str> = SWITCHES
        .iter()
        .filter(|(field, _)| applied[*field] == true)
        .map(|(field, _)| *field)
        .collect();
    format!(
        "Launch configuration ({}): {device}; language model {}, {}{}",
        report["mode"].as_str().unwrap_or("auto"),
        applied["precision"].as_str().unwrap_or("default"),
        if applied["staged"] == true {
            "staged"
        } else {
            "streamed"
        },
        if switches.is_empty() {
            String::new()
        } else {
            format!(", {}", switches.join(", "))
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use acemusic::hardware::{Family, Gpu};

    fn computer(gib: u64, family: Family) -> Hardware {
        Hardware {
            os: "windows",
            arch: "x86_64",
            ram_bytes: Some(32 << 30),
            unified_memory: false,
            gpus: vec![Gpu {
                index: 0,
                vendor: "nvidia",
                name: "Test GPU".into(),
                family,
                total_bytes: gib << 30,
                free_bytes: None,
                cuda_uuid: None,
                driver: None,
            }],
            simulated: false,
        }
    }

    fn models(names: &[&str]) -> std::path::PathBuf {
        // Tests run at once: each call gets a folder of its own.
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let root = std::env::temp_dir().join(format!(
            "acemusic-launch-{}-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed),
            names.join("+")
        ));
        let _ = std::fs::remove_dir_all(&root);
        for name in names {
            std::fs::create_dir_all(root.join(name)).unwrap();
            std::fs::write(root.join(name).join("config.json"), "{}").unwrap();
        }
        root
    }

    fn argument<'a>(launch: &'a Launch, name: &str) -> Option<&'a str> {
        let at = launch.arguments.iter().position(|item| item == name)?;
        launch.arguments.get(at + 1).map(String::as_str)
    }

    fn moore_threads() -> Hardware {
        Hardware {
            os: "linux",
            arch: "x86_64",
            ram_bytes: Some(2 << 40),
            unified_memory: false,
            gpus: vec![Gpu {
                index: 0,
                vendor: "musa",
                name: "MTT S5000".into(),
                family: Family::Unknown,
                total_bytes: 80 << 30,
                free_bytes: None,
                cuda_uuid: None,
                driver: None,
            }],
            simulated: false,
        }
    }

    #[test]
    fn a_moore_threads_card_runs_vllm_and_the_released_drafter() {
        let root = models(&["lm", "drafter"]);
        std::fs::write(root.join("drafter/model.safetensors"), b"weights").unwrap();
        let launch = decide(
            &moore_threads(),
            &Flags::default(),
            &json!({}),
            &root,
            &|_| None,
        );
        assert_eq!(argument(&launch, "--backend"), Some("pytorch"));
        assert_eq!(argument(&launch, "--lm-backend"), Some("vllm"));
        assert_eq!(
            argument(&launch, "--drafter"),
            Some(root.join("drafter").to_str().unwrap())
        );
        assert_eq!(
            launch.report["applied"]["drafter"],
            json!(root.join("drafter"))
        );

        // Without the drafter's weights the language model runs alone, and the note says so.
        let bare = models(&["lm", "drafter"]);
        let alone = decide(
            &moore_threads(),
            &Flags::default(),
            &json!({}),
            &bare,
            &|_| None,
        );
        assert_eq!(argument(&alone, "--drafter"), None);
        assert!(
            alone.report["notes"][0]
                .as_str()
                .unwrap_or_default()
                .contains("draft"),
            "{}",
            alone.report["notes"]
        );

        // A caller's own drafter is left in place, and the automatic choice can be turned off.
        let explicit = decide(
            &moore_threads(),
            &Flags {
                explicit_drafter: true,
                ..Flags::default()
            },
            &json!({}),
            &root,
            &|_| None,
        );
        assert_eq!(argument(&explicit, "--drafter"), None);
        let off = decide(
            &moore_threads(),
            &Flags::default(),
            &json!({}),
            &root,
            &|name| (name == "ACEMUSIC_AUTO_CONFIG").then(|| "0".to_string()),
        );
        assert_eq!(argument(&off, "--backend"), None);
    }

    fn variable<'a>(launch: &'a Launch, name: &str) -> Option<&'a str> {
        launch
            .environment
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.as_str())
    }

    #[test]
    fn a_ten_gigabyte_gpu_gets_its_row() {
        let root = models(&["lm", "lm-int8", "lm-int4"]);
        let launch = decide(
            &computer(10, Family::Ampere),
            &Flags::default(),
            &json!({}),
            &root,
            &|_| None,
        );
        assert_eq!(
            argument(&launch, "--target"),
            Some(root.join("lm-int8").to_str().unwrap())
        );
        assert_eq!(
            argument(&launch, "--kv-cache-memory-bytes"),
            Some("536870912")
        );
        assert_eq!(argument(&launch, "--gpu-memory-utilization"), Some("0.3"));
        assert!(!launch.staged);
        for name in [
            "ACEMUSIC_LOW_VRAM",
            "ACEMUSIC_SPLIT_VOCAB",
            "ACEMUSIC_DECODER_HALF",
        ] {
            assert_eq!(variable(&launch, name), Some("1"), "{name}");
        }
        assert_eq!(variable(&launch, "ACEMUSIC_AUDIO_VRAM_GIB"), Some("4"));
        assert_eq!(launch.report["applied"]["precision"], "int8");
        assert_eq!(launch.report["mode"], "auto");
    }

    #[test]
    fn a_prepared_drafter_follows_its_target_and_respects_overrides() {
        let root = models(&["lm", "lm-int8"]);
        let target = root.join("lm-int8");
        let cache = target.join(".acemusic/drafter");
        std::fs::create_dir_all(&cache).unwrap();
        let mut flags = Flags {
            music_drafter_target: Some(target),
            ..Flags::default()
        };
        let launch = |flags: &Flags, saved: Value| {
            decide(&computer(10, Family::Ampere), flags, &saved, &root, &|_| {
                None
            })
        };
        std::fs::write(cache.join("model.safetensors"), []).unwrap();
        assert_eq!(argument(&launch(&flags, json!({})), "--drafter"), None);
        std::fs::write(cache.join("config.json"), "{}").unwrap();
        let ready = launch(&flags, json!({}));
        assert_eq!(argument(&ready, "--drafter"), cache.to_str());
        assert_eq!(
            argument(&ready, "--kv-cache-memory-bytes"),
            Some("1073741824")
        );
        let manual = launch(
            &flags,
            json!({"mode":"manual", "kv_cache_memory_bytes":12345}),
        );
        assert_eq!(argument(&manual, "--kv-cache-memory-bytes"), Some("12345"));
        flags.target = Some(root.join("lm"));
        assert_eq!(argument(&launch(&flags, json!({})), "--drafter"), None);
        flags.target = None;
        flags.explicit_drafter = true;
        assert_eq!(argument(&launch(&flags, json!({})), "--drafter"), None);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn what_did_not_start_is_given_up_step_by_step() {
        use super::super::fallback::Smaller;
        let root = models(&["lm", "lm-int8", "lm-int4"]);
        let target = root.join("lm");
        let cache = target.join(".acemusic/drafter");
        std::fs::create_dir_all(&cache).unwrap();
        std::fs::write(cache.join("model.safetensors"), []).unwrap();
        std::fs::write(cache.join("config.json"), "{}").unwrap();
        let start = |smaller: Smaller| {
            let flags = Flags {
                music_drafter_target: Some(target.clone()),
                smaller,
                ..Flags::default()
            };
            let card = computer(24, Family::Ada);
            decide(&card, &flags, &json!({}), &root, &|_| None)
        };
        let mut steps = Smaller::default();
        let full = start(steps);
        assert_eq!(argument(&full, "--drafter"), cache.to_str());
        assert!(!full.staged);

        steps.no_drafter = true;
        let alone = start(steps);
        assert_eq!(argument(&alone, "--drafter"), None);
        assert!(!alone.staged);
        assert_eq!(alone.report["applied"]["precision"], "bf16");

        steps.staged = true;
        let turns = start(steps);
        assert!(turns.staged);
        assert_eq!(turns.report["applied"]["low_vram"], true);
        assert_eq!(variable(&turns, "ACEMUSIC_LOW_VRAM"), Some("1"));
        assert_eq!(variable(&turns, "ACEMUSIC_AUDIO_VRAM_GIB"), Some("4"));
        // vLLM asks for as much of a large card as it does of one with 6 GB.
        assert_eq!(argument(&turns, "--gpu-memory-utilization"), Some("0.125"));
        assert_eq!(
            argument(&turns, "--kv-cache-memory-bytes"),
            Some("536870912")
        );
        assert_eq!(argument(&turns, "--target"), None);

        steps.precision = true;
        let least = start(steps);
        assert_eq!(argument(&least, "--target"), root.join("lm-int4").to_str());
        // Nothing is left, and what a small card has already is not raised.
        let report = json!({"hardware": {}, "applied": least.report["applied"]});
        let more = steps.next(
            super::super::fallback::Kind::Graphics,
            &report,
            &root,
            false,
        );
        assert_eq!(more, None);
        let small = decide(
            &computer(4, Family::Turing),
            &Flags {
                smaller: steps,
                ..Flags::default()
            },
            &json!({}),
            &root,
            &|_| None,
        );
        assert_eq!(variable(&small, "ACEMUSIC_AUDIO_VRAM_GIB"), Some("3"));

        // An AMD card gets vLLM's small share as well, and the log does not name the old one.
        let mut amd = computer(48, Family::Unknown);
        amd.gpus[0].vendor = "amd";
        amd.os = "linux";
        let flags = Flags {
            smaller: Smaller {
                staged: true,
                ..Smaller::default()
            },
            ..Flags::default()
        };
        let turns = decide(&amd, &flags, &json!({}), &root, &|_| None);
        assert!(turns.staged);
        assert_eq!(argument(&turns, "--gpu-memory-utilization"), Some("0.063"));
        assert!(!turns.report["notes"].to_string().contains("memory share"));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn nvidia_decoder_precision_matches_the_launch_report() {
        let root = models(&["lm", "lm-int8"]);
        let key = "ACEMUSIC_DECODER_HALF";
        for gib in [16, 24] {
            let decide_for = |saved: Value, override_value: Option<&str>| {
                decide(
                    &computer(gib, Family::Ada),
                    &Flags::default(),
                    &saved,
                    &root,
                    &|name| override_value.filter(|_| name == key).map(str::to_owned),
                )
            };
            let auto = decide_for(json!({}), None);
            assert_eq!(auto.report["applied"]["decoder_half"], true);
            let saved = json!({"mode": "manual", "decoder_half": false});
            let manual = decide_for(saved.clone(), None);
            assert_eq!(variable(&manual, key), Some("0"));
            assert_eq!(manual.report["applied"]["decoder_half"], false);
            let overridden = decide_for(saved, Some("1"));
            assert_eq!(variable(&overridden, key), None);
            assert_eq!(overridden.report["applied"]["decoder_half"], true);
        }
    }

    #[test]
    fn a_large_gpu_gets_no_memory_switches() {
        let root = models(&["lm"]);
        let launch = decide(
            &computer(24, Family::Ada),
            &Flags::default(),
            &json!({}),
            &root,
            &|_| None,
        );
        assert_eq!(argument(&launch, "--drafter"), None);
        let notes = launch.report["notes"].as_array().unwrap();
        assert!(
            notes
                .iter()
                .all(|note| !note.as_str().unwrap().contains("draft"))
        );
        assert_eq!(argument(&launch, "--target"), None); // the executor's own default: lm
        assert_eq!(variable(&launch, "ACEMUSIC_LOW_VRAM"), None);
        assert_eq!(launch.report["applied"]["precision"], "bf16");
        assert_eq!(launch.report["applied"]["low_vram"], false);
    }

    #[test]
    fn a_six_gigabyte_gpu_is_staged() {
        let root = models(&["lm-int4"]);
        let launch = decide(
            &computer(6, Family::Ampere),
            &Flags::default(),
            &json!({}),
            &root,
            &|_| None,
        );
        assert!(launch.staged);
        assert_eq!(launch.report["applied"]["precision"], "int4");
    }

    #[test]
    fn windows_turing_8gb_defaults_to_staged_but_respects_manual_streaming() {
        let root = models(&["lm-int4"]);
        let mut hardware = computer(8, Family::Turing);
        let launch = |machine: &Hardware, saved: Value| {
            decide(machine, &Flags::default(), &saved, &root, &|_| None)
        };
        let auto = launch(&hardware, json!({}));
        assert!(auto.staged);
        assert_eq!(auto.report["applied"]["precision"], "int4");
        assert_eq!(variable(&auto, "ACEMUSIC_LOW_VRAM"), Some("1"));
        assert!(!launch(&hardware, json!({"mode":"manual", "staged":false})).staged);
        hardware.os = "linux";
        assert!(!launch(&hardware, json!({})).staged);
        assert!(!launch(&computer(8, Family::Ampere), json!({})).staged);
        assert!(!launch(&computer(10, Family::Turing), json!({})).staged);
    }

    #[test]
    fn cuda_workers_use_the_planned_card_even_when_device_orders_differ() {
        let root = models(&["lm-int8"]);
        let mut hardware = computer(16, Family::Blackwell);
        // Deliberately list the planned card first, with a nonzero NVML index.
        let uuid = "GPU-12345678-abcd-4321-abcd-000000000001";
        hardware.gpus = acemusic::hardware::parse_nvidia_smi(&format!(
            "1, RTX 5060 Ti, 16384, 15000, 610.47, {uuid}\n\
             0, RTX 3060 Ti, 8192, 7000, 610.47, GPU-12345678-abcd-4321-abcd-000000000002"
        ));
        let mask = "CUDA_VISIBLE_DEVICES";
        let launch = |machine: &Hardware, flags: &Flags, saved: Value, visible: Option<&str>| {
            decide(machine, flags, &saved, &root, &|name| {
                visible.filter(|_| name == mask).map(str::to_owned)
            })
        };
        let flags = Flags::default();
        let auto = launch(&hardware, &flags, json!({}), None);
        assert_eq!(variable(&auto, mask), Some(uuid));
        assert_eq!(auto.report["applied"]["gpu_index"], 1);
        assert!(!auto.report.to_string().contains(uuid));
        for custom in [
            Flags {
                explicit_device: true,
                ..Flags::default()
            },
            Flags {
                other_runtime: true,
                ..Flags::default()
            },
        ] {
            assert_eq!(
                variable(&launch(&hardware, &custom, json!({}), None), mask),
                None
            );
        }
        for given in ["", "0", "1,0", uuid] {
            let overridden = launch(&hardware, &flags, json!({}), Some(given));
            assert_eq!(variable(&overridden, mask), None);
        }
        let off = launch(&hardware, &flags, json!({"mode":"off"}), None);
        assert_eq!(variable(&off, mask), None);
        // Missing identifiers must leave CUDA selection untouched.
        let identifier = hardware.gpus[0].cuda_uuid.take();
        assert_eq!(
            variable(&launch(&hardware, &flags, json!({}), None), mask),
            None
        );
        hardware.gpus[0].cuda_uuid = identifier;
        hardware.gpus.pop();
        assert_eq!(
            variable(&launch(&hardware, &flags, json!({}), None), mask),
            None
        );
    }

    #[test]
    fn flags_and_the_users_environment_win() {
        let root = models(&["lm", "lm-int8", "lm-int4"]);
        let flags = Flags {
            precision: Some(Precision::Int4),
            staged: true,
            kv_cache: true,
            ..Flags::default()
        };
        let environment = |name: &str| (name == "ACEMUSIC_SPLIT_VOCAB").then(|| "0".to_string());
        let launch = decide(
            &computer(10, Family::Ampere),
            &flags,
            &json!({}),
            &root,
            &environment,
        );
        assert_eq!(
            argument(&launch, "--target"),
            Some(root.join("lm-int4").to_str().unwrap())
        );
        assert_eq!(argument(&launch, "--kv-cache-memory-bytes"), None);
        assert!(launch.staged);
        assert_eq!(variable(&launch, "ACEMUSIC_SPLIT_VOCAB"), None);
        assert_eq!(launch.report["applied"]["split_vocab"], false);
        // An explicit --target leaves the language model alone.
        let launch = decide(
            &computer(10, Family::Ampere),
            &Flags {
                target: Some(root.join("lm")),
                ..Flags::default()
            },
            &json!({}),
            &root,
            &|_| None,
        );
        assert_eq!(argument(&launch, "--target"), None);
        assert!(launch.report["applied"]["precision"].is_null());
    }

    #[test]
    fn saved_manual_choices_lie_over_the_recommendation() {
        let root = models(&["lm", "lm-int8", "lm-int4"]);
        let saved =
            json!({"mode": "manual", "precision": "int4", "staged": true, "split_vocab": false});
        let launch = decide(
            &computer(10, Family::Ampere),
            &Flags::default(),
            &saved,
            &root,
            &|_| None,
        );
        assert_eq!(launch.report["applied"]["precision"], "int4");
        assert!(launch.staged);
        assert_eq!(variable(&launch, "ACEMUSIC_SPLIT_VOCAB"), None);
        assert_eq!(variable(&launch, "ACEMUSIC_LOW_VRAM"), Some("1")); // kept from the row
        assert_eq!(launch.report["mode"], "manual");
    }

    #[test]
    fn nothing_is_chosen_where_the_plan_does_not_apply() {
        let root = models(&["lm", "lm-int8"]);
        let untouched = |launch: Launch| {
            assert!(launch.arguments.is_empty() && launch.environment.is_empty() && !launch.staged);
            assert!(launch.report["applied"].is_null());
        };
        untouched(decide(
            &computer(10, Family::Ampere),
            &Flags::default(),
            &json!({"mode": "off"}),
            &root,
            &|_| None,
        ));
        untouched(decide(
            &computer(10, Family::Ampere),
            &Flags {
                other_runtime: true,
                ..Flags::default()
            },
            &json!({}),
            &root,
            &|_| None,
        ));
        untouched(decide(
            &computer(10, Family::Ampere),
            &Flags::default(),
            &json!({}),
            &root,
            &|name| (name == "ACEMUSIC_AUTO_CONFIG").then(|| "0".to_string()),
        ));
        let mut none = computer(10, Family::Ampere);
        none.gpus.clear();
        untouched(decide(&none, &Flags::default(), &json!({}), &root, &|_| {
            None
        }));
    }

    #[test]
    fn step_precision_accounts_for_language_model_size_and_unified_memory() {
        assert_eq!(music_mlx_bits(Some("4B"), false, None), "4");
        assert_eq!(music_mlx_bits(Some("4B"), false, Some(16 << 30)), "4");
        assert_eq!(music_mlx_bits(Some("4B"), true, Some(16 << 30)), "8");
        assert_eq!(music_mlx_bits(Some("4B"), false, Some(24 << 30)), "8");
        assert_eq!(music_mlx_bits(Some("0.6B"), false, Some(8 << 30)), "8");
        assert_eq!(music_mlx_bits(None, false, Some(16 << 30)), "8");
        assert_eq!(music_mlx_bits(None, false, Some(8 << 30)), "4");
    }

    #[test]
    fn apple_silicon_gets_only_the_order_of_the_stages() {
        let root = models(&["lm", "drafter"]);
        let mac = |chip: &str| Hardware {
            os: "macos",
            arch: "aarch64",
            ram_bytes: Some(16 << 30),
            unified_memory: true,
            gpus: vec![Gpu {
                index: 0,
                vendor: "apple",
                name: chip.into(),
                family: Family::Unknown,
                total_bytes: 16 << 30,
                free_bytes: None,
                cuda_uuid: None,
                driver: None,
            }],
            simulated: false,
        };
        let small = decide(
            &mac("Apple M2"),
            &Flags::default(),
            &json!({}),
            &root,
            &|_| None,
        );
        assert!(small.staged && small.arguments.is_empty() && small.environment.is_empty());
        assert_eq!(small.report["applied"], json!({"staged": true}));
        assert!(
            summary(&small.report).contains("Apple M2, 16.0 GiB; language model default, staged")
        );
        let large = decide(
            &mac("Apple M5 Max"),
            &Flags::default(),
            &json!({}),
            &root,
            &|_| None,
        );
        assert!(!large.staged && large.arguments.is_empty() && large.environment.is_empty());
        // A saved choice to stream anyway is kept; its other fields mean nothing here.
        let saved =
            json!({"mode": "manual", "staged": false, "low_vram": true, "precision": "int8"});
        let streamed = decide(&mac("Apple M2"), &Flags::default(), &saved, &root, &|_| {
            None
        });
        assert!(
            !streamed.staged && streamed.arguments.is_empty() && streamed.environment.is_empty()
        );
        // The width last applied with the page's switch is loaded again; --bits comes first.
        let bf16 = Flags {
            mlx_bits: Some(16),
            ..Flags::default()
        };
        let kept = decide(&mac("Apple M2"), &bf16, &json!({}), &root, &|_| None);
        assert_eq!(argument(&kept, "--bits"), Some("16"));
        assert_eq!(kept.report["applied"]["precision"], "bf16");
        assert!(summary(&kept.report).contains("language model bf16, staged"));
        let given = Flags { bits: true, ..bf16 };
        let flagged = decide(&mac("Apple M2"), &given, &json!({}), &root, &|_| None);
        assert!(flagged.arguments.is_empty());
        let unknown = Flags {
            mlx_bits: Some(3),
            ..Flags::default()
        };
        assert!(
            decide(&mac("Apple M2"), &unknown, &json!({}), &root, &|_| None)
                .arguments
                .is_empty()
        );

        // The page remembers a width across folder changes. Only fall back if
        // the new folder cannot supply it, and never change a CLI override.
        for (names, preferred, expected) in [
            (vec!["lm-mlx-4bit"], Some(8), "4"),
            (vec!["lm-mlx-8bit"], Some(8), "8"),
            (vec!["lm-mlx-8bit"], None, "8"),
            (vec!["lm-mlx-8bit", "lm-mlx-4bit"], Some(16), "4"),
            (vec!["lm", "lm-mlx-4bit"], Some(8), "8"),
            (vec!["lm", "lm-mlx-8bit"], Some(16), "16"),
        ] {
            let directory = models(&names);
            let mut flags = Flags {
                mlx_bits: preferred,
                ..Flags::default()
            };
            let choose =
                |flags: &Flags| decide(&mac("Apple M2"), flags, &json!({}), &directory, &|_| None);
            assert_eq!(argument(&choose(&flags), "--bits"), Some(expected));
            let off = decide(
                &mac("Apple M2"),
                &flags,
                &json!({"mode":"off"}),
                &directory,
                &|_| None,
            );
            assert_eq!(argument(&off, "--bits"), Some(expected));
            let env_off = decide(&mac("Apple M2"), &flags, &json!({}), &directory, &|name| {
                (name == "ACEMUSIC_AUTO_CONFIG").then(|| "0".into())
            });
            assert_eq!(argument(&env_off, "--bits"), Some(expected));
            flags.bits = true;
            assert_eq!(argument(&choose(&flags), "--bits"), None);
            let explicit = decide(
                &mac("Apple M2"),
                &flags,
                &json!({"mode":"off"}),
                &directory,
                &|_| None,
            );
            assert_eq!(argument(&explicit, "--bits"), None);
            std::fs::remove_dir_all(directory).unwrap();
        }
        let off = json!({"mode":"off"});
        let other = Flags {
            other_runtime: true,
            mlx_bits: Some(8),
            ..Flags::default()
        };
        assert!(
            decide(&mac("Apple M2"), &other, &off, &root, &|_| None)
                .arguments
                .is_empty()
        );
        let invalid = Flags {
            mlx_bits: Some(3),
            ..Flags::default()
        };
        assert!(
            decide(&mac("Apple M2"), &invalid, &off, &root, &|_| None)
                .arguments
                .is_empty()
        );
    }

    #[test]
    fn an_amd_gpu_gets_pytorch_and_the_runtime_its_host_can_run() {
        let mut amd = computer(16, Family::Unknown);
        amd.gpus[0].vendor = "amd";
        amd.gpus[0].name = "AMD Radeon RX 9060 XT".into();
        let root = models(&["lm", "dit", "decoder"]);
        let launch = decide(&amd, &Flags::default(), &json!({}), &root, &|_| None);
        // Neither choice is the executor's default, so both are stated for the launch.
        assert_eq!(argument(&launch, "--backend"), Some("pytorch"));
        // Windows has no vLLM build here, so the captured-graph runtime runs the language model.
        assert_eq!(argument(&launch, "--lm-backend"), Some("nanovllm"));
        // That runtime packs the released weights itself, so it takes no vLLM budget.
        assert_eq!(argument(&launch, "--target"), None);
        assert_eq!(argument(&launch, "--kv-cache-memory-bytes"), None);
        assert_eq!(argument(&launch, "--gpu-memory-utilization"), None);
        assert!(
            !launch.staged
                && !launch
                    .environment
                    .iter()
                    .any(|(name, _)| name == "ACEMUSIC_LOW_VRAM")
        );
        assert_eq!(launch.report["applied"]["language_model"], "nanovllm");
        assert_eq!(launch.report["applied"]["audio"], "pytorch");
        let line = summary(&launch.report);
        assert!(line.contains("AMD Radeon RX 9060 XT"), "{line}");
        assert!(
            line.contains("language model on nanovllm, audio on pytorch"),
            "{line}"
        );
        // Linux runs the ROCm build of vLLM, and the audio models share the card with it.
        amd.os = "linux";
        let linux = decide(&amd, &Flags::default(), &json!({}), &root, &|_| None);
        assert_eq!(argument(&linux, "--lm-backend"), Some("vllm"));
        assert_eq!(linux.report["applied"]["language_model"], "vllm");
        assert_eq!(
            argument(&linux, "--kv-cache-memory-bytes"),
            Some("2147483648")
        );
        assert_eq!(argument(&linux, "--gpu-memory-utilization"), Some("0.5"));
        assert!(
            summary(&linux.report).contains("language model on vllm at bf16, audio on pytorch")
        );
        // A small AMD card takes turns, so the low-VRAM switch is passed too.
        let mut small_amd = computer(8, Family::Unknown);
        small_amd.gpus[0].vendor = "amd";
        let small = decide(&small_amd, &Flags::default(), &json!({}), &root, &|_| None);
        assert_eq!(variable(&small, "ACEMUSIC_LOW_VRAM"), Some("1"));
        assert_eq!(variable(&small, "ACEMUSIC_AUDIO_VRAM_GIB"), Some("4"));
    }

    #[test]
    fn windows_rocm_forwards_explicit_precision_to_nanovllm() {
        let mut amd = computer(24, Family::Unknown);
        amd.gpus[0].vendor = "amd";
        let root = models(&["lm"]);
        let launch = |flags: &Flags, saved: Value, env: Option<&str>| {
            decide(&amd, flags, &saved, &root, &|key| {
                env.filter(|_| key == "ACEMUSIC_NANOVLLM_BITS")
                    .map(str::to_owned)
            })
        };
        let defaults = Flags::default();
        for (precision, bits) in [("int4", "4"), ("int8", "8"), ("bf16", "16")] {
            let saved = json!({"mode":"manual", "precision":precision});
            let manual = launch(&defaults, saved, None);
            assert_eq!(argument(&manual, "--bits"), Some(bits));
            assert_eq!(argument(&manual, "--target"), None);
            assert_eq!(manual.report["applied"]["precision"], precision);
        }
        // One that did not start is followed by a lighter one.
        let lighter = Flags {
            smaller: super::super::fallback::Smaller {
                precision: true,
                ..Default::default()
            },
            ..Flags::default()
        };
        std::fs::create_dir(root.join("lm-int4")).unwrap();
        std::fs::write(root.join("lm-int4/config.json"), "{}").unwrap();
        let saved = json!({"mode":"manual", "precision":"bf16"});
        let lowered = launch(&lighter, saved, None);
        assert_eq!(argument(&lowered, "--bits"), Some("4"));
        assert_eq!(lowered.report["applied"]["precision"], "int4");
        let saved = json!({"mode":"manual", "precision":"int8"});
        let cli = Flags {
            precision: Some(Precision::Bf16),
            ..Flags::default()
        };
        assert_eq!(
            argument(&launch(&cli, saved.clone(), Some("4")), "--bits"),
            Some("16")
        );
        // Leave the width to the environment or the checkpoint when appropriate.
        for untouched in [
            launch(&defaults, saved.clone(), Some("4")),
            launch(&defaults, json!({}), None),
            launch(
                &Flags {
                    target: Some(root.join("lm")),
                    ..Flags::default()
                },
                saved.clone(),
                None,
            ),
            launch(
                &Flags {
                    bits: true,
                    ..Flags::default()
                },
                saved,
                None,
            ),
        ] {
            assert_eq!(argument(&untouched, "--bits"), None);
        }
        let fp8 = launch(&defaults, json!({"mode":"manual","precision":"fp8"}), None);
        assert_eq!(argument(&fp8, "--bits"), None);
        assert!(notes(&fp8).iter().any(|line| line.contains("fp8")));
    }

    #[test]
    fn an_amd_gpu_on_linux_loads_the_precision_asked_for() {
        let mut amd = computer(16, Family::Unknown);
        amd.gpus[0].vendor = "amd";
        amd.os = "linux";
        let root = models(&["lm", "lm-int4", "dit", "decoder"]);
        // Nothing asked: the released bfloat16 checkpoint, which the executor finds itself.
        let plain = decide(&amd, &Flags::default(), &json!({}), &root, &|_| None);
        assert_eq!(argument(&plain, "--target"), None);
        assert_eq!(plain.report["applied"]["precision"], "bf16");
        let flags = Flags {
            precision: Some(Precision::Int4),
            ..Flags::default()
        };
        let launch = decide(&amd, &flags, &json!({}), &root, &|_| None);
        assert_eq!(
            argument(&launch, "--target"),
            Some(root.join("lm-int4").to_str().unwrap())
        );
        assert_eq!(launch.report["applied"]["precision"], "int4");
        let line = summary(&launch.report);
        assert!(line.contains("language model on vllm at int4"), "{line}");
        // A saved manual choice counts when this launch has no flag.
        let saved = json!({"mode": "manual", "precision": "int4"});
        let manual = decide(&amd, &Flags::default(), &saved, &root, &|_| None);
        assert_eq!(
            argument(&manual, "--target"),
            Some(root.join("lm-int4").to_str().unwrap())
        );
        // A precision that is not installed is said so, and the installed one loads.
        let flags = Flags {
            precision: Some(Precision::Int8),
            ..Flags::default()
        };
        let missing = decide(&amd, &flags, &json!({}), &root, &|_| None);
        assert!(
            missing.report["notes"]
                .as_array()
                .unwrap()
                .iter()
                .any(|note| note.as_str().unwrap().contains("lm-int8 is missing")),
            "{}",
            missing.report["notes"]
        );
        // A folder the caller named is theirs.
        let flags = Flags {
            precision: Some(Precision::Int4),
            target: Some(root.join("lm")),
            ..Flags::default()
        };
        let named = decide(&amd, &flags, &json!({}), &root, &|_| None);
        assert_eq!(argument(&named, "--target"), None);
    }

    #[test]
    fn an_amd_gpu_keeps_the_budgets_the_caller_gave() {
        let mut amd = computer(16, Family::Unknown);
        amd.gpus[0].vendor = "amd";
        amd.os = "linux";
        let root = models(&["lm", "dit", "decoder"]);
        let flags = Flags {
            kv_cache: true,
            gpu_memory_utilization: true,
            ..Flags::default()
        };
        let launch = decide(&amd, &flags, &json!({}), &root, &|_| None);
        assert_eq!(argument(&launch, "--lm-backend"), Some("vllm"));
        assert_eq!(argument(&launch, "--kv-cache-memory-bytes"), None);
        assert_eq!(argument(&launch, "--gpu-memory-utilization"), None);
    }

    #[test]
    fn missing_quantized_weights_are_reported() {
        let root = models(&["lm"]);
        let launch = decide(
            &computer(10, Family::Ampere),
            &Flags::default(),
            &json!({}),
            &root,
            &|_| None,
        );
        assert_eq!(launch.report["applied"]["precision"], "bf16");
        assert!(
            launch.report["notes"]
                .as_array()
                .unwrap()
                .iter()
                .any(|note| note.as_str().unwrap().contains("needs more GPU memory"))
        );
        assert!(summary(&launch.report).contains("language model bf16, streamed, low_vram"));
    }

    fn notes(launch: &Launch) -> Vec<&str> {
        launch.report["notes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|note| note.as_str().unwrap())
            .collect()
    }

    #[test]
    fn compile_audio_sets_acemusic_compile_only_when_saved() {
        let root = models(&["lm", "lm-int8", "lm-int4"]);
        let launch = |saved: Value, environment: &dyn Fn(&str) -> Option<String>| {
            decide(
                &computer(10, Family::Ampere),
                &Flags::default(),
                &saved,
                &root,
                environment,
            )
        };
        let on = launch(json!({"mode": "manual", "compile_audio": true}), &|_| None);
        assert_eq!(variable(&on, "ACEMUSIC_COMPILE"), Some("1"));
        assert_eq!(on.report["applied"]["compile_audio"], true);
        let off = launch(json!({"mode": "manual", "compile_audio": false}), &|_| None);
        assert_eq!(variable(&off, "ACEMUSIC_COMPILE"), Some("0"));
        assert_eq!(off.report["applied"]["compile_audio"], false);
        // Left out, nothing is passed and the report does not mention it: the executor keeps
        // its own default, and everything else is as it was.
        let reference = launch(json!({}), &|_| None);
        for saved in [
            json!({}),
            json!({"mode": "manual"}),
            json!({"mode": "manual", "compile_audio": null, "with_drafter": null}),
        ] {
            let plain = launch(saved, &|_| None);
            assert_eq!(variable(&plain, "ACEMUSIC_COMPILE"), None);
            assert!(plain.report["applied"].get("compile_audio").is_none());
            assert_eq!(plain.arguments, reference.arguments);
            assert_eq!(plain.environment, reference.environment);
            assert_eq!(plain.report["applied"], reference.report["applied"]);
            assert_eq!(plain.report["notes"], reference.report["notes"]);
        }
        // A variable the user set, to any value, is theirs.
        let user = launch(json!({"mode": "manual", "compile_audio": true}), &|name| {
            (name == "ACEMUSIC_COMPILE").then(|| "0".to_string())
        });
        assert_eq!(variable(&user, "ACEMUSIC_COMPILE"), None);
        assert_eq!(user.report["applied"]["compile_audio"], false);
        // Only a manual launch reads it.
        let auto = launch(json!({"mode": "auto", "compile_audio": true}), &|_| None);
        assert_eq!(variable(&auto, "ACEMUSIC_COMPILE"), None);
        let untouched = launch(json!({"mode": "off", "compile_audio": true}), &|_| None);
        assert!(untouched.environment.is_empty());
        // An AMD card runs the same PyTorch audio workers.
        let mut amd = computer(16, Family::Unknown);
        amd.gpus[0].vendor = "amd";
        let rocm = decide(
            &amd,
            &Flags::default(),
            &json!({"mode": "manual", "compile_audio": false}),
            &root,
            &|_| None,
        );
        assert_eq!(variable(&rocm, "ACEMUSIC_COMPILE"), Some("0"));
        assert_eq!(rocm.report["applied"]["compile_audio"], false);
    }

    #[test]
    fn with_drafter_turns_the_prepared_drafter_on_or_off() {
        let root = models(&["lm", "lm-int8"]);
        let target = root.join("lm-int8");
        let cache = target.join(".acemusic/drafter");
        std::fs::create_dir_all(&cache).unwrap();
        std::fs::write(cache.join("model.safetensors"), []).unwrap();
        std::fs::write(cache.join("config.json"), "{}").unwrap();
        let prepared = || Flags {
            music_drafter_target: Some(target.clone()),
            ..Flags::default()
        };
        let launch = |flags: &Flags, saved: Value| {
            decide(&computer(10, Family::Ampere), flags, &saved, &root, &|_| {
                None
            })
        };
        let drafted = launch(&prepared(), json!({"mode": "manual"}));
        assert_eq!(argument(&drafted, "--drafter"), cache.to_str());
        // true asks for what a prepared drafter gets anyway.
        let on = launch(&prepared(), json!({"mode": "manual", "with_drafter": true}));
        assert_eq!(on.arguments, drafted.arguments);
        assert_eq!(on.environment, drafted.environment);
        assert_eq!(on.report["applied"], drafted.report["applied"]);
        assert_eq!(on.report["notes"], drafted.report["notes"]);
        // false leaves it out, and the cache keeps the plain-decoding budget.
        let off = launch(
            &prepared(),
            json!({"mode": "manual", "with_drafter": false}),
        );
        assert_eq!(argument(&off, "--drafter"), None);
        assert_eq!(argument(&off, "--kv-cache-memory-bytes"), Some("536870912"));
        assert!(off.report["applied"].get("drafter").is_none());
        assert!(
            notes(&off)
                .iter()
                .any(|note| note.contains("with_drafter: false")),
            "{:?}",
            notes(&off)
        );
        // A drafter the caller named is theirs, whatever was saved.
        let explicit = launch(
            &Flags {
                explicit_drafter: true,
                ..prepared()
            },
            json!({"mode": "manual", "with_drafter": false}),
        );
        assert_eq!(argument(&explicit, "--drafter"), None);
        assert!(
            notes(&explicit)
                .iter()
                .all(|note| !note.contains("drafter"))
        );
        // Asked for with none prepared for this language model: the note says how to get one.
        let missing = launch(
            &Flags::default(),
            json!({"mode": "manual", "with_drafter": true}),
        );
        assert_eq!(argument(&missing, "--drafter"), None);
        assert!(
            notes(&missing)
                .iter()
                .any(|note| note.contains("acemusic setup --with-drafter")),
            "{:?}",
            notes(&missing)
        );
        // Only a manual launch reads it.
        let auto = launch(&prepared(), json!({"mode": "auto", "with_drafter": false}));
        assert_eq!(argument(&auto, "--drafter"), cache.to_str());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_saved_choice_that_cannot_be_used_is_ignored_and_named() {
        let root = models(&["lm", "lm-int8", "lm-int4", "lm-fp8", "lm-mxfp8"]);
        let saved = json!({
            "mode": "manual", "precision": "fp16", "low_vram": "yes",
            "compile_audio": 1, "split_vocab": false,
        });
        let launch = decide(
            &computer(10, Family::Ampere),
            &Flags::default(),
            &saved,
            &root,
            &|_| None,
        );
        // The recommendation stands where the saved value is unusable; the valid choice
        // beside it still counts.
        assert_eq!(launch.report["applied"]["precision"], "int8");
        assert_eq!(
            argument(&launch, "--target"),
            Some(root.join("lm-int8").to_str().unwrap())
        );
        assert_eq!(variable(&launch, "ACEMUSIC_LOW_VRAM"), Some("1"));
        assert_eq!(variable(&launch, "ACEMUSIC_SPLIT_VOCAB"), None);
        assert_eq!(variable(&launch, "ACEMUSIC_COMPILE"), None);
        let notes = notes(&launch);
        for expected in [
            r#"Ignoring the saved launch choice precision: Unknown precision "fp16"; use one of bf16, int8, int4, fp8, mxfp8"#,
            "Ignoring the saved launch choice low_vram: Invalid value for low_vram",
            "Ignoring the saved launch choice compile_audio: Invalid value for compile_audio",
        ] {
            assert!(notes.contains(&expected), "{expected} not in {notes:?}");
        }
        // Each documented precision is loaded as saved.
        for precision in Precision::ALL {
            let launch = decide(
                &computer(10, Family::Ampere),
                &Flags::default(),
                &json!({"mode": "manual", "precision": precision.name()}),
                &root,
                &|_| None,
            );
            assert_eq!(launch.report["applied"]["precision"], precision.name());
            assert!(
                launch.report["notes"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .all(|note| !note.as_str().unwrap().starts_with("Ignoring")),
                "{}",
                launch.report["notes"]
            );
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn step15_staging_honors_the_plan_and_small_unified_memory() {
        // Manual or planned staged mode applies on CUDA/ROCm even when low_vram is off.
        assert!(step15_staged(false, true, false, false, None));
        assert!(step15_staged(false, false, true, false, None));
        assert!(step15_staged(true, false, false, false, None));
        assert!(!step15_staged(false, false, false, false, None));
        // Automatic MLX stages below 24 GiB unified memory and stays resident at 24 GiB+.
        assert!(step15_staged(false, false, false, true, Some(16 << 30)));
        assert!(!step15_staged(false, false, false, true, Some(24 << 30)));
    }
}
