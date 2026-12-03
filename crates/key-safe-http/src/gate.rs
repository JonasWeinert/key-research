//! Per-host request gates and pacers.
//!
//! A [`RequestGate`] is the one place a rate-limited API's requests pass, whoever sends them:
//! it keeps the API's documented minimum spacing, serves waiters best [`Priority`] first
//! (oldest first within one), and holds every caller back after the API answered 429 (or sent
//! Retry-After or an exhausted quota), for at most the gate's cap. Waits never hold a lock
//! while sleeping, never outlast the caller's deadline and end at once on cancellation.
//!
//! [`SafeHttpClient`](crate::SafeHttpClient) passes the gate registered for a hop's host
//! ([`gate_for_host`]) before every hop and reports each answer to it, so web search, library
//! lookups, feeds, connectors and the reader's reference lookups share one gate per API
//! without knowing about each other. OpenAlex, Crossref and Semantic Scholar have gates from
//! the start.
//!
//! A [`Pacer`] is a caller's own, stricter spacing on top (a background job that wants to be
//! gentler than the API requires): a slot is reserved atomically under a short lock and the
//! wait happens outside it.
use crate::CancellationToken;
use crate::priority::Priority;
use std::collections::HashMap;
use std::sync::{Arc, Condvar, Mutex, OnceLock, PoisonError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// OpenAlex's API host.
pub const OPENALEX_HOST: &str = "api.openalex.org";
/// Crossref's REST API host.
pub const CROSSREF_HOST: &str = "api.crossref.org";
/// Semantic Scholar's Graph API host.
pub const SEMANTIC_SCHOLAR_HOST: &str = "api.semanticscholar.org";

/// OpenAlex documents ten requests a second.
const OPENALEX_INTERVAL: Duration = Duration::from_millis(100);
/// Crossref documents five a second in its public pool (ten in the polite pool); the gate
/// keeps the lower.
const CROSSREF_INTERVAL: Duration = Duration::from_millis(200);
/// Semantic Scholar's shared unauthenticated pool allows about one a second.
const SEMANTIC_SCHOLAR_INTERVAL: Duration = Duration::from_millis(1_100);
/// The longest an API's Retry-After or reset header holds every caller back.
pub const MAX_COOLDOWN: Duration = Duration::from_secs(60);
/// Without a header, consecutive 429s back off 2, 4, 8, 16, 32 seconds.
const FALLBACK_MAX: Duration = Duration::from_secs(32);

/// Why a gate did not let a request pass.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GateError {
    /// The caller's cancellation token fired while it waited.
    Cancelled,
    /// The gate would not open before the caller's deadline.
    Busy {
        /// About how long until it opens.
        retry_after: Duration,
    },
}

/// Priority-ordered, paced admission to one rate-limited service.
pub struct RequestGate {
    interval: Duration,
    max_cooldown: Duration,
    state: Mutex<GateState>,
    available: Condvar,
}

struct GateState {
    next_at: Instant,
    cooldown_until: Instant,
    /// Tickets of waiters in arrival order, per priority (oldest first within one).
    queue: [std::collections::VecDeque<u64>; 4],
    next_ticket: u64,
    consecutive_rate_limits: u32,
    passed: u64,
}

impl std::fmt::Debug for RequestGate {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RequestGate").field("interval", &self.interval).field("max_cooldown", &self.max_cooldown).finish_non_exhaustive()
    }
}

impl RequestGate {
    /// A gate that lets one request pass per `interval` and caps cooldowns at [`MAX_COOLDOWN`].
    #[must_use]
    pub fn new(interval: Duration) -> Self {
        Self::with_max_cooldown(interval, MAX_COOLDOWN)
    }

    /// A gate with its own cooldown cap.
    #[must_use]
    pub fn with_max_cooldown(interval: Duration, max_cooldown: Duration) -> Self {
        let now = Instant::now();
        Self {
            interval,
            max_cooldown,
            state: Mutex::new(GateState {
                next_at: now,
                cooldown_until: now,
                queue: Default::default(),
                next_ticket: 0,
                consecutive_rate_limits: 0,
                passed: 0,
            }),
            available: Condvar::new(),
        }
    }

    /// The minimum spacing between two requests.
    #[must_use]
    pub fn interval(&self) -> Duration {
        self.interval
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, GateState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Waits for this request's turn: after every better-priority waiter (and older waiters
    /// of the same priority), after the spacing since the last request, and after any
    /// cooldown. Gives up as soon as it is clear the gate will not open by `deadline`, and
    /// at once when `cancellation` fires.
    pub fn acquire(&self, priority: Priority, deadline: Option<Instant>, cancellation: &CancellationToken) -> Result<(), GateError> {
        let rank = priority.rank();
        let mut state = self.lock();
        let ticket = state.next_ticket;
        state.next_ticket += 1;
        state.queue[rank].push_back(ticket);
        let leave = |state: &mut GateState| {
            state.queue[rank].retain(|t| *t != ticket);
        };
        loop {
            if cancellation.is_cancelled() {
                leave(&mut state);
                self.available.notify_all();
                return Err(GateError::Cancelled);
            }
            let now = Instant::now();
            let first = (0..rank).all(|better| state.queue[better].is_empty()) && state.queue[rank].front() == Some(&ticket);
            let allowed_at = state.next_at.max(state.cooldown_until);
            if first && now >= allowed_at {
                leave(&mut state);
                state.next_at = now + self.interval;
                state.passed += 1;
                self.available.notify_all();
                return Ok(());
            }
            if let Some(deadline) = deadline {
                // A cooldown or spacing that ends after the deadline: say so now rather than
                // sleep and fail anyway.
                let blocked_until = if first { allowed_at } else { allowed_at.max(now + self.interval) };
                if blocked_until > deadline || now >= deadline {
                    leave(&mut state);
                    self.available.notify_all();
                    return Err(GateError::Busy { retry_after: blocked_until.saturating_duration_since(now).max(Duration::from_millis(1)) });
                }
            }
            let mut wait = allowed_at.saturating_duration_since(now).clamp(Duration::from_millis(1), Duration::from_millis(50));
            if let Some(deadline) = deadline {
                wait = wait.min(deadline.saturating_duration_since(now).max(Duration::from_millis(1)));
            }
            state = self.available.wait_timeout(state, wait).unwrap_or_else(PoisonError::into_inner).0;
        }
    }

    /// Passes only if the gate is open right now and nobody better waits.
    pub fn try_acquire(&self, priority: Priority) -> Result<(), GateError> {
        self.acquire(priority, Some(Instant::now()), &CancellationToken::active())
    }

    /// How much longer the service asked everyone to wait, if it did.
    #[must_use]
    pub fn cooldown_remaining(&self) -> Option<Duration> {
        let state = self.lock();
        let left = state.cooldown_until.saturating_duration_since(Instant::now());
        (!left.is_zero()).then_some(left)
    }

    /// Whether a request of better priority than `priority` waits at this gate.
    #[must_use]
    pub fn waiting_above(&self, priority: Priority) -> bool {
        let state = self.lock();
        (0..priority.rank()).any(|better| !state.queue[better].is_empty())
    }

    /// How many requests this gate has let pass.
    #[must_use]
    pub fn passed(&self) -> u64 {
        self.lock().passed
    }

    /// Holds every caller back for `delay` (capped), as after a 429.
    pub fn cool_down(&self, delay: Duration) {
        let mut state = self.lock();
        let until = Instant::now() + delay.min(self.max_cooldown);
        state.cooldown_until = state.cooldown_until.max(until);
        self.available.notify_all();
    }

    /// Learns from an answer: a 429 (or a 503 with Retry-After) starts a cooldown from
    /// Retry-After or the rate-limit reset header, else an exponential fallback; an exhausted
    /// quota on a success waits for its reset. Every delay is capped. Answers the cooldown a
    /// rate limit started.
    pub fn observe<'a>(&self, status: u16, headers: impl IntoIterator<Item = (&'a str, &'a str)> + Clone) -> Option<Duration> {
        let header = |names: &[&str]| -> Option<u64> {
            headers.clone().into_iter().find(|(name, _)| names.iter().any(|n| name.eq_ignore_ascii_case(n))).and_then(|(_, value)| value.trim().parse().ok())
        };
        let reset = || header(&["x-ratelimit-reset", "x-rate-limit-reset", "ratelimit-reset"]).map(reset_header_delay);
        let retry_after = header(&["retry-after"]).map(Duration::from_secs);
        let mut state = self.lock();
        let now = Instant::now();
        let started = if status == 429 || (status == 503 && retry_after.is_some()) {
            if status == 429 {
                state.consecutive_rate_limits = state.consecutive_rate_limits.saturating_add(1);
            }
            let delay = retry_after.or_else(reset).unwrap_or_else(|| fallback_delay(state.consecutive_rate_limits)).min(self.max_cooldown);
            state.cooldown_until = state.cooldown_until.max(now + delay);
            Some(delay)
        } else {
            if (200..300).contains(&status) {
                state.consecutive_rate_limits = 0;
                let remaining = header(&["x-ratelimit-remaining", "x-rate-limit-remaining", "ratelimit-remaining"]);
                if remaining == Some(0)
                    && let Some(delay) = reset()
                {
                    state.cooldown_until = state.cooldown_until.max(now + delay.min(self.max_cooldown));
                }
            }
            None
        };
        self.available.notify_all();
        started
    }
}

/// The backoff after `consecutive` 429s that gave no header: 2, 4, … up to 32 seconds.
#[must_use]
pub fn fallback_delay(consecutive: u32) -> Duration {
    Duration::from_secs(2_u64.saturating_pow(consecutive.clamp(1, 5))).min(FALLBACK_MAX)
}

/// A rate-limit reset header as a delay: seconds from now, Unix seconds or Unix milliseconds.
#[must_use]
pub fn reset_header_delay(raw: u64) -> Duration {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
    if raw > 10_000_000_000 {
        Duration::from_secs((raw / 1_000).saturating_sub(now))
    } else if raw > 1_000_000_000 {
        Duration::from_secs(raw.saturating_sub(now))
    } else {
        Duration::from_secs(raw)
    }
}

fn registry() -> &'static Mutex<HashMap<String, Arc<RequestGate>>> {
    static GATES: OnceLock<Mutex<HashMap<String, Arc<RequestGate>>>> = OnceLock::new();
    GATES.get_or_init(|| {
        let mut gates = HashMap::new();
        for (host, interval) in [(OPENALEX_HOST, OPENALEX_INTERVAL), (CROSSREF_HOST, CROSSREF_INTERVAL), (SEMANTIC_SCHOLAR_HOST, SEMANTIC_SCHOLAR_INTERVAL)] {
            gates.insert(host.to_owned(), Arc::new(RequestGate::new(interval)));
        }
        Mutex::new(gates)
    })
}

/// The gate every request to `host` passes, if the host has one.
#[must_use]
pub fn gate_for_host(host: &str) -> Option<Arc<RequestGate>> {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    registry().lock().unwrap_or_else(PoisonError::into_inner).get(&host).cloned()
}

/// Gives `host` a gate (replacing any it had): a service whose limits are known.
pub fn register_host_gate(host: &str, gate: Arc<RequestGate>) {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    registry().lock().unwrap_or_else(PoisonError::into_inner).insert(host, gate);
}

/// A caller's own spacing between its requests. A slot is reserved under a short lock
/// (`next = max(now, next) + interval`), so concurrent callers never both see an empty wait,
/// and the wait itself happens outside the lock.
#[derive(Debug)]
pub struct Pacer {
    interval: Duration,
    next: Mutex<Option<Instant>>,
}

impl Pacer {
    /// A pacer that spaces reservations `interval` apart.
    #[must_use]
    pub const fn new(interval: Duration) -> Self {
        Self { interval, next: Mutex::new(None) }
    }

    /// Reserves the next slot and answers when it starts.
    pub fn reserve(&self) -> Instant {
        let mut next = self.next.lock().unwrap_or_else(PoisonError::into_inner);
        let now = Instant::now();
        let slot = next.map_or(now, |n| n.max(now));
        *next = Some(slot + self.interval);
        slot
    }

    /// Reserves a slot and waits for it. Answers false when cancelled, or when the slot
    /// starts after `deadline` (then nothing is waited for).
    pub fn wait(&self, deadline: Option<Instant>, cancellation: &CancellationToken) -> bool {
        let slot = self.reserve();
        if deadline.is_some_and(|d| slot > d) {
            return false;
        }
        sleep_until(slot, cancellation)
    }
}

/// Sleeps until `until` in short steps; false when cancelled first.
pub fn sleep_until(until: Instant, cancellation: &CancellationToken) -> bool {
    loop {
        if cancellation.is_cancelled() {
            return false;
        }
        let left = until.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return true;
        }
        std::thread::sleep(left.min(Duration::from_millis(20)));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CancellationSource;
    use std::sync::Mutex as StdMutex;
    use std::thread;

    #[test]
    fn waiters_pass_best_priority_first_and_keep_the_spacing() {
        let gate = Arc::new(RequestGate::new(Duration::from_millis(40)));
        // Take the first slot so everyone below has to wait for the next.
        gate.acquire(Priority::Normal, None, &CancellationToken::active()).unwrap();
        let order = Arc::new(StdMutex::new(Vec::new()));
        let mut threads = Vec::new();
        for (delay, priority) in [(0, Priority::Background), (5, Priority::Background), (10, Priority::Normal), (15, Priority::Interactive)] {
            let (gate, order) = (gate.clone(), order.clone());
            threads.push(thread::spawn(move || {
                thread::sleep(Duration::from_millis(delay));
                gate.acquire(priority, None, &CancellationToken::active()).unwrap();
                order.lock().unwrap().push((priority, Instant::now()));
            }));
        }
        for thread in threads {
            thread.join().unwrap();
        }
        let order = order.lock().unwrap();
        let priorities: Vec<Priority> = order.iter().map(|(p, _)| *p).collect();
        assert_eq!(priorities, [Priority::Interactive, Priority::Normal, Priority::Background, Priority::Background]);
        for pair in order.windows(2) {
            assert!(pair[1].1.duration_since(pair[0].1) >= Duration::from_millis(35), "{:?}", pair[1].1.duration_since(pair[0].1));
        }
    }

    #[test]
    fn a_cooldown_beyond_the_deadline_fails_fast_and_is_capped() {
        let gate = RequestGate::with_max_cooldown(Duration::ZERO, Duration::from_secs(5));
        // Retry-After asks for an hour: the cap holds it to five seconds.
        assert_eq!(gate.observe(429, [("Retry-After", "3600")]), Some(Duration::from_secs(5)));
        let left = gate.cooldown_remaining().unwrap();
        assert!(left <= Duration::from_secs(5) && left > Duration::from_secs(4));
        let started = Instant::now();
        let error = gate.acquire(Priority::Interactive, Some(Instant::now() + Duration::from_millis(200)), &CancellationToken::active()).unwrap_err();
        assert!(matches!(error, GateError::Busy { retry_after } if retry_after > Duration::from_secs(4)));
        assert!(started.elapsed() < Duration::from_millis(100), "failed fast, without sleeping first");
        assert!(gate.try_acquire(Priority::Interactive).is_err());
    }

    #[test]
    fn rate_limits_without_headers_back_off_and_success_resets() {
        let gate = RequestGate::new(Duration::ZERO);
        assert_eq!(gate.observe(429, []), Some(Duration::from_secs(2)));
        assert_eq!(gate.observe(429, []), Some(Duration::from_secs(4)));
        gate.observe(200, []);
        assert_eq!(gate.observe(429, []), Some(Duration::from_secs(2)));
        assert_eq!(fallback_delay(9), Duration::from_secs(32));
        // A success that spent the quota waits for the reset (relative seconds).
        let gate = RequestGate::new(Duration::ZERO);
        gate.observe(200, [("x-ratelimit-remaining", "0"), ("x-ratelimit-reset", "3")]);
        assert!(gate.cooldown_remaining().is_some_and(|d| d > Duration::from_secs(2)));
        assert_eq!(reset_header_delay(7), Duration::from_secs(7));
    }

    #[test]
    fn cancellation_ends_a_wait_at_once() {
        let gate = Arc::new(RequestGate::new(Duration::ZERO));
        gate.cool_down(Duration::from_secs(30));
        let source = CancellationSource::new();
        let token = source.token();
        let waiter = {
            let gate = gate.clone();
            thread::spawn(move || gate.acquire(Priority::Background, None, &token))
        };
        thread::sleep(Duration::from_millis(30));
        let started = Instant::now();
        source.cancel();
        assert_eq!(waiter.join().unwrap(), Err(GateError::Cancelled));
        assert!(started.elapsed() < Duration::from_millis(500));
        assert!(!gate.waiting_above(Priority::Background));
    }

    #[test]
    fn pacer_reservations_never_overlap_under_contention() {
        let pacer = Arc::new(Pacer::new(Duration::from_millis(30)));
        let slots = Arc::new(StdMutex::new(Vec::new()));
        let threads: Vec<_> = (0..6)
            .map(|_| {
                let (pacer, slots) = (pacer.clone(), slots.clone());
                thread::spawn(move || slots.lock().unwrap().push(pacer.reserve()))
            })
            .collect();
        for thread in threads {
            thread.join().unwrap();
        }
        let mut slots = slots.lock().unwrap().clone();
        slots.sort();
        for pair in slots.windows(2) {
            assert!(pair[1].duration_since(pair[0]) >= Duration::from_millis(30));
        }
        // A slot past the deadline is not waited for.
        assert!(!pacer.wait(Some(Instant::now()), &CancellationToken::active()));
    }

    #[test]
    fn the_known_scholarly_apis_have_gates() {
        for host in [OPENALEX_HOST, CROSSREF_HOST, SEMANTIC_SCHOLAR_HOST, "API.OpenAlex.org."] {
            assert!(gate_for_host(host).is_some(), "{host}");
        }
        assert!(gate_for_host("example.org").is_none());
        assert_eq!(gate_for_host(SEMANTIC_SCHOLAR_HOST).unwrap().interval(), Duration::from_millis(1_100));
    }
}
