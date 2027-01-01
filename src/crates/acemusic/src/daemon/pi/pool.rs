//! The processes of pi between requests. To start one takes seconds, so one waits for the next
//! request. A second request at the same time gets another. One that was started before the
//! providers changed is not used again: it read their keys at its start. Many can change those,
//! another service too, so they are looked at before a process is used.
use anyhow::{Result, anyhow};
use serde_json::Value;
use std::{
    sync::{Arc, Condvar, Mutex, MutexGuard},
    thread,
    time::{Duration, Instant},
};

/// How long nobody tries again without need after one did not start.
const PAUSE: Duration = Duration::from_secs(60);
/// How often one is started for a request before that is told of the failure.
const TRIES: usize = 2;
/// How often who waits looks whether it still should.
const TICK: Duration = Duration::from_millis(100);

pub(super) trait Process: Send + 'static {
    fn alive(&mut self) -> bool;
}

/// Starts one, which tells its cards of the models it could ask.
type Start<P> = Box<dyn Fn() -> Result<(P, Vec<Value>)> + Send + Sync>;

pub(super) struct Pool<P> {
    start: Start<P>,
    /// Whether one is to wait for the next request.
    wanted: Box<dyn Fn() -> bool + Send + Sync>,
    /// What one that starts now is told of the providers.
    told: Box<dyn Fn() -> Value + Send + Sync>,
    state: Mutex<State<P>>,
    news: Condvar,
}

/// One at work, with the state of the providers it was started in.
pub(super) struct Taken<P> {
    pub(super) process: P,
    age: u64,
}

struct State<P> {
    idle: Vec<P>,
    /// Requests without one, and those that are being started for them or ahead of them.
    waiting: usize,
    coming: usize,
    working: usize,
    /// Rises with every change of the providers, of which `told` holds the state.
    age: u64,
    told: Value,
    cards: Vec<Value>,
    /// The age the cards are of. Older ones are still told until there are new ones.
    known: Option<u64>,
    failures: usize,
    failed: Option<(Instant, String)>,
}

impl<P> State<P> {
    /// Let one wait, or hand it back when it is not needed.
    fn keep(&mut self, process: P, wanted: bool) -> Option<P> {
        if self.waiting > self.idle.len() || (wanted && self.idle.is_empty()) {
            self.idle.push(process);
            return None;
        }
        Some(process)
    }

    /// Begin anew. Hands back those that nobody may use any more.
    fn renew(&mut self, told: Value) -> Vec<P> {
        self.told = told;
        self.age += 1;
        // Those on their way read the old keys. They end as soon as they have started.
        self.coming = 0;
        self.failed = None;
        std::mem::take(&mut self.idle)
    }

    fn resting(&self) -> bool {
        self.failed
            .as_ref()
            .is_some_and(|(since, _)| since.elapsed() < PAUSE)
    }

    /// Why none could be started since `before`.
    fn failure(&self, before: usize) -> Result<()> {
        match &self.failed {
            Some((_, why)) if self.failures >= before + TRIES => Err(anyhow!(why.clone())),
            _ => Ok(()),
        }
    }
}

impl<P: Process> Pool<P> {
    pub(super) fn new(
        start: impl Fn() -> Result<(P, Vec<Value>)> + Send + Sync + 'static,
        wanted: impl Fn() -> bool + Send + Sync + 'static,
        told: impl Fn() -> Value + Send + Sync + 'static,
    ) -> Arc<Self> {
        Arc::new(Self {
            start: Box::new(start),
            wanted: Box::new(wanted),
            told: Box::new(told),
            state: Mutex::new(State {
                idle: Vec::new(),
                waiting: 0,
                coming: 0,
                working: 0,
                age: 0,
                told: Value::Null,
                cards: Vec::new(),
                known: None,
                failures: 0,
                failed: None,
            }),
            news: Condvar::new(),
        })
    }

    fn state(&self) -> MutexGuard<'_, State<P>> {
        self.state.lock().unwrap()
    }

    fn wait<'a>(&self, state: MutexGuard<'a, State<P>>) -> MutexGuard<'a, State<P>> {
        self.news.wait_timeout(state, TICK).unwrap().0
    }

    /// The state, after a look at the providers.
    fn looked(&self) -> MutexGuard<'_, State<P>> {
        let told = (self.told)();
        let mut state = self.state();
        if state.told != told {
            let over = state.renew(told);
            // They take a moment to end, and who asks wants another.
            thread::spawn(move || drop(over));
            self.news.notify_all();
        }
        state
    }

    fn begin(self: &Arc<Self>, state: &mut State<P>) {
        state.coming += 1;
        let (pool, age) = (self.clone(), state.age);
        thread::spawn(move || {
            let started = (pool.start)();
            let wanted = (pool.wanted)();
            let mut state = pool.state();
            if state.age != age {
                drop(state);
                return;
            }
            state.coming -= 1;
            let over = match started {
                Ok((process, cards)) => {
                    (state.cards, state.known, state.failed) = (cards, Some(age), None);
                    state.keep(process, wanted)
                }
                Err(error) => {
                    let why = format!("{error:#}");
                    eprintln!("{why}");
                    state.failures += 1;
                    state.failed = Some((Instant::now(), why));
                    None
                }
            };
            drop(state);
            pool.news.notify_all();
            drop(over);
        });
    }

    /// The one that waits, or a new one. Nothing when the request was stopped meanwhile.
    pub(super) fn take(self: &Arc<Self>, stopped: impl Fn() -> bool) -> Result<Option<Taken<P>>> {
        let mut state = self.looked();
        let before = state.failures;
        state.waiting += 1;
        let found = loop {
            // It can have ended while nobody needed it.
            state.idle.retain_mut(P::alive);
            if let Some(process) = state.idle.pop() {
                state.working += 1;
                let age = state.age;
                break Ok(Some(Taken { process, age }));
            }
            if stopped() {
                break Ok(None);
            }
            if let Err(why) = state.failure(before) {
                break Err(why);
            }
            if state.coming < state.waiting {
                self.begin(&mut state);
            }
            state = self.wait(state);
        };
        state.waiting -= 1;
        found
    }

    /// The request is done, and the process ready for the next one.
    pub(super) fn give(&self, taken: Taken<P>) {
        let wanted = (self.wanted)();
        let mut state = self.state();
        state.working -= 1;
        let over = if state.age == taken.age {
            state.keep(taken.process, wanted)
        } else {
            Some(taken.process)
        };
        drop(state);
        self.news.notify_all();
        if over.is_some() {
            // It takes a moment to end, and the user has the answer already.
            thread::spawn(move || drop(over));
        }
    }

    /// The process ended at work, or has to.
    pub(super) fn lose(&self, taken: Taken<P>) {
        self.state().working -= 1;
        drop(taken);
    }

    /// Start one before there is a request, when that is likely. Does not wait for it.
    pub(super) fn ahead(self: &Arc<Self>) {
        let needless = |state: &State<P>| {
            !state.idle.is_empty() || state.coming + state.working > 0 || state.resting()
        };
        if needless(&self.state()) || !(self.wanted)() {
            return;
        }
        let mut state = self.state();
        if !needless(&state) {
            self.begin(&mut state);
        }
    }

    /// The cards of all models, as far as they are known after `limit`, and whether there will soon
    /// be more to tell.
    pub(super) fn cards(self: &Arc<Self>, limit: Duration) -> (Vec<Value>, bool) {
        let since = Instant::now();
        let mut state = self.looked();
        while state.known != Some(state.age) && !state.resting() && since.elapsed() < limit {
            if state.coming == 0 {
                self.begin(&mut state);
            }
            state = self.wait(state);
        }
        let more = state.known != Some(state.age) && !state.resting();
        (state.cards.clone(), more)
    }

    /// The same, however long it takes. Nothing when who asks was stopped meanwhile.
    pub(super) fn cards_for_sure(
        self: &Arc<Self>,
        stopped: impl Fn() -> bool,
    ) -> Result<Option<Vec<Value>>> {
        let mut state = self.looked();
        let before = state.failures;
        loop {
            if state.known == Some(state.age) {
                return Ok(Some(state.cards.clone()));
            }
            if stopped() {
                return Ok(None);
            }
            state.failure(before)?;
            if state.coming == 0 {
                self.begin(&mut state);
            }
            state = self.wait(state);
        }
    }

    /// Use none of those there are. The one that waits has ended when this returns, the others end
    /// with their requests.
    pub(super) fn renew(&self) {
        let told = (self.told)();
        let over = self.state().renew(told);
        self.news.notify_all();
        drop(over);
    }

    /// Why the last one did not start.
    pub(super) fn failure(&self) -> Option<String> {
        let state = self.state();
        state.failed.as_ref().map(|(_, why)| why.clone())
    }

    /// None has to wait any more.
    pub(super) fn dismiss(&self) {
        let over = std::mem::take(&mut self.state().idle);
        drop(over);
    }

    /// Forget those that ended while nobody needed them.
    pub(super) fn tidy(&self) {
        self.state().idle.retain_mut(P::alive);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    /// What the processes of a test have in common.
    #[derive(Default)]
    struct World {
        started: AtomicUsize,
        ended: AtomicUsize,
        wanted: AtomicBool,
        /// How many more starts fail.
        broken: AtomicUsize,
        slow: AtomicBool,
        /// The key of a provider.
        key: AtomicUsize,
    }

    struct Fake {
        number: usize,
        dead: bool,
        world: Arc<World>,
    }

    impl Process for Fake {
        fn alive(&mut self) -> bool {
            !self.dead
        }
    }

    impl Drop for Fake {
        fn drop(&mut self) {
            self.world.ended.fetch_add(1, Ordering::SeqCst);
        }
    }

    fn pool(wanted: bool) -> (Arc<World>, Arc<Pool<Fake>>) {
        let world = Arc::new(World::default());
        world.wanted.store(wanted, Ordering::SeqCst);
        let (one, other, third) = (world.clone(), world.clone(), world.clone());
        let pool = Pool::new(
            move || {
                while one.slow.load(Ordering::SeqCst) {
                    thread::sleep(Duration::from_millis(5));
                }
                let mut broken = one.broken.load(Ordering::SeqCst);
                while broken > 0
                    && let Err(now) = one.broken.compare_exchange(
                        broken,
                        broken - 1,
                        Ordering::SeqCst,
                        Ordering::SeqCst,
                    )
                {
                    broken = now;
                }
                anyhow::ensure!(broken == 0, "pi does not start");
                let number = one.started.fetch_add(1, Ordering::SeqCst) + 1;
                let process = Fake {
                    number,
                    dead: false,
                    world: one.clone(),
                };
                Ok((process, vec![json!({"id": number})]))
            },
            move || other.wanted.load(Ordering::SeqCst),
            move || json!(third.key.load(Ordering::SeqCst)),
        );
        (world, pool)
    }

    fn take(pool: &Arc<Pool<Fake>>) -> Taken<Fake> {
        pool.take(|| false).unwrap().unwrap()
    }

    fn until(done: impl Fn() -> bool) {
        let since = Instant::now();
        while !done() {
            assert!(since.elapsed() < Duration::from_secs(10), "it never came");
            thread::sleep(Duration::from_millis(5));
        }
    }

    #[test]
    fn one_waits_for_the_next_request_and_a_second_request_gets_its_own() {
        let (world, pool) = pool(true);
        let first = take(&pool);
        let second = take(&pool);
        assert_ne!(first.process.number, second.process.number);
        let kept = first.process.number;
        pool.give(first);
        pool.give(second);
        until(|| world.ended.load(Ordering::SeqCst) == 1);
        for _ in 0..3 {
            let again = take(&pool);
            assert_eq!(again.process.number, kept);
            pool.give(again);
        }
        assert_eq!(world.started.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn one_that_ended_while_it_waited_is_replaced() {
        let (_, pool) = pool(true);
        let mut taken = take(&pool);
        taken.process.dead = true;
        pool.give(taken);
        assert_eq!(take(&pool).process.number, 2);
    }

    #[test]
    fn a_change_ends_the_one_that_waits_at_once_and_the_one_at_work_after_it() {
        let (world, pool) = pool(true);
        let (one, two) = (take(&pool), take(&pool));
        pool.give(one);
        pool.renew();
        assert_eq!(world.ended.load(Ordering::SeqCst), 1);
        pool.give(two);
        until(|| world.ended.load(Ordering::SeqCst) == 2);
        assert_eq!(take(&pool).process.number, 3);
    }

    #[test]
    fn a_change_that_nobody_told_of_is_seen_before_one_is_used() {
        let (world, pool) = pool(true);
        let (one, two) = (take(&pool), take(&pool));
        pool.give(one);
        world.key.store(7, Ordering::SeqCst);
        // The one that waited has the old key, and so has the one that comes back.
        assert_eq!(take(&pool).process.number, 3);
        pool.give(two);
        until(|| world.ended.load(Ordering::SeqCst) == 3);
        // The list is that of the new providers too.
        world.key.store(8, Ordering::SeqCst);
        let long = Duration::from_secs(10);
        assert_eq!(pool.cards(long), (vec![json!({"id": 4})], false));
        assert_eq!(take(&pool).process.number, 4);
        world.key.store(9, Ordering::SeqCst);
        let cards = pool.cards_for_sure(|| false).unwrap().unwrap();
        assert_eq!(cards, [json!({"id": 5})]);
        // Told and looked at, it is one change.
        world.key.store(10, Ordering::SeqCst);
        pool.renew();
        pool.give(take(&pool));
        assert_eq!(take(&pool).process.number, 6);
    }

    #[test]
    fn one_that_was_starting_during_a_change_is_not_used() {
        let (world, pool) = pool(true);
        world.slow.store(true, Ordering::SeqCst);
        pool.ahead();
        assert_eq!(pool.cards(Duration::ZERO), (Vec::new(), true));
        pool.renew();
        world.slow.store(false, Ordering::SeqCst);
        until(|| world.ended.load(Ordering::SeqCst) == 1);
        assert_eq!(take(&pool).process.number, 2);
        assert_eq!(pool.cards(Duration::ZERO), (vec![json!({"id": 2})], false));
        // Until new ones are there, the old ones are told.
        pool.renew();
        assert_eq!(pool.cards(Duration::ZERO), (vec![json!({"id": 2})], true));
    }

    #[test]
    fn none_waits_while_no_online_model_is_chosen() {
        let (world, pool) = pool(false);
        pool.ahead();
        let long = Duration::from_secs(10);
        assert_eq!(pool.cards(long), (vec![json!({"id": 1})], false));
        until(|| world.ended.load(Ordering::SeqCst) == 1);
        // What was asked once is known.
        assert_eq!(pool.cards(long).0.len(), 1);
        pool.give(take(&pool));
        until(|| world.ended.load(Ordering::SeqCst) == 2);
        world.wanted.store(true, Ordering::SeqCst);
        pool.give(take(&pool));
        pool.dismiss();
        assert_eq!(world.ended.load(Ordering::SeqCst), 3);
    }

    #[test]
    fn a_start_that_fails_is_told_to_requests_and_not_repeated_for_the_list() {
        let (world, pool) = pool(true);
        // Once can be bad luck.
        world.broken.store(1, Ordering::SeqCst);
        pool.lose(take(&pool));
        pool.renew();
        world.broken.store(TRIES, Ordering::SeqCst);
        let why = pool.cards_for_sure(|| false).unwrap_err();
        assert_eq!(why.to_string(), "pi does not start");
        assert_eq!(pool.failure().unwrap(), "pi does not start");
        let since = Instant::now();
        // Those of before are still told.
        let old = (vec![json!({"id": 1})], false);
        assert_eq!(pool.cards(Duration::from_secs(10)), old);
        assert!(since.elapsed() < Duration::from_secs(5));
        // A request tries again all the same.
        assert_eq!(take(&pool).process.number, 2);
        assert!(pool.cards_for_sure(|| false).unwrap().is_some());
        assert_eq!(pool.failure(), None);
    }

    #[test]
    fn who_is_stopped_does_not_wait_for_a_start() {
        let (world, pool) = pool(true);
        world.slow.store(true, Ordering::SeqCst);
        assert!(pool.take(|| true).unwrap().is_none());
        assert!(pool.cards_for_sure(|| true).unwrap().is_none());
        world.slow.store(false, Ordering::SeqCst);
        // `stopped` was asked first, so nothing was started for it.
        assert_eq!(take(&pool).process.number, 1);
    }
}
