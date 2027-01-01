//! Only execute installed builds from the user's private engine directory.
//! A model recipe, API request or settings file cannot provide an executable path.
use acemusic::settings::valid_audiocpp_id;
use anyhow::{Context, Result, bail};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    env, fs,
    path::{Path, PathBuf},
};

pub use acemusic::audio_install::PIN;
use acemusic::audio_install::{directory, executable, manifest_path};

struct Recipe {
    family: String,
    kind: String,
    backend: String,
    /// `"graphics": false` keeps a model on the processor.
    graphics: bool,
    /// Separation recipes only: the license line shown where the model is chosen.
    license: Option<String>,
}

/// Separation models never become the generation engine; they run for one song at a time.
pub const SEPARATION: &str = "sep";
/// Track tools run on a library song, one task at a time: separation, transcription to
/// MIDI, singing voice conversion, singing synthesis and lyrics transcription. None
/// becomes the engine.
pub const TOOLS: [&str; 5] = [SEPARATION, "midi", "svc", "svs", "asr"];

fn is_tool(kind: &str) -> bool {
    TOOLS.contains(&kind)
}

pub fn tool_name(kind: &str) -> &'static str {
    match kind {
        SEPARATION => "separation",
        "midi" => "transcription",
        "svc" => "voice conversion",
        "svs" => "singing synthesis",
        "asr" => "lyrics transcription",
        "tts" => "speech",
        "sfx" => "sound effect",
        _ => "audio.cpp",
    }
}

/// Speech and sound effects can be the resident model; the editor also runs them for one
/// clip at a time, beside whatever model the service holds.
pub const SOUNDS: [&str; 2] = ["tts", "sfx"];

/// License lines for the track-tool families of the pinned build, from audio.cpp's
/// docs/model_licenses.md. A recipe's own `license` takes precedence.
fn family_license(family: &str) -> &'static str {
    match family {
        "htdemucs" | "htdemucs_6stems" => "MIT (Meta Demucs)",
        "mel_band_roformer" => "MIT",
        "dbs" | "mossformer2" | "dettato" | "soulx_singer" => "Apache-2.0",
        "bs_roformer" => "Unclear: weight license not stated by the checkpoint's publisher",
        "tf_gridnet" => "Unclear: weight license not stated (ESPnet code is Apache-2.0)",
        "rosvot" => "Apache-2.0 (checkpoints), MIT (code)",
        "muscriptor" | "sheetsage2" | "deformer" => "CC-BY-NC-4.0 (non-commercial)",
        "qwen3_asr" => "Apache-2.0 (Qwen3-ASR and Qwen3-ForcedAligner)",
        "seed_vc" => "GPL-3.0",
        "rvc" => "MIT base models; bundled voices have no documented license",
        _ => "Check the model card before using its output",
    }
}

// Only inspect small local manifests. Discovery must never start model processes.
fn manifest(path: &Path) -> Option<Value> {
    let meta = path.metadata().ok()?;
    if !meta.is_file() || meta.len() > 65536 {
        return None;
    }
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

fn recipe(path: &Path) -> Option<(String, Recipe)> {
    if path.extension()? != "json" {
        return None;
    }
    let id = path.file_stem()?.to_str()?;
    let data = manifest(path)?;
    let family = data["family"].as_str()?;
    let kind = data["kind"].as_str().unwrap_or("music");
    let backend = data["backend"].as_str()?;
    let weights = data["path"].as_str()?;
    if !valid_audiocpp_id(id)
        || family.is_empty()
        || family.len() > 80
        || !family
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
        || !(matches!(kind, "music" | "tts" | "sfx") || is_tool(kind))
        || !matches!(backend, "cpu" | "metal" | "cuda" | "hip" | "vulkan")
        || weights.is_empty()
        || data
            .get("sample_rate")
            .is_some_and(|rate| !rate.as_u64().is_some_and(|r| (8000..=192000).contains(&r)))
    {
        return None;
    }
    let license = is_tool(kind).then(|| {
        data["license"]
            .as_str()
            .filter(|text| !text.is_empty() && text.len() <= 200)
            .unwrap_or_else(|| family_license(family))
            .to_owned()
    });
    let file = path.parent()?.join(weights);
    if !(file.is_dir() || file.extension().is_some_and(|e| e == "gguf") && file.is_file()) {
        return None;
    }
    Some((
        id.to_owned(),
        Recipe {
            family: family.into(),
            kind: kind.into(),
            backend: backend.into(),
            graphics: data["graphics"] != false,
            license,
        },
    ))
}

fn compatible(build: Option<&Value>, recipe: &Recipe) -> bool {
    // External builds report capabilities when the private server starts.
    let Some(build) = build else { return true };
    (recipe.backend == "cpu" || build["backend"] == recipe.backend)
        && build["families"]
            .as_str()
            .is_some_and(|names| names.split(',').any(|s| s == recipe.family))
}

/// Whether the user brings their own server.
pub fn external() -> bool {
    env::var_os("ACEMUSIC_AUDIOCPP_SERVER").is_some()
}

/// Whether the app's engine for graphics cards may run a recipe instead of the one that
/// `version` names. The apps for Windows and Linux write "cpu" for every model, as their first
/// engine knows nothing else; speech is written so everywhere, as it is quick on a processor.
fn on_graphics(recipe: &Recipe, version: &str) -> bool {
    version == PIN
        && recipe.backend == "cpu"
        && recipe.graphics
        && (recipe.kind != "tts" || recipe.family == "minimax_h3")
}

/// That engine for a recipe, when it is installed. The executor starts it and goes back to the
/// first one when the card or its driver fails.
fn graphics(recipe: &Recipe, version: &str) -> Option<String> {
    on_graphics(recipe, version)
        .then(acemusic::audio_install::graphics_engine)
        .flatten()?
        .to_str()
        .map(str::to_owned)
}

fn versions() -> Vec<String> {
    if external() {
        return vec!["external".into()];
    }
    let mut builds = Vec::new();
    if let Ok(files) = fs::read_dir(directory()) {
        for entry in files.flatten() {
            if let Some(id) = entry.file_name().to_str()
                && id != "external"
                && valid_audiocpp_id(id)
                && executable(id).is_file()
            {
                builds.push(id.to_owned());
            }
        }
    }
    if !builds.iter().any(|id| id == PIN) && executable(PIN).is_file() {
        builds.push(PIN.to_owned());
    }
    builds.sort_by_key(|v| (v != PIN, v.clone()));
    builds
}

/// Installed recipes of one kind, or with `None` the generation recipes (no track tools).
fn recipes(models: &Path, kind: Option<&str>) -> BTreeMap<String, Recipe> {
    fs::read_dir(models.join("audio.cpp"))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| recipe(&entry.path()))
        .filter(|(_, r)| match kind {
            Some(kind) => r.kind == kind,
            None => !is_tool(&r.kind),
        })
        .collect()
}

pub fn inventory(value: &mut Value, models: &Path) {
    let builds = versions();
    let recipes = recipes(models, None);
    if builds.is_empty() && recipes.is_empty() {
        return;
    }
    let mut supported = BTreeMap::new();
    for id in &builds {
        let build = if id == "external" {
            None
        } else {
            manifest(&manifest_path(id))
        };
        let names: Vec<_> = recipes
            .iter()
            .filter(|(_, r)| compatible(build.as_ref(), r))
            .map(|(id, _)| id)
            .collect();
        supported.insert(id, names);
    }
    let kinds: BTreeMap<_, _> = recipes.iter().map(|(id, r)| (id, &r.kind)).collect();
    value["audiocpp"] =
        json!({"versions":builds, "models":kinds, "supported":supported, "recommended":PIN});
}

/// An installed model of audio.cpp, whichever its kind.
pub struct Installed {
    pub id: String,
    pub kind: String,
    /// Known for the track tools only.
    pub license: Option<String>,
    /// Whether an installed build runs it.
    pub runs: bool,
}

pub fn installed(models: &Path) -> Vec<Installed> {
    let builds: Vec<_> = versions()
        .iter()
        .map(|id| {
            (id != "external")
                .then(|| manifest(&manifest_path(id)))
                .flatten()
        })
        .collect();
    let mut all = recipes(models, None);
    for kind in TOOLS {
        all.extend(recipes(models, Some(kind)));
    }
    all.into_iter()
        .map(|(id, recipe)| Installed {
            runs: builds
                .iter()
                .any(|build| compatible(build.as_ref(), &recipe)),
            id,
            kind: recipe.kind,
            license: recipe.license,
        })
        .collect()
}

/// The setting that holds the chosen model of each tool, of speech and of sounds.
const CHOSEN: &str = "audio_tools";

/// The model a tool uses when a request names none: the chosen one, or the only one.
pub fn chosen(models: &Path, kind: &str) -> Option<String> {
    let saved = &super::saved_settings()[CHOSEN][kind];
    preferred(recipes(models, Some(kind)).into_keys().collect(), saved)
}

fn preferred(mut installed: Vec<String>, saved: &Value) -> Option<String> {
    match installed.iter().position(|id| saved == id) {
        Some(at) => Some(installed.swap_remove(at)),
        None => installed.pop().filter(|_| installed.is_empty()),
    }
}

/// The model a request that names none runs: the chosen one, else the first an engine here runs.
pub fn usual(models: &Path, kind: &str) -> Option<String> {
    let list = tools(models, kind);
    let chosen = chosen(models, kind);
    let mut ready = list
        .as_object()?
        .iter()
        .filter(|(_, model)| model["available"] == true)
        .map(|(id, _)| id);
    let first = ready.clone().next();
    ready
        .find(|id| Some(*id) == chosen.as_ref())
        .or(first)
        .cloned()
}

/// Use this installed model wherever a request names none.
pub fn choose(models: &Path, id: &str) -> Result<()> {
    let folder = models.join("audio.cpp");
    let kind = valid_audiocpp_id(id)
        .then(|| recipe(&folder.join(format!("{id}.json"))))
        .flatten()
        .map(|(_, recipe)| recipe.kind)
        .with_context(|| format!("{id} is not installed"))?;
    let mut all = super::saved_settings()[CHOSEN].take();
    if !all.is_object() {
        all = json!({});
    }
    all[kind] = json!(id);
    super::write_settings(&json!({CHOSEN: all}))
}

/// The installed models of one track tool, with license and whether a build runs them.
pub fn tools(models: &Path, kind: &str) -> Value {
    let builds: Vec<_> = versions()
        .into_iter()
        .map(|id| {
            let build = (id != "external")
                .then(|| manifest(&manifest_path(&id)))
                .flatten();
            (id, build)
        })
        .collect();
    tool_list(models, kind, &builds)
}

/// The installed models of one tool, against the given engine builds and their manifests.
fn tool_list(models: &Path, kind: &str, builds: &[(String, Option<Value>)]) -> Value {
    let mut list = serde_json::Map::new();
    for (id, item) in recipes(models, Some(kind)) {
        let runnable = builds
            .iter()
            .any(|(_, build)| compatible(build.as_ref(), &item));
        // Why it cannot run: no engine at all, or engines that do not include its family
        // and device. A model whose weights are missing is not listed.
        let reason = match (runnable, builds.is_empty()) {
            (true, _) => Value::Null,
            (false, true) => json!("engine"),
            (false, false) => json!("build"),
        };
        let mut entry = json!({"family": item.family, "backend": item.backend, "license": item.license, "available": runnable, "reason": reason});
        if kind == SEPARATION && item.family == "deformer" {
            entry["slow"] = json!(true);
            entry["pace"] = json!(pace(&id, &item));
        }
        list.insert(id, entry);
    }
    Value::Object(list)
}

/// Seconds of work per second of audio for a slow separation model, where it was measured:
/// DeFormer on Apple Metal (M5 Max, 30 s clip, overlapping 4 s windows, 2026-12-21).
fn pace(id: &str, item: &Recipe) -> Option<f64> {
    (item.backend == "metal").then(|| if id.ends_with("-s") { 3.1 } else { 7.3 })
}

/// What somebody can choose for a line of speech or a sound, from the engine's description of
/// the model. The model is not started for it; the executor checks every value again.
fn choices(spec: &Value, recipe: &Value) -> Value {
    let mut fields = serde_json::Map::new();
    for option in spec["options"]["request"].as_array().into_iter().flatten() {
        let name = option["name"].as_str().unwrap_or_default();
        let kind = &option["type"];
        let mut field = json!({"type": kind, "default": option["default"]});
        match name {
            "voice_id" if kind == "enum" => field["values"] = option["values"].clone(),
            "speed" if kind == "float" => {}
            "instruct" | "negative_prompt" if kind == "string" => {}
            "duration_sec" => {
                field["min"] = option["min"].clone();
                field["max"] = option["max"].clone();
            }
            _ => continue,
        }
        fields.insert(name.into(), field);
    }
    // Pocket TTS has its voices beside the weights of a language.
    if let Some(voices) = recipe["voices"].as_array().filter(|list| !list.is_empty()) {
        fields.insert(
            "voice_id".into(),
            json!({"type": "enum", "values": voices, "default": voices[0]}),
        );
    }
    Value::Object(fields)
}

/// The engine's description of a model family, beside the program or in the app's resources.
fn specification(server: &Path, family: &str) -> Option<Value> {
    let folder = server.parent()?;
    let name = format!("{family}.json");
    [
        folder.join("model_specs").join(&name),
        folder.join("../Resources/audiocpp/model_specs").join(&name),
    ]
    .iter()
    .find_map(|path| serde_json::from_slice(&fs::read(path).ok()?).ok())
}

/// The installed speech or sound effect models that can run, with what can be chosen.
pub fn sounds(models: &Path, kind: &str, preferred: Option<&str>) -> Vec<Value> {
    recipes(models, Some(kind))
        .into_keys()
        .filter_map(|id| {
            let plan = resolve_tool(models, &id, kind, preferred).ok()?;
            let family = plan["family"].as_str()?;
            let spec =
                specification(Path::new(plan["server"].as_str()?), family).unwrap_or(Value::Null);
            let recipe =
                manifest(&models.join("audio.cpp").join(format!("{id}.json"))).unwrap_or_default();
            let title = spec["display_name"].as_str().unwrap_or(&id);
            Some(json!({"id": id, "name": title, "family": family,
                "languages": spec["languages"], "fields": choices(&spec, &recipe)}))
        })
        .collect()
}

/// Whether any audio.cpp engine is installed for the Studio's tools to run on.
pub fn engine_installed() -> bool {
    !versions().is_empty()
}

pub fn separators(models: &Path) -> Value {
    tools(models, SEPARATION)
}

/// Everything the executor needs to run one track-tool model: its recipe with an
/// absolute weights path, the server executable and the license to record.
pub fn resolve_tool(models: &Path, id: &str, kind: &str, preferred: Option<&str>) -> Result<Value> {
    if !valid_audiocpp_id(id) || !(is_tool(kind) || SOUNDS.contains(&kind)) {
        bail!("Invalid audio.cpp model ID");
    }
    let path = models.join("audio.cpp").join(format!("{id}.json"));
    let (_, selected) = recipe(&path)
        .filter(|(_, r)| r.kind == kind)
        .with_context(|| {
            format!(
                "Choose an installed audio.cpp {} model in MODELS/audio.cpp",
                tool_name(kind)
            )
        })?;
    let builds = versions();
    let version = if builds.iter().any(|v| v == "external") {
        "external".to_owned()
    } else {
        let mut order: Vec<&str> = preferred.into_iter().collect();
        order.push(PIN);
        order.extend(builds.iter().map(String::as_str));
        order
            .into_iter()
            .find(|v| {
                builds.iter().any(|b| b == v)
                    && compatible(manifest(&manifest_path(v)).as_ref(), &selected)
            })
            .context("Install an audio.cpp engine build that includes this model and device")?
            .to_owned()
    };
    let (version, server) = resolve_build(&selected, &version)?;
    let data = manifest(&path).context("Unreadable audio.cpp recipe")?;
    let weights = path
        .parent()
        .context("Invalid recipe path")?
        .join(data["path"].as_str().unwrap_or_default());
    let mut config = json!({
        "family": selected.family,
        "kind": kind,
        "backend": selected.backend,
        "mode": "offline",
        "path": weights.to_str().context("Invalid model path")?,
        "sample_rate": data["sample_rate"].as_u64().unwrap_or(44100),
    });
    if let Some(engine) = graphics(&selected, &version) {
        config["graphics"] = json!(engine);
    }
    if data["session_options"].is_object() {
        config["session_options"] = data["session_options"].clone();
    }
    if data["voices"].is_array() {
        config["voices"] = data["voices"].clone();
    }
    add_helpers(
        &mut config,
        &data,
        path.parent().unwrap_or(models),
        Path::new(&server),
    )?;
    Ok(json!({
        "recipe": config,
        "server": server,
        "version": version,
        "license": selected.license,
        "family": selected.family,
    }))
}

/// The other models a tool reads: a lyrics recognizer's forced aligner, downloaded with it
/// into the same package, and the Silero VAD the engine build ships.
fn add_helpers(config: &mut Value, recipe: &Value, folder: &Path, server: &Path) -> Result<()> {
    if config["kind"] == "asr" {
        let aligner = recipe["aligner"]
            .as_str()
            .filter(|name| plain_relative(name))
            .map(|name| folder.join(name))
            .filter(|file| file.is_file())
            .context("Download this lyrics model again: its forced aligner is missing")?;
        config["session_options"]["qwen3_asr.forced_aligner_path"] =
            json!(aligner.to_str().context("Invalid model path")?);
    }
    if let Some(vad) = acemusic::audio_install::vad_model(server) {
        config["vad"] = json!(vad.to_str().context("Invalid model path")?);
    }
    Ok(())
}

/// A path inside the model folder: no root, drive, `..` or empty parts.
fn plain_relative(name: &str) -> bool {
    !name.is_empty()
        && !name.contains(['\\', ':'])
        && name.split('/').all(|part| !matches!(part, "" | "." | ".."))
}

pub fn resolve_separator(models: &Path, id: &str, preferred: Option<&str>) -> Result<Value> {
    resolve_tool(models, id, SEPARATION, preferred)
}

/// What starts the resident service with one model.
pub struct Resident {
    pub id: String,
    pub version: String,
    pub server: String,
    pub graphics: Option<String>,
}

pub fn resolve(models: &Path, id: &str, version: &str) -> Result<Resident> {
    if !valid_audiocpp_id(id) {
        bail!("Invalid audio.cpp model ID");
    }
    let (_, selected) = recipe(&models.join("audio.cpp").join(format!("{id}.json")))
        .filter(|(_, r)| !is_tool(&r.kind))
        .context("Choose an installed audio.cpp model in MODELS/audio.cpp")?;
    let (version, server) = resolve_build(&selected, version)?;
    Ok(Resident {
        id: id.into(),
        graphics: graphics(&selected, &version),
        version,
        server,
    })
}

/// The executable of one installed build that can run this recipe.
fn resolve_build(selected: &Recipe, version: &str) -> Result<(String, String)> {
    let (version, path) = if let Some(path) = env::var_os("ACEMUSIC_AUDIOCPP_SERVER") {
        ("external", PathBuf::from(path))
    } else {
        if !valid_audiocpp_id(version) || version == "external" {
            bail!("Invalid audio.cpp build ID");
        }
        let build = manifest(&manifest_path(version));
        if !compatible(build.as_ref(), selected) {
            bail!("Choose a build with support for this audio.cpp model and device");
        }
        let server = executable(version);
        if version == PIN
            && let Some(asset) = acemusic::audio_install::asset()?
        {
            acemusic::audio_install::check(&asset, &server)
                .context("Install the pinned audio.cpp engine in Setup")?;
        }
        (version, server)
    };
    if !path.is_absolute() || !path.is_file() {
        bail!(
            "Missing audio.cpp server. Install build {version} or select another installed build"
        );
    }
    let server: String = path.to_str().context("Invalid audio.cpp path")?.into();
    Ok((version.into(), server))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_tool_uses_the_chosen_model_or_the_only_one() {
        let ids = |list: &[&str]| list.iter().map(|id| id.to_string()).collect();
        let chosen = |list: &[&str], saved: &str| preferred(ids(list), &json!(saved));
        assert_eq!(chosen(&["a", "b", "c"], "a").as_deref(), Some("a"));
        assert_eq!(chosen(&["a"], "gone").as_deref(), Some("a"));
        assert_eq!(chosen(&["a", "b"], "gone"), None);
        assert_eq!(preferred(vec![], &Value::Null), None);
    }

    #[test]
    fn a_speech_model_says_which_voices_it_has() {
        let spec = json!({"options": {"request": [
            {"name": "voice_id", "type": "enum", "values": ["a", "b"], "default": "a"},
            {"name": "speed", "type": "float", "default": 1},
            {"name": "output_path", "type": "string"},
        ]}});
        let fields = choices(&spec, &json!({}));
        assert_eq!(fields["voice_id"]["values"], json!(["a", "b"]));
        assert!(fields["speed"].is_object() && fields["output_path"].is_null());
        let fields = choices(&json!({}), &json!({"voices": ["alba"]}));
        assert_eq!(fields["voice_id"]["default"], "alba");
    }

    #[test]
    fn aligner_paths_stay_inside_the_model_folder() {
        assert!(plain_relative(
            "packages/Qwen3-ASR-1.7B-GGUF/aligner/a.gguf"
        ));
        assert!(plain_relative("a.gguf"));
        for name in [
            "",
            "/etc/a.gguf",
            "../a.gguf",
            "a/../../b",
            "C:\\a.gguf",
            "a//b",
            "./a",
        ] {
            assert!(!plain_relative(name), "{name}");
        }
    }

    #[test]
    fn tools_say_whether_the_engine_is_missing_or_lacks_the_model() {
        let models = env::temp_dir().join(format!("ace-tools-{}", super::super::new_id()));
        let folder = models.join("audio.cpp");
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("split.gguf"), b"").unwrap();
        fs::write(
            folder.join("htdemucs.json"),
            br#"{"family":"htdemucs","kind":"sep","path":"split.gguf","backend":"metal"}"#,
        )
        .unwrap();
        // A recipe whose weights are gone is not listed at all: the page offers the download.
        fs::write(
            folder.join("gone.json"),
            br#"{"family":"deformer","kind":"sep","path":"missing.gguf","backend":"metal"}"#,
        )
        .unwrap();
        let list = tool_list(&models, SEPARATION, &[]);
        assert_eq!(list.as_object().unwrap().len(), 1);
        assert_eq!(list["htdemucs"]["available"], false);
        assert_eq!(list["htdemucs"]["reason"], "engine");
        let other = json!({"backend": "metal", "families": "ace_music,rosvot"});
        let list = tool_list(&models, SEPARATION, &[("b1".into(), Some(other))]);
        assert_eq!(list["htdemucs"]["reason"], "build");
        let right = json!({"backend": "metal", "families": "htdemucs"});
        let list = tool_list(&models, SEPARATION, &[("b2".into(), Some(right))]);
        assert_eq!(list["htdemucs"]["available"], true);
        assert!(list["htdemucs"].get("slow").is_none());
        assert!(list["htdemucs"]["reason"].is_null());
        // DeFormer is marked slow; its pace is known only where it was measured.
        for (name, backend) in [
            ("deformer", "metal"),
            ("deformer-s", "metal"),
            ("deformer-c", "cuda"),
        ] {
            fs::write(
                folder.join(format!("{name}.json")),
                json!({"family":"deformer","kind":"sep","path":"split.gguf","backend":backend})
                    .to_string(),
            )
            .unwrap();
        }
        let list = tool_list(&models, SEPARATION, &[]);
        assert_eq!(list["deformer"]["slow"], true);
        assert_eq!(list["deformer"]["pace"], 7.3);
        assert_eq!(list["deformer-s"]["pace"], 3.1);
        assert!(list["deformer-c"]["pace"].is_null());
        fs::remove_dir_all(models).unwrap();
    }

    #[test]
    fn lyrics_recipes_get_their_aligner_and_the_engine_s_vad() {
        let root = env::temp_dir().join(format!("ace-asr-{}", super::super::new_id()));
        fs::create_dir_all(root.join("pkg/aligner")).unwrap();
        let engine = root.join("engine");
        fs::create_dir_all(engine.join("silero_vad")).unwrap();
        fs::write(engine.join("silero_vad/silero_vad_16k.safetensors"), b"x").unwrap();
        let server = engine.join(acemusic::audio_install::SERVER);
        let recipe = json!({"aligner": "pkg/aligner/a.gguf"});
        let mut config = json!({"family": "qwen3_asr", "kind": "asr"});
        let missing = add_helpers(&mut config, &recipe, &root, &server);
        assert!(missing.unwrap_err().to_string().contains("aligner"));
        fs::write(root.join("pkg/aligner/a.gguf"), b"x").unwrap();
        add_helpers(&mut config, &recipe, &root, &server).unwrap();
        assert_eq!(
            config["session_options"]["qwen3_asr.forced_aligner_path"],
            json!(root.join("pkg/aligner/a.gguf").to_str().unwrap())
        );
        assert_eq!(
            config["vad"],
            json!(engine.join("silero_vad").to_str().unwrap())
        );
        let escape = json!({"aligner": "../pkg/aligner/a.gguf"});
        assert!(
            add_helpers(
                &mut json!({"kind": "asr"}),
                &escape,
                &root.join("pkg"),
                &server
            )
            .is_err()
        );
        let mut separator = json!({"family": "htdemucs", "kind": "sep"});
        add_helpers(&mut separator, &json!({}), &root, &root.join("none/server")).unwrap();
        assert!(separator.get("vad").is_none() && separator.get("session_options").is_none());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn discovery_skips_missing_weights_and_unrelated_files() {
        let root = env::temp_dir().join(format!("ace-audiocpp-{}", super::super::new_id()));
        let folder = root.join("audio.cpp");
        fs::create_dir_all(&folder).unwrap();
        let cfg = json!({"path":"voice.gguf","family":"supertonic","backend":"cpu","kind":"tts"});
        for name in ["speech.json", "bad.name.json", "speech.ini"] {
            fs::write(folder.join(name), cfg.to_string()).unwrap();
        }
        assert!(recipe(&folder.join("speech.json")).is_none());
        fs::write(folder.join("voice.gguf"), []).unwrap();
        let mut found = json!({});
        inventory(&mut found, &root);
        assert_eq!(found["audiocpp"]["models"], json!({"speech":"tts"}));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn separation_recipes_are_listed_apart_and_never_launch_as_the_engine() {
        let root = env::temp_dir().join(format!("ace-audiocpp-sep-{}", super::super::new_id()));
        let folder = root.join("audio.cpp");
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("stems.gguf"), []).unwrap();
        let cfg = json!({"path":"stems.gguf","family":"htdemucs","backend":"metal","kind":"sep"});
        fs::write(folder.join("demucs.json"), cfg.to_string()).unwrap();
        let custom = json!({"path":"stems.gguf","family":"deformer","backend":"cpu","kind":"sep",
            "license":"CC-BY-4.0","sample_rate":48000});
        fs::write(folder.join("deformer.json"), custom.to_string()).unwrap();
        let broken = json!({"path":"stems.gguf","family":"htdemucs","backend":"cpu","kind":"sep","sample_rate":100});
        fs::write(folder.join("broken.json"), broken.to_string()).unwrap();
        let mut found = json!({});
        inventory(&mut found, &root);
        // Installed builds still list; separation recipes are not generation models.
        assert!(found["audiocpp"]["models"]["demucs"].is_null());
        let list = separators(&root);
        assert_eq!(list["demucs"]["license"], "MIT (Meta Demucs)");
        assert_eq!(list["deformer"]["license"], "CC-BY-4.0");
        assert!(list["broken"].is_null());
        assert!(resolve(&root, "demucs", PIN).is_err());
        assert!(resolve_separator(&root, "missing", None).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn inventory_filters_by_compiled_families_and_device() {
        let build = json!({"backend":"cuda","families":"ace_music,supertonic"});
        let mut selected = Recipe {
            family: "supertonic".into(),
            kind: "tts".into(),
            backend: "cpu".into(),
            graphics: true,
            license: None,
        };
        assert!(compatible(Some(&build), &selected));
        selected.backend = "metal".into();
        assert!(!compatible(Some(&build), &selected));
        selected.backend = "cuda".into();
        selected.family = "moss_soundeffect".into();
        assert!(!compatible(Some(&build), &selected));
    }

    #[test]
    fn models_of_the_first_engine_may_use_the_graphics_card() {
        let mut selected = Recipe {
            family: "htdemucs".into(),
            kind: "sep".into(),
            backend: "cpu".into(),
            graphics: true,
            license: None,
        };
        assert!(on_graphics(&selected, PIN));
        // An engine of one's own is used as it is, and a recipe can ask for the processor.
        assert!(!on_graphics(&selected, "external"));
        selected.graphics = false;
        assert!(!on_graphics(&selected, PIN));
        selected.graphics = true;
        selected.backend = "metal".into();
        assert!(!on_graphics(&selected, PIN));
        // Speech is written for the processor, all but the family that is made for a card.
        selected.backend = "cpu".into();
        selected.kind = "tts".into();
        assert!(!on_graphics(&selected, PIN));
        selected.family = "minimax_h3".into();
        assert!(on_graphics(&selected, PIN));
    }

    #[test]
    fn checked_launch_rejects_paths_and_native_overrides_win() {
        use acemusic::{runtime::uses_audiocpp, settings::checked_launch};
        let mut launch =
            json!({"mode":"auto","model":"audiocpp","audiocpp":"speech","audiocpp_version":PIN});
        assert_eq!(checked_launch(&launch).unwrap(), launch);
        assert!(uses_audiocpp(&json!({}), &launch));
        assert!(!uses_audiocpp(&json!({"model":"flash"}), &launch));
        assert!(!uses_audiocpp(&json!({"backend":"cpp"}), &launch));
        for name in ["", "dir/model", "..", "../bin", "an id"] {
            launch["audiocpp_version"] = json!(name);
            assert!(checked_launch(&launch).is_err());
            assert!(resolve(Path::new("."), name, PIN).is_err());
        }
    }
}
