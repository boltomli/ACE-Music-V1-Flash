//! One file over several connections. Many networks give every connection only a small part of
//! what they carry in all, so a file arrives much sooner in pieces that are fetched at once.
//! This only goes ahead of `bring`: it appends to the same partial file, whose beginning is
//! whole at any moment, and what it leaves undone is continued and checked there.
use super::{Cancelled, PATIENCE, Patience, Progress, RemoteFile, SLOW, WORTH, proxy_for};
use crate::mirrors::{self, Place};
use anyhow::Result;
use std::{
    collections::BTreeMap,
    fs,
    io::{Read, Seek, SeekFrom, Write},
    path::Path,
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};
use ureq::ResponseExt;

/// A smaller file is not worth the connections.
const LEAST: u64 = 8 << 20;
const PIECE: u64 = 2 << 20;
/// Connections to an official address. A mirror is run by volunteers and gets fewer.
const MANY: usize = 8;
const FEW: usize = 4;
/// Pieces that may be on their way or held in memory at once, counted from the first one missing.
const WINDOW: usize = 32;
/// How long a piece is left to one connection when there is nothing else to fetch.
const ALONE: Duration = Duration::from_secs(3);
/// Failures in a row after which a connection is not opened again.
const TRIES: u32 = 4;

/// How it ended at one address.
enum End {
    Done,
    /// Bytes a second, where another address is worth a try.
    Slow(f64),
    /// It does not serve pieces, or no longer.
    Broken,
}

/// Bring as much of the file to `part` as arrives this way, and put the address it came from
/// first. Only a stop and a disk that cannot be written are errors.
pub(super) fn ahead(
    places: &mut [Place],
    file: &RemoteFile,
    part: &Path,
    cancel: &AtomicBool,
    state: &mut Progress,
    progress: &mut dyn FnMut(&Progress),
) -> Result<()> {
    let all = places.to_vec();
    while !places.is_empty() {
        let host = places[0].host().to_owned();
        let untried = places[1..]
            .iter()
            .any(|place| mirrors::pace(place.host()).is_none());
        state.mirror = if places[0].official {
            String::new()
        } else {
            host.clone()
        };
        match at_once(
            &places[0], file, part, PATIENCE, untried, cancel, state, progress,
        )? {
            End::Done if places[0] != all[0] => mirrors::prefer(&all, &host),
            End::Slow(pace) => {
                mirrors::note_pace(&host, pace);
                // One that was not tried yet, else the fastest of all.
                let pace = |place: &Place| mirrors::pace(place.host()).unwrap_or(f64::MAX);
                let next = (0..places.len())
                    .rev()
                    .max_by(|a, b| pace(&places[*a]).total_cmp(&pace(&places[*b])))
                    .unwrap_or(0);
                places[..=next].rotate_right(1);
                continue;
            }
            End::Done | End::Broken => {}
        }
        break;
    }
    Ok(())
}

/// What a connection is to fetch, and what it tells meanwhile.
struct Job {
    from: u64,
    to: u64,
    got: Arc<AtomicU64>,
    leave: Arc<AtomicBool>,
}

struct Run {
    piece: usize,
    got: Arc<AtomicU64>,
    leave: Arc<AtomicBool>,
    began: Instant,
    /// What it had when it moved last.
    seen: u64,
    moved: Instant,
}

struct Worker {
    name: u64,
    jobs: mpsc::Sender<Job>,
    run: Option<Run>,
    /// It is given nothing before this, after a failure.
    rest: Instant,
    failed: u32,
}

enum Failure {
    /// Worth another try.
    Broke,
    /// The address does not serve pieces of this file.
    Useless,
}

type News = (u64, Result<Vec<u8>, Failure>);

fn hire(place: &Place, name: u64, news: &mpsc::Sender<News>, failed: u32) -> Worker {
    let (jobs, orders) = mpsc::channel::<Job>();
    let (url, news) = (place.url.clone(), news.clone());
    thread::spawn(move || {
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_connect(Some(Duration::from_secs(20)))
            .timeout_recv_response(Some(Duration::from_secs(30)))
            // One that nobody waits for any more ends some time.
            .timeout_recv_body(Some(Duration::from_secs(300)))
            .http_status_as_error(false)
            .proxy(proxy_for(&url))
            .build()
            .into();
        // Where the address led: later pieces are asked for there, on the same connection.
        let mut at = url.clone();
        for job in orders {
            let mut result = fetch(&agent, &mut at, &job);
            if result.is_err() && at != url && !job.leave.load(Ordering::Relaxed) {
                // That address may only hold for a while.
                result = Err(Failure::Broke);
                at.clone_from(&url);
            }
            if news.send((name, result)).is_err() {
                break;
            }
        }
    });
    Worker {
        name,
        jobs,
        run: None,
        rest: Instant::now() + Duration::from_secs(failed.into()),
        failed,
    }
}

fn fetch(agent: &ureq::Agent, at: &mut String, job: &Job) -> Result<Vec<u8>, Failure> {
    let last = job.to - 1;
    let response = agent
        .get(at.as_str())
        .header("Range", format!("bytes={}-{last}", job.from))
        .call()
        .map_err(|_| Failure::Broke)?;
    match response.status().as_u16() {
        206 => {}
        429 | 500.. => return Err(Failure::Broke),
        _ => return Err(Failure::Useless),
    }
    let range = response.headers().get("content-range");
    let expected = format!("bytes {}-{last}/", job.from);
    if !range.is_some_and(|range| range.as_bytes().starts_with(expected.as_bytes())) {
        return Err(Failure::Useless);
    }
    *at = response.get_uri().to_string();
    let size = (job.to - job.from) as usize;
    let mut reader = response.into_body().into_reader();
    let (mut held, mut buffer) = (Vec::with_capacity(size), vec![0u8; 64 << 10]);
    loop {
        if job.leave.load(Ordering::Relaxed) {
            return Err(Failure::Broke);
        }
        match reader.read(&mut buffer) {
            Ok(0) => break,
            Ok(read) => held.extend_from_slice(&buffer[..read]),
            Err(_) => return Err(Failure::Broke),
        }
        if held.len() > size {
            return Err(Failure::Useless);
        }
        job.got.store(held.len() as u64, Ordering::Relaxed);
    }
    if held.len() < size {
        return Err(Failure::Broke);
    }
    Ok(held)
}

/// Fetch the rest of the file from one address. `hurry` leaves one that crawls.
#[allow(clippy::too_many_arguments)]
fn at_once(
    place: &Place,
    file: &RemoteFile,
    part: &Path,
    patience: Patience,
    hurry: bool,
    cancel: &AtomicBool,
    state: &mut Progress,
    progress: &mut dyn FnMut(&Progress),
) -> Result<End> {
    let base = fs::metadata(part).map_or(0, |data| data.len());
    if base > file.size || file.size - base < LEAST {
        return Ok(End::Broken);
    }
    let mut output = fs::OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(false)
        .open(part)?;
    output.seek(SeekFrom::Start(base))?;
    let count = (file.size - base).div_ceil(PIECE) as usize;
    let place_of = |piece: usize| {
        let from = base + piece as u64 * PIECE;
        (from, (from + PIECE).min(file.size))
    };
    // `front` is the first piece that is not in the file; `held` has later ones that are here.
    let (mut front, mut held) = (0, BTreeMap::<usize, Vec<u8>>::new());
    // The most that arrived of each piece that is on its way, so that nothing goes backwards.
    let mut most = BTreeMap::<usize, u64>::new();
    let (news, heard) = mpsc::channel::<News>();
    let mut names = 0;
    let mut hired = |failed| {
        names += 1;
        hire(place, names, &news, failed)
    };
    let mut workers: Vec<Worker> = (0..if place.official { MANY } else { FEW })
        .map(|_| hired(0))
        .collect();
    let (mut since, mut then) = (Instant::now(), base);
    let end = loop {
        if front == count {
            break End::Done;
        }
        if cancel.load(Ordering::Relaxed) {
            leave(&workers);
            return Err(Cancelled.into());
        }
        // Whoever has nothing to do takes the next piece. When there is none, a piece that takes
        // long is fetched once more, and the first to have it wins.
        for at in 0..workers.len() {
            if workers[at].run.is_some() || workers[at].rest > Instant::now() {
                continue;
            }
            let runs = |piece: usize| {
                let of = move |run: &&Run| run.piece == piece;
                workers.iter().filter_map(|one| one.run.as_ref()).filter(of)
            };
            let until = count.min(front + WINDOW);
            let mut missing = (front..until).filter(|piece| !held.contains_key(piece));
            let next = missing
                .clone()
                .find(|&piece| runs(piece).next().is_none())
                .or_else(|| {
                    missing.find(|&piece| {
                        runs(piece).count() == 1
                            && runs(piece).all(|run| run.began.elapsed() > ALONE)
                    })
                });
            let Some(piece) = next else { break };
            let (from, to) = place_of(piece);
            let run = Run {
                piece,
                got: Arc::default(),
                leave: Arc::default(),
                began: Instant::now(),
                seen: 0,
                moved: Instant::now(),
            };
            let job = Job {
                from,
                to,
                got: run.got.clone(),
                leave: run.leave.clone(),
            };
            if workers[at].jobs.send(job).is_ok() {
                workers[at].run = Some(run);
            }
        }
        if let Ok((name, result)) = heard.recv_timeout(Duration::from_millis(100))
            && let Some(at) = workers.iter().position(|one| one.name == name)
            && let Some(run) = workers[at].run.take()
        {
            match result {
                Ok(bytes) => {
                    workers[at].failed = 0;
                    if run.piece >= front && !held.contains_key(&run.piece) {
                        held.insert(run.piece, bytes);
                        most.remove(&run.piece);
                    }
                    let others = workers.iter().filter_map(|one| one.run.as_ref());
                    others
                        .filter(|other| other.piece == run.piece)
                        .for_each(|other| other.leave.store(true, Ordering::Relaxed));
                    while let Some(bytes) = held.remove(&front) {
                        output.write_all(&bytes)?;
                        front += 1;
                    }
                }
                // It was told to.
                Err(_) if run.leave.load(Ordering::Relaxed) => {}
                Err(Failure::Useless) => break End::Broken,
                Err(Failure::Broke) => {
                    let one = &mut workers[at];
                    one.failed += 1;
                    one.rest = Instant::now() + Duration::from_secs(one.failed.into());
                }
            }
        }
        for one in &mut workers {
            let Some(run) = &mut one.run else { continue };
            let got = run.got.load(Ordering::Relaxed);
            if got > run.seen {
                (run.seen, run.moved) = (got, Instant::now());
            }
            let known = most.entry(run.piece).or_default();
            *known = got.max(*known);
            // A connection that went silent is left behind, and its thread with it.
            if run.moved.elapsed() > patience.stall.min(patience.window) {
                run.leave.store(true, Ordering::Relaxed);
                *one = hired(one.failed + 1);
            }
        }
        workers.retain(|one| one.failed < TRIES);
        if workers.is_empty() {
            break End::Broken;
        }
        let whole = |piece: usize| place_of(piece).1 - place_of(piece).0;
        let later: u64 = held.keys().map(|&piece| whole(piece)).sum();
        let coming: u64 = most
            .iter()
            .filter(|(piece, _)| **piece >= front && !held.contains_key(piece))
            .map(|(_, got)| got)
            .sum();
        let here = place_of(front.min(count - 1)).0.max(base);
        let here = if front == count { file.size } else { here } + later + coming;
        if here != state.bytes_done {
            state.bytes_done = here;
            progress(state);
        }
        if hurry && since.elapsed() >= patience.window {
            let pace = here.saturating_sub(then) as f64 / since.elapsed().as_secs_f64();
            if pace < SLOW && (file.size - here) as f64 > pace * WORTH {
                break End::Slow(pace);
            }
            (since, then) = (Instant::now(), here);
        }
    };
    leave(&workers);
    output.flush()?;
    Ok(end)
}

fn leave(workers: &[Worker]) {
    for run in workers.iter().filter_map(|one| one.run.as_ref()) {
        run.leave.store(true, Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fetch::{fetch_file, testing::*};
    use sha2::{Digest, Sha256};
    use std::path::PathBuf;

    /// So long that it is brought in pieces, and not a whole number of them.
    fn body() -> Vec<u8> {
        long(12_345_678)
    }

    fn long(size: u32) -> Vec<u8> {
        (0..size).map(|at| (at * 7 / 3) as u8).collect()
    }

    fn bring(url: &str, body: &[u8], target: &Path, cancel: &AtomicBool) -> (Result<()>, Vec<u64>) {
        let (digest, mut steps) = (format!("{:x}", Sha256::digest(body)), Vec::new());
        let size = body.len() as u64;
        let result = fetch_file(
            &format!("{url}/file"),
            "file",
            size,
            Some(&digest),
            target,
            cancel,
            &mut |state| steps.push(state.bytes_done),
        );
        (result, steps)
    }

    fn target(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("acemusic-pieces-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&folder).unwrap();
        folder.join(name)
    }

    fn slow(pace: usize) -> Manner {
        Manner {
            delay: Duration::from_millis(20),
            status: 200,
            pace: Some(pace),
        }
    }

    #[test]
    fn several_connections_share_a_file_that_each_would_bring_slowly() {
        let (body, target) = (body(), target("whole"));
        // One connection would need twelve seconds.
        let url = serve_so(body.clone(), slow(1_000_000));
        let since = Instant::now();
        let (result, steps) = bring(&url, &body, &target, &AtomicBool::new(false));
        result.unwrap();
        let took = since.elapsed();
        assert!(took < Duration::from_secs(8), "{took:?}");
        assert!(fs::read(&target).unwrap() == body);
        assert!(steps.is_sorted() && steps.len() > 10, "{steps:?}");
        assert_eq!(steps.last(), Some(&(body.len() as u64)));

        // What was there already is not fetched again.
        fs::write(&target, &body[..5_000_000]).unwrap();
        let (result, steps) = bring(&url, &body, &target, &AtomicBool::new(false));
        result.unwrap();
        assert!(fs::read(&target).unwrap() == body);
        assert!(steps[1..].iter().all(|step| *step >= 5_000_000));
        fs::remove_dir_all(target.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_stop_ends_at_once_and_leaves_a_whole_beginning() {
        // The first eight pieces need two seconds, and the rest as long again.
        let (body, target) = (long(24_000_001), target("stopped"));
        let url = serve_so(body.clone(), slow(1_000_000));
        let cancel = Arc::new(AtomicBool::new(false));
        let stop = cancel.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(2_700));
            stop.store(true, Ordering::Relaxed);
        });
        let since = Instant::now();
        let (result, _) = bring(&url, &body, &target, &cancel);
        assert!(result.unwrap_err().is::<Cancelled>());
        assert!(since.elapsed() < Duration::from_secs(5));
        let held = fs::read(&target).unwrap();
        assert!(held.len() < body.len() && body.starts_with(&held));
        // The next one goes on from there.
        let (result, _) = bring(&url, &body, &target, &AtomicBool::new(false));
        result.unwrap();
        assert!(fs::read(&target).unwrap() == body);
        fs::remove_dir_all(target.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_server_without_ranges_or_with_dropped_connections_still_brings_the_file() {
        for manner in [Oddly::WholeFile, Oddly::EveryThirdDropped] {
            let (body, target) = (body(), target("odd"));
            let url = serve_oddly(body.clone(), manner);
            let (result, _) = bring(&url, &body, &target, &AtomicBool::new(false));
            result.unwrap();
            assert!(fs::read(&target).unwrap() == body);
            fs::remove_dir_all(target.parent().unwrap()).unwrap();
        }
    }
}
