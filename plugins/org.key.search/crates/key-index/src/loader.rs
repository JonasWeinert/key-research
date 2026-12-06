//! Loading the search model without anyone waiting behind a lock: one loader thread at a time
//! starts it (llama-server can take a minute to come up), a person's search asks without
//! waiting and gets nothing until it is there (searching by keywords meanwhile), and indexing,
//! which can wait, waits on a condition variable rather than on the lock.
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

/// After a failed load, the next is tried this much later (not on every search).
pub const RETRY_AFTER: Duration = Duration::from_secs(30);

enum State<T> {
    Idle,
    Loading,
    Ready(Arc<T>),
    Failed(Instant),
}

struct Inner<T> {
    state: State<T>,
    /// Bumped by `clear`: a load started before it does not install its result.
    generation: u64,
}

pub struct Loader<T> {
    inner: Mutex<Inner<T>>,
    changed: Condvar,
}

impl<T> Default for Loader<T> {
    fn default() -> Self {
        Self { inner: Mutex::new(Inner { state: State::Idle, generation: 0 }), changed: Condvar::new() }
    }
}

impl<T: Send + Sync + 'static> Loader<T> {
    /// What is loaded now, if anything.
    pub fn get(&self) -> Option<Arc<T>> {
        match &self.inner.lock().ok()?.state {
            State::Ready(value) => Some(value.clone()),
            _ => None,
        }
    }

    /// What is loaded now; otherwise starts loading it on a thread of its own (unless a load
    /// runs, or failed less than [`RETRY_AFTER`] ago) and answers `None` at once. `then` runs
    /// after a successful load.
    pub fn get_or_start(self: &Arc<Self>, load: impl FnOnce() -> Result<T, String> + Send + 'static, then: impl FnOnce() + Send + 'static) -> Option<Arc<T>> {
        let generation = {
            let mut inner = self.inner.lock().ok()?;
            match &inner.state {
                State::Ready(value) => return Some(value.clone()),
                State::Loading => return None,
                State::Failed(at) if at.elapsed() < RETRY_AFTER => return None,
                State::Idle | State::Failed(_) => {}
            }
            inner.state = State::Loading;
            inner.generation
        };
        let loader = self.clone();
        let spawned = std::thread::Builder::new().name("key-search-model".into()).spawn(move || {
            let result = load();
            let ok = result.is_ok();
            if let Ok(mut inner) = loader.inner.lock() {
                if inner.generation == generation {
                    inner.state = match result {
                        Ok(value) => State::Ready(Arc::new(value)),
                        Err(error) => {
                            eprintln!("Key search model: {error}");
                            State::Failed(Instant::now())
                        }
                    };
                } else if matches!(inner.state, State::Loading) {
                    inner.state = State::Idle;
                }
            }
            loader.changed.notify_all();
            if ok {
                then();
            }
        });
        if spawned.is_err() {
            if let Ok(mut inner) = self.inner.lock() {
                inner.state = State::Failed(Instant::now());
            }
        }
        None
    }

    /// Waits up to `timeout` for a load under way (indexing, which can wait); `None` when
    /// nothing loads or it failed.
    pub fn wait(&self, timeout: Duration) -> Option<Arc<T>> {
        let started = Instant::now();
        let mut inner = self.inner.lock().ok()?;
        loop {
            match &inner.state {
                State::Ready(value) => return Some(value.clone()),
                State::Loading => {}
                _ => return None,
            }
            let left = timeout.checked_sub(started.elapsed())?;
            inner = self.changed.wait_timeout(inner, left).ok()?.0;
        }
    }

    /// Lets the loaded value go (its files were removed); a load under way is dropped when done.
    pub fn clear(&self) {
        if let Ok(mut inner) = self.inner.lock() {
            inner.generation += 1;
            inner.state = State::Idle;
        }
        self.changed.notify_all();
    }

    /// Whether a load runs now.
    pub fn loading(&self) -> bool {
        self.inner.lock().is_ok_and(|inner| matches!(inner.state, State::Loading))
    }
}

/// Waits until bulk work may send its next batch: never while the person reads (the
/// scheduler's reading signal, which lets a long scroll through in short slices, so this never
/// starves), and up to `pressure_cap` while a user action runs or waits (`pressure`). Answers
/// how long it waited.
pub fn wait_for_turn(reading: impl Fn() -> bool, pressure: impl Fn() -> bool, pressure_cap: Duration, poll: Duration) -> Duration {
    let started = Instant::now();
    let mut pressed = Duration::ZERO;
    loop {
        if reading() {
            std::thread::sleep(poll);
            continue;
        }
        if pressed < pressure_cap && pressure() {
            std::thread::sleep(poll);
            pressed += poll;
            continue;
        }
        return started.elapsed();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    #[test]
    fn nobody_waits_on_a_slow_load_and_only_one_loader_runs() {
        let loader: Arc<Loader<u32>> = Arc::default();
        let loads = Arc::new(AtomicUsize::new(0));
        let release = Arc::new(AtomicBool::new(false));
        let start = |loader: &Arc<Loader<u32>>| {
            let (loads, release) = (loads.clone(), release.clone());
            loader.get_or_start(
                move || {
                    loads.fetch_add(1, Ordering::SeqCst);
                    while !release.load(Ordering::SeqCst) {
                        std::thread::sleep(Duration::from_millis(5));
                    }
                    Ok(7)
                },
                || {},
            )
        };
        let asked = Instant::now();
        // A search asks while the model starts: no answer, at once, however often it asks.
        for _ in 0..20 {
            assert_eq!(start(&loader), None);
        }
        assert!(asked.elapsed() < Duration::from_millis(100), "{:?}", asked.elapsed());
        assert!(loader.loading());
        // Indexing may wait for it; the load finishes and every later ask has it.
        let waiter = {
            let loader = loader.clone();
            std::thread::spawn(move || loader.wait(Duration::from_secs(5)))
        };
        std::thread::sleep(Duration::from_millis(50));
        release.store(true, Ordering::SeqCst);
        assert_eq!(waiter.join().unwrap().as_deref(), Some(&7));
        assert_eq!(start(&loader).as_deref(), Some(&7));
        assert_eq!(loads.load(Ordering::SeqCst), 1, "one loader");
    }

    #[test]
    fn a_failed_load_is_not_retried_on_every_search_and_a_cleared_one_is_dropped() {
        let loader: Arc<Loader<u32>> = Arc::default();
        assert_eq!(loader.get_or_start(|| Err("no server".into()), || {}), None);
        assert_eq!(loader.wait(Duration::from_secs(5)), None);
        assert_eq!(loader.get_or_start(|| Ok(1), || {}), None, "not again within RETRY_AFTER");
        assert_eq!(loader.wait(Duration::from_millis(50)), None);
        // A load the model's removal overtook does not come back.
        let loader: Arc<Loader<u32>> = Arc::default();
        let gate = Arc::new(AtomicBool::new(false));
        let g = gate.clone();
        loader.get_or_start(
            move || {
                while !g.load(Ordering::SeqCst) {
                    std::thread::sleep(Duration::from_millis(5));
                }
                Ok(2)
            },
            || {},
        );
        loader.clear();
        gate.store(true, Ordering::SeqCst);
        std::thread::sleep(Duration::from_millis(100));
        assert_eq!(loader.get(), None);
    }

    #[test]
    fn bulk_batches_wait_as_long_as_the_person_reads_and_briefly_for_a_user_action() {
        // Reading for 600 ms: more than the store's 250 ms yield, and bulk work keeps waiting.
        let started = Instant::now();
        // Checked on the reading signal's own clock: the returned wait starts a moment later, so it
        // can fall a hair short of 600 ms although bulk work waited for the whole read.
        wait_for_turn(|| started.elapsed() < Duration::from_millis(600), || false, Duration::from_millis(100), Duration::from_millis(5));
        assert!(started.elapsed() >= Duration::from_millis(600), "{:?}", started.elapsed());
        // A user action that never ends holds it only up to the cap (no starvation). The cap counts
        // poll steps, not wall time, so count the checks: twenty steps of 5 ms make the 100 ms cap,
        // and then it goes on. Counting, not timing, holds under a loaded machine too.
        let checks = std::cell::Cell::new(0);
        let waited = wait_for_turn(|| false, || { checks.set(checks.get() + 1); true }, Duration::from_millis(100), Duration::from_millis(5));
        assert_eq!(checks.get(), 20, "stopped at the cap");
        assert!(waited >= Duration::from_millis(100), "{waited:?}");
        // Nothing going on: no wait (each asked once, so no poll step slept).
        let (read, pressed) = (std::cell::Cell::new(0), std::cell::Cell::new(0));
        wait_for_turn(|| { read.set(read.get() + 1); false }, || { pressed.set(pressed.get() + 1); false }, Duration::from_secs(1), Duration::from_millis(5));
        assert_eq!((read.get(), pressed.get()), (1, 1));
    }
}
