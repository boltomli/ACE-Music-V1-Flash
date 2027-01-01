//! Supervise the model process and correlate bounded local protocol messages.
use anyhow::{Context, Result, bail};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    process::{Child, ChildStdin, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc,
    },
    time::{Duration, Instant},
};

const MAX_MESSAGE: usize = 4 * 1024 * 1024;
type Pending = Arc<Mutex<HashMap<u64, mpsc::SyncSender<Value>>>>;

#[derive(Debug)]
pub struct ExecutionError {
    pub message: String,
    pub invalid: bool,
}
impl std::fmt::Display for ExecutionError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.message)
    }
}
impl std::error::Error for ExecutionError {}

pub struct Engine {
    #[cfg(windows)]
    job: super::windows_job::JobObject,
    child: Mutex<Child>,
    input: Mutex<ChildStdin>,
    pending: Pending,
    next: AtomicU64,
    alive: Arc<AtomicBool>,
    stopped: AtomicBool,
}

impl Engine {
    pub fn spawn(
        profile: acemusic::runtime::Profile,
        arguments: &[String],
        environment: &[(String, String)],
        notify: impl Fn(Value) + Send + 'static,
    ) -> Result<Self> {
        let mut command = crate::service::python_engine(profile);
        command.envs(environment.iter().map(|(name, value)| (name, value)));
        command.env("ACEMUSIC_SUPERVISOR_PID", std::process::id().to_string());
        command
            .args(arguments)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit());
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            command.process_group(0);
        }
        let mut child = command
            .spawn()
            .context("Cannot start model executor; set ACEMUSIC_PYTHON")?;
        #[cfg(windows)]
        let job = match super::windows_job::JobObject::attach(&child) {
            Ok(job) => job,
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(error);
            }
        };
        let input = child.stdin.take().context("Missing engine stdin")?;
        #[cfg(windows)]
        {
            let mut pipe = &input;
            pipe.write_all(b"{\"version\":1,\"op\":\"supervised\"}\n")?;
            pipe.flush()?;
        }
        let output = child.stdout.take().context("Missing engine stdout")?;
        let pending: Pending = Arc::new(Mutex::new(HashMap::new()));
        let requests = pending.clone();
        let alive = Arc::new(AtomicBool::new(true));
        let reader_alive = alive.clone();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(output);
            let result: Result<()> = (|| {
                loop {
                    // take() bounds allocation even if a broken executor never writes a newline.
                    let mut line = Vec::new();
                    let count = reader
                        .by_ref()
                        .take((MAX_MESSAGE + 1) as u64)
                        .read_until(b'\n', &mut line)?;
                    if count == 0 {
                        bail!("Model executor disconnected");
                    }
                    if count > MAX_MESSAGE {
                        bail!("Model executor message exceeds 4 MiB");
                    }
                    let value: Value = serde_json::from_slice(&line)?;
                    if value["version"] != 1 {
                        bail!("Incompatible model executor protocol");
                    }
                    if let Some(id) = value["request"].as_u64() {
                        if let Some(sender) = requests.lock().unwrap().remove(&id) {
                            let _ = sender.send(value);
                        }
                    } else {
                        notify(value);
                    }
                }
            })();
            reader_alive.store(false, Ordering::Release);
            requests.lock().unwrap().clear();
            notify(json!({"kind":"disconnected", "error":result.err().map(|e| e.to_string())}));
        });
        Ok(Self {
            #[cfg(windows)]
            job,
            child: Mutex::new(child),
            input: Mutex::new(input),
            pending,
            next: AtomicU64::new(1),
            alive,
            stopped: AtomicBool::new(false),
        })
    }

    pub fn call(&self, op: &str, data: Value) -> Result<Value> {
        if !self.alive.load(Ordering::Acquire) {
            bail!("Model executor is unavailable; restart the service");
        }
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let payload = serde_json::to_vec(&json!({"version":1,"request":id,"op":op,"data":data}))?;
        if payload.len() >= MAX_MESSAGE {
            bail!("Engine request exceeds 4 MiB");
        }
        let (sender, receiver) = mpsc::sync_channel(1);
        {
            let mut pending = self.pending.lock().unwrap();
            pending.insert(id, sender);
        }
        let result = (|| {
            let mut input = self.input.lock().unwrap();
            input.write_all(&payload)?;
            input.write_all(b"\n")?;
            input.flush()?;
            drop(input);
            // Callers wait for model/media completion without a timeout. The reader drops pending senders
            // on disconnect, so a dead executor wakes callers without an arbitrary job timeout.
            let reply = receiver
                .recv()
                .context("Model executor request interrupted")?;
            if let Some(message) = reply["error"].as_str() {
                return Err(ExecutionError {
                    message: message.into(),
                    invalid: reply["error_type"] != "execution",
                }
                .into());
            }
            Ok(reply["result"].clone())
        })();
        self.pending.lock().unwrap().remove(&id);
        result
    }

    /// How the process ended, once it has.
    pub fn ended(&self) -> Option<String> {
        // Its output closes a moment before the system reports how it ended.
        let since = Instant::now();
        let status = loop {
            if let Some(status) = self.child.try_lock().ok()?.try_wait().ok()? {
                break status;
            }
            if since.elapsed() > Duration::from_secs(2) {
                return None;
            }
            std::thread::sleep(Duration::from_millis(20));
        };
        #[cfg(unix)]
        if std::os::unix::process::ExitStatusExt::signal(&status) == Some(libc::SIGKILL) {
            return Some(
                "The model program was ended by the system, usually when memory runs out".into(),
            );
        }
        Some(format!("The model program ended: {status}"))
    }

    pub fn shutdown(&self) {
        if self.stopped.swap(true, Ordering::AcqRel) {
            return;
        }
        if let Ok(mut input) = self.input.lock() {
            let _ = writeln!(input, "{{\"version\":1,\"request\":0,\"op\":\"shutdown\"}}");
            let _ = input.flush();
        }
        let mut child = self.child.lock().unwrap();
        let deadline = Instant::now() + Duration::from_secs(30);
        while Instant::now() < deadline {
            if matches!(child.try_wait(), Ok(Some(_))) {
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        // The engine and every worker inherit one dedicated Unix process group.
        // Kill any descendants even when the parent already exited unexpectedly.
        #[cfg(unix)]
        unsafe {
            libc::kill(-(child.id() as i32), libc::SIGTERM);
        }
        let _ = child.kill();
        #[cfg(windows)]
        self.job.terminate();
        let _ = child.wait();
        #[cfg(unix)]
        {
            std::thread::sleep(Duration::from_millis(200));
            unsafe {
                libc::kill(-(child.id() as i32), libc::SIGKILL);
            }
        }
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        self.shutdown();
    }
}
