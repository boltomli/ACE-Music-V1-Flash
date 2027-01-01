//! Model downloads for the setup page: what this computer's configuration needs from the
//! hub, and one download at a time that the page follows and can stop.
use acemusic::addons::{Addons, Step15};
use acemusic::audio_models as audio;
use acemusic::fetch::{self, Hub, Progress};
use acemusic::mirrors::{self, Choice};
use acemusic::pictures::Selection;
use acemusic::plan::Precision;
use anyhow::Result;
use serde::Serialize;
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

/// What the page asks for: a folder (empty for the default one), the chosen precision,
/// where to download from (empty for the saved choice), and a token the user typed, which is
/// used for this request and never saved.
#[derive(Clone, serde::Deserialize)]
pub struct Request {
    pub path: String,
    pub precision: Option<String>,
    pub source: String,
    pub token: Option<String>,
    pub sheetsage2: bool,
    #[serde(default)]
    pub audio_encoder: bool,
    pub addons_only: bool,
    #[serde(default)]
    pub yue2: bool,
    #[serde(default)]
    pub audiocpp: Vec<String>,
    /// Picture models that sd.cpp draws with.
    #[serde(default)]
    pub pictures: Vec<String>,
    /// Language models that llama.cpp writes lyrics with.
    #[serde(default)]
    pub writers: Vec<String>,
    /// The program that speaks with online language models.
    #[serde(default)]
    pub pi: bool,
    #[serde(default)]
    pub step10: bool,
    pub step_lm: Option<String>,
    pub step_dit: Option<String>,
    pub step_vae: Option<String>,
}

struct Wanted {
    hub: Hub,
    root: PathBuf,
    folders: Vec<&'static str>,
    files: Vec<fetch::RemoteFile>,
    extra: Addons,
    audio: Vec<audio::Model>,
    packages: Vec<acemusic::audio_catalog::Selection>,
    pictures: Selection,
    writers: Vec<String>,
    pi: bool,
    reuse_engine: bool,
}

fn wanted(request: &Request) -> Result<Wanted> {
    // The same choice as in the settings of the music page.
    if let Some(choice) = Choice::parse(&request.source)
        && choice != mirrors::choice()
    {
        choice.save()?;
    }
    let step = match (&request.step_lm, &request.step_dit) {
        (Some(lm), Some(dit)) => Some(
            Step15::new(lm, &[dit])?.with_vae(
                request
                    .step_vae
                    .as_deref()
                    .unwrap_or(acemusic::addons::DEFAULT_VAE),
            )?,
        ),
        (None, None) => None,
        _ => anyhow::bail!("Select both an ACE-Step LM and DiT"),
    };
    let extra = Addons {
        step,
        yue2: request.yue2,
        step10: request.step10,
        sheetsage2: request.sheetsage2,
        audio_encoder: request.audio_encoder,
    };
    let token = request.token.clone().filter(|text| !text.trim().is_empty());
    let root = match request.path.trim() {
        "" => fetch::default_directory(),
        path => PathBuf::from(path),
    };
    let packages = acemusic::audio_catalog::select(&root, &request.audiocpp)?;
    let audio = audio::select(&root, &request.audiocpp)?;
    let pictures = Selection::new(&request.pictures)?;
    let writers = request.writers.clone();
    acemusic::llama::check(&writers)?;
    let reuse_engine = !request.audiocpp.is_empty()
        && audio::saved_engine(&acemusic::settings::read()).is_some_and(|(id, _)| {
            request
                .audiocpp
                .iter()
                .all(|model| *model == id || !acemusic::audio_catalog::launchable(model))
        });
    // Returning from Settings to add a component must not change a working
    // Flash installation or depend on the main model registry being online.
    if request.addons_only {
        return Ok(Wanted {
            hub: Hub::of(None, token),
            root,
            folders: Vec::new(),
            files: Vec::new(),
            extra,
            audio,
            packages,
            pictures,
            writers,
            pi: request.pi,
            reuse_engine,
        });
    }
    let precision = request.precision.as_deref().and_then(Precision::parse);
    let fetch::Flash {
        hub,
        folders,
        files,
    } = fetch::Flash::wanted(&root, precision, token)?;
    Ok(Wanted {
        hub,
        root,
        folders,
        files,
        extra,
        audio,
        packages,
        pictures,
        writers,
        pi: request.pi,
        reuse_engine,
    })
}

/// A failure as the page shows it: `kind` picks the page's own words, `message` is the
/// detail under them.
pub fn failure(error: &anyhow::Error) -> Value {
    // Preparing an environment runs uv. Its own words say what went wrong, and the page has
    // no other place that shows them.
    if let Some(command) = error.downcast_ref::<acemusic::runtime::CommandFailed>() {
        let shown = command.output.len().saturating_sub(20);
        let mut message = command.output[shown..].join("\n");
        if !message.is_empty() {
            message.push('\n');
        }
        message.push_str(&format!("({})", command.status));
        return json!({"kind": "setup", "hub": null, "message": message});
    }
    let (kind, hub) = if let Some(refused) = error.downcast_ref::<fetch::Refused>() {
        let kind = if refused.token {
            "forbidden"
        } else {
            "private"
        };
        (kind, Some(&refused.endpoint))
    } else if let Some(silent) = error.downcast_ref::<fetch::Unreachable>() {
        ("unreachable", Some(&silent.endpoint))
    } else {
        ("other", None)
    };
    // Which hub answered so: the page does not know which one was asked.
    let hub = hub.map(|endpoint| mirrors::host(endpoint));
    json!({"kind": kind, "hub": hub, "message": format!("{error:#}")})
}

/// Keep a failed command's output beside service.log, so it can still be sent after the
/// page has moved on. The page shows the error whether or not this can be written.
fn save_output(error: &anyhow::Error) {
    if let Some(command) = error.downcast_ref::<acemusic::runtime::CommandFailed>() {
        let path = acemusic::settings::path().with_file_name("setup.log");
        let _ = path.parent().map(std::fs::create_dir_all);
        let text = format!("{}\n({})\n", command.output.join("\n"), command.status);
        let _ = std::fs::write(path, text);
    }
}

impl Wanted {
    // Download-only tools do not need a generation engine. A mixed selection
    // shares one engine, even when its weights live in different repositories.
    fn runs_audio(&self) -> bool {
        let packages = self
            .packages
            .iter()
            .map(|p| (p.launchable(), p.uses_engine()));
        engine_wanted(self.audio.is_empty(), self.reuse_engine, packages)
    }

    fn engine(&self) -> Result<Option<acemusic::audio_install::Asset>> {
        if !self.runs_audio() {
            return Ok(None);
        }
        acemusic::audio_engine::pending()
    }
}

/// Whether a selection needs the pinned audio.cpp engine: `packages` are (launchable,
/// uses the engine). Reusing the saved generation model's engine covers only generation:
/// track tools run in the pinned build, so selecting one always checks for it.
fn engine_wanted(
    no_audio: bool,
    reuse: bool,
    packages: impl Iterator<Item = (bool, bool)>,
) -> bool {
    let (mut generation, mut tools) = (false, false);
    for (launchable, uses_engine) in packages {
        generation |= launchable;
        tools |= uses_engine && !launchable;
    }
    tools || (!reuse && (!no_audio || generation))
}

/// What a download would fetch, without fetching it.
pub fn offer(request: &Request) -> Result<Value> {
    let wanted = wanted(request)?;
    let mut missing = Vec::new();
    let mut remaining = 0;
    for (folder, size) in wanted
        .folders
        .iter()
        .map(|&folder| {
            let files = fetch::select(&wanted.files, &[folder]);
            (folder, fetch::preview_bytes(&wanted.root, &files))
        })
        .chain(wanted.extra.preview_by_directory(&wanted.root))
    {
        if size > 0 {
            missing.push(folder);
            remaining += size;
        }
    }
    let mut audio_bytes = 0;
    let mut configure = false;
    if let Some(engine) = wanted.engine()? {
        missing.push("audio.cpp");
        audio_bytes += engine.size;
        remaining += engine.size;
    }
    if wanted.runs_audio()
        && let Some(engine) = acemusic::audio_install::graphics_pending()
    {
        if missing.last() != Some(&"audio.cpp") {
            missing.push("audio.cpp");
        }
        audio_bytes += engine.size;
        remaining += engine.size;
    }
    let picture_engine = wanted.pictures.engine_bytes()?;
    if picture_engine > 0 {
        missing.push("sd.cpp");
    }
    let mut picture_bytes = picture_engine;
    remaining += picture_engine;
    for (id, total, left) in wanted.pictures.sizes(&wanted.root) {
        // Listed when any of its files is missing, also one counted for another model.
        if !acemusic::pictures::model(id)?.present(&wanted.root) {
            missing.push(id);
        }
        picture_bytes += total;
        remaining += left;
    }
    let mut writer_bytes = 0;
    if !wanted.writers.is_empty() {
        writer_bytes = acemusic::llama::engine_bytes()?;
        remaining += writer_bytes;
        if writer_bytes > 0 {
            missing.push("llama.cpp");
        }
    }
    for id in &wanted.writers {
        let model = acemusic::llama::model(id)?;
        if !model.present(&wanted.root) {
            missing.push(id);
        }
        writer_bytes += model.size();
        remaining += model.remaining(&wanted.root);
    }
    let mut pi_bytes = 0;
    if wanted.pi {
        pi_bytes = acemusic::pi::missing_bytes()?;
        remaining += pi_bytes;
        if pi_bytes > 0 {
            missing.push("pi");
        }
    }
    let mut unknown_size = false;
    let previews = wanted
        .audio
        .iter()
        .map(|model| {
            model
                .preview()
                .map(|(id, total, left, pending)| (id, Some(total), left, pending))
        })
        .chain(
            wanted
                .packages
                .iter()
                .map(acemusic::audio_catalog::Selection::preview),
        );
    for preview in previews {
        let (id, total, left, pending) = preview?;
        if left > 0 || total.is_none() {
            missing.push(id);
        }
        unknown_size |= total.is_none();
        remaining += left;
        audio_bytes += total.unwrap_or_default();
        configure |= pending;
    }
    Ok(json!({
        "source": mirrors::choice().name(),
        "repository": wanted.hub.repository,
        "path": wanted.root,
        "folders": missing,
        "unknown_size": unknown_size,
        "needs_install": configure || wanted.extra.needs_install(&wanted.root),
        "bytes": audio_bytes + picture_bytes + writer_bytes + pi_bytes + wanted.extra.bytes() + wanted.files.iter().map(|file| file.size).sum::<u64>(),
        "remaining_bytes": remaining,
    }))
}

#[derive(Clone, Default, Serialize)]
pub struct Status {
    pub running: bool,
    /// The last download finished and its files are in `path`.
    pub done: bool,
    pub stopped: bool,
    pub error: Option<Value>,
    pub path: Option<PathBuf>,
    pub progress: Progress,
    pub installing: Option<String>,
}

/// Do `work`, and once more after `release` when the running service was in the way. What was
/// fetched and verified the first time is kept, so the second time only puts it in place.
fn freeing_models(
    mut work: impl FnMut() -> Result<()>,
    release: impl FnOnce() -> Result<()>,
) -> Result<()> {
    match work() {
        Err(error) if error.is::<fetch::ModelsInUse>() => {
            release()?;
            work()
        }
        result => result,
    }
}

#[derive(Default)]
pub struct Downloads {
    pub status: Mutex<Status>,
    cancel: AtomicBool,
}

impl Downloads {
    /// Start a download unless one is running.
    ///
    /// The service holds a read lease on the model folder, so files it may be using cannot be
    /// replaced. New ones are added beside it. `release` frees the folder, and is asked only
    /// when a verified file is to replace one that is there: most downloads leave the
    /// service, and a song it is making, alone.
    pub fn start(
        self: &Arc<Self>,
        request: Request,
        release: impl FnOnce(&mut dyn FnMut(&str)) -> Result<()> + Send + 'static,
    ) {
        {
            let mut status = self.status.lock().unwrap();
            if status.running {
                return;
            }
            *status = Status {
                running: true,
                ..Status::default()
            };
        }
        self.cancel.store(false, Ordering::Relaxed);
        let downloads = self.clone();
        std::thread::spawn(move || {
            let result = wanted(&request).and_then(|wanted| {
                let work = || {
                    downloads.status.lock().unwrap().path = Some(wanted.root.clone());
                    let mut progress = |state: &Progress| {
                        downloads.status.lock().unwrap().progress = state.clone()
                    };
                    if let Some(engine) = wanted.engine()? {
                        acemusic::audio_engine::install(&engine, &downloads.cancel, &mut progress)?;
                    }
                    if wanted.runs_audio()
                        && let Err(error) =
                            acemusic::audio_engine::add_graphics(&downloads.cancel, &mut progress)
                    {
                        // The next start of the app tries again; the models run without it.
                        if error.is::<fetch::Cancelled>() {
                            return Err(error);
                        }
                        eprintln!("The audio.cpp engine for graphics cards: {error:#}");
                    }
                    if !wanted.files.is_empty() {
                        fetch::download(
                            &wanted.hub,
                            &wanted.files,
                            &wanted.root,
                            &downloads.cancel,
                            &mut progress,
                        )?;
                    }
                    let token = wanted.hub.token.clone();
                    for model in &wanted.audio {
                        model.install(token.clone(), &downloads.cancel, &mut progress)?;
                    }
                    for package in &wanted.packages {
                        package.install(token.clone(), &downloads.cancel, &mut progress)?;
                    }
                    wanted
                        .pictures
                        .install(&wanted.root, &downloads.cancel, &mut progress)?;
                    let saved = acemusic::settings::read();
                    for (key, video) in [("picture_model", false), ("video_model", true)] {
                        if let Some(id) = wanted.pictures.preferred(saved[key].as_str(), video) {
                            acemusic::settings::merge(&json!({key: id}))?;
                        }
                    }
                    for id in &wanted.writers {
                        acemusic::llama::install(
                            id,
                            &wanted.root,
                            &downloads.cancel,
                            &mut progress,
                        )?;
                    }
                    if let Some(id) = acemusic::llama::preferred(&wanted.writers) {
                        acemusic::language::remember(acemusic::language::OWN, id)?;
                    }
                    if wanted.pi && acemusic::pi::missing_bytes()? > 0 {
                        acemusic::pi::install(&downloads.cancel, &mut progress)?;
                    }
                    if wanted.audio.iter().any(|model| model.sings())
                        || wanted.packages.iter().any(|package| package.sings())
                    {
                        acemusic::runtime::add_singing(&downloads.cancel, |line| {
                            downloads.status.lock().unwrap().installing = Some(line.to_owned());
                        })?;
                    }
                    wanted.extra.setup(
                        &wanted.root,
                        token,
                        &downloads.cancel,
                        &mut progress,
                        |line| {
                            downloads.status.lock().unwrap().installing = Some(line.to_owned());
                        },
                    )
                };
                freeing_models(work, || {
                    release(&mut |text| {
                        downloads.status.lock().unwrap().installing = Some(text.to_owned());
                    })?;
                    downloads.status.lock().unwrap().installing = None;
                    Ok(())
                })
            });
            let mut status = downloads.status.lock().unwrap();
            status.running = false;
            match result {
                Ok(()) => status.done = true,
                Err(error) if error.is::<fetch::Cancelled>() => status.stopped = true,
                Err(error) => {
                    save_output(&error);
                    status.error = Some(failure(&error));
                }
            }
        });
    }

    /// Ask the running download to stop; what arrived is kept for the next one.
    pub fn stop(&self) {
        self.cancel.store(true, Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_service_is_stopped_only_when_it_holds_a_file_to_be_replaced() {
        use anyhow::Context as _;
        let held = || Err(anyhow::Error::new(fetch::ModelsInUse)).context("Preparing the encoder");
        let mut tries = 0;
        let mut released = false;
        let result = freeing_models(
            || {
                tries += 1;
                if tries == 1 { held() } else { Ok(()) }
            },
            || {
                released = true;
                Ok(())
            },
        );
        assert!(result.is_ok() && released);
        assert_eq!(tries, 2);

        // Nothing in the way, or another fault: the service goes on.
        let kept = || panic!("the service was stopped");
        freeing_models(|| Ok(()), kept).unwrap();
        assert!(freeing_models(|| anyhow::bail!("no space left"), kept).is_err());

        // A song in progress keeps the service, and the page is told why.
        let error = freeing_models(held, || anyhow::bail!("A song is being generated"));
        let shown = failure(&error.unwrap_err());
        assert!(
            shown["message"]
                .as_str()
                .unwrap()
                .contains("being generated")
        );
    }

    #[test]
    fn a_failed_setup_command_reports_its_last_lines() {
        let error = anyhow::Error::new(acemusic::runtime::CommandFailed {
            status: "exit code: 1".into(),
            output: (0..30).map(|n| format!("line {n}")).collect(),
        })
        .context("Prepare YuE2");
        let shown = failure(&error);
        assert_eq!(shown["kind"], "setup");
        let message = shown["message"].as_str().unwrap();
        assert!(message.starts_with("line 10\n"), "{message}");
        assert!(message.ends_with("line 29\n(exit code: 1)"), "{message}");
        // Every other failure keeps its kind.
        assert_eq!(failure(&anyhow::anyhow!("disk full"))["kind"], "other");
    }

    // Run the test binary under Contents/MacOS with a disposable HOME and
    // the built app's Resources. No model weights or live service required.
    #[test]
    fn studio_tools_alone_still_install_the_engine() {
        let tool = (false, true);
        let generation = (true, true);
        let download_only = (false, false);
        // Only Studio tools, even with a saved generation model whose engine is reused.
        assert!(engine_wanted(true, false, [tool].into_iter()));
        assert!(engine_wanted(true, true, [tool].into_iter()));
        assert!(engine_wanted(true, true, [generation, tool].into_iter()));
        // Generation models keep the reuse rule; download-only packages need no engine.
        assert!(engine_wanted(true, false, [generation].into_iter()));
        assert!(!engine_wanted(true, true, [generation].into_iter()));
        assert!(!engine_wanted(true, false, [download_only].into_iter()));
        assert!(engine_wanted(false, false, std::iter::empty()));
        assert!(!engine_wanted(false, true, std::iter::empty()));
        assert!(!engine_wanted(true, false, std::iter::empty()));
    }

    #[test]
    #[ignore = "downloads Supertonic using a locally installed pinned engine"]
    fn download_speech_model() {
        let root = PathBuf::from(std::env::var_os("ACEMUSIC_TEST_AUDIO_ROOT").unwrap());
        let request: Request = serde_json::from_value(json!({
            "path": root, "source": "auto", "addons_only": true,
            "sheetsage2": false, "audiocpp": ["supertonic"]
        }))
        .unwrap();
        let before = offer(&request).unwrap();
        assert_eq!(before["bytes"], audio::cards()["supertonic"]["size"]);
        let downloads = Arc::new(Downloads::default());
        downloads.start(request.clone(), |_| Ok(()));
        loop {
            let status = downloads.status.lock().unwrap().clone();
            if !status.running {
                assert!(status.done, "{:?}", status.error);
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(200));
        }
        let after = offer(&request).unwrap();
        assert_eq!(after["remaining_bytes"], 0);
        assert_eq!(after["needs_install"], false);
        assert!(audio::installed(&root).contains(&"supertonic"));
    }

    #[test]
    fn picture_models_are_offered_with_their_engine_and_without_music_models() {
        let folder = tempfile::tempdir().unwrap();
        let request = |pictures: &[&str]| -> Request {
            serde_json::from_value(json!({
                "path": folder.path(), "source": "auto", "addons_only": true,
                "sheetsage2": false, "pictures": pictures,
            }))
            .unwrap()
        };
        assert!(offer(&request(&["another"])).is_err());
        let result = offer(&request(&["flux2-klein"]));
        if let Some(reason) = acemusic::pictures::unsupported() {
            assert_eq!(result.unwrap_err().to_string(), reason);
            return;
        }
        let offered = result.unwrap();
        let engine = acemusic::pictures::engine().is_none();
        let expected = if engine {
            json!(["sd.cpp", "flux2-klein"])
        } else {
            json!(["flux2-klein"])
        };
        assert_eq!(offered["folders"], expected);
        assert_eq!(offered["bytes"], offered["remaining_bytes"]);
        let model = acemusic::pictures::model("flux2-klein").unwrap();
        assert_eq!(offered["bytes"].as_u64().unwrap() > model.size(), engine);
    }

    #[test]
    fn writing_models_are_offered_with_their_engine_and_without_music_models() {
        let folder = tempfile::tempdir().unwrap();
        let request = |writers: &[&str]| -> Request {
            serde_json::from_value(json!({
                "path": folder.path(), "source": "auto", "addons_only": true,
                "sheetsage2": false, "writers": writers,
            }))
            .unwrap()
        };
        assert!(offer(&request(&["another"])).is_err());
        let result = offer(&request(&["qwen3.5-4b"]));
        if let Some(reason) = acemusic::llama::unsupported() {
            assert_eq!(result.unwrap_err().to_string(), reason);
            return;
        }
        let offered = result.unwrap();
        let engine = acemusic::llama::engine_bytes().unwrap();
        let expected = if engine > 0 {
            json!(["llama.cpp", "qwen3.5-4b"])
        } else {
            json!(["qwen3.5-4b"])
        };
        assert_eq!(offered["folders"], expected);
        assert_eq!(offered["bytes"], offered["remaining_bytes"]);
        let model = acemusic::llama::model("qwen3.5-4b").unwrap();
        assert_eq!(offered["bytes"], engine + model.size());
    }

    #[test]
    fn pi_is_offered_only_when_it_was_chosen() {
        let folder = tempfile::tempdir().unwrap();
        let request = |more: Value| -> Request {
            let mut request = json!({
                "path": folder.path(), "source": "auto", "addons_only": true, "sheetsage2": false,
            });
            request
                .as_object_mut()
                .unwrap()
                .extend(more.as_object().unwrap().clone());
            serde_json::from_value(request).unwrap()
        };
        assert_eq!(offer(&request(json!({}))).unwrap()["folders"], json!([]));
        let Ok(size) = acemusic::pi::missing_bytes() else {
            // There is none for this computer, and Setup says why.
            assert!(offer(&request(json!({"pi": true}))).is_err());
            return;
        };
        let offered = offer(&request(json!({"pi": true}))).unwrap();
        let expected = if size > 0 { json!(["pi"]) } else { json!([]) };
        assert_eq!(offered["folders"], expected);
        assert_eq!(offered["remaining_bytes"], size);
        assert_eq!(offered["needs_install"], false);
    }

    #[test]
    #[ignore = "requires a thin macOS bundle and an empty temporary HOME"]
    fn thin_bundle_installs_only_for_generation() {
        let home = PathBuf::from(std::env::var_os("ACEMUSIC_TRIAL_ROOT").unwrap());
        assert_eq!(std::env::var_os("HOME").unwrap(), home.as_os_str());
        let engine_root = acemusic::audio_install::directory();
        assert!(!engine_root.exists());
        let mut request: Request = serde_json::from_value(json!({
            "path": home.join("models"), "source":"huggingface",
            "sheetsage2":false, "addons_only":true,
        }))
        .unwrap();
        let catalog = audio::cards();
        let cards = catalog.as_object().unwrap();
        assert!(cards.contains_key("supertonic"));
        let asset = acemusic::audio_engine::pending().unwrap().unwrap();
        assert!(wanted(&request).unwrap().engine().unwrap().is_none());
        let other = cards.iter().find(|(_, c)| c["kind"] == "other").unwrap().0;
        request.audiocpp = vec![other.clone()];
        assert!(wanted(&request).unwrap().engine().unwrap().is_none());
        request.audiocpp = vec!["supertonic".into(), "moss-sfx".into()];
        let plan = offer(&request).unwrap();
        assert_eq!(
            plan["folders"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|s| **s == "audio.cpp")
                .count(),
            1
        );
        assert!(!engine_root.exists());
        acemusic::audio_engine::install(&asset, &AtomicBool::new(false), &mut |_| {}).unwrap();
        assert!(acemusic::audio_engine::ready());
        let second = offer(&request).unwrap();
        assert_eq!(
            plan["remaining_bytes"].as_u64().unwrap() - second["remaining_bytes"].as_u64().unwrap(),
            asset.size
        );
        assert!(acemusic::audio_engine::pending().unwrap().is_none());
    }

    #[test]
    #[ignore = "requires the packaged catalog, a temporary HOME and a real Kokoro download"]
    fn setup_downloads_kokoro_from_a_clean_install() {
        let home = PathBuf::from(std::env::var_os("ACEMUSIC_TRIAL_ROOT").unwrap());
        assert_eq!(std::env::var_os("HOME").unwrap(), home.as_os_str());
        let id = "cpp-tts-kokoro_82m_q8_0";
        let request: Request = serde_json::from_value(json!({
            "path": home.join("models"), "source":"auto", "audiocpp":[id],
            "sheetsage2":false, "addons_only":true,
        }))
        .unwrap();
        let start = std::time::Instant::now();
        let plan = offer(&request).unwrap();
        eprintln!("Offer in {:?}: {plan}", start.elapsed());
        assert!(
            plan["folders"]
                .as_array()
                .unwrap()
                .iter()
                .any(|name| name == id)
        );
        let downloads = Arc::new(Downloads::default());
        downloads.start(request.clone(), |_| Ok(()));
        loop {
            std::thread::sleep(std::time::Duration::from_millis(500));
            let status = downloads.status.lock().unwrap().clone();
            if !status.running {
                assert!(status.done, "{:?}", status.error);
                break;
            }
            if start.elapsed().as_secs() > 300 {
                downloads.stop();
                panic!("Download timed out at {:?}", status.progress);
            }
        }
        assert!(acemusic::audio_engine::ready());
        assert!(audio::installed(&home.join("models")).contains(&id));
        assert_eq!(offer(&request).unwrap()["remaining_bytes"], 0);
        eprintln!("Installed and ready in {:?}", start.elapsed());
    }

    #[test]
    fn returning_to_setup_can_install_both_addons_without_listing_flash() {
        let root = tempfile::tempdir().unwrap();
        let mut request = Request {
            path: root.path().to_string_lossy().into_owned(),
            precision: None,
            source: "huggingface".into(),
            token: None,
            sheetsage2: true,
            audio_encoder: false,
            addons_only: true,
            yue2: true,
            audiocpp: vec![],
            pictures: vec![],
            writers: vec![],
            pi: false,
            step10: false,
            step_lm: None,
            step_dit: None,
            step_vae: None,
        };
        let plan = offer(&request).unwrap();
        assert_eq!(
            plan["folders"],
            json!([
                "yue2",
                "yue2/vae",
                "sheetsage2/SheetSage2",
                "sheetsage2/MERT-v2-FullSong"
            ])
        );
        assert_eq!(plan["remaining_bytes"], plan["bytes"]);
        assert_eq!(plan["needs_install"], true);
        assert_eq!(root.path().read_dir().unwrap().count(), 0);
        request.step_lm = Some("4B".into());
        request.step_dit = Some("xl-sft".into());
        let combined = offer(&request).unwrap();
        assert_eq!(
            combined["bytes"].as_u64().unwrap(),
            plan["bytes"].as_u64().unwrap() + 19_947_675_968
        );
        request.yue2 = false;
        request.sheetsage2 = false;
        let only_step = offer(&request).unwrap();
        assert_eq!(only_step["remaining_bytes"], 19_947_675_968_u64);
        assert_eq!(only_step["needs_install"], true);
        assert!(
            !only_step["folders"]
                .as_array()
                .unwrap()
                .contains(&json!("step15/scragvae"))
        );
        request.step_vae = Some("scragvae".into());
        let community = offer(&request).unwrap();
        assert_eq!(community["remaining_bytes"], 20_285_066_436_u64);
        assert!(
            community["folders"]
                .as_array()
                .unwrap()
                .contains(&json!("step15/scragvae"))
        );
        request.step_vae = None;
        request.step_dit = None;
        assert!(offer(&request).is_err());
        request.step_lm = None;
        request.yue2 = true;
        let native = offer(&request).unwrap();
        assert_eq!(native["folders"], json!(["yue2", "yue2/vae"]));
        request.yue2 = false;
        request.step10 = true;
        let legacy = offer(&request).unwrap();
        assert_eq!(legacy["folders"], json!(["step10"]));
        assert_eq!(legacy["bytes"], 8_275_790_207_u64);
        request.step10 = false;
        request.sheetsage2 = true;
        assert_eq!(
            offer(&request).unwrap()["folders"],
            json!(["sheetsage2/SheetSage2", "sheetsage2/MERT-v2-FullSong"])
        );
        request.sheetsage2 = false;
        request.audio_encoder = true;
        // The tokenizer adapts the BF16 language model, which comes with it.
        assert_eq!(
            offer(&request).unwrap()["folders"],
            json!([
                "audio-encoder/ms2",
                "audio-encoder/tokenizer",
                "audio-encoder/hissyfilter",
                "lm"
            ])
        );
    }
}
