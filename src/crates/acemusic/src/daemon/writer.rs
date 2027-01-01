//! The llama.cpp process that runs a writing model of this program (`acemusic::llama`).
//!
//! It starts with the first request, answers on a port and with a key only this service knows,
//! and stops after some minutes without work, or as soon as the music models need the memory.
//! They wait for the reply that is being written, but not for long; who asked for it asks again.
//! While they work on a card that has no room left, it writes on the processor.
//! A graphics driver can crash it at the start; it is then started again with less of the driver.
use acemusic::llama;
use anyhow::{Context, Result, bail, ensure};
use std::{
    collections::VecDeque,
    net::TcpListener,
    path::Path,
    process::{Child, Command, ExitStatus, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

/// How long a model stays loaded without work.
const IDLE: Duration = Duration::from_secs(600);
/// The largest model from a slow disk takes minutes.
const LOADING: Duration = Duration::from_secs(600);
/// How long the music models wait for a reply that is being written.
const PATIENCE: Duration = Duration::from_secs(60);

/// How much of the graphics card's Vulkan driver the engine uses.
#[derive(Clone, Copy, Default, PartialEq, Debug)]
enum Graphics {
    #[default]
    Full,
    /// Without the matrix extensions, which some drivers crash on.
    Plain,
    /// The processor alone.
    Off,
}

#[derive(Default)]
pub(super) struct Writer {
    running: Arc<Mutex<Option<Running>>>,
    /// What the engine starts with on this computer. Tried anew by the next service: the driver
    /// may have been updated.
    graphics: Mutex<Graphics>,
}

struct Running {
    model: String,
    address: String,
    engine: Engine,
    users: usize,
    /// The music models wait for the memory since then: it ends with the reply that is being
    /// written, or after `PATIENCE`.
    leaving: Option<Instant>,
    /// It leaves the graphics card alone.
    aside: bool,
    /// It was ended in the middle of a reply.
    taken: Arc<AtomicBool>,
    loaded: bool,
    used: Instant,
}

impl Running {
    /// Whether it can stay beside the music models.
    fn harmless(&self) -> bool {
        self.aside || self.engine.graphics == Graphics::Off
    }
}

struct Engine {
    child: Child,
    graphics: Graphics,
    /// Ends the engine when this service ends without a word.
    #[cfg(unix)]
    watcher: Child,
    #[cfg(windows)]
    _job: super::windows_job::JobObject,
    told: Arc<Mutex<VecDeque<String>>>,
}

impl Drop for Engine {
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
    taken: Arc<AtomicBool>,
}

impl Use {
    /// Whether the music models took the memory before the reply was finished.
    pub(super) fn taken(&self) -> bool {
        self.taken.load(Ordering::Acquire)
    }
}

impl Drop for Use {
    fn drop(&mut self) {
        let mut state = self.state.lock().unwrap();
        if let Some(running) = state.as_mut()
            && running.address == self.address
        {
            running.users -= 1;
            running.used = Instant::now();
            if running.users == 0 && running.leaving.is_some() {
                *state = None;
            }
        }
    }
}

impl Writer {
    /// The address where `id` answers. Loads it when it is not loaded yet, without the graphics
    /// card while that is `taken` by other work.
    pub(super) fn ready(
        &self,
        id: &str,
        models: &Path,
        taken: impl Fn() -> bool,
        stopped: impl Fn() -> bool,
    ) -> Result<Use> {
        loop {
            // Ended while it was loading: the music models came first.
            if let Some(using) = self.load(id, models, &taken, &stopped)? {
                return Ok(using);
            }
        }
    }

    fn load(
        &self,
        id: &str,
        models: &Path,
        taken: &impl Fn() -> bool,
        stopped: &impl Fn() -> bool,
    ) -> Result<Option<Use>> {
        let using = loop {
            ensure!(!stopped(), "Stopped by the user");
            let mut state = self.running.lock().unwrap();
            if state
                .as_ref()
                .is_some_and(|one| one.users > 0 && one.leaving.is_some())
            {
                // Somebody waits for it to end; one more reply would keep them waiting.
                drop(state);
                thread::sleep(Duration::from_millis(200));
                continue;
            }
            // Read under the lock: `gone` is asked after its caller began to take the card.
            let aside = taken();
            if let Some(running) = state.as_mut() {
                let gone = running.engine.child.try_wait().ok().flatten().is_some();
                let slow = running.aside && !aside && running.users == 0;
                if gone || slow || running.model != id {
                    ensure!(
                        gone || running.users == 0,
                        "The language model is still writing"
                    );
                    *state = None;
                }
            }
            if state.is_none() {
                let port = TcpListener::bind("127.0.0.1:0")?.local_addr()?.port();
                *state = Some(Running {
                    model: id.into(),
                    address: format!("http://127.0.0.1:{port}"),
                    engine: start(id, models, port, *self.graphics.lock().unwrap(), aside)?,
                    users: 0,
                    leaving: None,
                    aside,
                    taken: Arc::default(),
                    loaded: false,
                    used: Instant::now(),
                });
                self.rest_later();
            }
            let running = state.as_mut().unwrap();
            running.users += 1;
            break Use {
                state: self.running.clone(),
                address: running.address.clone(),
                taken: running.taken.clone(),
            };
        };
        let begun = Instant::now();
        while !acemusic::language::healthy(&using.address) {
            ensure!(!stopped(), "Stopped by the user");
            {
                let mut state = self.running.lock().unwrap();
                let Some(running) = state
                    .as_mut()
                    .filter(|running| running.address == using.address)
                else {
                    ensure!(using.taken(), "The language model was stopped");
                    return Ok(None);
                };
                if let Some(status) = running.engine.child.try_wait()?
                    && let Err(error) = self.again(running, status, models)
                {
                    *state = None;
                    bail!("The language model could not be loaded: {error:#}");
                }
            }
            ensure!(
                begun.elapsed() < LOADING,
                "The language model takes too long to load"
            );
            thread::sleep(Duration::from_millis(200));
        }
        if let Some(running) = self.running.lock().unwrap().as_mut()
            && running.address == using.address
        {
            running.loaded = true;
        }
        Ok(Some(using))
    }

    /// The engine ended before it could write. After a crash it is started once more with less of
    /// the graphics driver; those who wait for it keep its address.
    fn again(&self, running: &mut Running, status: ExitStatus, models: &Path) -> Result<()> {
        let told = std::mem::take(&mut *running.engine.told.lock().unwrap());
        eprintln!("The writing engine ended at its start: {status}");
        for line in told.iter().skip(told.len().saturating_sub(12)) {
            eprintln!("  {line}");
        }
        let mut graphics = self.graphics.lock().unwrap();
        let less = match *graphics {
            _ if !crashed(status) || !llama::uses_vulkan() => None,
            Graphics::Full => Some(Graphics::Plain),
            Graphics::Plain if llama::own_engine() => None,
            Graphics::Plain => Some(Graphics::Off),
            Graphics::Off => None,
        };
        let Some(less) = less else {
            // Something else is wrong: the next attempt begins with the graphics card.
            *graphics = Graphics::Full;
            bail!(reason(&told).unwrap_or_else(|| format!("the engine ended with {status}")));
        };
        *graphics = less;
        eprintln!(
            "Starting it again {}",
            match less {
                Graphics::Off => "on the processor",
                _ => "without the matrix extensions of the graphics driver",
            }
        );
        let port = running.address.rsplit(':').next().unwrap_or_default();
        running.engine = start(&running.model, models, port.parse()?, less, running.aside)?;
        Ok(())
    }

    /// Give the memory back: now, or when the reply that is being written is finished.
    pub(super) fn make_way(&self) {
        let mut state = self.running.lock().unwrap();
        match state.as_mut() {
            Some(running) if running.users > 0 => {
                running.leaving.get_or_insert_with(Instant::now);
            }
            _ => *state = None,
        }
    }

    /// Whether the graphics card is free of it. Asked again and again after `make_way`: a reply
    /// that takes too long, or with `now` any, is broken off.
    pub(super) fn gone(&self, now: bool) -> bool {
        let mut state = self.running.lock().unwrap();
        let Some(running) = state.as_mut().filter(|running| !running.harmless()) else {
            return true;
        };
        let waited = running
            .leaving
            .is_some_and(|since| since.elapsed() > PATIENCE);
        // While it loads there is no reply to wait for.
        if running.users > 0 && running.loaded && !now && !waited {
            return false;
        }
        running.taken.store(true, Ordering::Release);
        *state = None;
        true
    }

    /// The service is closing.
    pub(super) fn stop(&self) {
        *self.running.lock().unwrap() = None;
    }

    fn rest_later(&self) {
        let state = Arc::downgrade(&self.running);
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

fn start(id: &str, models: &Path, port: u16, graphics: Graphics, aside: bool) -> Result<Engine> {
    let engine = match graphics {
        Graphics::Off => llama::engine_without_vulkan()?,
        _ => llama::engine().context("Install the writing model first")?,
    };
    let model = llama::model(id)?;
    ensure!(model.present(models), "Install the writing model first");
    let mut command = Command::new(engine);
    acemusic::runtime::quiet_console(&mut command);
    for (name, _) in std::env::vars_os() {
        // Settings of a llama.cpp the user runs for something else.
        if name.to_string_lossy().starts_with("LLAMA_") {
            command.env_remove(name);
        }
    }
    if graphics == Graphics::Plain {
        command
            .env("GGML_VK_DISABLE_COOPMAT", "1")
            .env("GGML_VK_DISABLE_COOPMAT2", "1");
    }
    if aside {
        command.args(["--device", "none"]);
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
        for line in errors.into_iter().flat_map(acemusic::runtime::lines) {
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
    Ok(Engine {
        child,
        graphics,
        #[cfg(unix)]
        watcher,
        #[cfg(windows)]
        _job,
        told,
    })
}

/// Whether the program broke, rather than ended with an error it could tell.
#[cfg(unix)]
fn crashed(status: ExitStatus) -> bool {
    use std::os::unix::process::ExitStatusExt;
    const BROKEN: [i32; 5] = [
        libc::SIGSEGV,
        libc::SIGABRT,
        libc::SIGBUS,
        libc::SIGILL,
        libc::SIGFPE,
    ];
    status
        .signal()
        .is_some_and(|signal| BROKEN.contains(&signal))
}

/// Windows ends a broken program with the exception as its code (0xC0000005), `abort` with 3.
#[cfg(windows)]
fn crashed(status: ExitStatus) -> bool {
    status
        .code()
        .is_some_and(|code| code == 3 || code.cast_unsigned() >= 0xC000_0000)
}

/// The line that says why the engine ended, when it told.
fn reason(told: &VecDeque<String>) -> Option<String> {
    told.iter()
        .find(|line| {
            let line = line.to_lowercase();
            line.contains("error") || line.contains("failed")
        })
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
            engine: Engine {
                child: asleep(),
                graphics: Graphics::Full,
                watcher: asleep(),
                told: Arc::default(),
            },
            users,
            leaving: None,
            aside: false,
            taken: Arc::default(),
            loaded: true,
            used: Instant::now(),
        };
        let reply = || {
            let state = writer.running.lock().unwrap();
            Use {
                state: writer.running.clone(),
                address: "http://127.0.0.1:1".into(),
                taken: state.as_ref().unwrap().taken.clone(),
            }
        };
        let loaded = || writer.running.lock().unwrap().is_some();

        // Two are being written: the engine ends with the second.
        *writer.running.lock().unwrap() = Some(running(2));
        let (first, second) = (reply(), reply());
        writer.make_way();
        assert!(loaded());
        drop(first);
        assert!(loaded());
        drop(second);
        assert!(!loaded());

        // Without anybody waiting for the memory it stays for the next one, and goes at once when asked.
        *writer.running.lock().unwrap() = Some(running(1));
        drop(reply());
        assert!(loaded());
        writer.make_way();
        assert!(!loaded());
        assert!(writer.gone(false));

        // A reply is waited for, but not for ever; then the one who asked learns why it ended.
        *writer.running.lock().unwrap() = Some(running(1));
        let long = reply();
        writer.make_way();
        assert!(!writer.gone(false));
        assert!(!long.taken());
        writer.running.lock().unwrap().as_mut().unwrap().leaving =
            Instant::now().checked_sub(PATIENCE + Duration::from_secs(1));
        assert!(writer.gone(false));
        assert!(long.taken() && !loaded());
        drop(long);

        // One that is still loading has nothing to finish.
        *writer.running.lock().unwrap() = Some(Running {
            loaded: false,
            ..running(1)
        });
        assert!(writer.gone(false));
        assert!(!loaded());

        // On the processor it is in nobody's way.
        *writer.running.lock().unwrap() = Some(Running {
            aside: true,
            ..running(1)
        });
        assert!(writer.gone(true));
        assert!(loaded());
    }
}
