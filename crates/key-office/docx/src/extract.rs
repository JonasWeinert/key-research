//! A document's text and heading structure for Key's search index (`key-docx-host --extract`),
//! and the heading anchors (`heading:<slug>`) Key's links use. One slug function serves both
//! the extraction and `query.outline`, so a link made from the index finds its heading in the
//! open document.

use std::collections::HashSet;

use serde_json::{Value, json};
use wordcraft_doc::para::OBJ;
use wordcraft_doc::{Document, Paragraph, StoryRef};

/// Longest slug, in characters.
const MAX_SLUG: usize = 64;

/// `Methods & Results` → `methods-results`: Unicode lower case, letters and digits kept, every
/// other run of characters one `-`, at most 64 characters; `section` when nothing is left.
pub fn slug(text: &str) -> String {
    let mut out = String::new();
    let mut dash = false;
    for c in text.chars().flat_map(char::to_lowercase) {
        if c.is_alphanumeric() {
            if dash && !out.is_empty() {
                out.push('-');
            }
            dash = false;
            out.push(c);
        } else {
            dash = true;
        }
    }
    let cut: String = out.chars().take(MAX_SLUG).collect();
    let cut = cut.trim_matches('-');
    if cut.is_empty() { "section".into() } else { cut.to_string() }
}

/// Hands out `heading:<slug>` anchors in document order; repeats get `-2`, `-3`, …
#[derive(Default)]
pub struct Anchors(HashSet<String>);

impl Anchors {
    pub fn next(&mut self, heading: &str) -> String {
        let base = format!("heading:{}", slug(heading));
        let mut anchor = base.clone();
        let mut n = 2;
        while !self.0.insert(anchor.clone()) {
            anchor = format!("{base}-{n}");
            n += 1;
        }
        anchor
    }
}

/// The heading a body paragraph is, if it is one: its outline level and text (`query.outline`'s
/// rule: an outline level, not a TOC style, some text).
pub fn heading_of(doc: &Document, p: &Paragraph) -> Option<(u8, String)> {
    let rp = doc.styles.resolve_para(&p.props);
    let level = rp.outline_level?;
    let text = p.plain_text().trim().to_string();
    if text.is_empty() || rp.style.starts_with("TOC") {
        return None;
    }
    Some((level, text))
}

/// A paragraph's text as it reads: fields as their results, tracked deletions left out.
pub fn shown_text(p: &Paragraph) -> String {
    if p.runs.is_empty() {
        return p.plain_text();
    }
    let mut out = String::with_capacity(p.text.len());
    let mut k = 0;
    for (range, props) in p.run_ranges() {
        let Some(t) = p.text.get(range) else { continue };
        let keep = props.del.is_none();
        for c in t.chars() {
            if c == OBJ {
                if keep && let Some(o) = p.objects.get(k) {
                    out.push_str(o.plain_text());
                }
                k += 1;
            } else if keep {
                out.push(c);
            }
        }
    }
    out
}

struct Section {
    anchor: String,
    heading: String,
    level: u8,
    paragraphs: Vec<String>,
}

/// The extraction's JSON (docs/key/host-protocol.md, `--extract`). `stem` is the file's name
/// without its extension, the title of last resort.
pub fn extract(doc: &Document, stem: &str) -> Value {
    let mut anchors = Anchors::default();
    let mut sections = vec![Section { anchor: String::new(), heading: String::new(), level: 0, paragraphs: Vec::new() }];
    // Each body paragraph's section (its index), for the bookmarks.
    let mut section_of: Vec<(wordcraft_doc::Path, usize)> = Vec::new();
    for path in doc.para_paths(StoryRef::Body) {
        let Some(p) = doc.para(StoryRef::Body, &path) else { continue };
        if let Some((level, heading)) = heading_of(doc, p) {
            // 1 for Heading 1 (the leading section is 0); `query.outline` counts from 0 as Word's
            // outline levels do.
            sections.push(Section { anchor: anchors.next(&heading), heading, level: level.saturating_add(1), paragraphs: Vec::new() });
        } else {
            let text = shown_text(p);
            let text = text.trim();
            if !text.is_empty()
                && let Some(s) = sections.last_mut()
            {
                s.paragraphs.push(text.to_string());
            }
        }
        section_of.push((path, sections.len() - 1));
    }
    let anchor_at = |path: &wordcraft_doc::Path| -> String {
        // The last paragraph at or before the bookmark's.
        let i = section_of.partition_point(|(p, _)| p <= path);
        i.checked_sub(1).and_then(|i| section_of.get(i)).and_then(|(_, s)| sections.get(*s)).map(|s| s.anchor.clone()).unwrap_or_default()
    };
    let bookmarks: Vec<Value> = doc
        .bookmarks()
        .into_iter()
        .filter(|(name, pos)| !name.starts_with('_') && pos.story == StoryRef::Body)
        .map(|(name, pos)| json!({"name": name, "anchor": anchor_at(&pos.path)}))
        .collect();
    let title = Some(doc.core.title.trim().to_string())
        .filter(|t| !t.is_empty())
        .or_else(|| sections.iter().find(|s| !s.heading.is_empty()).map(|s| s.heading.clone()))
        .unwrap_or_else(|| stem.to_string());
    let sections: Vec<Value> = sections
        .into_iter()
        .filter(|s| !s.anchor.is_empty() || !s.paragraphs.is_empty())
        .map(|s| json!({"anchor": s.anchor, "heading": s.heading, "level": s.level, "paragraphs": s.paragraphs}))
        .collect();
    json!({"version": 1, "title": title, "sections": sections, "bookmarks": bookmarks})
}

/// `key-docx-host --extract <path>`: the file read, then [`extract`]. Errors as `doc.open` gives
/// them (`PASSWORD_REQUIRED:` for an encrypted file).
pub fn extract_path(path: &std::path::Path) -> Result<Value, String> {
    let (doc, _) = wordcraft_engine::io::open_path_with(path, None).map_err(crate::host::open_error)?;
    let stem = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    Ok(extract(&doc, &stem))
}

/// Runs at a low priority: indexing is background work.
pub fn lower_priority() {
    #[cfg(unix)]
    let _ = rustix::process::setpriority_process(None, 10);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slugs_and_repeats() {
        assert_eq!(slug("Methods & Results"), "methods-results");
        assert_eq!(slug("  2.1 Über Größe! "), "2-1-über-größe");
        assert_eq!(slug("***"), "section");
        assert_eq!(slug(&"ab ".repeat(40)).chars().count(), 64);
        assert!(!slug(&"a ".repeat(40)).ends_with('-'));
        let mut a = Anchors::default();
        assert_eq!([a.next("Intro"), a.next("Intro"), a.next("intro!")], ["heading:intro", "heading:intro-2", "heading:intro-3"]);
    }
}
