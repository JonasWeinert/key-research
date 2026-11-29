//! What the pointer rests on besides links, for Word's ScreenTips: a footnote or endnote
//! reference (the note's text), a tracked change (who, when, what), commented text (the
//! comment), a field (its code) and another manager's citation (so its card and the context
//! menu's citation entries follow it, as for Key's own).

use std::sync::Arc;

use wordcraft_doc::para::{NoteKind, OBJ};
use wordcraft_doc::{InlineObject, Pos, StoryRef};
use wordcraft_layout::DocLayout;

use crate::doc::DocEntry;
use crate::protocol::{Hover, PageRect};

/// What hovering needs from the whole document, made once per revision.
#[derive(Default)]
pub struct Cache {
    rev: u64,
    made: bool,
    /// Citations of other managers: (id, whole range).
    cites: Vec<(String, String, Pos, Pos)>,
    /// Comment ranges: (id, start, end).
    comments: Vec<(u32, Pos, Pos)>,
}

/// Most characters of a note's or comment's text a tip shows.
const TIP_CHARS: usize = 400;

fn clip(t: &str, n: usize) -> String {
    let t: String = t.chars().filter(|c| *c != OBJ).collect();
    let t = t.trim();
    if t.chars().count() <= n { t.to_string() } else { format!("{}…", t.chars().take(n).collect::<String>().trim_end()) }
}

/// The text of a story (a note or a comment), paragraphs joined by spaces.
fn story_text(doc: &wordcraft_doc::Document, story: StoryRef) -> String {
    let mut out = String::new();
    for path in doc.para_paths(story) {
        if let Some(p) = doc.para(story, &path) {
            if !out.is_empty() {
                out.push(' ');
            }
            out.push_str(&p.text);
            if out.len() > TIP_CHARS * 4 {
                break;
            }
        }
    }
    out
}

fn comment_ranges(doc: &wordcraft_doc::Document) -> Vec<(u32, Pos, Pos)> {
    let mut out = Vec::new();
    for story in crate::cite::stories(doc) {
        let mut open: Vec<(u32, Pos)> = Vec::new();
        for path in doc.para_paths(story) {
            let Some(p) = doc.para(story, &path) else { continue };
            for (off, o) in p.objects_with_offsets() {
                match o {
                    InlineObject::CommentStart { id } => open.push((*id, Pos { story, path: path.clone(), off })),
                    InlineObject::CommentEnd { id } => {
                        if let Some(i) = open.iter().rposition(|(x, _)| x == id) {
                            let (id, start) = open.remove(i);
                            out.push((id, start, Pos { story, path: path.clone(), off }));
                        }
                    }
                    _ => {}
                }
            }
        }
    }
    out
}

fn cache(e: &mut DocEntry) {
    let rev = e.s.rev();
    if e.hover.made && e.hover.rev == rev {
        return;
    }
    let cites = crate::cite::list(e)
        .into_iter()
        .filter(|f| f.kind != "key")
        .map(|f| (f.id.clone(), f.text.clone(), f.whole.0.clone(), f.whole.1.clone()))
        .collect();
    let comments = comment_ranges(&e.s.doc);
    e.hover = Cache { rev, made: true, cites, comments };
}

/// The bounds of `rects` on `page`.
fn bounds(rects: &[(usize, wordcraft_geom::Rect)], page: usize) -> Option<PageRect> {
    let on: Vec<_> = rects.iter().filter(|(p, _)| *p == page).map(|(_, r)| *r).collect();
    let f = on.first()?;
    let (mut x0, mut y0, mut x1, mut y1) = (f.x, f.y, f.x + f.w, f.y + f.h);
    for r in &on {
        x0 = x0.min(r.x);
        y0 = y0.min(r.y);
        x1 = x1.max(r.x + r.w);
        y1 = y1.max(r.y + r.h);
    }
    Some(PageRect { page, x: x0, y: y0, w: x1 - x0, h: y1 - y0 })
}

/// The character under (x, y): where it starts and ends.
fn char_at(e: &DocEntry, layout: &DocLayout, page: usize, x: f32, y: f32) -> Option<(Pos, Pos)> {
    let story = layout.story_at(page, x, y).unwrap_or(e.s.sel.focus.story);
    let pos = layout.hit(page, x, y, story)?;
    let para = e.s.doc.para_at(&pos)?;
    let at = wordcraft_geom::Point::new(x, y);
    // The characters either side, past markers that take no room (a field's or content
    // control's start and end, bookmarks): a few each way.
    let mut cands = Vec::new();
    let (mut f, mut bk) = (pos.off, pos.off);
    for _ in 0..6 {
        let n = para.next_boundary(f);
        if n > f {
            cands.push((f, n));
            f = n;
        }
        let p = para.prev_boundary(bk);
        if p < bk {
            cands.push((p, bk));
            bk = p;
        }
    }
    for (a, b) in cands {
        let (from, to) = (Pos { off: a, ..pos.clone() }, Pos { off: b, ..pos.clone() });
        if layout.selection_rects(&e.s.doc, &from, &to, page).into_iter().any(|(pi, r)| pi == page && r.expand(0.5).contains(at)) {
            return Some((from, to));
        }
    }
    None
}

/// The run of characters around `off` in `para` that `same` holds for.
fn extent(para: &wordcraft_doc::Paragraph, off: usize, same: impl Fn(usize) -> bool) -> (usize, usize) {
    let mut start = off;
    while start > 0 {
        let p = para.prev_boundary(start);
        if p >= start || !same(p) {
            break;
        }
        start = p;
    }
    let mut end = off;
    while end < para.text.len() && same(end) {
        let n = para.next_boundary(end);
        if n <= end {
            break;
        }
        end = n;
    }
    (start, end)
}

fn tip(kind: &str, rect: PageRect, text: String) -> Hover {
    Hover { kind: kind.into(), rect, text: Some(text), ..Default::default() }
}

/// What else the pointer at (x, y) rests on. `link` is the link hover the pointer found, if any:
/// another manager's citation wins over it; everything else gives way to it.
pub fn at(e: &mut DocEntry, page: usize, x: f32, y: f32, link: Option<&Hover>) -> Option<Hover> {
    let layout: Arc<DocLayout> = e.s.layout();
    let (a, b) = char_at(e, &layout, page, x, y)?;
    cache(e);
    let doc = &e.s.doc;
    // Another manager's citation.
    if let Some((id, text, from, to)) = e.hover.cites.iter().find(|(_, _, f, t)| f.story == a.story && *f <= a && b <= *t) {
        let rect = bounds(&layout.selection_rects(doc, from, to, page), page)?;
        return Some(Hover { kind: "citation".into(), rect, text: Some(text.clone()), citation_id: Some(id.clone()), ..Default::default() });
    }
    if link.is_some() {
        return None;
    }
    let para = doc.para_at(&a)?;
    let rect_of =
        |from: usize, to: usize| bounds(&layout.selection_rects(doc, &Pos { off: from, ..a.clone() }, &Pos { off: to, ..a.clone() }, page), page);
    // A footnote or endnote reference: the note's text.
    if let Some(InlineObject::NoteRef { kind, id, .. }) = para.object_at(a.off) {
        let rect = rect_of(a.off, b.off)?;
        let note = match kind {
            NoteKind::Footnote => "footnote",
            NoteKind::Endnote => "endnote",
        };
        let mut h = tip("footnote", rect, clip(&story_text(doc, StoryRef::Part(*id)), TIP_CHARS));
        h.note = Some(note.into());
        return Some(h);
    }
    // A tracked change: who made it, when, and what.
    let props = para.props_of_char(a.off);
    let change = props.ins.map(|r| (r, true)).or(props.del.map(|r| (r, false))).or(props.fmt_change.as_ref().map(|c| (c.rev, true)));
    if let Some((rev, _)) = change
        && let Some(r) = doc.revisions.get(rev as usize)
    {
        let key = |o: usize| {
            let p = para.props_of_char(o);
            p.ins == props.ins && p.del == props.del && p.fmt_change.as_ref().map(|c| c.rev) == props.fmt_change.as_ref().map(|c| c.rev)
        };
        let (from, to) = extent(para, a.off, key);
        let rect = rect_of(from, to)?;
        let action = match (props.ins.is_some(), props.del.is_some(), r.move_name.is_some()) {
            (true, _, true) => "Moved",
            (_, true, true) => "Moved from",
            (true, _, _) => "Inserted",
            (_, true, _) => "Deleted",
            _ => "Formatted",
        };
        let mut h = tip("revision", rect, clip(para.text.get(from..to).unwrap_or(""), 120));
        h.author = Some(r.author.clone()).filter(|a| !a.is_empty());
        h.date = Some(r.date.clone()).filter(|d| !d.is_empty());
        h.action = Some(action.into());
        return Some(h);
    }
    // Commented text: the innermost comment around it.
    if let Some((id, from, to)) = e.hover.comments.iter().filter(|(_, f, t)| f.story == a.story && *f <= a && b <= *t).max_by(|x, y| x.1.cmp(&y.1))
        && let Some(c) = doc.comments.get(id)
    {
        let rect = bounds(&layout.selection_rects(doc, from, to, page), page)?;
        let mut h = tip("comment", rect, clip(&story_text(doc, StoryRef::Part(c.part)), TIP_CHARS));
        h.author = Some(c.author.clone()).filter(|a| !a.is_empty());
        h.date = Some(c.date.clone()).filter(|d| !d.is_empty());
        h.comment_id = Some(*id);
        return Some(h);
    }
    // A field: its code.
    let field = match para.object_at(a.off) {
        Some(InlineObject::Field { instr, .. }) => Some((instr.clone(), a.clone(), b.clone())),
        _ => doc
            .field_ranges(a.story)
            .into_iter()
            .filter(|f| f.start <= a && b <= Pos { off: f.end.off + OBJ.len_utf8(), ..f.end.clone() })
            .max_by_key(|f| f.depth)
            .map(|f| {
                let end = Pos { off: f.end.off + OBJ.len_utf8(), ..f.end.clone() };
                (f.instr, f.start, end)
            }),
    };
    if let Some((instr, from, to)) = field {
        let code = instr.split_whitespace().collect::<Vec<_>>().join(" ");
        if code.is_empty() {
            return None;
        }
        let rect = bounds(&layout.selection_rects(doc, &from, &to, page), page)?;
        let mut h = tip("field", rect, clip(&code, 200));
        h.field = code.split(' ').next().map(str::to_ascii_uppercase);
        return Some(h);
    }
    None
}
