//! Tiles and thumbnails on worker threads, from snapshots the command thread publishes with each
//! patch (the session itself never leaves the command thread). Tiles are cached by the revision
//! their page last changed at, so a page that didn't change keeps its tiles across edits; a newer
//! request for the same tile supersedes one still waiting.

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Condvar, Mutex};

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

impl Job {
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
    fn supersede_key(&self) -> Option<(DocId, usize, u32, u32, u32)> {
        match self {
            Job::Tile { doc, page, scale, tx, ty, .. } => Some((*doc, *page, scale.to_bits(), *tx, *ty)),
            Job::Thumb { .. } => None,
        }
    }
}

type CacheKey = (DocId, usize, u64, u32, u32, u32, u32, bool);

/// A byte-bounded tile cache (oldest out first).
#[derive(Default)]
struct Cache {
    map: HashMap<CacheKey, (Arc<Vec<u8>>, u32, u32)>,
    order: VecDeque<CacheKey>,
    bytes: usize,
}

const CACHE_BYTES: usize = 256 * 1024 * 1024;

impl Cache {
    fn get(&self, k: &CacheKey) -> Option<(Arc<Vec<u8>>, u32, u32)> {
        self.map.get(k).cloned()
    }
    fn put(&mut self, k: CacheKey, v: (Arc<Vec<u8>>, u32, u32)) {
        self.bytes += v.0.len();
        if let Some(old) = self.map.insert(k, v) {
            self.bytes -= old.0.len();
        } else {
            self.order.push_back(k);
        }
        while self.bytes > CACHE_BYTES {
            let Some(old) = self.order.pop_front() else { break };
            if let Some(v) = self.map.remove(&old) {
                self.bytes -= v.0.len();
            }
        }
    }
    fn drop_doc(&mut self, doc: DocId) {
        self.order.retain(|k| k.0 != doc);
        let map = std::mem::take(&mut self.map);
        self.map = map.into_iter().filter(|(k, _)| k.0 != doc).collect();
        self.bytes = self.map.values().map(|v| v.0.len()).sum();
    }
}

struct Queue {
    jobs: VecDeque<(u64, Job)>,
    closed: bool,
}

pub struct Renderer {
    queue: Mutex<Queue>,
    ready: Condvar,
    cache: Mutex<Cache>,
    pub snaps: Arc<Snapshots>,
    sink: Arc<dyn Sink>,
}

impl Renderer {
    pub fn start(snaps: Arc<Snapshots>, sink: Arc<dyn Sink>) -> Arc<Renderer> {
        let r = Arc::new(Renderer {
            queue: Mutex::new(Queue { jobs: VecDeque::new(), closed: false }),
            ready: Condvar::new(),
            cache: Mutex::new(Cache::default()),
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

    /// Queues a job; a waiting tile with the same place and scale answers "Superseded" at once.
    pub fn submit(&self, id: u64, job: Job) {
        let mut q = lock(&self.queue);
        if let Some(key) = job.supersede_key()
            && let Some(i) = q.jobs.iter().position(|(_, j)| j.supersede_key() == Some(key))
            && let Some((old, _)) = q.jobs.remove(i)
        {
            self.sink.send(encode_response(old, Err("Superseded by a newer request".into())));
        }
        q.jobs.push_back((id, job));
        drop(q);
        self.ready.notify_one();
    }

    pub fn forget(&self, doc: DocId) {
        lock(&self.cache).drop_doc(doc);
        self.snaps.remove(doc);
    }

    pub fn close(&self) {
        lock(&self.queue).closed = true;
        self.ready.notify_all();
    }

    fn work(&self) {
        loop {
            let (id, job) = {
                let mut q = lock(&self.queue);
                loop {
                    if let Some(j) = q.jobs.pop_front() {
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
        }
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
                    return Ok(Reply::with_bytes(json!({"rev": snap.rev, "w": w, "h": h}), bytes.as_ref().clone()));
                }
                let (bytes, w, h) = tile(&snap, pg, *scale, *tx, *ty, *size, dark)?;
                let bytes = Arc::new(bytes);
                lock(&self.cache).put(key, (bytes.clone(), w, h));
                Ok(Reply::with_bytes(json!({"rev": snap.rev, "w": w, "h": h}), Arc::try_unwrap(bytes).unwrap_or_else(|a| a.as_ref().clone())))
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
fn tile(snap: &RenderSnap, pg: &wordcraft_layout::Page, scale: f32, tx: u32, ty: u32, size: u32, dark: bool) -> Result<(Vec<u8>, u32, u32), String> {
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
    let img = wordcraft_render::render_area(&snap.doc, pg, area, scale, &opts);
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
