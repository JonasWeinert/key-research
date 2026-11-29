//! Spelling and grammar as you type, on the slide and in the notes: the kit's proofing (craft-proof
//! with Key's Language data and packs, macOS's spell checker for the languages they don't cover;
//! one user dictionary and Ignore All list for every document) on the kit's proofing worker. A
//! patch carries the marks of the current slide's shapes, table cells and notes as they are known
//! (`patch.proofing`, sent when they change), never waiting for a check: paragraphs not checked yet
//! are queued and their marks come in a `doc.patch` event once the worker has them. The word the
//! caret is in isn't marked while it is typed, as in PowerPoint.
//!
//! Each run is checked in its language (`lang`, else the deck's first, else US English); runs
//! marked "do not check spelling" and fields aren't checked. The UI draws the marks from their
//! `lines` (slide points; notes points for marks in the notes) and offers `proof.suggest`,
//! `proof.replace`, `proof.ignore` (Ignore All) and `proof.learn` (Add to Dictionary) on them;
//! `proof.list` is every issue in the deck (the Spelling pane), checked at once.

use std::collections::HashMap;

use deckcraft_engine::model::text::{Paragraph, RunKind, TextBody};
use deckcraft_engine::model::{Presentation, Shape, ShapeId, ShapeKind};
use deckcraft_engine::{DocState, Target, TextSel};
use key_office_kit::proof::{self, Issue, IssueKind, Para, ProofLang, proofer};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::protocol::Pt;

/// Most marks one patch carries.
const MAX_MARKS: usize = 500;

/// A word (or a grammar problem) the UI marks.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProofMark {
    /// What `proof.*` commands take: where it is and what it covers.
    pub id: String,
    /// `spelling` or `grammar`.
    pub kind: String,
    pub word: String,
    pub message: String,
    /// The language it was checked in (BCP 47).
    pub lang: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shape: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cell: Option<[usize; 2]>,
    #[serde(skip_serializing_if = "std::ops::Not::not", default)]
    pub notes: bool,
    /// Paragraph and characters (`start..end`) in that text.
    pub para: usize,
    pub start: usize,
    pub end: usize,
    /// The squiggle: from–to pairs under each line the word is on, in slide points (notes points
    /// for marks in the notes; none until `notes.view` gave the notes' width).
    pub lines: Vec<[Pt; 2]>,
    /// A grammar rule's own fixes.
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    pub suggestions: Vec<String>,
}

/// The marks of the slide being edited (`patch.proofing`).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Proofing {
    /// The slide's index.
    pub surface: usize,
    pub marks: Vec<ProofMark>,
    /// Paragraphs are still being checked: more marks may follow in a `doc.patch` event.
    pub pending: bool,
}

/// Where a text body is on the current slide.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
struct Place {
    shape: Option<ShapeId>,
    cell: Option<(usize, usize)>,
    notes: bool,
}

impl Place {
    fn sel(&self, para: usize, start: usize, end: usize) -> TextSel {
        TextSel {
            shape: self.shape.unwrap_or_default(),
            anchor: (para, start),
            caret: (para, end),
            cell: self.cell,
            notes: self.notes,
            line_end: None,
        }
    }
}

/// The language runs without one are checked in: the deck's first run that says, else US English.
pub fn default_lang(p: &Presentation) -> String {
    for sl in &p.slides {
        let mut found = None;
        deckcraft_engine::model::walk(&sl.shapes, &mut |sh, _| {
            if found.is_none()
                && let Some(t) = &sh.text
            {
                found = t.paragraphs.iter().flat_map(|p| &p.runs).find_map(|r| r.props.lang.clone().filter(|l| !l.is_empty()));
            }
        });
        if let Some(l) = found {
            return l;
        }
    }
    "en-US".into()
}

/// A paragraph as the proofer takes it, and the byte offset of each character (and the end).
fn para_of(p: &Paragraph, default: &str) -> (Para, Vec<usize>) {
    let mut text = String::new();
    let mut spans: Vec<(std::ops::Range<usize>, ProofLang)> = Vec::new();
    for r in &p.runs {
        let a = text.len();
        text.push_str(r.content());
        let lang = if r.kind != RunKind::Text || r.props.no_proof == Some(true) {
            ProofLang::Other
        } else {
            ProofLang::from_tag(Some(r.props.lang.as_deref().filter(|l| !l.is_empty()).unwrap_or(default)))
        };
        spans.push((a..text.len(), lang));
    }
    let mut at: Vec<usize> = text.char_indices().map(|(i, _)| i).collect();
    at.push(text.len());
    (Para { text, spans }, at)
}

/// Every text body of `shapes` (groups' members, table cells), in order.
fn shape_bodies<'a>(shapes: &'a [Shape], out: &mut Vec<(Place, &'a TextBody)>, depth: usize) {
    if depth > 32 {
        return;
    }
    for sh in shapes {
        if let Some(t) = &sh.text {
            out.push((Place { shape: Some(sh.id), cell: None, notes: false }, t));
        }
        match &sh.kind {
            ShapeKind::Group { children, .. } => shape_bodies(children, out, depth + 1),
            ShapeKind::Table(t) => {
                for (r, row) in t.rows.iter().enumerate() {
                    for (c, cell) in row.cells.iter().enumerate().filter(|(_, c)| !c.is_covered()) {
                        out.push((Place { shape: Some(sh.id), cell: Some((r, c)), notes: false }, &cell.text));
                    }
                }
            }
            _ => {}
        }
    }
}

/// The current slide's text bodies, its notes last.
fn bodies(st: &DocState) -> Vec<(Place, &TextBody)> {
    if st.selection.target != Target::Slides {
        return Vec::new();
    }
    st.current_slide().map(slide_bodies).unwrap_or_default()
}

/// A slide's text bodies: its shapes' and cells', and its notes.
fn slide_bodies(sl: &deckcraft_engine::model::Slide) -> Vec<(Place, &TextBody)> {
    let mut out = Vec::new();
    shape_bodies(&sl.shapes, &mut out, 0);
    out.push((Place { shape: None, cell: None, notes: true }, &sl.notes));
    out
}

fn mark_id(slide: u64, place: &Place, para: usize, start: usize, end: usize) -> String {
    let shape = place.shape.map_or_else(|| "n".to_string(), |s| s.0.to_string());
    let cell = place.cell.map_or_else(String::new, |(r, c)| format!("{r}.{c}"));
    format!("{slide}:{shape}:{cell}:{para}:{start}:{end}")
}

/// A proofing issue as characters of its paragraph.
fn chars_of(i: &Issue, at: &[usize]) -> (usize, usize) {
    let to_char = |b: usize| at.partition_point(|&x| x < b);
    (to_char(i.start), to_char(i.end))
}

/// What the marks were last laid out for, so typing elsewhere doesn't lay out every marked shape
/// again: the deck (by identity), the notes' width, and each mark's squiggle.
#[derive(Default)]
pub struct Lines {
    of: Option<(usize, u64)>,
    lines: HashMap<(Place, usize, usize, usize), Vec<[Pt; 2]>>,
}

/// The squiggles of marks `ranges` (paragraph, start, end) in one body.
fn lay_out(st: &DocState, place: &Place, notes_width: f64, ranges: &[(usize, usize, usize)]) -> Vec<Vec<[Pt; 2]>> {
    if place.notes {
        return ranges.iter().map(|r| crate::notes::underlines(st, notes_width, &[*r]).into_iter().map(|(a, b)| [a, b]).collect()).collect();
    }
    let Some((l, m)) = deckcraft_engine::cmd::text::text_frame(st, &place.sel(0, 0, 0)) else { return ranges.iter().map(|_| Vec::new()).collect() };
    ranges
        .iter()
        .map(|&(para, a, b)| {
            l.composition_underlines(deckcraft_text::Pos { para, ch: a }, deckcraft_text::Pos { para, ch: b })
                .into_iter()
                .map(|(x0, x1, y)| {
                    let (p, q) = (m * deckcraft_engine::geom::Point::new(x0, y), m * deckcraft_engine::geom::Point::new(x1, y));
                    [[p.x, p.y], [q.x, q.y]]
                })
                .collect()
        })
        .collect()
}

/// The current slide's marks as known now (never waits).
pub fn marks(st: &DocState, default: &str, notes_width: f64, cache: &mut Lines) -> Proofing {
    let surface = st.selection.slide;
    let mut out = Proofing { surface, ..Default::default() };
    let Some(sl) = st.current_slide() else { return out };
    let slide_id = u64::from(sl.id.0);
    let of = (std::sync::Arc::as_ptr(&st.doc) as usize, notes_width.to_bits());
    if cache.of != Some(of) {
        *cache = Lines { of: Some(of), lines: HashMap::new() };
    }
    // The word being typed: the caret's, in its body.
    let typing = st
        .selection
        .text
        .as_ref()
        .filter(|t| !t.is_range())
        .map(|t| (Place { shape: (!t.notes).then_some(t.shape), cell: if t.notes { None } else { t.cell }, notes: t.notes }, t.caret));
    let p = proofer();
    for (place, body) in bodies(st) {
        let mut found: Vec<(usize, usize, usize, &Issue)> = Vec::new();
        let mut kept = Vec::new();
        for (pi, para) in body.paragraphs.iter().enumerate() {
            let (pp, at) = para_of(para, default);
            if pp.text.trim().is_empty() {
                continue;
            }
            if !p.knows(&pp) {
                out.pending = true;
            }
            if let Some(issues) = p.issues(&pp) {
                kept.push((pi, at, issues));
            }
        }
        for (pi, at, issues) in &kept {
            for i in issues.iter() {
                let (a, b) = chars_of(i, at);
                if typing.is_some_and(|(tp, c)| tp == place && c.0 == *pi && a <= c.1 && c.1 <= b) {
                    continue;
                }
                found.push((*pi, a, b, i));
            }
        }
        if found.is_empty() {
            continue;
        }
        let missing: Vec<(usize, usize, usize)> =
            found.iter().map(|(pi, a, b, _)| (*pi, *a, *b)).filter(|r| !cache.lines.contains_key(&(place, r.0, r.1, r.2))).collect();
        if !missing.is_empty() {
            for (r, l) in missing.iter().zip(lay_out(st, &place, notes_width, &missing)) {
                cache.lines.insert((place, r.0, r.1, r.2), l);
            }
        }
        for (pi, a, b, i) in found {
            if out.marks.len() >= MAX_MARKS {
                break;
            }
            let para = &body.paragraphs[pi];
            let word: String = para.text().chars().skip(a).take(b - a).collect();
            out.marks.push(ProofMark {
                id: mark_id(slide_id, &place, pi, a, b),
                kind: if i.kind == IssueKind::Spelling { "spelling" } else { "grammar" }.into(),
                word,
                message: i.message.clone(),
                lang: i.lang.tag().into_owned(),
                shape: place.shape.map(|s| s.0),
                cell: place.cell.map(|(r, c)| [r, c]),
                notes: place.notes,
                para: pi,
                start: a,
                end: b,
                lines: cache.lines.get(&(place, pi, a, b)).cloned().unwrap_or_default(),
                suggestions: i.suggestions.clone(),
            });
        }
    }
    out
}

/// A mark from its id, as it is in the deck now (the word still there).
fn find(st: &DocState, id: &str) -> Result<(Place, usize, usize, usize, String), String> {
    let sl = st.current_slide().ok_or("no slide")?;
    if st.selection.target != Target::Slides || id.split(':').next() != Some(sl.id.0.to_string().as_str()) {
        return Err("the mark is on another slide".into());
    }
    find_on(sl, id)
}

/// Mark `id` on slide `sl` (whichever slide is shown): where its word is, and the word.
fn find_on(sl: &deckcraft_engine::model::Slide, id: &str) -> Result<(Place, usize, usize, usize, String), String> {
    let parts: Vec<&str> = id.split(':').collect();
    let [slide, shape, cell, para, start, end] = parts.as_slice() else { return Err(format!("no proofing mark {id}")) };
    let num = |s: &str| s.parse::<usize>().map_err(|_| format!("no proofing mark {id}"));
    if sl.id.0.to_string() != *slide {
        return Err("the mark is on another slide".into());
    }
    let place = Place {
        shape: (*shape != "n").then(|| shape.parse::<u32>().map(ShapeId)).transpose().map_err(|_| format!("no proofing mark {id}"))?,
        cell: match cell.split_once('.') {
            Some((r, c)) => Some((num(r)?, num(c)?)),
            None => None,
        },
        notes: *shape == "n",
    };
    let (para, start, end) = (num(para)?, num(start)?, num(end)?);
    let body = slide_bodies(sl).into_iter().find(|(p, _)| *p == place).map(|(_, b)| b).ok_or("the marked text is gone")?;
    let word: String =
        body.paragraphs.get(para).ok_or("the marked text is gone")?.text().chars().skip(start).take(end.saturating_sub(start)).collect();
    if word.chars().count() != end - start {
        return Err("the marked text is gone".into());
    }
    Ok((place, para, start, end, word))
}

/// The word a `proof.*` command is about: `word`, else the mark `id`'s.
fn word_of(st: &DocState, a: &Value) -> Result<String, String> {
    if let Some(w) = a.get("word").and_then(Value::as_str) {
        return Ok(w.to_string());
    }
    let id = a.get("id").and_then(Value::as_str).ok_or("`id` or `word` is required")?;
    find(st, id).map(|f| f.4)
}

/// The language a mark's word is in.
fn lang_at(st: &DocState, place: &Place, para: usize, start: usize, default: &str) -> ProofLang {
    let body = bodies(st).into_iter().find(|(p, _)| p == place).map(|(_, b)| b);
    let Some(p) = body.and_then(|b| b.paragraphs.get(para)) else { return ProofLang::from_tag(Some(default)) };
    let mut at = 0;
    for r in &p.runs {
        let n = r.char_len();
        if start < at + n {
            return ProofLang::from_tag(Some(r.props.lang.as_deref().filter(|l| !l.is_empty()).unwrap_or(default)));
        }
        at += n;
    }
    ProofLang::from_tag(Some(default))
}

/// Every issue in the deck, checked now: shapes, table cells and notes of every slide.
pub fn list(p: &Presentation, suggestions: bool) -> Vec<Value> {
    let default = default_lang(p);
    let mut out = Vec::new();
    for (si, sl) in p.slides.iter().enumerate() {
        let mut all = Vec::new();
        shape_bodies(&sl.shapes, &mut all, 0);
        all.push((Place { shape: None, cell: None, notes: true }, &sl.notes));
        for (place, body) in all {
            for (pi, para) in body.paragraphs.iter().enumerate() {
                let (pp, at) = para_of(para, &default);
                if pp.text.trim().is_empty() {
                    continue;
                }
                for i in proof::check_paragraph(&pp.text, &pp.spans) {
                    let (a, b) = chars_of(&i, &at);
                    let word = pp.text.get(i.start..i.end).unwrap_or("").to_string();
                    let (before, after) = context(&pp.text, i.start, i.end);
                    let sug = match (i.kind, suggestions) {
                        (IssueKind::Spelling, true) => proof::suggest(&word, i.lang, 5),
                        _ => i.suggestions.clone(),
                    };
                    out.push(json!({
                        "id": mark_id(u64::from(sl.id.0), &place, pi, a, b),
                        "slide": si, "slideId": sl.id.0, "shape": place.shape.map(|s| s.0), "cell": place.cell.map(|(r, c)| [r, c]),
                        "notes": place.notes, "para": pi, "start": a, "end": b, "word": word,
                        "kind": if i.kind == IssueKind::Spelling { "spelling" } else { "grammar" },
                        "message": i.message, "lang": i.lang.tag(), "suggestions": sug, "before": before, "after": after,
                    }));
                }
            }
        }
    }
    out
}

/// The words around `start..end` (bytes) the Spelling pane shows: up to about 40 characters on
/// each side, cut at a space.
fn context(text: &str, start: usize, end: usize) -> (String, String) {
    const AROUND: usize = 40;
    let before = text.get(..start).unwrap_or("");
    let after = text.get(end..).unwrap_or("");
    let mut b: Vec<char> = before.chars().rev().take(AROUND).collect();
    if before.chars().count() > AROUND
        && let Some(cut) = b.iter().position(|c| c.is_whitespace())
    {
        b.truncate(cut + 1);
    }
    b.reverse();
    let mut a: Vec<char> = after.chars().take(AROUND).collect();
    if after.chars().count() > AROUND
        && let Some(cut) = a.iter().rposition(|c| c.is_whitespace())
    {
        a.truncate(cut);
    }
    (b.into_iter().collect::<String>().trim_start().to_string(), a.into_iter().collect())
}

/// `proof.*` on deck entry `e`; the caller adds the patch.
pub fn dispatch(e: &mut crate::doc::DocEntry, command: &str, a: &Value) -> Result<Value, String> {
    let default = e.s.active().map(|st| default_lang(&st.doc)).unwrap_or_else(|| "en-US".into());
    match command {
        "proof.check" => {
            e.proof_on = a.get("value").and_then(Value::as_bool).unwrap_or(!e.proof_on);
            Ok(json!({"on": e.proof_on}))
        }
        "proof.list" => {
            let st = e.s.active().ok_or("no presentation open")?;
            Ok(json!(list(&st.doc, a.get("suggestions").and_then(Value::as_bool).unwrap_or(false))))
        }
        "proof.suggest" => {
            let st = e.s.active().ok_or("no presentation open")?;
            let id = a.get("id").and_then(Value::as_str).ok_or("`id` is required")?;
            let (place, para, start, _, word) = find(st, id)?;
            let lang = lang_at(st, &place, para, start, &default);
            let own = e.sent_proofing().iter().find(|m| m.id == id).filter(|m| m.kind == "grammar").map(|m| m.suggestions.clone());
            let suggestions = own.unwrap_or_else(|| proof::suggest(&word, lang, 8));
            Ok(json!({"id": id, "word": word, "lang": lang.tag(), "suggestions": suggestions}))
        }
        // Change All: `changes: [{id, text}]` on any slides, one undo step. Within a paragraph
        // the later words come first, so the ones still to change keep their places.
        "proof.replace" if a.get("changes").is_some() => {
            let list = a.get("changes").and_then(Value::as_array).ok_or("`changes` is a list of {id, text}")?;
            let st = e.s.active().ok_or("no presentation open")?;
            let mut todo = Vec::with_capacity(list.len());
            for c in list {
                let id = c.get("id").and_then(Value::as_str).ok_or("each change needs an `id`")?;
                let text = c.get("text").and_then(Value::as_str).ok_or("each change needs a `text`")?.to_string();
                let slide = id.split(':').next().and_then(|s| s.parse::<u32>().ok());
                let i = st.doc.slides.iter().position(|sl| Some(sl.id.0) == slide).ok_or_else(|| format!("no proofing mark {id}"))?;
                let (place, para, start, end, _) = find_on(&st.doc.slides[i], id)?;
                todo.push((crate::cite::Place { slide: i, shape: place.shape, cell: place.cell }, para, start, end, text));
            }
            todo.sort_by(|a, b| (a.0.slide, a.0.shape, a.0.cell, b.1, b.2).cmp(&(b.0.slide, b.0.shape, b.0.cell, a.1, a.2)));
            let n = todo.len();
            crate::doc::host_edit(&mut e.s, "Spelling", |p, _| {
                for (place, para, start, end, text) in &todo {
                    let body = crate::cite::body_mut(p, place).ok_or("the marked text is gone")?;
                    let props = deckcraft_engine::model::edit::props_at(body, (*para, start + 1));
                    deckcraft_engine::model::edit::delete(body, (*para, *start), (*para, *end));
                    deckcraft_engine::model::edit::insert(body, (*para, *start), text, Some(props));
                }
                Ok(())
            })?;
            Ok(json!({"replaced": n}))
        }
        "proof.replace" => {
            let id = a.get("id").and_then(Value::as_str).ok_or("`id` is required")?.to_string();
            let text = a.get("text").and_then(Value::as_str).ok_or("`text` is required")?.to_string();
            let st = e.s.active().ok_or("no presentation open")?;
            let slide = st.selection.slide;
            let (place, para, start, end, _) = find(st, &id)?;
            let cite = crate::cite::Place { slide, shape: place.shape, cell: place.cell };
            crate::doc::host_edit(&mut e.s, "Spelling", |p, sel| {
                let body = crate::cite::body_mut(p, &cite).ok_or("the marked text is gone")?;
                let props = deckcraft_engine::model::edit::props_at(body, (para, start + 1));
                deckcraft_engine::model::edit::delete(body, (para, start), (para, end));
                let to = deckcraft_engine::model::edit::insert(body, (para, start), &text, Some(props));
                // A caret in the word goes after the replacement.
                if let Some(t) =
                    sel.text.as_mut().filter(|t| t.notes == place.notes && (place.notes || (Some(t.shape) == place.shape && t.cell == place.cell)))
                    && t.caret.0 == para
                    && t.caret.1 >= start
                    && !t.is_range()
                {
                    let moved = if t.caret.1 >= end { (para, t.caret.1 - (end - start) + text.chars().count()) } else { to };
                    t.caret = moved;
                    t.anchor = moved;
                }
                Ok(())
            })?;
            Ok(json!({"replaced": text}))
        }
        "proof.ignore" => {
            let st = e.s.active().ok_or("no presentation open")?;
            let w = word_of(st, a)?;
            proof::ignore(&w);
            Ok(json!({"ignored": w}))
        }
        "proof.learn" => {
            let st = e.s.active().ok_or("no presentation open")?;
            let w = word_of(st, a)?;
            Ok(json!({"added": proof::learn(&w)?}))
        }
        // Languages and Key's user dictionary: the kit's, as the DOCX back-end answers them.
        other => proof::command(other, a).unwrap_or_else(|| Err(format!("`{other}` is not a proofing command"))),
    }
}
