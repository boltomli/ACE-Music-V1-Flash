use super::*;
use crate::profile_report::{self, stat};

fn number(value: &Value) -> String {
    value
        .as_f64()
        .map_or_else(|| "–".into(), |n| format!("{n:.1}"))
}

fn label(row: &Value) -> String {
    format!(
        "{} {} {} ×{}",
        string(&row["backend"]),
        string(&row["precision"]),
        string(&row["mode"]),
        row["concurrency"]
    )
}

/// Why the catalogue has nothing to run, with the reason each backend gave.
///
/// A machine without the environment or the weights has no row to select, and saying only
/// that nothing matched leaves the user guessing which of the two is missing. The
/// interpreter the check ran in is part of the answer: a service started earlier keeps the
/// environment — and the code — it was started with.
fn no_recipe(options: &Value, wanted: Option<&str>) -> String {
    let mut message = match wanted {
        Some(id) => format!("No installed device and model recipe matches {id}"),
        None => "No matching installed device and model recipe".to_string(),
    };
    for (backend, reason) in options["unavailable"].as_object().into_iter().flatten() {
        message.push_str(&format!("\n  {backend}: {}", string(reason)));
    }
    if let Some(python) = options["python"].as_str() {
        let packages = options["packages"]
            .as_object()
            .map(|packages| {
                let mut names: Vec<String> = packages
                    .iter()
                    .map(|(name, version)| format!("{name} {}", string(version)))
                    .collect();
                names.sort();
                names.join(", ")
            })
            .unwrap_or_default();
        message.push_str(&format!(
            "\nChecked in {python} ({}).",
            if packages.is_empty() {
                "no MLX, PyTorch or vLLM installed".to_string()
            } else {
                packages
            }
        ));
        if let Some(error) = options["probe_error"].as_str() {
            message.push_str(&format!(
                "\nThe interpreter could not be inspected: {error}"
            ));
        }
    }
    message.push_str(
        "\nThe weights and the Python environment have to be installed first: `acemusic \
         download` fetches the weights, and `acemusic setup` prepares the environment. With an \
         AMD GPU on Windows, prepare the environment as docs/INSTALL.md describes and set \
         ACEMUSIC_PYTHON to its interpreter instead of running setup.",
    );
    message.push_str(
        "\nA service started earlier keeps answering with the code and environment it was \
         started with: `acemusic service stop`, then run the command again.",
    );
    message
}

/// Why a precision the help lists cannot be measured here, and how to get it.
///
/// `--bits 4` is a valid choice that this models folder has no weights for. Saying only that
/// the value is unsupported hides that: the user has to learn which widths are installed,
/// where, and which command fetches another.
fn missing_precision(options: &Value, device: &Value, bits: &str) -> String {
    let installed = device["bits"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|value| value.to_string())
        .collect::<Vec<_>>()
        .join(", ");
    let models = string(&options["models"]);
    let mut message = format!(
        "No {bits}-bit language model is installed for the {} backend (installed: {installed}).\n\
         Models folder: {models}",
        string(&device["backend"]),
    );
    if device["lm"] == "vllm" {
        // vLLM loads a checkpoint that was quantized beforehand; it does not quantize one.
        let precision = if bits == "16" {
            "bf16".to_string()
        } else {
            format!("int{bits}")
        };
        let folder = if bits == "16" {
            "lm".to_string()
        } else {
            format!("lm-int{bits}")
        };
        message.push_str(&format!(
            "\nvLLM reads a checkpoint quantized beforehand, from {folder} in that folder. \
             Fetch it with `acemusic download --precision {precision}`, then run the command \
             again."
        ));
    }
    message.push_str("\nWithout --bits the benchmark measures the lowest installed precision.");
    message
}

/// A service keeps the interpreter, and the code, it was started with.
///
/// A checkout that has since gained a `.venv` — the ROCm instructions create one — would
/// run its workers there, while the service started beforehand still probes its own. Naming
/// the two interpreters turns "nothing matches" into the one action that fixes it.
fn environment_note(reported: Option<&str>) -> Option<String> {
    let reported = reported?;
    let wanted = std::env::var_os("ACEMUSIC_PYTHON")
        .map(std::path::PathBuf::from)
        .or_else(acemusic::runtime::preferred_python)?;
    let same = acemusic::runtime::same_interpreter(&wanted, std::path::Path::new(reported));
    (!same).then(|| {
        format!(
            "The service runs its workers in {reported}, while this checkout would use {}. \
             `acemusic service stop`, then run the command again.",
            wanted.display()
        )
    })
}

/// Write the report as `--json` prints it, through a temporary file beside `path`: a reader
/// never sees half a report, and a failed write leaves the earlier file as it was.
fn save_report(path: &Path, report: &Value) -> Result<()> {
    let mut bytes = serde_json::to_vec_pretty(report)?;
    bytes.push(b'\n');
    // The temporary file is made in the report's folder, so a bare file name needs its own.
    let path = std::path::absolute(path)?;
    crate::daemon::write_atomic(&path, |file| Ok(file.write_all(&bytes)?))
}

fn connection_interrupted(error: &anyhow::Error) -> bool {
    error.chain().any(|cause| matches!(cause.downcast_ref::<ureq::Error>(),
        Some(ureq::Error::Io(io_error)) if matches!(io_error.kind(),
            io::ErrorKind::ConnectionRefused | io::ErrorKind::ConnectionReset |
            io::ErrorKind::ConnectionAborted | io::ErrorKind::UnexpectedEof | io::ErrorKind::BrokenPipe)))
}

/// Render the same measured counters and paired windows that the web workbench receives.
fn live_lines(report: &Value, width: usize) -> Vec<String> {
    let progress = &report["progress"];
    let index = progress["index"].as_u64().unwrap_or(0) as usize;
    let row = &report["rows"][index];
    if let Some(startup) = progress.get("startup") {
        return crate::service::startup::tree(
            startup,
            progress["elapsed"].as_f64().unwrap_or(0.),
            width,
        );
    }
    let mut lines = vec![format!(
        "{}   {}/{}  {}",
        label(row),
        report["completed_samples"],
        report["total_samples"],
        string(&progress["phase"])
    )];
    let live = progress["live_samples"].as_array();
    if let Some(value) = progress["memory"]["latest"]["device_used_mib"].as_f64() {
        let net = profile_report::num(
            progress["memory"]["device_peak_increase_mib"]
                .as_f64()
                .map(|n| n / 1024.),
            2,
        );
        lines.push(format!(
            "GPU memory  {:.2} GiB device-wide · {net} GiB peak increase",
            value / 1024.
        ));
    }
    let completed = row["song_rates"].as_array();
    if completed.is_some_and(|items| !items.is_empty()) || live.is_some() {
        lines.push("Song       Plan       ABC     Music   tok/s".into());
        for s in completed
            .into_iter()
            .flatten()
            .chain(live.into_iter().flatten())
        {
            if s.get("live_stage").is_some()
                && completed
                    .into_iter()
                    .flatten()
                    .any(|item| item["id"] == s["id"])
            {
                continue;
            }
            let rate = |stage: &str| {
                if s["live_stage"]["stage"] == stage {
                    number(&s["live_stage"]["tok_s"])
                } else {
                    number(&s["stages"][stage]["tok_s"])
                }
            };
            lines.push(format!(
                "{:<4}   {:>8}  {:>8}  {:>8}",
                string(&s["id"]),
                rate("plan"),
                rate("abc"),
                rate("music")
            ));
        }
    }
    // The last few windows stay visible on short terminals; the full report retains all windows.
    for s in live.into_iter().flatten() {
        let mut windows = std::collections::BTreeMap::new();
        for w in s["windows"].as_array().into_iter().flatten() {
            let (Some(start), Some(end)) = (w["start"].as_u64(), w["end"].as_u64()) else {
                continue;
            };
            let pair = windows
                .entry((start, end))
                .or_insert_with(|| [String::from("…"), String::from("…")]);
            let slot = match string(&w["event"]) {
                "dit" => 0,
                "decoder" => 1,
                _ => continue,
            };
            if let Some(seconds) = w["seconds"].as_f64() {
                pair[slot] = format!("{seconds:.3}");
            }
        }
        if !windows.is_empty() {
            lines.push(format!(
                "Song {} · window      DiT s    Decoder s",
                string(&s["id"])
            ));
            for ((a, b), v) in windows.iter().skip(windows.len().saturating_sub(3)) {
                lines.push(format!("  {a:>5}–{b:<5}      {:>6}      {:>6}", v[0], v[1]));
            }
        }
    }
    lines
        .into_iter()
        .map(|line| crate::service::startup::fit(&line, width))
        .collect()
}

impl Client<'_> {
    /// Preview the installed recipe before the first POST. Cancelling here allocates no job.
    fn prepare_profile(&self) -> Result<Option<Value>> {
        let options = self.get("/api/profile/options")?;
        let devices = rows(&options["devices"])?;
        let device = match self.option("device") {
            Some(id) => devices.iter().find(|d| d["id"] == id),
            None => devices.first(),
        };
        let note = environment_note(options["python"].as_str());
        let Some(device) = device else {
            let mut message = no_recipe(&options, self.option("device"));
            if let Some(note) = note {
                message.push_str(&format!("\n{note}"));
            }
            bail!("{message}");
        };
        if let Some(note) = note {
            self.say(note);
        }
        let full = self.flag("full");
        let mut selection = json!({
            "device": device["id"], "samples":options["defaults"],
            "bits": [device["bits"][0].clone()], "modes":["stream"], "concurrency":[1]
        });
        if full {
            selection["bits"] = device["bits"].clone();
            selection["modes"] = json!(["stream", "whole"]);
            selection["concurrency"] = device["concurrency"].clone();
        }
        for (option, key, numeric) in [
            ("samples", "samples", false),
            ("mode", "modes", false),
            ("bits", "bits", true),
            ("concurrency", "concurrency", true),
        ] {
            if let Some(raw) = self.option(option) {
                let mut values = Vec::new();
                for part in raw.split(',').map(str::trim) {
                    let value = if numeric {
                        json!(part.parse::<u64>()?)
                    } else {
                        json!(part)
                    };
                    let valid = match key {
                        "samples" => rows(&options["samples"])?.iter().any(|s| s["id"] == value),
                        "modes" => matches!(part, "stream" | "whole"),
                        _ => rows(&device[key])?.contains(&value),
                    };
                    if !valid {
                        if key == "bits" && matches!(part, "4" | "8" | "16") {
                            bail!("{}", missing_precision(&options, device, part));
                        }
                        bail!("Unsupported --{option} value {part}");
                    }
                    if !values.contains(&value) {
                        values.push(value);
                    }
                }
                selection[key] = Value::Array(values);
            }
        }
        let labels = |key: &str| {
            selection[key]
                .as_array()
                .into_iter()
                .flatten()
                .map(|v| {
                    v.as_str()
                        .map(str::to_owned)
                        .unwrap_or_else(|| v.to_string())
                })
                .collect::<Vec<_>>()
                .join(", ")
        };
        // llama.cpp reads GGUF files, whether it runs the audio models or only the language
        // model, so those precisions are named by their conversion rather than INT4/INT8.
        let gguf = device["backend"] == "cpp" || device["lm"] == "cpp";
        let precisions = rows(&selection["bits"])?
            .iter()
            .map(|v| match (v.as_u64(), gguf) {
                (Some(4), true) => "Q4_K_M".into(),
                (Some(8), true) => "Q8_0".into(),
                (Some(16), true) => "FP16".into(),
                (Some(16), false) => "BF16".into(),
                (Some(bits), false) => format!("INT{bits}"),
                _ => "configured".into(),
            })
            .collect::<Vec<_>>()
            .join(", ");
        let runs: usize = ["samples", "bits", "modes", "concurrency"]
            .iter()
            .map(|k| selection[k].as_array().map_or(0, Vec::len))
            .product();
        let capacity = device["total_mib"]
            .as_f64()
            .map(|n| {
                let kind = if device["unified_memory"] == true {
                    "unified memory"
                } else {
                    "VRAM"
                };
                format!(" · {:.1} GiB {kind}", n / 1024.)
            })
            .unwrap_or_default();
        self.say(format!(
            "Device    {}{capacity} · {} ({})",
            string(&device["name"]),
            string(&device["backend"]),
            string(&device["id"])
        ));
        self.say(format!("Models    {}", string(&options["models"])));
        self.say(format!(
            "Recipe    {} · {} · AR ×{}",
            precisions,
            labels("modes"),
            labels("concurrency")
        ));
        self.say(format!(
            "Samples   {} · {runs} generations",
            labels("samples")
        ));
        if io::stdin().is_terminal()
            && io::stderr().is_terminal()
            && !self.quiet
            && !self.json
            && !self.flag("yes")
        {
            eprint!("Press Enter to run, or q to exit: ");
            io::stderr().flush()?;
            let mut answer = String::new();
            if io::stdin().read_line(&mut answer)? == 0
                || !answer.trim().is_empty()
                || interrupted()
            {
                return Ok(None);
            }
        }
        let custom = ["samples", "device", "bits", "mode", "concurrency"]
            .iter()
            .any(|k| self.option(k).is_some());
        Ok(Some(if custom {
            json!({"selection":selection})
        } else {
            json!({"full":full})
        }))
    }

    pub(super) fn profile(&self) -> Result<()> {
        let offline = self.option("show") == Some("reference") && self.option("compare").is_none();
        if !offline {
            self.service.for_profile(self.quiet)?;
            if let Err(error) = self.get("/api/profile?compact=1") {
                let message = error.to_string();
                if message.contains("404") || message.eq_ignore_ascii_case("not found") {
                    bail!(
                        "The service at {} predates performance profiling. Once its current jobs finish, run `acemusic service stop` on that host, then `acemusic profile` with the updated binary. The measured reference is available offline with `acemusic profile --show reference`.",
                        self.service.host
                    );
                }
                return Err(error);
            }
        }
        let comparison = self.option("compare");
        if let Some(id) = comparison {
            if id.len() != 32 || !id.bytes().all(|c| c.is_ascii_hexdigit()) {
                bail!("Expected a 32-character baseline report ID");
            }
            self.get(&format!("/api/profile?id={id}&compact=1"))?;
        }
        if self.flag("list") {
            let reports = self.get("/api/profile/history")?;
            return self.emit(
                &reports,
                table(
                    &["Report", "Version", "Status"],
                    rows(&reports)?
                        .iter()
                        .map(|r| {
                            vec![
                                string(&r["id"]).into(),
                                string(&r["version"]).into(),
                                string(&r["status"]).into(),
                            ]
                        })
                        .collect(),
                ),
            );
        }
        let mut report = if let Some(id) = self.option("show") {
            if id == "reference" {
                profile_report::reference()
            } else if id == "latest" {
                self.get("/api/profile")?
            } else {
                if id.len() != 32 || !id.bytes().all(|c| c.is_ascii_hexdigit()) {
                    bail!("Expected a 32-character profile ID or latest");
                }
                self.get(&format!("/api/profile?id={id}"))?
            }
        } else {
            let active = self.get("/api/profile?compact=1")?;
            let started = if active["status"] == "running" {
                self.say(format!("Following current benchmark · {}", id(&active)?));
                json!({"id":id(&active)?, "created":false})
            } else {
                let Some(request) = self.prepare_profile()? else {
                    return Ok(());
                };
                self.post("/api/profile", request)?
            };
            self.say(format!(
                "Workbench · {}/#profile/{}",
                self.service.host,
                id(&started)?
            ));
            self.follow_profile(id(&started)?, started["created"] == true)?
        };
        if report.is_null() {
            bail!("No saved performance report");
        }
        if let Some(baseline) = comparison {
            report = self.get(&format!(
                "/api/profile?id={}&compare={baseline}",
                id(&report)?
            ))?;
        }
        profile_report::enrich(&mut report);
        if let Some(output) = self.option("output") {
            if Path::new(output)
                .extension()
                .and_then(|v| v.to_str())
                .is_some_and(|v| v.eq_ignore_ascii_case("md"))
            {
                fs::write(output, profile_report::markdown(&report))?;
            } else {
                fs::write(output, serde_json::to_vec_pretty(&report)?)?;
            }
        }
        if let Some(path) = self.option("save") {
            save_report(Path::new(path), &report)
                .with_context(|| format!("Cannot write {path}"))?;
        }
        let mut timings = Vec::new();
        let mut stages = Vec::new();
        for row in rows(&report["rows"])? {
            let name = profile_report::name(row);
            let mut record = vec![
                name.clone(),
                string(&row["status"]).into(),
                format!(
                    "{}/{}",
                    row["statistics"]["generation_seconds"]["n"]
                        .as_u64()
                        .unwrap_or(0),
                    report["suite"]["samples"].as_array().map_or(0, Vec::len)
                ),
                stat(row, "audio_seconds", 1),
                stat(row, "generation_seconds", 1),
                stat(row, "first_pcm_seconds", 1),
                stat(row, "rtf", 3),
                stat(row, "inverse_rtf", 2),
                number(&row["summary"]["realtime"]),
            ];
            if comparison.is_some() {
                record.extend([
                    number(&row["delta_realtime_percent"]),
                    number(&row["delta_device_peak_increase_mib"]),
                ]);
            }
            timings.push(record);
            if row["statistics"].is_object() {
                stages.push(vec![
                    name,
                    stat(row, "plan", 1),
                    stat(row, "abc", 1),
                    stat(row, "music", 1),
                    stat(row, "ar_seconds", 1),
                    stat(row, "dit_seconds", 1),
                    stat(row, "decoder_seconds", 1),
                    profile_report::num(
                        row["memory"]["process_lifetime_peak_sum_mib"]
                            .as_f64()
                            .map(|n| n / 1024.),
                        2,
                    ),
                    profile_report::num(
                        row["memory"]["device_peak_increase_mib"]
                            .as_f64()
                            .map(|n| n / 1024.),
                        2,
                    ),
                ]);
            }
        }
        let mut headers = vec![
            "Config",
            "Status",
            "Songs",
            "Audio s",
            "Total s",
            "First audio s",
            "RTF",
            "1/RTF",
            "Batch ×RT",
        ];
        if comparison.is_some() {
            headers.extend(["ΔRT %", "Δnet GPU MiB"]);
        }
        let device = &report["device"];
        let mut summary = format!(
            "{} · {} · {}\nSong means ± sample SD\n",
            device["gpu"]["name"].as_str().unwrap_or("Device"),
            report["suite"]["name"].as_str().unwrap_or("v1"),
            string(&report["version"]),
        );
        if io::stdout().is_terminal() && terminal::columns() < 145 {
            // Wrap one configuration at a time on a normal laptop terminal.
            for (row, record) in rows(&report["rows"])?.iter().zip(&timings) {
                summary.push_str(&format!(
                    "\n{} · {} · {}\n",
                    record[0], record[1], record[2]
                ));
                if row["statistics"].is_object() {
                    summary.push_str(&format!(
                        "  Audio {} s · total {} s · first {} s\n  RTF {} · song {}× · batch {}×\n",
                        record[3], record[4], record[5], record[6], record[7], record[8]
                    ));
                    summary.push_str(&format!(
                        "  Plan / ABC / Music tok/s   {} / {} / {}\n  LM / DiT / Decoder s       {} / {} / {}\n",
                        stat(row, "plan", 1), stat(row, "abc", 1), stat(row, "music", 1),
                        stat(row, "ar_seconds", 1), stat(row, "dit_seconds", 1), stat(row, "decoder_seconds", 1)
                    ));
                    let gib = |field: &str| {
                        profile_report::num(row["memory"][field].as_f64().map(|n| n / 1024.), 2)
                    };
                    summary.push_str(&format!(
                        "  Peak GiB · physical {} · GPU increase {}\n",
                        gib("process_lifetime_peak_sum_mib"),
                        gib("device_peak_increase_mib")
                    ));
                    if comparison.is_some() {
                        summary.push_str(&format!(
                            "  Δ batch {}% · Δ peak increase {} MiB\n",
                            record[9], record[10]
                        ));
                    }
                }
            }
        } else {
            summary.push_str(&table(&headers, timings));
            summary.push_str("\n\n");
            summary.push_str(&table(
                &[
                    "Config",
                    "Plan tok/s",
                    "ABC tok/s",
                    "Music tok/s",
                    "LM s",
                    "DiT s",
                    "Decoder s",
                    "Phys peak GiB",
                    "Net GPU GiB",
                ],
                stages,
            ));
        }
        if device["unified_memory"] == true {
            summary.push_str("\nNet GPU GiB subtracts pre-load device use from the sampled peak. Phys peak sums model process lifetime footprints.");
        }
        if report["comparison"]["compatible"] == false {
            summary.push_str("\nThe baseline used a different suite or sampling recipe.");
        }
        let mut reasons = HashSet::new();
        for row in rows(&report["rows"])? {
            if let Some(reason) = row["reason"].as_str()
                && reasons.insert(reason)
            {
                summary.push_str(&format!("\n{} · {reason}", label(row)));
            }
        }
        for (name, title) in [
            ("single_song", "Fastest song"),
            ("first_audio", "First audio"),
            ("batch", "Batch throughput"),
        ] {
            if let Some(index) = report["recommendations"][name]["row"].as_u64() {
                summary.push_str(&format!(
                    "\n{title}: {}",
                    label(&report["rows"][index as usize])
                ));
            }
        }
        for key in ["error", "restore_error"] {
            if let Some(message) = report[key].as_str() {
                summary.push_str(&format!("\n{message}"));
            }
        }
        summary.push_str(&format!(
            "\n{} · {}",
            string(&report["status"]),
            string(&report["id"])
        ));
        if let Some(path) = report["report_path"].as_str() {
            summary.push_str(&format!(" · {path}"));
        }
        if let Some(path) = report["markdown_path"].as_str() {
            summary.push_str(&format!("\nMarkdown · {path}"));
        }
        summary.push_str(&format!(
            "\nWorkbench · {}/#profile/{}",
            self.service.host,
            id(&report)?
        ));
        if self.option("show").is_none()
            && report["rows"]
                .as_array()
                .is_some_and(|items| items.len() == 1)
        {
            let row = &report["rows"][0];
            summary = format!(
                "{} · {} · {} / {} songs\n",
                label(row),
                string(&row["status"]),
                report["completed_samples"],
                report["total_samples"]
            );
            for (title, key, unit) in [
                ("First audio", "first_pcm_seconds", " s"),
                ("Realtime speed", "inverse_rtf", "×"),
                ("Full song", "generation_seconds", " s"),
            ] {
                if let Some(value) = row["statistics"][key]["mean"].as_f64() {
                    summary.push_str(&format!("\n{title:<14}{value:.2}{unit}"));
                }
            }
            if let Some(peak) = row["memory"]["device_peak_increase_mib"].as_f64() {
                summary.push_str(&format!("\nPeak GPU increase   {:.2} GiB", peak / 1024.));
            }
            summary.push_str("\n\nSong     Plan     ABC    Music   tok/s");
            for song in row["samples"].as_array().into_iter().flatten() {
                summary.push_str(&format!(
                    "\n{:<4} {:>8} {:>7} {:>8}",
                    string(&song["id"]),
                    number(&song["stages"]["plan"]["tok_s"]),
                    number(&song["stages"]["abc"]["tok_s"]),
                    number(&song["stages"]["music"]["tok_s"])
                ));
            }
            for reason in [&row["reason"], &report["error"], &report["restore_error"]]
                .into_iter()
                .filter_map(Value::as_str)
            {
                summary.push_str(&format!("\n{reason}"));
            }
            summary.push_str(&format!(
                "\nWorkbench · {}/#profile/{}",
                self.service.host,
                id(&report)?
            ));
        }
        self.emit(&report, summary)?;
        if self.option("show").is_none()
            && matches!(
                report["status"].as_str(),
                Some("failed" | "unavailable" | "interrupted")
            )
        {
            bail!(crate::ReportedFailure)
        }
        Ok(())
    }

    fn follow_profile(&self, id: &str, owner: bool) -> Result<Value> {
        let path = format!("/api/profile?id={id}");
        let mut previous = Vec::new();
        let redraw = io::stderr().is_terminal() && !self.quiet && !self.json;
        let mut retries = 0;
        let mut startup_seen = HashSet::new();
        loop {
            if interrupted() {
                if owner {
                    self.post("/api/profile/stop", json!({"id":id}))?;
                }
                bail!(Interrupted);
            }
            // A dropped poll must not submit another benchmark. Reconnect by the
            // saved ID so a restarted service can return its last durable state.
            let report = match self.get(&format!("{path}&compact=1")) {
                Ok(report) => report,
                Err(error) if retries < 10 && connection_interrupted(&error) => {
                    if retries == 0 {
                        self.say(format!("Reconnecting to performance report {id}…"));
                    }
                    retries += 1;
                    thread::sleep(Duration::from_millis(500));
                    continue;
                }
                Err(error) => return Err(error.context(format!(
                    "Lost the connection to performance report {id}. Read the saved progress with `acemusic profile --show {id}`"
                ))),
            };
            retries = 0;
            if redraw && !previous.is_empty() {
                eprint!("\x1b[{}A\r\x1b[J", previous.len());
            }
            if report["status"] != "running" {
                return self.get(&path);
            }
            let progress = &report["progress"];
            let index = progress["index"].as_u64().unwrap_or(0) as usize;
            let row = &report["rows"][index];
            let configuration = &row["configuration"];
            let startup = &configuration["startup"];
            if !self.quiet
                && !self.json
                && startup.is_object()
                && startup_seen.insert((
                    string(&row["backend"]).to_owned(),
                    row["precision"].clone().to_string(),
                ))
            {
                let tree = crate::service::startup::tree(
                    startup,
                    0.,
                    crate::terminal::columns().saturating_sub(1),
                );
                self.say(tree.join("\n"));
            }
            let lines = if report["total_samples"].as_u64().unwrap_or(0) == 0 {
                vec!["Preparing benchmark…".into()]
            } else {
                live_lines(&report, crate::terminal::columns().saturating_sub(1))
            };
            if !self.quiet && !self.json && (redraw || lines != previous) {
                self.say(lines.join("\n"));
            }
            previous = lines;
            thread::sleep(Duration::from_millis(500));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_saved_report_is_what_json_prints_and_replaces_the_file() {
        let folder =
            std::env::temp_dir().join(format!("acemusic-profile-save-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        fs::create_dir_all(&folder).unwrap();
        let saved = folder.join("report.json");
        fs::write(&saved, "an earlier report").unwrap();
        let mut report = profile_report::reference();
        profile_report::enrich(&mut report);
        save_report(&saved, &report).unwrap();
        assert_eq!(
            fs::read(&saved).unwrap(),
            format!("{}\n", serde_json::to_string_pretty(&report).unwrap()).into_bytes()
        );
        // No temporary file is left beside it.
        let names: Vec<_> = fs::read_dir(&folder)
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(names, ["report.json"]);
        // A folder that does not exist is an error, and nothing is made there.
        let nowhere = folder.join("missing").join("report.json");
        assert!(save_report(&nowhere, &report).is_err());
        assert!(!folder.join("missing").exists());
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_precision_that_is_not_installed_names_the_folder_and_the_download() {
        let options = json!({"models": "/home/me/.local/share/acemusic/models"});
        let device = json!({"backend": "pytorch", "lm": "vllm", "bits": [16]});
        let message = missing_precision(&options, &device, "4");
        assert!(
            message.starts_with("No 4-bit language model is installed for the pytorch backend"),
            "{message}"
        );
        assert!(message.contains("(installed: 16)"), "{message}");
        assert!(
            message.contains("/home/me/.local/share/acemusic/models"),
            "{message}"
        );
        assert!(message.contains("lm-int4"), "{message}");
        assert!(
            message.contains("acemusic download --precision int4"),
            "{message}"
        );
        // A backend that quantizes as it loads has no separate checkpoint to download.
        let cpp = missing_precision(
            &options,
            &json!({"backend": "cpp", "lm": "cpp", "bits": [4]}),
            "8",
        );
        assert!(!cpp.contains("acemusic download"), "{cpp}");
        assert!(cpp.contains("(installed: 4)"), "{cpp}");
    }

    #[test]
    fn a_catalog_with_no_recipe_names_each_reason() {
        let options = json!({"devices": [], "unavailable": {
            "pytorch": "CUDA/ROCm torch is required for the PyTorch audio models",
            "cpp": "Missing /opt/cpp/ace-flash-lm"},
            "python": "/home/me/ace-music-v1-flash/.venv/bin/python",
            "packages": {"torch": "2.14.0", "vllm": "0.34.0"}});
        let message = no_recipe(&options, None);
        assert!(
            message.starts_with("No matching installed device and model recipe"),
            "{message}"
        );
        assert!(
            message.contains("pytorch: CUDA/ROCm torch is required"),
            "{message}"
        );
        assert!(
            message.contains("cpp: Missing /opt/cpp/ace-flash-lm"),
            "{message}"
        );
        // The interpreter the checks ran in, so a wrong environment is visible.
        assert!(
            message.contains("/home/me/ace-music-v1-flash/.venv/bin/python"),
            "{message}"
        );
        assert!(message.contains("torch 2.14.0, vllm 0.34.0"), "{message}");
        assert!(message.contains("acemusic download"), "{message}");
        // A service from an earlier build would answer with its own environment.
        assert!(message.contains("acemusic service stop"), "{message}");
        // A service that does not send the field still gets the plain message.
        let bare = no_recipe(&json!({"devices": []}), Some("pytorch-0"));
        assert!(bare.contains("matches pytorch-0"), "{bare}");
        assert!(bare.contains("ACEMUSIC_PYTHON"), "{bare}");
        // An interpreter with nothing installed is described in words.
        let empty = no_recipe(
            &json!({"devices": [], "python": "/usr/bin/python3", "packages": {}}),
            None,
        );
        assert!(
            empty.contains("/usr/bin/python3 (no MLX, PyTorch or vLLM installed)"),
            "{empty}"
        );
    }
}
