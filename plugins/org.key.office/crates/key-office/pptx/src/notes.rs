//! The speaker notes as a second text story: laid out by DeckCraft's text engine at the notes
//! pane's width (`notes.view {width}`), drawn by the host (`notes.render`), with the caret, the
//! selection, the input method's underlines and the spelling marks sent as geometry in the
//! notes area's own points (from its top left), and the pointer, keys, typing and formatting going
//! to the notes body through the engine's own text editing (`TextSel { notes: true }`).
//!
//! The notes are drawn as PowerPoint's notes pane shows them: the notes master's text style
//! (12 pt when it has none), wrapped at the pane's width, with their own formatting. Text in the
//! automatic colour (no colour of its own; the notes master's is the pane's, not the page's) is
//! drawn in the pane's ink, which the UI gives with its theme (`notes.view {ink}`, black when it
//! doesn't), so the pane follows the app's light or dark theme; colours the notes set are kept.

use std::hash::{Hash, Hasher};

use deckcraft_engine::geom::{Point, Rect, Xfrm};
use deckcraft_engine::model::resolve::Ctx;
use deckcraft_engine::model::text::{LevelStyle, ListStyle, Paragraph, RunProps, TextBody};
use deckcraft_engine::model::{ColorRef, Fill, Rgba, Shape, ShapeId, Slide};
use deckcraft_engine::{DocState, Session, TextSel};
use deckcraft_text::{Affinity, Pos, TextLayout};
use serde_json::{Value, json};

use crate::protocol::{Caret, PageRect, Pt, Underline};

/// The notes' stand-in shape (never in the deck).
const NOTES_SHAPE: ShapeId = ShapeId(u32::MAX - 17);
/// The default notes text size, PowerPoint's.
const NOTES_SIZE: f64 = 12.0;
/// Room the layout has below the text.
const TALL: f64 = 1.0e6;

/// The notes pane as the UI shows it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct NotesView {
    /// The width the notes wrap at, in points; 0 until the UI says.
    pub width: f64,
    /// Bumped whenever what `notes.render` draws changes.
    pub rev: u64,
    /// The colour of text in the automatic colour (the pane's theme ink); black when unset.
    pub ink: Option<Rgba>,
    /// What the last drawing was made from.
    print: u64,
}

/// The notes' size and drawing revision (`patch.notesLayout`).
#[derive(Clone, Copy, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct NotesLayout {
    pub w: f64,
    pub h: f64,
    pub rev: u64,
}

/// The current slide's notes as a text box at `width`: the notes master's text style, `ink` where
/// the notes don't colour their text, no insets, wrapped.
fn notes_shape(st: &DocState, width: f64, ink: Rgba) -> Option<Shape> {
    let slide = st.current_slide()?;
    let mut body: TextBody = slide.notes.clone();
    if body.paragraphs.is_empty() {
        body.paragraphs.push(Paragraph::default());
    }
    let mut style: ListStyle = st.doc.notes_master.as_ref().map(|m| m.body_style.clone()).unwrap_or_default();
    for level in 0..9u8 {
        let mut l: LevelStyle = style.level(level).cloned().unwrap_or_default();
        l.run.inherit(&RunProps { size: Some(NOTES_SIZE), ..Default::default() });
        // The automatic colour: the master's text colour is for the notes page, the pane draws
        // text that doesn't set one in its own ink.
        l.run.fill = Some(Fill::solid(ColorRef::rgb(ink)));
        style.set(level, l);
    }
    body.list_style = style;
    body.body.inset_l = Some(0.0);
    body.body.inset_t = Some(0.0);
    body.body.inset_r = Some(0.0);
    body.body.inset_b = Some(0.0);
    body.body.wrap = Some(true);
    body.body.autofit = None;
    body.body.anchor = None;
    Some(Shape { id: NOTES_SHAPE, text_box: true, xfrm: Some(Xfrm::new(0.0, 0.0, width.max(1.0), TALL)), text: Some(body), ..Default::default() })
}

/// The slide the notes are laid out against (its theme's fonts): the current slide with the
/// notes' stand-in shape alone on it.
fn stand_in(st: &DocState, shape: Shape) -> Option<Slide> {
    let slide = st.current_slide()?;
    Some(Slide { id: slide.id, layout: slide.layout, shapes: vec![shape], ..Default::default() })
}

/// The notes laid out at `width`.
pub fn layout(st: &DocState, width: f64) -> Option<TextLayout> {
    if !(width.is_finite() && width >= 1.0) {
        return None;
    }
    let sh = notes_shape(st, width, Rgba::BLACK)?;
    let slide = stand_in(st, sh.clone())?;
    let ctx = Ctx::for_slide(&st.doc, &slide)?;
    let body = sh.text.as_ref()?;
    let opts =
        deckcraft_text::Opts { rect: Rect::new(0.0, 0.0, width, TALL), fields: &deckcraft_text::NoFields, prompt_color: None, no_shrink: false };
    Some(deckcraft_text::layout(&ctx, &sh, body, &opts))
}

/// The notes' height: their text, at least one line.
fn height(l: &TextLayout) -> f64 {
    l.content_height.max(NOTES_SIZE * 1.2).ceil()
}

/// What the notes draw from: their text and formatting, the width, the ink, the deck's fonts.
fn print(st: &DocState, width: f64, ink: Option<Rgba>) -> u64 {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    width.to_bits().hash(&mut h);
    ink.map(|c| c.hex()).hash(&mut h);
    if let Some(s) = st.current_slide() {
        s.id.0.hash(&mut h);
        serde_json::to_string(&s.notes).unwrap_or_default().hash(&mut h);
        s.layout.hash(&mut h);
    }
    h.finish()
}

impl NotesView {
    /// The layout to tell the UI about when it changed since the last call.
    pub fn changed(&mut self, st: &DocState) -> Option<NotesLayout> {
        if self.width < 1.0 {
            return None;
        }
        let p = print(st, self.width, self.ink);
        if p == self.print {
            return None;
        }
        self.print = p;
        self.rev += 1;
        let l = layout(st, self.width)?;
        Some(NotesLayout { w: self.width, h: height(&l), rev: self.rev })
    }

    pub fn now(&self, st: &DocState) -> Option<NotesLayout> {
        let l = layout(st, self.width)?;
        Some(NotesLayout { w: self.width, h: height(&l), rev: self.rev })
    }
}

/// The notes drawn at `scale` pixels per point in `ink` (black when `None`): straight RGBA8 over
/// transparency, the notes' width by their height.
pub fn render(st: &DocState, width: f64, ink: Option<Rgba>, scale: f64) -> Result<(Vec<u8>, u32, u32), String> {
    if !(scale.is_finite() && scale > 0.0 && scale <= 16.0) {
        return Err("scale must be in (0, 16]".into());
    }
    let l = layout(st, width).ok_or("no notes to draw")?;
    let h = height(&l);
    let mut sh = notes_shape(st, width, ink.unwrap_or(Rgba::BLACK)).ok_or("no notes to draw")?;
    sh.xfrm = Some(Xfrm::new(0.0, 0.0, width, h));
    let slide = stand_in(st, sh).ok_or("no notes to draw")?;
    let img = deckcraft_engine::render::render_shape(&st.doc, &slide, NOTES_SHAPE, scale).ok_or("the notes could not be drawn")?;
    // `render_shape` draws the box grown by 8 points each side: cut that off.
    let (ow, oh) = ((width * scale).round().max(1.0) as u32, (h * scale).round().max(1.0) as u32);
    let pad = (8.0 * scale).floor() as u32;
    let src = img.to_straight();
    let mut out = vec![0u8; ow as usize * oh as usize * 4];
    for y in 0..oh.min(img.height.saturating_sub(pad)) {
        let from = (((y + pad) * img.width + pad) * 4) as usize;
        let n = (ow.min(img.width.saturating_sub(pad)) * 4) as usize;
        let to = (y * ow * 4) as usize;
        if let (Some(s), Some(d)) = (src.get(from..from + n), out.get_mut(to..to + n)) {
            d.copy_from_slice(s);
        }
    }
    Ok((out, ow, oh))
}

fn pt(p: Point) -> Pt {
    [p.x, p.y]
}

fn pos(p: (usize, usize)) -> Pos {
    Pos { para: p.0, ch: p.1 }
}

/// The caret, the selection and the composition in the notes (`selection.notes`), in the notes
/// area's points.
pub fn geometry(st: &DocState, width: f64) -> Option<Value> {
    let t = st.selection.text.as_ref().filter(|t| t.notes)?;
    let l = layout(st, width)?;
    let aff = if t.at_line_end() { Affinity::Upstream } else { Affinity::Downstream };
    let caret = l.caret_drawn(pos(t.caret), aff).map(|(x, top, bot)| Caret { page: 0, x, y: top, h: bot - top, ..Default::default() });
    let rects: Vec<PageRect> = if t.is_range() {
        let (a, b) = t.ordered();
        l.selection_rects(pos(a), pos(b)).into_iter().map(|r| PageRect { page: 0, x: r.x0, y: r.y0, w: r.width(), h: r.height() }).collect()
    } else {
        Vec::new()
    };
    let mut composition = Vec::new();
    if let Some(c) = &st.composition {
        let at = |ch: usize| Pos { para: c.start.0, ch: c.start.1 + ch };
        let mut add = |a: usize, b: usize, thick: bool| {
            for (x0, x1, y) in l.composition_underlines(at(a), at(b)) {
                composition.push(Underline { from: [x0, y], to: [x1, y], thick });
            }
        };
        add(0, c.len, false);
        if let Some((a, b)) = c.active {
            add(a, b.min(c.len), true);
        }
    }
    let mut v = json!({"caret": caret, "rects": rects, "collapsed": !t.is_range()});
    if !composition.is_empty() {
        v["composition"] = json!(composition);
    }
    Some(v)
}

/// Underlines under character ranges `(para, start, end)` of the notes, in the notes area's points.
pub fn underlines(st: &DocState, width: f64, ranges: &[(usize, usize, usize)]) -> Vec<(Pt, Pt)> {
    let Some(l) = layout(st, width) else { return Vec::new() };
    let mut out = Vec::new();
    for &(para, a, b) in ranges {
        for (x0, x1, y) in l.composition_underlines(Pos { para, ch: a }, Pos { para, ch: b }) {
            out.push((pt(Point::new(x0, y)), pt(Point::new(x1, y))));
        }
    }
    out
}

/// The notes position under a point of the notes area.
pub fn hit(st: &DocState, width: f64, x: f64, y: f64) -> Option<(usize, usize)> {
    let l = layout(st, width)?;
    let p = l.hit(Point::new(x, y));
    Some((p.para, p.ch))
}

/// A press, drag or release in the notes area: places the caret (`extend`: moves the selection's
/// end), a double click selects the word, a triple click the paragraph.
pub fn pointer(s: &mut Session, width: f64, x: f64, y: f64, clicks: u32, extend: bool) -> Result<(), String> {
    let st = s.active().ok_or("no presentation open")?;
    if st.selection.target != deckcraft_engine::Target::Slides {
        return Err("the notes are edited in Normal view".into());
    }
    let at = hit(st, width, x, y).ok_or("no notes here")?;
    let body = st.current_slide().map(|sl| sl.notes.clone()).unwrap_or_default();
    let was = st.selection.text.clone().filter(|t| t.notes);
    s.settle_composition();
    s.select(|_, sel| {
        let anchor = match (&was, extend) {
            (Some(t), true) => t.anchor,
            _ => at,
        };
        let (a, c) = match clicks {
            2 => deckcraft_engine::model::edit::word_at(&body, at),
            n if n >= 3 => {
                let n = body.paragraphs.get(at.0).map_or(0, Paragraph::char_len);
                ((at.0, 0), (at.0, n))
            }
            _ => (anchor, at),
        };
        sel.shapes.clear();
        sel.cells = None;
        sel.text = Some(TextSel { notes: true, anchor: a, caret: c, ..Default::default() });
    })
    .map_err(|e| e.to_string())
}

/// Keys the engine can't move by in the notes (it has no layout of them): up and down a line,
/// to the line's start and end (Home/End, ⌘←/⌘→ on the Mac). `None`: not one of them.
pub fn line_key(s: &mut Session, width: f64, name: &str, m: deckcraft_engine::Mods) -> Option<Result<(), String>> {
    let st = s.active()?;
    let t = st.selection.text.clone().filter(|t| t.notes)?;
    let mac_line = m.cmd && cfg!(target_os = "macos");
    let to = match name {
        "ArrowUp" if !m.cmd && !m.alt => "up",
        "ArrowDown" if !m.cmd && !m.alt => "down",
        "Home" if !m.cmd => "lineStart",
        "End" if !m.cmd => "lineEnd",
        "ArrowLeft" if mac_line && !m.alt => "lineStart",
        "ArrowRight" if mac_line && !m.alt => "lineEnd",
        _ => return None,
    };
    let l = layout(st, width)?;
    let aff = if t.at_line_end() { Affinity::Upstream } else { Affinity::Downstream };
    let x = l.caret_drawn(pos(t.caret), aff).map_or(0.0, |c| c.0);
    let (p, a) = match to {
        "up" => l.vertical_affine(pos(t.caret), aff, false, x),
        "down" => l.vertical_affine(pos(t.caret), aff, true, x),
        "lineStart" => (l.line_bounds_affine(pos(t.caret), aff).0, Affinity::Downstream),
        _ => l.line_end_caret(pos(t.caret), aff),
    };
    let new = (p.para, p.ch);
    s.settle_composition();
    Some(
        s.select(|_, sel| {
            if let Some(tt) = sel.text.as_mut() {
                tt.caret = new;
                tt.line_end = (a == Affinity::Upstream).then_some(new);
                if !m.shift {
                    tt.anchor = new;
                }
            }
        })
        .map_err(|e| e.to_string()),
    )
}
