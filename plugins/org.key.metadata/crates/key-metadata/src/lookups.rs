// OpenAlex enrichment for the key-store library (see key-store's openalex.rs for what is
// stored, cached and fetched on demand). A background worker looks up sources imported with
// a DOI, PMID or OpenAlex id (unless Settings turned that off) and any the user asks to
// enrich, one at a time: requests are paced, carry the `mailto` of the polite pool, retry
// with backoff when OpenAlex is busy, and a failed source is tried again later.
//
// A user's API key (Settings → Services & API keys) arrives from the app in
// `store_enrich_options`, never through the environment, and is a fallback: requests go out
// without it, and only one OpenAlex refuses or limits is sent again with the key (or every
// request carries it when the user chose "Always use"). Requests made with the key are
// counted for the app, which reads and clears the counts with `store_key_usage`.
//
// With KEY_OPENALEX_FIXTURES set to a folder of recorded responses (W….json, A….json,
// S….json and works-batch.json), nothing goes to the network; tests and smokes use it.
//
// Moved from the desktop host's openalex.rs into org.key.metadata. OpenAlex requests go out
// through web search's client (the host's `web.openalex` seam, `request`); the job books
// its lookups on the scheduler's ledger (`scheduler.jobs`) and tells open views the library
// changed (`library.events`). The kernel's scheduler runs it as the `lookups` job.
//
// UX first: every request passes key-safe-http's gate for its host (OpenAlex, Crossref,
// Semantic Scholar), where what the person asked for goes ahead of this job and a 429 holds
// every caller back. The job's own gentler pace (`PACE`, `CROSSREF_PACE`) is a reservation
// that never holds a lock while waiting, and applies to background work only: something the
// person waits on (`get_now`, Update metadata) runs at interactive priority, tries once and
// never sleeps for a retry. A run's budget holds inside requests too: no retry sleep or gate
// wait outlasts it (`run_deadline`).
use crate::Seams;
use key_plugin::arg;
use key_store::{EnrichJob, Identification, Store, TitleCandidate, TitleContext, accept_title, title_similarity};
use serde_json::{Value as Json, json};
use key_safe_http::{Pacer, Priority, current_deadline, current_priority, with_deadline, with_priority};
use std::{
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

pub(crate) fn json_output<T: serde::Serialize>(value: T) -> Result<Json, String> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}

/// The app's options (`store_enrich_options`) outlive an instance: turned off and on again,
/// the plugin keeps the mailto and key the app sent.
static APP_OPTIONS: Mutex<Option<Options>> = Mutex::new(None);

const DEFAULT_MAILTO: &str = "key-app@users.noreply.github.com";
/// Pause between any two requests (OpenAlex allows ten a second; we stay well under).
const PACE: Duration = Duration::from_millis(250);
/// Cached counts older than this are fetched again when they are viewed.
const STALE_MS: i64 = 7 * 24 * 60 * 60 * 1000;
const ATTEMPTS: i64 = 6;
/// Between two background lookups of older PDFs, on top of the pacing of each request.
const BACKFILL_PACE: Duration = Duration::from_secs(4);
/// Between two Crossref searches (its polite pool asks for little).
const CROSSREF_PACE: Duration = Duration::from_secs(1);
const WORK_FIELDS: &str = "id,doi,display_name,title,publication_year,publication_date,ids,language,primary_location,best_oa_location,type,open_access,authorships,biblio,is_retracted,cited_by_count,fwci,primary_topic,topics,keywords,funders,awards,referenced_works,abstract_inverted_index";
const CITED_FIELDS: &str = "id,doi,display_name,publication_year,authorships,primary_location";

#[derive(Clone, Debug)]
pub struct Options {
    /// Look up sources on import: the workspace's own choice, else the app's.
    pub auto: bool,
    /// The app-wide default (Key Settings › Privacy) and this workspace's override.
    pub app_auto: bool,
    pub own_auto: Option<bool>,
    pub mailto: String,
    pub api_key: Option<String>,
    /// Send the key with every request, not only when a keyless one fails.
    pub key_always: bool,
}

impl Options {
    fn from_env() -> Self {
        let var = |name: &str| std::env::var(name).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
        let app_auto = var("KEY_OPENALEX_ENABLED").is_none_or(|v| v != "0");
        Self {
            auto: app_auto,
            app_auto,
            own_auto: None,
            mailto: var("KEY_OPENALEX_MAILTO").filter(|m| m.contains('@')).unwrap_or_else(|| DEFAULT_MAILTO.into()),
            // Older apps passed the key this way; the app now sends it in store_enrich_options.
            api_key: var("KEY_OPENALEX_API_KEY"),
            key_always: false,
        }
    }
}

/// Why a request did not give a record.
#[derive(Debug)]
pub enum Fail {
    NotFound,
    /// Worth trying again later (rate limited, server or network trouble).
    Busy(String),
    Error(String),
    /// Crossref matched the title, but OpenAlex has no record of that DOI.
    Unlisted { doi: String, score: f64, via: &'static str },
}
impl Fail {
    pub(crate) fn message(&self) -> String {
        match self {
            Fail::NotFound => "OpenAlex has no record of this work".into(),
            Fail::Unlisted { doi, .. } => format!("OpenAlex has no record of {doi}"),
            Fail::Busy(m) | Fail::Error(m) => m.clone(),
        }
    }
}

/// The scheduler's job that runs the lookups (manifest `scheduling.jobs`, `metadata.lookups.run`).
pub const JOB: &str = "lookups";
/// How long one run of the job looks sources up before it hands back to the scheduler (and is
/// woken again a second later while work waits).
const RUN_BUDGET: Duration = Duration::from_secs(15);
/// A source begun near the end of a run's budget may take this much longer to finish.
const RUN_GRACE: Duration = Duration::from_secs(5);

/// The latest moment a run begun at `begun` waits for anything: its budget and the grace.
pub(crate) fn run_deadline(begun: Instant) -> Instant {
    begun + RUN_BUDGET + RUN_GRACE
}

/// With nothing to look up: when to look again (sources failed earlier come due by then).
const IDLE: Duration = Duration::from_secs(30);
/// While more waits, or something asked during a run: the scheduler's shortest pace.
const SOON: Duration = Duration::from_secs(1);

/// The workspace's lookups: the OpenAlex job and its options. The kernel's scheduler runs the
/// job (`run`): on its cadence, at the pace each run asks for, and at once when the library asks
/// (`wake` → `scheduler.job.run`), where the activity monitor shows it and the person can pause it.
#[derive(Clone)]
pub struct Lookups {
    pub store: Store,
    pub seams: Seams,
    options: Arc<Mutex<Options>>,
    focus: Arc<Mutex<Vec<String>>>,
    gate: Arc<Mutex<Option<Arc<dyn Fn() -> bool + Send + Sync>>>>,
    stopped: Arc<AtomicBool>,
    /// One run at a time; `again`: something asked for lookups while one ran; `asked`: a run was
    /// requested from the scheduler and has not started yet (wakes in between cost nothing).
    running: Arc<AtomicBool>,
    again: Arc<AtomicBool>,
    asked: Arc<AtomicBool>,
    last_backfill: Arc<Mutex<Option<Instant>>>,
    started: Instant,
    /// Sources the person asked to look up (`store_enrich`): foreground work, looked up at once
    /// on a thread of their own at interactive class, a batch of `ASKED_BATCH` per request.
    asked_ids: Arc<Mutex<std::collections::VecDeque<String>>>,
    asked_worker: Arc<AtomicBool>,
}

/// Sources per batched request of a lookup the person asked for (OpenAlex takes up to 50
/// values in one `doi:` or `openalex:` filter).
const ASKED_BATCH: usize = 50;

/// This workspace's own lookups choice (Workspace Settings › Library, the host's
/// `settings.workspace` meta): None follows the app.
fn own_auto(store: &Store) -> Option<bool> {
    store.meta("settings.workspace").ok().flatten().and_then(|v| serde_json::from_str::<Json>(&v).ok()).and_then(|v| v["lookups"].as_bool())
}

impl Lookups {
    /// The lookups of one workspace; nothing runs until the scheduler runs the job.
    pub fn start(store: Store, seams: Seams) -> Self {
        let mut options = APP_OPTIONS.lock().unwrap_or_else(|e| e.into_inner()).clone().unwrap_or_else(Options::from_env);
        options.own_auto = own_auto(&store);
        options.auto = options.own_auto.unwrap_or(options.app_auto);
        Self {
            store,
            seams,
            options: Arc::new(Mutex::new(options)),
            focus: Default::default(),
            gate: Default::default(),
            stopped: Default::default(),
            running: Default::default(),
            again: Default::default(),
            asked: Default::default(),
            last_backfill: Default::default(),
            started: Instant::now(),
            asked_ids: Default::default(),
            asked_worker: Default::default(),
        }
    }

    /// The plugin was turned off: a run in flight ends after the lookup it is doing.
    pub fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
    }

    pub fn busy(&self) -> bool {
        self.running.load(Ordering::SeqCst)
    }

    pub fn stopped(&self) -> bool {
        self.stopped.load(Ordering::SeqCst)
    }

    /// How long this instance has been running (the retraction job lets the app settle first).
    pub fn age(&self) -> Duration {
        self.started.elapsed()
    }

    pub fn options(&self) -> Options {
        self.options.lock().map(|o| o.clone()).unwrap_or_else(|_| Options::from_env())
    }

    /// This workspace's own lookups choice (Workspace Settings); None follows the app.
    pub fn set_own_auto(&self, own: Option<bool>) {
        if let Ok(mut options) = self.options.lock() {
            options.own_auto = own;
            options.auto = own.unwrap_or(options.app_auto);
        }
        self.wake();
    }

    /// Sources were added or asked for: the job runs now. While a run is in flight it runs
    /// again right after; a request already made is not repeated.
    pub fn wake(&self) {
        if self.stopped() {
            return;
        }
        if self.running.load(Ordering::SeqCst) {
            self.again.store(true, Ordering::SeqCst);
            return;
        }
        if self.asked.swap(true, Ordering::SeqCst) {
            return;
        }
        if !self.seams.run_job_now(JOB) {
            // No scheduler (a host on its own, or tests): run once on a thread, as it asked.
            self.asked.store(false, Ordering::SeqCst);
            let run = self.clone();
            thread::Builder::new().name("key-openalex".into()).spawn(move || drop(run.run())).ok();
        }
    }

    /// The person asked for these lookups (Enrich, Update metadata on a selection): they are
    /// foreground work, so they run at once at interactive class on their own thread, not on
    /// the background job's pace or ledger slot. Batches of 50 go to OpenAlex in one request
    /// each, and the next batch is fetched while this one's results are written.
    pub fn ask(&self, ids: &[String]) {
        if self.stopped() || ids.is_empty() {
            return;
        }
        self.asked_ids.lock().unwrap_or_else(|e| e.into_inner()).extend(ids.iter().cloned());
        if self.asked_worker.swap(true, Ordering::SeqCst) {
            return;
        }
        let run = self.clone();
        if thread::Builder::new().name("key-openalex-asked".into()).spawn(move || run.run_asked()).is_err() {
            // No thread: the background job takes them (they are `requested`, so first).
            self.asked_worker.store(false, Ordering::SeqCst);
            self.wake();
        }
    }

    /// Whether lookups the person asked for wait or run.
    fn asked_pending(&self) -> bool {
        self.asked_worker.load(Ordering::SeqCst) || !self.asked_ids.lock().map(|q| q.is_empty()).unwrap_or(true)
    }

    fn take_asked(&self, n: usize) -> Vec<String> {
        let mut queue = self.asked_ids.lock().unwrap_or_else(|e| e.into_inner());
        let n = n.min(queue.len());
        queue.drain(..n).collect()
    }

    fn run_asked(&self) {
        key_store::priority::set_thread_class(key_store::priority::Class::Interactive);
        loop {
            with_priority(Priority::Interactive, || self.look_up_asked());
            self.asked_worker.store(false, Ordering::SeqCst);
            // Asked again while the last batch was written: go on (unless another thread did).
            let empty = self.asked_ids.lock().map(|q| q.is_empty()).unwrap_or(true);
            if empty || self.stopped() || self.asked_worker.swap(true, Ordering::SeqCst) {
                break;
            }
        }
        // What is left (failed, retried later) is the background job's again.
        self.wake();
    }

    /// The next batch of asked sources with what one request found for them. None once the
    /// queue is empty.
    fn next_asked(&self, options: &Options) -> Option<(Vec<EnrichJob>, std::collections::HashMap<String, Json>)> {
        let ids = self.take_asked(ASKED_BATCH);
        if ids.is_empty() {
            return None;
        }
        let jobs = self.store.enrichment_jobs(&ids).unwrap_or_default();
        let found = batch_works(&jobs, options);
        Some((jobs, found))
    }

    fn look_up_asked(&self) {
        let options = self.options();
        thread::scope(|scope| {
            let mut current = self.next_asked(&options);
            while let Some((jobs, mut found)) = current {
                if self.stopped() {
                    break;
                }
                // Pipelined: the next batch's request runs while this one is written.
                let next = scope.spawn(|| {
                    key_store::priority::set_thread_class(key_store::priority::Class::Interactive);
                    with_priority(Priority::Interactive, || self.next_asked(&options))
                });
                for job in &jobs {
                    if self.stopped() {
                        break;
                    }
                    let result = match found.remove(&job.id) {
                        Some(work) => enrich_found(&self.store, job, work, &options),
                        // Not in the batch (no identifier, or another reading of it): the
                        // single lookup, by every identifier and then by title.
                        None => enrich(&self.store, job, &options),
                    };
                    settle(&self.store, job, result);
                }
                if !jobs.is_empty() {
                    self.seams.library_changed();
                }
                current = next.join().ok().flatten();
            }
        });
    }

    /// Sources open in a view are looked up first.
    pub fn focus(&self, id: &str) {
        if let Ok(mut focus) = self.focus.lock() {
            focus.retain(|f| f != id);
            focus.insert(0, id.to_string());
            focus.truncate(8);
        }
    }

    /// Background lookups of older PDFs run only while this answers true (indexing idle and
    /// not paused); without one they never run.
    pub fn set_backfill_gate(&self, gate: impl Fn() -> bool + Send + Sync + 'static) {
        if let Ok(mut slot) = self.gate.lock() {
            *slot = Some(Arc::new(gate));
        }
    }

    /// The next background lookup of an older PDF, when nothing else waits, automatic
    /// lookups are on, the gate is open and the last one was a while ago.
    fn next_backfill(&self, options: &Options) -> Option<EnrichJob> {
        let mut last = self.last_backfill.lock().ok()?;
        if !options.auto || last.is_some_and(|l| l.elapsed() < BACKFILL_PACE) {
            return None;
        }
        let gate = self.gate.lock().ok()?.clone()?;
        if !gate() {
            return None;
        }
        let job = self.store.next_backfill_enrichment().ok().flatten()?;
        *last = Some(Instant::now());
        Some(job)
    }

    /// One run of the job: sources are looked up one at a time until none waits or the run's
    /// budget is spent. Answers `{nextRunInMs}`, the pace the old worker kept: at once while more
    /// waits, in four seconds while older PDFs wait (their pace), else in 30 seconds. With nothing to do it
    /// answers after one query.
    pub fn run(&self) -> Json {
        if self.running.swap(true, Ordering::SeqCst) {
            self.again.store(true, Ordering::SeqCst);
            return json!({ "nextRunInMs": SOON.as_millis() as u64 });
        }
        self.asked.store(false, Ordering::SeqCst);
        self.again.store(false, Ordering::SeqCst);
        let next = key_store::priority::with_class(key_store::priority::Class::Background, || with_priority(Priority::Background, || self.look_up()));
        self.running.store(false, Ordering::SeqCst);
        let next = if self.again.swap(false, Ordering::SeqCst) { SOON } else { next };
        json!({ "nextRunInMs": next.as_millis() as u64 })
    }

    fn look_up(&self) -> Duration {
        let store = &self.store;
        let begun = Instant::now();
        loop {
            if self.stopped() || begun.elapsed() >= RUN_BUDGET {
                return SOON;
            }
            // The person's own lookups run on their thread; this run comes back after them.
            if self.asked_pending() {
                return SOON;
            }
            key_store::priority::yield_if_needed();
            let options = self.options();
            let focus = self.focus.lock().map(|f| f.clone()).unwrap_or_default();
            let next = match store.next_enrichment(options.auto, &focus) {
                Ok(None) => Ok(self.next_backfill(&options)),
                other => other,
            };
            match next {
                Ok(Some(job)) => {
                    // The budget holds inside the lookup too: no retry sleep or gate wait runs
                    // past it (plus a little grace for a source begun near its end).
                    let result = with_deadline(run_deadline(begun), || self.seams.background(|| enrich(store, &job, &options)));
                    // Open library views refresh (throttled) as lookups fill sources in.
                    self.seams.library_changed();
                    settle(store, &job, result);
                }
                Ok(None) | Err(_) => {
                    // Background lookups waiting: come back once the pace allows the next.
                    let backfill = options.auto && store.backfill_status().is_ok_and(|s| s.lookup > 0);
                    return if backfill { BACKFILL_PACE } else { IDLE };
                }
            }
        }
    }
}

// ── Requests ────────────────────────────────────────────────

pub(crate) fn fixtures() -> Option<PathBuf> {
    std::env::var_os("KEY_OPENALEX_FIXTURES").map(PathBuf::from).filter(|p| p.is_dir())
}

/// One request: paced against every other, retried with backoff while OpenAlex is busy.
/// At interactive priority (the person waits) one attempt only, without the job's pace.
pub fn get(path: &str, query: &[(&str, &str)], options: &Options) -> Result<Json, Fail> {
    fetch(path, query, options, if interactive() { 1 } else { 3 })
}

/// One attempt, for something the user is waiting on: interactive priority, no pace, no
/// backoff sleeps.
pub(crate) fn get_now(path: &str, query: &[(&str, &str)], options: &Options) -> Result<Json, Fail> {
    with_priority(Priority::Interactive, || fetch(path, query, options, 1))
}

/// Whether this thread's requests are something the person waits on.
pub(crate) fn interactive() -> bool {
    current_priority() == Priority::Interactive
}

/// The job's background pace between two OpenAlex requests (reserved, waited outside a lock).
static OPENALEX_PACE: Pacer = Pacer::new(PACE);
/// The job's background pace between two Crossref searches.
static CROSSREF_SEARCH_PACE: Pacer = Pacer::new(CROSSREF_PACE);

/// A pause before a retry: none when it would outlast this thread's deadline (the run's
/// budget), which then gives up at once.
pub(crate) fn may_sleep(delay: Duration) -> bool {
    current_deadline().is_none_or(|deadline| Instant::now() + delay <= deadline)
}

/// Waits for the job's own pace unless the person waits on this request. False when the pace
/// would outlast the run's budget.
pub(crate) fn paced(pacer: &Pacer) -> bool {
    interactive() || pacer.wait(current_deadline(), &key_safe_http::CancellationToken::active())
}

fn fetch(path: &str, query: &[(&str, &str)], options: &Options, attempts: usize) -> Result<Json, Fail> {
    if let Some(dir) = fixtures() {
        return fixture(&dir, path, query);
    }
    let send = |path: &str, query: &[(&str, &str)], mailto: &str, key: Option<&str>| {
        if !paced(&OPENALEX_PACE) {
            return Err("OpenAlex: the run's time is up".to_string());
        }
        // The same OpenAlex requests as web search (base URL, polite pool, key, transport),
        // through the host's `web.openalex` seam.
        let transport = TRANSPORT.lock().unwrap_or_else(|e| e.into_inner()).clone().ok_or("OpenAlex: web search is not available")?;
        let params: Vec<[&str; 2]> = query.iter().map(|(k, v)| [*k, *v]).collect();
        let answer = transport("request", &json!({ "path": path, "params": params, "mailto": mailto, "key": key })).map_err(|e| format!("OpenAlex: {}", e.message))?;
        Ok(key_reference::OpenAlexResponse {
            status: answer["status"].as_u64().unwrap_or(0) as u16,
            retry_after: answer["retryAfterMs"].as_u64().map(Duration::from_millis),
            remaining: answer["remaining"].as_u64(),
            body: answer["body"].as_str().unwrap_or_default().as_bytes().to_vec(),
        })
    };
    fetch_with(&send, &thread::sleep, path, query, options, attempts)
}

/// Web search's OpenAlex client (the host's `web.openalex` seam), set when an instance starts.
static TRANSPORT: Mutex<Option<key_plugin::Service>> = Mutex::new(None);

pub(crate) fn set_transport(service: Option<key_plugin::Service>) {
    *TRANSPORT.lock().unwrap_or_else(|e| e.into_inner()) = service;
}

type Request<'a> = dyn Fn(&str, &[(&str, &str)], &str, Option<&str>) -> Result<key_reference::OpenAlexResponse, String> + 'a;

/// The keyless request first; the same request with the user's key only when OpenAlex limits
/// or refuses it, or stays busy through the retries (see the top of this file).
fn fetch_with(send: &Request<'_>, sleep: &dyn Fn(Duration), path: &str, query: &[(&str, &str)], options: &Options, attempts: usize) -> Result<Json, Fail> {
    let key = options.api_key.as_deref().map(str::trim).filter(|k| !k.is_empty());
    let Some(key) = key else {
        return attempt(send, sleep, path, query, options, None, attempts, false).map_err(|(fail, _)| fail);
    };
    if options.key_always {
        return attempt(send, sleep, path, query, options, Some(key), attempts, false).map_err(|(fail, _)| fail);
    }
    match attempt(send, sleep, path, query, options, None, attempts, true) {
        Err((_, true)) => attempt(send, sleep, path, query, options, Some(key), attempts, false).map_err(|(fail, _)| fail),
        other => other.map_err(|(fail, _)| fail),
    }
}

/// One request, retried with backoff while OpenAlex is busy. The flag on an error says whether
/// a key could help; `hand_over` gives up at the first rate limit so the keyed request goes
/// at once rather than after the waits.
#[allow(clippy::too_many_arguments)]
fn attempt(send: &Request<'_>, sleep: &dyn Fn(Duration), path: &str, query: &[(&str, &str)], options: &Options, key: Option<&str>, attempts: usize, hand_over: bool) -> Result<Json, (Fail, bool)> {
    let mut delay = Duration::from_secs(1);
    for n in 0..attempts {
        let answer = send(path, query, &options.mailto, key);
        if key.is_some() {
            count_key_use(&answer);
        }
        let busy = match answer {
            Ok(response) => match response.status {
                200..=299 => return serde_json::from_slice(&response.body).map_err(|e| (Fail::Error(format!("OpenAlex sent an unreadable answer: {e}")), false)),
                404 => return Err((Fail::NotFound, false)),
                401 | 402 | 403 if key.is_some() => return Err((Fail::Error(format!("OpenAlex refused the API key (HTTP {})", response.status)), false)),
                401 | 402 | 403 => return Err((Fail::Error(format!("OpenAlex refused the request (HTTP {})", response.status)), true)),
                429 if hand_over => return Err((Fail::Busy("OpenAlex is limiting requests (HTTP 429)".into()), true)),
                429 | 500..=599 => {
                    delay = response.retry_after.map_or(delay, |d| d.min(Duration::from_secs(60)));
                    format!("OpenAlex is busy (HTTP {})", response.status)
                }
                status => return Err((Fail::Error(format!("OpenAlex returned HTTP {status}")), false)),
            },
            Err(error) => redact(&error, key),
        };
        // The last attempt, or a wait that would outlast the run's budget: busy, try later.
        if n + 1 == attempts || !may_sleep(delay) {
            return Err((Fail::Busy(busy), true));
        }
        sleep(delay);
        delay *= 2;
    }
    Err((Fail::Busy("OpenAlex did not answer".into()), true))
}

/// An error never quotes the key (a URL in a message would carry it).
fn redact(message: &str, key: Option<&str>) -> String {
    match key {
        Some(key) if !key.is_empty() => message.replace(key, "••••"),
        _ => message.to_string(),
    }
}

#[derive(Default)]
struct KeyUsage {
    requests: u64,
    failures: u64,
    last_error: Option<String>,
    last_at: Option<i64>,
    remaining: Option<u64>,
    invalid: bool,
}
static KEY_USAGE: Mutex<KeyUsage> = Mutex::new(KeyUsage { requests: 0, failures: 0, last_error: None, last_at: None, remaining: None, invalid: false });

fn count_key_use(answer: &Result<key_reference::OpenAlexResponse, String>) {
    let mut usage = KEY_USAGE.lock().unwrap_or_else(|e| e.into_inner());
    usage.requests += 1;
    usage.last_at = Some(key_store::now_ms());
    match answer {
        Ok(response) if (200..300).contains(&response.status) || response.status == 404 => {
            if response.remaining.is_some() {
                usage.remaining = response.remaining;
            }
        }
        Ok(response) => {
            usage.failures += 1;
            usage.invalid |= matches!(response.status, 401 | 403);
            usage.last_error = Some(match response.status {
                401 | 403 => "OpenAlex refused the API key".into(),
                429 => "OpenAlex is limiting requests with this key".into(),
                status => format!("OpenAlex returned HTTP {status}"),
            });
            if response.remaining.is_some() {
                usage.remaining = response.remaining;
            }
        }
        Err(_) => {
            usage.failures += 1;
            usage.last_error = Some("Couldn't reach OpenAlex".into());
        }
    }
}

/// The counts since the last call, which starts them again.
fn take_key_usage() -> Json {
    let usage = std::mem::take(&mut *KEY_USAGE.lock().unwrap_or_else(|e| e.into_inner()));
    json!({ "requests": usage.requests, "failures": usage.failures, "lastError": usage.last_error, "lastAt": usage.last_at, "remaining": usage.remaining, "invalid": usage.invalid })
}

/// Recorded responses: `works/W1` reads W1.json; `works/doi:…`, `works/pmid:…` and
/// `authors/orcid:…` search the records; a `works` list filtered by `openalex:` ids
/// collects them from works-batch.json and the W files.
fn fixture(dir: &std::path::Path, path: &str, query: &[(&str, &str)]) -> Result<Json, Fail> {
    let read = |name: &str| -> Option<Json> { std::fs::read_to_string(dir.join(name)).ok().and_then(|t| serde_json::from_str(&t).ok()) };
    let records = || -> Vec<Json> {
        let mut all: Vec<Json> = std::fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
            .filter_map(|e| std::fs::read_to_string(e.path()).ok())
            .filter_map(|t| serde_json::from_str::<Json>(&t).ok())
            .filter(|v| v.get("id").is_some())
            .collect();
        if let Some(batch) = read("works-batch.json") {
            all.extend(batch["results"].as_array().cloned().unwrap_or_default());
        }
        all
    };
    let short = |v: &Json| v.get("id").and_then(Json::as_str).map(|id| id.rsplit('/').next().unwrap_or("").to_string()).unwrap_or_default();
    let (collection, key) = path.trim_matches('/').split_once('/').unwrap_or((path.trim_matches('/'), ""));
    if collection == "works" && key.is_empty() {
        let filter = query.iter().find(|(k, _)| *k == "filter").map(|(_, v)| *v).unwrap_or("");
        let results: Vec<Json> = if let Some(ids) = filter.strip_prefix("openalex:") {
            let ids: Vec<&str> = ids.split('|').collect();
            let mut seen = std::collections::HashSet::new();
            records().into_iter().filter(|r| ids.contains(&short(r).as_str()) && seen.insert(short(r))).collect()
        } else if let Some(dois) = filter.strip_prefix("doi:") {
            let dois: Vec<String> = dois.split('|').map(str::to_ascii_lowercase).collect();
            records().into_iter().filter(|r| r.get("doi").and_then(Json::as_str).is_some_and(|d| dois.iter().any(|x| d.to_ascii_lowercase().ends_with(x.as_str())))).collect()
        } else if let Some(ids) = filter.strip_prefix("cites:") {
            // std-B (citation searching): the works whose reference lists name any of these.
            let ids: Vec<String> = ids.split('|').map(str::to_ascii_uppercase).collect();
            let mut seen = std::collections::HashSet::new();
            records()
                .into_iter()
                .filter(|r| r["referenced_works"].as_array().is_some_and(|refs| refs.iter().filter_map(Json::as_str).any(|w| ids.contains(&w.rsplit('/').next().unwrap_or(w).to_ascii_uppercase()))) && seen.insert(short(r)))
                .collect()
        } else if let Some(title) = filter.strip_prefix("title.search:") {
            // Like OpenAlex's search, loose: what to accept is the caller's decision.
            records().into_iter().filter(|r| r.get("display_name").and_then(Json::as_str).is_some_and(|t| title_similarity(t, title) >= 0.6)).take(5).collect()
        } else {
            Vec::new()
        };
        return Ok(json!({ "results": results }));
    }
    if let Some(found) = read(&format!("{key}.json")) {
        return Ok(found);
    }
    if let Some(found) = records().into_iter().find(|r| short(r) == key) {
        return Ok(found);
    }
    let (scheme, value) = key.split_once(':').ok_or(Fail::NotFound)?;
    let value = value.to_ascii_lowercase();
    records()
        .into_iter()
        .find(|r| {
            let field = match scheme {
                "doi" => r.get("doi"),
                "pmid" => r.get("ids").and_then(|i| i.get("pmid")),
                "orcid" => r.get("orcid"),
                _ => None,
            };
            field.and_then(Json::as_str).is_some_and(|f| f.to_ascii_lowercase().ends_with(&value))
        })
        .ok_or(Fail::NotFound)
}

fn bare_doi(doi: &str) -> String {
    key_store::normalize::doi_or_text(doi)
}

/// The work for a source: by OpenAlex id, DOI (as read from an added PDF, then its other
/// readings) or PMID, else by title. A title search result is accepted only when it is
/// clearly the same work (key_store::accept_title); the second value is that match's score.
pub(crate) fn find_work(job: &EnrichJob, options: &Options, record: Option<&Identification>, surnames: &[String]) -> Result<(Json, Option<(f64, &'static str)>), Fail> {
    let fields = [("select", WORK_FIELDS)];
    let doi = job.doi.as_deref().map(bare_doi).filter(|d| d.starts_with("10."));
    let alternates = record.filter(|r| r.doi.is_some() && r.doi == doi).map(|r| r.alternates.clone()).unwrap_or_default();
    let ids = [job.openalex_id.as_deref().filter(|w| w.starts_with('W')).map(String::from)]
        .into_iter()
        .chain(doi.into_iter().chain(alternates).map(|d| Some(format!("doi:{d}"))))
        .chain([job.pmid.as_deref().map(str::trim).filter(|p| !p.is_empty()).map(|p| format!("pmid:{p}"))]);
    let mut last = Fail::NotFound;
    for id in ids.flatten() {
        match get(&format!("works/{id}"), &fields, options) {
            Err(Fail::NotFound) => continue,
            Err(fail) => last = fail,
            Ok(found) => return Ok((found, None)),
        }
    }
    if !matches!(last, Fail::NotFound) {
        return Err(last);
    }
    // No identifier worked: the titles read from the PDF, else the source's own title.
    let placeholder = record.and_then(|r| r.placeholder.as_deref());
    let titles: Vec<String> = match record.map(|r| r.titles.clone()).unwrap_or_default() {
        titles if !titles.is_empty() => titles,
        _ => job.title.iter().map(|t| t.trim().to_string()).filter(|t| t.chars().count() >= 12 && Some(t.as_str()) != placeholder).collect(),
    };
    let context = TitleContext { year: job.year, surnames: surnames.to_vec(), page_text: record.and_then(|r| r.first_page.clone()) };
    let mut best: Option<(f64, Json)> = None;
    for title in titles.iter().take(3) {
        let filter = format!("title.search:{}", title.replace([',', '|', ':'], " "));
        let page = get("works", &[("filter", &filter), ("per-page", "8"), ("select", WORK_FIELDS)], options)?;
        for work in page["results"].as_array().into_iter().flatten() {
            let candidate = TitleCandidate {
                title: work["display_name"].as_str().unwrap_or("").to_string(),
                year: work["publication_year"].as_i64(),
                surnames: work["authorships"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|a| a["author"]["display_name"].as_str())
                    .filter_map(|name| name.split_whitespace().last().map(String::from))
                    .collect(),
            };
            if let Some(score) = accept_title(title, &candidate, &context) {
                if best.as_ref().is_none_or(|(b, _)| score > *b) {
                    best = Some((score, work.clone()));
                }
            }
        }
        if best.is_some() {
            break;
        }
    }
    if let Some((score, work)) = best {
        return Ok((work, Some((score, "title"))));
    }
    // OpenAlex has nothing by these titles: Crossref's search, held to the same test, and the
    // work by the DOI it gives.
    for title in titles.iter().take(2) {
        let Some((score, doi)) = crossref_match(title, &context, options)? else { continue };
        return match get(&format!("works/doi:{doi}"), &fields, options) {
            Ok(work) => Ok((work, Some((score, "crossref")))),
            Err(Fail::NotFound) => Err(Fail::Unlisted { doi, score, via: "crossref" }),
            Err(fail) => Err(fail),
        };
    }
    // Neither has it by title: Semantic Scholar's title match (the reader's own lookup of a
    // reference), held to the same test, and the work by the DOI it gives.
    for title in titles.iter().take(2) {
        let Some((score, doi)) = semantic_match(title, &context)? else { continue };
        return match get(&format!("works/doi:{doi}"), &fields, options) {
            Ok(work) => Ok((work, Some((score, "semantic-scholar")))),
            Err(Fail::NotFound) => Err(Fail::Unlisted { doi, score, via: "semantic-scholar" }),
            Err(fail) => Err(fail),
        };
    }
    Err(Fail::NotFound)
}

/// The DOI of the work Semantic Scholar matches to `title`, when it is clearly that work
/// (key_store::accept_title: the title, and the year or an author where they are known). A
/// work it knows only from arXiv goes by arXiv's DOI.
fn semantic_match(title: &str, context: &TitleContext) -> Result<Option<(f64, String)>, Fail> {
    let found = if let Some(dir) = fixtures() {
        // Recorded: semantic-scholar.json is one answer of the match endpoint.
        std::fs::read_to_string(dir.join("semantic-scholar.json"))
            .ok()
            .and_then(|t| serde_json::from_str::<Json>(&t).ok())
            .and_then(|v| key_reference::semantic_scholar_match_of(&v))
            .filter(|m| title_similarity(&m.title, title) >= 0.6)
    } else {
        match key_reference::semantic_scholar_title_match(title) {
            Ok(found) => found,
            // Its shared pool is often busy: the source is tried again later, like any other.
            Err(error) if error.contains("rate limited") => return Err(Fail::Busy(error)),
            Err(_) => None,
        }
    };
    let Some(found) = found else { return Ok(None) };
    let Some(doi) = found.doi.as_deref().map(bare_doi).filter(|d| d.starts_with("10.")).or_else(|| found.arxiv_id.as_ref().map(|id| format!("10.48550/arxiv.{}", id.to_lowercase()))) else {
        return Ok(None);
    };
    let candidate = TitleCandidate { title: found.title, year: found.year, surnames: found.surnames };
    Ok(accept_title(title, &candidate, context).map(|score| (score, doi)))
}

/// The DOI of the Crossref work that is clearly the one titled `title` (key_store::accept_title).
fn crossref_match(title: &str, context: &TitleContext, options: &Options) -> Result<Option<(f64, String)>, Fail> {
    let items = crossref_search(title, options)?;
    let mut best: Option<(f64, String)> = None;
    for item in &items {
        let Some(doi) = item["DOI"].as_str().map(bare_doi).filter(|d| d.starts_with("10.")) else { continue };
        let year = ["issued", "published", "published-print", "published-online"]
            .iter()
            .find_map(|k| item[*k]["date-parts"][0][0].as_i64());
        let candidate = TitleCandidate {
            title: item["title"][0].as_str().unwrap_or("").to_string(),
            year,
            surnames: item["author"].as_array().into_iter().flatten().filter_map(|a| a["family"].as_str().or(a["name"].as_str()).map(String::from)).collect(),
        };
        if let Some(score) = accept_title(title, &candidate, context) {
            if best.as_ref().is_none_or(|(b, _)| score > *b) {
                best = Some((score, doi));
            }
        }
    }
    Ok(best)
}

/// Crossref's bibliographic search for a title: a few candidates, paced a second apart
/// (Crossref's polite pool asks for little), retried with backoff when it is busy.
fn crossref_search(title: &str, options: &Options) -> Result<Vec<Json>, Fail> {
    let query = [("query.bibliographic", title), ("rows", "5"), ("select", "DOI,title,author,issued,published,published-print,published-online")];
    if let Some(dir) = fixtures() {
        // Recorded: crossref.json lists items; the search is loose like Crossref's.
        let items: Vec<Json> = std::fs::read_to_string(dir.join("crossref.json"))
            .ok()
            .and_then(|t| serde_json::from_str::<Json>(&t).ok())
            .and_then(|v| v["message"]["items"].as_array().cloned())
            .unwrap_or_default();
        return Ok(items.into_iter().filter(|i| i["title"][0].as_str().is_some_and(|t| title_similarity(t, title) >= 0.6)).take(5).collect());
    }
    let mut delay = Duration::from_secs(2);
    let attempts = if interactive() { 1 } else { 3 };
    for attempt in 0..attempts {
        if !paced(&CROSSREF_SEARCH_PACE) {
            return Err(Fail::Busy("Crossref: the run's time is up".into()));
        }
        let busy = match key_reference::crossref_get("works", &query, Some(&options.mailto)) {
            Ok(response) => match response.status {
                200..=299 => {
                    let value: Json = serde_json::from_slice(&response.body).map_err(|e| Fail::Error(format!("Crossref sent an unreadable answer: {e}")))?;
                    return Ok(value["message"]["items"].as_array().cloned().unwrap_or_default());
                }
                404 => return Ok(Vec::new()),
                429 | 500..=599 => {
                    delay = response.retry_after.map_or(delay, |d| d.min(Duration::from_secs(60)));
                    format!("Crossref is busy (HTTP {})", response.status)
                }
                status => return Err(Fail::Error(format!("Crossref returned HTTP {status}"))),
            },
            Err(error) => error,
        };
        if attempt + 1 == attempts || !may_sleep(delay) {
            return Err(Fail::Busy(busy));
        }
        thread::sleep(delay);
        delay *= 2;
    }
    Err(Fail::Busy("Crossref did not answer".into()))
}

/// Looks one source up and stores what OpenAlex knows, then the details of what it cites.
/// An added PDF identified as a work the library holds without a file joins that source;
/// its file-name title gives way to the work's.
/// A lookup's outcome on the source: a failure is recorded, busy ones tried again later.
fn settle(store: &Store, job: &EnrichJob, result: Result<(), Fail>) {
    if let Err(fail) = result {
        let (status, retry) = match &fail {
            Fail::NotFound | Fail::Unlisted { .. } => ("not_found", None),
            // Busy: back off 1, 2, 4 … minutes, then give up until asked again.
            _ if job.attempts + 1 < ATTEMPTS => ("failed", Some(key_store::now_ms() + 60_000 * (1 << job.attempts.clamp(0, 10)))),
            _ => ("failed", None),
        };
        let _ = store.enrichment_failed(&job.id, status, &fail.message(), retry);
    }
}

/// Whether a value can go in a `|`-joined OpenAlex filter.
fn batch_value(id: &str) -> bool {
    !id.is_empty() && !id.contains(['|', ',', '&'])
}

/// One request per filter for a batch of sources: their works by OpenAlex id, then by DOI,
/// keyed by source. A source missing here is looked up on its own (`enrich`).
pub(crate) fn batch_works(jobs: &[EnrichJob], options: &Options) -> std::collections::HashMap<String, Json> {
    let mut out = std::collections::HashMap::new();
    let short = |v: &Json| v["id"].as_str().map(|id| id.rsplit('/').next().unwrap_or("").to_string()).unwrap_or_default();
    let by_id: Vec<(&EnrichJob, String)> = jobs.iter().filter_map(|j| j.openalex_id.as_deref().filter(|w| w.starts_with('W') && batch_value(w)).map(|w| (j, w.to_string()))).collect();
    if !by_id.is_empty() {
        let mut ids: Vec<&str> = by_id.iter().map(|(_, w)| w.as_str()).collect();
        ids.sort_unstable();
        ids.dedup();
        let filter = format!("openalex:{}", ids.join("|"));
        if let Ok(page) = get("works", &[("filter", &filter), ("per-page", "50"), ("select", WORK_FIELDS)], options) {
            for work in page["results"].as_array().into_iter().flatten() {
                let w = short(work);
                for (job, _) in by_id.iter().filter(|(_, id)| *id == w) {
                    out.insert(job.id.clone(), work.clone());
                }
            }
        }
    }
    let by_doi: Vec<(&EnrichJob, String)> = jobs
        .iter()
        .filter(|j| !out.contains_key(&j.id))
        .filter_map(|j| j.doi.as_deref().map(bare_doi).map(|d| d.to_ascii_lowercase()).filter(|d| d.starts_with("10.") && batch_value(d)).map(|d| (j, d)))
        .collect();
    if !by_doi.is_empty() {
        let mut dois: Vec<&str> = by_doi.iter().map(|(_, d)| d.as_str()).collect();
        dois.sort_unstable();
        dois.dedup();
        let filter = format!("doi:{}", dois.join("|"));
        if let Ok(page) = get("works", &[("filter", &filter), ("per-page", "50"), ("select", WORK_FIELDS)], options) {
            for work in page["results"].as_array().into_iter().flatten() {
                let Some(doi) = work["doi"].as_str().map(bare_doi).map(|d| d.to_ascii_lowercase()) else { continue };
                for (job, _) in by_doi.iter().filter(|(_, d)| *d == doi) {
                    out.insert(job.id.clone(), work.clone());
                }
            }
        }
    }
    out
}

/// Stores a work a batched request found for the source (as `enrich` does once it has it).
pub(crate) fn enrich_found(store: &Store, job: &EnrichJob, work: Json, options: &Options) -> Result<(), Fail> {
    let source = store.source(&job.id).map_err(Fail::Error)?;
    store_work(store, job, source.as_ref(), work, None, options)
}

pub fn enrich(store: &Store, job: &EnrichJob, options: &Options) -> Result<(), Fail> {
    let record = store.identification(&job.id).map_err(Fail::Error)?;
    let source = store.source(&job.id).map_err(Fail::Error)?;
    let surnames: Vec<String> = source.iter().flat_map(|s| s.creators.iter()).filter_map(|c| c.family.clone().or_else(|| c.literal.clone())).collect();
    let (work, score) = match find_work(job, options, record.as_ref(), &surnames) {
        // Only Crossref (or Semantic Scholar) knows the work: its DOI is attached (when the
        // source has none) and the source counts as looked up; OpenAlex may list it later.
        Err(Fail::Unlisted { doi, score, via }) => {
            let has_doi = source.as_ref().is_some_and(|s| s.field("doi").is_some_and(|d| !d.trim().is_empty()));
            if !has_doi && source.is_some() {
                let mut patch = serde_json::Map::new();
                patch.insert("doi".into(), json!(doi));
                store.update_source(&job.id, &patch).map_err(Fail::Error)?;
                let mut record = record.unwrap_or_default();
                record.via = Some(via.into());
                record.score = Some(score);
                record.doi = Some(doi.clone());
                store.set_identification(&job.id, &record).map_err(Fail::Error)?;
            }
            return Err(Fail::Unlisted { doi, score, via });
        }
        found => found?,
    };
    store_work(store, job, source.as_ref(), work, score, options)
}

/// Stores the work found for a source, then the details of what it cites.
fn store_work(store: &Store, job: &EnrichJob, source: Option<&key_store::Source>, work: Json, score: Option<(f64, &'static str)>, options: &Options) -> Result<(), Fail> {
    let work_id = work["id"].as_str().map(|w| w.rsplit('/').next().unwrap_or("").to_string());
    let work_doi = work["doi"].as_str().map(bare_doi);
    let mut id = job.id.clone();
    if source.is_some_and(|s| s.file_path().is_some()) {
        if let Some(reference) = store.file_less_source_for(&job.id, work_id.as_deref(), work_doi.as_deref()).map_err(Fail::Error)? {
            store.adopt_file(&reference, &job.id).map_err(Fail::Error)?;
            id = reference;
        }
    }
    store.apply_openalex_work(&id, &work).map_err(Fail::Error)?;
    if let Some(mut record) = store.identification(&id).map_err(Fail::Error)? {
        if let Some((score, via)) = score {
            record.via = Some(via.into());
            record.score = Some(score);
            record.doi = work_doi.clone();
        } else if let (Some(read), Some(actual)) = (record.doi.clone(), work_doi.clone()) {
            // Found through another reading of the printed DOI: OpenAlex's is the right one.
            if read != actual && store.correct_doi(&id, &read, &actual).map_err(Fail::Error)? {
                record.doi = Some(actual);
            }
        }
        store.set_identification(&id, &record).map_err(Fail::Error)?;
        if let Some(title) = work["display_name"].as_str().or(work["title"].as_str()) {
            store.adopt_title(&id, title).map_err(Fail::Error)?;
        }
    }
    for _ in 0..4 {
        let ids = store.cites_without_details(&id, 50).map_err(Fail::Error)?;
        if ids.is_empty() {
            break;
        }
        let filter = format!("openalex:{}", ids.join("|"));
        let page = match get("works", &[("filter", &filter), ("per-page", "50"), ("select", CITED_FIELDS)], options) {
            Ok(page) => page,
            // The work itself is stored; the titles of what it cites can come another time.
            Err(_) => break,
        };
        let works = page["results"].as_array().cloned().unwrap_or_default();
        store.apply_openalex_cited(&id, &works).map_err(Fail::Error)?;
        if works.is_empty() {
            break;
        }
    }
    Ok(())
}

fn stale(fetched: Option<i64>) -> bool {
    fetched.is_none_or(|at| key_store::now_ms() - at > STALE_MS)
}

/// Works as OpenAlex lists them, each with the library source it is (if any).
fn described(store: &Store, ids: &[String], options: &Options) -> Result<Vec<Json>, String> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let filter = format!("openalex:{}", ids.iter().take(50).cloned().collect::<Vec<_>>().join("|"));
    let page = get_now("works", &[("filter", &filter), ("per-page", "50"), ("select", CITED_FIELDS)], options).map_err(|f| f.message())?;
    let mut out = Vec::new();
    for work in page["results"].as_array().into_iter().flatten() {
        let id = work["id"].as_str().map(|i| i.rsplit('/').next().unwrap_or("").to_string()).unwrap_or_default();
        let doi = work["doi"].as_str().map(bare_doi);
        let names: Vec<&str> = work["authorships"].as_array().into_iter().flatten().filter_map(|a| a["author"]["display_name"].as_str()).collect();
        out.push(json!({
            "openalexId": id,
            "title": work["display_name"],
            "byline": match names.len() { 0 => String::new(), 1 | 2 => names.join(", "), _ => format!("{} et al.", names[0]) },
            "year": work["publication_year"],
            "doi": doi,
            "container": work["primary_location"]["source"]["display_name"],
            "matchedSourceId": store.source_for_work(Some(&id), doi.as_deref())?,
        }));
    }
    Ok(out)
}

/// The plugin's lookup commands (OpenAlex, Crossref, cached metrics, cited works).
pub fn dispatch(openalex: &Lookups, command: &str, args: &Json) -> Option<Result<Json, String>> {
    let store = &openalex.store;
    // The typed metrics actions name their kind by action (key-actions' adapters did this).
    let kind_args;
    let (command, args) = match command {
        "metadata_refresh_source" | "metadata_refresh_person" | "metadata_refresh_venue" => {
            let mut with = args.clone();
            with["kind"] = json!(command.trim_start_matches("metadata_refresh_"));
            kind_args = with;
            ("store_refresh", &kind_args)
        }
        other => (other, args),
    };
    let result = match command {
        // "Enrich" on a source or a selection.
        "store_enrich" => arg::<Vec<String>>(args, "ids").and_then(|ids| {
            let count = store.request_enrichment(&ids)?;
            // The person asked: foreground work, at once (a run of the job picks up the rest).
            openalex.ask(&ids);
            json_output(count)
        }),
        "store_enrich_options" => (|| {
            if let Ok(mut options) = openalex.options.lock() {
                if let Some(auto) = arg::<Option<bool>>(args, "auto")? {
                    options.app_auto = auto;
                    options.auto = options.own_auto.unwrap_or(auto);
                }
                if let Some(mailto) = arg::<Option<String>>(args, "mailto")? {
                    options.mailto = Some(mailto.trim().to_string()).filter(|m| m.contains('@')).unwrap_or_else(|| DEFAULT_MAILTO.into());
                }
                if let Some(key) = arg::<Option<String>>(args, "apiKey")? {
                    options.api_key = Some(key.trim().to_string()).filter(|k| !k.is_empty());
                }
                if let Some(mode) = arg::<Option<String>>(args, "keyMode")? {
                    options.key_always = mode == "always";
                }
                *APP_OPTIONS.lock().unwrap_or_else(|e| e.into_inner()) = Some(options.clone());
            }
            openalex.wake();
            let options = openalex.options();
            json_output(json!({ "auto": options.auto, "mailto": options.mailto, "queue": store.enrichment_queue(options.auto)? }))
        })(),
        // What was asked with the user's key since the last read (Settings shows the usage).
        "store_key_usage" => json_output(take_key_usage()),
        // Cached counts (tier b), fetched again when stale and viewed. Without automatic
        // lookups only `force` (the user's Refresh) goes to the network.
        // Cached counts (tier b): answered at once with what is stored; when they are old (or
        // on the user's Refresh) they are fetched in the background and the page reads them
        // again. Without automatic lookups only `force` goes to the network.
        "store_refresh" => (|| {
            let kind: String = arg(args, "kind")?;
            let id: String = arg(args, "id")?;
            let force = arg::<Option<bool>>(args, "force")?.unwrap_or(false);
            let options = openalex.options();
            let allowed = force || options.auto;
            let (path, query): (Option<String>, &[(&str, &str)]) = match kind.as_str() {
                "person" => {
                    let person = store.person(&id)?.ok_or("Person not found")?;
                    let key = person.openalex_id.clone().or_else(|| person.orcid.as_ref().map(|o| format!("orcid:{o}")));
                    ((force || stale(person.metrics_at)).then_some(key).flatten().map(|k| format!("authors/{k}")), &[])
                }
                "venue" => {
                    let venue = store.venue(&id)?.ok_or("Journal not found")?;
                    ((force || stale(venue.metrics_at)).then_some(venue.openalex_id).flatten().map(|k| format!("sources/{k}")), &[])
                }
                _ => {
                    let source = store.source(&id)?.ok_or("Source not found")?;
                    let fetched = source.fields.get("metricsAt").and_then(Json::as_i64);
                    let work = source.field("openalexId").map(String::from);
                    ((force || stale(fetched)).then_some(work).flatten().map(|w| format!("works/{w}")), &[("select", "id,cited_by_count,fwci,is_retracted")])
                }
            };
            let refreshing = match path.filter(|_| allowed) {
                Some(path) => refresh_later(store.clone(), kind.clone(), id.clone(), path, query.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect(), options),
                None => false,
            };
            let mut value = match kind.as_str() {
                "person" => serde_json::to_value(store.person_page(&id)?),
                "venue" => serde_json::to_value(store.venue_page(&id)?),
                _ => serde_json::to_value(store.source(&id)?),
            }
            .map_err(|e| e.to_string())?;
            if let Some(object) = value.as_object_mut() {
                object.insert("refreshing".into(), json!(refreshing));
            }
            json_output(value)
        })(),
        // Not stored (tier c): citations by year and related works, when the user asks.
        "store_openalex_extra" => (|| {
            let kind: String = arg(args, "kind")?;
            let id: String = arg(args, "id")?;
            let options = openalex.options();
            let path = match kind.as_str() {
                "person" => {
                    let person = store.person(&id)?.ok_or("Person not found")?;
                    format!("authors/{}", person.openalex_id.or(person.orcid.map(|o| format!("orcid:{o}"))).ok_or("Not in OpenAlex yet")?)
                }
                "venue" => format!("sources/{}", store.venue(&id)?.ok_or("Journal not found")?.openalex_id.ok_or("Not in OpenAlex yet")?),
                _ => format!("works/{}", store.source(&id)?.ok_or("Source not found")?.field("openalexId").ok_or("Not in OpenAlex yet")?),
            };
            let select = if kind == "source" { "id,counts_by_year,related_works" } else { "id,counts_by_year" };
            let record = get_now(&path, &[("select", select)], &options).map_err(|f| f.message())?;
            let related: Vec<String> = record["related_works"].as_array().into_iter().flatten().filter_map(Json::as_str).map(|w| w.rsplit('/').next().unwrap_or("").to_string()).collect();
            json_output(json!({ "countsByYear": record["counts_by_year"], "related": described(store, &related, &options)? }))
        })(),
        // The titles of what a source cites, for the ones its lookup could not fetch (OpenAlex
        // was busy): asked for when its references are on screen. An error is retried there.
        "store_openalex_cited" => (|| {
            let id: String = arg(args, "id")?;
            let options = openalex.options();
            let mut filled = 0;
            for _ in 0..4 {
                let ids = store.cites_without_details(&id, 50)?;
                if ids.is_empty() {
                    break;
                }
                let filter = format!("openalex:{}", ids.join("|"));
                let page = get_now("works", &[("filter", &filter), ("per-page", "50"), ("select", CITED_FIELDS)], &options).map_err(|f| f.message())?;
                let works = page["results"].as_array().cloned().unwrap_or_default();
                store.apply_openalex_cited(&id, &works)?;
                filled += works.len();
                let returned: std::collections::HashSet<&str> = works.iter().filter_map(|w| w["id"].as_str()).map(|w| w.rsplit('/').next().unwrap_or("")).collect();
                let unknown: Vec<String> = ids.into_iter().filter(|w| !returned.contains(w.as_str())).collect();
                store.mark_cited_unknown(&id, &unknown)?;
            }
            json_output(json!({ "filled": filled, "remaining": store.cites_without_details(&id, 1)?.len() }))
        })(),
        // One cited or related work's abstract and links, when the user opens it (not stored).
        "store_openalex_work" => (|| {
            let work: String = arg(args, "openalexId")?;
            let options = openalex.options();
            let record = get_now(&format!("works/{work}"), &[("select", "id,doi,display_name,abstract_inverted_index,open_access,cited_by_count")], &options);
            let record = match record {
                Ok(record) => record,
                Err(Fail::NotFound) => return json_output(json!({ "abstract": null })),
                Err(fail) => return Err(fail.message()),
            };
            json_output(json!({
                "abstract": record.get("abstract_inverted_index").and_then(key_store::abstract_text),
                "doi": record["doi"].as_str().map(bare_doi),
                "title": record["display_name"],
                "oaUrl": record["open_access"]["oa_url"],
                "citedByCount": record["cited_by_count"],
            }))
        })(),
        // "Add to library" for a cited work that is not in it yet: a reference, looked up next.
        "store_add_work" => (|| {
            let work: String = arg(args, "openalexId")?;
            // The source move (key-store ingest.rs): what the caller shows of the work goes along
            // (`candidate`: authors, venue, abstract, link …); a source the library has is filled in.
            let mut candidate: key_store::ingest::Candidate = arg::<Option<key_store::ingest::Candidate>>(args, "candidate")?.unwrap_or_default();
            candidate.fields.insert("openalexId".into(), json!(work));
            for (key, name) in [("title", "title"), ("doi", "doi"), ("year", "year")] {
                if let Some(value) = args.get(name).filter(|v| !v.is_null()) {
                    candidate.fields.entry(key.to_string()).or_insert_with(|| value.clone());
                }
            }
            candidate.fields.entry("itemType".to_string()).or_insert_with(|| json!("article"));
            let collection: Option<String> = arg(args, "collectionId")?;
            let origin = args.get("origin").cloned().filter(Json::is_object).unwrap_or_else(|| json!({ "kind": "reader", "label": "a cited work" }));
            let request = key_store::ingest::IngestRequest { candidate, origin, target: key_store::ingest::Target { collection_id: collection, ..Default::default() }, ..Default::default() };
            let out = store.ingest(&request)?;
            let id = out.source_id.clone().ok_or("Could not add the work")?;
            if out.created {
                store.request_enrichment(std::slice::from_ref(&id))?;
            }
            openalex.focus(&id);
            openalex.wake();
            json_output(store.source(&id)?)
        })(),
        _ => return None,
    };
    Some(result)
}

/// Fetches cached counts on a thread of their own, once per item at a time. Answers whether
/// a fetch is running for it.
fn refresh_later(store: Store, kind: String, id: String, path: String, query: Vec<(String, String)>, options: Options) -> bool {
    static RUNNING: Mutex<Vec<String>> = Mutex::new(Vec::new());
    let key = format!("{kind}:{id}");
    {
        let mut running = RUNNING.lock().unwrap_or_else(|e| e.into_inner());
        if running.contains(&key) {
            return true;
        }
        running.push(key.clone());
    }
    let spawned = thread::Builder::new().name("key-openalex-refresh".into()).spawn(move || {
        // The page that asked is open: its counts are foreground work.
        key_store::priority::set_thread_class(key_store::priority::Class::Foreground);
        let query: Vec<(&str, &str)> = query.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
        if let Ok(record) = with_priority(Priority::High, || get(&path, &query, &options)) {
            let _ = match kind.as_str() {
                "person" => store.apply_openalex_author(&id, &record),
                "venue" => store.apply_openalex_venue(&id, &record),
                _ => store.apply_openalex_metrics(&id, &record),
            };
        }
        RUNNING.lock().unwrap_or_else(|e| e.into_inner()).retain(|k| *k != key);
    });
    spawned.is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use key_store::SourceInput;

    /// Recorded answers, one per request, and what each request carried.
    struct Recorded {
        answers: std::cell::RefCell<Vec<(u16, &'static str)>>,
        keys: std::cell::RefCell<Vec<Option<String>>>,
    }
    impl Recorded {
        fn new(answers: &[(u16, &'static str)]) -> Self {
            Self { answers: std::cell::RefCell::new(answers.iter().rev().cloned().collect()), keys: Default::default() }
        }
        fn send(&self, _path: &str, _query: &[(&str, &str)], _mailto: &str, key: Option<&str>) -> Result<key_reference::OpenAlexResponse, String> {
            self.keys.borrow_mut().push(key.map(String::from));
            let (status, body) = self.answers.borrow_mut().pop().expect("an answer for every request");
            Ok(key_reference::OpenAlexResponse { status, retry_after: None, remaining: (status == 200 && key.is_some()).then_some(41), body: body.as_bytes().to_vec() })
        }
    }
    const WORK: &str = r#"{"id":"https://openalex.org/W1","display_name":"A work"}"#;
    const LIMITED: &str = r#"{"error":"Rate limit exceeded"}"#;

    /// The usage counts are one per process; these tests take turns.
    static USAGE_TESTS: Mutex<()> = Mutex::new(());

    /// The fixtures setting and the OpenAlex transport are one per process; these tests take turns.
    static OPENALEX_ROUTE: Mutex<()> = Mutex::new(());

    /// A lookup the person asked for is foreground work: it runs at once on its own thread at
    /// interactive priority, 50 DOIs to a request, and every source is filled in.
    #[test]
    fn asked_lookups_go_to_openalex_fifty_at_a_time_at_interactive_priority() {
        let _turn = OPENALEX_ROUTE.lock().unwrap_or_else(|e| e.into_inner());
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let calls: Arc<Mutex<Vec<(String, usize, bool)>>> = Default::default();
        let record = calls.clone();
        set_transport(Some(Arc::new(move |_method: &str, args: &Json| {
            let filter = args["params"].as_array().into_iter().flatten().find(|p| p[0] == "filter").and_then(|p| p[1].as_str()).unwrap_or("").to_string();
            let dois: Vec<String> = filter.strip_prefix("doi:").map(|d| d.split('|').map(String::from).collect()).unwrap_or_default();
            record.lock().unwrap().push((args["path"].as_str().unwrap_or("").to_string(), dois.len(), interactive()));
            let results: Vec<Json> = dois
                .iter()
                .map(|d| json!({"id": format!("https://openalex.org/W{}", d.rsplit('.').next().unwrap()), "doi": format!("https://doi.org/{d}"), "display_name": format!("Work {d}"), "publication_year": 2001}))
                .collect();
            Ok(json!({"status": 200, "body": json!({"results": results}).to_string()}))
        })));
        let ids: Vec<String> = (0..120)
            .map(|i| store.insert_source(input(json!({"kind": "reference", "title": format!("Untitled {i}"), "doi": format!("10.5555/t.{i}")}))).unwrap().id)
            .collect();
        store.request_enrichment(&ids).unwrap();
        let lookups = Lookups::start(store.clone(), Seams::default());
        let begun = Instant::now();
        lookups.ask(&ids);
        while lookups.asked_pending() && begun.elapsed() < Duration::from_secs(20) {
            thread::sleep(Duration::from_millis(10));
        }
        set_transport(None);
        for id in &ids {
            let source = store.source(id).unwrap().unwrap();
            assert!(source.field("openalexId").is_some_and(|w| w.starts_with('W')), "{id} looked up");
        }
        let calls = calls.lock().unwrap();
        assert_eq!(calls.iter().map(|c| c.1).collect::<Vec<_>>(), [50, 50, 20], "one request per 50 DOIs");
        assert!(calls.iter().all(|(path, _, interactive)| path == "works" && *interactive), "{calls:?}");
    }

    /// The scheduler's job: a run with nothing to look up answers at once with the idle pace;
    /// a wake asks the scheduler once (until the run starts), and one during a run makes the
    /// run answer the shortest pace.
    #[test]
    fn the_lookups_job_keeps_the_workers_pace_and_asks_the_scheduler_once() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let asked: Arc<Mutex<Vec<Json>>> = Default::default();
        let record = asked.clone();
        let jobs: key_plugin::Service = Arc::new(move |method: &str, args: &Json| {
            if method == "runNow" {
                record.lock().unwrap().push(args.clone());
                return Ok(json!({ "asked": true }));
            }
            Ok(Json::Null)
        });
        let lookups = Lookups::start(store, Seams { jobs: Some(jobs), ..Default::default() });
        let begun = Instant::now();
        assert_eq!(lookups.run()["nextRunInMs"], 30_000, "nothing waits: in 30 seconds");
        assert!(begun.elapsed() < Duration::from_secs(1), "a run with nothing to do yields at once");
        lookups.wake();
        lookups.wake();
        assert_eq!(*asked.lock().unwrap(), [json!({ "plugin": "org.key.metadata", "job": JOB })], "asked once until the run starts");
        assert_eq!(lookups.run()["nextRunInMs"], 30_000);
        // Asked again while a run is in flight: no new request, the run in flight answers "soon"
        // (a second run meanwhile does too, and leaves the work to it).
        lookups.running.store(true, Ordering::SeqCst);
        lookups.wake();
        assert_eq!(asked.lock().unwrap().len(), 1, "the run in flight covers it");
        assert!(lookups.again.load(Ordering::SeqCst));
        assert_eq!(lookups.run()["nextRunInMs"], 1_000);
        lookups.running.store(false, Ordering::SeqCst);
        assert_eq!(lookups.run()["nextRunInMs"], 30_000);
        // Turned off: nothing is asked.
        lookups.stop();
        lookups.wake();
        assert_eq!(asked.lock().unwrap().len(), 1);
    }

    fn keyed(always: bool) -> Options {
        Options { auto: true, app_auto: true, own_auto: None, mailto: DEFAULT_MAILTO.into(), api_key: Some("sk-test-1234".into()), key_always: always }
    }

    /// The keyed retry path, from recorded answers: limited without a key → asked again with it.
    #[test]
    fn a_rate_limited_keyless_request_is_sent_again_with_the_key_and_counted() {
        let _turn = USAGE_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        let _ = take_key_usage();
        let recorded = Recorded::new(&[(429, LIMITED), (200, WORK)]);
        let send = |p: &str, q: &[(&str, &str)], m: &str, k: Option<&str>| recorded.send(p, q, m, k);
        let work = fetch_with(&send, &|_| {}, "works/W1", &[], &keyed(false), 3).unwrap();
        assert_eq!(work["id"], "https://openalex.org/W1");
        assert_eq!(*recorded.keys.borrow(), vec![None, Some("sk-test-1234".to_string())]);
        let usage = take_key_usage();
        assert_eq!((usage["requests"].as_u64(), usage["failures"].as_u64(), usage["remaining"].as_u64()), (Some(1), Some(0), Some(41)));
        assert_eq!(take_key_usage()["requests"], 0, "reading clears the counts");

        // A keyless success never touches the key; without a key a limit just retries.
        let recorded = Recorded::new(&[(200, WORK)]);
        let send = |p: &str, q: &[(&str, &str)], m: &str, k: Option<&str>| recorded.send(p, q, m, k);
        fetch_with(&send, &|_| {}, "works/W1", &[], &keyed(false), 3).unwrap();
        assert_eq!(*recorded.keys.borrow(), vec![None]);
        let recorded = Recorded::new(&[(429, LIMITED), (429, LIMITED), (200, WORK)]);
        let send = |p: &str, q: &[(&str, &str)], m: &str, k: Option<&str>| recorded.send(p, q, m, k);
        let plain = Options { api_key: None, ..keyed(false) };
        fetch_with(&send, &|_| {}, "works/W1", &[], &plain, 3).unwrap();
        assert_eq!(recorded.keys.borrow().len(), 3);
        assert_eq!(take_key_usage()["requests"], 0);
    }

    #[test]
    fn always_sends_the_key_and_a_refused_key_is_reported_without_quoting_it() {
        let _turn = USAGE_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        let _ = take_key_usage();
        let recorded = Recorded::new(&[(200, WORK)]);
        let send = |p: &str, q: &[(&str, &str)], m: &str, k: Option<&str>| recorded.send(p, q, m, k);
        fetch_with(&send, &|_| {}, "works/W1", &[], &keyed(true), 3).unwrap();
        assert_eq!(*recorded.keys.borrow(), vec![Some("sk-test-1234".to_string())]);
        let recorded = Recorded::new(&[(503, LIMITED), (403, LIMITED)]);
        let send = |p: &str, q: &[(&str, &str)], m: &str, k: Option<&str>| recorded.send(p, q, m, k);
        let fail = fetch_with(&send, &|_| {}, "works/W1", &[], &keyed(false), 1).unwrap_err();
        assert!(fail.message().contains("refused the API key"));
        let usage = take_key_usage();
        assert_eq!((usage["requests"].as_u64(), usage["failures"].as_u64(), usage["invalid"].as_bool()), (Some(2), Some(1), Some(true)));
        assert!(!usage.to_string().contains("sk-test-1234"));
        assert_eq!(redact("GET https://api.openalex.org/works?api_key=sk-test-1234 failed", Some("sk-test-1234")), "GET https://api.openalex.org/works?api_key=•••• failed");
    }

    /// The run's budget holds inside a request: a Retry-After that would outlast it is not
    /// slept, the source is busy at once (and tried again later).
    #[test]
    fn a_retry_wait_never_outlasts_the_runs_budget() {
        let recorded = Recorded::new(&[(429, LIMITED), (200, WORK)]);
        let send = |p: &str, q: &[(&str, &str)], m: &str, k: Option<&str>| {
            let mut answer = recorded.send(p, q, m, k);
            if let Ok(response) = &mut answer {
                response.retry_after = Some(Duration::from_secs(60));
            }
            answer
        };
        let slept = std::cell::Cell::new(Duration::ZERO);
        let sleep = |d: Duration| slept.set(slept.get() + d);
        let plain = Options { api_key: None, ..keyed(false) };
        let fail = with_deadline(Instant::now() + Duration::from_secs(2), || fetch_with(&send, &sleep, "works/W1", &[], &plain, 3)).unwrap_err();
        assert!(matches!(fail, Fail::Busy(_)));
        assert_eq!(slept.get(), Duration::ZERO, "nothing slept past the deadline");
        assert_eq!(recorded.keys.borrow().len(), 1);
        // Without a deadline the same answer is waited out (the background job's own retries).
        let recorded = Recorded::new(&[(429, LIMITED), (200, WORK)]);
        let send = |p: &str, q: &[(&str, &str)], m: &str, k: Option<&str>| recorded.send(p, q, m, k);
        fetch_with(&send, &sleep, "works/W1", &[], &plain, 3).unwrap();
        assert_eq!(slept.get(), Duration::from_secs(1));
        assert!(run_deadline(Instant::now()) > Instant::now() + RUN_BUDGET);
    }

    /// Something the person waits on runs at interactive priority: one attempt, no pace.
    #[test]
    fn interactive_requests_skip_the_jobs_pace_and_retries() {
        // A pacer whose next slot is far away: background work waits (or gives up before the
        // deadline), the person's request does not wait at all.
        let pacer = Pacer::new(Duration::from_secs(30));
        pacer.reserve();
        let started = Instant::now();
        assert!(with_priority(Priority::Interactive, || paced(&pacer)));
        assert!(started.elapsed() < Duration::from_millis(50));
        assert!(!with_priority(Priority::Background, || with_deadline(Instant::now() + Duration::from_millis(50), || paced(&pacer))));
        assert!(with_priority(Priority::Interactive, interactive));
        assert!(!interactive());
    }

    fn input(value: Json) -> SourceInput {
        serde_json::from_value(value).unwrap()
    }

    /// Title searches and the joining of a reference, from recorded responses.
    #[test]
    fn an_added_pdf_found_by_title_takes_the_works_metadata_and_joins_its_reference() {
        let _turn = OPENALEX_ROUTE.lock().unwrap_or_else(|e| e.into_inner());
        let dir = tempfile::tempdir().unwrap();
        let fixtures = dir.path().join("fixtures");
        std::fs::create_dir_all(&fixtures).unwrap();
        let title = "Reduction of Time on the Ground Related to Real-Time Video Detection of Falls in Memory Care Facilities: Observational Study";
        let work = json!({
            "id": "https://openalex.org/W1", "doi": "https://doi.org/10.5555/falls", "display_name": title, "publication_year": 2021,
            "authorships": [{"author": {"display_name": "Eleonore Bayen"}}, {"author": {"display_name": "Shirley Nickels"}}]
        });
        let reply = json!({
            "id": "https://openalex.org/W2", "display_name": format!("Reply: {title}"), "publication_year": 2021,
            "authorships": [{"author": {"display_name": "A Critic"}}]
        });
        std::fs::write(fixtures.join("W1.json"), work.to_string()).unwrap();
        std::fs::write(fixtures.join("W2.json"), reply.to_string()).unwrap();
        // SAFETY: the only test in this binary that reads the fixtures setting.
        unsafe { std::env::set_var("KEY_OPENALEX_FIXTURES", &fixtures) };
        let store = Store::open(dir.path().join("library")).unwrap();
        let options = Options { auto: true, app_auto: true, own_auto: None, mailto: DEFAULT_MAILTO.into(), api_key: None, key_always: false };
        let reference = store.insert_source(input(json!({"kind": "reference", "title": "Falls paper (to read)", "doi": "10.5555/falls"}))).unwrap();
        let added = store.insert_source(input(json!({"kind": "pdf", "title": "Downloaded paper", "filePath": "/tmp/x.pdf", "fileHash": "h1"}))).unwrap();
        let record = Identification {
            placeholder: Some("Downloaded paper".into()),
            titles: vec!["Reduction of time on the ground related to real-time video detection of falls in memory care facilities".into()],
            first_page: Some("Original Paper\nReduction of Time on the Ground\nEleonore Bayen1,2, MD, PhD; Shirley Nickels3".into()),
            ..Default::default()
        };
        store.set_identification(&added.id, &record).unwrap();
        store.queue_lookup(&added.id).unwrap();
        let job = store.next_enrichment(true, &[reference.id.clone()]).unwrap().unwrap();
        let job = if job.id == added.id { job } else { EnrichJob { id: added.id.clone(), title: Some("Downloaded paper".into()), ..Default::default() } };
        enrich(&store, &job, &options).unwrap();
        assert!(store.source(&added.id).unwrap().is_none(), "joined the reference");
        let joined = store.source(&reference.id).unwrap().unwrap();
        assert_eq!((joined.field("openalexId"), joined.file_hash(), joined.title()), (Some("W1"), Some("h1"), "Falls paper (to read)"));
        assert_eq!(joined.field("identifiedBy"), Some("title"));

        // Another file of the same work with no reference to join: the work's title replaces
        // the file name. A title nothing was written like finds nothing.
        let second = store.insert_source(input(json!({"kind": "pdf", "title": "PUBMED 34137723", "filePath": "/tmp/y.pdf", "fileHash": "h2"}))).unwrap();
        let record = Identification { placeholder: Some("PUBMED 34137723".into()), titles: vec![title.into()], ..Default::default() };
        store.set_identification(&second.id, &record).unwrap();
        enrich(&store, &EnrichJob { id: second.id.clone(), title: Some("PUBMED 34137723".into()), ..Default::default() }, &options).unwrap();
        let named = store.source(&second.id).unwrap().unwrap();
        assert_eq!(named.title(), title);
        assert_eq!(named.creators.len(), 2);
        let third = store.insert_source(input(json!({"kind": "pdf", "title": "notes", "filePath": "/tmp/z.pdf"}))).unwrap();
        let record = Identification { titles: vec!["Falls in nursing homes and what to do about them".into()], ..Default::default() };
        store.set_identification(&third.id, &record).unwrap();
        assert!(matches!(enrich(&store, &EnrichJob { id: third.id.clone(), ..Default::default() }, &options), Err(Fail::NotFound)));

        // OpenAlex has no such title; Crossref does, with the author on the page: its DOI
        // leads to the OpenAlex work. A Crossref work OpenAlex does not list gives its DOI.
        let crossref = json!({"message": {"items": [
            {"DOI": "10.5555/FALLS", "title": ["Video detection of falls in memory care: a cohort"], "issued": {"date-parts": [[2021]]}, "author": [{"family": "Bayen"}]},
            {"DOI": "10.5555/unlisted", "title": ["Night-time wandering in memory care units"], "issued": {"date-parts": [[2020]]}, "author": [{"family": "Nickels"}]},
            {"DOI": "10.5555/other", "title": ["Night-time wandering in memory care units"], "issued": {"date-parts": [[2020]]}, "author": [{"family": "Someone"}]}
        ]}});
        std::fs::write(fixtures.join("crossref.json"), crossref.to_string()).unwrap();
        let page = "Original Paper\nEleonore Bayen1,2; Shirley Nickels3\n2021";
        let fourth = store.insert_source(input(json!({"kind": "pdf", "title": "scan 4", "filePath": "/tmp/w.pdf", "fileHash": "h4"}))).unwrap();
        let record = Identification { titles: vec!["Video detection of falls in memory care: a cohort".into()], first_page: Some(page.into()), ..Default::default() };
        store.set_identification(&fourth.id, &record).unwrap();
        enrich(&store, &EnrichJob { id: fourth.id.clone(), ..Default::default() }, &options).unwrap();
        let found = store.source(&fourth.id).unwrap().unwrap();
        assert_eq!((found.field("openalexId"), found.field("identifiedBy")), (Some("W1"), Some("crossref")));
        let fifth = store.insert_source(input(json!({"kind": "pdf", "title": "scan 5", "filePath": "/tmp/v.pdf", "fileHash": "h5"}))).unwrap();
        let record = Identification { titles: vec!["Night-time wandering in memory care units".into()], first_page: Some(page.into()), ..Default::default() };
        store.set_identification(&fifth.id, &record).unwrap();
        assert!(matches!(enrich(&store, &EnrichJob { id: fifth.id.clone(), ..Default::default() }, &options), Err(Fail::Unlisted { .. })));
        let found = store.source(&fifth.id).unwrap().unwrap();
        assert_eq!((found.field("doi"), found.field("identifiedBy")), (Some("10.5555/unlisted"), Some("crossref")));

        // A reference typed in with a title and an author, no identifier: neither OpenAlex nor
        // Crossref has the title; Semantic Scholar does, with that author, and its DOI is taken.
        // It is queued by itself when it is added.
        let semantic = json!({"data": [{"title": "Sleep fragmentation in residential dementia care", "year": 2019, "authors": [{"name": "Shirley Nickels"}], "externalIds": {"DOI": "10.5555/SLEEP"}}]});
        std::fs::write(fixtures.join("semantic-scholar.json"), semantic.to_string()).unwrap();
        let sixth = store
            .insert_source(input(json!({"kind": "reference", "title": "Sleep fragmentation in residential dementia care", "year": 2019, "creators": [{"family": "Nickels", "given": "Shirley"}]})))
            .unwrap();
        let job = store.next_enrichment(true, &[]).unwrap().expect("a source with a title and an author is queued");
        assert_eq!(job.id, sixth.id);
        assert!(matches!(enrich(&store, &job, &options), Err(Fail::Unlisted { via: "semantic-scholar", .. })));
        let found = store.source(&sixth.id).unwrap().unwrap();
        assert_eq!((found.field("doi"), found.field("identifiedBy")), (Some("10.5555/sleep"), Some("semantic-scholar")));
        // Another author by that title is not that work; a title alone is not looked up.
        let other = store.insert_source(input(json!({"kind": "reference", "title": "Sleep fragmentation in residential dementia care", "year": 2003, "creators": [{"family": "Unrelated"}]}))).unwrap();
        let job = store.next_enrichment(true, &[]).unwrap().unwrap();
        assert_eq!(job.id, other.id);
        assert!(matches!(enrich(&store, &job, &options), Err(Fail::NotFound)));
        store.insert_source(input(json!({"kind": "reference", "title": "A title with nobody named as its author"}))).unwrap();
        assert!(store.next_enrichment(true, &[]).unwrap().is_none_or(|j| j.id == other.id));
        unsafe { std::env::remove_var("KEY_OPENALEX_FIXTURES") };
    }
}
