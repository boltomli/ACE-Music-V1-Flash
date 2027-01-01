//! `/api/language/providers`: the providers of online language models in Settings, and pi, which
//! speaks with them.
use super::{App, pi};
use acemusic::{fetch::Progress, language_providers};
use anyhow::{Context, Result, anyhow, bail, ensure};
use serde_json::{Value, json};
use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
};

/// The installation of pi, of which there is one at a time. One that was stopped is not shown any
/// more, although it may wait for an answer a little longer.
struct Job {
    running: bool,
    done: u64,
    total: u64,
    error: Option<String>,
    cancel: Arc<AtomicBool>,
    work: Option<thread::JoinHandle<()>>,
}

impl Job {
    fn stop(&self) {
        self.cancel.store(true, Ordering::Release);
    }

    fn stopped(&self) -> bool {
        self.cancel.load(Ordering::Acquire)
    }
}

static JOB: Mutex<Option<Job>> = Mutex::new(None);

fn none_runs(job: Option<&Job>) -> Result<()> {
    ensure!(
        !job.is_some_and(|job| job.running && !job.stopped()),
        "pi is already being downloaded"
    );
    Ok(())
}

/// `GET /api/language/providers`
pub(super) fn overview(_app: &App) -> Result<Value> {
    let (catalogue, starting) = pi::catalogue_so_far();
    let mut all = language_providers::overview(&catalogue);
    all["pi"] = acemusic::pi::card();
    all["pi"]["starting"] = json!(starting);
    all["pi"]["error"] = json!(pi::failure());
    all["pi"]["job"] = card();
    Ok(all)
}

/// What the page shows of the installation; null for none.
fn card() -> Value {
    let job = JOB.lock().unwrap();
    json!(job.as_ref().filter(|job| !job.stopped()).map(|job| {
        json!({"running": job.running, "done": job.done, "total": job.total, "error": job.error})
    }))
}

fn install() -> Result<()> {
    begin(|cancel, progress| {
        acemusic::pi::install(cancel, progress)?;
        // The one before it may still run, and its folder can go only after that.
        pi::changed();
        acemusic::pi::remove_older();
        Ok(())
    })
}

/// Let `bring` do its work in the background.
fn begin(
    bring: impl FnOnce(&AtomicBool, &mut dyn FnMut(&Progress)) -> Result<()> + Send + 'static,
) -> Result<()> {
    let mut job = JOB.lock().unwrap();
    none_runs(job.as_ref())?;
    let cancel = Arc::new(AtomicBool::new(false));
    let mine = cancel.clone();
    let before = job.take().and_then(|job| job.work);
    let work = thread::spawn(move || {
        // One that was stopped has the same files open until it has ended.
        if let Some(before) = before {
            let _ = before.join();
        }
        let with = |act: &dyn Fn(&mut Job)| {
            let mut job = JOB.lock().unwrap();
            // Another may have taken the place of this one.
            if let Some(job) = job.as_mut().filter(|job| Arc::ptr_eq(&job.cancel, &mine)) {
                act(job);
            }
        };
        let done = bring(&mine, &mut |step| {
            with(&|job| (job.done, job.total) = (step.bytes_done, step.bytes));
        });
        with(&|job| {
            job.running = false;
            job.error = done.as_ref().err().map(|error| format!("{error:#}"));
        });
    });
    *job = Some(Job {
        running: true,
        done: 0,
        total: 0,
        error: None,
        cancel,
        work: Some(work),
    });
    Ok(())
}

fn uninstall(remove: impl Fn() -> Result<()>) -> Result<()> {
    none_runs(JOB.lock().unwrap().as_ref())?;
    let mut gone = Ok(());
    // A page that looks at its models meanwhile may have started it again.
    for _ in 0..3 {
        pi::changed();
        gone = remove();
        if gone.is_ok() {
            break;
        }
    }
    pi::changed();
    // What the last installation came to is of no interest now.
    if let Some(job) = JOB.lock().unwrap().as_ref() {
        job.stop();
    }
    gone
}

/// `POST /api/language/providers`. `gone` says whether nobody waits for the answer any more.
pub(super) fn configure(app: &Arc<App>, data: &Value, gone: impl Fn() -> bool) -> Result<Value> {
    let mut more = None;
    if data["install"] == true {
        install()?;
    } else if data["stop"] == true {
        if let Some(job) = JOB.lock().unwrap().as_ref() {
            job.stop();
        }
    } else if data["uninstall"] == true {
        uninstall(acemusic::pi::remove)?;
    } else if data["retry"] == true {
        // After a failure pi is not started for a while; this is somebody who has seen why.
        pi::changed();
    } else if data["save"].is_object() {
        more = Some(("saved", json!(language_providers::save(&data["save"])?)));
    } else if let Some(id) = data["remove"].as_str() {
        language_providers::remove(id)?;
    } else if let Some(id) = data["find"].as_str() {
        more = Some(("found", json!(language_providers::find(id)?)));
    } else if let Some(id) = data["test"]["id"].as_str() {
        let model = data["test"]["model"].as_str().context("Choose a model")?;
        let stopped = || app.closing.load(Ordering::Acquire) || gone();
        let (said, took) = pi::try_out(id, model, stopped)
            .map_err(|error| anyhow!(language_providers::without_keys(&format!("{error:#}"))))?;
        let seconds = (took.as_secs_f64() * 10.0).round() / 10.0;
        more = Some(("tested", json!({"seconds": seconds, "said": said})));
    } else {
        bail!("Choose a provider");
    }
    let mut all = overview(app)?;
    if let Some((name, value)) = more {
        all[name] = value;
    }
    Ok(all)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::Cell, sync::mpsc, time::Duration};

    /// There is one installation in the whole program, so one test does it all, without any pi.
    #[test]
    fn an_installation_can_be_stopped_and_begun_again() {
        let busy = "pi is already being downloaded";
        let (news, heard) = mpsc::channel();
        // One that is told when it may end, however long ago it was stopped: it waits for an answer.
        let slow = |name: &'static str, end: Result<()>| {
            let (news, (go, may)) = (news.clone(), mpsc::channel::<()>());
            begin(move |cancel, progress| {
                let mut step = Progress::default();
                (step.bytes_done, step.bytes) = (1, 4);
                progress(&step);
                news.send((name, "began", cancel.load(Ordering::Acquire)))
                    .unwrap();
                let _ = may.recv();
                step.bytes_done = 3;
                progress(&step);
                news.send((name, "ended", cancel.load(Ordering::Acquire)))
                    .unwrap();
                end
            })
            .map(|()| go)
        };
        let next = || heard.recv_timeout(Duration::from_secs(20)).unwrap();
        let stop = || JOB.lock().unwrap().as_ref().unwrap().stop();
        let removed = Cell::new(0);
        let remove = || {
            removed.set(removed.get() + 1);
            Ok(())
        };
        let ended = || {
            for _ in 0..1000 {
                if card()["running"] != true {
                    return card();
                }
                thread::sleep(Duration::from_millis(10));
            }
            panic!("the installation never ends");
        };
        assert_eq!(card(), Value::Null);

        let first = slow("first", Ok(())).unwrap();
        assert_eq!(next(), ("first", "began", false));
        assert_eq!(
            card(),
            json!({"running": true, "done": 1, "total": 4, "error": null})
        );
        assert_eq!(slow("no", Ok(())).unwrap_err().to_string(), busy);
        assert_eq!(uninstall(remove).unwrap_err().to_string(), busy);
        assert_eq!(removed.get(), 0);

        // Stopped, it is gone for the page although it still waits. The next one waits for it: both
        // write the same files.
        stop();
        assert_eq!(card(), Value::Null);
        let second = slow("second", Err(anyhow!("No network"))).unwrap();
        assert_eq!(
            card(),
            json!({"running": true, "done": 0, "total": 0, "error": null})
        );
        assert!(heard.recv_timeout(Duration::from_millis(100)).is_err());
        first.send(()).unwrap();
        assert_eq!(next(), ("first", "ended", true));
        assert_eq!(next(), ("second", "began", false));
        assert_eq!(card()["done"], 1);

        // What went wrong stays to be read until something else is done.
        second.send(()).unwrap();
        assert_eq!(next(), ("second", "ended", false));
        assert_eq!(
            ended(),
            json!({"running": false, "done": 3, "total": 4, "error": "No network"})
        );
        uninstall(remove).unwrap();
        assert_eq!((removed.get(), card()), (1, Value::Null));

        // A removal also goes on while one that was stopped still waits.
        let third = slow("third", Err(anyhow!("Stopped"))).unwrap();
        assert_eq!(next(), ("third", "began", false));
        stop();
        uninstall(remove).unwrap();
        third.send(()).unwrap();
        assert_eq!(next(), ("third", "ended", true));
        assert_eq!((removed.get(), card()), (2, Value::Null));

        // One that is still in use is tried again, and then told.
        let tried = Cell::new(0);
        let held = || {
            tried.set(tried.get() + 1);
            bail!("in use")
        };
        assert_eq!(uninstall(held).unwrap_err().to_string(), "in use");
        assert_eq!(tried.get(), 3);
    }
}
