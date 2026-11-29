//! What the kit's renderer draws for a deck: the snapshots the command thread publishes with each
//! patch. A deck's pages are its *surfaces*: the slides in Normal view, the masters and layouts in
//! Slide Master view, the handout or notes master in theirs.
//!
//! Each surface has a stable key (a slide's engine id, a layout's master and layout ids), and the
//! revision it last changed at: kept while what it draws is the same objects (DeckCraft's history
//! shares unchanged slides and masters as `Arc`s). The tile cache keys on both, so inserting,
//! deleting or moving a slide leaves the other slides' tiles cached.
//!
//! Tiles cover a surface's `extent`: the slide, grown onto the pasteboard (in steps of
//! [`EXTENT_STEP`], at most a slide's size each side) when shapes reach off it, as the editor
//! shows them. Thumbnails are the slide alone, as the show draws it.

use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::sync::{Arc, Mutex};

use deckcraft_engine::model::{Presentation, Shape, ShapeId, ShapeKind, text::RunKind};
use deckcraft_engine::render::{RenderOpts, needs_filters, render_layout, render_slide};
use deckcraft_engine::{Target, geom::Rect};
use key_office_kit::DocId;
use key_office_kit::render::{Snap, TileSource};

use crate::protocol::{Extent, PageSize};

/// The pasteboard grows in steps of half an inch, so a shape nudged off the slide doesn't move
/// the tile grid on every nudge.
pub const EXTENT_STEP: f64 = 36.0;

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// What one page of the deck is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Surface {
    Slide(usize),
    /// A master (`layout: None`) or one of its layouts, by index.
    Layout {
        master: usize,
        layout: Option<usize>,
    },
    /// The handout or notes master (Target::Handout / NotesMaster).
    PageMaster(Target),
}

/// The surfaces a view shows: the slides, or in Slide Master view each master followed by its
/// layouts, or the one handout or notes master page.
pub fn surfaces(p: &Presentation, target: Target) -> Vec<Surface> {
    match target {
        Target::Slides => (0..p.slides.len()).map(Surface::Slide).collect(),
        Target::Master { .. } | Target::Layout { .. } => p
            .masters
            .iter()
            .enumerate()
            .flat_map(|(m, master)| {
                std::iter::once(Surface::Layout { master: m, layout: None })
                    .chain((0..master.layouts.len()).map(move |l| Surface::Layout { master: m, layout: Some(l) }))
            })
            .collect(),
        t @ (Target::Handout | Target::NotesMaster) => vec![Surface::PageMaster(t)],
    }
}

/// The surface a target edits, as an index into [`surfaces`].
pub fn current_surface(p: &Presentation, target: Target, slide: usize) -> usize {
    match target {
        Target::Slides => slide,
        Target::Master { master } => surfaces(p, target).iter().position(|s| *s == Surface::Layout { master, layout: None }).unwrap_or(0),
        Target::Layout { master, layout } => {
            surfaces(p, target).iter().position(|s| *s == Surface::Layout { master, layout: Some(layout) }).unwrap_or(0)
        }
        Target::Handout | Target::NotesMaster => 0,
    }
}

/// A surface's stable key for the tile cache.
fn surface_key(p: &Presentation, s: Surface) -> u64 {
    match s {
        Surface::Slide(i) => p.slides.get(i).map_or(u64::MAX, |sl| u64::from(sl.id.0)),
        Surface::Layout { master, layout } => {
            let m = p.masters.get(master);
            let mid = m.map_or(0, |m| u64::from(m.id.0));
            let lid = layout.and_then(|l| m.and_then(|m| m.layouts.get(l))).map_or(0, |l| u64::from(l.id.0) + 1);
            (1 << 62) | (mid << 31) | lid
        }
        Surface::PageMaster(t) => (2 << 62) | u64::from(matches!(t, Target::NotesMaster)),
    }
}

/// Whether text on `shapes` shows the slide's number (a `slidenum` field): such a slide draws
/// differently once it moves.
fn numbers_slides(shapes: &[Shape]) -> bool {
    shapes.iter().any(|sh| {
        sh.text
            .as_ref()
            .is_some_and(|t| t.paragraphs.iter().any(|p| p.runs.iter().any(|r| matches!(&r.kind, RunKind::Field { field } if field == "slidenum"))))
            || match &sh.kind {
                ShapeKind::Group { children, .. } => numbers_slides(children),
                _ => false,
            }
    })
}

/// What a surface draws from, as identities: the same fingerprint draws the same picture.
fn fingerprint(p: &Presentation, s: Surface, editing: Option<ShapeId>, deck: u64) -> u64 {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    deck.hash(&mut h);
    editing.map(|id| id.0).hash(&mut h);
    match s {
        Surface::Slide(i) => {
            if let Some(sl) = p.slides.get(i) {
                (Arc::as_ptr(sl) as usize).hash(&mut h);
                let master = p.masters.iter().find(|m| m.layout(sl.layout).is_some());
                master.map(|m| Arc::as_ptr(m) as usize).hash(&mut h);
                let layout = master.and_then(|m| m.layout(sl.layout));
                if numbers_slides(&sl.shapes)
                    || layout.is_some_and(|l| numbers_slides(&l.shapes))
                    || master.is_some_and(|m| numbers_slides(&m.shapes))
                {
                    i.hash(&mut h);
                }
            }
        }
        Surface::Layout { master, .. } => {
            p.masters.get(master).map(|m| Arc::as_ptr(m) as usize).hash(&mut h);
        }
        Surface::PageMaster(t) => {
            deckcraft_engine::page_master(p, t).map(|m| Arc::as_ptr(m) as usize).hash(&mut h);
        }
    }
    h.finish()
}

/// What deck-wide settings every surface draws with (size, header and footer, theme-level parts).
fn deck_print(p: &Presentation) -> u64 {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    p.slide_size.width.to_bits().hash(&mut h);
    p.slide_size.height.to_bits().hash(&mut h);
    p.notes_size.width.to_bits().hash(&mut h);
    format!("{:?}", p.header_footer).hash(&mut h);
    h.finish()
}

/// The page's size in points (the slide's, or the notes page's for the handout and notes masters).
fn surface_size(p: &Presentation, s: Surface) -> (f64, f64) {
    match s {
        Surface::PageMaster(_) => (p.notes_size.width, p.notes_size.height),
        _ => (p.slide_size.width, p.slide_size.height),
    }
}

/// What tiles cover: the page grown by what draws off it, outward in [`EXTENT_STEP`]s, at most a
/// page's size each side.
fn surface_extent(p: &Presentation, s: Surface) -> Rect {
    let (w, h) = surface_size(p, s);
    let drawn = match s {
        Surface::Slide(i) => deckcraft_engine::render::slide_extent(p, i),
        Surface::Layout { master, layout } => deckcraft_engine::render::layout_extent(p, master, layout),
        Surface::PageMaster(_) => Rect::new(0.0, 0.0, w, h),
    };
    // How far it reaches past an edge, in whole steps, at most a page.
    let past = |by: f64, page: f64| if by.is_finite() && by > 1e-6 { ((by / EXTENT_STEP).ceil() * EXTENT_STEP).min(page) } else { 0.0 };
    Rect::new(-past(-drawn.x0, w), -past(-drawn.y0, h), w + past(drawn.x1 - w, w), h + past(drawn.y1 - h, h))
}

#[derive(Clone, Debug)]
pub struct SurfaceSnap {
    pub surface: Surface,
    pub key: u64,
    pub rev: u64,
    print: u64,
    pub size: (f64, f64),
    pub extent: Rect,
}

impl SurfaceSnap {
    pub fn page_size(&self) -> PageSize {
        let e = self.extent;
        PageSize { w: self.size.0, h: self.size.1, extent: Some(Extent { x: e.x0, y: e.y0, w: e.width(), h: e.height() }) }
    }
}

pub struct PptxSnap {
    pub rev: u64,
    pub pres: Arc<Presentation>,
    pub surfaces: Vec<SurfaceSnap>,
    /// The shape whose text is being edited, on which surface: drawn without its prompt.
    pub editing: Option<(usize, ShapeId)>,
}

impl PptxSnap {
    fn opts(&self, page: usize, scale: f64) -> RenderOpts<'static> {
        RenderOpts { scale, edit: true, editing_text: self.editing.filter(|e| e.0 == page).map(|e| e.1), ..Default::default() }
    }
}

impl Snap for PptxSnap {
    fn rev(&self) -> u64 {
        self.rev
    }
    fn pages(&self) -> usize {
        self.surfaces.len()
    }
    /// The extent's size: what tiles cover.
    fn page_size(&self, page: usize) -> Option<(f32, f32)> {
        self.surfaces.get(page).map(|s| (s.extent.width() as f32, s.extent.height() as f32))
    }
    fn page_rev(&self, page: usize) -> u64 {
        self.surfaces.get(page).map_or(self.rev, |s| s.rev)
    }
    fn page_key(&self, page: usize) -> u64 {
        self.surfaces.get(page).map_or(page as u64, |s| s.key)
    }
    fn draw(&self, page: usize, scale: f32, (x0, y0, w, h): (u32, u32, u32, u32), _dark: bool) -> Result<(Vec<u8>, u32, u32), String> {
        let s = self.surfaces.get(page).ok_or("no such slide")?;
        let scale = f64::from(scale);
        // Tile pixel (0, 0) is extent point (x0, y0) / scale from the extent's corner.
        let offset = (-(s.extent.x0 * scale + f64::from(x0)), -(s.extent.y0 * scale + f64::from(y0)));
        let mut opts = RenderOpts { offset, size: Some((w, h)), ..self.opts(page, scale) };
        let img = match s.surface {
            Surface::Slide(i) => {
                let slide = self.pres.slides.get(i).ok_or("no such slide")?;
                // Blur-based effects need a worker thread of the slide renderer's own.
                opts.threads = u16::from(needs_filters(&self.pres, slide));
                render_slide(&self.pres, i, &opts)
            }
            Surface::Layout { master, layout } => render_layout(&self.pres, master, layout, &opts),
            Surface::PageMaster(t) => {
                let p = deckcraft_engine::master_page(&self.pres, t).ok_or("no such master")?;
                render_layout(&p, 0, None, &opts)
            }
        };
        Ok((img.to_straight(), img.width, img.height))
    }
    fn thumb(&self, page: usize, max_w: u32, max_h: u32) -> Result<(Vec<u8>, u32, u32), String> {
        let s = self.surfaces.get(page).ok_or("no such slide")?;
        let (sw, sh) = (s.size.0.max(1.0), s.size.1.max(1.0));
        let scale = (f64::from(max_w) / sw).min(f64::from(max_h) / sh).max(0.01);
        let img = match s.surface {
            Surface::Slide(i) => {
                let slide = self.pres.slides.get(i).ok_or("no such slide")?;
                render_slide(&self.pres, i, &RenderOpts { scale, threads: u16::from(needs_filters(&self.pres, slide)), ..Default::default() })
            }
            Surface::Layout { master, layout } => render_layout(&self.pres, master, layout, &RenderOpts { scale, edit: true, ..Default::default() }),
            Surface::PageMaster(t) => {
                let p = deckcraft_engine::master_page(&self.pres, t).ok_or("no such master")?;
                render_layout(&p, 0, None, &RenderOpts { scale, edit: true, ..Default::default() })
            }
        };
        Ok((img.to_straight(), img.width, img.height))
    }
}

/// What publishing a snapshot changed.
#[derive(Debug, Default)]
pub struct Published {
    /// Surfaces whose picture changed (by index).
    pub changed: Vec<usize>,
    /// The surfaces are different ones, or in a different order, or another size.
    pub layout_changed: bool,
}

/// The snapshots the command thread publishes, which the shared renderer draws. Surface
/// revisions come from a counter of its own, not the deck's revision: a preview, and the deck put
/// back after it, are different pictures at the same deck revision.
#[derive(Default)]
pub struct Snaps(Mutex<HashMap<DocId, Arc<PptxSnap>>>, std::sync::atomic::AtomicU64);

impl Snaps {
    pub fn get(&self, doc: DocId) -> Option<Arc<PptxSnap>> {
        lock(&self.0).get(&doc).cloned()
    }

    /// Publishes the document as it is drawn now (`rev`: the deck's revision): `target` the view,
    /// `editing` the shape whose text is being edited on surface `current`.
    pub fn put(&self, doc: DocId, rev: u64, pres: Arc<Presentation>, target: Target, current: usize, editing: Option<ShapeId>) -> Published {
        let mut map = lock(&self.0);
        let old = map.get(&doc).cloned();
        let stamp = self.1.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
        let deck = deck_print(&pres);
        let editing = editing.map(|id| (current, id));
        let mut out = Published::default();
        let list: Vec<SurfaceSnap> = surfaces(&pres, target)
            .into_iter()
            .enumerate()
            .map(|(i, surface)| {
                let key = surface_key(&pres, surface);
                let print = fingerprint(&pres, surface, editing.filter(|e| e.0 == i).map(|e| e.1), deck);
                match old.as_ref().and_then(|o| o.surfaces.iter().find(|s| s.key == key)) {
                    Some(s) if s.print == print => SurfaceSnap { surface, ..s.clone() },
                    _ => {
                        out.changed.push(i);
                        SurfaceSnap { surface, key, rev: stamp, print, size: surface_size(&pres, surface), extent: surface_extent(&pres, surface) }
                    }
                }
            })
            .collect();
        out.layout_changed = old.as_ref().is_none_or(|o| {
            o.surfaces.len() != list.len() || o.surfaces.iter().zip(&list).any(|(a, b)| a.key != b.key || a.size != b.size || a.extent != b.extent)
        });
        map.insert(doc, Arc::new(PptxSnap { rev, pres, surfaces: list, editing }));
        out
    }

    pub fn remove(&self, doc: DocId) {
        lock(&self.0).remove(&doc);
    }
}

pub struct PptxTiles(pub Arc<Snaps>);

impl TileSource for PptxTiles {
    fn snapshot(&self, doc: DocId) -> Option<Arc<dyn Snap>> {
        self.0.get(doc).map(|s| s as Arc<dyn Snap>)
    }
    fn forget(&self, doc: DocId) {
        self.0.remove(doc);
    }
}
