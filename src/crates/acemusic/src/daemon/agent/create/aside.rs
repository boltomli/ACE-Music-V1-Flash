//! Work that takes long. It is done in a thread of its own, so that a tool can answer early when the
//! user writes something: the work goes on then, and the conversation is told when it is done. When
//! the user stops it, what it has begun ends too.
use super::{Desk, Done, Progress, SONGS, Sight, library};
use crate::{daemon::App, mcp::Server};
use anyhow::{Context, Result, anyhow, bail, ensure};
use serde_json::{Value, json};
use std::{
    fmt,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

/// What a model is told when the user stops something that cannot be ended. It would order the same
/// again if it took the work for ended.
const GOES_ON: &str = "Stopped by the user. What was begun is finished anyway; look with show_song or list_songs (read_project for a project) before ordering it again";
/// What is done sooner than this is waited for, whatever the user writes meanwhile.
const SOON: Duration = Duration::from_secs(3);
/// How long the end of stopped work is waited for.
const ENDING: Duration = Duration::from_secs(8);
/// A command says within this time what it has begun, unless it prepares something first.
const BEGINS: Duration = Duration::from_secs(2);
/// An error is told a moment before the song it concerns is put aside.
const SETTLED: Duration = Duration::from_secs(15);
const PAUSE: Duration = Duration::from_millis(150);
/// The longest word on what was done later, in letters.
const NEWS: usize = 2_000;

/// Who hears what became of the work.
#[derive(Default)]
enum End {
    /// The tool, which still waits.
    #[default]
    Open,
    Done(Result<Done>),
    /// The conversation, because the tool has answered already.
    Later(Box<dyn FnOnce(String) + Send>),
}

/// What a tool and its work tell each other.
#[derive(Default)]
struct Between {
    stopped: AtomicBool,
    progress: Mutex<Progress>,
    /// What became of the work when the user stopped it. It can take a while yet to end.
    halted: Mutex<Option<String>>,
    end: Mutex<End>,
}

/// The desk of work that can outlive its tool.
pub(super) struct Away {
    app: Arc<App>,
    commands: Server,
    sight: Sight,
    between: Arc<Between>,
    /// The id of the song that is being made.
    song: Mutex<Option<String>>,
    /// The name it gets as soon as it is there.
    title: Mutex<String>,
}

impl Desk for Away {
    fn app(&self) -> &Arc<App> {
        &self.app
    }
    fn talk(&self) -> &str {
        ""
    }
    fn commands(&self) -> &Server {
        &self.commands
    }
    fn sight(&self) -> Sight {
        self.sight.clone()
    }
    fn turn_to(&self, _project: &str) {}
    fn stopped(&self) -> bool {
        self.between.stopped.load(Ordering::Acquire)
    }
    fn progress(&self, progress: Progress) {
        *self.between.progress.lock().unwrap() = progress;
    }
    // What costs money is asked before the work begins.
    fn agreed(&self, _question: Value) -> Result<bool> {
        Ok(false)
    }
    fn waiting(&self) -> bool {
        false
    }
    fn later(&self) -> Box<dyn FnOnce(String) + Send> {
        Box::new(drop)
    }
    fn leave(&self, _model: Value) {}
}

/// What the user did on the page to a song while it was made. That is no failure, and they know it.
#[derive(Debug)]
struct ByUser(String);

impl fmt::Display for ByUser {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        out.write_str(&self.0)
    }
}

impl std::error::Error for ByUser {}

/// Do `work` for the tool `name`. The answer is what comes of it, or that it goes on.
pub(super) fn aside(
    desk: &dyn Desk,
    name: &str,
    work: impl FnOnce(&Away) -> Result<Done> + Send + 'static,
) -> Result<Done> {
    let between = Arc::new(Between::default());
    let away = Arc::new(Away {
        app: desk.app().clone(),
        commands: desk.commands().clone(),
        sight: desk.sight(),
        between: between.clone(),
        song: Mutex::default(),
        title: Mutex::default(),
    });
    let (there, tool) = (away.clone(), name.to_owned());
    let worker = thread::spawn(move || {
        let done = work(&there);
        there.between.over(&tool, done);
    });
    between.waited(desk, name, &worker, || away.early(name))
}

fn by_user(error: anyhow::Error) -> Result<Done> {
    let ByUser(told) = error.downcast()?;
    Ok(Done {
        told: json!(told),
        ..Done::default()
    })
}

impl Between {
    /// The work has ended. Whoever waits is told, or else the conversation.
    fn over(&self, name: &str, done: Result<Done>) {
        let mut end = self.end.lock().unwrap();
        match std::mem::take(&mut *end) {
            End::Later(later) => {
                drop(end);
                if let Some(news) = news(name, &done) {
                    later(news);
                }
            }
            _ => *end = End::Done(done),
        }
    }

    /// The answer of the tool: what came of the work, or `early` when the user writes something.
    fn waited(
        &self,
        desk: &dyn Desk,
        name: &str,
        worker: &thread::JoinHandle<()>,
        early: impl Fn() -> Done,
    ) -> Result<Done> {
        let since = Instant::now();
        let mut stopped: Option<Instant> = None;
        let mut told = Progress::default();
        loop {
            let gone = worker.is_finished();
            {
                let mut end = self.end.lock().unwrap();
                if let End::Done(done) = std::mem::take(&mut *end) {
                    return done.or_else(by_user);
                }
                ensure!(!gone, "{name} broke off. The log of the service says why");
                if !desk.stopped() && desk.waiting() && since.elapsed() > SOON {
                    *end = End::Later(desk.later());
                    return Ok(early());
                }
            }
            if desk.stopped() {
                self.stopped.store(true, Ordering::Release);
                if let Some(told) = self.halted.lock().unwrap().take() {
                    bail!(told);
                }
                let since = stopped.get_or_insert_with(Instant::now);
                ensure!(since.elapsed() < ENDING, GOES_ON);
            }
            let progress = self.progress.lock().unwrap().clone();
            if progress != told {
                told = progress.clone();
                desk.progress(progress);
            }
            thread::sleep(PAUSE);
        }
    }
}

impl Away {
    /// The song that is being made, if it is one.
    fn song(&self) -> Option<String> {
        self.song.lock().unwrap().clone()
    }

    /// Name the next song.
    pub(super) fn title(&self, title: &str) {
        *self.title.lock().unwrap() = title.split_whitespace().collect::<Vec<_>>().join(" ");
    }

    /// Give the song its name, once. It has one of its own if this fails.
    fn name(&self, id: &str) -> Option<String> {
        let title = std::mem::take(&mut *self.title.lock().unwrap());
        if title.is_empty() {
            return None;
        }
        let given = json!({"song": id, "title": title});
        let named = self.commands.call("rename_song", &given);
        named
            .inspect_err(|error| eprintln!("A song keeps the name it had: {error:#}"))
            .ok()
            .map(|_| title)
    }

    /// The answer of a tool whose work goes on.
    fn early(&self, name: &str) -> Done {
        const NEXT: &str = "You are told when it is there";
        match self.song().and_then(|id| library::job(&self.app, &id)) {
            Some(job) => Done {
                told: json!({"id": library::brief(&job.id), "title": library::title(&job),
                    "next": format!("It is still being made and will be in the library. Do not order it again. {NEXT}. Only the user can stop it, in the library")}),
                card: library::card(&job),
                picture: None,
            },
            None => Done {
                told: json!(format!(
                    "{name} goes on by itself. Do not call it again for this. {NEXT}"
                )),
                ..Done::default()
            },
        }
    }

    /// Run a command of this program to its end.
    pub(super) fn run(&self, name: &str, given: &Value) -> Result<Value> {
        if name == "continue_song" {
            *self.song.lock().unwrap() = given["song"].as_str().map(str::to_owned);
        }
        let mut reply = self.commands.call(name, given)?;
        while reply["status"] == "working" {
            let work = reply["work"].as_str().context("No work")?.to_owned();
            self.look(&work);
            if self.stopped() {
                bail!(self.halt(name, given, &work));
            }
            let said = reply["progress"].as_str().unwrap_or_default();
            self.progress(self.come(said));
            reply = self
                .commands
                .wait(&work, Duration::from_millis(500))
                .map_err(|error| {
                    // It can have begun and failed since the last look.
                    self.look(&work);
                    self.failed(error)
                })?;
        }
        let mut done = match reply["status"].as_str() {
            Some("done") => reply["result"].take(),
            _ => reply,
        };
        // It was finished before anybody looked.
        if let Some(title) = done["id"].as_str().and_then(|id| self.name(id)) {
            done["title"] = json!(title);
        }
        Ok(done)
    }

    /// Find the song that a command has begun, by the command's own words.
    fn look(&self, work: &str) {
        let mut song = self.song.lock().unwrap();
        if song.is_none()
            && let Some(brief) = self.commands.begun(work)
            && let Ok(all) = library::jobs(&self.app)
        {
            let mut ids = all.into_iter().map(|job| job.id);
            *song = ids.find(|id| id.starts_with(&brief));
            if let Some(id) = song.clone() {
                drop(song);
                self.name(&id);
            }
        }
    }

    /// How far a command has come, from the song it makes or what it printed last.
    fn come(&self, said: &str) -> Progress {
        let Some(job) = self.song().and_then(|id| library::job(&self.app, &id)) else {
            return printed(said);
        };
        let aim = job.options["duration"].as_f64().filter(|aim| *aim > 0.0);
        let (done, total) = aim.map_or((0, 0), |aim| part(job.samples as f64 / 48000.0 / aim));
        Progress {
            text: library::title(&job),
            done,
            total,
        }
    }

    /// The user stopped this. End what the command has begun, say what became of it, and stay until
    /// the command has ended. What is made online goes on, because it can be paid for already.
    fn halt(&self, name: &str, given: &Value, work: &str) -> String {
        let (sings, draws) = (SONGS.contains(&name), name == "draw_artwork");
        let closing = self.app.closing.load(Ordering::Acquire);
        let mut ends = !closing && (sings || draws && given["paid"] != true);
        let since = Instant::now();
        let mut told = (!ends).then(|| GOES_ON.to_owned());
        loop {
            self.between.halted.lock().unwrap().clone_from(&told);
            let reply = self.commands.wait(work, PAUSE).unwrap_or_default();
            if reply["status"] != "working" {
                return told.unwrap_or_else(|| {
                    "Stopped by the user, but it had ended already. show_song tells what is there"
                        .into()
                });
            }
            if !ends {
                continue;
            }
            self.look(work);
            if let Some(id) = self.song() {
                let brief = library::brief(&id);
                if self.app.songs_online() {
                    told = Some(format!(
                        "Stopped by the user. The song {brief} is made online and goes on, as it may be paid for already. Do not order it again: show_song tells how far it is"
                    ));
                    ends = false;
                } else if self.pause(&id) {
                    told = Some(format!(
                        "Stopped by the user. The song {brief} is paused and makes room for another. continue_song goes on with it if they want it after all"
                    ));
                }
            } else if draws && reply["progress"] != "" {
                let song = given["song"].as_str().unwrap_or_default();
                self.app.pictures.forget(song);
                told = Some("Stopped by the user. No more of these are made; those that were finished stay with the song".into());
                ends = false;
            } else if since.elapsed() > BEGINS {
                self.commands.end(work);
                told = Some("Stopped by the user before it was begun. Nothing was made".into());
                ends = false;
            }
        }
    }

    /// Put a song aside. One that waits for its turn can only be paused when that comes; false when
    /// it is not known yet whether this works.
    fn pause(&self, id: &str) -> bool {
        let Some(job) = library::job(&self.app, id) else {
            return false;
        };
        match &*job.status {
            "queued" if !job.reserved => true,
            "queued" | "dispatching" | "running" => {
                self.app.control(id, "pause", json!({})).is_ok()
            }
            status => status == "pausing",
        }
    }

    /// Why a song was not finished. One that was begun is not to be made again: online it can be
    /// paid for already.
    fn failed(&self, error: anyhow::Error) -> anyhow::Error {
        let Some(id) = self.song() else {
            if error.to_string() == "The drawing was cancelled" {
                return ByUser(
                    "The user ended the drawing. What was finished stays with the song".into(),
                )
                .into();
            }
            return error;
        };
        let brief = library::brief(&id);
        // The command says this of a song that was ended by hand.
        let halted = format!("{error:#}").starts_with(&format!("Song {brief} was "));
        let paid = if self.app.songs_online() {
            " It may be paid for already."
        } else {
            ""
        };
        let since = Instant::now();
        while let Some(job) = library::job(&self.app, &id) {
            match job.public_status() {
                "paused" if halted => {
                    return ByUser(format!(
                        "The user paused the song {brief}. continue_song goes on with it when they ask for that"
                    ))
                    .into();
                }
                "stopped" if halted => {
                    return ByUser(format!(
                        "The user ended the song {brief}. What was made of it is in the library"
                    ))
                    .into();
                }
                "paused" => {
                    return anyhow!(
                        "{error:#}. The song is paused.{paid} Do not order it again: continue_song with {brief} goes on with it"
                    );
                }
                "queued" | "running" if since.elapsed() > SETTLED => {
                    return anyhow!(
                        "{error:#}. The song {brief} is still being made: look with show_song before you order it again"
                    );
                }
                "queued" | "running" => thread::sleep(PAUSE),
                _ => break,
            }
        }
        error
    }
}

/// A part of a whole, in thousandths.
fn part(done: f64) -> (u64, u64) {
    (((done * 1000.0) as u64).min(1000), 1000)
}

/// How far a command has come by what it printed last.
fn printed(said: &str) -> Progress {
    let percent = || {
        let number = said.strip_suffix('%')?.rsplit(' ').next()?;
        number.parse::<f64>().ok()
    };
    // A drawing tells its state as JSON.
    let counted: Value = serde_json::from_str(said).unwrap_or_default();
    let (done, total) = match (&counted["done"], counted["total"].as_u64(), percent()) {
        (done, Some(total), _) => (done.as_u64().unwrap_or(0), total),
        (_, _, Some(percent)) => part(percent / 100.0),
        _ => (0, 0),
    };
    let text = if counted.is_object() || total > 0 {
        String::new()
    } else {
        said.to_owned()
    };
    Progress { text, done, total }
}

/// What a conversation is told when work has ended after its tool answered.
fn news(name: &str, done: &Result<Done>) -> Option<String> {
    let done = match done {
        Ok(done) => done,
        Err(error) if error.is::<ByUser>() => return None,
        Err(error) => return Some(format!("{name} did not come to its end: {error:#}")),
    };
    let called = |of: &Value, id: &str| {
        let text = |name: &str| of[name].as_str().unwrap_or_default().to_owned();
        format!("“{}” ({})", text("title"), library::brief(&text(id)))
    };
    let song = &done.card["songs"][0];
    if song.is_object() {
        let seconds = song["seconds"].as_f64().unwrap_or_default();
        return Some(format!(
            "The song {} is there now, {seconds} s long",
            called(song, "id")
        ));
    }
    for kind in ["pictures", "clips"] {
        let drawn = &done.card[kind];
        if let Some(names) = drawn["names"].as_array() {
            let names: Vec<&str> = names.iter().filter_map(Value::as_str).collect();
            return Some(format!(
                "The {kind} for {} are there now: {}",
                called(drawn, "song"),
                names.join(", ")
            ));
        }
    }
    Some(library::short(
        &format!("{name} is done: {}", done.told),
        NEWS,
    ))
}

#[cfg(test)]
mod tests {
    use super::super::super::testing::Table;
    use super::*;
    use std::sync::mpsc;

    /// The answer of a tool that does this work.
    fn answer(
        desk: &Table,
        work: impl FnOnce(&Between) -> Result<Done> + Send + 'static,
    ) -> (Result<Value>, thread::JoinHandle<()>) {
        let between = Arc::new(Between::default());
        let there = between.clone();
        let worker = thread::spawn(move || {
            let done = work(&there);
            there.over("draw_artwork", done);
        });
        let early = || made("It goes on").unwrap();
        let done = between.waited(desk, "draw_artwork", &worker, early);
        (done.map(|done| done.told), worker)
    }

    fn made(told: &str) -> Result<Done> {
        Ok(Done {
            told: json!(told),
            ..Done::default()
        })
    }

    #[test]
    fn who_writes_while_work_goes_on_is_answered_and_told_when_it_is_done() {
        let desk = Table {
            writes: true,
            ..Table::default()
        };
        // What takes no time is waited for all the same.
        assert_eq!(answer(&desk, |_| made("there")).0.unwrap(), "there");
        assert!(desk.heard.lock().unwrap().is_empty());

        let (go, went) = mpsc::channel();
        let (told, worker) = answer(&desk, move |_| {
            went.recv()?;
            made("there")
        });
        assert_eq!(told.unwrap(), "It goes on");
        assert!(desk.heard.lock().unwrap().is_empty());
        go.send(()).unwrap();
        worker.join().unwrap();
        let heard = desk.heard.lock().unwrap();
        assert_eq!(*heard, [r#"draw_artwork is done: "there""#]);
    }

    #[test]
    fn a_stop_reaches_the_work_and_is_answered_before_the_work_has_ended() {
        let desk = Table {
            stops: true,
            ..Table::default()
        };
        let (go, went) = mpsc::channel::<()>();
        let (told, worker) = answer(&desk, move |between| {
            while !between.stopped.load(Ordering::Acquire) {
                thread::yield_now();
            }
            *between.halted.lock().unwrap() = Some("It is paused".into());
            let _ = went.recv();
            made("too late")
        });
        assert_eq!(told.unwrap_err().to_string(), "It is paused");
        drop(go);
        worker.join().unwrap();
    }

    #[test]
    fn work_that_breaks_off_is_not_waited_for_without_end() {
        let (told, _) = answer(&Table::default(), |_| panic!("on purpose"));
        let told = told.unwrap_err().to_string();
        assert!(told.starts_with("draw_artwork broke off"), "{told}");
    }

    #[test]
    fn what_a_command_prints_becomes_a_measure_of_how_far_it_is() {
        for (said, text, done, total) in [
            ("Drawing: 40%", "", 400, 1000),
            (r#"{"status":"drawing","done":1,"total":4}"#, "", 1, 4),
            ("Reading the song", "Reading the song", 0, 0),
            ("", "", 0, 0),
        ] {
            let text = text.to_owned();
            assert_eq!(printed(said), Progress { text, done, total }, "{said}");
        }
    }

    #[test]
    fn a_conversation_is_told_what_became_of_work_that_went_on() {
        let song = Done {
            card: json!({"songs": [{"id": "0123456789", "title": "Rain", "seconds": 154.0}]}),
            ..Done::default()
        };
        assert_eq!(
            news("make_song", &Ok(song)).unwrap(),
            "The song “Rain” (01234567) is there now, 154 s long"
        );
        let drawn = Done {
            card: json!({"clips": {"song": "0123456789", "title": "Rain", "names": ["a.mp4", "b.mp4"]}}),
            ..Done::default()
        };
        assert_eq!(
            news("draw_artwork", &Ok(drawn)).unwrap(),
            "The clips for “Rain” (01234567) are there now: a.mp4, b.mp4"
        );
        let split = Done {
            told: json!({"title": "Rain", "stems": ["vocals"]}),
            ..Done::default()
        };
        assert_eq!(
            news("separate_song", &Ok(split)).unwrap(),
            r#"separate_song is done: {"title":"Rain","stems":["vocals"]}"#
        );
        assert_eq!(
            news("make_song", &Err(anyhow!("No room"))).unwrap(),
            "make_song did not come to its end: No room"
        );
        // They ended it themselves, and need no word about it.
        assert!(news("make_song", &Err(ByUser(String::new()).into())).is_none());
    }
}
