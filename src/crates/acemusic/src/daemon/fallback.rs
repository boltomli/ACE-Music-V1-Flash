//! What follows when the models do not start: the reason, and a configuration that needs less.
//!
//! The service tries that by itself, step by step, and keeps what worked for its next starts:
//! until the program, the graphics driver or the saved choices change, or somebody asks for the
//! recommended configuration again. The saved choices themselves are never changed.
use acemusic::{
    addons::STEP_MODEL,
    hardware::Hardware,
    plan::{self, Precision},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::Path;

/// In the settings file.
const SAVED: &str = "smaller";
/// Models and choices a computer remembers this for.
const MOST: usize = 8;
/// With this much more free memory than when it failed, the recommended one is tried again:
/// another program had filled the card.
const FREED: u64 = 1 << 30;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    /// The memory of the graphics card, or the only one there is.
    Graphics,
    /// The computer's own.
    Memory,
    /// The graphics driver or a program on it broke.
    Crash,
    /// The language model's kernels need a C compiler on Linux, and there is none.
    Compiler,
    Other,
}

/// What kind of failure a message tells of.
pub fn kind(cause: &str) -> Kind {
    let text = cause.to_lowercase();
    let says = |words: &[&str]| words.iter().any(|word| text.contains(word));
    if says(&[
        "defaultcpuallocator",
        "bad_alloc",
        // The same in Microsoft's words.
        "bad allocation",
        "cannot allocate memory",
        "paging file is too small",
        "winerror 1455",
        "usually when memory runs out",
    ]) || text.replace("outofmemoryerror", "").contains("memoryerror")
        || (text.contains("memory allocation of") && text.contains("bytes failed"))
    {
        Kind::Memory
    } else if says(&[
        "out of memory",
        "outofmemory",
        "out_of_memory",
        "insufficient memory",
        "not enough memory",
        "no available memory for the cache blocks",
        "desired gpu memory utilization",
        "reduce gpu memory used by other processes",
        // vLLM, when another program gives memory back while it measures its own.
        "error in memory profiling",
    ]) || (text.contains("failed to allocate") && text.contains("buffer"))
    {
        Kind::Graphics
    } else if says(&[
        "cuda error",
        "triton error",
        "launch failure",
        "acceleratorerror",
        "hip error",
        "segmentation fault",
        "access violation",
        "exited: -11",
        "exited: -6",
        "exited: 3221225477",
        "sigsegv",
        "sigabrt",
        "sigbus",
        "0xc0000005",
        "0xc0000409",
    ]) {
        Kind::Crash
    } else if says(&["failed to find c compiler"]) {
        Kind::Compiler
    } else {
        Kind::Other
    }
}

/// What is given up of the chosen configuration, in the order in which it is tried.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Smaller {
    /// The language model decodes alone.
    pub no_drafter: bool,
    /// The models take turns on the card, with the memory switches of a small one.
    pub staged: bool,
    /// The language model in the smallest precision that is installed.
    pub precision: bool,
}

impl Smaller {
    /// The next thing to give up after `kind`, or nothing when that would not help. `applied` is
    /// what the failed launch ran with, `fixed` that its precision came from the command line.
    pub fn next(self, kind: Kind, report: &Value, models: &Path, fixed: bool) -> Option<Self> {
        if kind == Kind::Compiler {
            return None;
        }
        let applied = &report["applied"];
        let model = report["model"].as_str().unwrap_or("flash");
        if model == "flash" && applied["drafter"].is_string() && !self.no_drafter {
            return Some(Self {
                no_drafter: true,
                ..self
            });
        }
        if kind == Kind::Other {
            return None;
        }
        if matches!(model, "flash" | STEP_MODEL) && applied["staged"] == false && !self.staged {
            return Some(Self {
                staged: true,
                ..self
            });
        }
        let lighter = || {
            let now = applied["precision"].as_str().and_then(Precision::parse)?;
            if report["hardware"]["unified_memory"] == true {
                // MLX rounds the released weights as it loads them.
                (now != Precision::Int4).then_some(now)
            } else {
                plan::lighter(models, now)
            }
        };
        (model == "flash" && !fixed && !self.precision && lighter().is_some()).then_some(Self {
            precision: true,
            ..self
        })
    }
}

/// A launch that did not start, and what is tried in its place.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Attempt {
    pub steps: Smaller,
    pub cause: String,
    pub kind: Kind,
    /// The computer, the program and the choices it is for.
    pub of: Value,
    /// What was free on the card when the recommended one failed.
    pub free: Option<u64>,
}

impl Attempt {
    /// The recommended configuration, whatever happened before.
    pub fn recommended(of: Value) -> Self {
        Self {
            steps: Smaller::default(),
            cause: String::new(),
            kind: Kind::Other,
            of,
            free: None,
        }
    }
}

/// What a launch depends on. Whatever changes here deserves a new try.
pub fn conditions(hardware: &Hardware, choices: &Value) -> Value {
    let gpu = hardware.gpu();
    json!({
        "version": env!("CARGO_PKG_VERSION"),
        "gpu": gpu.map(|gpu| &gpu.name),
        "bytes": gpu.map(|gpu| gpu.total_bytes),
        "driver": gpu.and_then(|gpu| gpu.driver.as_ref()),
        "choices": choices,
    })
}

fn list(saved: &Value) -> Vec<Attempt> {
    serde_json::from_value(saved[SAVED].clone()).unwrap_or_default()
}

/// What worked at the last start under the same conditions, with `free` on the card now.
pub fn remembered(saved: &Value, of: &Value, free: Option<u64>) -> Option<Attempt> {
    list(saved)
        .into_iter()
        .find(|attempt| attempt.of == *of)
        .filter(|attempt| {
            attempt
                .free
                .zip(free)
                .is_none_or(|(then, now)| now < then + FREED)
        })
}

/// Keep what started under these conditions for the next time, or forget what did not.
pub fn remember(of: &Value, attempt: Option<&Attempt>) {
    let saved = acemusic::settings::read();
    let kept = kept(list(&saved), of, attempt);
    let value = if kept.is_empty() {
        Value::Null
    } else {
        json!(kept)
    };
    if saved[SAVED] != value
        && let Err(error) = acemusic::settings::merge(&json!({SAVED: value}))
    {
        eprintln!("Saving the smaller configuration: {error}");
    }
}

fn kept(mut list: Vec<Attempt>, of: &Value, attempt: Option<&Attempt>) -> Vec<Attempt> {
    // Those of an earlier version are never used again.
    list.retain(|one| one.of != *of && one.of["version"] == of["version"]);
    list.extend(attempt.cloned());
    list.drain(..list.len().saturating_sub(MOST));
    list
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOTHING: Smaller = Smaller {
        no_drafter: false,
        staged: false,
        precision: false,
    };

    #[test]
    fn messages_people_reported_are_told_apart() {
        for (cause, expected) in [
            (
                "torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 96.00 MiB.",
                Kind::Graphics,
            ),
            (
                "ValueError: Free memory on device cuda:0 (6.1/12.0 GiB) on startup is less than the desired GPU memory utilization (0.6, 7.2 GiB). Decrease GPU memory utilization or reduce GPU memory used by other processes.",
                Kind::Graphics,
            ),
            (
                "AssertionError: Error in memory profiling. Initial free memory 73.52 GiB, current free memory 74.25 GiB. This happens when other processes sharing the same container release GPU memory while vLLM is profiling during initialization",
                Kind::Graphics,
            ),
            ("memory allocation of 49807360 bytes failed", Kind::Memory),
            (
                "OSError: [WinError 1455] The paging file is too small for this operation to complete",
                Kind::Memory,
            ),
            (
                "model worker exited: -9 (ended by the system, usually when memory runs out)",
                Kind::Memory,
            ),
            (
                "RuntimeError: [enforce fail at alloc_cpu.cpp:121] DefaultCPUAllocator: not enough memory",
                Kind::Memory,
            ),
            (
                "RuntimeError: Triton Error [CUDA]: unspecified launch failure",
                Kind::Crash,
            ),
            ("Windows fatal exception: access violation", Kind::Crash),
            (
                "RuntimeError: Failed to find C compiler. Please specify via CC environment variable or set triton.knobs.build.impl.",
                Kind::Compiler,
            ),
            ("No such file: config.json", Kind::Other),
        ] {
            assert_eq!(kind(cause), expected, "{cause}");
        }
    }

    fn folder(names: &[&str]) -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!(
            "acemusic-fallback-{}-{}",
            std::process::id(),
            names.join("+")
        ));
        for name in names {
            std::fs::create_dir_all(root.join(name)).unwrap();
            std::fs::write(root.join(name).join("config.json"), "{}").unwrap();
        }
        root
    }

    #[test]
    fn a_card_that_is_too_small_gives_up_one_thing_after_another() {
        let models = folder(&["lm", "lm-int4"]);
        let mut report =
            json!({"applied": {"drafter": "/d", "staged": false, "precision": "bf16"}});
        let first = NOTHING
            .next(Kind::Graphics, &report, &models, false)
            .unwrap();
        assert_eq!(
            first,
            Smaller {
                no_drafter: true,
                ..NOTHING
            }
        );
        report["applied"].as_object_mut().unwrap().remove("drafter");
        let second = first.next(Kind::Graphics, &report, &models, false).unwrap();
        assert!(second.staged && !second.precision);
        report["applied"]["staged"] = json!(true);
        let third = second
            .next(Kind::Graphics, &report, &models, false)
            .unwrap();
        assert!(third.precision);
        // Not when the person named the precision for this start.
        assert_eq!(second.next(Kind::Graphics, &report, &models, true), None);
        report["applied"]["precision"] = json!("int4");
        assert_eq!(third.next(Kind::Graphics, &report, &models, false), None);
        std::fs::remove_dir_all(models).unwrap();
    }

    #[test]
    fn what_a_smaller_configuration_cannot_help_is_not_tried_again() {
        let models = folder(&["lm"]);
        let resident = json!({"applied": {"staged": false, "precision": "bf16"}});
        assert_eq!(NOTHING.next(Kind::Other, &resident, &models, false), None);
        // The optional drafter can be the reason for anything.
        let drafting = json!({"applied": {"staged": true, "drafter": "/d"}});
        assert!(
            NOTHING
                .next(Kind::Other, &drafting, &models, false)
                .is_some()
        );
        // Nothing smaller is installed, nothing was planned, or the model has only one way to run.
        let staged = json!({"applied": {"staged": true, "precision": "bf16"}});
        for report in [
            staged,
            json!({"applied": null}),
            json!({"model": "yue2", "applied": {"staged": false}}),
            json!({"model": "acemusic-api", "applied": {}}),
        ] {
            assert_eq!(NOTHING.next(Kind::Graphics, &report, &models, false), None);
        }
        let step = json!({"model": STEP_MODEL, "applied": {"staged": false}});
        assert!(
            NOTHING
                .next(Kind::Memory, &step, &models, false)
                .unwrap()
                .staged
        );
        std::fs::remove_dir_all(models).unwrap();
    }

    #[test]
    fn what_worked_is_used_until_something_changes() {
        let of = |gpu: &str, version: &str| json!({"version": version, "gpu": gpu});
        let attempt = |of: Value| Attempt {
            steps: Smaller {
                staged: true,
                ..NOTHING
            },
            cause: "CUDA out of memory".into(),
            kind: Kind::Graphics,
            of,
            free: Some(6 << 30),
        };
        let one = attempt(of("A", "1"));
        let saved = json!({SAVED: kept(vec![], &one.of, Some(&one))});
        assert_eq!(
            remembered(&saved, &one.of, Some(6 << 30)),
            Some(one.clone())
        );
        assert_eq!(remembered(&saved, &one.of, None), Some(one.clone()));
        // The game that filled the card is closed.
        assert_eq!(remembered(&saved, &one.of, Some(11 << 30)), None);
        assert_eq!(remembered(&saved, &of("A", "2"), None), None);
        assert_eq!(remembered(&json!({SAVED: "nonsense"}), &one.of, None), None);
        assert_eq!(remembered(&json!({}), &one.of, None), None);

        // Another model keeps its own.
        let two = attempt(of("B", "1"));
        let both = kept(vec![one.clone()], &two.of, Some(&two));
        assert_eq!(both, [one.clone(), two.clone()]);
        assert_eq!(kept(both.clone(), &one.of, None), [two]);
        assert_eq!(kept(both, &of("A", "2"), None), []);
    }
}
