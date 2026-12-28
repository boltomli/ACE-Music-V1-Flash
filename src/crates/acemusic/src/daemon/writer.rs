//! The llama.cpp process that runs a writing model of this program (`acemusic::llama`).
//!
//! It starts with the first request, answers on a port and with a key only this service knows,
//! and stops after some minutes without work, or as soon as the music models need the memory.
use acemusic::llama;
use anyhow::{Context, Result, bail, ensure};
use std::{
    collections::VecDeque,
    io::{BufRead, BufReader},
    net::TcpListener,
    path::Path,
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};

/// How long a model stays loaded without work.
const IDLE: Duration = Duration::from_secs(600);
/// The largest model from a slow disk takes minutes.
const LOADING: Duration = Duration::from_secs(600);

#[derive(Default)]
pub(super) struct Writer(Arc<Mutex<Option<Running>>>);

struct Running {
    model: String,
    address: String,
    child: Child,
    /// Ends the engine when this service ends without a word.
    #[cfg(unix)]
    watcher: Child,
    #[cfg(windows)]
    _job: super::windows_job::JobObject,
    told: Arc<Mutex<VecDeque<String>>>,
    users: usize,
    /// The music models wait for the memory: it ends with the reply that is being written.
    leaving: bool,
    used: Instant,
}

impl Drop for Running {
    fn drop(&mut self) {
        // The watcher first: it knows the engine only by its number.
        #[cfg(unix)]
        {
            let _ = self.watcher.kill();
            let _ = self.watcher.wait();
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// While this lives, the engine is not stopped.
pub(super) struct Use {
    state: Arc<Mutex<Option<Running>>>,
    pub(super) address: String,
}

impl Drop for Use {
    fn drop(&mut self) {
        let mut state = self.state.lock().unwrap();
        if let Some(running) = state.as_mut()
            && running.address == self.address
        {
            running.users -= 1;
            running.used = Instant::now();
            if running.users == 0 && running.leaving {
                *state = None;
            }
        }
    }
}

impl Writer {
    /// The address where `id` answers. Loads it when it is not loaded yet.
    pub(super) fn ready(&self, id: &str, models: &Path, stopped: impl Fn() -> bool) -> Result<Use> {
        let using = {
            let mut state = self.0.lock().unwrap();
            if let Some(running) = state.as_mut() {
                let gone = running.child.try_wait().ok().flatten().is_some();
                if gone || running.model != id {
                    ensure!(
                        gone || running.users == 0,
                        "The language model is still writing"
                    );
                    *state = None;
                }
            }
            if state.is_none() {
                *state = Some(start(id, models)?);
                self.rest_later();
            }
            let running = state.as_mut().unwrap();
            running.users += 1;
            Use {
                state: self.0.clone(),
                address: running.address.clone(),
            }
        };
        let begun = Instant::now();
        while !acemusic::language::healthy(&using.address) {
            ensure!(!stopped(), "Stopped by the user");
            {
                let mut state = self.0.lock().unwrap();
                let running = state
                    .as_mut()
                    .filter(|running| running.address == using.address)
                    .context("The language model was stopped")?;
                if let Some(status) = running.child.try_wait()? {
                    let told = reason(&running.told.lock().unwrap());
                    *state = None;
                    bail!(
                        "The language model could not be loaded: {}",
                        told.unwrap_or_else(|| status.to_string())
                    );
                }
            }
            ensure!(
                begun.elapsed() < LOADING,
                "The language model takes too long to load"
            );
            thread::sleep(Duration::from_millis(200));
        }
        Ok(using)
    }

    /// Give the memory back: now, or when the reply that is being written is finished.
    pub(super) fn make_way(&self) {
        let mut state = self.0.lock().unwrap();
        match state.as_mut() {
            Some(running) if running.users > 0 => running.leaving = true,
            _ => *state = None,
        }
    }

    /// The service is closing.
    pub(super) fn stop(&self) {
        *self.0.lock().unwrap() = None;
    }

    fn rest_later(&self) {
        let state = Arc::downgrade(&self.0);
        thread::spawn(move || {
            loop {
                thread::sleep(Duration::from_secs(20));
                let Some(state) = state.upgrade() else { return };
                let mut state = state.lock().unwrap();
                match state.as_ref() {
                    None => return,
                    Some(one) if one.users == 0 && one.used.elapsed() > IDLE => {
                        *state = None;
                        return;
                    }
                    Some(_) => {}
                }
            }
        });
    }
}

fn start(id: &str, models: &Path) -> Result<Running> {
    let engine = llama::engine().context("Install the writing model first")?;
    let model = llama::model(id)?;
    ensure!(model.present(models), "Install the writing model first");
    let port = TcpListener::bind("127.0.0.1:0")?.local_addr()?.port();
    let mut command = Command::new(engine);
    acemusic::runtime::quiet_console(&mut command);
    for (name, _) in std::env::vars_os() {
        // Settings of a llama.cpp the user runs for something else.
        if name.to_string_lossy().starts_with("LLAMA_") {
            command.env_remove(name);
        }
    }
    let context = acemusic::language::CONTEXT.to_string();
    command
        .arg("--model")
        .arg(model.path(models))
        .args(["--alias", id, "--host", "127.0.0.1"])
        .args(["--port", &port.to_string(), "--ctx-size", &context])
        // One conversation at a time. The layers that do not fit on the graphics card beside
        // the music models are left to the processor (`--fit`, on by default).
        .args(["--parallel", "1", "--cache-ram", "512"])
        .args(["--jinja", "--offline", "--no-ui"])
        .env("LLAMA_API_KEY", acemusic::language::own_key())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    let mut child = command
        .spawn()
        .context("The writing engine could not be started")?;
    let told: Arc<Mutex<VecDeque<String>>> = Arc::default();
    let (errors, keep) = (child.stderr.take(), told.clone());
    thread::spawn(move || {
        for line in errors
            .into_iter()
            .flat_map(|pipe| BufReader::new(pipe).lines())
        {
            let Ok(line) = line else { return };
            let mut keep = keep.lock().unwrap();
            keep.push_back(line);
            if keep.len() > 60 {
                keep.pop_front();
            }
        }
    });
    #[cfg(unix)]
    let watcher = {
        // Its input ends with this service, however that ends.
        let watched = Command::new("/bin/sh")
            .args(["-c", "cat >/dev/null; kill \"$0\" 2>/dev/null"])
            .arg(child.id().to_string())
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
        match watched {
            Ok(watcher) => watcher,
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(error).context("The writing engine could not be watched");
            }
        }
    };
    #[cfg(windows)]
    let _job = match super::windows_job::JobObject::attach(&child) {
        Ok(job) => job,
        Err(error) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(error);
        }
    };
    Ok(Running {
        model: id.into(),
        address: format!("http://127.0.0.1:{port}"),
        child,
        #[cfg(unix)]
        watcher,
        #[cfg(windows)]
        _job,
        told,
        users: 0,
        leaving: false,
        used: Instant::now(),
    })
}

/// The line that says why the engine ended.
fn reason(told: &VecDeque<String>) -> Option<String> {
    let wrong = |line: &&String| {
        let line = line.to_lowercase();
        line.contains("error") || line.contains("failed")
    };
    told.iter()
        .find(wrong)
        .or(told.back())
        .map(|line| line.trim().chars().take(300).collect())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn asleep() -> Child {
        Command::new("sleep").arg("60").spawn().unwrap()
    }

    #[test]
    fn the_memory_is_given_back_after_the_reply_that_is_being_written() {
        let writer = Writer::default();
        let running = |users| Running {
            model: "small".into(),
            address: "http://127.0.0.1:1".into(),
            child: asleep(),
            watcher: asleep(),
            told: Arc::default(),
            users,
            leaving: false,
            used: Instant::now(),
        };
        let reply = || Use {
            state: writer.0.clone(),
            address: "http://127.0.0.1:1".into(),
        };
        let loaded = || writer.0.lock().unwrap().is_some();

        // Two are being written: the engine ends with the second.
        *writer.0.lock().unwrap() = Some(running(2));
        let (first, second) = (reply(), reply());
        writer.make_way();
        assert!(loaded());
        drop(first);
        assert!(loaded());
        drop(second);
        assert!(!loaded());

        // Without anybody waiting for the memory it stays for the next one, and goes at once when asked.
        *writer.0.lock().unwrap() = Some(running(1));
        drop(reply());
        assert!(loaded());
        writer.make_way();
        assert!(!loaded());
    }
}
