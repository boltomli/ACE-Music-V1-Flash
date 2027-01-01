//! The settings file shared by the service, the command line and the desktop launcher:
//! the model and song folders, the launch choices and whether setup has been completed.
use anyhow::{Context, Result, bail};
use serde_json::{Value, json};
use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};

/// A recipe is selected by local ID only. Never accept a path or executable from HTTP.
pub fn valid_audiocpp_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

pub fn path() -> PathBuf {
    crate::address::config_dir().join("settings.json")
}

/// The saved settings; an empty object when none were saved.
pub fn read() -> Value {
    parsed(&fs::read(path()).unwrap_or_default())
}

fn parsed(bytes: &[u8]) -> Value {
    let mut saved = object(bytes).unwrap_or_else(|| json!({}));
    retain_launch_fields(&mut saved);
    saved
}

fn object(bytes: &[u8]) -> Option<Value> {
    serde_json::from_slice(bytes).ok().filter(Value::is_object)
}

/// What a file holds that is about to be written again with a change. A damaged one is set aside
/// under another name first: what it held cannot be read here, but it must not be gone.
pub(crate) fn to_change(path: &Path) -> io::Result<Value> {
    let bytes = match fs::read(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(json!({})),
        bytes => bytes?,
    };
    if let Some(saved) = object(&bytes) {
        return Ok(saved);
    }
    if !bytes.trim_ascii().is_empty() {
        let name = path.file_stem().unwrap_or_default().to_string_lossy();
        let aside = (1..)
            .map(|n| path.with_file_name(format!("{name}-damaged-{n}.json")))
            .find(|aside| !aside.exists())
            .expect("a free name");
        fs::rename(path, &aside)?;
        eprintln!(
            "{} is damaged; it was kept as {}",
            path.display(),
            aside.display()
        );
    }
    Ok(json!({}))
}

/// What stands on the desktop while the desktop client's window is minimized: a pet, a mini
/// player, or nothing.
pub const MINIMIZED: [&str; 3] = ["pet", "player", "none"];

/// The saved choice; the pet when there is none.
pub fn minimized() -> &'static str {
    let saved = read();
    MINIMIZED
        .into_iter()
        .find(|name| saved["minimized"] == *name)
        .unwrap_or(MINIMIZED[0])
}

/// How many pets a person draws: the first one, and another one twice.
pub const PET_DRAWS: u64 = 3;

/// The pet on the desktop, by the name the page draws it under (src/web/pets.js), and how often
/// another one can still be drawn; null before the first one.
pub fn pet() -> Value {
    let saved = &read()["pet"];
    if !is_pet(&saved["id"]) {
        return Value::Null;
    }
    json!({
        "id": saved["id"],
        "shiny": saved["shiny"] == true,
        "look": saved["look"],
        "number": saved["number"],
        "born": saved["born"],
        "left": PET_DRAWS.saturating_sub(pets_drawn(saved)),
    })
}

/// Keep the pet that was drawn, while there are draws left.
pub fn draw_pet(drawn: &Value) -> Result<()> {
    let look = drawn["look"].as_object().filter(|look| {
        look.len() <= 8
            && look
                .iter()
                .all(|(kind, name)| is_word(kind) && is_pet(name))
    });
    let (true, true, Some(look)) = (is_pet(&drawn["id"]), drawn["shiny"].is_boolean(), look) else {
        bail!("pet must be {{\"id\": name, \"shiny\": true or false, \"look\": {{kind: name}}}}");
    };
    let count = pets_drawn(&read()["pet"]);
    if count >= PET_DRAWS {
        bail!("Every pet has been drawn: this one stays");
    }
    merge(&json!({
        "pet": {
            "id": drawn["id"], "shiny": drawn["shiny"], "look": look, "draws": count + 1,
            "number": pet_number(), "born": chrono::Utc::now().to_rfc3339(),
        },
    }))?;
    Ok(())
}

/// A number that no other pet has, short enough to read out: no letters that look like digits.
fn pet_number() -> String {
    const SIGNS: &[u8] = b"23456789ABCDEFGHJKMNPQRSTVWXYZ";
    let bytes = *uuid::Uuid::new_v4().as_bytes();
    let mut left = u128::from_be_bytes(bytes) & ((1 << 60) - 1);
    let mut signs = String::new();
    for place in 0..8 {
        if place == 4 {
            signs.push('-');
        }
        signs.push(SIGNS[(left % SIGNS.len() as u128) as usize] as char);
        left /= SIGNS.len() as u128;
    }
    signs
}

fn pets_drawn(saved: &Value) -> u64 {
    saved["draws"]
        .as_u64()
        .unwrap_or(u64::from(is_pet(&saved["id"])))
}

fn is_pet(name: &Value) -> bool {
    name.as_str().is_some_and(is_word)
}

fn is_word(name: &str) -> bool {
    (1..=32).contains(&name.len()) && name.bytes().all(|letter| letter.is_ascii_lowercase())
}

/// Saved adapters and their strengths: the language model (or the only network of the
/// optional models), then the Flash DiT.
pub const LORA_SLOTS: [(&str, &str); 2] = [("lora", "lora_scale"), ("dit_lora", "dit_lora_scale")];

fn is_launch_field(name: &str) -> bool {
    matches!(
        name,
        "mode"
            | "loop_depth"
            | "model"
            | "audiocpp"
            | "audiocpp_version"
            | "api_model"
            | "step_lm"
            | "step_dit"
            | "step_vae"
            | "lora"
            | "lora_scale"
            | "dit_lora"
            | "dit_lora_scale"
    )
}

// Apply the same rules to active settings and either side of an interrupted switch.
fn retain_launch_fields(saved: &mut Value) {
    for path in [
        "/launch",
        "/pending_model/previous/launch",
        "/pending_model/requested/launch",
    ] {
        if let Some(fields) = saved.pointer_mut(path).and_then(Value::as_object_mut) {
            fields.retain(|key, _| is_launch_field(key) || LAUNCH_CHOICES.contains(&key.as_str()));
        }
    }
}

/// Replace the given top-level fields and keep the others; a null removes a field.
pub fn merge(values: &Value) -> io::Result<()> {
    merge_into(&path(), values)
}

fn merge_into(path: &Path, values: &Value) -> io::Result<()> {
    // The file is read, changed and written back. Requests do that at the same time, and so do
    // other programs of ours: one at a time, or the change of one undoes that of another.
    static CHANGE: Mutex<()> = Mutex::new(());
    let _change = CHANGE.lock().unwrap_or_else(|error| error.into_inner());
    fs::create_dir_all(path.parent().expect("the settings file has a folder"))?;
    let lock = fs::File::create(path.with_extension("lock"))?;
    // Not every network drive has locks; there it goes on without.
    let _ = fs2::FileExt::lock_exclusive(&lock);
    // Settings that are there but cannot be read now must not be replaced by these fields alone.
    let mut saved = to_change(path)?;
    retain_launch_fields(&mut saved);
    for (key, value) in values.as_object().into_iter().flatten() {
        if value.is_null() {
            saved
                .as_object_mut()
                .expect("settings are an object")
                .remove(key);
        } else {
            saved[key] = value.clone();
        }
    }
    let temporary = path.with_extension(format!("{}.tmp", std::process::id()));
    fs::write(&temporary, serde_json::to_vec_pretty(&saved)?)?;
    // Windows refuses while another program, a virus scanner for example, has the file open.
    let mut attempts = 0;
    let moved = loop {
        match fs::rename(&temporary, path) {
            Err(error)
                if cfg!(windows)
                    && attempts < 20
                    && (error.kind() == io::ErrorKind::PermissionDenied
                        || error.raw_os_error() == Some(32)) =>
            {
                attempts += 1;
                std::thread::sleep(Duration::from_millis(25));
            }
            result => break result,
        }
    };
    moved.inspect_err(|_| {
        let _ = fs::remove_file(&temporary);
    })
}

/// Keep the last working selection until the new executor reports ready.
/// The desktop launcher and the service can be different processes.
#[derive(Clone, serde::Serialize, serde::Deserialize, PartialEq)]
pub struct ModelSwitch {
    previous: Value,
    requested: Value,
}

impl ModelSwitch {
    fn selection(settings: &Value) -> Value {
        json!({"models":settings["models"], "audio":settings["audio"], "launch":settings["launch"]})
    }

    pub fn save(values: &Value, previous: &Value) -> io::Result<()> {
        let mut update = values.clone();
        let mut requested = Self::selection(previous);
        for key in ["models", "audio", "launch"] {
            if let Some(value) = values.get(key) {
                requested[key] = value.clone();
            }
        }
        update["pending_model"] = json!(Self {
            previous: Self::selection(previous),
            requested
        });
        merge(&update)
    }

    pub fn pending(saved: &Value) -> Option<Self> {
        let change: Self = serde_json::from_value(saved.get("pending_model")?.clone()).ok()?;
        (change.requested == Self::selection(saved)).then_some(change)
    }

    /// Ignore a late response from an older launch after a newer edit.
    pub fn finish(&self, success: bool) -> io::Result<bool> {
        if Self::pending(&read()).as_ref() != Some(self) {
            return Ok(false);
        }
        let mut update = if success {
            json!({})
        } else {
            Self::selection(&self.previous)
        };
        update["pending_model"] = Value::Null;
        merge(&update)?;
        Ok(true)
    }
}

/// The fields a manual launch may set besides `mode` and `loop_depth`: the plan's, and two
/// that no plan sets. `with_drafter` turns the prepared drafter on or off, `compile_audio`
/// becomes `ACEMUSIC_COMPILE`; left out, the service and the executor decide as before.
pub const LAUNCH_CHOICES: [&str; 10] = [
    "precision",
    "staged",
    "low_vram",
    "split_vocab",
    "decoder_half",
    "audio_vram_gib",
    "kv_cache_memory_bytes",
    "gpu_memory_utilization",
    "with_drafter",
    "compile_audio",
];

/// Check one manual launch choice: a name from `LAUNCH_CHOICES` with a value of its type.
pub fn check_launch_choice(name: &str, value: &Value) -> Result<()> {
    let valid = match name {
        "precision" => {
            if value
                .as_str()
                .and_then(crate::plan::Precision::parse)
                .is_none()
            {
                let names: Vec<&str> = crate::plan::Precision::ALL
                    .iter()
                    .map(|precision| precision.name())
                    .collect();
                bail!("Unknown precision {value}; use one of {}", names.join(", "));
            }
            true
        }
        "staged" | "low_vram" | "split_vocab" | "decoder_half" | "with_drafter"
        | "compile_audio" => value.is_boolean(),
        "audio_vram_gib" | "gpu_memory_utilization" => value.as_f64().is_some_and(|n| n > 0.0),
        "kv_cache_memory_bytes" => value.as_u64().is_some_and(|n| n > 0),
        _ => bail!("Unknown launch choice {name}"),
    };
    if !valid {
        bail!("Invalid value for {name}");
    }
    Ok(())
}

/// Check the launch choices the page sends before they are saved: `{"mode": "auto"}`, or
/// `"manual"` with any of `LAUNCH_CHOICES`. Unknown fields and wrong types are refused,
/// so the settings file never holds something the service would silently ignore.
pub fn checked_launch(launch: &Value) -> Result<Value> {
    let fields = launch
        .as_object()
        .context("The launch choices must be an object")?;
    let mode = fields.get("mode").and_then(Value::as_str).unwrap_or("auto");
    if !matches!(mode, "auto" | "manual" | "off") {
        bail!("Unknown mode {mode}");
    }
    let mut checked = serde_json::Map::new();
    checked.insert("mode".into(), mode.into());
    // Core depth is independent of hardware tuning and applies in every launch mode.
    if let Some(depth) = fields.get("loop_depth") {
        if !depth.as_u64().is_some_and(|n| (1..=3).contains(&n)) {
            bail!("loop_depth must be an integer from 1 to 3");
        }
        checked.insert("loop_depth".into(), depth.clone());
    }
    for (key, allowed) in [
        (
            "model",
            &[
                "flash",
                "audiocpp",
                crate::addons::API_MODEL,
                crate::addons::STEP_MODEL,
                "yue2",
                crate::addons::STEP10_MODEL,
            ][..],
        ),
        ("api_model", &crate::addons::API_VERSIONS[..]),
        ("step_lm", &crate::addons::STEP_LMS[..]),
        ("step_dit", &crate::addons::STEP_DITS[..]),
        ("step_vae", &crate::addons::STEP_VAES[..]),
    ] {
        if let Some(value) = fields.get(key) {
            if !value.as_str().is_some_and(|name| allowed.contains(&name)) {
                bail!("Invalid value for {key}");
            }
            checked.insert(key.into(), value.clone());
        }
    }
    if checked.get("model").and_then(Value::as_str) == Some("audiocpp") {
        let id = fields
            .get("audiocpp")
            .and_then(Value::as_str)
            .filter(|id| valid_audiocpp_id(id))
            .context("Choose an installed audio.cpp model")?;
        if ["lora", "dit_lora"]
            .iter()
            .any(|key| fields.get(*key).is_some_and(|v| !v.is_null()))
        {
            bail!("Select the recommended backend to use a LoRA");
        }
        checked.insert("audiocpp".into(), json!(id));
        if let Some(version) = fields.get("audiocpp_version") {
            if !version.as_str().is_some_and(valid_audiocpp_id) {
                bail!("Invalid audio.cpp build ID");
            }
            checked.insert("audiocpp_version".into(), version.clone());
        }
    }
    if checked.get("model").and_then(Value::as_str) == Some(crate::addons::API_MODEL)
        && LORA_SLOTS
            .iter()
            .any(|(slot, _)| fields.get(*slot).is_some_and(|v| !v.is_null()))
    {
        bail!("The ACE Music API does not take local LoRA adapters");
    }
    for (slot, strength) in LORA_SLOTS {
        if let Some(path) = fields.get(slot).filter(|v| !v.is_null()) {
            let path = path
                .as_str()
                .filter(|p| !p.trim().is_empty())
                .context("Invalid LoRA path")?;
            let scale = fields
                .get(strength)
                .unwrap_or(&Value::from(1))
                .as_f64()
                .filter(|n| *n > 0.0 && *n <= 2.0)
                .context("LoRA strength must be above 0 and at most 2")?;
            checked.insert(slot.into(), path.into());
            checked.insert(strength.into(), scale.into());
        } else if fields.contains_key(strength) {
            bail!("LoRA strength requires a path");
        }
    }
    // The other models have one network that takes an adapter, loaded through `lora`.
    if checked.contains_key("dit_lora")
        && checked
            .get("model")
            .and_then(Value::as_str)
            .is_some_and(|model| model != "flash")
    {
        bail!("A separate DiT LoRA requires Flash");
    }
    if mode != "manual" {
        return Ok(Value::Object(checked));
    }
    for (name, value) in fields {
        if is_launch_field(name) {
            continue;
        }
        check_launch_choice(name, value)?;
        checked.insert(name.clone(), value.clone());
    }
    Ok(Value::Object(checked))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn refusal(launch: Value) -> String {
        checked_launch(&launch).unwrap_err().to_string()
    }

    #[test]
    fn saved_settings_ignore_retired_fields_even_during_a_switch() {
        let launch = json!({"mode": "manual", "model": "flash", "loop_depth": 2, "staged": false});
        let mut saved = json!({"launch": launch, "models": "music", "unrelated": true});
        saved["launch"]["retired"] = true.into();
        saved["pending_model"] = json!({
            "previous": {"launch": saved["launch"]},
            "requested": {"launch": saved["launch"]}
        });
        retain_launch_fields(&mut saved);
        assert_eq!(saved["launch"], launch);
        assert_eq!(saved["pending_model"]["previous"]["launch"], launch);
        assert_eq!(saved["pending_model"]["requested"]["launch"], launch);
        assert_eq!(saved["models"], "music");
        assert_eq!(saved["unrelated"], true);
    }

    #[test]
    fn changes_made_at_the_same_time_all_stay() {
        let folder =
            std::env::temp_dir().join(format!("acemusic-settings-{}", uuid::Uuid::new_v4()));
        let path = folder.join("settings.json");
        std::thread::scope(|scope| {
            for writer in 0..8 {
                let path = &path;
                scope.spawn(move || {
                    for turn in 0..20 {
                        merge_into(path, &json!({format!("{writer}-{turn}"): turn})).unwrap();
                    }
                });
            }
        });
        let saved = parsed(&fs::read(&path).unwrap());
        assert_eq!(saved.as_object().unwrap().len(), 160);
        merge_into(&path, &json!({"0-0": null})).unwrap();
        assert_eq!(
            parsed(&fs::read(&path).unwrap()).as_object().unwrap().len(),
            159
        );
        // Settings that cannot be read are not replaced.
        let folder_there = folder.join("other.json");
        fs::create_dir(&folder_there).unwrap();
        assert!(merge_into(&folder_there, &json!({"a": 1})).is_err());
        let mut left: Vec<_> = fs::read_dir(&folder)
            .unwrap()
            .map(|one| one.unwrap().file_name())
            .collect();
        left.sort();
        assert_eq!(
            left,
            ["other.json", "other.lock", "settings.json", "settings.lock"]
        );
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_damaged_file_is_kept_beside_the_new_one() {
        let folder =
            std::env::temp_dir().join(format!("acemusic-settings-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&folder).unwrap();
        let path = folder.join("settings.json");
        let kept = || -> Vec<String> {
            let mut names: Vec<_> = fs::read_dir(&folder)
                .unwrap()
                .map(|one| one.unwrap().path())
                .filter(|one| one.to_string_lossy().contains("damaged"))
                .map(|one| fs::read_to_string(one).unwrap())
                .collect();
            names.sort();
            names
        };
        for text in ["{\"models\": \"/music\", \"lang", "[1, 2]"] {
            fs::write(&path, text).unwrap();
            merge_into(&path, &json!({"a": 1})).unwrap();
            assert_eq!(parsed(&fs::read(&path).unwrap()), json!({"a": 1}));
        }
        assert_eq!(kept(), ["[1, 2]", "{\"models\": \"/music\", \"lang"]);
        // There is nothing to keep of an empty file, and a good one is changed in place.
        fs::write(&path, "").unwrap();
        merge_into(&path, &json!({"a": 1})).unwrap();
        merge_into(&path, &json!({"b": 2})).unwrap();
        assert_eq!(parsed(&fs::read(&path).unwrap()), json!({"a": 1, "b": 2}));
        assert_eq!(kept().len(), 2);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn every_manual_choice_survives_a_round_trip() {
        let launch = json!({
            "mode": "manual", "loop_depth": 3, "precision": "mxfp8", "staged": true,
            "low_vram": true, "split_vocab": false, "decoder_half": true, "audio_vram_gib": 4,
            "kv_cache_memory_bytes": 536870912_u64, "gpu_memory_utilization": 0.3,
            "with_drafter": false, "compile_audio": true,
        });
        let text = serde_json::to_string(&checked_launch(&launch).unwrap()).unwrap();
        let parsed: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(parsed, launch);
        // A second check of what was saved changes nothing.
        assert_eq!(checked_launch(&parsed).unwrap(), parsed);
    }

    #[test]
    fn every_documented_precision_is_accepted() {
        for name in ["bf16", "int8", "int4", "fp8", "mxfp8"] {
            let launch = json!({"mode": "manual", "precision": name});
            assert_eq!(checked_launch(&launch).unwrap(), launch, "{name}");
        }
    }

    #[test]
    fn a_wrong_precision_names_the_ones_there_are() {
        for wrong in [json!("fp16"), json!("INT8"), json!(8), json!(null)] {
            let message = refusal(json!({"mode": "manual", "precision": wrong}));
            assert_eq!(
                message,
                format!("Unknown precision {wrong}; use one of bf16, int8, int4, fp8, mxfp8")
            );
        }
    }

    #[test]
    fn the_new_switches_take_only_true_or_false() {
        for name in ["with_drafter", "compile_audio"] {
            for wrong in [json!("yes"), json!(1), json!(null)] {
                assert_eq!(
                    refusal(json!({"mode": "manual", name: wrong})),
                    format!("Invalid value for {name}")
                );
            }
            for value in [true, false] {
                let launch = json!({"mode": "manual", name: value});
                assert_eq!(checked_launch(&launch).unwrap(), launch);
            }
        }
    }

    #[test]
    fn choices_left_out_stay_out() {
        let checked = checked_launch(&json!({"mode": "manual", "precision": "int8"})).unwrap();
        let text = serde_json::to_string(&checked).unwrap();
        assert_eq!(text, r#"{"mode":"manual","precision":"int8"}"#);
        // Outside manual mode the fields are not saved, the new ones included.
        let auto = checked_launch(&json!({
            "mode": "auto", "with_drafter": true, "compile_audio": false, "precision": "int4"
        }))
        .unwrap();
        assert_eq!(auto, json!({"mode": "auto"}));
    }

    #[test]
    fn unknown_fields_and_modes_are_refused_as_before() {
        assert_eq!(
            refusal(json!({"mode": "manual", "drafter": true})),
            "Unknown launch choice drafter"
        );
        assert_eq!(refusal(json!({"mode": "fast"})), "Unknown mode fast");
        assert_eq!(
            refusal(json!({"mode": "manual", "audio_vram_gib": 0})),
            "Invalid value for audio_vram_gib"
        );
        assert_eq!(
            refusal(json!({"mode": "manual", "kv_cache_memory_bytes": -1})),
            "Invalid value for kv_cache_memory_bytes"
        );
        assert_eq!(
            refusal(json!({"mode": "auto", "loop_depth": 4})),
            "loop_depth must be an integer from 1 to 3"
        );
        for name in LAUNCH_CHOICES {
            assert!(
                !refusal(json!({"mode": "manual", name: "?"})).starts_with("Unknown launch"),
                "{name}"
            );
        }
    }
}
