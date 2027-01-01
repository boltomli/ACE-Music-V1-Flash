//! The public command contract. Background start and foreground serve share model flags.
use clap::{Arg, ArgAction, ArgGroup, ArgMatches, Command, value_parser};

fn text(name: &'static str, help: &'static str) -> Arg {
    Arg::new(name).long(name).help(help)
}

fn flag(name: &'static str, help: &'static str) -> Arg {
    text(name, help).action(ArgAction::SetTrue)
}

fn client(name: &'static str, help: &'static str) -> Command {
    Command::new(name)
        .about(help)
        .arg(flag("json", "Print one JSON result"))
        .arg(flag("quiet", "Suppress progress on stderr").short('q'))
}

fn song(required: bool) -> Arg {
    Arg::new("song")
        .required(required)
        .help("Song ID, unique ID prefix or exact title")
}

fn lyrics(command: Command) -> Command {
    command
        .arg(text("lyrics", "Lyrics text"))
        .arg(text("lyrics-file", "UTF-8 lyrics file; '-' reads stdin"))
}

fn audio(command: Command) -> Command {
    command
        .arg(text(
            "score-output",
            "Score file; defaults to the audio filename with a score extension",
        ))
        .arg(
            text(
                "score-format",
                "Score export format; defaults to score extension, otherwise abc",
            )
            .value_parser(["abc", "midi", "musicxml"]),
        )
        .arg(text("output", "Audio file; '-' writes binary stdout").short('o'))
        .arg(
            text(
                "format",
                "Audio format; defaults to output extension, otherwise flac",
            )
            .value_parser(["flac", "mp3", "wav", "m4a", "opus", "ogg"]),
        )
}

fn model_options(command: Command, multiple: bool) -> Command {
    use acemusic::addons::{STEP_DITS, STEP_LMS, STEP_MODEL};
    let dit = text(
        "step-dit",
        if multiple {
            "ACE-Step 1.5 DiT (default xl-sft). Repeat to install multiple weights"
        } else {
            "ACE-Step 1.5 DiT (default xl-sft)"
        },
    )
    .value_parser(STEP_DITS);
    let mut models = vec!["flash", STEP_MODEL, "yue2", acemusic::addons::STEP10_MODEL];
    // The ACE Music API has nothing to install.
    if !multiple {
        models.push(acemusic::addons::API_MODEL);
    }
    command
        .arg(text("model", "Generation model (default flash)").value_parser(models))
        .arg(text("step-lm", "ACE-Step 1.5 LM size (default 4B)").value_parser(STEP_LMS))
        .arg(
            text("step-vae", "ACE-Step 1.5 VAE (default official)")
                .value_parser(acemusic::addons::STEP_VAES),
        )
        .arg(if multiple {
            dit.action(ArgAction::Append)
        } else {
            dit
        })
}

/// Provision the saved recipe unless a Flash-only precision was requested.
pub fn provision_selection(
    options: &ArgMatches,
    saved: &serde_json::Value,
) -> anyhow::Result<acemusic::addons::Addons> {
    let flash = options.get_one::<String>("precision").is_some();
    let saved = if flash {
        &serde_json::Value::Null
    } else {
        saved
    };
    model_selection(options, saved)
}

pub fn model_selection(
    options: &ArgMatches,
    saved: &serde_json::Value,
) -> anyhow::Result<acemusic::addons::Addons> {
    use acemusic::addons::{DEFAULT_DIT, DEFAULT_LM, STEP_MODEL, Step15};
    let lm = options.get_one::<String>("step-lm");
    let dits = options.get_many::<String>("step-dit");
    let vae = options.get_one::<String>("step-vae");
    let explicit = lm.is_some() || dits.is_some() || vae.is_some();
    let model = options
        .get_one::<String>("model")
        .map(String::as_str)
        .or(if explicit {
            Some(STEP_MODEL)
        } else {
            saved["model"].as_str()
        })
        .unwrap_or("flash");
    if model == "audiocpp" {
        anyhow::bail!("Use the audio.cpp installer for GGUF weights, or choose a native --model");
    }
    if !explicit && (model == "flash" || model == acemusic::addons::API_MODEL) {
        return Ok(Default::default());
    }
    if options.contains_id("precision") {
        anyhow::bail!("LM precision only applies to Flash");
    }
    if options
        .try_get_one::<String>("source")
        .ok()
        .flatten()
        .is_some_and(|s| s == "modelscope")
    {
        anyhow::bail!(
            "ACE-Step and YuE2 weights are available from Hugging Face. Use --source huggingface"
        );
    }
    if model == acemusic::addons::STEP10_MODEL && !explicit {
        return Ok(acemusic::addons::Addons {
            step10: true,
            ..Default::default()
        });
    }
    if model == "yue2" && !explicit {
        return Ok(acemusic::addons::Addons {
            yue2: true,
            ..Default::default()
        });
    }
    if model != STEP_MODEL {
        anyhow::bail!("ACE-Step options require --model {STEP_MODEL}");
    }
    let lm = lm
        .map(String::as_str)
        .or(saved["step_lm"].as_str())
        .unwrap_or(DEFAULT_LM);
    let dits = dits
        .map(|v| v.map(String::as_str).collect::<Vec<_>>())
        .unwrap_or_else(|| vec![saved["step_dit"].as_str().unwrap_or(DEFAULT_DIT)]);
    Ok(acemusic::addons::Addons {
        step: Some(
            Step15::new(lm, &dits)?.with_vae(
                vae.map(String::as_str)
                    .or(saved["step_vae"].as_str())
                    .unwrap_or(acemusic::addons::DEFAULT_VAE),
            )?,
        ),
        ..Default::default()
    })
}

/// What a song is made from; shared by `run` and `plan`, in `run`'s help order.
fn song_inputs(command: Command, abc: bool) -> Command {
    let command = command
        .arg(Arg::new("description").help("Style, instruments, mood, voice and tempo"))
        .arg(text(
            "example",
            "Built-in example number or saved prompt ID",
        ))
        .arg(
            text(
                "duration",
                "Seconds, capped at 600 (model decides when omitted)",
            )
            .allow_negative_numbers(true)
            .value_parser(value_parser!(f64)),
        )
        .arg(
            text(
                "seed",
                "Sampling seed; replay also depends on backend and concurrency",
            )
            .allow_negative_numbers(true)
            .value_parser(value_parser!(i64)),
        );
    let command = if abc {
        command.arg(flag("abc", "Write an ABC score before the music"))
    } else {
        command
    };
    command
        .arg(text("score", "ABC file to follow"))
        .arg(text("plan-caption", "Replace the plan's description"))
        .arg(text("plan-caption-file", "UTF-8 file for --plan-caption").value_name("file"))
        .arg(text("plan", "Plan file from `acemusic plan`; fixes its fields").value_name("file"))
        .group(ArgGroup::new("given-plan").args(["plan-caption", "plan-caption-file", "plan"]))
        .arg(text("cover", "Library song or audio file to cover"))
}

fn service_options(command: Command) -> Command {
    let command = model_options(command, false);
    let mut serve = command
        .after_help("Native Rust HTTP service, queue and library. Set ACEMUSIC_PYTHON to the existing model environment. Inference and hyperparameters remain in Python.")
        .arg(text("port", "Listen port; defaults to ACEMUSIC_HOST's, else the first free one from 23765").value_parser(value_parser!(u16)))
        .arg(text("audiocpp", "Run a local audio.cpp recipe (MODELS/audio.cpp/ID.json) instead of the recommended backend")
            .conflicts_with_all(["model","api-model","lora","dit-lora","commands","step-lm","step-dit","step-vae","backend","lm-backend","target","decoder","drafter","dit","bits","precision","loop-depth","staged","audio-device","lm-device","draft-text","draft-music","ar-python","audio-python","kv-cache-memory-bytes","gpu-memory-utilization"]))
        .arg(text("audiocpp-version", "Installed audio.cpp build ID (default: recommended)").requires("audiocpp"))
        .arg(text("api-model", "Model of the ACE Music API, with --model acemusic-api (default acemusic1.0); needs an API key from Settings or ACE_API_KEY")
            .value_parser(acemusic::addons::API_VERSIONS)
            .requires("model"))
        .arg(text("backend", "Audio backend; cpp renders audio in C++").value_parser(["mlx", "pytorch", "cpp"]))
        .arg(text("lm-backend", "Language model runtime; vLLM where installed, else the captured-graph runtime on an AMD GPU")
            .value_parser(["mlx", "vllm", "transformers", "cpp", "nanovllm"]))
        .arg(text("lora", "Local LoRA .safetensors file or adapter folder")
            .conflicts_with("commands"))
        .arg(text("lora-scale", "LoRA strength above 0 and up to 2 (default 1)")
            .requires("lora")
            .value_parser(|value: &str| {
                value.parse::<f64>().ok().filter(|n| *n > 0.0 && *n <= 2.0)
                    .map(|v| v.to_string()).ok_or("Expected LoRA strength in (0, 2]")
            }))
        .arg(text("dit-lora", "Local LoRA for the Flash DiT, next to a language model --lora (PyTorch and MLX audio)")
            .conflicts_with_all(["commands", "step-lm", "step-dit", "step-vae"]))
        .arg(text("dit-lora-scale", "DiT LoRA strength above 0 and up to 2 (default 1)")
            .requires("dit-lora")
            .value_parser(|value: &str| {
                value.parse::<f64>().ok().filter(|n| *n > 0.0 && *n <= 2.0)
                    .map(|v| v.to_string()).ok_or("Expected LoRA strength in (0, 2]")
            }))
        .arg(text("loop-depth", "Recurrent-block passes per token: 1, 2 (default), or 3")
            .value_parser(value_parser!(u8).range(1..=3)))
        .arg(text("bits", "LM precision. ACE-Step 1.5 and YuE2 select it by the memory: 4 or 8 bits on MLX, 16, 8 or 4 in vLLM. Flash on MLX, C++ and the captured-graph runtime default to 4; the captured-graph runtime follows a compressed-tensors checkpoint instead, when the model directory holds one; vLLM loads the compressed-tensors checkpoint of that width (--target, or MODELS/lm-int4 / lm-int8)").value_parser(["4", "8", "16"]))
        .arg(text(
            "draft-text",
            "Draft proposals per round for text tokens; 0 disables drafting",
        ))
        .arg(text(
            "draft-music",
            "Draft proposals per round for music tokens; 0 disables drafting",
        ))
        .arg(
            text("precision", "vLLM language model precision; defaults to the choice for this GPU")
                .value_parser(["bf16", "int8", "int4", "fp8", "mxfp8"])
                .conflicts_with_all(["target", "bits"]),
        )
        .arg(flag("staged", "Unload LM before audio inference; disables streaming overlap"))
        .arg(flag("fixed-window", "Use fixed 768-frame audio workers (already enabled)"));
    for (name, help) in [
        (
            "models",
            "Directory containing lm/, drafter/, dit/ and decoder/",
        ),
        ("target", "Language model directory override"),
        ("drafter", "Compatible DSpark draft model directory"),
        ("dit", "DiT model directory override"),
        ("decoder", "Audio decoder directory override"),
        ("out", "Audio and song-library directory"),
        ("audio-device", "PyTorch device, e.g. cuda, mps or cpu"),
        (
            "lm-device",
            "Transformers baseline device; defaults to cuda, mps, then cpu",
        ),
        ("ar-python", "Python interpreter for the LM worker"),
        ("audio-python", "Python interpreter for audio workers"),
        ("commands", "JSON file with custom worker commands"),
    ] {
        serve = serve.arg(text(name, help));
    }
    serve = serve
        .arg(
            text(
                "kv-cache-memory-bytes",
                "vLLM KV cache budget (default: sized to the GPU)",
            )
            .value_parser(value_parser!(u64)),
        )
        .arg(
            text("gpu-memory-utilization", "vLLM startup free-memory share")
                .value_parser(value_parser!(f64)),
        );

    serve
}

/// Explicit launch options shared by the background launcher and the service.
/// Keep values as strings so the parser remains the single source of flag types.
pub fn launch_options(options: &ArgMatches) -> anyhow::Result<serde_json::Value> {
    let mut values = serde_json::Map::new();
    for argument in service_options(Command::new("start")).get_arguments() {
        let name = argument.get_id().as_str();
        if name == "port"
            || options.value_source(name) != Some(clap::parser::ValueSource::CommandLine)
        {
            continue;
        }
        if let Some(raw) = options.get_raw(name).and_then(|mut values| values.next()) {
            let mut value = raw.to_string_lossy().into_owned();
            if matches!(
                name,
                "models"
                    | "out"
                    | "target"
                    | "drafter"
                    | "dit"
                    | "decoder"
                    | "commands"
                    | "lora"
                    | "dit-lora"
            ) || (matches!(name, "ar-python" | "audio-python")
                && std::path::Path::new(&value).components().count() > 1)
            {
                let path = std::path::absolute(&value)?;
                // Resolving a venv symlink would select the base Python.
                value = if matches!(name, "ar-python" | "audio-python") {
                    path
                } else {
                    crate::service::canonical(&path).unwrap_or(path)
                }
                .to_string_lossy()
                .into_owned();
            }
            values.insert(name.into(), serde_json::Value::String(value));
        }
    }
    for (slot, strength) in [("lora", "lora-scale"), ("dit-lora", "dit-lora-scale")] {
        if values.contains_key(slot) {
            values.entry(strength).or_insert_with(|| "1".into());
        }
    }
    Ok(serde_json::Value::Object(values))
}

/// Text for the parts of a song a new version still has to make.
fn new_text(command: Command) -> Command {
    lyrics(command).arg(text(
        "description",
        "New description for the music to be made; default: the song's",
    ))
}

fn style_reference(command: Command) -> Command {
    command
        .arg(text("style", "Library song or audio file whose sound the new song follows"))
        .arg(
            text("style-as", "Where the model finds the style: the prompt's reference slot, an earlier chat turn, or both")
                .value_parser(["slot", "turn", "both"])
                .default_value("slot"),
        )
}

fn hissyfilter() -> Arg {
    text(
        "hissyfilter",
        "Filter strength after the audio decoder, 0 to 1 (0 turns it off)",
    )
    .value_parser(value_parser!(f64))
}

fn model_source(command: Command) -> Command {
    model_options(command, true)
        .arg(flag(
            "sheetsage2",
            "Include SheetSage2 and MERT for covers (non-commercial)",
        ))
        .arg(flag(
            "audio-encoder",
            "Include the audio encoder for uploaded songs, the Hissyfilter and the BF16 language model (research, learning and personal use only)",
        ))
        .arg(text(
            "models",
            "Folder to download into; defaults to the saved models folder",
        ))
        .arg(
            text(
                "source",
                "Where to download from; auto takes the source that answers best, Hugging Face first",
            )
            .value_parser(["auto", "huggingface", "modelscope"])
            .default_value("auto"),
        )
        .arg(
            text(
                "precision",
                "Language model precision instead of the choice for this GPU",
            )
            .value_parser(["bf16", "int8", "int4", "fp8", "mxfp8"]),
        )
}

pub fn parser() -> Command {
    let serve =
        service_options(Command::new("serve").about("Run the resident service in the foreground"))
            .arg(
                text("upstream-port", "Proxy an existing loopback tunnel")
                    .value_parser(value_parser!(u16))
                    .conflicts_with_all([
                        "loop-depth",
                        "model",
                        "step-lm",
                        "step-dit",
                        "step-vae",
                        "lora",
                        "dit-lora",
                    ]),
            )
            .group(ArgGroup::new("service-mode").args(["commands", "upstream-port"]));
    let start = service_options(client(
        "start",
        "Start in the background and wait for models to be ready",
    ))
    .after_help(concat!(
        "Always starts a detached background service; this client waits for model readiness. ",
        "Ctrl-C only ends the wait. Use `acemusic serve` for foreground logs and Ctrl-C shutdown. ",
        "Use `acemusic service stop` to close either mode. ",
        "Startup flags apply to this launch, not future defaults.",
    ));
    let service = Command::new("service")
        .about("Start or stop the resident model service")
        .subcommand_required(true)
        .arg_required_else_help(true)
        .subcommand(start)
        .subcommand(client("stop", "Stop the service and release model memory"));

    let run = style_reference(song_inputs(
        audio(lyrics(client("run", "Make a song and save its audio"))),
        true,
    ))
    .arg(
        text(
            "voice",
            "Library song or audio file whose singer sings the new lyrics",
        )
        .conflicts_with_all(["score", "cover"]),
    )
    .arg(flag("whole-song", "Render once after all music tokens"))
    .arg(
        flag(
            "no-think",
            "ACE-Step 1.5: the language model writes only the plan, and the DiT makes the song from it without music tokens",
        )
        .conflicts_with("cover"),
    )
    .arg(hissyfilter())
    .arg(
        flag(
            "plan-caption-prompt",
            "After the plan, use its given description in place of the prompt's",
        )
        .requires("given-plan"),
    )
    .arg(
        text(
            "concurrency",
            "Allow grouping with other requests; does not create N songs",
        )
        .value_parser(value_parser!(u8).range(1..=4)),
    );
    let plan = song_inputs(lyrics(client("plan", "Write only the plan, as a file to edit for run --plan")), false)
        .arg(text("from", "Write the plan of this library song instead; makes nothing").conflicts_with_all([
            "description", "example", "lyrics", "lyrics-file", "duration", "seed", "score", "plan-caption",
            "plan-caption-file", "plan", "cover",
        ]))
        .arg(text("output", "Plan file; defaults to stdout").short('o'))
        .after_help("Fields: bpm, caption, duration, keyscale, language, timesignature. Lines starting with # are ignored.");

    Command::new("acemusic")
        .about("ACE Music V1 Flash: songs on this computer")
        .disable_help_subcommand(true)
        .disable_version_flag(true)
        .arg(Arg::new("version").long("version").short('V').action(ArgAction::SetTrue))
        .after_help("ACEMUSIC_HOST selects the service. ps only checks status. Built-in examples work offline.")
        .subcommand(model_source(client("setup", "Prepare the shared Python environment with uv; does not start models"))
            .arg(flag("with-drafter", "Enable DSpark for the selected LM; prepare the vLLM music drafter locally")))
        .subcommand(client("hardware", "Show this computer's GPU and the launch configuration chosen for it"))
        .subcommand(client("update", "Check whether a newer release of ACE Music is published"))
        .subcommand(model_source(client("download", "Download the model files this computer's configuration loads"))
            .arg(flag("dry-run", "Show what would be downloaded and stop")))
        .subcommand(serve).subcommand(service).subcommand(run).subcommand(plan)
        .subcommand(client("profile", "Benchmark four fixed songs on the selected backend")
            .arg(flag("yes", "Start without the interactive Run prompt").conflicts_with_all(["list","show"]))
            .arg(text("samples", "Comma-separated sample IDs, e.g. 01,03,07,10").conflicts_with_all(["list","show","full"]))
            .arg(text("device", "Device ID from the profile options").conflicts_with_all(["list","show","full"]))
            .arg(text("bits", "Comma-separated LM precisions: 4,8,16").conflicts_with_all(["list","show","full"]))
            .arg(text("mode", "Comma-separated audio modes: stream,whole").conflicts_with_all(["list","show","full"]))
            .arg(text("concurrency", "Comma-separated AR levels: 1,2,4").conflicts_with_all(["list","show","full"]))
            .arg(flag("full", "Compare precisions, streaming and AR concurrency on that backend").conflicts_with_all(["show","list"]))
            .arg(flag("list", "List saved performance reports").conflicts_with_all(["show","output","save","compare"]))
            .arg(text("show", "Read a report by ID, 'latest', or the bundled 'reference'"))
            .arg(text("compare", "Compare the resulting report with a saved report ID"))
            .arg(text("output", "Write the complete report as Markdown (.md) or JSON").short('o'))
            .arg(text("save", "Also write the complete report as JSON to this file, replaced atomically")))
        .subcommand(client("examples", "List built-in or saved example prompts")
            .arg(text("language", "Language code, or instrumental"))
            .arg(text("style", "Match part of a style or family"))
            .arg(flag("mine", "List saved prompts")))
        .subcommand(lyrics(client("prompt", "Save or delete a reusable prompt"))
            .arg(Arg::new("action").required(true).value_parser(["save", "rm"]))
            .arg(Arg::new("value").required(true).help("Description to save or prompt ID to delete"))
            .arg(text("name", "Prompt name")).arg(text("language", "Language label"))
            .arg(text("style", "Style label")))
        .subcommand(client("list", "List the song library")
            .arg(text("limit", "Maximum rows; 0 for all").default_value("20").value_parser(value_parser!(usize))))
        .subcommand(client("show", "Show song details, lyrics and score").arg(song(true))
            .arg(flag("score", "Print only the ABC score"))
            .arg(flag("lyrics", "Print only the lyrics"))
            .arg(flag("caption", "Print only the description"))
            .group(ArgGroup::new("field").args(["score", "lyrics", "caption"])))
        .subcommand(client("score", "Read, transcribe or export a song's score").arg(song(true))
            .arg(text("output", "Score file; '-' writes the score to stdout").short('o'))
            .arg(text("format", "Score format; defaults to output extension, otherwise abc")
                .value_parser(["abc", "midi", "musicxml"])))
        .subcommand(client("lyrics", "Time a song's lyrics to its singing, as an LRC file").arg(song(true))
            .arg(text("output", "LRC file; printed when left out").short('o'))
            .arg(text("model", "Installed lyrics transcription model ID"))
            .arg(text("language", "English name of the sung language, such as Japanese; recognized when left out"))
            .arg(flag("again", "Listen to the song again"))
            .after_help("A lyrics transcription model such as qwen3-asr listens to the song once, to its voice alone when it has stems. The times follow the song's own lyrics; lines nobody sang are left out."))
        .subcommand(client("separate", "Split a library song into stems with an audio.cpp separation model").arg(song(true))
            .arg(text("model", "Installed separation model ID; see --list"))
            .arg(text("output", "Folder for one file per stem").short('o'))
            .arg(text("format", "Stem file format with -o (default flac)").value_parser(["flac", "mp3", "wav", "m4a", "opus", "ogg"]))
            .arg(flag("again", "Separate again even if this song already has stems from the model"))
            .arg(flag("list", "List installed separation models and their licenses").conflicts_with_all(["model", "output", "format", "again"]))
            .arg(flag("cancel", "Cancel this song's running separation").conflicts_with_all(["model", "output", "format", "again", "list"]))
            .after_help("Stems are kept with the song and open in the editor. Saved stems keep the song's loudness, so they add up to the exported song. Each model's license applies to its output."))
        .subcommand(client("picture", "Draw artwork or video clips for a library song with an image or video model on this computer")
            .arg(song(false).required_unless_present_any(["list", "install", "engines", "engine"]))
            .arg(text("style", "Style of the pictures; see --list. Default: one that suits the song"))
            .arg(text("scene", "What to draw. Default: a scene chosen from the title, description and lyrics. A clip described here without --style is made of these words alone"))
            .arg(flag("video", "Make video clips of a few seconds with a video model instead of pictures"))
            .arg(text("from", "With --video: names of this song's pictures the clips begin with, separated by commas"))
            .arg(text("last", "With --from and an online model: the picture of this song the clips end with").requires("from"))
            .arg(text("seconds", "Length of a clip, for online models; --list shows the lengths").value_parser(value_parser!(u64).range(1..=60)).requires("video"))
            .arg(text("count", "How many, 1 to 8").default_value("4").value_parser(value_parser!(u64).range(1..=8)))
            .arg(text("shape", "Shape; square for pictures and wide for video when left out").value_parser(["square", "wide", "tall"]))
            .arg(text("model", "Installed image or video model ID; see --list"))
            .arg(text("seed", "Seed of the first picture").value_parser(value_parser!(i64)))
            .arg(text("output", "Folder to save the pictures or clips in").short('o'))
            .arg(flag("use", "Make the first picture the song's artwork"))
            .arg(flag("list", "List image and video models, their licenses and the styles").conflicts_with_all(["song", "install", "cancel"]))
            .arg(text("install", "Download an image or video model by ID").conflicts_with_all(["song", "cancel"]))
            .arg(flag("engines", "List the installed sd.cpp versions and the newest published ones").conflicts_with_all(["song", "install", "cancel", "list"]))
            .arg(text("engine", "Draw with this sd.cpp version from now on, installing it when it is missing").conflicts_with_all(["song", "install", "cancel", "list", "engines"]))
            .arg(flag("cancel", "Stop drawing for this song"))
            .after_help("Pictures stay with the song; choose among them with Change artwork in the page. Songs come first: a drawing waits while a song is made. Each model's license applies to its pictures."))
        .subcommand(client("video", "Make a music video of a library song, drawn from its sound")
            .arg(song(false).required_unless_present("list"))
            .arg(text("themes", "Themes in order, separated by commas; see --list. Default: the cuts made on the page, or themes chosen for the song"))
            .arg(flag("clips", "Fill the film with the clips a video model made for this song; see picture --video").conflicts_with_all(["themes", "list"]))
            .arg(text("ratio", "Shape of the picture").default_value("16:9").value_parser(["16:9", "9:16", "1:1"]))
            .arg(text("length", "Only the best part, in seconds; 0 is the whole song").default_value("0").value_parser(["0", "15", "30", "60"]))
            .arg(text("quality", "Lines of the picture").default_value("1080").value_parser(["720", "1080", "2160"]))
            .arg(text("fps", "Pictures in a second").default_value("30").value_parser(["30", "60"]))
            .arg(text("style", "Filter over the picture").value_parser(["ascii", "dots", "tube"]))
            .arg(flag("no-title", "Leave out the title at the start"))
            .arg(text("output", "MP4 file; defaults to the song's title").short('o'))
            .arg(flag("list", "List the themes").conflicts_with("song"))
            .after_help("A browser draws the video on this computer's graphics card: Chrome, Edge, Chromium or Brave without a window, or the usual browser when none of them is installed."))
        .subcommand(client("project", "Edit a film of songs, stems, speech, sounds, pictures, videos, themes, texts and code on many tracks")
            .arg(Arg::new("action").help("What to do").required(true).value_parser(["list", "new", "show", "edit", "make", "captions", "look", "add", "undo", "join", "changes", "export", "delete"]))
            .arg(Arg::new("project").help("Project id, the beginning of one, or its exact name"))
            .arg(Arg::new("input").help("edit: the changes as JSON, a file with them, or - for standard input. make: the words of one clip, or a list of clips as JSON, as for edit; nothing shows what can be made here. add: a picture, video or sound file"))
            .arg(text("name", "new: name of the project"))
            .arg(text("song", "new: begin with this library song"))
            .arg(text("shape", "new: shape of the picture").value_parser(["16:9", "9:16", "1:1", "4:5", "3:4", "4:3", "21:9"]))
            .arg(text("by", "Who makes the change. Give each agent its own name").default_value("cli"))
            .arg(text("note", "edit: what the change is for, in a few words"))
            .arg(text("doing", "edit, join: what this agent works on, shown to the others"))
            .arg(text("base", "edit: the revision the changes were decided on. A clip somebody else has changed since is then refused").value_parser(value_parser!(u64)))
            .arg(flag("dry-run", "edit: say what would happen and change nothing"))
            .arg(text("kind", "make: what the words are for").value_parser(["speech", "sound", "music", "picture", "video"]))
            .arg(text("model", "make, captions: model ID"))
            .arg(text("language", "captions: the language spoken, such as Chinese; found by itself otherwise"))
            .arg(flag("lyrics", "captions: write down what is sung in the songs instead of what is said"))
            .arg(flag("clear", "captions: take the captions away that are there"))
            .arg(text("voice", "make: voice of the speech model"))
            .arg(text("seconds", "make: length of a sound, music or video").value_parser(value_parser!(f64)))
            .arg(text("start", "make: where the clip begins, in seconds, or 'end', 'after:CLIP' (default end)"))
            .arg(text("clip", "make: make this clip again, with other words or as it was. captions: listen to this clip alone"))
            .arg(text("cancel", "make: stop making this clip"))
            .arg(flag("paid", "make: you agreed to pay for clips or music made online"))
            .arg(flag("no-wait", "make: return at once; show lists what is being made"))
            .arg(text("at", "look: times in seconds, separated by commas"))
            .arg(text("from", "look, export: begin here, in seconds").value_parser(value_parser!(f64)))
            .arg(text("to", "look, export: end here, in seconds").value_parser(value_parser!(f64)))
            .arg(text("count", "look: how many pictures between --from and --to (default 12)").value_parser(value_parser!(u64).range(1..=48)))
            .arg(text("width", "look: width of each picture").value_parser(value_parser!(u64).range(80..=1920)))
            .arg(text("since", "changes: only those after this revision").value_parser(value_parser!(u64)))
            .arg(text("revision", "undo: this change instead of the last one of --by").value_parser(value_parser!(u64)))
            .arg(text("quality", "export: lines of the picture").default_value("1080").value_parser(["480", "720", "1080", "1440", "2160"]))
            .arg(text("fps", "export: frames a second (default: those of the project)").value_parser(["24", "25", "30", "50", "60"]))
            .arg(text("output", "look: JPEG file; export: MP4 file").short('o'))
            .after_help("Several agents can work on one project at once, beside the person who has it open in the page. Changes to different clips are both kept. Seeing and exporting a project needs Chrome, Edge, Chromium or Brave."))
        .subcommand(Command::new("mcp").about("Serve these commands as tools to an assistant such as ChatGPT or Claude (MCP over standard input and output)")
            .after_help("An assistant starts this by itself. Connect one in the page under Settings, Assistants."))
        .subcommand(client("ps", "Show model and task status without starting models"))
        .subcommand(client("pause", "Pause a generation from another terminal or script; keep models loaded").arg(song(false)))
        .subcommand(client("stop", "Stop a song; keep models loaded (use service stop to exit the service)").arg(song(false)))
        .subcommand(audio(client("resume", "Resume a paused song").arg(song(false))))
        .subcommand(new_text(audio(client("retake", "Keep a prefix and regenerate the rest").arg(song(true)))
            .arg(text("at", "Seconds to keep").required(true).allow_negative_numbers(true).value_parser(value_parser!(f64)))
            .arg(text("seed", "New sampling seed").allow_negative_numbers(true).value_parser(value_parser!(i64)))
            .arg(hissyfilter())))
        .subcommand(new_text(audio(client("replace", "Write part of a finished song again, insert music or cut a part out").arg(song(true)))
            .arg(text("from", "Start of the section in seconds").required(true).value_parser(value_parser!(f64)))
            .arg(text("to", "End of the section in seconds; the same as --from inserts music there").required(true).value_parser(value_parser!(f64)))
            .arg(text("next-line", "Number of the lyrics line sung right after the section; default: the line after the changed words, or 0 (not used) when they begin a verse").value_parser(value_parser!(u32)))
            .arg(text("length", "Seconds of new music; default: as long as the section, 0 cuts it out").value_parser(value_parser!(f64)))
            .arg(text("seed", "New sampling seed").allow_negative_numbers(true).value_parser(value_parser!(i64)))
            .arg(hissyfilter()))
            .after_help("Give all of the song's lyrics with --lyrics or --lyrics-file, with the section's words changed. The song outside the section keeps its audio, except for up to 0.64 seconds next to each join."))
        .subcommand(style_reference(audio(lyrics(client("remix", "Make a song again in another style, with its melody and words").arg(song(true)))))
            .arg(Arg::new("description").required(true).help("The new style; the song follows it word for word"))
            .arg(text("bpm", "New tempo, 30 to 300; the melody keeps the nearest pace").value_parser(value_parser!(f64)))
            .arg(text("speed", "How many times faster the song plays, 0.5 to 2; 1.2 is 20% faster").value_parser(value_parser!(f64)).conflicts_with("bpm"))
            .arg(flag("melody-only", "Keep the melody and let the model choose the chords"))
            .arg(flag("instrumental", "Nobody sings: an instrument plays the melody").conflicts_with_all(["lyrics", "lyrics-file"]))
            .arg(text("seed", "Sampling seed").allow_negative_numbers(true).value_parser(value_parser!(i64)))
            .after_help("The song's score is what stays: its melody and, without --melody-only, its chords. A song without a score needs SheetSage2 (`acemusic sheetsage2`). Name instruments, drums and bass in the description, and what should be gone."))
        .subcommand(client("encode", "Encode an uploaded song so it can be retaken or rendered again")
            .arg(song(true))
            .after_help("Needs `acemusic setup --audio-encoder`. The song's description and lyrics help the tokenizer; set them first with `acemusic edit`."))
        .subcommand(lyrics(client("reference", "Prepare a song as the voice or the style of new songs"))
            .arg(Arg::new("song").required(true).help("Song ID, unique ID prefix, exact title, or an audio file"))
            .arg(text("as", "What new songs take from it").required(true).value_parser(["voice", "style"]))
            .arg(text("start", "Where the clip starts, in seconds; default: the passage with the most singing or sound").value_parser(value_parser!(f64)))
            .after_help("Needs `acemusic setup --audio-encoder`. A clip has up to 20 seconds. A voice is separated from its song first, and its words are transcribed unless --lyrics or --lyrics-file gives them. `acemusic run --voice SONG` and `--style SONG` prepare a song that has no clip yet."))
        .subcommand(audio(client("rerender", "Make a finished song's audio again from its music tokens").arg(song(true)))
            .arg(text("seed", "New DiT seed").allow_negative_numbers(true).value_parser(value_parser!(i64)))
            .arg(text("strength", "How far the audio may move from the song's, above 0 and up to 1 (default 1: made from noise alone)").value_parser(value_parser!(f64)))
            .arg(hissyfilter()))
        .subcommand(audio(client("export", "Save a song's audio").arg(song(true))))
        .subcommand(client("upload", "Add an audio file to the library")
            .arg(Arg::new("file").required(true)))
        .subcommand(lyrics(client("edit", "Change song title or uploaded lyrics/description").arg(song(true)))
            .arg(text("title", "Song title")).arg(text("description", "Uploaded song description")))
        .subcommand(client("sheetsage2", "Check or configure SheetSage2")
            .arg(Arg::new("folder").help("Folder containing SheetSage2/, MERT-v2-FullSong/ and .venv/")))
}

#[cfg(test)]
mod tests {
    use super::parser;
    use clap::{ColorChoice, error::ErrorKind};

    #[test]
    fn model_selection_respects_saved_choices_and_rejects_mixed_families() {
        let saved = serde_json::json!({"model":"ace-step-1.5","step_lm":"0.6B","step_dit":"turbo"});
        let select = |args: &[&str]| {
            let matches = parser().try_get_matches_from(args).unwrap();
            super::model_selection(matches.subcommand().unwrap().1, &saved)
        };
        let step = select(&["acemusic", "serve"]).unwrap().step.unwrap();
        assert_eq!((step.lm, step.dits()), ("0.6B", vec!["turbo"]));
        assert!(
            !select(&["acemusic", "serve", "--model", "flash"])
                .unwrap()
                .any()
        );
        assert!(
            select(&["acemusic", "serve", "--model", "yue2"])
                .unwrap()
                .yue2
        );
        for cmd in ["download", "setup", "serve"] {
            let inherited = select(&["acemusic", cmd]).unwrap().step.unwrap();
            assert_eq!((inherited.lm, inherited.dits()), ("0.6B", vec!["turbo"]));
            if cmd != "serve" {
                let matches = parser()
                    .try_get_matches_from(["acemusic", cmd, "--precision", "int8"])
                    .unwrap();
                let (_, options) = matches.subcommand().unwrap();
                assert!(!super::provision_selection(options, &saved).unwrap().any());
            }
            for args in [
                ["--model", "flash", "--step-dit", "sft"],
                ["--model", "flash", "--step-vae", "scragvae"],
                ["--model", "yue2", "--step-lm", "4B"],
                ["--model", "ace-step-1.5", "--precision", "bf16"],
            ] {
                let mut command = vec!["acemusic", cmd];
                command.extend(args);
                assert!(select(&command).is_err());
            }
        }
    }

    #[test]
    fn every_precision_flag_offers_exactly_the_known_precisions() {
        let known: Vec<&str> = acemusic::plan::Precision::ALL
            .iter()
            .map(|precision| precision.name())
            .collect();
        for path in [
            &["serve"][..],
            &["service", "start"],
            &["setup"],
            &["download"],
        ] {
            let mut command = parser();
            for name in path {
                command = command.find_subcommand(name).expect("subcommand").clone();
            }
            let argument = command
                .get_arguments()
                .find(|argument| argument.get_id() == "precision")
                .expect("--precision");
            let offered: Vec<String> = argument
                .get_possible_values()
                .iter()
                .map(|value| value.get_name().to_owned())
                .collect();
            assert_eq!(offered, known, "{path:?}");
            // The parser itself refuses anything else, and names what it takes.
            let mut arguments = vec!["acemusic"];
            arguments.extend(path.iter().copied());
            arguments.extend(["--precision", "fp16"]);
            let error = parser()
                .color(ColorChoice::Never)
                .try_get_matches_from(arguments)
                .unwrap_err();
            assert_eq!(error.kind(), ErrorKind::InvalidValue, "{path:?}");
            assert!(
                error.to_string().contains("bf16, int8, int4, fp8, mxfp8"),
                "{error}"
            );
        }
    }

    #[test]
    fn profile_save_takes_a_file_and_refuses_list() {
        let matches = parser()
            .try_get_matches_from([
                "acemusic", "profile", "--show", "latest", "--save", "r.json",
            ])
            .unwrap();
        let (_, profile) = matches.subcommand().unwrap();
        assert_eq!(
            profile.get_one::<String>("save").map(String::as_str),
            Some("r.json")
        );
        let refused = parser()
            .try_get_matches_from(["acemusic", "profile", "--list", "--save", "r.json"])
            .unwrap_err();
        assert_eq!(refused.kind(), ErrorKind::ArgumentConflict);
    }

    #[test]
    fn documented_help_matches_parser_without_running_the_cli() {
        // Exercise clap's actual --help rendering in process. This checks the
        // generated reference without launching acemusic or touching a service.
        let reference = include_str!("../../../../skills/acemusic/references/cli.md");
        let mut commands = vec![String::new()];
        commands.extend(
            parser()
                .get_subcommands()
                .map(|command| command.get_name().to_owned()),
        );
        commands.extend(["service start".into(), "service stop".into()]);
        for command in commands {
            let mut arguments = vec!["acemusic"];
            let section = if !command.is_empty() {
                let name = command.as_str();
                arguments.extend(name.split_whitespace());
                reference
                    .split_once(&format!("## {name}\n"))
                    .expect("documented subcommand")
                    .1
            } else {
                reference
            };
            arguments.push("--help");
            let help = parser()
                .color(ColorChoice::Never)
                .try_get_matches_from(arguments)
                .unwrap_err();
            assert_eq!(help.kind(), ErrorKind::DisplayHelp);
            let block = section.split_once("```text\n").expect("help block").1;
            let expected = block.split_once("\n```").expect("closed help block").0;
            assert_eq!(
                help.to_string().trim_end(),
                expected.trim_end(),
                "help for {command:?}"
            );
        }
    }
}
