//! Places in a document by name, for Key's office actions (plugins/org.key.office/crates/key-office/actions) and
//! anything else that edits without a pointer: the same anchors Key's index and links use
//! (`heading:<slug>` from `--extract` and `query.outline`, `bookmark:<name>`), the whole body
//! (`document`, `start`, `end`) and Key's bibliography (`bibliography`).
//!
//! - `anchor.select {anchor, part?}` (through `cmd.run`): selects a part of the anchor's place —
//!   `start` / `end` (a caret there), `content` (a heading's section below it, down to the next
//!   heading of its level or higher; a bookmark's text; the bibliography's paragraphs), `heading`
//!   (the heading's own text) or `all` — and answers `{kind, empty, text}`.
//! - `query {name: "anchor.resolve", params: {anchor}}`: the same without selecting.
//! - `query {name: "text.search", params: {text, matchCase?, wholeWord?, regex?, limit?}}`: the
//!   body's matches with their context and page, leaving the selection and the Find pane's
//!   search as they were.

use serde_json::{Value, json};
use wordcraft_doc::para::OBJ;
use wordcraft_doc::{Document, Pos, StoryRef};
use wordcraft_engine::{Selection, Session};

/// Where an anchor is: its heading paragraph (sections only) and what it holds.
pub struct Place {
    pub kind: &'static str,
    pub heading: Option<(Pos, Pos)>,
    /// From the start of what it holds to its end; both at the heading's end when a section
    /// has nothing under its heading.
    pub content: (Pos, Pos),
    pub empty: bool,
}

fn para_end(doc: &Document, path: &wordcraft_doc::Path) -> Pos {
    let len = doc.para(StoryRef::Body, path).map_or(0, |p| p.text.len());
    Pos { story: StoryRef::Body, path: path.clone(), off: len }
}

fn para_start(path: &wordcraft_doc::Path) -> Pos {
    Pos { story: StoryRef::Body, path: path.clone(), off: 0 }
}

/// Finds an anchor in the body.
pub fn resolve(doc: &Document, anchor: &str) -> Result<Place, String> {
    let anchor = anchor.trim();
    match anchor {
        "" | "document" | "start" | "end" => {
            let (a, b) = (doc.start_of(StoryRef::Body), doc.end_of(StoryRef::Body));
            let empty = doc.final_text(StoryRef::Body).trim().is_empty();
            return Ok(Place { kind: "document", heading: None, content: (a, b), empty });
        }
        "bibliography" => {
            let (story, first, last) = crate::cite::bibliography(doc).ok_or("the document has no bibliography")?;
            let len = doc.para(story, &last).map_or(0, |p| p.text.len());
            let content = (Pos { story, path: first, off: 0 }, Pos { story, path: last, off: len });
            return Ok(Place { kind: "bibliography", heading: None, content, empty: false });
        }
        _ => {}
    }
    if let Some(name) = anchor.strip_prefix("bookmark:") {
        let mut start = doc.bookmarks().into_iter().find(|(n, _)| n == name).map(|(_, p)| p).ok_or_else(|| format!("no bookmark `{name}`"))?;
        // Its text starts after its start mark (which stays when the text is replaced).
        if doc.para(start.story, &start.path).is_some_and(|p| p.text.get(start.off..).is_some_and(|t| t.starts_with(OBJ))) {
            start.off += OBJ.len_utf8();
        }
        let end = crate::query::bookmark_ends(doc).remove(name).filter(|e| e.story == start.story && *e >= start).unwrap_or_else(|| start.clone());
        let empty = start == end;
        return Ok(Place { kind: "bookmark", heading: None, content: (start, end), empty });
    }
    let slug = anchor
        .strip_prefix("heading:")
        .ok_or_else(|| format!("`{anchor}` is not an anchor (heading:…, bookmark:…, start, end, document or bibliography)"))?;
    // `Anchors::next` answers whole anchors (`heading:<slug>`).
    let wanted = format!("heading:{slug}");
    let mut anchors = crate::extract::Anchors::default();
    let paths = doc.para_paths(StoryRef::Body);
    // The heading, then the paragraphs down to the next heading of its level or higher.
    let mut found: Option<(usize, u8)> = None;
    let mut last = None;
    for (i, path) in paths.iter().enumerate() {
        let Some(p) = doc.para(StoryRef::Body, path) else { continue };
        let heading = crate::extract::heading_of(doc, p);
        match (found, heading) {
            (None, Some((level, text))) => {
                if anchors.next(&text) == wanted {
                    found = Some((i, level));
                }
            }
            (Some((_, level)), Some((l, _))) if l <= level => break,
            (Some(_), _) => last = Some(i),
            _ => {}
        }
    }
    let (at, _) = found.ok_or_else(|| format!("no heading `{slug}`"))?;
    let heading = (para_start(&paths[at]), para_end(doc, &paths[at]));
    let content = match last {
        Some(l) => (para_start(&paths[at + 1]), para_end(doc, &paths[l])),
        None => (heading.1.clone(), heading.1.clone()),
    };
    Ok(Place { kind: "heading", empty: last.is_none(), heading: Some(heading), content })
}

/// The range a part of a place is.
fn range(place: &Place, part: &str) -> Result<(Pos, Pos), String> {
    let (a, b) = place.content.clone();
    Ok(match part {
        "start" => (a.clone(), a),
        "end" => (b.clone(), b),
        "content" => (a, b),
        "heading" => place.heading.clone().ok_or("only a heading's section has a heading")?,
        "all" => (place.heading.as_ref().map_or(a, |h| h.0.clone()), b),
        other => return Err(format!("`part` is start, end, content, heading or all, not `{other}`")),
    })
}

fn describe(place: &Place, s: Option<&Session>) -> Value {
    let mut v = json!({"kind": place.kind, "empty": place.empty});
    if let Some(s) = s {
        v["text"] = json!(s.selected_text());
    }
    v
}

/// `anchor.select {anchor, part?}`: the part selected (default: the start of the place, or the
/// whole of `end`'s and `start`'s own anchors at their ends).
pub fn select(s: &mut Session, params: &Value) -> Result<Value, String> {
    let anchor = params.get("anchor").and_then(Value::as_str).ok_or("`anchor` is required")?;
    let default = if anchor.trim() == "end" { "end" } else { "start" };
    let part = params.get("part").and_then(Value::as_str).unwrap_or(default);
    let place = resolve(&s.doc, anchor)?;
    let (a, b) = range(&place, part)?;
    s.set_selection(Selection { anchor: a, focus: b });
    Ok(describe(&place, Some(s)))
}

/// `anchor.resolve {anchor}`: whether it is there and what it holds.
pub fn describe_anchor(s: &mut Session, params: &Value) -> Result<Value, String> {
    let anchor = params.get("anchor").and_then(Value::as_str).ok_or("`anchor` is required")?;
    let place = resolve(&s.doc, anchor)?;
    let saved = s.sel.clone();
    s.sel = Selection { anchor: place.content.0.clone(), focus: place.content.1.clone() };
    let v = describe(&place, Some(s));
    s.sel = saved;
    Ok(v)
}

/// `text.search {text, …edit.find's options, limit?}`: the body's matches, the selection and
/// the Find pane's search left as they were.
pub fn search(s: &mut Session, params: &Value) -> Result<Value, String> {
    let text = params.get("text").and_then(Value::as_str).filter(|t| !t.is_empty()).ok_or("`text` is required")?;
    let limit = params.get("limit").and_then(Value::as_u64).unwrap_or(200).min(5000) as usize;
    let (sel, find) = (s.sel.clone(), s.find.clone());
    s.sel = Selection::caret(s.doc.start_of(StoryRef::Body));
    let mut opts = json!({"text": text});
    for k in ["matchCase", "wholeWord", "regex", "wildcards"] {
        if let Some(v) = params.get(k) {
            opts[k] = v.clone();
        }
    }
    let r = s.run("edit.find", &opts).map_err(|e| e.to_string());
    let matches = r.map(|v| (v["count"].as_u64().unwrap_or(0), crate::query::find_results(s, limit)));
    s.set_selection(sel);
    s.find = find;
    let (count, matches) = matches?;
    Ok(json!({"count": count, "matches": matches}))
}
