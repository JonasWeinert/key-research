//! The ledger in a process: wall-clock times, the Mac's signals (read at most once a second),
//! blocking permits for background work and measured calls.
use crate::{Class, Kind, Ms, Policy, Scheduler, SignalSource, TaskId, Tick, Trigger, Usage};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub struct Live {
    state: Mutex<Scheduler>,
    changed: Condvar,
    source: Box<dyn SignalSource>,
    read_at: Mutex<Option<Instant>>,
}

/// Milliseconds since the Unix epoch.
pub fn now() -> Ms {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as Ms).unwrap_or(0)
}

/// CPU time this thread has used, in microseconds.
pub fn thread_cpu_us() -> u64 {
    #[repr(C)]
    struct Timespec {
        sec: i64,
        nsec: i64,
    }
    unsafe extern "C" {
        fn clock_gettime(clock: i32, time: *mut Timespec) -> i32;
    }
    #[cfg(target_os = "macos")]
    const THREAD_CPUTIME: i32 = 16;
    #[cfg(not(target_os = "macos"))]
    const THREAD_CPUTIME: i32 = 3;
    let mut time = Timespec { sec: 0, nsec: 0 };
    // SAFETY: writes one timespec.
    if unsafe { clock_gettime(THREAD_CPUTIME, &mut time) } != 0 {
        return 0;
    }
    time.sec as u64 * 1_000_000 + time.nsec as u64 / 1_000
}

/// Measures CPU and wall time on this thread from creation.
pub struct Meter {
    cpu: u64,
    wall: Instant,
}
impl Meter {
    pub fn start() -> Self {
        Self { cpu: thread_cpu_us(), wall: Instant::now() }
    }
    pub fn usage(&self) -> Usage {
        Usage { cpu_ms: thread_cpu_us().saturating_sub(self.cpu).div_ceil(1000), wall_ms: self.wall.elapsed().as_millis() as u64, ..Usage::default() }
    }
}

impl Live {
    pub fn new(policy: Policy, source: Box<dyn SignalSource>) -> Self {
        Self { state: Mutex::new(Scheduler::new(policy)), changed: Condvar::new(), source, read_at: Mutex::new(None) }
    }

    fn lock(&self) -> MutexGuard<'_, Scheduler> {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let mut read_at = self.read_at.lock().unwrap_or_else(|e| e.into_inner());
        if read_at.is_none_or(|at| at.elapsed() >= Duration::from_secs(1)) {
            *read_at = Some(Instant::now());
            state.set_signals(self.source.read());
        }
        state
    }

    /// Runs `f` on the ledger; waiting permits look again afterwards.
    pub fn with<T>(&self, f: impl FnOnce(&mut Scheduler, Ms) -> T) -> T {
        let result = f(&mut self.lock(), now());
        self.changed.notify_all();
        result
    }

    /// Runs a call for `plugin` outside the queue (what the user asked for), booking its CPU
    /// and wall time. Unknown plugins run unbooked.
    pub fn call<T, E>(&self, plugin: &str, trigger: Trigger, f: impl FnOnce() -> Result<T, E>) -> Result<T, E> {
        let meter = Meter::start();
        let result = f();
        let usage = meter.usage();
        let ok = result.is_ok();
        self.with(|s, now| s.record_call(plugin, trigger, usage, ok, now)).ok();
        result
    }

    /// Waits until the ledger starts background work for `plugin` at `class`, then holds the
    /// slot until the permit drops. `None` for a plugin the ledger does not know (it runs
    /// unscheduled, as before).
    pub fn permit(self: &Arc<Self>, plugin: &str, class: Class, kind: Kind) -> Option<Permit> {
        self.permit_unless(plugin, class, kind, &|| false).ok().flatten()
    }

    /// [`Live::permit`], but `Err` once `give_up` says so while it waits (asked between
    /// looks at the queue): the task leaves the queue unbooked. `give_up` must not use the
    /// ledger itself.
    pub fn permit_unless(self: &Arc<Self>, plugin: &str, class: Class, kind: Kind, give_up: &dyn Fn() -> bool) -> Result<Option<Permit>, ()> {
        let Ok(id) = self.with(|s, now| s.submit(plugin, class, kind, now)) else { return Ok(None) };
        let mut state = self.lock();
        loop {
            let now = now();
            state.dispatch(now);
            if state.is_running(id) {
                break;
            }
            if give_up() {
                if state.withdraw(id) {
                    drop(state);
                    self.changed.notify_all();
                    return Err(());
                }
                // Started just now: it runs.
                break;
            }
            state = self.changed.wait_timeout(state, Duration::from_millis(250)).unwrap_or_else(|e| e.into_inner()).0;
            let mut read_at = self.read_at.lock().unwrap_or_else(|e| e.into_inner());
            if read_at.is_none_or(|at| at.elapsed() >= Duration::from_secs(1)) {
                *read_at = Some(Instant::now());
                state.set_signals(self.source.read());
            }
        }
        drop(state);
        Ok(Some(Permit { live: self.clone(), id, meter: Meter::start(), ok: true }))
    }

    /// The person is reading (a reader's scroll, zoom or page turn): background work waits
    /// and running work yields until they pause ([`Scheduler::mark_interaction`]).
    pub fn mark_interaction(&self) {
        self.with(|s, now| s.mark_interaction(now));
    }

    /// Whether the person is reading now.
    pub fn reading(&self) -> bool {
        self.with(|s, now| s.reading(now))
    }

    /// Checks the signals and the queue: what should yield, which jobs are due, which plugins
    /// unload. The host calls this about once a second.
    pub fn tick(&self) -> Tick {
        self.with(|s, now| {
            let tick = s.tick(now);
            s.dispatch(now);
            tick
        })
    }
}

/// A background slot. Check [`Permit::should_yield`] between small steps; drop it when done.
pub struct Permit {
    live: Arc<Live>,
    id: TaskId,
    meter: Meter,
    ok: bool,
}

impl Permit {
    /// Better work waits, the Mac stopped lending capacity, or the user paused the plugin.
    pub fn should_yield(&self) -> bool {
        self.live.with(|s, now| {
            s.preemptions(now);
            s.should_yield(self.id)
        })
    }

    /// Gives the slot back and waits for it again (after better work ran).
    pub fn yield_now(&mut self) {
        let usage = self.meter.usage();
        let id = self.id;
        self.live.with(|s, now| s.requeue(id, usage, now)).ok();
        self.meter = Meter::start();
        let mut state = self.live.lock();
        loop {
            state.dispatch(now());
            if state.is_running(id) {
                break;
            }
            state = self.live.changed.wait_timeout(state, Duration::from_millis(250)).unwrap_or_else(|e| e.into_inner()).0;
        }
    }

    pub fn failed(&mut self) {
        self.ok = false;
    }

    /// Books network bytes or tokens to the permit's plugin.
    pub fn record(&self, usage: Usage) {
        let id = self.id;
        self.live.with(|s, now| {
            if let Some(plugin) = s.tasks.get(&id).map(|t| t.plugin.clone()) {
                s.record(&plugin, usage, now).ok();
            }
        });
    }
}

impl Drop for Permit {
    fn drop(&mut self) {
        let usage = self.meter.usage();
        let (id, ok) = (self.id, self.ok);
        self.live.with(|s, now| s.finish(id, usage, ok, now)).ok();
    }
}
