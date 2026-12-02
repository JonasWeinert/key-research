//! The DOCX engine's tiles on the kit's shared renderer: the snapshots the command thread
//! publishes with each patch (the session itself never leaves the command thread), and how a
//! tile or thumbnail of one of their pages is drawn. Each page's draw items are made once per
//! revision of the page and shared by its tiles.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use key_office_kit::ipc::Sink;
pub use key_office_kit::render::{Job, Prio, Renderer, TilePlace};
use key_office_kit::render::{Snap, TileSource};
use wordcraft_doc::Document;
use wordcraft_layout::DocLayout;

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

/// A page's draw items at one revision, made once for all its tiles (made by the first worker
/// that needs them; the others wait for it).
type Layers = Arc<std::sync::OnceLock<[(f32, Vec<wordcraft_layout::display::Draw>); 2]>>;

/// The pages whose draw items are kept: about the ones on screen (each tile used to make its
/// page's again).
const LAYER_PAGES: usize = 12;

/// Draw items by (document, page, page revision), newest last.
#[derive(Default)]
struct LayerCache(Mutex<Vec<((DocId, usize, u64), Layers)>>);

impl LayerCache {
    /// The draw items of a page at a revision, kept for the next tiles of it.
    fn get(&self, key: (DocId, usize, u64)) -> Layers {
        let mut l = lock(&self.0);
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
    fn drop_doc(&self, doc: DocId) {
        lock(&self.0).retain(|((d, ..), _)| *d != doc);
    }
}

/// The DOCX engine's [`TileSource`].
pub struct DocxTiles {
    snaps: Arc<Snapshots>,
    layers: Arc<LayerCache>,
}

impl DocxTiles {
    pub fn new(snaps: Arc<Snapshots>) -> DocxTiles {
        DocxTiles { snaps, layers: Arc::default() }
    }
}

impl TileSource for DocxTiles {
    fn snapshot(&self, doc: DocId) -> Option<Arc<dyn Snap>> {
        let s = self.snaps.get(doc)?;
        Some(Arc::new(DocxSnap { doc, s, layers: self.layers.clone() }))
    }
    fn release(&self, doc: DocId) {
        self.layers.drop_doc(doc);
    }
    fn forget(&self, doc: DocId) {
        self.layers.drop_doc(doc);
        self.snaps.remove(doc);
    }
}

struct DocxSnap {
    doc: DocId,
    s: Arc<RenderSnap>,
    layers: Arc<LayerCache>,
}

impl Snap for DocxSnap {
    fn rev(&self) -> u64 {
        self.s.rev
    }
    fn pages(&self) -> usize {
        self.s.layout.pages.len()
    }
    fn page_size(&self, page: usize) -> Option<(f32, f32)> {
        self.s.layout.pages.get(page).map(|p| (p.w, p.h))
    }
    fn page_rev(&self, page: usize) -> u64 {
        self.s.page_revs.get(page).copied().unwrap_or(self.s.rev)
    }
    fn default_dark(&self) -> bool {
        self.s.opts.dark
    }
    fn draw(&self, page: usize, scale: f32, (x0, y0, w, h): (u32, u32, u32, u32), dark: bool) -> Result<(Vec<u8>, u32, u32), String> {
        let pg = self.s.layout.pages.get(page).ok_or("no such page")?;
        let layers = self.layers.get((self.doc, page, self.page_rev(page)));
        let layers = layers.get_or_init(|| wordcraft_render::page_draw_layers(&self.s.doc, pg, &self.s.opts));
        let mut opts = self.s.opts.clone();
        opts.dark = dark;
        let area = wordcraft_geom::Rect::new(x0 as f32 / scale, y0 as f32 / scale, w as f32 / scale, h as f32 / scale);
        let img = wordcraft_render::render_area_layers(&self.s.doc, pg, layers, area, scale, &opts);
        Ok((img.to_straight(), img.width, img.height))
    }
    fn thumb(&self, page: usize, max_w: u32, max_h: u32) -> Result<(Vec<u8>, u32, u32), String> {
        let pg = self.s.layout.pages.get(page).ok_or("no such page")?;
        let scale = (max_w as f32 / pg.w.max(1.0)).min(max_h as f32 / pg.h.max(1.0)).max(0.01);
        let img = wordcraft_render::render_page(&self.s.doc, pg, scale, &self.s.opts);
        Ok((img.to_straight(), img.width, img.height))
    }
}

/// A renderer of its own that draws DOCX documents (tests and tools; the host shares one).
pub fn start_renderer(snaps: Arc<Snapshots>, sink: Arc<dyn Sink>) -> Arc<Renderer> {
    let r = Renderer::start(sink);
    r.register(crate::KIND, Arc::new(DocxTiles::new(snaps)));
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A page's tiles share its draw items, made once per revision of the page; a newer revision
    /// replaces them, and only the last few pages' are kept.
    #[test]
    fn the_tiles_of_a_page_share_its_draw_items() {
        let l = LayerCache::default();
        let a = l.get((1, 3, 7));
        assert!(Arc::ptr_eq(&a, &l.get((1, 3, 7))), "the same page and revision");
        let b = l.get((1, 3, 8));
        assert!(!Arc::ptr_eq(&a, &b));
        assert_eq!(lock(&l.0).iter().filter(|((d, p, _), _)| (*d, *p) == (1, 3)).count(), 1, "the older revision went");
        for page in 0..2 * LAYER_PAGES {
            l.get((2, page, 1));
        }
        assert_eq!(lock(&l.0).len(), LAYER_PAGES);
        l.drop_doc(2);
        assert!(lock(&l.0).is_empty());
    }
}
