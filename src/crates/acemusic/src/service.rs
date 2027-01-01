//! HTTP client and native service lifecycle.
pub(crate) mod startup;

use anyhow::{Context, Result, bail};
use fs2::FileExt;
use serde_json::{Value, json};
use std::{
    env, fs, io,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};
use ureq::{Agent, Body, http::Response};
use url::Url;

/// How long a service that begins again by itself may not answer: its model processes end first.
const RESTARTING: Duration = Duration::from_secs(45);

pub struct Service {
    pub host: String,
    /// The user named the address (ACEMUSIC_HOST or --port); otherwise it was found.
    explicit: bool,
    agent: Agent,
}

/// Shutdown needs a refused connection as evidence of exit. A timeout, DNS or
/// TLS error only means the client could not determine whether the service lives.
fn connection_refused(error: &anyhow::Error) -> bool {
    error.chain().any(|cause| {
        matches!(cause.downcast_ref::<ureq::Error>(),
            Some(ureq::Error::Io(error)) if error.kind() == io::ErrorKind::ConnectionRefused)
    })
}

impl Service {
    pub fn new() -> Result<Self> {
        let (host, explicit) = acemusic::address::locate();
        Self::from_host(host, explicit)
    }

    /// Choose the final local address before configuring its proxy policy.
    pub fn local(port: u16) -> Result<Self> {
        Self::from_host(acemusic::address::url(port), true)
    }

    fn from_host(mut host: String, explicit: bool) -> Result<Self> {
        host = host.trim_end_matches('/').to_string();
        if !host.contains("://") {
            host = format!("http://{host}");
        }
        let url = Url::parse(&host).context("Invalid ACEMUSIC_HOST")?;
        if !matches!(url.scheme(), "http" | "https") {
            bail!("ACEMUSIC_HOST must use http or https");
        }
        let mut config = Agent::config_builder()
            .http_status_as_error(false)
            .timeout_connect(Some(Duration::from_secs(3)));
        // Local service discovery and control must not go through a shell's
        // HTTP proxy. Keep environment proxy settings for remote services.
        let loopback = match url.host() {
            Some(url::Host::Domain(name)) => name.eq_ignore_ascii_case("localhost"),
            Some(url::Host::Ipv4(address)) => address.is_loopback(),
            Some(url::Host::Ipv6(address)) => address.is_loopback(),
            None => false,
        };
        if loopback {
            config = config.proxy(None);
        }
        let agent = config.build().into();
        Ok(Self {
            host,
            explicit,
            agent,
        })
    }

    fn response(
        &self,
        method: &str,
        path: &str,
        body: Option<&Value>,
        timeout: Option<Duration>,
    ) -> Result<Response<Body>> {
        let url = format!("{}{path}", self.host);
        let response = if method == "GET" {
            self.agent
                .get(&url)
                .config()
                .timeout_global(timeout)
                .build()
                .call()
        } else {
            self.agent
                .post(&url)
                .config()
                .timeout_global(timeout)
                .build()
                .send_json(body.unwrap_or(&Value::Null))
        }
        .with_context(|| format!("could not reach the ACE Music service at {}", self.host))?;
        self.check(response, method, path)
    }

    fn check(
        &self,
        mut response: Response<Body>,
        method: &str,
        path: &str,
    ) -> Result<Response<Body>> {
        if response.status().is_client_error() || response.status().is_server_error() {
            let status = response.status().as_u16();
            let payload = response.body_mut().read_to_string().unwrap_or_default();
            let value: Value = serde_json::from_str(&payload).unwrap_or(Value::Null);
            if let Some(message) = value["error"].as_str() {
                bail!("{message}");
            }
            bail!("The service answered {status} to {method} {path}");
        }
        Ok(response)
    }

    /// Send bytes, a piece of a file.
    pub fn send(&self, path: &str, body: &[u8]) -> Result<Value> {
        let response = self
            .agent
            .post(format!("{}{path}", self.host))
            .header("Content-Type", "application/octet-stream")
            .send(body)?;
        Ok(self.check(response, "POST", path)?.body_mut().read_json()?)
    }

    /// A path of the service as an address for a browser.
    pub fn address(&self, path: &str) -> String {
        format!("{}{path}", self.host)
    }

    pub fn call(&self, method: &str, path: &str, body: Option<&Value>) -> Result<Value> {
        let mut response = self.response(method, path, body, None)?;
        let bytes = response
            .body_mut()
            .with_config()
            .limit(u64::MAX)
            .read_to_vec()?;
        if bytes.is_empty() {
            return Ok(Value::Null);
        }
        serde_json::from_slice(&bytes).context("The service returned invalid JSON")
    }

    pub fn reachable(&self) -> Result<Option<Value>> {
        match self.response("GET", "/api/info", None, Some(Duration::from_secs(3))) {
            Ok(mut response) => Ok(Some(response.body_mut().read_json()?)),
            // A service error must not cause a second service to be launched.
            Err(error)
                if error
                    .chain()
                    .any(|cause| cause.downcast_ref::<ureq::Error>().is_some()) =>
            {
                Ok(None)
            }
            Err(error) => Err(error),
        }
    }

    fn startup_info(&self) -> Result<Option<Value>> {
        match self.response("GET", "/api/info", None, Some(Duration::from_secs(3))) {
            Ok(mut response) => Ok(Some(response.body_mut().read_json()?)),
            // A service error must not cause a second service to be launched.
            Err(error) if connection_refused(&error) => Ok(None),
            // Something answers, but not as this service does: say whose port it is
            // instead of repeating that program's reply.
            Err(_) if self.explicit && !acemusic::address::is_acemusic(&self.host) => bail!(
                "{} is answered by another program, not by an ACE Music service. \
                 Choose a free port with --port or ACEMUSIC_HOST, or leave both unset and one is found.",
                self.host
            ),
            Err(error) => Err(error),
        }
    }

    /// Request cleanup without checking model readiness or starting a service.
    /// False means there was no listener; true means the request was accepted.
    pub fn request_shutdown(&self) -> Result<bool> {
        match self.response(
            "POST",
            "/api/shutdown",
            Some(&json!({})),
            Some(Duration::from_secs(5)),
        ) {
            Ok(mut response) => {
                let reply: Value = response.body_mut().read_json()?;
                if reply["shutting_down"] != true {
                    bail!("The service did not acknowledge shutdown");
                }
                Ok(true)
            }
            Err(error) if connection_refused(&error) => Ok(false),
            Err(error) => Err(error),
        }
    }

    pub fn shutdown_complete(&self) -> Result<bool> {
        // After a shutdown acknowledgement the executor can stop answering
        // /api/info before the listener closes. For a literal local address,
        // probe that same socket without asking the model for another status.
        // Only refusal proves exit. Keep the HTTP policy for remote hosts,
        // DNS names and proxies, which may resolve to multiple destinations.
        if let Some(address) = self
            .host
            .strip_prefix("http://")
            .and_then(|host| host.parse::<std::net::SocketAddr>().ok())
            .filter(|address| address.ip().is_loopback())
        {
            return match std::net::TcpStream::connect_timeout(&address, Duration::from_secs(3)) {
                Ok(_) => Ok(false),
                Err(error) if error.kind() == io::ErrorKind::ConnectionRefused => Ok(true),
                Err(error)
                    if matches!(
                        error.kind(),
                        io::ErrorKind::TimedOut
                            | io::ErrorKind::ConnectionAborted
                            | io::ErrorKind::ConnectionReset
                    ) =>
                {
                    Ok(false)
                }
                Err(error) => Err(error).context("Could not confirm local service shutdown"),
            };
        }
        match self.response("GET", "/api/info", None, Some(Duration::from_secs(3))) {
            Ok(_) => Ok(false),
            Err(error) if connection_refused(&error) => Ok(true),
            // A closing HTTP connection may reset once before a fresh connection
            // is refused. Retry it; a reset itself does not prove shutdown.
            Err(error)
                if error.chain().any(|cause| {
                    matches!(cause.downcast_ref::<ureq::Error>(),
                    Some(ureq::Error::Io(error)) if matches!(error.kind(),
                        io::ErrorKind::ConnectionReset | io::ErrorKind::UnexpectedEof))
                }) =>
            {
                Ok(false)
            }
            Err(error) => Err(error).context("Could not confirm service shutdown"),
        }
    }

    pub fn upload(&self, file: &str) -> Result<Value> {
        let path = std::path::Path::new(file);
        if !path.is_file() {
            bail!("No file at {file}");
        }
        let name = path
            .file_name()
            .context("Missing filename")?
            .to_string_lossy();
        let encoded =
            percent_encoding::utf8_percent_encode(&name, percent_encoding::NON_ALPHANUMERIC)
                .to_string();
        let response = self
            .agent
            .post(format!("{}/api/library/upload", self.host))
            .header("Content-Type", "application/octet-stream")
            .header("X-Filename", &encoded)
            .send(fs::File::open(path)?)?;
        Ok(self
            .check(response, "POST", "/api/library/upload")?
            .body_mut()
            .read_json()?)
    }

    pub fn download(&self, path: &str, destination: &mut dyn io::Write) -> Result<()> {
        let mut response = self.response("GET", path, None, None)?;
        // Stream large audio files rather than buffering a whole song in the CLI.
        io::copy(&mut response.body_mut().as_reader(), destination)?;
        Ok(())
    }

    pub fn ensure(&self, quiet: bool) -> Result<()> {
        self.start(quiet, &json!({}))
    }

    /// Start a detached service, then wait in this client until models are ready.
    /// Dropping the client (including Ctrl-C) never kills the detached service.
    pub fn start(&self, quiet: bool, options: &Value) -> Result<()> {
        self.wait_for_service(quiet, options, false)
    }

    /// The library, separation, pictures and projects do without the music models: start the
    /// service without loading them, and use a running one in whatever state it is.
    pub fn for_media(&self, quiet: bool) -> Result<()> {
        if self.startup_info()?.is_some() {
            return Ok(());
        }
        if !quiet {
            eprintln!("Starting ACE Music in the background without loading song models…");
        }
        self.wait_for_service(true, &json!({}), true)
    }

    /// A benchmark must be able to probe an 8 GiB device before loading default weights.
    pub fn for_profile(&self, quiet: bool) -> Result<()> {
        self.wait_for_service(quiet, &json!({}), true)
    }

    fn wait_for_service(&self, quiet: bool, options: &Value, profile: bool) -> Result<()> {
        let url = Url::parse(&self.host)?;
        let local = matches!(
            url.host_str(),
            Some("localhost" | "127.0.0.1" | "[::1]" | "::1")
        );
        // Serialize local launchers through readiness. The OS releases this lock
        // if a waiting client exits; the service also binds before loading models.
        if crate::interrupted() {
            bail!(crate::Interrupted);
        }
        let _launch_lock = if local && replaceable(self.startup_info()?.as_ref(), profile) {
            let path = log_path().with_file_name(format!(
                "start-{}.lock",
                url.port().unwrap_or(acemusic::address::DEFAULT_PORT)
            ));
            fs::create_dir_all(path.parent().context("Invalid launch lock path")?)?;
            let file = fs::OpenOptions::new()
                .create(true)
                .truncate(false)
                .write(true)
                .open(path)?;
            let mut waits = 0;
            loop {
                match file.try_lock_exclusive() {
                    Ok(()) => break,
                    Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                        if crate::interrupted() {
                            bail!(crate::Interrupted);
                        }
                        if !quiet && waits % 10 == 0 {
                            eprintln!("Waiting for another service start to finish…");
                        }
                        waits += 1;
                        thread::sleep(Duration::from_secs(1));
                    }
                    Err(error) => return Err(error.into()),
                }
            }
            Some(file)
        } else {
            None
        };
        let mut info = self.startup_info()?;
        if local && info.is_some() && replaceable(info.as_ref(), profile) {
            // Its model processes ended (for example, one was closed in Task Manager) or its
            // warmup failed: it cannot load models again by itself, but it still holds the
            // port. Stop it through its own shutdown path and start a fresh one in its place.
            if !quiet {
                eprintln!("The running service cannot load its models; restarting it…");
            }
            self.stop_failed()?;
            info = None;
        }
        let mut child = None;
        if info.is_none() {
            let url = Url::parse(&self.host)?;
            if !matches!(
                url.host_str(),
                Some("localhost" | "127.0.0.1" | "[::1]" | "::1")
            ) {
                bail!(
                    "No ACE Music service answers at {}. Start it there with `acemusic serve`.",
                    self.host
                );
            }
            if url.scheme() != "http" || !matches!(url.path(), "" | "/") {
                bail!("Local service startup requires an http loopback address without a path");
            }
            child = Some(self.start_background(
                url.port().unwrap_or(acemusic::address::DEFAULT_PORT),
                options,
                profile,
            )?);
            if !quiet {
                eprintln!("Starting ACE Music in the background…");
            }
        }
        let started = Instant::now();
        let mut shown = None;
        let mut progress = startup::Progress::default();
        // A service whose models did not start begins again with a configuration that needs
        // less, and does not answer for a moment.
        let mut smaller = Value::Null;
        let mut silent: Option<Instant> = None;
        if !profile
            && !quiet
            && child.is_none()
            && info
                .as_ref()
                .is_some_and(|value| value["readiness"] == "ready")
        {
            eprintln!("Using the running service; models are already loaded.");
        }
        if profile
            && !quiet
            && child.is_none()
            && info
                .as_ref()
                .is_some_and(|value| value["readiness"] == "cold")
        {
            // A service from an earlier run keeps its interpreter and its code. Say that the
            // benchmark is about to reuse it rather than appear to have started one.
            eprintln!("Using the running service for the benchmark.");
        }
        loop {
            if crate::interrupted() {
                bail!(crate::Interrupted);
            }
            if let Some(value) = &info {
                if !quiet && value["smaller"]["retrying"] == true && value["smaller"] != smaller {
                    smaller = value["smaller"].clone();
                    eprintln!(
                        "The models did not start: {}\nStarting them with settings that need less memory…",
                        smaller["cause"].as_str().unwrap_or_default()
                    );
                }
                if !profile && !quiet {
                    // Older services may not expose startup details. Their absence
                    // must not break readiness checks or invent load measurements.
                    if let Ok(mut response) =
                        self.response("GET", "/api/startup", None, Some(Duration::from_secs(3)))
                        && let Ok(snapshot) = response.body_mut().read_json::<Value>()
                    {
                        progress.update(&snapshot, started.elapsed().as_secs_f64());
                    }
                }
                match value["readiness"].as_str() {
                    Some("cold" | "failed" | "profiling") if profile => return Ok(()),
                    Some("cold") => {
                        self.call("POST", "/api/model/wake", Some(&json!({})))?;
                    }
                    Some("profiling") => bail!("A performance profile is running"),
                    Some("ready") => {
                        // Not seen while it happened, or known from an earlier start.
                        if !quiet
                            && child.is_some()
                            && smaller.is_null()
                            && let Some(cause) = value["smaller"]["cause"].as_str()
                        {
                            eprintln!(
                                "The recommended settings did not start here: {cause}\nUsing settings that need less memory; songs may take longer."
                            );
                        }
                        self.check_launch_options(options)?;
                        return Ok(());
                    }
                    Some("failed") => match value["failure"]["cause"]
                        .as_str()
                        .map(str::to_owned)
                        .or_else(warmup_failure)
                    {
                        Some(reason) => bail!(
                            "The service could not load its models: {reason}\nDetails: {}",
                            log_path().display()
                        ),
                        None => bail!(
                            "The service could not load its models; see {}",
                            log_path().display()
                        ),
                    },
                    _ => {}
                }
            } else if let Some(child) = child.as_mut()
                && let Some(status) = child.try_wait()?
            {
                bail!(
                    "The service exited before starting ({status}); see {}",
                    log_path().display()
                );
            }
            let elapsed = started.elapsed().as_secs();
            // A first start compiles the language model: 21 minutes on an RTX 3080 under
            // Windows with the models on a hard disk, so a slower machine needs more than 30.
            if elapsed >= 3600 {
                bail!(
                    "The service did not become ready within 60 minutes; see {}",
                    log_path().display()
                );
            }
            if !quiet && !progress.active() && elapsed >= 10 && shown != Some(elapsed / 10) {
                if profile {
                    eprintln!("Waiting for the benchmark service… {elapsed} s");
                } else {
                    eprintln!("Waiting for model loading and warmup ({elapsed} s elapsed)…");
                    // vLLM compiles the language model for the GPU on its first start and keeps
                    // the result: on an RTX 3080 under Windows the first load took 19.5 minutes
                    // and the next one 72 s. Without this a new user sees only the counter.
                    if cfg!(not(target_os = "macos")) && elapsed / 10 == 6 {
                        eprintln!(
                            "The first start compiles the language model for this GPU, which can take \
                             10 to 20 minutes; later starts take one to two minutes."
                        );
                    }
                }
                shown = Some(elapsed / 10);
            }
            // Watch the started service while waiting: asking a port nobody listens on
            // takes about two seconds on Windows, too long to learn that it has exited.
            for _ in 0..10 {
                thread::sleep(Duration::from_millis(100));
                if info.is_none()
                    && let Some(child) = child.as_mut()
                    && let Some(status) = child.try_wait()?
                {
                    bail!(
                        "The service exited before starting ({status}); see {}",
                        log_path().display()
                    );
                }
            }
            info = match self.startup_info() {
                // The service takes its port first and answers once its model process has
                // started, which can take longer than one request waits on a slow computer.
                Err(_) if child.is_some() || info.is_some() || silent.is_some() => None,
                answer => answer?,
            };
            if info.is_some() {
                silent = None;
            } else if child.is_none()
                && silent.get_or_insert_with(Instant::now).elapsed() > RESTARTING
            {
                bail!("The service exited while waiting for model readiness");
            }
        }
    }

    /// Stop a service found in the failed state and wait until its port is free.
    fn stop_failed(&self) -> Result<()> {
        if !self
            .request_shutdown()
            .context("Could not stop the failed service")?
        {
            return Ok(());
        }
        let deadline = Instant::now() + Duration::from_secs(45);
        while Instant::now() < deadline {
            if crate::interrupted() {
                bail!(crate::Interrupted);
            }
            if self.shutdown_complete()? {
                return Ok(());
            }
            thread::sleep(Duration::from_millis(200));
        }
        bail!(
            "The failed service at {} did not stop within 45 seconds; use `acemusic service stop`",
            self.host
        )
    }

    /// Compare only explicit options. Older servers cannot confirm these options,
    /// so report that limitation instead of silently ignoring the user's request.
    fn check_launch_options(&self, options: &Value) -> Result<()> {
        let requested = options.as_object().context("Invalid launch options")?;
        if requested.is_empty() {
            return Ok(());
        }
        let config = self.call("GET", "/api/service/config", None)
            .context("Cannot verify the running service configuration; use `acemusic service stop`, then start it again")?;
        for (name, value) in requested {
            // A new output directory may now exist under a symlinked parent
            // (e.g. /tmp on macOS). Compare its resolved path after startup too.
            let same_path = matches!(
                name.as_str(),
                "models"
                    | "out"
                    | "target"
                    | "drafter"
                    | "dit"
                    | "decoder"
                    | "commands"
                    | "lora"
                    | "dit-lora"
            ) && value
                .as_str()
                .and_then(|path| fs::canonicalize(path).ok())
                .zip(
                    config[name]
                        .as_str()
                        .and_then(|path| fs::canonicalize(path).ok()),
                )
                .is_some_and(|(requested, actual)| requested == actual);
            // Different venvs often symlink bin/python to the same base executable.
            let same_interpreter = matches!(name.as_str(), "ar-python" | "audio-python")
                && value
                    .as_str()
                    .zip(config[name].as_str())
                    .is_some_and(|(a, b)| {
                        acemusic::runtime::same_interpreter(Path::new(a), Path::new(b))
                    });
            if config[name] != *value && !same_path && !same_interpreter {
                bail!(
                    "The running service does not confirm --{name} {}; use `acemusic service stop`, then start with the requested options",
                    value.as_str().unwrap_or_default()
                );
            }
        }
        Ok(())
    }

    fn start_background(&self, port: u16, options: &Value, profile: bool) -> Result<Child> {
        // Complete dependency setup before the model-readiness timer starts. Both
        // launchers share this runtime, including its cross-process install lock.
        acemusic::runtime::Launch::resolve(options, &acemusic::settings::read()["launch"])
            .prepare(|line| eprintln!("{line}"))?;
        let log = log_path();
        fs::create_dir_all(log.parent().context("Invalid log path")?)?;
        let output = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&log)?;
        let mut command = Command::new(env::current_exe()?);
        acemusic::runtime::host_environment(&mut command);
        if profile {
            command.env("ACEMUSIC_DEFER_MODELS", "1");
        }
        // The page names this file when warmup fails; a foreground `serve` has no such file.
        command.env("ACEMUSIC_SERVICE_LOG", &log);
        command.arg("serve");
        for (name, value) in options.as_object().context("Invalid launch options")? {
            if matches!(name.as_str(), "staged" | "fixed-window") {
                if value == "true" {
                    command.arg(format!("--{name}"));
                }
            } else {
                command
                    .arg(format!("--{name}"))
                    .arg(value.as_str().context("Invalid launch value")?);
            }
        }
        command
            .args(["--port", &port.to_string()])
            .stdin(Stdio::null())
            .stdout(output.try_clone()?)
            .stderr(output);
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            // Only the async-signal-safe setsid syscall is used after fork.
            unsafe {
                command.pre_exec(|| {
                    if libc::setsid() == -1 {
                        return Err(io::Error::last_os_error());
                    }
                    Ok(())
                });
            }
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x00000008 | 0x00000200); // DETACHED_PROCESS | NEW_PROCESS_GROUP
            keep_standard_handles();
        }
        command
            .spawn()
            .context("Cannot start the native acemusic service")
    }
}

/// Stop this process's own standard handles from being inherited by the service.
///
/// A Windows child inherits every inheritable handle of its parent, not only the three
/// it is given. When this client's output is a pipe, the detached service would hold the
/// pipe's write end for as long as it runs, and whoever reads the client's output (a
/// script, an agent, a shell pipeline) would never see it end.
#[cfg(windows)]
fn keep_standard_handles() {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::{HANDLE_FLAG_INHERIT, SetHandleInformation};
    for handle in [
        io::stdin().as_raw_handle(),
        io::stdout().as_raw_handle(),
        io::stderr().as_raw_handle(),
    ] {
        // No handle (a windowless parent) or a failure leaves the previous behavior.
        if !handle.is_null() {
            unsafe { SetHandleInformation(handle, HANDLE_FLAG_INHERIT, 0) };
        }
    }
}

/// Whether a local start should launch a service: none answers, or the one that answers
/// has failed. A failed service cannot recover its models without a restart, so leaving it
/// in place would hold the port forever. A benchmark inspects a failed service instead.
fn replaceable(info: Option<&Value>, profile: bool) -> bool {
    info.is_none_or(|info| !profile && info["readiness"] == "failed")
}

/// The reason for the last failed warmup, from the service log a started service writes to,
/// so the terminal shows it instead of only the log's path.
fn warmup_failure() -> Option<String> {
    let text = fs::read_to_string(log_path()).ok()?;
    text.lines()
        .rev()
        .find_map(|line| line.strip_prefix("Model warmup failed: "))
        .map(str::to_string)
}

pub fn log_path() -> PathBuf {
    env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| home().join(".config"))
        .join("acemusic/service.log")
}

/// Resolve a path as `fs::canonicalize` does, in the form people and other programs use.
///
/// On Windows `fs::canonicalize` answers with the verbatim form (`\\?\C:\songs`). It is
/// correct, but it is not what a user typed, it ends up in printed results, saved
/// settings and the model processes' arguments, and not every program accepts it.
pub fn canonical(path: impl AsRef<std::path::Path>) -> io::Result<PathBuf> {
    let resolved = fs::canonicalize(path)?;
    #[cfg(windows)]
    {
        let text = resolved.to_string_lossy();
        // Longer paths need the verbatim form to be opened at all.
        if text.len() < 248 {
            if let Some(share) = text.strip_prefix(r"\\?\UNC\") {
                return Ok(PathBuf::from(format!(r"\\{share}")));
            }
            if let Some(local) = text.strip_prefix(r"\\?\")
                && local.as_bytes().get(1) == Some(&b':')
            {
                return Ok(PathBuf::from(local));
            }
        }
    }
    Ok(resolved)
}

pub fn home() -> PathBuf {
    env::var_os("HOME")
        .or_else(|| env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

pub fn python_engine(profile: acemusic::runtime::Profile) -> Command {
    let mut command = profile.command();
    command.args(["-m", "acemusic.engine"]);
    utf8(command)
}

/// Locate the package's Python environment without starting model processes.
pub fn python_command() -> Command {
    utf8(acemusic::runtime::Profile::Flash.command())
}

fn utf8(mut command: Command) -> Command {
    // The engine protocol and every model worker are UTF-8. Without UTF-8 mode Windows gives
    // a pipe the ANSI code page (gbk, cp1252, cp1251...), and a caption or plan holding a
    // character outside it fails while a JSON line is written.
    command
        .env("PYTHONUTF8", "1")
        .env("PYTHONIOENCODING", "utf-8");
    command
}

#[cfg(test)]
mod tests {
    use super::{connection_refused, replaceable};
    use serde_json::json;
    use std::io;

    #[test]
    fn only_an_absent_or_failed_service_is_replaced() {
        assert!(replaceable(None, false));
        assert!(replaceable(None, true));
        assert!(replaceable(Some(&json!({"readiness":"failed"})), false));
        // A benchmark reports on the failed service rather than restarting it.
        assert!(!replaceable(Some(&json!({"readiness":"failed"})), true));
        for readiness in ["cold", "warming", "ready", "profiling"] {
            assert!(!replaceable(
                Some(&json!({ "readiness": readiness })),
                false
            ));
        }
    }

    #[test]
    fn shutdown_does_not_treat_network_failures_as_exit() {
        for kind in [
            io::ErrorKind::TimedOut,
            io::ErrorKind::ConnectionReset,
            io::ErrorKind::UnexpectedEof,
            io::ErrorKind::PermissionDenied,
        ] {
            let error = anyhow::Error::new(ureq::Error::Io(io::Error::from(kind)))
                .context("checking service");
            assert!(!connection_refused(&error), "{kind:?}");
        }
        for error in [
            ureq::Error::HostNotFound,
            ureq::Error::Timeout(ureq::Timeout::Global),
        ] {
            assert!(!connection_refused(&anyhow::Error::new(error)));
        }
        let refused = anyhow::Error::new(ureq::Error::Io(io::Error::from(
            io::ErrorKind::ConnectionRefused,
        )))
        .context("checking service");
        assert!(connection_refused(&refused));
    }
}
