//! What a models folder holds, including optional audio dependencies.
use crate::addons::Addons;
use crate::plan::{self, Precision};
use serde::Serialize;
use std::path::{Path, PathBuf};

/// A reused weights directory can be complete before any Python environment exists.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Weights {
    pub step10: bool,
    pub yue2: bool,
    pub sheetsage2: bool,
    /// The encoder, tokenizer and Hissyfilter for uploads, with the BF16 language model.
    pub audio_encoder: bool,
    pub step15: Vec<(&'static str, &'static str, &'static str)>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Inspection {
    pub path: String,
    pub weights: Weights,
    pub exists: bool,
    /// Installed language-model precisions, as folders `lm`, `lm-int8`, ...
    pub precisions: Vec<Precision>,
    /// Precisions with a language model MLX quantized ahead of time: `lm-mlx-4bit`, ...
    pub mlx: Vec<Precision>,
    /// Width the MLX worker can load without a download, including on-the-fly quantization.
    pub mlx_bits: Option<u8>,
    pub step10: bool,
    pub yue2: bool,
    pub sheetsage2: bool,
    /// LM, DiT and VAE combinations that can start without a separate setup step.
    pub step15: Vec<(&'static str, &'static str, &'static str)>,
    pub dit: bool,
    pub decoder: bool,
    pub drafter: bool,
    /// Enough to make a song: a language model, the DiT and the audio decoder.
    pub complete: bool,
    /// For a wanted precision: what would be loaded, and why when it is something else.
    pub loads: Option<Precision>,
    pub note: Option<String>,
}

/// The precision an MLX width loads; MLX has no other widths.
pub fn mlx_precision(bits: u8) -> Option<Precision> {
    match bits {
        4 => Some(Precision::Int4),
        8 => Some(Precision::Int8),
        16 => Some(Precision::Bf16),
        _ => None,
    }
}

/// A full checkpoint can supply any supported width. Prefer the saved width
/// when possible, then an installed quantization, without changing settings.
pub fn mlx_width(folder: &Path, preferred: Option<u8>) -> Option<u8> {
    let wanted = preferred
        .filter(|bits| mlx_precision(*bits).is_some())
        .unwrap_or(4);
    [wanted, 4, 8].into_iter().find(|bits| {
        let precision = mlx_precision(*bits).expect("validated MLX width");
        crate::fetch::mlx_target(folder, precision)
            .join("config.json")
            .is_file()
    })
}

/// Use the same saved width for download and launch, even with auto tuning off.
/// An explicit target may live outside the managed folder.
pub fn flash_mlx_width(folder: &Path, preferred: Option<u8>, custom_target: bool) -> Option<u8> {
    let preferred = preferred.filter(|bits| mlx_precision(*bits).is_some());
    if custom_target {
        return preferred;
    }
    mlx_width(folder, preferred).or(preferred)
}

impl Inspection {
    /// A CLI width is mandatory, unlike a remembered preference.
    pub fn mlx_ready(&self, explicit: Option<&str>) -> bool {
        let available = match explicit {
            None => self.mlx_bits.is_some(),
            Some(value) => value
                .parse()
                .ok()
                .and_then(mlx_precision)
                .is_some_and(|precision| {
                    self.precisions.contains(&Precision::Bf16) || self.mlx.contains(&precision)
                }),
        };
        available && self.drafter && self.dit && self.decoder
    }
}

pub fn saved_mlx_width(settings: &serde_json::Value) -> Option<u8> {
    settings["mlx_bits"]
        .as_u64()
        .and_then(|bits| u8::try_from(bits).ok())
        .filter(|bits| mlx_precision(*bits).is_some())
}

/// The folder with models that somebody means by this one: itself, or the one in it that has them,
/// as when the folder around several is named. Flash comes before everything else.
pub fn holder(folder: &Path) -> Option<PathBuf> {
    let flash = |folder: &Path| inspect(folder, None).complete;
    let any = |folder: &Path| {
        let Weights {
            step15,
            step10,
            yue2,
            sheetsage2,
            audio_encoder,
        } = inspect(folder, None).weights;
        !step15.is_empty()
            || step10
            || yue2
            || sheetsage2
            || audio_encoder
            || !crate::llama::installed(folder).is_empty()
            || !crate::pictures::installed(folder, false).is_empty()
            || !crate::pictures::installed(folder, true).is_empty()
            || !crate::audio_catalog::installed(folder).is_empty()
    };
    if flash(folder) {
        return Some(folder.into());
    }
    let mut inside: Vec<_> = std::fs::read_dir(folder)
        .ok()?
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_dir())
        .take(200)
        .collect();
    inside.sort();
    let found = inside.iter().position(|path| flash(path));
    if let Some(at) = found {
        return Some(inside.swap_remove(at));
    }
    if any(folder) {
        return Some(folder.into());
    }
    inside.into_iter().find(|path| any(path))
}

pub fn inspect(folder: &Path, wanted: Option<Precision>) -> Inspection {
    let has = |name: &str| folder.join(name).join("config.json").is_file();
    let precisions: Vec<Precision> = Precision::ALL
        .into_iter()
        .filter(|precision| has(precision.directory()))
        .collect();
    let mlx: Vec<Precision> = Precision::ALL
        .into_iter()
        .filter(|precision| crate::fetch::mlx_folder(*precision).is_some_and(has))
        .collect();
    let decoder = has("decoder");
    let dit = has("dit");
    let (loads, note) = match wanted {
        Some(wanted) => {
            let (_, loads, note) = plan::resolve_target(folder, wanted);
            (loads, note)
        }
        None => (None, None),
    };
    let mut step15 = Vec::new();
    if folder.join("step15").is_dir() {
        for lm in crate::addons::STEP_LMS {
            for dit in crate::addons::STEP_DITS {
                for vae in crate::addons::STEP_VAES {
                    if crate::addons::Step15::new(lm, &[dit])
                        .and_then(|recipe| recipe.with_vae(vae))
                        .is_ok_and(|recipe| recipe.installed(folder))
                    {
                        step15.push((lm, dit, vae));
                    }
                }
            }
        }
    }
    let weights = Weights {
        step15,
        step10: Addons {
            step10: true,
            ..Default::default()
        }
        .files_present(folder),
        yue2: Addons {
            yue2: true,
            ..Default::default()
        }
        .files_present(folder),
        sheetsage2: Addons {
            sheetsage2: true,
            ..Default::default()
        }
        .files_present(folder),
        audio_encoder: Addons {
            audio_encoder: true,
            ..Default::default()
        }
        .files_present(folder),
    };
    // Unavailable optional PyTorch environments require setup. The shared
    // MLX environment is prepared by service start, just like Flash.
    let shared = crate::runtime::Profile::shared_mlx();
    let step15 =
        if !weights.step15.is_empty() && (shared || crate::runtime::Profile::Step15.available()) {
            weights.step15.clone()
        } else {
            Vec::new()
        };
    Inspection {
        step10: weights.step10 && (shared || crate::runtime::Profile::Step10.available()),
        yue2: weights.yue2 && (shared || crate::runtime::Profile::Yue2.available()),
        weights,
        step15,
        path: folder.to_string_lossy().into_owned(),
        exists: folder.is_dir(),
        complete: (!precisions.is_empty() || !mlx.is_empty()) && dit && decoder,
        precisions,
        mlx,
        mlx_bits: mlx_width(folder, saved_mlx_width(&crate::settings::read())),
        sheetsage2: crate::addons::sheet_ready(folder),
        dit,
        decoder,
        drafter: has("drafter"),
        loads,
        note,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_around_the_models_leads_to_them() {
        let root = tempfile::tempdir().unwrap();
        let own = root.path().join("Flash");
        assert_eq!(holder(root.path()), None);
        assert_eq!(holder(&own), None);
        for part in ["lm-int4", "dit", "decoder"] {
            assert_eq!(holder(root.path()), None);
            std::fs::create_dir_all(own.join(part)).unwrap();
            std::fs::write(own.join(part).join("config.json"), "{}").unwrap();
        }
        assert_eq!(holder(root.path()), Some(own.clone()));
        assert_eq!(holder(&own), Some(own));
    }

    #[test]
    fn a_folder_is_complete_with_a_language_model_the_dit_and_the_decoder() {
        let root = std::env::temp_dir().join(format!("acemusic-models-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let install = |name: &str| {
            std::fs::create_dir_all(root.join(name)).unwrap();
            std::fs::write(root.join(name).join("config.json"), "{}").unwrap();
        };
        assert!(!inspect(&root, None).exists);
        install("lm-int8");
        install("dit");
        let partial = inspect(&root, Some(Precision::Int8));
        assert!(partial.exists && !partial.complete && !partial.decoder);
        assert_eq!(partial.precisions, vec![Precision::Int8]);
        install("decoder");
        let complete = inspect(&root, Some(Precision::Bf16));
        assert!(complete.complete);
        // BF16 was wanted and only INT8 is installed: the substitution is reported.
        assert_eq!(complete.loads, Some(Precision::Int8));
        assert!(complete.note.unwrap().contains("loading int8 instead"));
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn mlx_width_reuses_installed_weights_unless_target_is_explicit() {
        let root =
            std::env::temp_dir().join(format!("acemusic-mlx-width-{}", uuid::Uuid::new_v4()));
        let install = |name: &str| {
            std::fs::create_dir_all(root.join(name)).unwrap();
            std::fs::write(root.join(name).join("config.json"), "{}").unwrap();
        };
        install("lm-mlx-8bit");
        assert_eq!(flash_mlx_width(&root, Some(8), false), Some(8));
        assert_eq!(flash_mlx_width(&root, Some(4), false), Some(8));
        assert_eq!(flash_mlx_width(&root, Some(4), true), Some(4));
        install("lm");
        assert_eq!(flash_mlx_width(&root, Some(8), false), Some(8));
        assert_eq!(flash_mlx_width(&root, Some(16), false), Some(16));
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn an_mlx_language_model_completes_a_folder() {
        let root = std::env::temp_dir().join(format!("acemusic-models-mlx-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        for name in ["lm-mlx-4bit", "dit", "decoder"] {
            std::fs::create_dir_all(root.join(name)).unwrap();
            std::fs::write(root.join(name).join("config.json"), "{}").unwrap();
        }
        let found = inspect(&root, None);
        assert!(found.complete && found.precisions.is_empty());
        assert_eq!(found.mlx, vec![Precision::Int4]);
        assert!(!found.mlx_ready(None));
        std::fs::create_dir_all(root.join("drafter")).unwrap();
        std::fs::write(root.join("drafter/config.json"), "{}").unwrap();
        let ready = inspect(&root, None);
        assert!(ready.mlx_ready(None) && ready.mlx_ready(Some("4")));
        assert!(!ready.mlx_ready(Some("8")) && !ready.mlx_ready(Some("16")));
        std::fs::remove_dir_all(&root).unwrap();
    }
}
