//! The list itself: what each catalogue of the program knows of its models, in one form. Nothing
//! here asks the network, and nothing is said that no catalogue says.
use super::super::{
    App, audiocpp, encoder,
    pictures::{self, models_root},
    saved_settings, switch,
};
use acemusic::{
    addons::{self, Addons, Step15},
    audio_catalog, audio_install, audio_models,
    hardware::{self, Hardware},
    language, llama, plan,
    runtime::Profile,
};
use anyhow::Result;
use serde_json::{Value, json};
use std::path::Path;

/// What models are for, in the order they are listed, with the words for it.
pub(in crate::daemon) const KINDS: [(&str, &str); 13] = [
    ("music", "songs"),
    ("picture", "artwork and pictures"),
    ("video", "video clips"),
    ("speech", "text read aloud"),
    ("sound", "sound effects"),
    ("stems", "a song taken apart into its tracks"),
    ("notes", "the notes of a track as MIDI"),
    ("voice", "another voice for a vocal"),
    ("singing", "new words sung to the same notes"),
    ("words", "lyrics or captions heard from a recording"),
    ("cover", "the melody and chords of a recording, for covers"),
    ("encoder", "edits of uploaded songs"),
    ("writing", "words and this assistant"),
];

/// How a model is installed and put to use.
#[derive(Clone, Debug)]
pub(in crate::daemon) enum Way {
    /// The music model of this program, in the size that fits the computer.
    Flash,
    /// The other music models: their parts, and the launch settings that choose them.
    Parts(Addons, Value),
    /// What reads the score of a recording.
    Cover,
    Encoder,
    /// audio.cpp runs it.
    Audio,
    /// stable-diffusion.cpp draws with it.
    Picture,
    /// llama.cpp writes with it.
    Writer,
    /// The ACE Music API, by the launch settings that choose it.
    Songs(Value),
    /// A provider of video clips.
    Clips,
}

#[derive(Clone, Debug)]
pub(in crate::daemon) struct Model {
    pub id: String,
    pub name: String,
    pub kind: &'static str,
    pub about: String,
    pub way: Way,
    /// For a model that runs online: its key is there.
    pub installed: bool,
    pub used: bool,
    pub recommended: bool,
    /// Bytes to download, with the program that runs it. Nothing when only the hub knows them.
    pub bytes: Option<u64>,
    /// For a model of audio.cpp: its family, and the bytes of its weights, which is about what
    /// it needs in memory.
    pub family: String,
    pub size: Option<u64>,
    pub license: String,
    /// Commercial use: `yes`, `conditional`, `no`, or `unknown` when nobody says it.
    pub commercial: String,
    pub page: String,
    /// The hub gives it only to an account that accepted its terms.
    pub gated: bool,
    /// Runs at a provider, with the user's own key and for their money.
    pub online: bool,
    /// Who is paid for it.
    pub provider: String,
    /// Packages for Python come with it, whose size is not known before.
    pub packages: bool,
    /// Why it cannot run here.
    pub reason: Option<String>,
    /// What to know before.
    pub note: Option<&'static str>,
}

impl Model {
    pub fn new(
        id: impl Into<String>,
        name: impl Into<String>,
        kind: &'static str,
        way: Way,
    ) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            kind,
            about: String::new(),
            way,
            installed: false,
            used: false,
            recommended: false,
            bytes: Some(0),
            family: String::new(),
            size: None,
            license: String::new(),
            commercial: "unknown".into(),
            page: String::new(),
            gated: false,
            online: false,
            provider: String::new(),
            packages: false,
            reason: None,
            note: None,
        }
    }

    /// The licence, with what matters most of it.
    pub fn terms(&self) -> String {
        let named = self.license.to_lowercase().contains("non-commercial");
        match self.commercial.as_str() {
            "no" if !named => format!("{} (non-commercial)", self.license)
                .trim_start()
                .to_owned(),
            _ if self.license.is_empty() && !self.online => format!("See {}", self.page),
            _ => self.license.clone(),
        }
    }

    pub fn shown(&self) -> Value {
        json!({
            "id": self.id, "name": self.name, "kind": self.kind, "about": self.about,
            "installed": self.installed, "used": self.used, "recommended": self.recommended,
            "download": if self.installed { Some(0) } else { self.bytes },
            "family": self.family, "size": self.size,
            "packages": self.packages && !self.installed,
            "license": self.license, "commercial": self.commercial, "page": self.page,
            "gated": self.gated, "online": self.online, "provider": self.provider,
            "reason": self.reason, "note": self.note,
        })
    }
}

pub(in crate::daemon) fn all(app: &App) -> Result<Vec<Model>> {
    let root = models_root(app)?;
    let mut list = music(app, &root)?;
    list.extend(audio(app, &root));
    list.extend(drawing(app)?);
    list.extend(writing(&root));
    list.push(cover(&root));
    list.push(encoder(app)?);
    let place = |kind: &str| KINDS.iter().position(|(one, _)| *one == kind);
    list.sort_by_key(|model| {
        (
            place(model.kind),
            !model.used,
            !model.installed,
            !model.recommended,
        )
    });
    Ok(list)
}

const FLASH_TERMS: &str = "ACE Music v1 Flash Community License Agreement";

/// The combinations of ACE-Step 1.5 that are offered, the suggested one first. Any other that is
/// on the disk is listed too.
const STEPS: [(&str, &str); 4] = [
    (addons::DEFAULT_LM, addons::DEFAULT_DIT),
    ("4B", "xl-turbo"),
    ("0.6B", "sft"),
    ("0.6B", "turbo"),
];

fn step_id(lm: &str, dit: &str, vae: &str) -> String {
    let vae = if vae == addons::DEFAULT_VAE {
        String::new()
    } else {
        format!("-{vae}")
    };
    format!("{}-{lm}-{dit}{vae}", addons::STEP_MODEL).to_lowercase()
}

fn step_name(lm: &str, dit: &str, vae: &str) -> String {
    let dit = dit
        .replace("xl-", "XL ")
        .replace("sft", "SFT")
        .replace("turbo", "Turbo");
    let vae = if vae == addons::DEFAULT_VAE {
        ""
    } else {
        " · ScragVAE"
    };
    format!("ACE-Step 1.5 · {lm} · {dit}{vae}")
}

/// The id of the music model in use. One that did not load is not, so that it can be tried again.
fn playing(app: &App) -> Option<String> {
    let failed = app.info.lock().unwrap()["readiness"] == "failed";
    (!failed).then(|| loaded(&app.launch))
}

/// The music model of a launch, by its id in this list.
pub(super) fn loaded(launch: &Value) -> String {
    let text = |name: &str, usual: &str| launch[name].as_str().unwrap_or(usual).to_owned();
    match launch["model"].as_str() {
        Some(addons::API_MODEL) => text("api_model", addons::API_VERSIONS[0]),
        Some("audiocpp") => text("audiocpp", ""),
        Some(addons::STEP_MODEL) => step_id(
            &text("step_lm", addons::DEFAULT_LM),
            &text("step_dit", addons::DEFAULT_DIT),
            &text("step_vae", addons::DEFAULT_VAE),
        ),
        Some(model) => model.to_owned(),
        None => "flash".into(),
    }
}

/// What speaks against the music models of this computer, as far as it was tried.
fn caution(hardware: &Hardware) -> Option<&'static str> {
    if hardware.gpu().is_none() {
        return Some("No graphics card was found here. The ACE Music API needs none.");
    }
    plan::recommend(hardware)
        .is_some_and(|plan| !plan.supported)
        .then_some("This graphics card is smaller than those that were tried. It may not have enough memory.")
}

/// Why the Python packages of a music model cannot be set up here, which `runtime` would find out
/// only after the download.
pub(super) fn no_packages(hardware: &Hardware, profile: Profile) -> Option<String> {
    let vendor = hardware.gpu().map(|gpu| gpu.vendor);
    let why = match (hardware.os, vendor) {
        ("macos", _) => return None,
        (_, None) => "it needs a graphics card, and none was found",
        (_, Some("musa")) | ("windows", Some("amd")) => {
            "its Python packages have to be set up by hand for this graphics card, as docs/INSTALL.md says"
        }
        _ => return None,
    };
    (!profile.preferred().available()).then(|| why.into())
}

fn music(app: &App, root: &Path) -> Result<Vec<Model>> {
    let found = switch::installed(app)?;
    let mut list = vec![Model {
        about: "The default for a wide range of genres, detailed prompts and experimental sounds. It plays while it is made.".into(),
        installed: found["flash"] == true,
        recommended: true,
        bytes: None,
        license: FLASH_TERMS.into(),
        commercial: audio_catalog::commercial("ace_music").into(),
        page: "https://huggingface.co/ACE-Music/ACE-Music-V1-Flash".into(),
        packages: Profile::Flash.python().is_none(),
        reason: no_packages(hardware::known(), Profile::Flash).filter(|_| found["flash"] != true),
        note: caution(hardware::known()),
        ..Model::new("flash", "ACE Music V1 Flash", "music", Way::Flash)
    }];

    let mut steps: Vec<(String, String, String)> = STEPS
        .map(|(lm, dit)| (lm.into(), dit.into(), addons::DEFAULT_VAE.into()))
        .into();
    let here: Vec<(String, String, String)> = serde_json::from_value(found["step15"].clone())?;
    for one in &here {
        if !steps.contains(one) {
            steps.push(one.clone());
        }
    }
    for (lm, dit, vae) in steps {
        let step = Step15::new(&lm, &[&dit])?.with_vae(&vae)?;
        let parts = Addons {
            step: Some(step),
            ..Default::default()
        };
        let launch =
            json!({"model": addons::STEP_MODEL, "step_lm": lm, "step_dit": dit, "step_vae": vae});
        let pace = if dit.ends_with("turbo") {
            "Turbo takes 8 steps."
        } else {
            "SFT takes 50 steps."
        };
        list.push(Model {
            about: format!(
                "For covers from a recording and new arrangements, and for songs. {pace}"
            ),
            installed: here.contains(&(lm.clone(), dit.clone(), vae.clone())),
            recommended: (lm.as_str(), dit.as_str()) == STEPS[0],
            license: "MIT".into(),
            commercial: "yes".into(),
            page: "https://huggingface.co/ACE-Music/Ace-Step1.5".into(),
            ..part(
                root,
                parts,
                Profile::Step15,
                step_id(&lm, &dit, &vae),
                &step_name(&lm, &dit, &vae),
                launch,
            )
        });
    }
    let step10 = Addons {
        step10: true,
        ..Default::default()
    };
    list.push(Model {
        about: "Makes songs directly from tags and lyrics, without a music language model.".into(),
        installed: found["step10"] == true,
        license: "Apache-2.0".into(),
        commercial: "yes".into(),
        page: "https://huggingface.co/ACE-Music/ACE-Step-v1-3.5B".into(),
        ..part(
            root,
            step10,
            Profile::Step10,
            addons::STEP10_MODEL.into(),
            "ACE-Step 1.0",
            json!({"model": addons::STEP10_MODEL}),
        )
    });
    let yue2 = Addons {
        yue2: true,
        ..Default::default()
    };
    list.push(Model {
        about: "Mandarin pop with melody and chords, melody alone or no score. On a graphics card it needs 8 GB.".into(),
        installed: found["yue2"] == true,
        license: "CC-BY-NC-4.0".into(),
        commercial: "no".into(),
        page: "https://huggingface.co/m-a-p/YuE2-3B".into(),
        ..part(root, yue2, Profile::Yue2, "yue2".into(), "YuE2", json!({"model": "yue2"}))
    });
    for (version, name) in addons::API_VERSIONS
        .into_iter()
        .zip(["ACE Music V1", "ACE Music V1.1 Preview"])
    {
        let launch = json!({"model": addons::API_MODEL, "api_model": version});
        list.push(Model {
            about: "Songs made online by the ACE Music API and billed per song. It needs no graphics card."
                .into(),
            installed: found["api"]["key"] == true,
            online: true,
            provider: "ACE Music API".into(),
            page: found["api"]["prices"].as_str().unwrap_or("").into(),
            ..Model::new(version, name, "music", Way::Songs(launch))
        });
    }
    let used = playing(app);
    for model in &mut list {
        // One that runs online makes nothing until its key is there.
        model.used = used.as_ref() == Some(&model.id) && (model.installed || !model.online);
    }
    Ok(list)
}

/// A music model made of parts, with what is still missing of them.
fn part(
    root: &Path,
    parts: Addons,
    profile: Profile,
    id: String,
    name: &str,
    launch: Value,
) -> Model {
    Model {
        bytes: Some(missing(parts, root)),
        packages: profile.preferred().python().is_none(),
        reason: no_packages(hardware::known(), profile),
        note: caution(hardware::known()),
        ..Model::new(id, name, "music", Way::Parts(parts, launch))
    }
}

pub(super) fn missing(parts: Addons, root: &Path) -> u64 {
    parts
        .preview_by_directory(root)
        .into_iter()
        .map(|(_, bytes)| bytes)
        .sum()
}

pub(super) const SHEET: Addons = Addons {
    step10: false,
    yue2: false,
    sheetsage2: true,
    audio_encoder: false,
    step: None,
};

fn cover(root: &Path) -> Model {
    let used = saved_settings()["sheetsage2"]
        .as_str()
        .is_some_and(|folder| Path::new(folder).is_dir());
    Model {
        about: "Reads the melody and chords of a recording as a score, which Flash and YuE2 play in another style.".into(),
        installed: used || addons::sheet_ready(root),
        used,
        recommended: true,
        bytes: Some(missing(SHEET, root)),
        license: "CC-BY-NC-4.0".into(),
        commercial: "no".into(),
        page: "https://huggingface.co/m-a-p/SheetSage2".into(),
        packages: true,
        ..Model::new("sheetsage2", "SheetSage2", "cover", Way::Cover)
    }
}

pub(super) const ENCODER: &str = "audio-encoder";

fn encoder(app: &App) -> Result<Model> {
    let state = encoder::overview(app)?;
    let installed = state["installed"] == true;
    Ok(Model {
        about: "Lets Flash go on from an uploaded recording, or make a part of it anew.".into(),
        installed,
        used: installed,
        recommended: true,
        bytes: state["download"].as_u64(),
        license: format!("{FLASH_TERMS}; research, learning and personal use only"),
        commercial: "no".into(),
        page: "https://huggingface.co/mcnameface/ACE-Music-v1-Flash-MS2-Latent-Encoder".into(),
        ..Model::new(
            ENCODER,
            "Audio encoder for uploads",
            "encoder",
            Way::Encoder,
        )
    })
}

/// What the kinds of audio.cpp are called here.
fn kind_of(kind: &str) -> Option<&'static str> {
    Some(match kind {
        "music" => "music",
        "tts" => "speech",
        "sfx" => "sound",
        "sep" => "stems",
        "midi" => "notes",
        "svc" => "voice",
        "svs" => "singing",
        "asr" => "words",
        _ => return None,
    })
}

/// One of each kind to begin with: those of the guide with clear terms.
const AUDIO_FIRST: [&str; 7] = [
    "supertonic",
    "moss-sfx",
    "htdemucs",
    "rosvot",
    "soulx-svc",
    "soulx-svs",
    "cpp-asr-qwen3_asr_1_7b_q8_0",
];

fn audio(app: &App, root: &Path) -> Vec<Model> {
    let mut here = audiocpp::installed(root);
    let cards = audio_models::cards();
    let engine = if audiocpp::engine_installed() {
        0
    } else {
        audio_install::asset()
            .ok()
            .flatten()
            .map_or(0, |asset| asset.size)
    };
    let mut chosen = vec![];
    if app.launch["model"] == "audiocpp" {
        chosen.extend(playing(app));
    }
    for kind in audiocpp::TOOLS.iter().chain(&audiocpp::SOUNDS) {
        chosen.extend(audiocpp::chosen(root, kind));
    }
    let mut list = vec![];
    for (id, card) in cards.as_object().into_iter().flatten() {
        let Some(kind) = kind_of(card["kind"].as_str().unwrap_or_default()) else {
            continue;
        };
        if card["download_only"] == true {
            continue;
        }
        let text = |name: &str| card[name].as_str().unwrap_or_default();
        let found = here
            .iter()
            .position(|one| one.id == *id)
            .map(|at| here.swap_remove(at));
        list.push(Model {
            about: text("description").into(),
            installed: found.is_some(),
            used: chosen.contains(id),
            recommended: AUDIO_FIRST.contains(&id.as_str()),
            bytes: card["size"].as_u64().map(|size| size + engine),
            family: text("family").into(),
            size: card["size"].as_u64(),
            license: found
                .as_ref()
                .and_then(|one| one.license.clone())
                .or_else(|| audio_catalog::license_of(id).map(String::from))
                .or_else(|| (text("family") == "ace_music").then(|| FLASH_TERMS.into()))
                .unwrap_or_default(),
            commercial: card["ranking"]["commercial"]
                .as_str()
                .unwrap_or("unknown")
                .into(),
            page: match text("repo") {
                "" => String::new(),
                repo => format!("https://huggingface.co/{repo}"),
            },
            gated: card["gated"] == true,
            reason: cannot_run(found.as_ref()),
            note: (kind == "singing")
                .then_some("It reads the notes with ROSVOT, so rosvot has to be installed too."),
            ..Model::new(id.as_str(), audio_name(id, card), kind, Way::Audio)
        });
    }
    // Recipes the user wrote, and models of an engine that is not here any more.
    for one in here {
        let Some(kind) = kind_of(&one.kind) else {
            continue;
        };
        list.push(Model {
            installed: true,
            used: chosen.contains(&one.id),
            reason: cannot_run(Some(&one)),
            license: one.license.unwrap_or_default(),
            ..Model::new(one.id.as_str(), one.id.as_str(), kind, Way::Audio)
        });
    }
    list
}

fn cannot_run(found: Option<&audiocpp::Installed>) -> Option<String> {
    found
        .is_some_and(|one| !one.runs)
        .then(|| "No installed audio.cpp engine runs it".into())
}

/// The name of a family, with the download where it says more.
fn audio_name(id: &str, card: &Value) -> String {
    let text = |name: &str| card[name].as_str().unwrap_or_default();
    match (text("title"), text("label")) {
        ("", "") => id.into(),
        (title, "") => title.into(),
        (title, label) if label.contains(title) => label.into(),
        (title, label) => format!("{title} · {label}"),
    }
}

/// Pictures and clips, those made online included.
fn drawing(app: &App) -> Result<Vec<Model>> {
    let state = pictures::overview(app)?;
    let unsupported = state["reason"].as_str();
    let list = state["models"].as_array().into_iter().flatten();
    let providers = state["providers"].as_array().into_iter().flatten();
    let named = |id: &Value| {
        let one = providers.clone().find(|one| one["id"] == *id);
        one.and_then(|one| one["name"].as_str())
            .unwrap_or_default()
            .to_owned()
    };
    Ok(list
        .map(|card| {
            let text = |name: &str| card[name].as_str().unwrap_or_default();
            let (id, online) = (text("id"), card["online"] == true);
            let installed = card["installed"] == true;
            let (kind, chosen) = if card["video"].is_null() {
                ("picture", &state["model"])
            } else {
                ("video", &state["video_model"])
            };
            let way = if online { Way::Clips } else { Way::Picture };
            Model {
                about: text("description").into(),
                installed,
                used: installed && chosen == id,
                // Several families may be marked; one of each kind is meant.
                recommended: !online && acemusic::pictures::recommended(kind == "video") == id,
                bytes: card["download"].as_u64(),
                license: text("license").into(),
                commercial: card["ranking"]["commercial"]
                    .as_str()
                    .unwrap_or("unknown")
                    .into(),
                page: text("page").into(),
                online,
                provider: named(&card["provider"]),
                reason: (!online)
                    .then(|| {
                        unsupported
                            .map(String::from)
                            .or_else(|| acemusic::pictures::too_large(id, hardware::known()))
                    })
                    .flatten(),
                ..Model::new(id, text("name"), kind, way)
            }
        })
        .collect())
}

fn writing(root: &Path) -> Vec<Model> {
    let here = llama::installed(root);
    let choice = language::saved_choice();
    let engine = llama::engine_bytes().unwrap_or(0);
    let cards = llama::cards();
    let models = cards["models"].as_object().into_iter().flatten();
    models
        .map(|(id, card)| {
            let text = |name: &str| card[name].as_str().unwrap_or_default();
            let installed = here.contains(&id.as_str());
            Model {
                about: text("description").into(),
                installed,
                used: installed && choice["server"] == language::OWN && choice["model"] == *id,
                recommended: card["recommended"] == true,
                bytes: llama::model(id)
                    .ok()
                    .map(|model| model.remaining(root) + engine),
                license: text("license").into(),
                commercial: card["ranking"]["commercial"]
                    .as_str()
                    .unwrap_or("unknown")
                    .into(),
                page: text("page").into(),
                reason: (!installed)
                    .then(|| llama::check(std::slice::from_ref(id)).err())
                    .flatten()
                    .map(|error| error.to_string()),
                ..Model::new(id.as_str(), text("name"), "writing", Way::Writer)
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_launch_names_the_model_of_the_list_it_loads() {
        assert_eq!(loaded(&json!({})), "flash");
        assert_eq!(loaded(&json!({"model": "yue2"})), "yue2");
        assert_eq!(
            loaded(&json!({"model": "ace-step-1.5"})),
            "ace-step-1.5-4b-xl-sft"
        );
        assert_eq!(
            loaded(
                &json!({"model": "ace-step-1.5", "step_lm": "0.6B", "step_dit": "turbo", "step_vae": "scragvae"})
            ),
            "ace-step-1.5-0.6b-turbo-scragvae"
        );
        assert_eq!(
            loaded(&json!({"model": "acemusic-api", "api_model": "acemusic1.1-preview"})),
            "acemusic1.1-preview"
        );
        assert_eq!(
            loaded(&json!({"model": "audiocpp", "audiocpp": "flash-q4"})),
            "flash-q4"
        );
    }

    #[test]
    fn every_combination_of_ace_step_that_is_offered_exists_and_has_a_name() {
        for (lm, dit) in STEPS {
            assert!(Step15::new(lm, &[dit]).is_ok());
        }
        assert_eq!(
            step_name("4B", "xl-sft", "official"),
            "ACE-Step 1.5 · 4B · XL SFT"
        );
        assert_eq!(
            step_name("0.6B", "turbo", "scragvae"),
            "ACE-Step 1.5 · 0.6B · Turbo · ScragVAE"
        );
    }

    #[test]
    fn no_two_catalogues_use_the_same_id() {
        let mut ids: Vec<String> = addons::API_VERSIONS.map(String::from).into();
        ids.extend(["flash", "yue2", "sheetsage2", ENCODER].map(String::from));
        ids.push(addons::STEP10_MODEL.into());
        ids.extend(STEPS.map(|(lm, dit)| step_id(lm, dit, addons::DEFAULT_VAE)));
        ids.extend(acemusic::pictures::catalog().models.keys().cloned());
        let online = acemusic::online::cards();
        ids.extend(
            online
                .iter()
                .map(|card| card["id"].as_str().unwrap().into()),
        );
        ids.extend(
            llama::cards()["models"]
                .as_object()
                .unwrap()
                .keys()
                .cloned(),
        );
        ids.extend(audio_catalog::SHORT.map(|(_, id)| id.into()));
        let all = ids.len();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), all);
    }

    #[test]
    fn the_terms_say_when_a_model_is_not_for_business() {
        let mut model = Model::new("a", "A", "music", Way::Flash);
        (model.license, model.commercial) = ("CC-BY-NC-4.0".into(), "no".into());
        assert_eq!(model.terms(), "CC-BY-NC-4.0 (non-commercial)");
        model.license = "FLUX Non-Commercial License".into();
        assert_eq!(model.terms(), "FLUX Non-Commercial License");
        (model.license, model.commercial) = ("".into(), "yes".into());
        model.page = "https://example.org/a".into();
        assert_eq!(model.terms(), "See https://example.org/a");
    }

    #[test]
    fn a_download_is_named_after_its_family() {
        let name =
            |title: &str, label: &str| audio_name("id", &json!({"title": title, "label": label}));
        assert_eq!(name("Kokoro 82M", "Kokoro 82M Q8_0"), "Kokoro 82M Q8_0");
        assert_eq!(name("Kokoro 82M", "Q8_0 GGUF"), "Kokoro 82M · Q8_0 GGUF");
        assert_eq!(name("", ""), "id");
    }
}
