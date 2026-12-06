// V8: where in its file a citation's locator points (`library.source.openAt`), so opening a
// cited work lands on the cited place. A page goes through the PDF's page labels, so "p. 4"
// finds the printed page 4; a chapter or section through the PDF outline, else the headings
// layout analysis or indexing found (a document's, an EPUB's); a figure or table through its
// caption; a paragraph through the analysed paragraphs. What isn't found opens at the start,
// with a note saying what wasn't.
use key_store::Store;
use lopdf::{Dictionary, Document, Object, ObjectId};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Heading {
    pub title: String,
    pub page: i64,
    pub top: f64,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Passage {
    pub page: i64,
    pub kind: Option<String>,
    pub top: f64,
    pub text: String,
}

/// What is known of a file's places.
#[derive(Clone, Debug, Default)]
pub struct Facts {
    /// The PDF's page labels, one per page (empty when it has none).
    pub labels: Vec<String>,
    pub page_count: Option<usize>,
    /// The PDF's outline, in order.
    pub outline: Vec<Heading>,
    /// Headings layout analysis or indexing found, in reading order.
    pub sections: Vec<Heading>,
    pub passages: Vec<Passage>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    /// Whether the locator was found; otherwise the target is the start of the file.
    pub found: bool,
    /// 0-based page.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page: Option<i64>,
    /// Where on the page (0..1).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub top: Option<f64>,
    /// The heading it is at (a document without pages opens there).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub heading: Option<String>,
    /// What wasn't found, said plainly.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

/// The locator's first number or label ("12–14" → "12", "3.2, 4" → "3.2", "iv" → "iv").
fn first_token(value: &str, dots: bool) -> String {
    value.trim().chars().take_while(|c| c.is_alphanumeric() || (dots && *c == '.')).collect::<String>().trim_end_matches('.').to_lowercase()
}

fn is_number(token: &str) -> bool {
    !token.is_empty() && token.split('.').all(|part| !part.is_empty() && part.chars().all(|c| c.is_ascii_digit()))
}

/// A heading's number, after any "Chapter", "Section", "Part" or "§" ("3.2 Methods" → "3.2").
fn heading_number(title: &str) -> String {
    let lower = title.trim().to_lowercase();
    let rest = ["chapter", "section", "part", "§"].iter().find_map(|w| lower.strip_prefix(w)).unwrap_or(&lower);
    first_token(rest.trim_start(), true)
}

fn not_found(label: &str, value: &str, why: &str) -> Target {
    Target { found: false, page: Some(0), note: Some(format!("Couldn’t find {label} {value}{why}: opened at the start.")), ..Default::default() }
}

fn at(page: i64, top: f64) -> Target {
    Target { found: true, page: Some(page), top: (top > 0.0).then_some(top), ..Default::default() }
}

/// Where `label` `value` is in a file with these facts.
pub fn resolve(facts: &Facts, label: &str, value: &str) -> Target {
    let label = label.trim().to_lowercase();
    let label = if label.is_empty() { "page".to_string() } else { label };
    let value = value.trim();
    match label.as_str() {
        "page" | "folio" => {
            let token = first_token(value, false);
            if let Some(index) = facts.labels.iter().position(|l| l.trim().to_lowercase() == token) {
                return at(index as i64, 0.0);
            }
            let Ok(n) = token.parse::<i64>() else { return not_found("page", value, "") };
            if n < 1 || facts.page_count.is_some_and(|count| n as usize > count) {
                return not_found("page", value, "");
            }
            let mut target = at(n - 1, 0.0);
            if !facts.labels.is_empty() {
                target.note = Some(format!("This PDF has no page labelled {token}: opened its page {n}."));
            }
            target
        }
        "chapter" | "section" | "part" => {
            let token = first_token(value, true);
            let lower = value.to_lowercase();
            let matches = |h: &&Heading| if is_number(&token) { heading_number(&h.title) == token } else { !lower.is_empty() && h.title.to_lowercase().contains(&lower) };
            match facts.outline.iter().find(matches).or_else(|| facts.sections.iter().find(matches)) {
                Some(h) => Target { heading: Some(h.title.clone()), ..at(h.page, h.top) },
                None => not_found(&label, value, ""),
            }
        }
        "figure" | "table" => {
            let token = first_token(value, true);
            let names: &[&str] = if label == "figure" { &["figure", "fig.", "fig"] } else { &["table", "tab."] };
            let captioned = |p: &Passage| {
                let text = p.text.trim_start().to_lowercase();
                names.iter().any(|name| text.strip_prefix(name).is_some_and(|rest| first_token(rest.trim_start(), true) == token))
            };
            let kinds = ["figure", "table", "caption"];
            let found = facts
                .passages
                .iter()
                .find(|p| p.kind.as_deref().is_some_and(|k| kinds.contains(&k)) && captioned(p))
                .or_else(|| facts.passages.iter().find(|p| captioned(p)));
            match found {
                Some(p) => at(p.page, p.top),
                None => not_found(&label, value, ""),
            }
        }
        "paragraph" => {
            let Ok(n) = first_token(value, false).parse::<usize>() else { return not_found("paragraph", value, "") };
            let typed = facts.passages.iter().any(|p| p.kind.is_some());
            let paragraphs = facts.passages.iter().filter(|p| !typed || p.kind.as_deref() == Some("paragraph"));
            match paragraphs.clone().nth(n.saturating_sub(1)).filter(|_| n >= 1) {
                Some(p) => at(p.page, p.top),
                None => not_found("paragraph", value, ""),
            }
        }
        other => not_found(other, value, " (Key can’t find that kind of place in a file yet)"),
    }
}

// ── The PDF's own facts: page labels and outline ────────────────────────────────

fn deref<'a>(doc: &'a Document, object: &'a Object) -> Option<&'a Object> {
    match object {
        Object::Reference(id) => doc.get_object(*id).ok(),
        other => Some(other),
    }
}

fn dict<'a>(doc: &'a Document, object: &'a Object) -> Option<&'a Dictionary> {
    deref(doc, object)?.as_dict().ok()
}

/// A PDF text string: UTF-16 with its byte order mark, else PDFDocEncoding (read as Latin-1).
fn text(bytes: &[u8]) -> String {
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let units: Vec<u16> = bytes[2..].chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect();
        return String::from_utf16_lossy(&units);
    }
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8_lossy(&bytes[3..]).into_owned();
    }
    bytes.iter().map(|&b| b as char).collect()
}

fn roman(mut n: usize) -> String {
    const DIGITS: [(usize, &str); 13] = [(1000, "m"), (900, "cm"), (500, "d"), (400, "cd"), (100, "c"), (90, "xc"), (50, "l"), (40, "xl"), (10, "x"), (9, "ix"), (5, "v"), (4, "iv"), (1, "i")];
    let mut out = String::new();
    for (value, digits) in DIGITS {
        while n >= value {
            out.push_str(digits);
            n -= value;
        }
    }
    out
}

fn letters(n: usize) -> String {
    let n = n.max(1);
    let letter = (b'a' + ((n - 1) % 26) as u8) as char;
    std::iter::repeat_n(letter, (n - 1) / 26 + 1).collect()
}

/// The printed label of each page (PDF 32000 §12.4.2); empty when the PDF has none.
pub fn page_labels(doc: &Document, page_count: usize) -> Vec<String> {
    let Some(root) = doc.catalog().ok().and_then(|c| c.get(b"PageLabels").ok()).and_then(|o| dict(doc, o)) else { return Vec::new() };
    let mut ranges = BTreeMap::<usize, (String, String, usize)>::new();
    let mut stack = vec![root];
    let mut seen = 0;
    while let Some(node) = stack.pop() {
        seen += 1;
        if seen > 10_000 {
            break;
        }
        if let Ok(nums) = node.get(b"Nums").and_then(Object::as_array) {
            for pair in nums.chunks_exact(2) {
                let (Ok(start), Some(label)) = (pair[0].as_i64(), dict(doc, &pair[1])) else { continue };
                let prefix = label.get(b"P").ok().and_then(|o| deref(doc, o)).and_then(|o| o.as_str().ok()).map(text).unwrap_or_default();
                let style = label.get(b"S").ok().and_then(|o| o.as_name().ok()).map(|n| String::from_utf8_lossy(n).into_owned()).unwrap_or_default();
                let first = label.get(b"St").ok().and_then(|o| o.as_i64().ok()).unwrap_or(1).max(1) as usize;
                ranges.insert(start.max(0) as usize, (prefix, style, first));
            }
        }
        if let Ok(kids) = node.get(b"Kids").and_then(Object::as_array) {
            stack.extend(kids.iter().filter_map(|k| dict(doc, k)));
        }
    }
    if ranges.is_empty() {
        return Vec::new();
    }
    (0..page_count)
        .map(|index| {
            let (start, (prefix, style, first)) = ranges.range(..=index).next_back().map(|(k, v)| (*k, v.clone())).unwrap_or((0, (String::new(), "D".into(), 1)));
            let n = first + (index - start);
            let number = match style.as_str() {
                "D" => n.to_string(),
                "r" => roman(n),
                "R" => roman(n).to_uppercase(),
                "a" => letters(n),
                "A" => letters(n).to_uppercase(),
                _ => String::new(),
            };
            format!("{prefix}{number}")
        })
        .collect()
}

/// A named destination, from the catalog's /Dests or its /Names /Dests tree.
fn named_dest<'a>(doc: &'a Document, name: &[u8]) -> Option<&'a Object> {
    let catalog = doc.catalog().ok()?;
    if let Some(found) = catalog.get(b"Dests").ok().and_then(|o| dict(doc, o)).and_then(|d| d.get(name).ok()) {
        return Some(found);
    }
    let mut stack = vec![catalog.get(b"Names").ok().and_then(|o| dict(doc, o))?.get(b"Dests").ok().and_then(|o| dict(doc, o))?];
    let mut seen = 0;
    while let Some(node) = stack.pop() {
        seen += 1;
        if seen > 10_000 {
            return None;
        }
        if let Ok(names) = node.get(b"Names").and_then(Object::as_array) {
            for pair in names.chunks_exact(2) {
                if pair[0].as_str().ok() == Some(name) {
                    return Some(&pair[1]);
                }
            }
        }
        if let Ok(kids) = node.get(b"Kids").and_then(Object::as_array) {
            stack.extend(kids.iter().filter_map(|k| dict(doc, k)));
        }
    }
    None
}

/// The page an outline item goes to.
fn dest_page(doc: &Document, pages: &HashMap<ObjectId, i64>, item: &Dictionary) -> Option<i64> {
    let mut dest = item.get(b"Dest").ok().or_else(|| {
        let action = dict(doc, item.get(b"A").ok()?)?;
        (action.get(b"S").ok()?.as_name().ok()? == b"GoTo").then(|| action.get(b"D").ok()).flatten()
    })?;
    for _ in 0..4 {
        let resolved = deref(doc, dest)?;
        match resolved {
            Object::Array(parts) => return parts.first()?.as_reference().ok().and_then(|id| pages.get(&id).copied()),
            Object::Name(name) | Object::String(name, _) => dest = named_dest(doc, name)?,
            Object::Dictionary(d) => dest = d.get(b"D").ok()?,
            _ => return None,
        }
    }
    None
}

/// The PDF's outline, in reading order.
pub fn outline(doc: &Document) -> Vec<Heading> {
    let pages: HashMap<ObjectId, i64> = doc.get_pages().into_iter().map(|(number, id)| (id, i64::from(number) - 1)).collect();
    let Some(first) = doc.catalog().ok().and_then(|c| c.get(b"Outlines").ok()).and_then(|o| dict(doc, o)).and_then(|o| o.get(b"First").ok()) else { return Vec::new() };
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let mut stack = vec![first];
    while let Some(object) = stack.pop() {
        if out.len() > 5_000 || matches!(object, Object::Reference(id) if !seen.insert(*id)) {
            continue;
        }
        let Some(item) = dict(doc, object) else { continue };
        if let Ok(next) = item.get(b"Next") {
            stack.push(next);
        }
        if let Ok(child) = item.get(b"First") {
            stack.push(child);
        }
        let title = item.get(b"Title").ok().and_then(|o| deref(doc, o)).and_then(|o| o.as_str().ok()).map(text).unwrap_or_default();
        if let (false, Some(page)) = (title.trim().is_empty(), dest_page(doc, &pages, item)) {
            out.push(Heading { title: title.split_whitespace().collect::<Vec<_>>().join(" "), page, top: 0.0 });
        }
    }
    out
}

/// Everything known of a source's places that `label` needs: the PDF is read only for pages,
/// chapters and sections.
pub fn facts(store: &Store, source_id: &str, file: Option<&Path>, label: &str) -> Result<Facts, String> {
    let mut facts = Facts::default();
    let label = label.trim().to_lowercase();
    let structural = matches!(label.as_str(), "" | "page" | "folio" | "chapter" | "section" | "part");
    if let Some(path) = file.filter(|p| structural && p.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf"))) {
        if let Ok(doc) = Document::load(path) {
            let count = doc.get_pages().len();
            facts.page_count = Some(count);
            facts.labels = page_labels(&doc, count);
            if label != "page" && label != "folio" && !label.is_empty() {
                facts.outline = outline(&doc);
            }
        }
    }
    if matches!(label.as_str(), "chapter" | "section" | "part") {
        facts.sections = store.sections(source_id).map_err(|e| e.to_string())?.into_iter().map(|s| Heading { title: s.title, page: s.page, top: s.top }).collect();
    }
    if matches!(label.as_str(), "figure" | "table" | "paragraph") {
        facts.passages = store
            .locator_passages(source_id)
            .map_err(|e| e.to_string())?
            .into_iter()
            .map(|(page, kind, top, text)| Passage { page, kind, top, text })
            .collect();
    }
    Ok(facts)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn heading(title: &str, page: i64) -> Heading {
        Heading { title: title.into(), page, top: 0.25 }
    }

    #[test]
    fn a_page_goes_through_the_printed_labels() {
        let facts = Facts { labels: ["i", "ii", "1", "2", "3", "4"].map(String::from).to_vec(), page_count: Some(6), ..Default::default() };
        assert_eq!(resolve(&facts, "page", "4"), at(5, 0.0));
        assert_eq!(resolve(&facts, "", "ii–iii"), at(1, 0.0));
        // No such label: the file's own page, said so.
        let six = Facts { labels: ["101", "102"].map(String::from).to_vec(), page_count: Some(2), ..Default::default() };
        assert_eq!(resolve(&six, "page", "2").page, Some(1));
        assert!(resolve(&six, "page", "2").note.is_some());
        assert!(!resolve(&six, "page", "9").found);
        assert_eq!(resolve(&Facts::default(), "page", "12–14"), at(11, 0.0));
    }

    #[test]
    fn chapters_and_sections_go_through_the_outline_then_the_headings() {
        let facts = Facts {
            outline: vec![heading("1 Introduction", 0), heading("3 Results", 6), heading("3.2 Effects", 8)],
            sections: vec![heading("Discussion", 11)],
            ..Default::default()
        };
        assert_eq!(resolve(&facts, "section", "3.2").page, Some(8));
        assert_eq!(resolve(&facts, "chapter", "3").heading.as_deref(), Some("3 Results"));
        assert_eq!(resolve(&facts, "section", "discussion").page, Some(11));
        let missing = resolve(&facts, "chapter", "7");
        assert!(!missing.found);
        assert_eq!(missing.page, Some(0));
        assert_eq!(heading_number("Chapter 12: Ends"), "12");
    }

    #[test]
    fn figures_tables_and_paragraphs_go_through_the_analysed_passages() {
        let passage = |page, kind: &str, text: &str| Passage { page, kind: Some(kind.into()), top: 0.5, text: text.into() };
        let facts = Facts {
            passages: vec![
                passage(1, "paragraph", "As shown in Figure 2, the effect…"),
                passage(2, "caption", "Figure 2. The effect over time"),
                passage(3, "paragraph", "Second paragraph"),
                passage(4, "table", "Table 1: Samples"),
            ],
            ..Default::default()
        };
        assert_eq!(resolve(&facts, "figure", "2").page, Some(2));
        assert_eq!(resolve(&facts, "table", "1").page, Some(4));
        assert_eq!(resolve(&facts, "paragraph", "2").page, Some(3));
        assert!(!resolve(&facts, "figure", "12").found);
        assert!(resolve(&facts, "verse", "3").note.unwrap().contains("verse 3"));
    }

    #[test]
    fn page_label_numbers_are_written_in_their_style() {
        assert_eq!(roman(14), "xiv");
        assert_eq!(letters(28), "bb");
    }
}
