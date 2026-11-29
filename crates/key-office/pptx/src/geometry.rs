//! The selection as the UI draws it, in surface points: shape frames and their handles, the text
//! caret and range, table cells, the composition, and what a drag shows. The same geometry the
//! egui canvas draws (`ui-egui/src/canvas/overlays.rs`), from the engine's own functions.

use deckcraft_engine::cmd::{self as ecmd, xfrm_of};
use deckcraft_engine::geom::{Affine, Point, Rect, Xfrm};
use deckcraft_engine::model::resolve::{self, Ctx};
use deckcraft_engine::model::{Fill, Presentation, Shape, ShapeKind};
use deckcraft_engine::tools::{ToolKind, box_handles, wordart_handles};
use deckcraft_engine::{DocState, Selection, Session, Target, TextSel};
use serde_json::{Value, json};

use crate::crop::CropMode;
use crate::protocol::{Caret, Feedback, FormatState, GuideLine, Handle, ListState, PageRect, Pt, SelectionGeometry, ShapeFormat, Underline};

/// Longest selected text a patch carries.
const MAX_SELECTED_TEXT: usize = 10_000;

fn pt(p: Point) -> Pt {
    [p.x, p.y]
}

/// The surface the edited shapes are on (a slide's index, or a master view's surface).
pub fn edited_surface(st: &DocState) -> usize {
    crate::render::current_surface(&st.doc, st.selection.target, st.selection.slide)
}

/// The resolution context of the edited tree (the engine's `cmd::text::ctx_for`).
pub fn ctx_for<'a>(doc: &'a Presentation, sel: &Selection) -> Option<Ctx<'a>> {
    match sel.target {
        Target::Slides => doc.slides.get(sel.slide).and_then(|s| Ctx::for_slide(doc, s)),
        Target::Master { master } => doc.masters.get(master).map(|m| Ctx::for_master(doc, m)),
        t @ (Target::Handout | Target::NotesMaster) => deckcraft_engine::page_master(doc, t).map(|m| Ctx::for_master(doc, m)),
        Target::Layout { master, layout } => doc.masters.get(master).and_then(|m| m.layouts.get(layout).map(|l| Ctx::for_layout(doc, m, l))),
    }
}

/// A box's unrotated rect on `page`.
pub fn rect_of(page: usize, x: &Xfrm) -> PageRect {
    PageRect { page, x: x.x, y: x.y, w: x.w, h: x.h }
}

/// A local rect under `affine` (rotation and translation only) as an unrotated rect about its
/// centre, and the rotation.
fn placed_rect(page: usize, affine: Affine, r: Rect) -> (PageRect, f64) {
    let c = affine * Point::new((r.x0 + r.x1) / 2.0, (r.y0 + r.y1) / 2.0);
    let [a, b, ..] = affine.as_coeffs();
    let rot = b.atan2(a).to_degrees();
    (PageRect { page, x: c.x - r.width() / 2.0, y: c.y - r.height() / 2.0, w: r.width(), h: r.height() }, rot)
}

/// What a shape is, for its frame's look and the UI's contextual tabs.
pub fn shape_kind(sh: &Shape) -> &'static str {
    if sh.diagram.is_some() {
        return "smartArt";
    }
    match &sh.kind {
        ShapeKind::Picture { .. } => "picture",
        ShapeKind::Table(_) => "table",
        ShapeKind::Chart(_) => "chart",
        ShapeKind::Group { .. } => "group",
        ShapeKind::Media(_) => "media",
        ShapeKind::Connector { .. } => "connector",
        ShapeKind::Ink { .. } => "ink",
        ShapeKind::Model3d { .. } | ShapeKind::Opaque { .. } => "object",
        ShapeKind::Shape if sh.is_line() => "line",
        ShapeKind::Shape if sh.ph.is_some() => "placeholder",
        ShapeKind::Shape if sh.text_box => "textBox",
        ShapeKind::Shape => "shape",
    }
}

fn shape_handles(s: &Session, st: &DocState, page: usize, out: &mut Vec<Handle>) {
    let editing = st.selection.text.as_ref().filter(|t| !t.notes).map(|t| t.shape);
    let single = st.selection.shapes.len() == 1;
    for id in &st.selection.shapes {
        let Some(sh) = st.shape(*id) else { continue };
        let x = xfrm_of(&st.doc, &st.selection, sh);
        let a = x.affine();
        let mut h = Handle { kind: shape_kind(sh).into(), rect: rect_of(page, &x), id: Some(id.0), locked: sh.locked, ..Default::default() };
        if x.rot != 0.0 {
            h.rotation = Some(x.rot);
        }
        if sh.is_line() {
            h.ends = Some(vec![pt(a * Point::new(0.0, 0.0)), pt(a * Point::new(x.w, x.h))]);
            if let ShapeKind::Connector { start, end } = &sh.kind {
                h.glued = Some(vec![start.is_some(), end.is_some()]);
            }
            out.push(h);
            continue;
        }
        if s.tool.editing_points(st) == Some(sh.id) {
            h.kind = "points".into();
            h.points = Some(ecmd::points::slide_vertices(&st.doc, &st.selection, sh).into_iter().flatten().map(pt).collect());
            if let Some((path, index)) = s.tool.edit_vertex
                && let Some((hin, hout, _)) = ecmd::points::slide_handles(&st.doc, &st.selection, sh, path, index)
            {
                h.adjust = Some([hin, hout].into_iter().flatten().map(pt).collect());
            }
            out.push(h);
            continue;
        }
        let editing_this = editing == Some(*id);
        h.editing = editing_this;
        let (resize, rot) = box_handles(&x);
        h.resize = Some(resize.iter().map(|p| pt(*p)).collect());
        if !sh.locked && (single || !editing_this) {
            if !editing_this {
                h.rotate = Some(pt(rot));
            }
            let geo = deckcraft_engine::render::shape_geometry(sh, x.w, x.h);
            let mut adjust: Vec<Pt> = geo.handles.iter().map(|hd| pt(a * hd.pos)).collect();
            adjust.extend(wordart_handles(&st.doc, &st.selection, sh, x.w, x.h).iter().map(|hd| pt(a * hd.pos)));
            if !adjust.is_empty() {
                h.adjust = Some(adjust);
            }
        }
        out.push(h);
    }
}

fn cell_handles(st: &DocState, page: usize, out: &mut Vec<Handle>) {
    use deckcraft_engine::cmd::table::{in_range, selected_range, table_frame};
    // The cell being typed in.
    if let Some(ts) = &st.selection.text
        && let (Some((r, c)), Some(sh)) = (ts.cell, st.shape(ts.shape))
        && let Some(f) = table_frame(st, sh)
        && let Some(cr) = f.cell_rect(r, c)
    {
        let (rect, rot) = placed_rect(page, f.affine, cr);
        out.push(Handle { kind: "cell".into(), rect, rotation: (rot.abs() > 1e-9).then_some(rot), id: Some(ts.shape.0), ..Default::default() });
    }
    // Selected cells, each merged cell as drawn.
    if let Some((id, ..)) = st.selection.cells
        && st.selection.text.is_none()
        && let Some(sh) = st.shape(id)
        && let ShapeKind::Table(table) = &sh.kind
        && let Some(f) = table_frame(st, sh)
    {
        let range = selected_range(st.selection.cells, id, table);
        for (_, _, cr) in f.cells.iter().filter(|(r, c, _)| range.is_some() && in_range(range, *r, *c)) {
            let (rect, rot) = placed_rect(page, f.affine, *cr);
            out.push(Handle { kind: "cells".into(), rect, rotation: (rot.abs() > 1e-9).then_some(rot), id: Some(id.0), ..Default::default() });
        }
    }
}

/// The text of a range of a text body.
fn range_text(body: &deckcraft_engine::model::TextBody, (a, b): ((usize, usize), (usize, usize))) -> String {
    let mut out = String::new();
    for (i, p) in body.paragraphs.iter().enumerate().take(b.0 + 1).skip(a.0) {
        let t = p.text();
        let from = if i == a.0 { a.1 } else { 0 };
        let to = if i == b.0 { b.1 } else { usize::MAX };
        if i > a.0 {
            out.push('\n');
        }
        out.extend(t.chars().skip(from).take(to.saturating_sub(from)));
        if out.len() > MAX_SELECTED_TEXT {
            break;
        }
    }
    out.chars().take(MAX_SELECTED_TEXT).collect()
}

fn text_geometry(st: &DocState, ts: &TextSel, page: usize, g: &mut SelectionGeometry) {
    g.collapsed = !ts.is_range();
    let mut editing = json!({"shape": ts.shape.0, "notes": ts.notes});
    if let Some((r, c)) = ts.cell {
        editing["cell"] = json!([r, c]);
    }
    g.editing = Some(editing);
    if let Some(body) = ecmd::text::body_of(st, ts)
        && ts.is_range()
    {
        g.text = Some(range_text(body, ts.ordered()));
    }
    if ts.notes {
        return;
    }
    if ts.is_range()
        && let Some((l, m)) = ecmd::text::text_frame(st, ts)
    {
        let pos = |p: (usize, usize)| deckcraft_text::Pos { para: p.0, ch: p.1 };
        let (s0, s1) = ts.ordered();
        let quads: Vec<[Pt; 4]> = l
            .selection_rects(pos(s0), pos(s1))
            .into_iter()
            .map(|r| [Point::new(r.x0, r.y0), Point::new(r.x1, r.y0), Point::new(r.x1, r.y1), Point::new(r.x0, r.y1)].map(|q| pt(m * q)))
            .collect();
        g.rects = quads
            .iter()
            .map(|q| {
                let (x0, x1) = q.iter().fold((f64::MAX, f64::MIN), |(lo, hi), p| (lo.min(p[0]), hi.max(p[0])));
                let (y0, y1) = q.iter().fold((f64::MAX, f64::MIN), |(lo, hi), p| (lo.min(p[1]), hi.max(p[1])));
                PageRect { page, x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
            })
            .collect();
        let turned = (m.as_coeffs()[1]).abs() > 1e-9;
        if turned {
            g.quads = Some(quads);
        }
    }
    if let Some((top, bot)) = ecmd::text::caret_line(st, ts) {
        let upright = (top.x - bot.x).abs() < 1e-6;
        g.caret = Some(Caret {
            page,
            x: top.x,
            y: top.y,
            h: (bot - top).hypot(),
            x2: (!upright).then_some(bot.x),
            y2: (!upright).then_some(bot.y),
            color: ecmd::text::caret_color(st, ts).map(|c| format!("#{}", c.hex().trim_start_matches('#'))),
        });
    }
    let lines = ecmd::text::composition_underlines(st);
    if !lines.is_empty() {
        g.composition = Some(lines.into_iter().map(|(a, b, thick)| Underline { from: pt(a), to: pt(b), thick }).collect());
    }
}

/// The selection's geometry now.
pub fn selection(s: &Session, crop: Option<&CropMode>) -> SelectionGeometry {
    let Some(st) = s.active() else { return SelectionGeometry { kind: "none".into(), ..Default::default() } };
    let page = edited_surface(st);
    let sel = &st.selection;
    let mut g = SelectionGeometry {
        kind: if sel.text.is_some() {
            "text"
        } else if sel.cells.is_some() {
            "cells"
        } else if !sel.shapes.is_empty() {
            "shapes"
        } else if !sel.slides.is_empty() {
            "slides"
        } else {
            "none"
        }
        .into(),
        collapsed: true,
        shapes: sel.shapes.iter().map(|id| id.0).collect(),
        slides: sel.slides.iter().map(|id| u64::from(id.0)).collect(),
        ..Default::default()
    };
    let mut handles = Vec::new();
    match crop.and_then(|c| c.handles(st, page)) {
        Some(h) => handles = h,
        None => shape_handles(s, st, page, &mut handles),
    }
    cell_handles(st, page, &mut handles);
    if !handles.is_empty() {
        g.handles = Some(handles);
    }
    if let Some(ts) = &sel.text {
        text_geometry(st, ts, page, &mut g);
    }
    g
}

/// What the tool shows while it drags: smart guides, the marquee, a shape being drawn.
pub fn feedback(s: &Session) -> Option<Feedback> {
    let t = &s.tool;
    let page = s.active().map_or(0, edited_surface);
    let mut f = Feedback {
        guides: t.guides.iter().map(|g| GuideLine { vertical: g.vertical, pos: g.pos, from: g.from, to: g.to }).collect(),
        marquee: t.marquee.map(|m| PageRect { page, x: m.x0.min(m.x1), y: m.y0.min(m.y1), w: m.width().abs(), h: m.height().abs() }),
        path: t.path_preview.iter().map(|p| pt(*p)).collect(),
        sites: t.sites.iter().map(|p| pt(*p)).collect(),
        glue: t.glue.map(pt),
        ink: t.ink_preview.iter().map(|(x, y, p)| [*x, *y, f64::from(*p)]).collect(),
        guide_drag: t.guide_drag,
        ..Default::default()
    };
    if let Some(x) = t.preview {
        let preset = match &t.kind {
            ToolKind::Shape { preset } => preset.clone(),
            _ => "rect".into(),
        };
        let mut v = json!({"rect": rect_of(page, &x), "preset": preset});
        if deckcraft_engine::geom::preset::is_line_like(&preset) {
            let a = x.affine();
            v["ends"] = json!([pt(a * Point::new(0.0, 0.0)), pt(a * Point::new(x.w, x.h))]);
        }
        f.preview = Some(v);
    }
    (f != Feedback::default()).then_some(f)
}

fn fill_name(ctx: &Ctx, f: &Fill, style: Option<deckcraft_color::Rgba>) -> String {
    match f {
        Fill::None => "none".into(),
        Fill::Solid { color } => format!("#{}", ctx.color(color, style).hex().trim_start_matches('#')),
        Fill::Gradient(_) => "gradient".into(),
        Fill::Picture(_) => "picture".into(),
        Fill::Pattern(_) => "pattern".into(),
        Fill::Group => "group".into(),
        Fill::Background => "background".into(),
    }
}

fn shape_format(st: &DocState) -> Option<ShapeFormat> {
    let id = st.selection.shapes.first().copied().or_else(|| st.selection.text.as_ref().filter(|t| !t.notes).map(|t| t.shape))?;
    let sh = st.shape(id)?;
    let x = xfrm_of(&st.doc, &st.selection, sh);
    let ctx = ctx_for(&st.doc, &st.selection)?;
    let (fill, fill_style) = resolve::fill(&ctx, sh);
    let (line, line_style) = resolve::line(&ctx, sh);
    Some(ShapeFormat {
        id: id.0,
        kind: shape_kind(sh).into(),
        name: sh.name.clone(),
        preset: match &sh.geom {
            deckcraft_engine::model::Geom::Preset { name, .. } => Some(name.clone()),
            _ => None,
        },
        x: x.x,
        y: x.y,
        w: x.w,
        h: x.h,
        rotation: x.rot,
        flip_h: x.flip_h,
        flip_v: x.flip_v,
        fill: fill.as_ref().map(|f| fill_name(&ctx, f, fill_style)),
        line: line.fill.as_ref().map(|f| fill_name(&ctx, f, line_style)),
        line_width: line.width,
        alt_text: sh.descr.clone(),
        locked: sh.locked,
        placeholder: sh.ph.as_ref().map(|p| format!("{:?}", p.kind)),
        count: st.selection.shapes.len().max(1),
    })
}

/// The formatting of the selection: the engine's `format.state` (what the egui ribbon reads) and
/// the selected shape's frame, fill and line.
pub fn format_state(s: &mut Session) -> FormatState {
    let Some(st) = s.active() else { return FormatState::default() };
    let shape = shape_format(st);
    if st.selection.shapes.is_empty() && st.selection.text.is_none() {
        return FormatState { shape, ..Default::default() };
    }
    let v = s.execute("format.state", &json!({})).unwrap_or(Value::Null);
    let str_of = |k: &str| v.get(k).and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
    let bool_of = |k: &str| v.get(k).and_then(Value::as_bool);
    let list = if bool_of("bullets") == Some(true) {
        Some(ListState { kind: "bullet".into(), level: 0 })
    } else if bool_of("numbering") == Some(true) {
        Some(ListState { kind: "number".into(), level: 0 })
    } else {
        None
    };
    let align = str_of("align").map(|a| {
        match a.as_str() {
            "l" => "left",
            "ctr" => "center",
            "r" => "right",
            "just" => "justify",
            "dist" => "distribute",
            other => return other.to_string(),
        }
        .to_string()
    });
    FormatState {
        font: str_of("font"),
        size: v.get("size").and_then(Value::as_f64),
        bold: bool_of("bold"),
        italic: bool_of("italic"),
        underline: bool_of("underline").map(|u| if u { "single" } else { "none" }.to_string()),
        strike: bool_of("strike"),
        superscript: bool_of("superscript"),
        subscript: bool_of("subscript"),
        color: None,
        highlight: None,
        align,
        line_spacing: v.get("lineSpacing").cloned().filter(|v| !v.is_null()),
        list,
        lang: str_of("lang"),
        shape,
        extra: v.get("painter").map(|p| [("painter".to_string(), p.clone())].into_iter().collect()),
    }
}
