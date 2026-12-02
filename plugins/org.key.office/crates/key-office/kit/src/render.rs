//! Tiles and thumbnails of every open document, whatever its engine, on one pool of workers with
//! one tile cache and one byte budget. An engine registers a [`TileSource`]: the snapshots its
//! command thread publishes with each patch (the session itself never leaves the command thread)
//! and how to draw an area of one of their pages. Tiles are cached by the revision their page last
//! changed at, so a page that didn't change keeps its tiles across edits; a newer request for the
//! same tile supersedes one still waiting.
//!
//! Scheduling follows Key's PDF pipeline (`key-pdf-runtime`): each request has a priority
//! (`prio`: the tile under the caret, visible, prefetch; thumbnails are background), workers take
//! the best waiting one, documents take turns within a priority (across engines), and the UI
//! cancels what it no longer shows (`render.cancel`) or everything of a document it put away
//! (`render.release`). The tile cache is one byte budget for every document, least recently used
//! out first, and shrinks once rendering has been idle a while.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, RwLock};
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::DocId;
use crate::ipc::{Reply, Sink, encode_response};

/// What one engine's document looks like at one revision, as far as drawing goes.
pub trait Snap: Send + Sync {
    fn rev(&self) -> u64;
    fn pages(&self) -> usize;
    /// Page (or slide) size in points.
    fn page_size(&self, page: usize) -> Option<(f32, f32)>;
    /// The revision the page last changed at (tiles of unchanged pages stay cached across edits).
    fn page_rev(&self, page: usize) -> u64;
    /// What the page is, for the tile cache: its index by default. An engine whose pages move
    /// (slides inserted, deleted or reordered) gives each its own stable id, so a page that only
    /// moved keeps its cached tiles.
    fn page_key(&self, page: usize) -> u64 {
        page as u64
    }
    /// Straight RGBA8 of `w`×`h` device pixels whose top left is (`x0`, `y0`) device pixels from
    /// the page's top left, at `scale` device pixels per point. One pixel more or less is fixed
    /// up with [`fit`].
    fn draw(&self, page: usize, scale: f32, area: (u32, u32, u32, u32), dark: bool) -> Result<(Vec<u8>, u32, u32), String>;
    /// The whole page fitted in `max_w`×`max_h`: (straight RGBA8, w, h).
    fn thumb(&self, page: usize, max_w: u32, max_h: u32) -> Result<(Vec<u8>, u32, u32), String>;
    /// Whether tiles draw dark when the request doesn't say.
    fn default_dark(&self) -> bool {
        false
    }
}

/// An engine's published snapshots.
pub trait TileSource: Send + Sync {
    fn snapshot(&self, doc: DocId) -> Option<Arc<dyn Snap>>;
    /// The UI put the document away: drop per-page work made for its tiles (draw lists). Its
    /// snapshot stays, so showing it again only renders.
    fn release(&self, _doc: DocId) {}
    /// The document closed: drop its snapshot too.
    fn forget(&self, doc: DocId) {
        self.release(doc);
    }
}

/// Document ids, unique across the engines of one process (one router), and which engine owns
/// each. Ids start at 1 and are never reused.
pub struct Ids {
    next: AtomicU64,
    owners: Mutex<HashMap<DocId, &'static str>>,
}

impl Default for Ids {
    fn default() -> Ids {
        Ids { next: AtomicU64::new(1), owners: Mutex::default() }
    }
}

impl Ids {
    /// A new document of engine `kind`.
    pub fn alloc(&self, kind: &'static str) -> DocId {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        lock(&self.owners).insert(id, kind);
        id
    }
    /// The engine a document belongs to (also after it closed).
    pub fn owner(&self, doc: DocId) -> Option<&'static str> {
        lock(&self.owners).get(&doc).copied()
    }
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

#[derive(Clone, Debug, PartialEq)]
pub enum Job {
    Tile {
        doc: DocId,
        page: usize,
        scale: f32,
        tx: u32,
        ty: u32,
        size: u32,
        dark: Option<bool>,
    },
    Thumb {
        doc: DocId,
        page: usize,
        max_w: u32,
        max_h: u32,
    },
    /// Drawing an engine prepared on its command thread (a slide show's frame): run once on a
    /// worker, not cached.
    Task {
        doc: DocId,
        task: Task,
    },
}

/// What a [`Job::Task`] runs.
#[derive(Clone)]
pub struct Task(pub Arc<dyn Fn() -> Result<Reply, String> + Send + Sync>);

impl Task {
    pub fn new(f: impl Fn() -> Result<Reply, String> + Send + Sync + 'static) -> Task {
        Task(Arc::new(f))
    }
}

impl std::fmt::Debug for Task {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Task")
    }
}

impl PartialEq for Task {
    fn eq(&self, other: &Task) -> bool {
        Arc::ptr_eq(&self.0, &other.0)
    }
}

/// How urgent a job is, best first (the `prio` argument; Key's `DemandPriority` classes).
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Prio {
    /// The tile the user is looking at while typing.
    Caret = 0,
    Visible = 1,
    Prefetch = 2,
    /// Thumbnails and anything nobody is waiting on.
    Background = 3,
}

impl Prio {
    pub fn parse(job: &Job, a: &Value) -> Prio {
        match a.get("prio").and_then(Value::as_str) {
            Some("caret") => Prio::Caret,
            Some("visible") => Prio::Visible,
            Some("prefetch") => Prio::Prefetch,
            Some("background") => Prio::Background,
            _ if matches!(job, Job::Thumb { .. }) => Prio::Background,
            _ => Prio::Visible,
        }
    }
}

/// A tile's place: (doc, page, scale bits, tx, ty).
pub type TilePlace = (DocId, usize, u32, u32, u32);

impl Job {
    pub fn doc(&self) -> DocId {
        match self {
            Job::Tile { doc, .. } | Job::Thumb { doc, .. } | Job::Task { doc, .. } => *doc,
        }
    }

    pub fn parse(command: &str, a: &Value) -> Result<Job, String> {
        let n = |k: &str| a.get(k).and_then(Value::as_f64).ok_or_else(|| format!("`{k}` (number) is required"));
        let doc = n("doc")? as DocId;
        let page = n("page")?;
        if !(0.0..1e6).contains(&page) {
            return Err("bad page".into());
        }
        let page = page as usize;
        match command {
            "render.tile" => {
                let scale = n("scale")? as f32;
                if !(scale.is_finite() && scale > 0.0 && scale <= 64.0) {
                    return Err("scale must be in (0, 64]".into());
                }
                let size = a.get("size").and_then(Value::as_f64).unwrap_or(512.0).clamp(16.0, 2048.0) as u32;
                let (tx, ty) = (n("tx")?, n("ty")?);
                if !(0.0..1e6).contains(&tx) || !(0.0..1e6).contains(&ty) {
                    return Err("bad tile index".into());
                }
                Ok(Job::Tile { doc, page, scale, tx: tx as u32, ty: ty as u32, size, dark: a.get("dark").and_then(Value::as_bool) })
            }
            _ => {
                let max_w = n("maxW")?.clamp(1.0, 2048.0) as u32;
                let max_h = n("maxH")?.clamp(1.0, 2048.0) as u32;
                Ok(Job::Thumb { doc, page, max_w, max_h })
            }
        }
    }
    fn supersede_key(&self) -> Option<TilePlace> {
        match self {
            Job::Tile { doc, page, scale, tx, ty, .. } => Some((*doc, *page, scale.to_bits(), *tx, *ty)),
            Job::Thumb { .. } | Job::Task { .. } => None,
        }
    }
}

/// (doc, page key, page revision, scale bits, tx, ty, size, dark).
type CacheKey = (DocId, u64, u64, u32, u32, u32, u32, bool);

/// Cached pixels: in an anonymous mapping of their own, so evicting or trimming a tile returns its
/// memory to the system at once (freed megabyte-sized heap buffers stay resident).
type Pixels = (Arc<memmap2::Mmap>, u32, u32);

fn mapped(bytes: &[u8]) -> Option<Arc<memmap2::Mmap>> {
    let mut m = memmap2::MmapMut::map_anon(bytes.len().max(1)).ok()?;
    m[..bytes.len()].copy_from_slice(bytes);
    m.make_read_only().ok().map(Arc::new)
}

/// The tile cache: one byte budget for every open document, least recently used out first. The
/// UI keeps the tiles it shows itself; this is what makes a scroll back, an edit elsewhere on the
/// page or a tab put away and shown again cheap, so it holds a couple of screens, not a document.
struct Cache {
    map: HashMap<CacheKey, (Pixels, u64)>,
    clock: u64,
    bytes: usize,
    budget: usize,
}

/// The cache's budget while tiles are being asked for (see [`budget`]).
pub const CACHE_BYTES: usize = 64 * 1024 * 1024;
/// What it keeps once rendering has been idle for [`IDLE_TRIM_AFTER`].
pub const IDLE_CACHE_BYTES: usize = 16 * 1024 * 1024;
pub const IDLE_TRIM_AFTER: Duration = Duration::from_secs(20);

impl Cache {
    fn new(budget: usize) -> Cache {
        Cache { map: HashMap::new(), clock: 0, bytes: 0, budget }
    }
    fn get(&mut self, k: &CacheKey) -> Option<Pixels> {
        self.clock += 1;
        let clock = self.clock;
        self.map.get_mut(k).map(|(v, used)| {
            *used = clock;
            v.clone()
        })
    }
    fn put(&mut self, k: CacheKey, v: Pixels) {
        self.clock += 1;
        self.bytes += v.0.len();
        if let Some((old, _)) = self.map.insert(k, (v, self.clock)) {
            self.bytes -= old.0.len();
        }
        self.trim(self.budget);
    }
    /// Least recently used out until at most `budget` bytes are held.
    fn trim(&mut self, budget: usize) {
        if self.bytes <= budget {
            return;
        }
        let mut by_age: Vec<(u64, CacheKey)> = self.map.iter().map(|(k, (_, used))| (*used, *k)).collect();
        by_age.sort_unstable_by_key(|(used, _)| *used);
        for (_, k) in by_age {
            if self.bytes <= budget {
                break;
            }
            if let Some((v, _)) = self.map.remove(&k) {
                self.bytes -= v.0.len();
            }
        }
        self.map.shrink_to_fit();
    }
    fn drop_doc(&mut self, doc: DocId) {
        self.map.retain(|k, _| k.0 != doc);
        self.map.shrink_to_fit();
        self.bytes = self.map.values().map(|(v, _)| v.0.len()).sum();
    }
}

struct Waiting {
    id: u64,
    job: Job,
    prio: Prio,
    seq: u64,
}

struct Queue {
    jobs: Vec<Waiting>,
    seq: u64,
    /// The document that went last, so documents take turns within a priority.
    last_doc: Option<DocId>,
    closed: bool,
    /// When a worker last finished a job (idle trimming).
    last_work: Instant,
    trimmed: bool,
}

impl Queue {
    /// The best waiting job: highest priority, then another document than the last one's, then
    /// in order.
    fn pop(&mut self) -> Option<Waiting> {
        let best = self.jobs.iter().map(|w| w.prio).min()?;
        let last = self.last_doc;
        let pick = |rotate: bool| {
            self.jobs
                .iter()
                .enumerate()
                .filter(|(_, w)| w.prio == best && (!rotate || Some(w.job.doc()) != last))
                .min_by_key(|(_, w)| w.seq)
                .map(|(i, _)| i)
        };
        let i = pick(true).or_else(|| pick(false))?;
        let w = self.jobs.swap_remove(i);
        self.last_doc = Some(w.job.doc());
        Some(w)
    }
}

/// Counters for `render.stats` (benchmarks and the dev harness).
#[derive(Default, Clone, Copy)]
struct Stats {
    rendered: u64,
    cache_hits: u64,
    cancelled: u64,
    superseded: u64,
}

pub struct Renderer {
    queue: Mutex<Queue>,
    ready: Condvar,
    cache: Mutex<Cache>,
    stats: Mutex<Stats>,
    /// Each engine's snapshots, by engine kind.
    sources: RwLock<Vec<(&'static str, Arc<dyn TileSource>)>>,
    ids: Ids,
    sink: Arc<dyn Sink>,
    workers: usize,
}

/// The cache's budget: `KEY_OFFICE_TILE_CACHE_MB` (or the older `KEY_DOCX_TILE_CACHE_MB`), else
/// [`CACHE_BYTES`].
fn budget() -> usize {
    ["KEY_OFFICE_TILE_CACHE_MB", "KEY_DOCX_TILE_CACHE_MB"]
        .iter()
        .find_map(|k| std::env::var(k).ok().and_then(|v| v.parse::<usize>().ok()))
        .map_or(CACHE_BYTES, |mb| mb * 1024 * 1024)
}

impl Renderer {
    /// A renderer with no workers (tests drive it with [`Renderer::run`]).
    pub fn new(sink: Arc<dyn Sink>, budget: usize) -> Renderer {
        Renderer {
            queue: Mutex::new(Queue { jobs: Vec::new(), seq: 0, last_doc: None, closed: false, last_work: Instant::now(), trimmed: true }),
            ready: Condvar::new(),
            cache: Mutex::new(Cache::new(budget)),
            stats: Mutex::new(Stats::default()),
            sources: RwLock::default(),
            ids: Ids::default(),
            sink,
            workers: 0,
        }
    }

    /// The process's renderer and its workers (one fewer than the cores, 2 to 6), shared by every
    /// engine.
    pub fn start(sink: Arc<dyn Sink>) -> Arc<Renderer> {
        let workers = std::thread::available_parallelism().map(|n| n.get().saturating_sub(1)).unwrap_or(2).clamp(2, 6);
        let r = Arc::new(Renderer { workers, ..Renderer::new(sink, budget()) });
        for i in 0..workers {
            let r = r.clone();
            let _ = std::thread::Builder::new().name(format!("key-office-render-{i}")).spawn(move || r.work());
        }
        r
    }

    /// Whether workers run what is submitted (a renderer from [`Renderer::new`] has none).
    pub fn has_workers(&self) -> bool {
        self.workers > 0
    }

    /// Adds an engine's snapshots: documents whose ids [`Ids::alloc`] gave to `kind` are drawn
    /// from them.
    pub fn register(&self, kind: &'static str, source: Arc<dyn TileSource>) {
        self.sources.write().unwrap_or_else(std::sync::PoisonError::into_inner).push((kind, source));
    }

    /// The process's document ids.
    pub fn ids(&self) -> &Ids {
        &self.ids
    }

    fn source(&self, doc: DocId) -> Option<Arc<dyn TileSource>> {
        let kind = self.ids.owner(doc)?;
        self.sources.read().unwrap_or_else(std::sync::PoisonError::into_inner).iter().find(|(k, _)| *k == kind).map(|(_, s)| s.clone())
    }

    /// Queues a job at `prio`; a waiting tile with the same place and scale answers "Superseded"
    /// at once.
    pub fn submit(&self, id: u64, job: Job, prio: Prio) {
        let mut q = lock(&self.queue);
        if let Some(key) = job.supersede_key()
            && let Some(i) = q.jobs.iter().position(|w| w.job.supersede_key() == Some(key))
        {
            let old = q.jobs.swap_remove(i);
            lock(&self.stats).superseded += 1;
            self.sink.send(encode_response(old.id, Err("Superseded by a newer request".into())));
        }
        q.seq += 1;
        let seq = q.seq;
        q.jobs.push(Waiting { id, job, prio, seq });
        q.trimmed = false;
        drop(q);
        self.ready.notify_one();
    }

    /// Drops the waiting jobs of `doc` at `places` (all of them when it is `None`):
    /// each answers "Cancelled". A job a worker already runs finishes. Returns how many went.
    pub fn cancel(&self, doc: DocId, places: Option<&[TilePlace]>) -> usize {
        let mut q = lock(&self.queue);
        let gone = |w: &Waiting| w.job.doc() == doc && places.is_none_or(|p| w.job.supersede_key().is_some_and(|k| p.contains(&k)));
        let (out, keep): (Vec<Waiting>, Vec<Waiting>) = std::mem::take(&mut q.jobs).into_iter().partition(gone);
        q.jobs = keep;
        drop(q);
        lock(&self.stats).cancelled += out.len() as u64;
        for w in &out {
            self.sink.send(encode_response(w.id, Err("Cancelled".into())));
        }
        out.len()
    }

    /// The UI put the document away (a tab in the background): its waiting work and cached tiles
    /// go; its snapshot stays, so showing it again only renders.
    pub fn release(&self, doc: DocId) -> usize {
        let n = self.cancel(doc, None);
        lock(&self.cache).drop_doc(doc);
        if let Some(s) = self.source(doc) {
            s.release(doc);
        }
        n
    }

    /// The document closed: as [`Renderer::release`], and its snapshot goes too.
    pub fn forget(&self, doc: DocId) {
        self.cancel(doc, None);
        lock(&self.cache).drop_doc(doc);
        if let Some(s) = self.source(doc) {
            s.forget(doc);
        }
    }

    /// Called from the engines' command threads when they are idle: once no tile was asked for
    /// in a while, the cache keeps only a screenful.
    pub fn idle(&self) {
        let mut q = lock(&self.queue);
        if q.trimmed || !q.jobs.is_empty() || q.last_work.elapsed() < IDLE_TRIM_AFTER {
            return;
        }
        q.trimmed = true;
        drop(q);
        lock(&self.cache).trim(IDLE_CACHE_BYTES);
    }

    /// How long no tile or thumbnail has been asked for, when nothing is waiting (an engine trims
    /// caches of its own after [`IDLE_TRIM_AFTER`]); `None` while rendering.
    pub fn idle_for(&self) -> Option<Duration> {
        let q = lock(&self.queue);
        q.jobs.is_empty().then(|| q.last_work.elapsed())
    }

    pub fn stats(&self) -> Value {
        let s = *lock(&self.stats);
        let (bytes, tiles, budget) = {
            let c = lock(&self.cache);
            (c.bytes, c.map.len(), c.budget)
        };
        let waiting = lock(&self.queue).jobs.len();
        json!({"rendered": s.rendered, "cacheHits": s.cache_hits, "cancelled": s.cancelled, "superseded": s.superseded, "cacheBytes": bytes, "cacheTiles": tiles, "cacheBudget": budget, "waiting": waiting, "workers": self.workers})
    }

    pub fn close(&self) {
        lock(&self.queue).closed = true;
        self.ready.notify_all();
    }

    fn work(&self) {
        loop {
            let Waiting { id, job, .. } = {
                let mut q = lock(&self.queue);
                loop {
                    if let Some(j) = q.pop() {
                        break j;
                    }
                    if q.closed {
                        return;
                    }
                    q = self.ready.wait(q).unwrap_or_else(std::sync::PoisonError::into_inner);
                }
            };
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.run(&job)))
                .unwrap_or_else(|_| Err("the renderer failed on this page".into()));
            self.sink.send(encode_response(id, result));
            lock(&self.queue).last_work = Instant::now();
        }
    }

    /// Renders a job now (also used directly by tests).
    pub fn run(&self, job: &Job) -> Result<Reply, String> {
        if let Job::Task { task, .. } = job {
            return (task.0)();
        }
        let doc = job.doc();
        let snap = self.source(doc).and_then(|s| s.snapshot(doc)).ok_or("no such document")?;
        match job {
            Job::Tile { page, scale, tx, ty, size, dark, .. } => {
                let (pw, ph) = snap.page_size(*page).ok_or("no such page")?;
                let dark = dark.unwrap_or(snap.default_dark());
                let key: CacheKey = (doc, snap.page_key(*page), snap.page_rev(*page), scale.to_bits(), *tx, *ty, *size, dark);
                if let Some((bytes, w, h)) = lock(&self.cache).get(&key) {
                    lock(&self.stats).cache_hits += 1;
                    return Ok(Reply::with_bytes(json!({"rev": snap.rev(), "w": w, "h": h}), bytes[..(w * h * 4) as usize].to_vec()));
                }
                // `size`×`size` pixels at (`tx`, `ty`) tiles from the page's top left, clipped to
                // the page.
                let page_w = (pw * scale).ceil() as u64;
                let page_h = (ph.min(1e6) * scale).ceil() as u64;
                let (x0, y0) = (u64::from(*tx) * u64::from(*size), u64::from(*ty) * u64::from(*size));
                if x0 >= page_w || y0 >= page_h {
                    return Err("tile outside the page".into());
                }
                let w = (page_w - x0).min(u64::from(*size)) as u32;
                let h = (page_h - y0).min(u64::from(*size)) as u32;
                let (px, iw, ih) = snap.draw(*page, *scale, (x0 as u32, y0 as u32, w, h), dark)?;
                let bytes = fit(px, iw, ih, w, h);
                lock(&self.stats).rendered += 1;
                if let Some(m) = mapped(&bytes) {
                    lock(&self.cache).put(key, (m, w, h));
                }
                Ok(Reply::with_bytes(json!({"rev": snap.rev(), "w": w, "h": h}), bytes))
            }
            Job::Thumb { page, max_w, max_h, .. } => {
                let (px, w, h) = snap.thumb(*page, *max_w, *max_h)?;
                Ok(Reply::with_bytes(json!({"rev": snap.rev(), "w": w, "h": h}), px))
            }
            Job::Task { task, .. } => (task.0)(),
        }
    }
}

/// `px` (`sw`×`sh` straight RGBA8) as exactly `w`×`h`: rounding in an engine gave a pixel more or
/// less.
pub fn fit(px: Vec<u8>, sw: u32, sh: u32, w: u32, h: u32) -> Vec<u8> {
    if sw == w && sh == h {
        return px;
    }
    let mut out = vec![0u8; w as usize * h as usize * 4];
    let (cw, ch) = (w.min(sw) as usize, h.min(sh) as usize);
    for row in 0..ch {
        let src = row * sw as usize * 4;
        let dst = row * w as usize * 4;
        out[dst..dst + cw * 4].copy_from_slice(&px[src..src + cw * 4]);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tile(doc: DocId, page: usize) -> Job {
        Job::Tile { doc, page, scale: 2.0, tx: 0, ty: 0, size: 512, dark: None }
    }

    fn queue(jobs: &[(Job, Prio)]) -> Queue {
        let mut q = Queue { jobs: Vec::new(), seq: 0, last_doc: None, closed: false, last_work: Instant::now(), trimmed: false };
        for (i, (job, prio)) in jobs.iter().enumerate() {
            q.seq += 1;
            q.jobs.push(Waiting { id: i as u64 + 1, job: job.clone(), prio: *prio, seq: q.seq });
        }
        q
    }

    #[test]
    fn workers_take_the_best_priority_first_and_documents_take_turns() {
        let mut q = queue(&[
            (tile(1, 9), Prio::Prefetch),
            (Job::Thumb { doc: 1, page: 3, max_w: 100, max_h: 100 }, Prio::Background),
            (tile(1, 1), Prio::Visible),
            (tile(1, 2), Prio::Visible),
            (tile(2, 1), Prio::Visible),
            (tile(1, 4), Prio::Caret),
        ]);
        let order: Vec<u64> = std::iter::from_fn(|| q.pop().map(|w| w.id)).collect();
        // The caret's tile, then visible tiles taking turns between the documents (the other one
        // first: document 1 just went), then prefetch, then the thumbnail.
        assert_eq!(order, vec![6, 5, 3, 4, 1, 2]);
    }

    #[test]
    fn the_cache_keeps_its_budget_and_drops_the_least_recently_used() {
        let mut c = Cache::new(3 * 100);
        let px = || (mapped(&[0u8; 100]).unwrap(), 5, 5);
        let key = |page: u64| (1, page, 1, 0, 0, 0, 512, false);
        c.put(key(1), px());
        c.put(key(2), px());
        c.put(key(3), px());
        assert!(c.get(&key(1)).is_some());
        c.put(key(4), px());
        assert!(c.get(&key(2)).is_none(), "the least recently used tile went");
        assert!(c.get(&key(1)).is_some() && c.get(&key(3)).is_some() && c.get(&key(4)).is_some());
        assert_eq!(c.bytes, 300);
        c.trim(100);
        assert_eq!(c.map.len(), 1);
        assert!(c.get(&key(4)).is_some() || c.get(&key(1)).is_some());
        c.put((2, 1, 1, 0, 0, 0, 512, false), px());
        c.drop_doc(1);
        assert_eq!(c.map.len(), 1);
        assert_eq!(c.bytes, 100);
    }

    #[derive(Default)]
    struct Collect(Mutex<Vec<Vec<u8>>>);
    impl Sink for Collect {
        fn send(&self, frame: Vec<u8>) {
            lock(&self.0).push(frame);
        }
    }

    #[test]
    fn ids_are_unique_across_engines_and_remember_their_owner() {
        let ids = Ids::default();
        let (a, b, c) = (ids.alloc("docx"), ids.alloc("pptx"), ids.alloc("docx"));
        assert_eq!((a, b, c), (1, 2, 3));
        assert_eq!((ids.owner(a), ids.owner(b), ids.owner(9)), (Some("docx"), Some("pptx"), None));
    }

    #[test]
    fn cancel_and_release_answer_the_waiting_jobs_of_one_document() {
        let sink = Arc::new(Collect::default());
        // No workers: everything submitted waits.
        let r = Renderer::new(sink.clone(), CACHE_BYTES);
        r.submit(1, tile(1, 1), Prio::Visible);
        r.submit(2, tile(1, 2), Prio::Prefetch);
        r.submit(3, tile(2, 1), Prio::Visible);
        // The same place again supersedes the waiting one.
        r.submit(4, tile(1, 1), Prio::Visible);
        assert_eq!(lock(&sink.0).len(), 1);
        assert_eq!(r.cancel(1, Some(&[(1, 2, 2.0f32.to_bits(), 0, 0)])), 1);
        assert_eq!(r.release(1), 1);
        assert_eq!(lock(&r.queue).jobs.len(), 1, "the other document's tile still waits");
        // Superseded, cancelled, released.
        assert_eq!(lock(&sink.0).len(), 3);
        assert_eq!(r.stats()["cancelled"], 2);
    }

    #[test]
    fn a_task_runs_on_a_worker_and_answers_its_request() {
        let sink = Arc::new(Collect::default());
        let r = Renderer::start(sink.clone());
        let main = std::thread::current().id();
        let task = Task::new(move || {
            assert_ne!(std::thread::current().id(), main, "drawn off the submitting thread");
            Ok(Reply::with_bytes(json!({"w": 1, "h": 1}), vec![1, 2, 3, 4]))
        });
        r.submit(7, Job::Task { doc: 3, task }, Prio::Caret);
        let end = Instant::now() + Duration::from_secs(10);
        while lock(&sink.0).is_empty() {
            assert!(Instant::now() < end, "no answer");
            std::thread::sleep(Duration::from_millis(2));
        }
        let (h, bin) = crate::ipc::read_frame(&mut lock(&sink.0)[0].as_slice()).unwrap().unwrap();
        assert_eq!((h["id"].as_u64(), h["result"]["w"].as_u64(), bin.len()), (Some(7), Some(1), 4), "{h}");
        r.close();
    }
}
