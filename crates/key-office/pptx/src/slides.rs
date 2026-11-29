//! Slides as Key sees them: each has a stable key for links (`key://source/<id>#slide:<key>`, the
//! search index's `slide:<key>` anchors), kept in the slide's `KEY_SLIDE` tag
//! (`p:custDataLst`, round-tripped by DeckCraft's PPTX reader and writer). A slide without one
//! gets the slide id its file gives it (`p:sldId/@id`, in decimal: PowerPoint keeps those as
//! slides move; DeckCraft's reader doesn't keep them and its writer numbers slides afresh, so the
//! host reads them from the package itself), so the index (which reads decks it never opened for
//! editing) and the editor agree. A slide with no file id (made in Key) gets `s<engine id>`; a
//! copied slide that carries another slide's key gets a new one.

use std::collections::HashSet;
use std::sync::Arc;

use deckcraft_engine::model::{Presentation, Slide};
use serde_json::{Value, json};

use crate::protocol::{SectionInfo, SlideInfo};

/// The slide tag holding Key's link key.
pub const KEY_SLIDE: &str = "KEY_SLIDE";

/// The key a slide's links use: its `KEY_SLIDE` tag, else its PPTX slide id.
pub fn key_of(s: &Slide) -> String {
    s.tags.iter().find(|(k, _)| k == KEY_SLIDE).map(|(_, v)| v.clone()).filter(|v| !v.is_empty()).unwrap_or_else(|| format!("s{}", s.id.0))
}

/// The slide ids a PPTX package lists (`p:sldIdLst`), in order; none for other files.
pub fn file_slide_ids(bytes: &[u8]) -> Option<Vec<u32>> {
    use std::io::Read;
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).ok()?;
    let mut xml = String::new();
    let f = zip.by_name("ppt/presentation.xml").ok()?;
    if f.size() > 16 << 20 {
        return None;
    }
    f.take(16 << 20).read_to_string(&mut xml).ok()?;
    let list = xml.split("sldIdLst").nth(1)?;
    let ids = list
        .split('<')
        .filter(|t| t.split_whitespace().next().is_some_and(|n| n == "sldId" || n.ends_with(":sldId")))
        .map(|t| {
            let at = t.find(" id=\"").or_else(|| t.find("\tid=\""))? + 5;
            t[at..].split('"').next()?.parse::<u32>().ok()
        })
        .collect::<Option<Vec<u32>>>()?;
    Some(ids)
}

/// Slides without a key take the ids their file lists, when the deck has as many slides as the
/// file lists (a slide that couldn't be read would shift them).
pub fn adopt_file_ids(p: &mut Presentation, bytes: &[u8]) {
    let Some(ids) = file_slide_ids(bytes).filter(|ids| ids.len() == p.slides.len()) else { return };
    for (slide, id) in p.slides.iter_mut().zip(ids) {
        if !slide.tags.iter().any(|(k, v)| k == KEY_SLIDE && !v.is_empty()) {
            Arc::make_mut(slide).tags.push((KEY_SLIDE.into(), id.to_string()));
        }
    }
}

/// Whether a slide lacks a key or shares another's ([`ensure_keys`] would change the deck).
pub fn needs_keys(p: &Presentation) -> bool {
    let mut seen: HashSet<&str> = HashSet::new();
    p.slides.iter().any(|s| match s.tags.iter().find(|(k, _)| k == KEY_SLIDE).map(|(_, v)| v.as_str()).filter(|v| !v.is_empty()) {
        Some(k) => !seen.insert(k),
        None => true,
    })
}

/// Every slide carries a `KEY_SLIDE` tag, each a different one. Touches only the slides that
/// needed one; true when any did.
pub fn ensure_keys(p: &mut Presentation) -> bool {
    let mut seen: HashSet<String> = HashSet::new();
    // Keys slides hold now, so a new one never takes a later slide's.
    let held: HashSet<String> = p.slides.iter().filter_map(|s| s.tags.iter().find(|(k, _)| k == KEY_SLIDE).map(|(_, v)| v.clone())).collect();
    let mut changed = false;
    for slide in &mut p.slides {
        let own = slide.tags.iter().find(|(k, _)| k == KEY_SLIDE).map(|(_, v)| v.clone()).filter(|v| !v.is_empty());
        if let Some(k) = &own
            && seen.insert(k.clone())
        {
            continue;
        }
        let base = format!("s{}", slide.id.0);
        let mut key = base.clone();
        let mut n = 1;
        while seen.contains(&key) || held.contains(&key) {
            n += 1;
            key = format!("{base}-{n}");
        }
        seen.insert(key.clone());
        let s = Arc::make_mut(slide);
        s.tags.retain(|(k, _)| k != KEY_SLIDE);
        s.tags.push((KEY_SLIDE.into(), key));
        changed = true;
    }
    changed
}

fn layout_name(p: &Presentation, s: &Slide) -> String {
    p.masters.iter().find_map(|m| m.layout(s.layout)).map(|l| l.name.clone()).unwrap_or_default()
}

/// The section each slide is in (by index into `p.sections`).
fn section_of(p: &Presentation) -> Vec<Option<usize>> {
    p.slides.iter().map(|s| p.sections.iter().position(|sec| sec.slides.contains(&s.id))).collect()
}

/// The slides as the rail lists them; `revs` are the slides' picture revisions (thumbnails).
pub fn list(p: &Presentation, revs: &[u64]) -> Vec<SlideInfo> {
    let sections = section_of(p);
    p.slides
        .iter()
        .enumerate()
        .map(|(i, s)| SlideInfo {
            id: u64::from(s.id.0),
            key: key_of(s),
            index: i,
            title: s.title().trim().to_string(),
            layout: layout_name(p, s),
            hidden: s.hidden,
            section: sections.get(i).copied().flatten(),
            thumb_rev: revs.get(i).copied().unwrap_or(0),
            has_notes: !s.notes_text().trim().is_empty(),
            has_transition: s.transition.is_some(),
            has_animations: !s.animations.is_empty(),
            has_comments: !s.comments.is_empty(),
        })
        .collect()
}

pub fn sections(p: &Presentation) -> Vec<SectionInfo> {
    let of = section_of(p);
    p.sections
        .iter()
        .enumerate()
        .map(|(k, sec)| {
            let first = of.iter().position(|s| *s == Some(k));
            let count = of.iter().filter(|s| **s == Some(k)).count();
            // An empty section starts where the next section's first slide is.
            let start =
                first.unwrap_or_else(|| (k + 1..p.sections.len()).find_map(|n| of.iter().position(|s| *s == Some(n))).unwrap_or(p.slides.len()));
            SectionInfo { name: sec.name.clone(), start, count }
        })
        .collect()
}

/// Masters and their layouts (Home › New Slide's gallery, Layout, Slide Master view).
pub fn masters(p: &Presentation) -> Value {
    json!(
        p.masters
            .iter()
            .enumerate()
            .map(|(m, master)| json!({
                "index": m,
                "id": master.id.0,
                "name": master.name,
                "theme": master.theme.name,
                "layouts": master.layouts.iter().enumerate().map(|(l, lay)| json!({
                    "index": l,
                    "id": lay.id.0,
                    "name": lay.name,
                    "kind": serde_json::to_value(lay.kind).unwrap_or(Value::Null),
                    "used": p.slides.iter().filter(|s| s.layout == lay.id).count(),
                })).collect::<Vec<_>>(),
            }))
            .collect::<Vec<_>>()
    )
}

/// The slide an anchor names: `slide:<key>`, a key alone, or (old links) `{number}` from 1.
pub fn resolve(p: &Presentation, a: &Value) -> Option<usize> {
    if let Some(n) = a.get("number").and_then(Value::as_u64) {
        return (n >= 1 && (n as usize) <= p.slides.len()).then(|| n as usize - 1);
    }
    if let Some(id) = a.get("id").and_then(Value::as_u64) {
        return p.slides.iter().position(|s| u64::from(s.id.0) == id);
    }
    let anchor = a.get("anchor").or_else(|| a.get("key")).and_then(Value::as_str)?;
    let key = anchor.strip_prefix("slide:").unwrap_or(anchor);
    p.slides.iter().position(|s| key_of(s) == key)
}

/// The slide a host slide command acts on: `index`, `id`, `key`/`anchor`, else the current one.
pub fn target_index(p: &Presentation, a: &Value, current: usize) -> Option<usize> {
    if let Some(i) = a.get("index").and_then(Value::as_u64) {
        return ((i as usize) < p.slides.len()).then_some(i as usize);
    }
    if a.get("id").is_some() || a.get("key").is_some() || a.get("anchor").is_some() || a.get("number").is_some() {
        return resolve(p, a);
    }
    (current < p.slides.len()).then_some(current)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn deck(ids: &[u32]) -> Presentation {
        let slides = ids.iter().map(|id| Arc::new(Slide { id: deckcraft_engine::model::SlideId(*id), ..Default::default() })).collect();
        Presentation { slides, ..Default::default() }
    }

    #[test]
    fn slides_get_keys_from_their_ids_and_copies_get_new_ones() {
        let mut p = deck(&[256, 257]);
        assert!(ensure_keys(&mut p));
        assert_eq!(p.slides.iter().map(|s| key_of(s)).collect::<Vec<_>>(), ["s256", "s257"]);
        assert!(!ensure_keys(&mut p), "already keyed");
        // A duplicate carries its original's tag: it gets a key of its own, the original keeps its.
        let mut copy = (*p.slides[0]).clone();
        copy.id = deckcraft_engine::model::SlideId(300);
        p.slides.insert(1, Arc::new(copy));
        let before = p.slides[0].clone();
        assert!(ensure_keys(&mut p));
        assert!(Arc::ptr_eq(&before, &p.slides[0]), "the original isn't touched");
        assert_eq!(p.slides.iter().map(|s| key_of(s)).collect::<Vec<_>>(), ["s256", "s300", "s257"]);
        assert_eq!(resolve(&p, &json!({"anchor": "slide:s300"})), Some(1));
        assert_eq!(resolve(&p, &json!({"number": 3})), Some(2));
    }
}
