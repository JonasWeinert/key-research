//! Key citations on slides (docs/office/office-architecture.md, C). PPTX has no fields: a
//! citation is a run whose hyperlink is Key's address (`key://source/<id>?cite=…`, as in notes
//! and DOCX), its text the formatted citation; consecutive runs with the same address are one
//! citation. Key's document citation data (style, locale, CSL-JSON of document-only works) is the
//! deck tag `KEY_CITATION_DATA`; each shape holding citations lists the works it cites in its tag
//! `KEY_CITATIONS` (for readers that don't parse text); the bibliography is a text box tagged
//! `KEY_BIBLIOGRAPHY`, which `cite.apply` rewrites. Tags travel in `p:custDataLst`.
//!
//! The commands are the DOCX host's `cite.*` that make sense on slides: `list`, `at`, `insert`,
//! `apply`, `select`, `remove`, `insertBibliography`, `setData`, `getData`, `context`. Each edit is
//! one undo step (`mergeUndo` joins the previous one).

use std::sync::Arc;

use deckcraft_engine::model::text::{Action, Hyperlink, Paragraph, Run, RunProps, TextBody};
use deckcraft_engine::model::{ColorRef, Fill, Presentation, SchemeSlot, Shape, ShapeId, ShapeKind, edit as ed};
use deckcraft_engine::{DocState, Session, Target, TextSel};
use key_office_kit::cite::{CiteItemRef, Piece, group_items, is_key_link, items_of_href, pieces};
use serde_json::{Value, json};

use crate::doc::{DocEntry, host_edit};
use crate::protocol::{DocCitation, PageRect};

pub const DATA_TAG: &str = "KEY_CITATION_DATA";
pub const SHAPE_TAG: &str = "KEY_CITATIONS";
pub const BIB_TAG: &str = "KEY_BIBLIOGRAPHY";

/// Where a text body is: a shape's text (or a table cell's) on a slide, or the slide's notes.
#[derive(Clone, Debug, PartialEq)]
pub struct Place {
    pub slide: usize,
    pub shape: Option<ShapeId>,
    pub cell: Option<(usize, usize)>,
}

#[derive(Clone, Debug)]
pub struct Found {
    pub id: String,
    /// Its first link's address (each link carries all the citation's works).
    pub href: String,
    pub text: String,
    /// One link per work: the citation's group id, its works, the older one-link form, and links
    /// that no longer match it (split or edited by hand), rewritten at the next refresh.
    pub group: Option<String>,
    pub items: Vec<CiteItemRef>,
    pub legacy: bool,
    pub repair: bool,
    pub place: Place,
    pub para: usize,
    pub start: usize,
    pub end: usize,
    before: String,
    after: String,
}

fn url_of(r: &Run) -> Option<&str> {
    match &r.props.link.as_ref()?.action {
        Action::Url { url } if is_key_link(url) => Some(url.as_str()),
        _ => None,
    }
}

/// Key's links in one paragraph: (href, text, start, end) in characters; consecutive runs with
/// the same address are one link.
fn links_in(p: &Paragraph) -> Vec<(String, String, usize, usize)> {
    let mut out: Vec<(String, String, usize, usize)> = Vec::new();
    let mut at = 0;
    let mut open = false;
    for r in &p.runs {
        let n = r.char_len();
        match url_of(r) {
            Some(u) => match out.last_mut() {
                Some(last) if open && last.0 == u => {
                    last.1.push_str(r.content());
                    last.3 = at + n;
                }
                _ => {
                    out.push((u.to_string(), r.content().to_string(), at, at + n));
                    open = true;
                }
            },
            None => open = false,
        }
        at += n;
    }
    out
}

/// One citation in a paragraph: its links joined by their group (one link per work), or an older
/// one-link citation.
#[derive(Clone, Debug)]
pub(crate) struct Span {
    pub href: String,
    pub text: String,
    pub start: usize,
    pub end: usize,
    pub group: pieces::Group,
}

/// Citations in one paragraph, in characters: adjacent links of one group are one citation.
pub(crate) fn in_paragraph(p: &Paragraph) -> Vec<Span> {
    let links = links_in(p);
    if links.is_empty() {
        return Vec::new();
    }
    let chars: Vec<char> = p.text().chars().collect();
    let slice = |a: usize, b: usize| chars[a.min(chars.len())..b.min(chars.len())].iter().collect::<String>();
    let seen: Vec<pieces::Seen> = links
        .iter()
        .enumerate()
        .map(|(i, (href, text, a, _))| pieces::Seen { href: href.clone(), text: text.clone(), between: (i > 0).then(|| slice(links[i - 1].3, *a)) })
        .collect();
    pieces::reconcile(&seen)
        .into_iter()
        .map(|g| {
            let (first, last) = (&links[g.links[0]], &links[*g.links.last().unwrap_or(&g.links[0])]);
            Span { href: first.0.clone(), text: slice(first.2, last.3), start: first.2, end: last.3, group: g }
        })
        .collect()
}

fn snippet(p: &Paragraph, start: usize, end: usize) -> (String, String) {
    let t: Vec<char> = p.text().chars().collect();
    let b: String = t[start.saturating_sub(60).min(t.len())..start.min(t.len())].iter().collect();
    let a: String = t[end.min(t.len())..(end + 60).min(t.len())].iter().collect();
    (b, a)
}

fn scan_body(body: &TextBody, place: &Place, out: &mut Vec<Found>) {
    for (pi, p) in body.paragraphs.iter().enumerate() {
        for c in in_paragraph(p) {
            let (before, after) = snippet(p, c.start, c.end);
            let items = if c.group.group.is_some() || c.group.repair { group_items(&c.group) } else { items_of_href(&c.href) };
            out.push(Found {
                id: String::new(),
                href: c.href,
                text: c.text,
                group: c.group.group.clone(),
                items,
                legacy: c.group.legacy,
                repair: c.group.repair,
                place: place.clone(),
                para: pi,
                start: c.start,
                end: c.end,
                before,
                after,
            });
        }
    }
}

fn scan_shapes(shapes: &[Shape], slide: usize, out: &mut Vec<Found>, depth: usize) {
    if depth > 64 {
        return;
    }
    for sh in shapes {
        if let Some(t) = &sh.text {
            scan_body(t, &Place { slide, shape: Some(sh.id), cell: None }, out);
        }
        match &sh.kind {
            ShapeKind::Group { children, .. } => scan_shapes(children, slide, out, depth + 1),
            ShapeKind::Table(t) => {
                for (r, row) in t.rows.iter().enumerate() {
                    for (c, cell) in row.cells.iter().enumerate() {
                        scan_body(&cell.text, &Place { slide, shape: Some(sh.id), cell: Some((r, c)) }, out);
                    }
                }
            }
            _ => {}
        }
    }
}

/// Every Key citation in the deck, slide by slide (shapes, then the notes), with ids that stay
/// the same while the deck is open.
pub fn find(e: &mut DocEntry) -> Vec<Found> {
    let Some(st) = e.s.active() else { return vec![] };
    let mut out = Vec::new();
    for (i, s) in st.doc.slides.iter().enumerate() {
        scan_shapes(&s.shapes, i, &mut out, 0);
        scan_body(&s.notes, &Place { slide: i, shape: None, cell: None }, &mut out);
    }
    let keys: Vec<String> = out.iter().map(|f| format!("key\u{1}{}", f.href)).collect();
    for (f, id) in out.iter_mut().zip(e.cites.assign(&keys)) {
        f.id = id;
    }
    out
}

/// A copy of the deck with its citations as plain text, for readers without Key (the "plain"
/// export): each Key citation keeps its text and look but loses its link, and Key's citation tags
/// (the deck's data, each shape's works, the bibliography's mark) go. The bibliography stays as
/// text. Other hyperlinks and other tags are kept.
pub fn flattened(p: &Presentation) -> Presentation {
    fn body(b: &mut TextBody) {
        for para in &mut b.paragraphs {
            for r in &mut para.runs {
                if url_of(r).is_some() {
                    r.props.link = None;
                }
            }
        }
    }
    fn shapes(list: &mut [Shape], depth: usize) {
        if depth > 64 {
            return;
        }
        for sh in list {
            sh.tags.retain(|(k, _)| k != SHAPE_TAG && k != BIB_TAG);
            if let Some(t) = sh.text.as_mut() {
                body(t);
            }
            match &mut sh.kind {
                ShapeKind::Group { children, .. } => shapes(children, depth + 1),
                ShapeKind::Table(t) => {
                    for row in &mut t.rows {
                        for cell in &mut row.cells {
                            body(&mut cell.text);
                        }
                    }
                }
                _ => {}
            }
        }
    }
    let mut out = p.clone();
    out.tags.retain(|(k, _)| k != DATA_TAG);
    for s in &mut out.slides {
        let slide = Arc::make_mut(s);
        shapes(&mut slide.shapes, 0);
        body(&mut slide.notes);
    }
    out
}

/// The body at a place, to edit.
pub(crate) fn body_mut<'a>(p: &'a mut Presentation, place: &Place) -> Option<&'a mut TextBody> {
    let slide = Arc::make_mut(p.slides.get_mut(place.slide)?);
    let Some(id) = place.shape else { return Some(&mut slide.notes) };
    let sh = slide.shape_mut(id)?;
    match place.cell {
        Some((r, c)) => match &mut sh.kind {
            ShapeKind::Table(t) => t.rows.get_mut(r)?.cells.get_mut(c).map(|c| &mut c.text),
            _ => None,
        },
        None => sh.text.as_mut(),
    }
}

/// A text selection on the citation's text (its slide made current).
fn text_sel(f: &Found) -> TextSel {
    TextSel {
        shape: f.place.shape.unwrap_or_default(),
        anchor: (f.para, f.start),
        caret: (f.para, f.end),
        cell: f.place.cell,
        notes: f.place.shape.is_none(),
        line_end: None,
    }
}

/// The citation's rectangles on its slide (none in the notes).
fn rects_of(tmp: &mut DocState, f: &Found) -> Vec<PageRect> {
    if f.place.shape.is_none() {
        return vec![];
    }
    tmp.selection.slide = f.place.slide;
    tmp.selection.target = Target::Slides;
    let ts = text_sel(f);
    let Some((l, m)) = deckcraft_engine::cmd::text::text_frame(tmp, &ts) else { return vec![] };
    let pos = |p: (usize, usize)| deckcraft_text::Pos { para: p.0, ch: p.1 };
    l.selection_rects(pos(ts.anchor), pos(ts.caret))
        .into_iter()
        .map(|r| {
            let pts = [
                m * r.origin(),
                m * deckcraft_engine::geom::Point::new(r.x1, r.y1),
                m * deckcraft_engine::geom::Point::new(r.x1, r.y0),
                m * deckcraft_engine::geom::Point::new(r.x0, r.y1),
            ];
            let (x0, x1) = pts.iter().fold((f64::MAX, f64::MIN), |(a, b), p| (a.min(p.x), b.max(p.x)));
            let (y0, y1) = pts.iter().fold((f64::MAX, f64::MIN), |(a, b), p| (a.min(p.y), b.max(p.y)));
            PageRect { page: f.place.slide, x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
        })
        .collect()
}

fn to_citation(f: &Found, p: &Presentation, rects: Vec<PageRect>) -> DocCitation {
    let where_ = rects.first().copied().map(|first| {
        rects.iter().fold(first, |a, r| {
            let (x0, y0) = (a.x.min(r.x), a.y.min(r.y));
            let (x1, y1) = ((a.x + a.w).max(r.x + r.w), (a.y + a.h).max(r.y + r.h));
            PageRect { page: a.page, x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
        })
    });
    DocCitation {
        id: f.id.clone(),
        kind: "key".into(),
        href: Some(f.href.clone()),
        text: f.text.clone(),
        items: Some(f.items.clone()),
        group: f.group.clone(),
        legacy: f.legacy,
        repair: f.repair,
        note_index: 0,
        where_,
        rects: (!rects.is_empty()).then_some(rects),
        before: Some(f.before.clone()),
        after: Some(f.after.clone()),
        slide: f.place.slide,
        slide_id: p.slides.get(f.place.slide).map_or(0, |s| u64::from(s.id.0)),
        shape: f.place.shape.map(|s| s.0),
        cell: f.place.cell.map(|(r, c)| [r, c]),
        notes: f.place.shape.is_none(),
    }
}

/// The citations as the UI lists them.
pub fn list(e: &mut DocEntry) -> Vec<DocCitation> {
    let found = find(e);
    let Some(st) = e.s.active() else { return vec![] };
    let mut tmp = DocState::new((*st.doc).clone(), None, String::new());
    found.iter().map(|f| to_citation(f, &st.doc, rects_of(&mut tmp, f))).collect()
}

/// The citation at the caret, or around or inside the selection.
fn at_selection(e: &mut DocEntry) -> Option<Found> {
    let found = find(e);
    let st = e.s.active()?;
    let ts = st.selection.text.as_ref()?;
    let place = Place { slide: st.selection.slide, shape: (!ts.notes).then_some(ts.shape), cell: ts.cell };
    let (a, b) = ts.ordered();
    found.into_iter().find(|f| {
        f.place == place
            && a.0 == f.para
            && b.0 == f.para
            && f.start <= a.1.max(f.start)
            && a.1 <= f.end
            && b.1 >= f.start
            && (b.1 <= f.end || a.1 < f.end)
    })
}

fn link(href: &str) -> Hyperlink {
    Hyperlink {
        action: Action::Url { url: href.to_string() },
        tooltip: String::new(),
        highlight_click: false,
        sound: None,
        stop_sound: false,
        zoom_return: None,
    }
}

/// How the text at a place looks without a link: its colour and underline. A run linked to Key's
/// address must say them itself, or it is drawn as a hyperlink (the theme's link colour,
/// underlined); a citation keeps the look of the text it is in, as in DOCX.
fn plain_look(p: &Presentation, place: &Place, para: usize, props: &RunProps) -> (Fill, String) {
    let mut r = props.clone();
    r.link = None;
    let Some(slide) = p.slides.get(place.slide) else { return (Fill::solid(ColorRef::scheme(SchemeSlot::Tx1)), "none".into()) };
    let blank = Shape::default();
    let sh = place.shape.and_then(|id| deckcraft_engine::model::find_shape(&slide.shapes, id)).unwrap_or(&blank);
    let body = match (place.shape, place.cell) {
        (None, _) => Some(&slide.notes),
        (Some(_), Some((row, col))) => match &sh.kind {
            ShapeKind::Table(t) => t.rows.get(row).and_then(|x| x.cells.get(col)).map(|c| &c.text),
            _ => None,
        },
        (Some(_), None) => sh.text.as_ref(),
    };
    let paragraph = body.and_then(|b| b.paragraphs.get(para)).cloned().unwrap_or_default();
    let resolved = deckcraft_engine::model::resolve::Ctx::for_slide(p, slide).map(|c| deckcraft_engine::model::resolve::run(&c, sh, &paragraph, &r));
    // The notes are black where they don't say (the notes pane draws them so).
    let fallback = if place.shape.is_none() { ColorRef::rgb(deckcraft_engine::model::Rgba::BLACK) } else { ColorRef::scheme(SchemeSlot::Tx1) };
    let fill = resolved.as_ref().and_then(|r| r.fill.clone()).unwrap_or_else(|| Fill::solid(fallback));
    (fill, resolved.and_then(|r| r.underline).unwrap_or_else(|| "none".into()))
}

/// Replaces characters `start..end` of paragraph `para` with `text` linked to `href`, in the
/// formatting of the text there (without its link), keeping that text's colour and underline.
/// Returns the new end.
/// Where a citation appended at `at` goes: before a closing full stop, after a space.
fn end_of_sentence(body: &mut TextBody, at: (usize, usize)) -> (usize, usize) {
    let t: Vec<char> = body.paragraphs.get(at.0).map(|p| p.text().chars().collect()).unwrap_or_default();
    let mut i = at.1.min(t.len());
    if i > 1 && t[i - 1] == '.' && t[i - 2] != '.' {
        i -= 1;
    }
    if i > 0 && !t[i - 1].is_whitespace() && !matches!(t[i - 1], '(' | '[') {
        return ed::insert(body, (at.0, i), " ", None);
    }
    (at.0, i)
}

fn put_citation(p: &mut Presentation, place: &Place, para: usize, start: usize, end: usize, text: &str, href: &str) -> Option<(usize, usize)> {
    // A rewritten citation keeps its own look (its first character's), a new one takes the text's.
    let pos = (para, if end > start { start + 1 } else { start });
    let mut props = ed::props_at(body_mut(p, place)?, pos);
    let (fill, underline) = plain_look(p, place, para, &props);
    let body = body_mut(p, place)?;
    let at = if end > start { ed::delete(body, (para, start), (para, end)) } else { (para, start) };
    props.link = Some(link(href));
    props.fill.get_or_insert(fill);
    props.underline.get_or_insert(underline);
    Some(ed::insert(body, at, text, Some(props)))
}

/// Replaces characters `start..end` of paragraph `para` with a citation's pieces, one link per
/// work (pieces without an address are its plain text), in the look of the text there.
fn put_pieces(p: &mut Presentation, place: &Place, para: usize, start: usize, end: usize, list: &[Piece]) -> Option<(usize, usize)> {
    let pos = (para, if end > start { start + 1 } else { start });
    let mut props = ed::props_at(body_mut(p, place)?, pos);
    let (fill, underline) = plain_look(p, place, para, &props);
    let body = body_mut(p, place)?;
    let mut at = if end > start { ed::delete(body, (para, start), (para, end)) } else { (para, start) };
    props.fill.get_or_insert(fill);
    props.underline.get_or_insert(underline);
    for piece in list.iter().filter(|x| !x.text.is_empty()) {
        let mut look = props.clone();
        look.link = piece.href.as_deref().map(link);
        at = ed::insert(body, at, &piece.text, Some(look));
    }
    Some(at)
}

/// A command's `pieces` (one link per work), when every link is Key's.
fn pieces_arg(a: &Value) -> Result<Option<Vec<Piece>>, String> {
    let Some(v) = a.get("pieces").filter(|v| !v.is_null()) else { return Ok(None) };
    let list: Vec<Piece> = serde_json::from_value(v.clone()).map_err(|e| format!("`pieces`: {e}"))?;
    if list.iter().any(|x| x.href.as_deref().is_some_and(|h| !is_key_link(h))) {
        return Err("a citation's links are Key's addresses".into());
    }
    Ok((!list.is_empty()).then_some(list))
}

/// Each shape's `KEY_CITATIONS` tag: the works its text cites, space-separated (none: no tag).
fn retag(p: &mut Presentation) {
    fn works(sh: &Shape) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        let mut bodies: Vec<&TextBody> = sh.text.iter().collect();
        if let ShapeKind::Table(t) = &sh.kind {
            bodies.extend(t.rows.iter().flat_map(|r| r.cells.iter().map(|c| &c.text)));
        }
        for b in bodies {
            for para in &b.paragraphs {
                for c in in_paragraph(para) {
                    for it in group_items(&c.group) {
                        if !out.contains(&it.id) {
                            out.push(it.id);
                        }
                    }
                }
            }
        }
        out
    }
    fn fix(shapes: &mut [Shape], depth: usize) {
        if depth > 64 {
            return;
        }
        for sh in shapes {
            let want = works(sh).join(" ");
            let have = sh.tags.iter().find(|(k, _)| k == SHAPE_TAG).map(|(_, v)| v.as_str()).unwrap_or("");
            if want != have {
                sh.tags.retain(|(k, _)| k != SHAPE_TAG);
                if !want.is_empty() {
                    sh.tags.push((SHAPE_TAG.into(), want));
                }
            }
            if let ShapeKind::Group { children, .. } = &mut sh.kind {
                fix(children, depth + 1);
            }
        }
    }
    for i in 0..p.slides.len() {
        // Only slides whose tags change are copied.
        let mut copy = (*p.slides[i]).clone();
        fix(&mut copy.shapes, 0);
        if copy.shapes != p.slides[i].shapes {
            p.slides[i] = Arc::new(copy);
        }
    }
}

/// Key's citation data in the deck tag, as part of the undo step it follows (the insert or edit
/// whose render wrote it): undoing that step takes the data back with it, redoing brings it back.
/// The same data again changes nothing (the deck stays clean). Data written before any step (a
/// deck just opened) is no step of its own.
pub fn set_data(s: &mut Session, data: &Value) -> Result<(), String> {
    let text = data.to_string();
    let st = s.active_mut().ok_or("no presentation open")?;
    if st.doc.tags.iter().find(|(k, _)| k == DATA_TAG).is_some_and(|(_, v)| serde_json::from_str::<Value>(v).ok().as_ref() == Some(data)) {
        return Ok(());
    }
    let mut p = (*st.doc).clone();
    p.tags.retain(|(k, _)| k != DATA_TAG);
    p.tags.push((DATA_TAG.into(), text));
    // The step before keeps the deck it undoes to; the redo steps (an undo just happened) keep
    // theirs: the data belongs to the deck as it is now, the step that made it.
    st.doc = Arc::new(p);
    st.revision += 1;
    Ok(())
}

/// `mergeUndo`: the step just made joins the one before it (the edit this render follows).
fn merge_undo(s: &mut Session, merge: bool) {
    if !merge {
        return;
    }
    if let Some(st) = s.active_mut()
        && st.history.undo.len() >= 2
    {
        st.history.undo.pop();
    }
}

fn found_by_id(e: &mut DocEntry, id: &str) -> Result<Found, String> {
    find(e).into_iter().find(|f| f.id == id).ok_or_else(|| format!("no citation {id}"))
}

fn arg_str<'a>(a: &'a Value, k: &str) -> Option<&'a str> {
    a.get(k).and_then(Value::as_str)
}

/// The bibliography's paragraphs: one per entry, in the text box's first paragraph's look.
fn bib_paragraphs(entries: &[Value], base: &Paragraph, hanging: bool) -> Vec<Paragraph> {
    let props = base.runs.first().map(|r| r.props.clone()).unwrap_or_default();
    entries
        .iter()
        .map(|e| {
            let mut p = Paragraph {
                runs: vec![Run { props: props.clone(), ..Run::new(e.get("text").and_then(Value::as_str).unwrap_or("")) }],
                ..base.clone()
            };
            if hanging {
                p.props.indent = Some(-18.0);
                p.props.margin_left = Some(18.0);
            }
            p
        })
        .collect()
}

fn rewrite_bibliography(p: &mut Presentation, entries: &[Value], hanging: bool) -> bool {
    let mut done = false;
    for i in 0..p.slides.len() {
        let has = p.slides[i].shapes.iter().any(|sh| sh.tags.iter().any(|(k, _)| k == BIB_TAG));
        if !has {
            continue;
        }
        let slide = Arc::make_mut(&mut p.slides[i]);
        for sh in slide.shapes.iter_mut().filter(|sh| sh.tags.iter().any(|(k, _)| k == BIB_TAG)) {
            let body = sh.text.get_or_insert_with(TextBody::default);
            let base = body.paragraphs.first().cloned().unwrap_or_default();
            body.paragraphs = bib_paragraphs(entries, &base, hanging);
            if body.paragraphs.is_empty() {
                body.paragraphs.push(base);
            }
            done = true;
        }
    }
    done
}

/// A caret or selection in the same paragraph keeps its place when a citation's text changes.
fn map_caret(sel: &mut deckcraft_engine::Selection, f: &Found, new_end: usize) {
    let Some(t) = sel.text.as_mut() else { return };
    let same = (!t.notes).then_some(t.shape) == f.place.shape && t.cell == f.place.cell && sel.slide == f.place.slide;
    if !same {
        return;
    }
    let shift = |p: (usize, usize)| {
        if p.0 != f.para || p.1 <= f.start {
            p
        } else if p.1 >= f.end {
            (p.0, p.1 - f.end + new_end)
        } else {
            (p.0, new_end)
        }
    };
    t.anchor = shift(t.anchor);
    t.caret = shift(t.caret);
}

pub fn dispatch(e: &mut DocEntry, command: &str, a: &Value) -> Result<Value, String> {
    match command {
        "cite.list" => Ok(serde_json::to_value(list(e)).unwrap_or(Value::Null)),
        "cite.at" => {
            let f = at_selection(e);
            let st = e.s.active().ok_or("no presentation open")?;
            Ok(f.map_or(Value::Null, |f| serde_json::to_value(to_citation(&f, &st.doc, vec![])).unwrap_or(Value::Null)))
        }
        "cite.insert" => {
            let href = arg_str(a, "href").ok_or("`href` is required")?.to_string();
            let text = arg_str(a, "text").ok_or("`text` is required")?.to_string();
            if !is_key_link(&href) {
                return Err("a citation's address is key://source/…".into());
            }
            let parts = pieces_arg(a)?;
            // A selected shape with text: the citation goes at its end.
            let st = e.s.active().ok_or("no presentation open")?;
            // Appended to a shape's text: nothing in it was selected, or the call named the shape.
            let appended = st.selection.text.is_none() || a.get("append").and_then(Value::as_bool) == Some(true);
            if st.selection.text.is_none() {
                let [id] = st.selection.shapes.as_slice() else { return Err("put the insertion point in text first".into()) };
                let id = id.0;
                e.s.execute("text.edit", &json!({"id": id, "end": true})).map_err(|e| e.to_string())?;
            }
            let slide = e.s.active().map_or(0, |d| d.selection.slide);
            let (place, para, start) = host_edit(&mut e.s, "Insert Citation", |p, sel| {
                let ts = sel.text.clone().ok_or("put the insertion point in text first")?;
                let place = Place { slide: sel.slide, shape: (!ts.notes).then_some(ts.shape), cell: ts.cell };
                let (a, b) = ts.ordered();
                let body = body_mut(p, &place).ok_or("this text can't hold a citation")?;
                if body.paragraphs.is_empty() {
                    body.paragraphs.push(Paragraph::default());
                }
                // A range over several paragraphs is cut back to them first.
                let (a, b) = if a.0 != b.0 { (ed::delete(body, a, b), ed::delete(body, a, a)) } else { (a, b) };
                // At the end of a shape's sentence the citation goes before its full stop, a space
                // after the word: "… DR (Doe, 2020)." rather than "… DR.(Doe, 2020)".
                let (a, b) = if appended && a == b { (end_of_sentence(body, a), end_of_sentence(body, a)) } else { (a, b) };
                let end = match &parts {
                    Some(list) => put_pieces(p, &place, a.0, a.1, b.1.max(a.1), list),
                    None => put_citation(p, &place, a.0, a.1, b.1.max(a.1), &text, &href),
                }
                .ok_or("this text can't hold a citation")?;
                if let Some(t) = sel.text.as_mut() {
                    t.anchor = end;
                    t.caret = end;
                    t.line_end = None;
                }
                retag(p);
                Ok((place, a.0, a.1))
            })?;
            let _ = slide;
            let id = find(e).into_iter().find(|f| f.place == place && f.para == para && f.start == start).map(|f| f.id).unwrap_or_default();
            Ok(json!({"id": id}))
        }
        "cite.apply" => {
            let updates: Vec<Value> = a.get("updates").and_then(Value::as_array).cloned().unwrap_or_default();
            let found = find(e);
            // Last first, so earlier offsets in the same paragraph stay right.
            let mut todo: Vec<(Found, String, String, Option<Vec<Piece>>)> = Vec::new();
            for u in &updates {
                let id = arg_str(u, "id").ok_or("each update needs an `id`")?;
                let f = found.iter().find(|f| f.id == id).ok_or_else(|| format!("no citation {id}"))?.clone();
                let text = arg_str(u, "text").unwrap_or(&f.text).to_string();
                let list = pieces_arg(u)?;
                let href = list.as_ref().and_then(|l| l.iter().find_map(|x| x.href.clone())).or_else(|| arg_str(u, "href").map(str::to_string)).unwrap_or_else(|| f.href.clone());
                todo.push((f, text, href, list));
            }
            todo.sort_by_key(|x| std::cmp::Reverse((x.0.place.slide, x.0.para, x.0.start)));
            let bib = a.get("bibliography").cloned().filter(|b| !b.is_null());
            let rekeys: Vec<(String, String)> = todo.iter().filter(|(f, _, h, _)| *h != f.href).map(|(f, _, h, _)| (f.id.clone(), h.clone())).collect();
            host_edit(&mut e.s, "Update Citations", |p, sel| {
                for (f, text, href, list) in &todo {
                    if f.text == *text && f.href == *href && !f.repair && (list.is_none() || !f.legacy) {
                        continue;
                    }
                    let end = match list {
                        Some(list) => put_pieces(p, &f.place, f.para, f.start, f.end, list),
                        None => put_citation(p, &f.place, f.para, f.start, f.end, text, href),
                    }
                    .ok_or("a citation's text is gone")?;
                    map_caret(sel, f, end.1);
                }
                if let Some(b) = &bib {
                    let entries = b.get("entries").and_then(Value::as_array).cloned().unwrap_or_default();
                    rewrite_bibliography(p, &entries, b.get("hangingIndent").and_then(Value::as_bool).unwrap_or(false));
                }
                retag(p);
                Ok(())
            })?;
            for (id, href) in rekeys {
                e.cites.rekey(&id, format!("key\u{1}{href}"));
            }
            merge_undo(&mut e.s, a.get("mergeUndo").and_then(Value::as_bool).unwrap_or(false));
            Ok(json!({}))
        }
        "cite.select" => {
            let f = found_by_id(e, arg_str(a, "id").ok_or("`id` is required")?)?;
            let ts = text_sel(&f);
            e.s.select(|_, sel| {
                sel.target = Target::Slides;
                sel.slide = f.place.slide;
                sel.shapes = f.place.shape.into_iter().collect();
                sel.cells = None;
                sel.text = Some(ts);
            })
            .map_err(|e| e.to_string())?;
            Ok(json!({}))
        }
        "cite.remove" => {
            let f = found_by_id(e, arg_str(a, "id").ok_or("`id` is required")?)?;
            host_edit(&mut e.s, "Remove Citation", |p, sel| {
                let body = body_mut(p, &f.place).ok_or("the citation's text is gone")?;
                let at = ed::delete(body, (f.para, f.start), (f.para, f.end));
                map_caret(sel, &f, at.1);
                retag(p);
                Ok(())
            })?;
            merge_undo(&mut e.s, a.get("mergeUndo").and_then(Value::as_bool).unwrap_or(false));
            Ok(json!({}))
        }
        "cite.insertBibliography" => {
            let entries: Vec<Value> = a.get("entries").and_then(Value::as_array).cloned().unwrap_or_default();
            let hanging = a.get("hangingIndent").and_then(Value::as_bool).unwrap_or(false);
            let st = e.s.active().ok_or("no presentation open")?;
            if st.doc.slides.iter().any(|s| s.shapes.iter().any(|sh| sh.tags.iter().any(|(k, _)| k == BIB_TAG))) {
                host_edit(&mut e.s, "Update Bibliography", |p, _| {
                    rewrite_bibliography(p, &entries, hanging);
                    Ok(())
                })?;
                return Ok(json!({}));
            }
            let size = st.doc.slide_size;
            let rect = [size.width * 0.08, size.height * 0.18, size.width * 0.84, size.height * 0.72];
            let text = entries.iter().filter_map(|x| x.get("text").and_then(Value::as_str)).collect::<Vec<_>>().join("\n");
            crate::doc::as_one_step(&mut e.s, "Insert Bibliography", |s| {
                let r = s.execute("insert.textBox", &json!({"rect": rect, "text": text})).map_err(|e| e.to_string())?;
                let id = r.get("id").and_then(Value::as_u64).ok_or("the bibliography's text box wasn't made")? as u32;
                s.execute("text.exit", &json!({})).map_err(|e| e.to_string())?;
                s.edit(|p, sel| {
                    let slide = Arc::make_mut(p.slides.get_mut(sel.slide).ok_or(deckcraft_engine::EngineError::NoDocument)?);
                    if let Some(sh) = slide.shape_mut(ShapeId(id)) {
                        sh.tags.push((BIB_TAG.into(), "1".into()));
                        sh.name = "Bibliography".into();
                        if let Some(body) = sh.text.as_mut() {
                            let base = body.paragraphs.first().cloned().unwrap_or_default();
                            body.paragraphs = bib_paragraphs(&entries, &base, hanging);
                        }
                    }
                    Ok(())
                })
                .map_err(|e| e.to_string())
            })?;
            Ok(json!({}))
        }
        "cite.setData" => {
            let data = a.get("data").cloned().filter(Value::is_object).ok_or("`data` (object) is required")?;
            set_data(&mut e.s, &data)?;
            Ok(json!({}))
        }
        "cite.getData" => {
            let st = e.s.active().ok_or("no presentation open")?;
            Ok(st.doc.tags.iter().find(|(k, _)| k == DATA_TAG).and_then(|(_, v)| serde_json::from_str(v).ok()).unwrap_or(Value::Null))
        }
        "cite.context" => {
            let st = e.s.active().ok_or("no presentation open")?;
            let Some(ts) = &st.selection.text else { return Ok(json!({"before": "", "after": ""})) };
            let body = deckcraft_engine::cmd::text::body_of(st, ts);
            let (a0, b0) = ts.ordered();
            let para = body.and_then(|b| b.paragraphs.get(a0.0));
            let t: Vec<char> = para.map(|p| p.text().chars().collect()).unwrap_or_default();
            let before: String = t[a0.1.saturating_sub(80).min(t.len())..a0.1.min(t.len())].iter().collect();
            let end = if b0.0 == a0.0 { b0.1 } else { t.len() };
            let after: String = t[end.min(t.len())..(end + 80).min(t.len())].iter().collect();
            Ok(json!({"before": before, "after": after}))
        }
        // Decks have no other managers' citations to convert.
        "cite.convert" => {
            let ids: Vec<Value> =
                a.get("conversions").and_then(Value::as_array).map(|c| c.iter().filter_map(|x| x.get("id").cloned()).collect()).unwrap_or_default();
            Ok(json!({"skipped": ids}))
        }
        other => Err(format!("`{other}` is not a citation command of the presentation editor")),
    }
}
