//! A deck's text for Key's search index (`key-office-host --extract`, `query.text`): one section
//! per slide, anchored `slide:<key>` (the slide's link key, [`crate::slides`]), its title as the
//! heading, body text in reading order (groups, tables and SmartArt included), speaker notes and
//! alternative text apart.

use deckcraft_engine::model::{Presentation, Shape, ShapeKind, TextBody};
use serde_json::{Value, json};

#[derive(Default)]
struct SlideText {
    title: String,
    paragraphs: Vec<String>,
    alt: Vec<String>,
}

fn push_body(body: &TextBody, out: &mut Vec<String>) {
    for p in &body.paragraphs {
        let t = p.text().replace('\u{b}', " ");
        let t = t.trim();
        if !t.is_empty() {
            out.push(t.to_string());
        }
    }
}

fn walk(shapes: &[Shape], out: &mut SlideText) {
    for sh in shapes {
        let alt = [sh.title.trim(), sh.descr.trim()].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(": ");
        if !alt.is_empty() && !sh.decorative {
            out.alt.push(alt);
        }
        if let Some(t) = &sh.text {
            let is_title = sh.ph.as_ref().is_some_and(|ph| ph.kind.is_title());
            if is_title && out.title.is_empty() {
                let mut lines = Vec::new();
                push_body(t, &mut lines);
                out.title = lines.join(" ");
            } else {
                push_body(t, &mut out.paragraphs);
            }
        }
        match &sh.kind {
            ShapeKind::Group { children, .. } => walk(children, out),
            ShapeKind::Table(table) => {
                for row in &table.rows {
                    for cell in &row.cells {
                        push_body(&cell.text, &mut out.paragraphs);
                    }
                }
            }
            _ => {}
        }
    }
}

/// Every slide's text and notes in reading order, one section per slide.
pub fn slide_text(p: &Presentation) -> Value {
    let mut sections = vec![];
    for (i, s) in p.slides.iter().enumerate() {
        let mut t = SlideText::default();
        walk(&s.shapes, &mut t);
        let mut notes = Vec::new();
        push_body(&s.notes, &mut notes);
        let mut sec = json!({
            "anchor": format!("slide:{}", crate::slides::key_of(s)),
            "number": i + 1,
            "heading": t.title,
            "level": 1,
            "paragraphs": t.paragraphs,
            "notes": notes,
            "hidden": s.hidden,
        });
        if !t.alt.is_empty() {
            sec["altText"] = json!(t.alt);
        }
        sections.push(sec);
    }
    // As DOCX's: the title property, else the first slide's title (`extract` falls back to the
    // file's stem).
    let first = sections.iter().find_map(|s| s["heading"].as_str().filter(|h| !h.is_empty()).map(str::to_string));
    let title = Some(p.props.title.trim().to_string()).filter(|t| !t.is_empty()).or(first).unwrap_or_default();
    json!({"version": 1, "title": title, "sections": sections})
}

/// What a new deck would be called: its title property, else its first slide's title, else its
/// first text (at most 60 characters, cut at a word); none while it has none.
pub fn name_hint(p: &Presentation) -> Option<String> {
    let first_text = || {
        p.slides.iter().find_map(|s| {
            let mut t = SlideText::default();
            walk(&s.shapes, &mut t);
            Some(t.title).filter(|x| !x.is_empty()).or_else(|| t.paragraphs.into_iter().next())
        })
    };
    let raw = Some(p.props.title.trim().to_string()).filter(|t| !t.is_empty()).or_else(first_text)?;
    let raw: String = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if raw.chars().count() <= 60 {
        return Some(raw);
    }
    let cut: String = raw.chars().take(60).collect();
    let at_word = cut.rfind(' ').filter(|i| *i > 20).map_or(cut.as_str(), |i| &cut[..i]);
    Some(at_word.trim_end_matches([',', ';', ':', '-', ' ']).to_string())
}

/// `--extract`: slide text and notes, no session, no renderer.
pub fn extract(path: &std::path::Path) -> Result<Value, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let mut pres = deckcraft_engine::cmd::file::open_presentation(&path.to_string_lossy(), &bytes).map_err(|e| e.to_string())?;
    crate::slides::adopt_file_ids(&mut pres, &bytes);
    let mut v = slide_text(&pres);
    if v["title"].as_str().is_none_or(str::is_empty) {
        v["title"] = json!(path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default());
    }
    Ok(v)
}
