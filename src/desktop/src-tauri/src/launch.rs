//! Coordinate the existing CLI/service without implementing a second task queue.
use anyhow::{Context, Result, bail};
use serde::Serialize;
use serde_json::Value;
use std::{
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use url::Url;

#[derive(Clone, Default, Serialize)]
pub struct Progress {
    pub lines: Vec<String>,
    pub error: Option<String>,
    pub ready: bool,
    pub busy: bool,
    /// Set when the service has not answered for a while and its model folder is one macOS
    /// asks permission for: "downloads", "documents" or "desktop". The page says to allow it.
    pub hint: Option<&'static str>,
}

/// How long nothing may listen before a service that was waited for counts as ended. One that
/// starts again by itself is back at once.
const GONE: Duration = Duration::from_secs(2);

/// How long a starting service may stay silent before the page suggests a macOS prompt.
const SILENT: Duration = Duration::from_secs(5);

/// The folder macOS asks about before an app may read inside it, when `models` is in one.
/// A service reading its model folder there waits, silent, until the user answers.
pub fn protected_folder(models: &Path, home: &Path) -> Option<&'static str> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    [
        ("Downloads", "downloads"),
        ("Documents", "documents"),
        ("Desktop", "desktop"),
    ]
    .into_iter()
    .find(|(name, _)| models.starts_with(home.join(name)))
    .map(|(_, hint)| hint)
}

/// What answers on the service port.
enum Answer {
    Up(Value),
    Down,
    /// Something listens but has not answered: a service still starting, perhaps waiting
    /// for a macOS permission prompt before it can read its model folder.
    Silent,
}

pub struct Launcher {
    pub progress: Mutex<Progress>,
    pub url: Url,
    pub cli: PathBuf,
    /// The service this client started, by its process: closing the window stops it. A
    /// service that was already running when the client connected is left alone.
    pub started: Mutex<Option<u32>>,
    /// The model folder a slow start is judged by; None reads the saved settings.
    pub models: Option<PathBuf>,
    /// Asks whether a running service of another build should give way to this one's.
    /// None keeps it, as for an address the user named.
    pub replace: Option<Box<dyn Fn() -> bool + Send + Sync>>,
}

pub fn service_url(value: &str) -> Result<Url> {
    let url = Url::parse(value)?;
    if url.scheme() != "http"
        || !matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        bail!(
            "The desktop client requires a local HTTP service address, for example http://127.0.0.1:23765"
        );
    }
    Ok(url)
}

impl Launcher {
    pub fn new() -> Result<Self> {
        // The address the environment names, else the running service's, else the first
        // port of the default range that has a service or nothing on it.
        let url = service_url(&acemusic::address::locate().0)?;
        let exe = std::env::current_exe()?;
        // Tauri places its external binary next to the app executable on every
        // desktop platform. Cargo's debug binaries use the same sibling layout.
        let cli = exe
            .parent()
            .context("Missing executable directory")?
            .join(if cfg!(windows) {
                "acemusic.exe"
            } else {
                "acemusic"
            });
        Ok(Self {
            progress: Mutex::new(Progress::default()),
            url,
            cli,
            started: Mutex::new(None),
            models: None,
            replace: None,
        })
    }

    /// Whether the running service was built from other sources than this client. It serves
    /// its own page, so an earlier version left running would be shown in the new window.
    /// A service too old to name its build is another one; no answer is not.
    fn other_build(&self) -> bool {
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(5)))
            .http_status_as_error(false)
            .proxy(None)
            .build()
            .into();
        let Ok(address) = self.url.join("api/identity") else {
            return false;
        };
        let Ok(mut response) = agent.get(address.as_str()).call() else {
            return false;
        };
        let identity: Value = response.body_mut().read_json().unwrap_or_default();
        identity["build"] != acemusic::address::BUILD
    }

    pub fn line(&self, text: &str) {
        let mut state = self.progress.lock().unwrap();
        state.lines.push(text.to_owned());
        if state.lines.len() > 300 {
            state.lines.remove(0);
        }
    }

    pub fn probe(&self) -> Result<bool> {
        Ok(self.running()?.is_some())
    }

    /// What the music service on the port reports about itself, or None when none listens.
    fn running(&self) -> Result<Option<Value>> {
        match self.answer()? {
            Answer::Up(info) => Ok(Some(info)),
            Answer::Down => Ok(None),
            Answer::Silent => bail!("The local music service is not answering"),
        }
    }

    /// Whether a service answers on the port, is silent, or nothing listens.
    fn answer(&self) -> Result<Answer> {
        // Whether anything listens is asked first and briefly: Windows takes about two
        // seconds to refuse a closed local port, which is not a service that hangs.
        let listening = self
            .url
            .socket_addrs(|| None)
            .unwrap_or_default()
            .iter()
            .any(|address| {
                std::net::TcpStream::connect_timeout(address, Duration::from_secs(1)).is_ok()
            });
        if !listening {
            return Ok(Answer::Down);
        }
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(5)))
            .proxy(None)
            .build()
            .into();
        match agent.get(self.url.join("api/info")?.as_str()).call() {
            Ok(mut response) => {
                let info: Value = response.body_mut().read_json()?;
                if !matches!(
                    info["readiness"].as_str(),
                    Some("cold" | "warming" | "ready" | "failed" | "profiling")
                ) {
                    bail!("The selected port is occupied by an unrecognized service");
                }
                Ok(Answer::Up(info))
            }
            Err(ureq::Error::Io(error))
                if error.kind() == std::io::ErrorKind::ConnectionRefused =>
            {
                Ok(Answer::Down)
            }
            Err(ureq::Error::Timeout(_)) => Ok(Answer::Silent),
            Err(error) => Err(error).context("Could not check the local music service"),
        }
    }

    fn command(&self) -> Command {
        let mut command = Command::new(&self.cli);
        command.env("ACEMUSIC_HOST", self.url.as_str());
        acemusic::runtime::quiet_console(&mut command);
        command
    }

    pub fn start(self: &Arc<Self>) {
        {
            let mut state = self.progress.lock().unwrap();
            if state.busy {
                return;
            }
            *state = Progress {
                busy: true,
                ..Progress::default()
            };
        }
        let launcher = Arc::clone(self);
        thread::spawn(move || {
            if let Err(error) = launcher.prepare() {
                launcher.progress.lock().unwrap().error = Some(format!("{error:#}"));
            }
            launcher.progress.lock().unwrap().busy = false;
            acemusic::audio_engine::complete();
        });
    }

    fn prepare(self: &Arc<Self>) -> Result<()> {
        let begun = Instant::now();
        let running = match self.answer()? {
            Answer::Up(info) => Some(info),
            Answer::Down => None,
            Answer::Silent => {
                // A service from an earlier start that is still starting, or waiting for a
                // permission prompt: wait for it rather than start a second one.
                self.line("The running service has not answered yet; waiting for it…");
                if self.wait(begun, None)? {
                    return Ok(());
                }
                self.line("It has ended; starting the service again…");
                None
            }
        };
        if running
            .as_ref()
            .is_some_and(|info| info["readiness"] != "failed")
        {
            let replace = self
                .replace
                .as_ref()
                .is_some_and(|agreed| self.other_build() && agreed());
            if !replace {
                self.line("Connected to the running service; reusing its models.");
                self.progress.lock().unwrap().ready = true;
                return Ok(());
            }
        }
        if !self.cli.is_file() {
            bail!("Missing bundled acemusic program. Build the CLI before the desktop client.");
        }
        if running
            .as_ref()
            .is_some_and(|info| info["readiness"] != "failed")
        {
            self.line("Another version's service is running; restarting with this version…");
            self.stop()?;
        } else if running.is_some() {
            // Its model processes ended (for example, one was closed in Task Manager) or its
            // warmup failed. It cannot load the models again by itself but keeps the port,
            // so stop it through its own shutdown path and start a fresh one.
            self.line("The running service cannot load its models; restarting it…");
            self.stop()?;
        }
        // The CLI resolves the saved model and reports setup progress. Pinning
        // ACEMUSIC_PYTHON here would defeat later model changes in Settings.
        self.line("Starting the resident service…");
        let mut command = self.command();
        command.args(["service", "start"]);
        // Keep streaming the existing CLI diagnostics. As soon as HTTP is ready,
        // open the music page; its existing UI displays warmup or model-path errors.
        let launcher = Arc::clone(self);
        let (sender, receiver) = std::sync::mpsc::channel();
        thread::spawn(move || {
            let result = acemusic::runtime::run(&mut command, &mut |line| launcher.line(line));
            let _ = sender.send(result);
        });
        self.wait(begun, Some(receiver))?;
        Ok(())
    }

    /// Wait until the service answers. `start` is the CLI starting it, when this client did;
    /// without one it is false when the service ended instead.
    /// While it stays silent past SILENT with its models in a folder macOS guards, the page
    /// is told to mention the permission prompt.
    fn wait(
        &self,
        begun: Instant,
        start: Option<std::sync::mpsc::Receiver<Result<()>>>,
    ) -> Result<bool> {
        let (mut gone, mut lost): (Option<Instant>, Option<Instant>) = (None, None);
        loop {
            let answer = match self.answer() {
                // A service that ends, or begins anew, breaks off what it was asked.
                Err(_) if lost.get_or_insert_with(Instant::now).elapsed() < GONE => {
                    thread::sleep(Duration::from_millis(300));
                    continue;
                }
                answer => answer?,
            };
            lost = None;
            match answer {
                Answer::Up(_) => return self.connected(start.is_some()),
                Answer::Silent => gone = None,
                Answer::Down => {
                    let since = *gone.get_or_insert_with(Instant::now);
                    if start.is_none() && since.elapsed() >= GONE {
                        return Ok(false);
                    }
                }
            }
            if begun.elapsed() >= SILENT {
                let hint = self.slow_start_hint();
                self.progress.lock().unwrap().hint = hint;
            }
            let Some(receiver) = &start else {
                thread::sleep(Duration::from_millis(300));
                continue;
            };
            match receiver.recv_timeout(Duration::from_millis(300)) {
                Ok(result) => {
                    result?;
                    if !self.probe()? {
                        bail!("Service start finished but no service is reachable");
                    }
                    return self.connected(true);
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                Err(error) => return Err(error.into()),
            }
        }
    }

    fn connected(&self, ours: bool) -> Result<bool> {
        if ours {
            self.mark_started();
        }
        let mut state = self.progress.lock().unwrap();
        state.hint = None;
        state.ready = true;
        Ok(true)
    }

    /// The macOS-guarded folder holding the models, if the start is slow for that reason.
    fn slow_start_hint(&self) -> Option<&'static str> {
        let models = self.models.clone().or_else(|| {
            acemusic::settings::read()["models"]
                .as_str()
                .map(PathBuf::from)
        })?;
        protected_folder(&models, &PathBuf::from(std::env::var_os("HOME")?))
    }

    /// Remember the service this client has just started, as the process it announced.
    fn mark_started(&self) {
        *self.started.lock().unwrap() = acemusic::address::announced_pid();
    }

    /// Whether the service has a song being generated or waiting in its queue. An update
    /// stops the service, so it is installed only when this is false or the user agrees.
    pub fn activity(&self) -> Result<bool> {
        Ok(self.running()?.is_some_and(|info| song_in_progress(&info)))
    }

    /// Drop the service's read lease on the model folder before a download replaces files.
    ///
    /// The setup page cannot stop the service, and activation fails while that lease is
    /// held. An idle service is stopped. A song that is generating or waiting is left
    /// running, and the download does not start. Nothing listening is left alone.
    pub fn release_for_models(&self, mut announce: impl FnMut(&str)) -> Result<()> {
        match self.answer()? {
            Answer::Down | Answer::Silent => Ok(()),
            Answer::Up(info) if song_in_progress(&info) => bail!(
                "A song is being generated or is waiting. Let it finish, or stop the service from the page, then download again."
            ),
            Answer::Up(_) => {
                let text = "Stopping the running service so the model files can be replaced…";
                announce(text);
                self.line(text);
                self.stop()
            }
        }
    }

    /// Whether closing the window should stop the service: this client started it, and the
    /// service announced now is still that one, not one started since by another client.
    pub fn owns_service(&self) -> bool {
        let started = *self.started.lock().unwrap();
        started.is_some() && started == acemusic::address::announced_pid()
    }

    /// Stop a running service, then set up and start again: saved launch choices and a
    /// new models folder take effect only when the service starts.
    pub fn restart(self: &Arc<Self>) {
        {
            let mut state = self.progress.lock().unwrap();
            if state.busy {
                return;
            }
            *state = Progress {
                busy: true,
                ..Progress::default()
            };
        }
        let launcher = Arc::clone(self);
        thread::spawn(move || {
            let result = (|| {
                if launcher.probe()? {
                    launcher.line("Stopping the running service to apply the new setup…");
                    launcher.stop()?;
                }
                launcher.prepare()
            })();
            if let Err(error) = result {
                launcher.progress.lock().unwrap().error = Some(format!("{error:#}"));
            }
            launcher.progress.lock().unwrap().busy = false;
        });
    }

    /// Only the updater needs to replace the running Windows executable.
    pub fn stop_for_update(&self) -> Result<()> {
        #[cfg(windows)]
        {
            let pid = (*self.started.lock().unwrap()).context("Missing service process")?;
            acemusic::address::stop_and_wait(pid, Duration::from_secs(10), || {
                if acemusic::address::announced_pid() != Some(pid) {
                    bail!("The running service changed before the update");
                }
                self.stop()
            })?;
            if acemusic::address::announced_pid().is_some() {
                bail!("Another ACE Music service started during the update");
            }
            Ok(())
        }
        #[cfg(not(windows))]
        self.stop()
    }

    /// End a service that did not answer `stop`, with its model processes. The person was asked.
    pub fn end(&self) -> Result<()> {
        acemusic::address::announced_pid().map_or(Ok(()), acemusic::address::end_service)
    }

    pub fn stop(&self) -> Result<()> {
        // The CLI owns graceful shutdown, its timeout and worker cleanup.
        // Do not kill a process by PID or stop a song instead of the service.
        // Stop has bounded output. Capture it separately from the setup log
        // so an updater dialog can show the actual error from this command.
        let output = self
            .command()
            .args(["service", "stop"])
            .output()
            .context("acemusic service stop")?;
        let stderr = String::from_utf8_lossy(&output.stderr);
        for line in String::from_utf8_lossy(&output.stdout)
            .lines()
            .chain(stderr.lines())
        {
            self.line(line);
        }
        if !output.status.success() {
            bail!(
                "acemusic service stop ({}) — {}",
                output.status,
                stop_detail(&stderr)
            );
        }
        Ok(())
    }
}

/// A song the page is generating, or one still waiting in the queue.
fn song_in_progress(info: &Value) -> bool {
    info["busy"] == true
        || info["queued"]
            .as_array()
            .is_some_and(|queue| !queue.is_empty())
}

fn stop_detail(stderr: &str) -> String {
    // Prefer the CLI's error over progress messages. Bound native dialog size.
    let reason = stderr
        .lines()
        .rev()
        .find_map(|line| line.strip_prefix("Error: "))
        .unwrap_or_else(|| stderr.trim());
    reason.chars().take(1024).collect()
}

/// What the setup page shows first: the computer, the configuration recommended for it,
/// what is saved, and what the saved models folder holds.
pub fn onboarding(running: bool) -> Value {
    let hardware = acemusic::hardware::detect();
    let recommended = acemusic::plan::recommend(&hardware);
    let settings = acemusic::settings::read();
    let models = settings["models"].as_str().map(|folder| {
        // MLX uses the saved page width independently of the manual CUDA precision.
        let mlx = recommended
            .as_ref()
            .is_some_and(|plan| plan.runtime == acemusic::plan::Runtime::Mlx);
        let wanted = settings["launch"]["precision"]
            .as_str()
            .and_then(acemusic::plan::Precision::parse)
            .or(recommended.as_ref().map(|plan| plan.precision))
            .filter(|_| !mlx);
        acemusic::models::inspect(std::path::Path::new(folder), wanted)
    });
    serde_json::json!({
        "running": running,
        "version": acemusic::update::CURRENT,
        "audio_models": acemusic::audio_models::cards(),
        "rankings_date": acemusic::audio_catalog::rankings_date(),
        "pictures": acemusic::pictures::cards(),
        "writers": acemusic::llama::cards(),
        "online": acemusic::pi::setup_card(),
        "audio_pin": acemusic::audio_install::PIN,
        "saved_engine": acemusic::audio_models::saved_engine(&settings),
        "hardware": hardware,
        "recommended": recommended,
        "settings": {
            "models": settings["models"],
            "mlx_bits": acemusic::models::saved_mlx_width(&settings),
            "managed_sheet": settings["models"].as_str().is_some_and(|folder|
                settings["sheetsage2"] == serde_json::json!(std::path::Path::new(folder).join("sheetsage2"))),
            "launch": settings["launch"],
            "onboarded": settings["onboarded"] == true,
            "news_seen": settings["news_seen"],
            "language": settings[crate::menu_text::SETTING],
        },
        "models": models,
        "runtime": {
            "folder": acemusic::runtime::root(),
            "fixed": acemusic::runtime::fixed_root().is_some(),
        },
    })
}

pub use acemusic::settings::checked_launch;

/// Save what the setup page chose and mark setup as done.
pub fn save_setup(models: Option<&str>, launch: &Value, sheetsage2: bool) -> Result<()> {
    let mut values = serde_json::json!({
        "launch": checked_launch(launch)?,
        "onboarded": true,
        // Someone who has just been through setup needs no introduction to this version.
        "news_seen": acemusic::update::CURRENT,
    });
    let folder = models.filter(|text| !text.trim().is_empty());
    if launch["model"] == "audiocpp" && folder.is_none() {
        bail!("Choose an audio.cpp model directory first");
    }
    if let Some(folder) = folder {
        let folder = std::path::absolute(folder.trim())?;
        if !folder.is_dir() {
            bail!("No folder at {}", folder.display());
        }
        let engine_ready = || {
            if launch["audiocpp_version"] == acemusic::audio_install::PIN {
                return acemusic::audio_engine::ready();
            }
            acemusic::audio_models::saved_engine(&acemusic::settings::read()).is_some_and(
                |(id, version)| launch["audiocpp"] == id && launch["audiocpp_version"] == version,
            )
        };
        if launch["model"] == "audiocpp"
            && (!engine_ready()
                || !acemusic::audio_catalog::launchable(launch["audiocpp"].as_str().unwrap_or(""))
                || !acemusic::audio_models::installed(&folder)
                    .iter()
                    .any(|id| launch["audiocpp"] == *id))
        {
            bail!("Complete setup for the selected audio.cpp model first");
        }
        let selected = acemusic::addons::Addons {
            step: acemusic::addons::Step15::from_launch(launch)?,
            step10: launch["model"] == acemusic::addons::STEP10_MODEL,
            yue2: launch["model"] == "yue2",
            ..Default::default()
        };
        if selected.any() && selected.needs_install(&folder) {
            bail!("Complete setup for the selected music model first");
        }
        if sheetsage2 {
            if !acemusic::addons::sheet_ready(&folder) {
                bail!("Complete the SheetSage2 download and setup first");
            }
            values["sheetsage2"] = serde_json::json!(folder.join("sheetsage2"));
        }
        values["models"] = folder.to_string_lossy().into_owned().into();
    }
    let previous = acemusic::settings::read();
    let changed = [
        "model",
        "audiocpp",
        "audiocpp_version",
        "step_lm",
        "step_dit",
        "step_vae",
    ]
    .iter()
    .any(|key| previous["launch"][key] != values["launch"][key]);
    if changed && previous["onboarded"] == true && previous["models"].is_string() {
        acemusic::settings::ModelSwitch::save(&values, &previous)?;
    } else {
        acemusic::settings::merge(&values)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stop_dialog_uses_the_current_command_error_without_terminal_instructions() {
        let stderr =
            "Waiting for model processes…\r\nError: Could not confirm service shutdown\r\n";
        assert_eq!(stop_detail(stderr), "Could not confirm service shutdown");
        assert_eq!(stop_detail("Access denied\n"), "Access denied");
        assert_eq!(stop_detail(&"错".repeat(2000)).chars().count(), 1024);
    }

    #[test]
    fn launch_choices_are_checked_before_saving() {
        use serde_json::json;
        assert_eq!(checked_launch(&json!({})).unwrap(), json!({"mode": "auto"}));
        // Fields sent with "auto" are dropped: the recommendation applies.
        assert_eq!(
            checked_launch(&json!({"mode": "auto", "staged": true})).unwrap(),
            json!({"mode": "auto"})
        );
        let manual =
            json!({"mode": "manual", "precision": "int4", "staged": true, "split_vocab": false});
        assert_eq!(checked_launch(&manual).unwrap(), manual);
        for bad in [
            json!({"mode": "sometimes"}),
            json!({"mode": "manual", "precision": "int3"}),
            json!({"mode": "manual", "staged": "yes"}),
            json!({"mode": "manual", "audio_vram_gib": -1}),
            json!({"mode": "manual", "colour": "blue"}),
            json!([1]),
        ] {
            assert!(checked_launch(&bad).is_err(), "{bad}");
        }
    }
    use std::io::{Read, Write};

    fn fixture(body: &'static str) -> Arc<Launcher> {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        thread::spawn(move || {
            // The probe first connects and leaves without a request, then asks.
            let mut request = [0; 2048];
            let mut stream = loop {
                let (mut stream, _) = listener.accept().unwrap();
                if stream.read(&mut request).unwrap() > 0 {
                    break stream;
                }
            };
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
        });
        Arc::new(Launcher {
            progress: Mutex::new(Progress::default()),
            url: format!("http://{address}/").parse().unwrap(),
            // If prepare tries setup or launching another service, it must fail.
            cli: PathBuf::from("/missing-fixture-cli"),
            started: Mutex::new(None),
            models: None,
            replace: None,
        })
    }

    #[test]
    fn bundled_stop_reports_the_server_error_and_waits_for_a_draining_listener() {
        use std::io::{BufRead, BufReader};
        use std::time::Instant;

        // Run the same staged CLI as the desktop, including its hidden Windows
        // console, against an isolated HTTP fixture. Never discover a user port.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        // Cargo's test executable layout varies across toolchains. Use the
        // input staged by build_desktop.py for this exact Tauri target.
        let cli = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("binaries")
            .join(format!(
                "acemusic-{}{}",
                env!("TAURI_ENV_TARGET_TRIPLE"),
                std::env::consts::EXE_SUFFIX
            ));
        assert!(cli.is_file(), "Missing staged CLI at {}", cli.display());
        let launcher = Launcher {
            progress: Mutex::new(Progress::default()),
            url: format!("http://{address}/").parse().unwrap(),
            cli,
            started: Mutex::new(None),
            models: None,
            replace: None,
        };
        let drain = Duration::from_millis(3600);
        let server = thread::spawn(move || {
            for (status, body) in [
                ("503 Busy", r#"{"error":"fixture refused shutdown"}"#),
                ("202 Accepted", r#"{"shutting_down":true}"#),
            ] {
                let (mut socket, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(&socket);
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                assert!(line.starts_with("POST /api/shutdown "));
                loop {
                    line.clear();
                    assert_ne!(reader.read_line(&mut line).unwrap(), 0);
                    if line.trim().is_empty() {
                        break;
                    }
                }
                let mut request = [0; 2];
                reader.read_exact(&mut request).unwrap();
                assert_eq!(&request, b"{}");
                write!(
                    socket,
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            }
            // The old updater timed out asking /api/info after three seconds.
            thread::sleep(drain);
        });
        let error = format!("{:#}", launcher.stop().unwrap_err());
        assert!(error.contains("fixture refused shutdown"), "{error}");
        let started = Instant::now();
        launcher.stop().unwrap();
        assert!(started.elapsed() >= drain);
        server.join().unwrap();
    }

    #[test]
    fn reuses_a_warming_service_without_installing_or_starting_another() {
        let launcher = fixture(r#"{"readiness":"warming"}"#);
        launcher.prepare().unwrap();
        assert!(launcher.progress.lock().unwrap().ready);
        // A service found running belongs to whoever started it: closing leaves it alone.
        assert!(launcher.started.lock().unwrap().is_none());
        assert!(!launcher.owns_service());
    }

    /// A service that answers every request, naming the build it was made from.
    fn service_of(identity: String) -> Launcher {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut request = [0; 2048];
                let read = stream.read(&mut request).unwrap_or(0);
                if read == 0 {
                    continue;
                }
                let body = if request.starts_with(b"GET /api/identity ") {
                    identity.as_str()
                } else {
                    r#"{"readiness":"ready"}"#
                };
                let _ = write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
            }
        });
        Launcher {
            progress: Mutex::new(Progress::default()),
            url: format!("http://{address}/").parse().unwrap(),
            cli: PathBuf::from("/missing-fixture-cli"),
            started: Mutex::new(None),
            models: None,
            replace: None,
        }
    }

    #[test]
    fn a_service_of_another_version_gives_way_only_when_the_user_agrees() {
        let same = format!(r#"{{"build":"{}"}}"#, acemusic::address::BUILD);
        let earlier = r#"{"service":"acemusic","version":"0.3.4"}"#.to_owned();
        let prepare = |identity: &str, agree: Option<bool>| {
            let asked = Arc::new(Mutex::new(0));
            let mut launcher = service_of(identity.to_owned());
            if let Some(agree) = agree {
                let asked = Arc::clone(&asked);
                launcher.replace = Some(Box::new(move || {
                    *asked.lock().unwrap() += 1;
                    agree
                }));
            }
            let result = Arc::new(launcher).prepare();
            let asked = *asked.lock().unwrap();
            (result.is_ok(), asked)
        };
        // The same build is used without a question.
        assert_eq!(prepare(&same, Some(true)), (true, 0));
        assert_eq!(prepare(&earlier, Some(false)), (true, 1));
        // An address the user named is kept as it is.
        assert_eq!(prepare(&earlier, None), (true, 0));
        // Agreed: it is not reused. The fixture has no CLI to restart it with.
        assert_eq!(prepare(&earlier, Some(true)), (false, 1));
    }

    #[test]
    fn a_failed_service_is_replaced_rather_than_reused() {
        let launcher = fixture(r#"{"readiness":"failed"}"#);
        // The fixture has no CLI to stop and restart it with; it must not be reused.
        let error = launcher.prepare().unwrap_err().to_string();
        assert!(
            error.contains("Missing bundled acemusic program"),
            "{error}"
        );
        let progress = launcher.progress.lock().unwrap();
        assert!(!progress.ready);
        assert!(!progress.lines.iter().any(|line| line.contains("reusing")));
    }

    #[test]
    fn a_model_folder_macos_guards_is_named() {
        let home = Path::new("/Users/someone");
        let named = |folder: &str| protected_folder(&home.join(folder), home);
        if cfg!(target_os = "macos") {
            assert_eq!(named("Downloads/ace_music_weights"), Some("downloads"));
            assert_eq!(named("Documents/models"), Some("documents"));
            assert_eq!(named("Desktop"), Some("desktop"));
        }
        assert_eq!(named(".local/share/acemusic/models"), None);
        assert_eq!(named("DownloadsArchive/models"), None);
        assert_eq!(
            protected_folder(Path::new("/Volumes/x/Downloads"), home),
            None
        );
    }

    #[test]
    fn a_silent_service_is_waited_for_and_the_permission_prompt_is_mentioned() {
        use std::sync::atomic::{AtomicBool, Ordering};
        // A service that accepts connections but does not answer, as one waiting for macOS
        // to let it read ~/Downloads does, until the test lets it.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let answer = Arc::new(AtomicBool::new(false));
        let open = Arc::clone(&answer);
        thread::spawn(move || {
            let mut held = Vec::new();
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut request = [0; 2048];
                stream
                    .set_read_timeout(Some(Duration::from_millis(500)))
                    .unwrap();
                if !matches!(stream.read(&mut request), Ok(n) if n > 0) {
                    continue;
                }
                if !open.load(Ordering::SeqCst) {
                    held.push(stream);
                    continue;
                }
                let body = r#"{"readiness":"warming"}"#;
                let _ = write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
            }
        });
        let launcher = Arc::new(Launcher {
            progress: Mutex::new(Progress::default()),
            url: format!("http://{address}/").parse().unwrap(),
            cli: PathBuf::from("/missing-fixture-cli"),
            started: Mutex::new(None),
            models: Some(
                PathBuf::from(std::env::var_os("HOME").unwrap())
                    .join("Downloads/ace_music_weights"),
            ),
            replace: None,
        });
        let waiting = Arc::clone(&launcher);
        let worker = thread::spawn(move || waiting.prepare());
        let expected = cfg!(target_os = "macos").then_some("downloads");
        // The hint comes once the service has been silent for SILENT.
        let until = Instant::now() + SILENT + Duration::from_secs(8);
        while launcher.progress.lock().unwrap().hint.is_none() && Instant::now() < until {
            thread::sleep(Duration::from_millis(100));
        }
        assert_eq!(launcher.progress.lock().unwrap().hint, expected);
        assert!(!launcher.progress.lock().unwrap().ready);
        // The user allows access; the service answers and the page opens.
        answer.store(true, Ordering::SeqCst);
        worker.join().unwrap().unwrap();
        let progress = launcher.progress.lock().unwrap();
        assert!(progress.ready);
        assert_eq!(progress.hint, None);
        assert!(progress.lines.iter().any(|line| line.contains("waiting")));
        // It was not started by this client: closing the window leaves it alone.
        assert!(launcher.started.lock().unwrap().is_none());
    }

    #[test]
    fn a_silent_service_that_ends_is_followed_by_a_new_one() {
        // It leaves one question without an answer and ends in the middle of the next.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let ending = thread::spawn(move || {
            // Before each question, a connection only asks whether anything listens.
            let held: Vec<_> = listener.incoming().take(4).collect();
            thread::sleep(Duration::from_millis(200));
            drop((listener, held));
        });
        let launcher = Arc::new(Launcher {
            progress: Mutex::new(Progress::default()),
            url: format!("http://{address}/").parse().unwrap(),
            cli: PathBuf::from("/missing-fixture-cli"),
            started: Mutex::new(None),
            models: None,
            replace: None,
        });
        let (sender, receiver) = std::sync::mpsc::channel();
        let preparing = Arc::clone(&launcher);
        thread::spawn(move || sender.send(preparing.prepare().unwrap_err().to_string()));
        // The fixture has no CLI, which is only missed when another service is to be started.
        let error = receiver
            .recv_timeout(Duration::from_secs(20))
            .expect("the service that ended is still waited for");
        assert!(
            error.contains("Missing bundled acemusic program"),
            "{error}"
        );
        ending.join().unwrap();
    }

    #[test]
    fn a_closed_port_is_no_service_rather_than_an_error() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        drop(listener);
        let launcher = Launcher {
            progress: Mutex::new(Progress::default()),
            url: format!("http://{address}/").parse().unwrap(),
            cli: PathBuf::from("/missing-fixture-cli"),
            started: Mutex::new(None),
            models: None,
            replace: None,
        };
        assert!(!launcher.probe().unwrap());
    }

    #[test]
    fn occupied_non_music_service_is_an_error() {
        let launcher = fixture(r#"{"status":"ok"}"#);
        assert!(
            launcher
                .prepare()
                .unwrap_err()
                .to_string()
                .contains("unrecognized")
        );
        assert!(!launcher.progress.lock().unwrap().ready);
    }

    #[test]
    fn an_idle_service_is_stopped_before_model_files_are_replaced() {
        for body in [
            r#"{"readiness":"ready","busy":false,"queued":[]}"#,
            r#"{"readiness":"warming","busy":false,"queued":[]}"#,
            r#"{"readiness":"failed"}"#,
        ] {
            let launcher = fixture(body);
            let mut announced = false;
            let error = format!(
                "{:#}",
                launcher
                    .release_for_models(|_| announced = true)
                    .unwrap_err()
            );
            assert!(announced, "{body}: {error}");
            assert!(
                error.contains("acemusic service stop"),
                "{body}: stop was not attempted: {error}"
            );
            assert!(
                launcher
                    .progress
                    .lock()
                    .unwrap()
                    .lines
                    .iter()
                    .any(|line| line.contains("model files")),
                "{body}"
            );
        }
    }

    #[test]
    fn a_song_in_progress_keeps_the_service() {
        for body in [
            r#"{"readiness":"ready","busy":true,"queued":[]}"#,
            r#"{"readiness":"ready","busy":false,"queued":["song"]}"#,
        ] {
            let launcher = fixture(body);
            let mut announced = false;
            let error = format!(
                "{:#}",
                launcher
                    .release_for_models(|_| announced = true)
                    .unwrap_err()
            );
            assert!(!announced, "{body}: {error}");
            assert!(error.contains("being generated"), "{body}: {error}");
            assert!(
                !error.contains("acemusic service stop"),
                "{body}: the service was stopped: {error}"
            );
        }
    }

    #[test]
    fn no_service_leaves_the_download_to_replace_model_files() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        drop(listener);
        let launcher = Launcher {
            progress: Mutex::new(Progress::default()),
            url: format!("http://{address}/").parse().unwrap(),
            cli: PathBuf::from("/missing-fixture-cli"),
            started: Mutex::new(None),
            models: None,
            replace: None,
        };
        launcher
            .release_for_models(|_| panic!("nothing is listening"))
            .unwrap();
    }

    #[test]
    fn desktop_only_loads_loopback_service_origins() {
        assert!(service_url("http://127.0.0.1:23765").is_ok());
        assert!(service_url("http://localhost:23765/").is_ok());
        for value in [
            "https://example.com",
            "http://127.0.0.1.evil.test",
            "file:///etc/passwd",
            "http://localhost:23765/other",
            "http://user@localhost:23765",
        ] {
            assert!(service_url(value).is_err(), "{value}");
        }
    }
}
