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
        // The character after the caret on its line: its drawn width (Vim's block caret).
        let next = (!ts.is_range() && upright)
            .then(|| ecmd::text::text_frame(st, ts))
            .flatten()
            .and_then(|(l, m)| {
                let at = deckcraft_text::Pos { para: ts.caret.0, ch: ts.caret.1 };
                let r = l.selection_rects(at, deckcraft_text::Pos { para: at.para, ch: at.ch + 1 }).into_iter().next()?;
                let (a, b) = (m * Point::new(r.x0, r.y0), m * Point::new(r.x1, r.y0));
                let w = (b.x - a.x).abs();
                (w > 0.01).then_some(w)
            });
        g.caret = Some(Caret {
            page,
            x: top.x,
            y: top.y,
            h: (bot - top).hypot(),
            x2: (!upright).then_some(bot.x),
            y2: (!upright).then_some(bot.y),
            color: ecmd::text::caret_color(st, ts).map(|c| format!("#{}", c.hex().trim_start_matches('#'))),
            next,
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
        Fill::Solid { color } => hex(ctx.color(color, style)),
        Fill::Gradient(_) => "gradient".into(),
        Fill::Picture(_) => "picture".into(),
        Fill::Pattern(_) => "pattern".into(),
        Fill::Group => "group".into(),
        Fill::Background => "background".into(),
    }
}

fn hex(c: deckcraft_color::Rgba) -> String {
    format!("#{}", c.hex().trim_start_matches('#'))
}

/// One value when every one of `items` has it, else `None` (mixed, or nothing to ask).
fn same<T: PartialEq>(mut items: impl Iterator<Item = T>) -> Option<T> {
    let first = items.next()?;
    items.all(|x| x == first).then_some(first)
}

/// What one selected shape shows in the Shape Format tab and the Format Shape pane.
fn one_shape(st: &DocState, ctx: &Ctx, sh: &Shape) -> ShapeFormat {
    let x = xfrm_of(&st.doc, &st.selection, sh);
    let (fill, fill_style) = resolve::fill(ctx, sh);
    let (line, line_style) = resolve::line(ctx, sh);
    let (effects, _) = resolve::effects(ctx, sh);
    let alpha = |f: &Option<Fill>, style: Option<deckcraft_color::Rgba>| match f {
        Some(Fill::Solid { color }) => Some(1.0 - f64::from(ctx.color(color, style).a) / 255.0),
        _ => None,
    };
    let line_fill = line.fill.clone();
    ShapeFormat {
        id: sh.id.0,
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
        fill: fill.as_ref().map(|f| fill_name(ctx, f, fill_style)),
        line: line.fill.as_ref().map(|f| fill_name(ctx, f, line_style)),
        line_width: line.width,
        alt_text: sh.descr.clone(),
        locked: sh.locked,
        placeholder: sh.ph.as_ref().map(|p| format!("{:?}", p.kind)),
        count: 1,
        fill_transparency: alpha(&fill, fill_style),
        line_transparency: alpha(&line_fill, line_style),
        fill_detail: fill.as_ref().map(|f| serde_json::to_value(f).unwrap_or(Value::Null)),
        line_style: Some(json!({
            "dash": line.dash, "cap": line.cap, "join": line.join, "compound": line.compound, "head": line.head, "tail": line.tail,
        })),
        effects: Some(effects_state(ctx, effects.as_ref())),
        text_body: sh.text.as_ref().map(|_| serde_json::to_value(resolve::body(ctx, sh)).unwrap_or(Value::Null)),
        mixed: Vec::new(),
    }
}

/// The shape's effects as the Shape Effects menu and the pane's Effects section show them.
fn effects_state(ctx: &Ctx, e: Option<&deckcraft_engine::model::style::Effects>) -> Value {
    let Some(e) = e else { return json!({"shadow": "none", "glow": null, "softEdges": 0.0, "reflection": false, "bevel": null, "threeD": false}) };
    let shadow = |s: &deckcraft_engine::model::style::Shadow| json!({"color": hex(ctx.color(&s.color, None)), "blur": s.blur, "dist": s.dist, "dir": s.dir, "sx": s.sx, "sy": s.sy});
    json!({
        "shadow": if e.outer_shadow.is_some() { "outer" } else if e.inner_shadow.is_some() { "inner" } else { "none" },
        "shadowProps": e.outer_shadow.as_ref().or(e.inner_shadow.as_ref()).map(shadow),
        "glow": e.glow.as_ref().map(|g| json!({"color": hex(ctx.color(&g.color, None)), "radius": g.radius})),
        "softEdges": e.soft_edge.unwrap_or(0.0),
        "reflection": e.reflection.is_some(),
        "reflectionProps": e.reflection.as_ref().map(|r| serde_json::to_value(r).unwrap_or(Value::Null)),
        "bevel": e.bevel,
        "threeD": e.raw3d.is_some(),
    })
}

/// The selected shapes (or the one whose text is edited): the first one's frame, with the fields
/// the shapes don't share null and named in `mixed`.
fn shape_format(st: &DocState) -> Option<ShapeFormat> {
    let ids: Vec<deckcraft_engine::model::ShapeId> = if st.selection.shapes.is_empty() {
        st.selection.text.as_ref().filter(|t| !t.notes).map(|t| t.shape).into_iter().collect()
    } else {
        st.selection.shapes.clone()
    };
    let ctx = ctx_for(&st.doc, &st.selection)?;
    let all: Vec<ShapeFormat> = ids.iter().filter_map(|id| st.shape(*id)).map(|sh| one_shape(st, &ctx, sh)).collect();
    let mut out = all.first()?.clone();
    out.count = st.selection.shapes.len().max(1);
    if all.len() > 1 {
        let mut mixed = Vec::new();
        macro_rules! fold {
            ($($f:ident: $name:literal),*) => {$(
                if !all.iter().all(|s| s.$f == out.$f) {
                    mixed.push($name.to_string());
                    out.$f = Default::default();
                }
            )*};
        }
        fold!(fill: "fill", line: "line", line_width: "lineWidth", fill_transparency: "fillTransparency", line_transparency: "lineTransparency",
            fill_detail: "fillDetail", line_style: "lineStyle", effects: "effects", text_body: "textBody", preset: "preset", kind: "kind");
        for (name, differs) in [
            ("x", all.iter().any(|s| s.x != out.x)),
            ("y", all.iter().any(|s| s.y != out.y)),
            ("w", all.iter().any(|s| s.w != out.w)),
            ("h", all.iter().any(|s| s.h != out.h)),
            ("rotation", all.iter().any(|s| s.rotation != out.rotation)),
            ("locked", all.iter().any(|s| s.locked != out.locked)),
        ] {
            if differs {
                mixed.push(name.into());
            }
        }
        out.mixed = mixed;
    }
    Some(out)
}

/// The resolved look of each stretch of text the selection covers: the characters of a text
/// range, the character before the caret (as the engine's state reads it), or every run of the
/// selected shapes' text (table cells included). With their paragraphs.
fn covered_text(st: &DocState) -> (Vec<deckcraft_engine::model::text::RunProps>, Vec<deckcraft_engine::model::text::ParaProps>) {
    use deckcraft_engine::model::text::{Paragraph, TextBody};
    let Some(ctx) = ctx_for(&st.doc, &st.selection) else { return (vec![], vec![]) };
    let mut runs = Vec::new();
    let mut paras = Vec::new();
    let whole = |sh: &Shape, body: &TextBody, runs: &mut Vec<_>, paras: &mut Vec<_>| {
        for p in &body.paragraphs {
            paras.push(resolve::para(&ctx, sh, p));
            if p.runs.is_empty() {
                runs.push(resolve::run(&ctx, sh, p, &p.end_props));
            }
            for r in p.runs.iter().filter(|r| r.char_len() > 0) {
                runs.push(resolve::run(&ctx, sh, p, &r.props));
            }
        }
    };
    let blank = Shape::default();
    match &st.selection.text {
        Some(t) if t.is_range() => {
            let Some(body) = ecmd::text::body_of(st, t) else { return (vec![], vec![]) };
            let sh = if t.notes { &blank } else { st.shape(t.shape).unwrap_or(&blank) };
            let (a, b) = t.ordered();
            for (pi, p) in body.paragraphs.iter().enumerate().take(b.0 + 1).skip(a.0) {
                paras.push(resolve::para(&ctx, sh, p));
                let (from, to) = (if pi == a.0 { a.1 } else { 0 }, if pi == b.0 { b.1 } else { usize::MAX });
                let mut at = 0;
                for r in &p.runs {
                    let n = r.char_len();
                    if n > 0 && at < to && at + n > from {
                        runs.push(resolve::run(&ctx, sh, p, &r.props));
                    }
                    at += n;
                }
            }
        }
        Some(_) => {}
        None => {
            for sh in st.selected_shapes() {
                match &sh.kind {
                    ShapeKind::Table(tb) => {
                        let range = deckcraft_engine::cmd::table::selected_range(st.selection.cells, sh.id, tb);
                        for (r, row) in tb.rows.iter().enumerate() {
                            for (c, cell) in row.cells.iter().enumerate() {
                                if range.is_none() || deckcraft_engine::cmd::table::in_range(range, r, c) {
                                    whole(sh, &cell.text, &mut runs, &mut paras);
                                }
                            }
                        }
                    }
                    _ => match &sh.text {
                        Some(body) => whole(sh, body, &mut runs, &mut paras),
                        None => {
                            let p = Paragraph::default();
                            runs.push(resolve::run(&ctx, sh, &p, &Default::default()));
                        }
                    },
                }
            }
        }
    }
    (runs, paras)
}

/// An underline as the DOCX protocol names it (`single`, `double`, `thick`, `dotted`, `wave`…).
fn underline_name(u: Option<&str>) -> String {
    match u.unwrap_or("none") {
        "sng" => "single",
        "dbl" => "double",
        "heavy" => "thick",
        "dotted" => "dotted",
        "dottedHeavy" => "dottedHeavy",
        "dash" => "dash",
        "dashLong" => "dashLong",
        "dotDash" => "dotDash",
        "dotDotDash" => "dotDotDash",
        "wavy" => "wave",
        "wavyDbl" => "doubleWave",
        "wavyHeavy" => "wavyHeavy",
        "words" => "words",
        "none" => "none",
        other => return other.to_string(),
    }
    .to_string()
}

fn align_name(a: deckcraft_engine::model::text::Align) -> String {
    match a.xml() {
        "l" => "left",
        "ctr" => "center",
        "r" => "right",
        "just" => "justify",
        "dist" => "distribute",
        other => return other.to_string(),
    }
    .to_string()
}

/// The formatting of the selection: each text property where everything selected agrees (`null`
/// where it is mixed: a range over bold and plain text, shapes of different sizes), the caret's
/// as the engine reads it (`format.state`, what the egui ribbon shows), and the selected shapes'
/// frame, fill, line and effects.
pub fn format_state(s: &mut Session) -> FormatState {
    let Some(st) = s.active() else { return FormatState::default() };
    let shape = shape_format(st);
    if st.selection.shapes.is_empty() && st.selection.text.is_none() {
        return FormatState { shape, ..Default::default() };
    }
    let (runs, paras) = covered_text(st);
    let ctx = ctx_for(&st.doc, &st.selection);
    let caret = st.selection.text.as_ref().filter(|t| !t.is_range()).cloned();
    let caret_props = caret.as_ref().and_then(|t| {
        let body = ecmd::text::body_of(st, t)?;
        let ctx = ctx.as_ref()?;
        let blank = Shape::default();
        let sh = if t.notes { &blank } else { st.shape(t.shape).unwrap_or(&blank) };
        let para = body.paragraphs.get(t.caret.0).cloned().unwrap_or_default();
        Some((resolve::run(ctx, sh, &para, &deckcraft_engine::model::edit::props_at(body, t.caret)), resolve::para(ctx, sh, &para)))
    });
    let v = s.execute("format.state", &json!({})).unwrap_or(Value::Null);
    let Some(st) = s.active() else { return FormatState::default() };
    let ctx = ctx_for(&st.doc, &st.selection);
    let (runs, paras): (Vec<_>, Vec<_>) = match caret_props {
        Some((r, p)) => (vec![r], vec![p]),
        None => (runs, paras),
    };
    let str_of = |k: &str| v.get(k).and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
    let base = |r: &deckcraft_engine::model::text::RunProps| r.baseline.unwrap_or(0.0);
    let have = !runs.is_empty();
    let pick = |caret: Option<Value>, all: Option<Value>| if have { all } else { caret };
    let font = match &ctx {
        Some(c) if have => same(runs.iter().map(|r| resolve::font_family(c, r))),
        _ => str_of("font"),
    };
    let list = same(paras.iter().map(|p| match &p.bullet {
        Some(deckcraft_engine::model::text::Bullet::Char { .. }) | Some(deckcraft_engine::model::text::Bullet::Picture { .. }) => Some("bullet"),
        Some(deckcraft_engine::model::text::Bullet::AutoNum { .. }) => Some("number"),
        _ => None,
    }))
    .flatten()
    .map(|kind| ListState { kind: kind.into(), level: 0 });
    let list = list.or_else(|| {
        if paras.is_empty() && v.get("bullets").and_then(Value::as_bool) == Some(true) {
            Some(ListState { kind: "bullet".into(), level: 0 })
        } else if paras.is_empty() && v.get("numbering").and_then(Value::as_bool) == Some(true) {
            Some(ListState { kind: "number".into(), level: 0 })
        } else {
            None
        }
    });
    let as_bool = |f: &dyn Fn(&deckcraft_engine::model::text::RunProps) -> bool, k: &str| {
        pick(v.get(k).cloned(), same(runs.iter().map(f)).map(Value::from)).and_then(|b| b.as_bool())
    };
    let mut extra = std::collections::BTreeMap::new();
    if let Some(p) = v.get("painter") {
        extra.insert("painter".to_string(), p.clone());
    }
    if let Some(c) = &ctx {
        if let Some(u) = same(runs.iter().map(|r| r.underline_color.as_ref().map(|u| hex(c.color(u, None))))) {
            extra.insert("underlineColor".into(), json!(u));
        }
        if let Some(sp) = same(runs.iter().map(|r| r.spacing.unwrap_or(0.0))) {
            extra.insert("characterSpacing".into(), json!(sp));
        }
        if let Some(caps) = same(runs.iter().map(|r| serde_json::to_value(r.caps).unwrap_or(Value::Null))) {
            extra.insert("caps".into(), caps);
        }
    }
    FormatState {
        font,
        size: if have {
            same(runs.iter().map(|r| r.size.map(f64::to_bits))).flatten().map(f64::from_bits)
        } else {
            v.get("size").and_then(Value::as_f64)
        },
        bold: as_bool(&|r| r.bold.unwrap_or(false), "bold"),
        italic: as_bool(&|r| r.italic.unwrap_or(false), "italic"),
        underline: if have {
            same(runs.iter().map(|r| underline_name(r.underline.as_deref())))
        } else {
            v.get("underline").and_then(Value::as_bool).map(|u| if u { "single" } else { "none" }.to_string())
        },
        strike: as_bool(&|r| r.strike.is_some_and(|x| x != deckcraft_engine::model::text::Strike::None), "strike"),
        superscript: as_bool(&|r| base(r) > 0.0, "superscript"),
        subscript: as_bool(&|r| base(r) < 0.0, "subscript"),
        color: ctx.as_ref().and_then(|c| same(runs.iter().map(|r| hex(resolve::text_color(c, r))))),
        highlight: ctx
            .as_ref()
            .and_then(|c| same(runs.iter().map(|r| r.highlight.as_ref().map_or_else(|| "none".to_string(), |h| hex(c.color(h, None)))))),
        align: if paras.is_empty() {
            str_of("align").map(|a| match a.as_str() {
                "l" => "left".into(),
                "ctr" => "center".into(),
                "r" => "right".into(),
                "just" => "justify".into(),
                "dist" => "distribute".into(),
                other => other.to_string(),
            })
        } else {
            same(paras.iter().map(|p| p.align.map(align_name))).flatten()
        },
        line_spacing: if paras.is_empty() {
            v.get("lineSpacing").cloned().filter(|v| !v.is_null())
        } else {
            same(paras.iter().map(|p| serde_json::to_value(p.line_spacing).unwrap_or(Value::Null))).filter(|v| !v.is_null())
        },
        list,
        lang: if have { same(runs.iter().map(|r| r.lang.clone())).flatten() } else { str_of("lang") },
        shape,
        extra: (!extra.is_empty()).then_some(extra),
    }
}
