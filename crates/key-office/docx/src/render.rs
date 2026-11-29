//! Tiles and thumbnails on worker threads, from snapshots the command thread publishes with each
//! patch (the session itself never leaves the command thread). Tiles are cached by the revision
//! their page last changed at, so a page that didn't change keeps its tiles across edits; a newer
//! request for the same tile supersedes one still waiting.
//!
//! Scheduling follows Key's PDF pipeline (`key-pdf-runtime`): each request has a priority
//! (`prio`: the tile under the caret, visible, prefetch; thumbnails are background), workers take
//! the best waiting one, documents take turns within a priority, and the UI cancels what it no
//! longer shows (`render.cancel`) or everything of a document it put away (`render.release`).
//! The tile cache is one byte budget for every document, least recently used out first, and
//! shrinks once rendering has been idle a while.

use std::collections::HashMap;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use wordcraft_doc::Document;
use wordcraft_layout::DocLayout;

use crate::ipc::{Reply, Sink, encode_response};
use crate::protocol::DocId;

/// What a document's pages are drawn from at one revision.
pub struct RenderSnap {
    pub rev: u64,
    pub doc: Arc<Document>,
    pub layout: Arc<DocLayout>,
    pub opts: wordcraft_render::RenderOptions,
    pub page_revs: Vec<u64>,
}

#[derive(Default)]
pub struct Snapshots(Mutex<HashMap<DocId, Arc<RenderSnap>>>);

impl Snapshots {
    pub fn put(&self, doc: DocId, snap: RenderSnap) {
        lock(&self.0).insert(doc, Arc::new(snap));
    }
    pub fn get(&self, doc: DocId) -> Option<Arc<RenderSnap>> {
        lock(&self.0).get(&doc).cloned()
    }
    pub fn remove(&self, doc: DocId) {
        lock(&self.0).remove(&doc);
    }
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

#[derive(Clone, Debug, PartialEq)]
pub enum Job {
    Tile { doc: DocId, page: usize, scale: f32, tx: u32, ty: u32, size: u32, dark: Option<bool> },
    Thumb { doc: DocId, page: usize, max_w: u32, max_h: u32 },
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
            Job::Tile { doc, .. } | Job::Thumb { doc, .. } => *doc,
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
            Job::Thumb { .. } => None,
        }
    }
}

type CacheKey = (DocId, usize, u64, u32, u32, u32, u32, bool);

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

/// The cache's budget while tiles are being asked for (`KEY_DOCX_TILE_CACHE_MB` overrides).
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

/// A page's draw items at one revision, made once for all its tiles (made by the first worker
/// that needs them; the others wait for it).
type Layers = Arc<std::sync::OnceLock<[(f32, Vec<wordcraft_layout::display::Draw>); 2]>>;

/// The pages whose draw items are kept: about the ones on screen (each tile used to make its
/// page's again).
const LAYER_PAGES: usize = 12;

pub struct Renderer {
    queue: Mutex<Queue>,
    ready: Condvar,
    cache: Mutex<Cache>,
    /// Draw items by (document, page, page revision), newest last.
    layers: Mutex<Vec<((DocId, usize, u64), Layers)>>,
    stats: Mutex<Stats>,
    pub snaps: Arc<Snapshots>,
    sink: Arc<dyn Sink>,
}

impl Renderer {
    pub fn start(snaps: Arc<Snapshots>, sink: Arc<dyn Sink>) -> Arc<Renderer> {
        let budget = std::env::var("KEY_DOCX_TILE_CACHE_MB").ok().and_then(|v| v.parse::<usize>().ok()).map_or(CACHE_BYTES, |mb| mb * 1024 * 1024);
        let r = Arc::new(Renderer {
            queue: Mutex::new(Queue { jobs: Vec::new(), seq: 0, last_doc: None, closed: false, last_work: Instant::now(), trimmed: true }),
            ready: Condvar::new(),
            cache: Mutex::new(Cache::new(budget)),
            layers: Mutex::new(Vec::new()),
            stats: Mutex::new(Stats::default()),
            snaps,
            sink,
        });
        let workers = std::thread::available_parallelism().map(|n| n.get().saturating_sub(1)).unwrap_or(2).clamp(2, 6);
        for i in 0..workers {
            let r = r.clone();
            let _ = std::thread::Builder::new().name(format!("key-docx-render-{i}")).spawn(move || r.work());
        }
        r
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
        lock(&self.layers).retain(|((d, ..), _)| *d != doc);
        n
    }

    pub fn forget(&self, doc: DocId) {
        self.cancel(doc, None);
        lock(&self.cache).drop_doc(doc);
        lock(&self.layers).retain(|((d, ..), _)| *d != doc);
        self.snaps.remove(doc);
    }

    /// Called from the command thread when it is idle: once no tile was asked for in a while,
    /// the cache keeps only a screenful.
    pub fn idle(&self) {
        let mut q = lock(&self.queue);
        if q.trimmed || !q.jobs.is_empty() || q.last_work.elapsed() < IDLE_TRIM_AFTER {
            return;
        }
        q.trimmed = true;
        drop(q);
        lock(&self.cache).trim(IDLE_CACHE_BYTES);
    }

    pub fn stats(&self) -> Value {
        let s = *lock(&self.stats);
        let (bytes, tiles, budget) = {
            let c = lock(&self.cache);
            (c.bytes, c.map.len(), c.budget)
        };
        let waiting = lock(&self.queue).jobs.len();
        json!({"rendered": s.rendered, "cacheHits": s.cache_hits, "cancelled": s.cancelled, "superseded": s.superseded, "cacheBytes": bytes, "cacheTiles": tiles, "cacheBudget": budget, "waiting": waiting})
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

    /// The draw items of a page at a revision, kept for the next tiles of it.
    fn layers_of(&self, key: (DocId, usize, u64)) -> Layers {
        let mut l = lock(&self.layers);
        if let Some(k) = l.iter().position(|(k, _)| *k == key) {
            let e = l.remove(k);
            let v = e.1.clone();
            l.push(e);
            return v;
        }
        // An older revision of the page is never drawn again.
        l.retain(|((d, p, _), _)| (*d, *p) != (key.0, key.1));
        if l.len() >= LAYER_PAGES {
            l.remove(0);
        }
        let v = Layers::default();
        l.push((key, v.clone()));
        v
    }

    /// Renders a job now (also used directly by tests).
    pub fn run(&self, job: &Job) -> Result<Reply, String> {
        match job {
            Job::Tile { doc, page, scale, tx, ty, size, dark } => {
                let snap = self.snaps.get(*doc).ok_or("no such document")?;
                let pg = snap.layout.pages.get(*page).ok_or("no such page")?;
                let dark = dark.unwrap_or(snap.opts.dark);
                let page_rev = snap.page_revs.get(*page).copied().unwrap_or(snap.rev);
                let key: CacheKey = (*doc, *page, page_rev, scale.to_bits(), *tx, *ty, *size, dark);
                if let Some((bytes, w, h)) = lock(&self.cache).get(&key) {
                    lock(&self.stats).cache_hits += 1;
                    return Ok(Reply::with_bytes(json!({"rev": snap.rev, "w": w, "h": h}), bytes[..(w * h * 4) as usize].to_vec()));
                }
                let layers = self.layers_of((*doc, *page, page_rev));
                let layers = layers.get_or_init(|| wordcraft_render::page_draw_layers(&snap.doc, pg, &snap.opts));
                let (bytes, w, h) = tile(&snap, (pg, layers), *scale, (*tx, *ty, *size), dark)?;
                lock(&self.stats).rendered += 1;
                if let Some(m) = mapped(&bytes) {
                    lock(&self.cache).put(key, (m, w, h));
                }
                Ok(Reply::with_bytes(json!({"rev": snap.rev, "w": w, "h": h}), bytes))
            }
            Job::Thumb { doc, page, max_w, max_h } => {
                let snap = self.snaps.get(*doc).ok_or("no such document")?;
                let pg = snap.layout.pages.get(*page).ok_or("no such page")?;
                let scale = (*max_w as f32 / pg.w.max(1.0)).min(*max_h as f32 / pg.h.max(1.0)).max(0.01);
                let img = wordcraft_render::render_page(&snap.doc, pg, scale, &snap.opts);
                Ok(Reply::with_bytes(json!({"rev": snap.rev, "w": img.width, "h": img.height}), img.to_straight()))
            }
        }
    }
}

/// One tile: `size`×`size` pixels at (`tx`, `ty`) tiles from the page's top left, clipped to the
/// page, straight RGBA8.
fn tile(
    snap: &RenderSnap,
    (pg, layers): (&wordcraft_layout::Page, &[(f32, Vec<wordcraft_layout::display::Draw>)]),
    scale: f32,
    (tx, ty, size): (u32, u32, u32),
    dark: bool,
) -> Result<(Vec<u8>, u32, u32), String> {
    let page_w = (pg.w * scale).ceil() as u64;
    let page_h = (pg.h.min(1e6) * scale).ceil() as u64;
    let (x0, y0) = (u64::from(tx) * u64::from(size), u64::from(ty) * u64::from(size));
    if x0 >= page_w || y0 >= page_h {
        return Err("tile outside the page".into());
    }
    let w = (page_w - x0).min(u64::from(size)) as u32;
    let h = (page_h - y0).min(u64::from(size)) as u32;
    let mut opts = snap.opts.clone();
    opts.dark = dark;
    let area = wordcraft_geom::Rect::new(x0 as f32 / scale, y0 as f32 / scale, w as f32 / scale, h as f32 / scale);
    let img = wordcraft_render::render_area_layers(&snap.doc, pg, layers, area, scale, &opts);
    let px = img.to_straight();
    if img.width == w && img.height == h {
        return Ok((px, w, h));
    }
    // Rounding gave a pixel more or less: copy into exactly w×h.
    let mut out = vec![0u8; w as usize * h as usize * 4];
    let (cw, ch) = (w.min(img.width) as usize, h.min(img.height) as usize);
    for row in 0..ch {
        let src = row * img.width as usize * 4;
        let dst = row * w as usize * 4;
        out[dst..dst + cw * 4].copy_from_slice(&px[src..src + cw * 4]);
    }
    Ok((out, w, h))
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
        let key = |page: usize| (1, page, 1, 0, 0, 0, 512, false);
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

    /// A page's tiles share its draw items, made once per revision of the page; a newer revision
    /// replaces them, and only the last few pages' are kept.
    #[test]
    fn the_tiles_of_a_page_share_its_draw_items() {
        let r = Renderer {
            queue: Mutex::new(Queue { jobs: Vec::new(), seq: 0, last_doc: None, closed: false, last_work: Instant::now(), trimmed: false }),
            ready: Condvar::new(),
            cache: Mutex::new(Cache::new(CACHE_BYTES)),
            layers: Mutex::new(Vec::new()),
            stats: Mutex::new(Stats::default()),
            snaps: Arc::new(Snapshots::default()),
            sink: Arc::new(Collect::default()),
        };
        let a = r.layers_of((1, 3, 7));
        assert!(Arc::ptr_eq(&a, &r.layers_of((1, 3, 7))), "the same page and revision");
        let b = r.layers_of((1, 3, 8));
        assert!(!Arc::ptr_eq(&a, &b));
        assert_eq!(lock(&r.layers).iter().filter(|((d, p, _), _)| (*d, *p) == (1, 3)).count(), 1, "the older revision went");
        for page in 0..2 * LAYER_PAGES {
            r.layers_of((2, page, 1));
        }
        assert_eq!(lock(&r.layers).len(), LAYER_PAGES);
        r.release(2);
        assert!(lock(&r.layers).is_empty());
    }

    #[test]
    fn cancel_and_release_answer_the_waiting_jobs_of_one_document() {
        let sink = Arc::new(Collect::default());
        // No workers: everything submitted waits.
        let r = Renderer {
            queue: Mutex::new(Queue { jobs: Vec::new(), seq: 0, last_doc: None, closed: false, last_work: Instant::now(), trimmed: false }),
            ready: Condvar::new(),
            cache: Mutex::new(Cache::new(CACHE_BYTES)),
            layers: Mutex::new(Vec::new()),
            stats: Mutex::new(Stats::default()),
            snaps: Arc::new(Snapshots::default()),
            sink: sink.clone(),
        };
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
}
