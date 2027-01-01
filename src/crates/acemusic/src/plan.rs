//! The launch configuration recommended for a computer: language-model precision, streamed
//! or staged, and the memory switches. One table, used by the service when it starts, by
//! the command line and by the desktop launcher.
use crate::hardware::{Family, Hardware};
use serde::Serialize;
use std::path::{Path, PathBuf};

const GIB: u64 = 1 << 30;
const MIB: u64 = 1 << 20;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Precision {
    Bf16,
    Int8,
    Int4,
    Fp8,
    Mxfp8,
}

impl Precision {
    pub const ALL: [Precision; 5] = [
        Precision::Bf16,
        Precision::Int8,
        Precision::Int4,
        Precision::Fp8,
        Precision::Mxfp8,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Precision::Bf16 => "bf16",
            Precision::Int8 => "int8",
            Precision::Int4 => "int4",
            Precision::Fp8 => "fp8",
            Precision::Mxfp8 => "mxfp8",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        Self::ALL
            .into_iter()
            .find(|precision| precision.name() == text)
    }

    /// The language model's folder inside the models directory.
    pub fn directory(self) -> &'static str {
        match self {
            Precision::Bf16 => "lm",
            Precision::Int8 => "lm-int8",
            Precision::Int4 => "lm-int4",
            Precision::Fp8 => "lm-fp8",
            Precision::Mxfp8 => "lm-mxfp8",
        }
    }

    /// What to load when this precision is not installed, most suitable first. Every entry
    /// needs no more memory than the one asked for and runs on the same GPUs.
    pub fn substitutes(self) -> &'static [Precision] {
        match self {
            Precision::Bf16 => &[Precision::Int8, Precision::Int4],
            Precision::Int8 => &[Precision::Int4],
            Precision::Int4 => &[],
            Precision::Fp8 => &[Precision::Int4],
            Precision::Mxfp8 => &[Precision::Fp8, Precision::Int4],
        }
    }
}

/// How well a row of the table is known.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Basis {
    /// Run on a GPU of this size.
    Measured,
    /// Run on a larger GPU with part of its memory occupied.
    Emulated,
    /// Derived from the neighbouring rows; not run.
    Estimate,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Drafter {
    Yes,
    /// It fits by the numbers, but the row was measured without one.
    Untested,
    /// Measured slower than decoding one token at a time, so it is never loaded.
    Unprofitable,
}

/// Which programs run the models; it decides which of a plan's fields mean anything.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Runtime {
    /// The vLLM language model with the PyTorch audio models, on an NVIDIA GPU.
    Vllm,
    /// MLX on Apple silicon. Only `staged` is chosen: MLX quantizes the language model
    /// when it loads it, and the memory switches belong to the other runtime.
    Mlx,
    /// An AMD GPU on ROCm: the language model in vLLM (Linux) or on the captured-graph
    /// runtime (Windows), the DiT and decoder on PyTorch.
    Rocm,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Plan {
    pub runtime: Runtime,
    /// False when the GPU is below what any row covers; the other fields then describe the
    /// smallest configuration there is.
    pub supported: bool,
    pub tier: &'static str,
    pub precision: Precision,
    /// The language model writes the whole song and leaves the GPU before the audio models
    /// start; otherwise windows are rendered while it writes.
    pub staged: bool,
    pub drafter: Drafter,
    pub low_vram: bool,
    pub split_vocab: bool,
    pub decoder_half: bool,
    pub audio_vram_gib: Option<f64>,
    pub kv_cache_memory_bytes: u64,
    pub gpu_memory_utilization: f64,
    pub basis: Basis,
    pub notes: Vec<String>,
}

struct Row {
    /// The row covers GPUs up to this size. Half a gibibyte above the nominal size, since
    /// a card sold as 8 GB reports a little less or more.
    up_to_gib: f64,
    tier: &'static str,
    precision: Precision,
    staged: bool,
    drafter: Drafter,
    low_vram: bool,
    split_vocab: bool,
    decoder_half: bool,
    audio_vram_gib: Option<f64>,
    kv_cache_mib: u64,
    gpu_memory_utilization: f64,
    basis: Basis,
}

// NVIDIA GPUs with the vLLM language model and the PyTorch audio models.
// Measured on an RTX 3080 (10 GB) and an RTX 5060 Laptop (8 GB); see backend/README.md.
// The 8 GB row's precision is replaced by FP8 or MXFP8 on the GPUs that run them.
const ROWS: [Row; 7] = [
    Row {
        up_to_gib: 5.5,
        tier: "4 GB",
        precision: Precision::Int4,
        staged: true,
        drafter: Drafter::Untested,
        low_vram: true,
        split_vocab: true,
        decoder_half: true,
        audio_vram_gib: Some(3.0),
        kv_cache_mib: 512,
        gpu_memory_utilization: 0.5,
        basis: Basis::Estimate,
    },
    Row {
        up_to_gib: 6.5,
        tier: "6 GB",
        precision: Precision::Int4,
        staged: true,
        drafter: Drafter::Untested,
        low_vram: true,
        split_vocab: true,
        decoder_half: true,
        audio_vram_gib: Some(4.0),
        kv_cache_mib: 512,
        gpu_memory_utilization: 0.5,
        basis: Basis::Emulated,
    },
    Row {
        up_to_gib: 8.5,
        tier: "8 GB",
        precision: Precision::Int4,
        staged: false,
        drafter: Drafter::Yes,
        low_vram: true,
        split_vocab: true,
        decoder_half: true,
        audio_vram_gib: Some(3.5),
        kv_cache_mib: 512,
        gpu_memory_utilization: 0.3,
        basis: Basis::Emulated,
    },
    Row {
        up_to_gib: 10.5,
        tier: "10 GB",
        precision: Precision::Int8,
        staged: false,
        drafter: Drafter::Untested,
        low_vram: true,
        split_vocab: true,
        decoder_half: true,
        audio_vram_gib: Some(4.0),
        kv_cache_mib: 512,
        gpu_memory_utilization: 0.3,
        basis: Basis::Measured,
    },
    Row {
        up_to_gib: 12.5,
        tier: "12 GB",
        precision: Precision::Int8,
        staged: false,
        drafter: Drafter::Yes,
        low_vram: true,
        split_vocab: false,
        decoder_half: true,
        audio_vram_gib: Some(4.0),
        kv_cache_mib: 1024,
        gpu_memory_utilization: 0.4,
        basis: Basis::Estimate,
    },
    Row {
        up_to_gib: 22.0,
        tier: "16 GB",
        precision: Precision::Int8,
        staged: false,
        drafter: Drafter::Yes,
        low_vram: false,
        split_vocab: false,
        decoder_half: true,
        audio_vram_gib: None,
        kv_cache_mib: 2048,
        gpu_memory_utilization: 0.5,
        basis: Basis::Estimate,
    },
    Row {
        up_to_gib: f64::INFINITY,
        tier: "24 GB",
        precision: Precision::Bf16,
        staged: false,
        drafter: Drafter::Yes,
        low_vram: false,
        split_vocab: false,
        decoder_half: true,
        audio_vram_gib: None,
        kv_cache_mib: 4096,
        gpu_memory_utilization: 0.6,
        basis: Basis::Estimate,
    },
];

/// Below this no row has been tried, not even by emulation.
const SMALLEST_GIB: f64 = 3.5;

/// The plan for an NVIDIA GPU of this size and generation.
pub fn for_gpu(total_bytes: u64, free_bytes: Option<u64>, family: Family) -> Plan {
    nvidia_plan(std::env::consts::OS, total_bytes, free_bytes, family)
}

fn nvidia_plan(os: &str, total_bytes: u64, free_bytes: Option<u64>, family: Family) -> Plan {
    let gib = total_bytes as f64 / GIB as f64;
    let row = ROWS
        .iter()
        .find(|row| gib <= row.up_to_gib)
        .expect("the last row has no upper limit");
    let mut notes = Vec::new();
    let mut precision = row.precision;
    let mut basis = row.basis;
    let mut staged = row.staged;
    if row.tier == "8 GB" {
        // The GPUs with FP8 arithmetic run an 8-bit model in the memory of this row.
        match family {
            Family::Blackwell => {
                precision = Precision::Mxfp8;
                basis = Basis::Estimate;
                notes.push(
                    "MXFP8 is chosen from the GPU's name; the installed runtime has to confirm it."
                        .into(),
                );
            }
            Family::Ada => {
                precision = Precision::Fp8;
                basis = Basis::Estimate;
                notes.push(
                    "FP8 is chosen from the GPU's name; the installed runtime has to confirm it."
                        .into(),
                );
            }
            // On Windows an RTX 2080 can hang while vLLM pauses for the first
            // audio window. Staging avoids that pause and keeps the 8 GB budget.
            Family::Turing if os == "windows" => {
                staged = true;
                basis = Basis::Estimate;
                notes.push(
                    "Staged generation avoids a warm-up failure reported on Windows with an 8 GB Turing GPU (issue #92)."
                        .into(),
                );
            }
            _ => {}
        }
    }
    let supported = gib >= SMALLEST_GIB;
    if !supported {
        notes.push(format!(
            "{gib:.1} GiB of GPU memory is below the smallest configuration tried ({SMALLEST_GIB} GiB)."
        ));
    }
    match basis {
        Basis::Estimate => notes.push(
            "This configuration is an estimate; it has not been run on a GPU of this size.".into(),
        ),
        Basis::Emulated => notes.push(
            "This configuration was run on a larger GPU with part of its memory occupied.".into(),
        ),
        Basis::Measured => {}
    }
    if let Some(free) = free_bytes
        && total_bytes.saturating_sub(free) > 2 * GIB
    {
        notes.push(format!(
            "Other programs hold {:.1} GiB of the GPU's memory; the configuration assumes most of it is free.",
            (total_bytes - free) as f64 / GIB as f64
        ));
    }
    Plan {
        runtime: Runtime::Vllm,
        supported,
        tier: row.tier,
        precision,
        staged,
        drafter: row.drafter,
        low_vram: row.low_vram,
        split_vocab: row.split_vocab,
        decoder_half: row.decoder_half,
        audio_vram_gib: row.audio_vram_gib,
        kv_cache_memory_bytes: row.kv_cache_mib * MIB,
        gpu_memory_utilization: row.gpu_memory_utilization,
        basis,
        notes,
    }
}

/// The plan for an Apple silicon chip, from its name ("Apple M2", "Apple M5 Max").
///
/// What decides it is whether the audio models render a window faster than it plays. On an
/// M2 a 768-frame window took 41 to 68 s in the DiT and 18 to 33 s in the decoder while the
/// language model wrote, and 20.48 s of new audio arrived every 70 s or more. The Max and
/// Ultra chips have several times its GPU; the bundled reference was streamed on an M5 Max.
pub fn for_apple(chip: &str) -> Plan {
    let words: Vec<&str> = chip.split_whitespace().collect();
    let large = words.iter().any(|word| matches!(*word, "Max" | "Ultra"));
    let measured = if large {
        words.contains(&"M5") && words.contains(&"Max")
    } else {
        words.contains(&"M2") && !words.contains(&"Pro")
    };
    let mut notes = Vec::new();
    if !large {
        notes.push(
            "On this chip the audio models render a window more slowly than it plays, so the song \
             is written first and rendered afterwards."
                .into(),
        );
    }
    if !measured {
        notes.push("This configuration is an estimate; it has not been run on this chip.".into());
    }
    Plan {
        runtime: Runtime::Mlx,
        supported: true,
        tier: if large {
            "Apple Max and Ultra"
        } else {
            "Apple silicon"
        },
        // What MLX loads unless the page asks for another: 4-bit, from `lm-mlx-4bit` when
        // it is installed, else quantized from `lm` as it loads.
        precision: Precision::Int4,
        staged: !large,
        drafter: Drafter::Yes,
        low_vram: false,
        split_vocab: false,
        decoder_half: false,
        audio_vram_gib: None,
        kv_cache_memory_bytes: 0,
        gpu_memory_utilization: 0.0,
        basis: if measured {
            Basis::Measured
        } else {
            Basis::Estimate
        },
        notes,
    }
}

/// Which program samples the music tokens on an AMD GPU.
///
/// Linux runs the ROCm build of vLLM, the runtime this project ships its language model for;
/// it is installed by hand (see docs/INSTALL.md) and the wheel brings its own ROCm PyTorch. Windows
/// has no vLLM build, so there the language model runs on the captured-graph runtime
/// (`backend/pytorch/nanovllm`), which needs only PyTorch, Triton and the released
/// checkpoint. Both leave the DiT and the decoder on PyTorch, and neither needs a C++ build
/// or a GGUF conversion; `--lm-backend cpp` still runs llama.cpp where a host builds it.
///
/// `daemon/launch.rs` passes the result as `--lm-backend`, so this decides the worker: the
/// import-based fallback in `backend/__init__.py` only applies when the option is absent.
pub fn rocm_language_model(os: &str) -> &'static str {
    if os == "windows" { "nanovllm" } else { "vllm" }
}

/// The plan for an AMD GPU on ROCm.
///
/// There is no vLLM build for Windows, so the language model samples on the captured-graph
/// runtime there and in vLLM on Linux (`rocm_language_model`); the DiT and decoder stay on
/// PyTorch either way. The memory switches below are estimates on this hardware.
pub fn for_rocm(os: &str, total_bytes: u64, free_bytes: Option<u64>) -> Plan {
    let gib = total_bytes as f64 / GIB as f64;
    let captured_graph = rocm_language_model(os) == "nanovllm";
    // vLLM and the two audio models share the card, so its cache and its memory share are
    // sized from the card the way the NVIDIA rows do. Both are estimates here.
    let (kv_cache_mib, gpu_memory_utilization) = match gib {
        g if g < 10.0 => (512, 0.3),
        g if g < 22.0 => (2048, 0.5),
        _ => (4096, 0.6),
    };
    let mut notes = if captured_graph {
        vec![
            "The language model runs on the captured-graph runtime from MODELS/lm and the DiT \
             and audio decoder on PyTorch; no C++ build or GGUF conversion is needed."
                .to_string(),
            "The language model is packed to 4 bits as it loads (W4A16); --bits 8 keeps a \
             rounding closer to bfloat16 and 16 loads the released weights."
                .to_string(),
        ]
    } else {
        vec![
            "The language model runs in vLLM on the ROCm build, and the DiT and audio decoder \
             on PyTorch; `acemusic setup` installs the ROCm vLLM wheel that docs/INSTALL.md names."
                .to_string(),
            "vLLM scores the released bfloat16 checkpoint from MODELS/lm; a quantized \
             compressed-tensors checkpoint can replace it with --target."
                .to_string(),
            format!(
                "The KV cache is limited to {kv_cache_mib} MiB and vLLM's memory share to \
                 {gpu_memory_utilization:.1}, because the audio models share the card."
            ),
        ]
    };
    notes.push(
        // The C++ decoder is the slow path on this machine, so it is never the default.
        "The C++ audio programs also render the DiT and the decoder, but much slower than \
         PyTorch on the same card; pass --backend cpp only where PyTorch cannot run."
            .to_string(),
    );
    notes.push(if captured_graph {
        // Measured on an RX 9060 XT, one 20-second song staged so the audio models do not
        // share the card: 500 music tokens in 8.7 s against llama.cpp's 12.9 s at Q4_K_M.
        "The language model decoded 500 music tokens in 8.7 s on an RX 9060 XT, against 12.9 s \
         for llama.cpp at 4 bits; the memory switches here are estimates."
            .to_string()
    } else {
        "This configuration is an estimate; it has not been run on an AMD GPU in vLLM.".to_string()
    });
    // Two models live on the card at once, so a small one has to take turns.
    let small = gib < 10.0;
    if free_bytes.is_some_and(|free| total_bytes.saturating_sub(free) > 2 * GIB) {
        notes.push(
            "Other programs hold more than 2 GiB of the GPU's memory; the configuration \
             assumes most of it is free."
                .to_string(),
        );
    }
    Plan {
        runtime: Runtime::Rocm,
        supported: gib >= SMALLEST_GIB,
        tier: "ROCm",
        // The captured-graph runtime packs the released weights as it loads; vLLM reads the
        // checkpoint the models folder holds, which for this row is the released bfloat16 one.
        precision: if captured_graph {
            Precision::Int4
        } else {
            Precision::Bf16
        },
        staged: gib < 6.0,
        drafter: if captured_graph {
            // The round is exact but 0.2x plain decoding on this card: the gated delta rule
            // advances one position at a time, so a verified block costs one decode per row.
            Drafter::Unprofitable
        } else {
            // DSpark under vLLM needs a build that supports its method; not tried on ROCm.
            Drafter::Untested
        },
        low_vram: small,
        split_vocab: false,
        decoder_half: small,
        audio_vram_gib: small.then_some(4.0),
        kv_cache_memory_bytes: if captured_graph {
            0
        } else {
            kv_cache_mib * MIB
        },
        gpu_memory_utilization: if captured_graph {
            0.0
        } else {
            gpu_memory_utilization
        },
        basis: Basis::Estimate,
        notes,
    }
}

/// The plan for this computer, or None where the service's own defaults apply: computers
/// with neither an NVIDIA GPU, Apple silicon nor an AMD GPU.
pub fn recommend(hardware: &Hardware) -> Option<Plan> {
    let gpu = hardware.gpu()?;
    match gpu.vendor {
        "nvidia" => Some(nvidia_plan(
            hardware.os,
            gpu.total_bytes,
            gpu.free_bytes,
            gpu.family,
        )),
        "apple" => Some(for_apple(&gpu.name)),
        "amd" => Some(for_rocm(hardware.os, gpu.total_bytes, gpu.free_bytes)),
        // A Moore Threads card runs a MUSA environment the user prepares with pip, not the
        // locked CUDA one. No row is measured for it, so this returns nothing; the launcher
        // names its workers and the released drafter itself (daemon/launch.rs), and
        // docs/MUSA.md has the manual steps.
        "musa" => None,
        _ => None,
    }
}

/// The installed language model that needs the least memory, if that is less than `now` needs.
pub fn lighter(models: &Path, now: Precision) -> Option<Precision> {
    now.substitutes().iter().rev().copied().find(|precision| {
        models
            .join(precision.directory())
            .join("config.json")
            .is_file()
    })
}

/// The settings of a plan whose models take turns on the card: those of the 6 GB row, which was
/// run, with vLLM asked for no more of a larger card than it takes of that one.
pub fn taking_turns(total_bytes: Option<u64>) -> serde_json::Value {
    let row = &ROWS[1];
    let card = total_bytes.map_or(6.0, |bytes| bytes as f64 / GIB as f64);
    let share = row.gpu_memory_utilization * (6.0 / card).min(1.0);
    serde_json::json!({
        "staged": row.staged,
        "low_vram": row.low_vram,
        "split_vocab": row.split_vocab,
        "decoder_half": row.decoder_half,
        "audio_vram_gib": row.audio_vram_gib,
        "kv_cache_memory_bytes": row.kv_cache_mib * MIB,
        "gpu_memory_utilization": (share * 1000.0).ceil() / 1000.0,
    })
}

/// The installed language model to load for a wanted precision: that precision's folder,
/// else the nearest one that needs no more memory, else the full-precision model. The
/// note says what was substituted.
pub fn resolve_target(
    models: &Path,
    wanted: Precision,
) -> (Option<PathBuf>, Option<Precision>, Option<String>) {
    let installed = |precision: Precision| {
        let folder = models.join(precision.directory());
        folder.join("config.json").is_file().then_some(folder)
    };
    if let Some(folder) = installed(wanted) {
        return (Some(folder), Some(wanted), None);
    }
    for &substitute in wanted.substitutes() {
        if let Some(folder) = installed(substitute) {
            let note = format!(
                "{} is not installed ({} is missing); loading {} instead.",
                wanted.name(),
                wanted.directory(),
                substitute.name()
            );
            return (Some(folder), Some(substitute), Some(note));
        }
    }
    if wanted != Precision::Bf16
        && let Some(folder) = installed(Precision::Bf16)
    {
        let note = format!(
            "No quantized language model is installed ({} is missing); loading the full-precision model, \
             which needs more GPU memory than this configuration assumes.",
            wanted.directory()
        );
        return (Some(folder), Some(Precision::Bf16), Some(note));
    }
    (
        None,
        None,
        Some(format!("No language model found in {}.", models.display())),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plan(gib: f64, family: Family) -> Plan {
        for_gpu((gib * GIB as f64) as u64, None, family)
    }

    #[test]
    fn sizes_as_cards_report_them_fall_in_their_row() {
        // (reported GiB, tier): cards report a little less than their nominal size.
        for (gib, tier) in [
            (4.0, "4 GB"),
            (5.9, "6 GB"),
            (6.0, "6 GB"),
            (7.6, "8 GB"),
            (8.0, "8 GB"),
            (9.8, "10 GB"),
            (10.0, "10 GB"),
            (11.0, "12 GB"),
            (12.0, "12 GB"),
            (15.6, "16 GB"),
            (16.0, "16 GB"),
            (20.0, "16 GB"),
            (23.99, "24 GB"),
            (48.0, "24 GB"),
        ] {
            assert_eq!(plan(gib, Family::Ampere).tier, tier, "{gib} GiB");
        }
    }

    #[test]
    fn the_decided_defaults() {
        let ten = plan(10.0, Family::Ampere);
        assert_eq!(
            (ten.precision, ten.staged, ten.split_vocab, ten.low_vram),
            (Precision::Int8, false, true, true)
        );
        assert_eq!(ten.basis, Basis::Measured);
        let sixteen = plan(16.0, Family::Ada);
        assert_eq!(
            (sixteen.precision, sixteen.low_vram, sixteen.split_vocab),
            (Precision::Int8, false, false)
        );
        let large = plan(24.0, Family::Ada);
        assert_eq!((large.precision, large.low_vram), (Precision::Bf16, false));
        let six = plan(6.0, Family::Ampere);
        assert_eq!((six.precision, six.staged), (Precision::Int4, true));
    }

    #[test]
    fn eight_gigabytes_takes_the_format_the_gpu_runs() {
        assert_eq!(plan(8.0, Family::Blackwell).precision, Precision::Mxfp8);
        assert_eq!(plan(8.0, Family::Ada).precision, Precision::Fp8);
        assert_eq!(plan(8.0, Family::Ampere).precision, Precision::Int4);
        assert_eq!(plan(8.0, Family::Unknown).precision, Precision::Int4);
        // Other rows keep their precision whatever the generation.
        assert_eq!(plan(10.0, Family::Blackwell).precision, Precision::Int8);
    }

    #[test]
    fn windows_turing_eight_gib_recommends_staged_generation() {
        let mut hardware = Hardware {
            os: "windows",
            arch: "x86_64",
            ram_bytes: Some(32 << 30),
            unified_memory: false,
            gpus: vec![crate::hardware::Gpu {
                index: 0,
                vendor: "nvidia",
                name: "RTX 2080".into(),
                family: Family::Turing,
                total_bytes: 8 * GIB,
                free_bytes: None,
                cuda_uuid: None,
                driver: None,
            }],
            simulated: false,
        };
        let staged = recommend(&hardware).unwrap();
        assert!(staged.staged);
        assert_eq!(staged.precision, Precision::Int4);
        assert_eq!(staged.basis, Basis::Estimate);
        assert!(staged.notes.iter().any(|note| note.contains("issue #92")));
        hardware.os = "linux";
        assert!(!recommend(&hardware).unwrap().staged);
        hardware.os = "windows";
        hardware.gpus[0].family = Family::Ampere;
        assert!(!recommend(&hardware).unwrap().staged);
        hardware.gpus[0].family = Family::Turing;
        hardware.gpus[0].total_bytes = 10 * GIB;
        assert!(!recommend(&hardware).unwrap().staged);
    }

    #[test]
    fn an_amd_gpu_keeps_pytorch_audio_and_low_vram_only_when_small() {
        let large = for_rocm("windows", 16 << 30, None);
        assert_eq!(large.runtime, Runtime::Rocm);
        assert!(large.supported);
        assert!(!large.low_vram && !large.staged && !large.split_vocab);
        assert_eq!(large.audio_vram_gib, None);
        // The captured-graph runtime has no vLLM budget to set.
        assert_eq!(
            (large.kv_cache_memory_bytes, large.gpu_memory_utilization),
            (0, 0.0)
        );
        let small = for_rocm("windows", 8 << 30, None);
        assert!(small.low_vram && small.decoder_half);
        assert_eq!(small.audio_vram_gib, Some(4.0));
        // Both models on one small card do not streamed; a tiny one is staged.
        assert!(for_rocm("windows", 5 << 30, None).staged);
        assert!(!for_rocm("windows", 16 << 30, Some(16 << 30)).staged);
    }

    #[test]
    fn windows_runs_the_captured_graph_and_linux_the_rocm_vllm() {
        // `daemon/launch.rs` passes this as `--lm-backend`, so it decides the worker on an
        // AMD GPU: the released checkpoint packed at load on Windows, vLLM on Linux.
        assert_eq!(rocm_language_model("windows"), "nanovllm");
        assert_eq!(rocm_language_model("linux"), "vllm");
        assert_eq!(
            for_rocm("windows", 16 << 30, None).precision,
            Precision::Int4
        );
        // vLLM reads the released checkpoint, which is the only one `acemusic download`
        // fetches for ROCm, so its row is bfloat16.
        assert_eq!(for_rocm("linux", 16 << 30, None).precision, Precision::Bf16);
        let notes = for_rocm("windows", 16 << 30, None).notes.join(" ");
        assert!(notes.contains("captured-graph runtime"), "{notes}");
        assert!(!notes.contains("Q4_K_M"), "{notes}");
        let linux = for_rocm("linux", 16 << 30, None);
        let notes = linux.notes.join(" ");
        assert!(notes.contains("vLLM"), "{notes}");
        assert!(!notes.contains("GGUF"), "{notes}");
        // Its draft model is exact but unprofitable, so the plan says not to ask for it.
        assert_eq!(
            for_rocm("windows", 16 << 30, None).drafter,
            Drafter::Unprofitable
        );
        // DSpark under vLLM needs a build that supports it, which was not tried on ROCm.
        assert_eq!(linux.drafter, Drafter::Untested);
    }

    #[test]
    fn the_rocm_vllm_budget_follows_the_card_size() {
        // vLLM and the two audio models share the card, so the cache and the memory share
        // are sized the way the NVIDIA rows size them.
        let eight = for_rocm("linux", 8 << 30, None);
        assert_eq!(
            (eight.kv_cache_memory_bytes, eight.gpu_memory_utilization),
            (512 * MIB, 0.3)
        );
        let sixteen = for_rocm("linux", 16 << 30, None);
        assert_eq!(
            (
                sixteen.kv_cache_memory_bytes,
                sixteen.gpu_memory_utilization
            ),
            (2048 * MIB, 0.5)
        );
        let large = for_rocm("linux", 24 << 30, None);
        assert_eq!(
            (large.kv_cache_memory_bytes, large.gpu_memory_utilization),
            (4096 * MIB, 0.6)
        );
        // The captured-graph runtime has no such budget, whatever the card.
        assert_eq!(for_rocm("windows", 24 << 30, None).kv_cache_memory_bytes, 0);
    }

    #[test]
    fn apple_chips_stream_only_with_a_large_gpu() {
        for (chip, staged, basis) in [
            ("Apple M1", true, Basis::Estimate),
            ("Apple M2", true, Basis::Measured),
            ("Apple M2 Pro", true, Basis::Estimate),
            ("Apple M4 Pro", true, Basis::Estimate),
            ("Apple M2 Max", false, Basis::Estimate),
            ("Apple M5 Max", false, Basis::Measured),
            ("Apple M2 Ultra", false, Basis::Estimate),
            ("Apple silicon", true, Basis::Estimate),
        ] {
            let plan = for_apple(chip);
            assert_eq!((plan.staged, plan.basis), (staged, basis), "{chip}");
            assert_eq!(plan.runtime, Runtime::Mlx);
            assert!(!plan.low_vram && !plan.split_vocab && !plan.decoder_half);
        }
        assert_eq!(plan(10.0, Family::Ampere).runtime, Runtime::Vllm);
    }

    #[test]
    fn too_small_a_gpu_is_said_so() {
        let small = plan(2.0, Family::Unknown);
        assert!(!small.supported);
        assert!(
            small
                .notes
                .iter()
                .any(|note| note.contains("below the smallest"))
        );
        assert!(plan(4.0, Family::Unknown).supported);
    }

    #[test]
    fn memory_held_by_other_programs_is_noted() {
        let busy = for_gpu(10 * GIB, Some(6 * GIB), Family::Ampere);
        assert!(
            busy.notes
                .iter()
                .any(|note| note.contains("Other programs hold 4.0 GiB"))
        );
        let idle = for_gpu(10 * GIB, Some(9 * GIB), Family::Ampere);
        assert!(
            !idle
                .notes
                .iter()
                .any(|note| note.contains("Other programs"))
        );
    }

    #[test]
    fn the_installed_model_nearest_the_wanted_one_is_loaded() {
        let root = std::env::temp_dir().join(format!("acemusic-plan-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let install = |name: &str| {
            std::fs::create_dir_all(root.join(name)).unwrap();
            std::fs::write(root.join(name).join("config.json"), "{}").unwrap();
        };
        assert_eq!(resolve_target(&root, Precision::Int8).0, None);
        install("lm");
        let (folder, precision, note) = resolve_target(&root, Precision::Int8);
        assert_eq!(
            (folder, precision),
            (Some(root.join("lm")), Some(Precision::Bf16))
        );
        assert!(note.unwrap().contains("needs more GPU memory"));
        install("lm-int4");
        let (folder, precision, note) = resolve_target(&root, Precision::Mxfp8);
        assert_eq!(
            (folder, precision),
            (Some(root.join("lm-int4")), Some(Precision::Int4))
        );
        assert!(note.unwrap().contains("loading int4 instead"));
        install("lm-int8");
        assert_eq!(
            resolve_target(&root, Precision::Int8),
            (Some(root.join("lm-int8")), Some(Precision::Int8), None)
        );
        // A full-precision request never loads something else silently.
        assert_eq!(
            resolve_target(&root, Precision::Bf16).1,
            Some(Precision::Bf16)
        );
        std::fs::remove_dir_all(&root).unwrap();
    }
}
