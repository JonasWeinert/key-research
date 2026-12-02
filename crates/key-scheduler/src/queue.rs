//! A bounded work queue for per-document jobs (a PDF's analysis, its references' lookups),
//! in the kernel's ledger. Waiting jobs hold closures and paths, not threads or PDF buffers.
//!
//! - **A cap.** At most `workers` jobs run at once, whatever is queued.
//! - **One job per document and stage.** Submitting again replaces the waiting closure.
//! - **The reader first.** A document the person opened (`prioritize`) goes ahead of the rest
//!   for a minute; work for it (`priority > 0`) runs even while they read. Background work
//!   (`priority <= 0`) waits while the gate says no (the person reads, `Live::reading`), and
//!   ages: five seconds waited counts one point, so nothing starves.
//! - **The ledger's slot.** Each background job runs inside `slot` (the host passes its
//!   `scheduler_host::background`, a ledger permit booked to the job's plugin), so it waits under
//!   memory or thermal pressure and while the plugin is paused, like any background work.
//! - **Crash safety.** A job that panics loses only itself; its worker carries on.
use std::collections::HashMap;
use std::sync::{Arc, Condvar, Mutex, Weak};
use std::time::{Duration, Instant};

type Task = Box<dyn FnOnce() + Send + 'static>;
/// Runs a background job in a ledger slot booked to `plugin`.
pub type Slot = Arc<dyn Fn(&str, Task) + Send + Sync>;
/// Whether background work may start now.
pub type Gate = Arc<dyn Fn() -> bool + Send + Sync>;

struct Job {
    key: String,
    document: String,
    plugin: String,
    priority: i64,
    queued: Instant,
    task: Task,
}

struct State {
    jobs: Vec<Job>,
    boosts: HashMap<String, Instant>,
    active: usize,
    stopped: bool,
}

struct Inner {
    state: Mutex<State>,
    wake: Condvar,
}

/// How long the person's opened document stays ahead.
const BOOST: Duration = Duration::from_secs(60);

/// Ends the workers when the last handle goes.
struct Owner(Arc<Inner>);
impl Drop for Owner {
    fn drop(&mut self) {
        let mut state = self.0.state.lock().unwrap_or_else(|e| e.into_inner());
        state.stopped = true;
        state.jobs.clear();
        self.0.wake.notify_all();
    }
}

#[derive(Clone)]
pub struct WorkQueue {
    owner: Arc<Owner>,
}

fn rank(job: &Job, boosts: &HashMap<String, Instant>, index: usize) -> (i64, std::cmp::Reverse<usize>) {
    let boosted = if boosts.contains_key(&job.document) { 20 } else { 0 };
    (job.priority + job.queued.elapsed().as_secs() as i64 / 5 + boosted, std::cmp::Reverse(index))
}

impl WorkQueue {
    /// `workers` (1–8) threads named `name-N`; background jobs pass `gate` and run in `slot`.
    pub fn new(name: &str, workers: usize, gate: Gate, slot: Slot) -> Self {
        assert!((1..=8).contains(&workers));
        let inner = Arc::new(Inner { state: Mutex::new(State { jobs: Vec::new(), boosts: HashMap::new(), active: 0, stopped: false }), wake: Condvar::new() });
        for n in 0..workers {
            let weak: Weak<Inner> = Arc::downgrade(&inner);
            let gate = gate.clone();
            let slot = slot.clone();
            std::thread::Builder::new()
                .name(format!("{name}-{n}"))
                .spawn(move || worker(weak, gate, slot))
                .expect("could not start a work queue worker");
        }
        Self { owner: Arc::new(Owner(inner)) }
    }

    /// Queues `task` for `document` at `stage`, booked to `plugin`. Again for the same document
    /// and stage, the waiting job takes the new closure and priority.
    pub fn submit(&self, plugin: &str, document: &str, stage: &str, priority: i64, task: impl FnOnce() + Send + 'static) {
        let key = format!("{document}:{stage}");
        let inner = &self.owner.0;
        let mut state = inner.state.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(job) = state.jobs.iter_mut().find(|j| j.key == key) {
            job.task = Box::new(task);
            job.priority = priority;
        } else {
            state.jobs.push(Job { key, document: document.into(), plugin: plugin.into(), priority, queued: Instant::now(), task: Box::new(task) });
        }
        inner.wake.notify_all();
    }

    /// The person opened `document`: its jobs go first for a minute.
    pub fn prioritize(&self, document: &str) {
        let inner = &self.owner.0;
        inner.state.lock().unwrap_or_else(|e| e.into_inner()).boosts.insert(document.into(), Instant::now());
        inner.wake.notify_all();
    }

    /// Jobs waiting and running.
    pub fn len(&self) -> (usize, usize) {
        let state = self.owner.0.state.lock().unwrap_or_else(|e| e.into_inner());
        (state.jobs.len(), state.active)
    }

    pub fn is_idle(&self) -> bool {
        self.len() == (0, 0)
    }
}

fn worker(inner: Weak<Inner>, gate: Gate, slot: Slot) {
    loop {
        let Some(strong) = inner.upgrade() else { return };
        let job = {
            let mut state = strong.state.lock().unwrap_or_else(|e| e.into_inner());
            loop {
                if state.stopped {
                    return;
                }
                state.boosts.retain(|_, at| at.elapsed() < BOOST);
                let open = gate();
                let pick = state
                    .jobs
                    .iter()
                    .enumerate()
                    .filter(|(_, job)| job.priority > 0 || open)
                    .max_by_key(|(index, job)| rank(job, &state.boosts, *index))
                    .map(|(index, _)| index);
                if let Some(index) = pick {
                    state.active += 1;
                    break state.jobs.remove(index);
                }
                // Look again soon: the gate opens without anyone calling.
                state = strong.wake.wait_timeout(state, Duration::from_millis(250)).unwrap_or_else(|e| e.into_inner()).0;
            }
        };
        let Job { plugin, priority, task, .. } = job;
        let run = move || {
            // A malformed PDF must not take a worker out of the pool.
            let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(task));
        };
        if priority > 0 {
            run();
        } else {
            slot(&plugin, Box::new(run));
        }
        strong.state.lock().unwrap_or_else(|e| e.into_inner()).active -= 1;
        strong.wake.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::mpsc;

    fn direct() -> Slot {
        Arc::new(|_, task| task())
    }

    fn open() -> Gate {
        Arc::new(|| true)
    }

    #[test]
    fn the_cap_holds_and_a_panicking_job_loses_only_itself() {
        let queue = WorkQueue::new("test-cap", 2, open(), direct());
        let running = Arc::new(AtomicUsize::new(0));
        let most = Arc::new(AtomicUsize::new(0));
        let (done, finished) = mpsc::channel();
        queue.submit("p", "crash", "s", 0, || panic!("a malformed PDF"));
        for n in 0..8 {
            let (running, most, done) = (running.clone(), most.clone(), done.clone());
            queue.submit("p", &format!("doc-{n}"), "s", 0, move || {
                let now = running.fetch_add(1, Ordering::SeqCst) + 1;
                most.fetch_max(now, Ordering::SeqCst);
                std::thread::sleep(Duration::from_millis(30));
                running.fetch_sub(1, Ordering::SeqCst);
                done.send(()).unwrap();
            });
        }
        for _ in 0..8 {
            finished.recv_timeout(Duration::from_secs(5)).unwrap();
        }
        assert_eq!(most.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn the_reader_goes_first_and_a_resubmit_replaces_the_waiting_job() {
        let queue = WorkQueue::new("test-order", 1, open(), direct());
        let (started, wait) = mpsc::channel();
        let (release, blocked) = mpsc::channel::<()>();
        let (done, results) = mpsc::channel();
        queue.submit("p", "block", "s", 0, move || {
            started.send(()).unwrap();
            blocked.recv().unwrap();
        });
        wait.recv().unwrap();
        for (name, priority) in [("background", 0), ("reader", 10)] {
            let done = done.clone();
            queue.submit("p", name, "s", priority, move || done.send(name).unwrap());
        }
        let again = done.clone();
        queue.submit("p", "background", "s", 0, move || again.send("background again").unwrap());
        release.send(()).unwrap();
        assert_eq!(results.recv_timeout(Duration::from_secs(5)).unwrap(), "reader");
        assert_eq!(results.recv_timeout(Duration::from_secs(5)).unwrap(), "background again");
        assert!(results.recv_timeout(Duration::from_millis(300)).is_err(), "replaced, not run twice");
    }

    #[test]
    fn background_waits_while_the_person_reads_and_runs_in_the_ledgers_slot() {
        let reading = Arc::new(AtomicBool::new(true));
        let gate: Gate = { let r = reading.clone(); Arc::new(move || !r.load(Ordering::SeqCst)) };
        let booked = Arc::new(Mutex::new(Vec::new()));
        let slot: Slot = { let b = booked.clone(); Arc::new(move |plugin: &str, task| { b.lock().unwrap().push(plugin.to_string()); task() }) };
        let queue = WorkQueue::new("test-gate", 1, gate, slot);
        let (done, results) = mpsc::channel();
        let d = done.clone();
        queue.submit("org.key.metadata", "doc", "references", 0, move || d.send("background").unwrap());
        queue.submit("org.key.pdf", "opened", "analysis", 10, move || done.send("opened").unwrap());
        assert_eq!(results.recv_timeout(Duration::from_secs(5)).unwrap(), "opened", "what the person opened runs while they read");
        assert!(results.recv_timeout(Duration::from_millis(400)).is_err(), "background waits");
        reading.store(false, Ordering::SeqCst);
        assert_eq!(results.recv_timeout(Duration::from_secs(5)).unwrap(), "background");
        assert_eq!(*booked.lock().unwrap(), vec!["org.key.metadata".to_string()], "only background work takes a ledger slot");
        assert!(queue.is_idle() || queue.len().0 == 0);
    }
}
