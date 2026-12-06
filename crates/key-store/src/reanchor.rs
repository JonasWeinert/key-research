//! Re-anchoring by quote (roadmap F12): finds an annotation's quoted text, with the text before
//! and after it, in a PDF's PDFium page text, and anchors the annotation there again: its
//! `range` (PDFium character positions, as the PDF reader writes it) and its pdf-text anchor's
//! rectangles. Used when an annotation moves to another file of the same work (a review's
//! highlights carried to the library copy, `annotation.move`) or when a source's PDF is replaced.
//!
//! Text is compared case-folded, with whitespace runs as one space, soft hyphens dropped,
//! ligatures spelt out and typographic quotes and dashes as plain ones, so a quote taken from
//! one printing finds itself in another. An exact match wins, nearest the old page and best
//! agreeing with the prefix and suffix; failing that, a match of the quote's start and end with
//! about its length between them is taken and marked approximate.
//!
//! Pages come from the host's `pdf.text` seam (`open`, `page`, `close`): [`read_pdf`].

use serde_json::{Value as Json, json};

use crate::Result;

/// One page's characters in PDFium order: each one's text and rectangle (left, top, right,
/// bottom), as the `pdf.text` seam's `page` answers.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct PageChars {
    pub page: usize,
    pub chars: Vec<(String, Option<[f32; 4]>)>,
}

impl PageChars {
    /// A `pdf.text` `page` answer: `{page, chars: [{value, bounds: [l, t, r, b] | null}]}`.
    pub fn from_seam(value: &Json) -> Option<Self> {
        let page = value.get("page")?.as_u64()? as usize;
        let chars = value
            .get("chars")?
            .as_array()?
            .iter()
            .map(|c| {
                let text = c.get("value").and_then(Json::as_str).unwrap_or_default().to_string();
                let bounds = c.get("bounds").and_then(Json::as_array).and_then(|b| {
                    let n: Vec<f32> = b.iter().filter_map(|v| v.as_f64().map(|f| f as f32)).collect();
                    (n.len() == 4).then(|| [n[0], n[1], n[2], n[3]])
                });
                (text, bounds)
            })
            .collect();
        Some(Self { page, chars })
    }

    pub fn from_text(page: usize, text: &str) -> Self {
        Self { page, chars: text.chars().map(|c| (c.to_string(), None)).collect() }
    }
}

/// Reads a PDF's pages through the `pdf.text` seam (`call(method, args)`).
pub fn read_pdf(call: &dyn Fn(&str, &Json) -> std::result::Result<Json, String>, path: &str) -> Result<Vec<PageChars>> {
    let opened = call("open", &json!({ "path": path }))?;
    let id = opened.get("id").and_then(Json::as_str).ok_or("The PDF could not be opened")?.to_string();
    let count = opened.get("pages").and_then(Json::as_u64).unwrap_or(0) as usize;
    let mut pages = Vec::with_capacity(count);
    let mut failed = None;
    for page in 0..count {
        match call("page", &json!({ "id": id, "page": page })) {
            Ok(value) => pages.extend(PageChars::from_seam(&value)),
            Err(error) => {
                failed = Some(error);
                break;
            }
        }
    }
    let _ = call("close", &json!({ "id": id }));
    match failed {
        Some(error) => Err(error),
        None => Ok(pages),
    }
}

/// A PDF's pages with the text recognised in its scanned ones (key_store::ocr): a page where
/// PDFium found no text takes the recognised page's characters, so annotations anchor to the
/// same sequence the reader shows and search chunks. Pages with text of their own keep it.
pub fn with_ocr(mut pages: Vec<PageChars>, recognised: &[crate::ocr::OcrPage]) -> Vec<PageChars> {
    for ocr in recognised {
        match pages.iter_mut().find(|p| p.page == ocr.text.page) {
            Some(page) if !crate::ocr::has_text(page) => *page = ocr.text.clone(),
            Some(_) => {}
            None => pages.push(ocr.text.clone()),
        }
    }
    pages.sort_by_key(|p| p.page);
    pages
}

/// What to look for.
#[derive(Clone, Debug, Default)]
pub struct Quote {
    pub exact: String,
    pub prefix: String,
    pub suffix: String,
    /// The page it was on (zero-based), to prefer the nearest of several matches.
    pub page: Option<usize>,
}

/// Where a quote was found: inclusive PDFium character positions.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Found {
    pub start: (usize, usize),
    pub end: (usize, usize),
    pub exact: bool,
}

fn fold(c: char, out: &mut String) {
    match c {
        '\u{00AD}' => {}
        'ﬀ' => out.push_str("ff"),
        'ﬁ' => out.push_str("fi"),
        'ﬂ' => out.push_str("fl"),
        'ﬃ' => out.push_str("ffi"),
        'ﬄ' => out.push_str("ffl"),
        'ﬅ' | 'ﬆ' => out.push_str("st"),
        '‘' | '’' | '‚' | '′' => out.push('\''),
        '“' | '”' | '„' | '″' => out.push('"'),
        '‐' | '‑' | '‒' | '–' | '—' | '−' => out.push('-'),
        c if c.is_whitespace() || c.is_control() => out.push(' '),
        c => out.extend(c.to_lowercase()),
    }
}

/// Text folded for comparing, with one space for each whitespace run.
fn normalize(text: &str) -> String {
    let mut folded = String::new();
    for c in text.chars() {
        fold(c, &mut folded);
    }
    let mut out = String::with_capacity(folded.len());
    for c in folded.chars() {
        if c == ' ' && out.ends_with(' ') {
            continue;
        }
        out.push(c);
    }
    out
}

/// The pages' folded text, and for each of its characters the PDFium position it came from.
struct Folded {
    chars: Vec<char>,
    origin: Vec<(usize, usize)>,
}

fn fold_pages(pages: &[PageChars]) -> Folded {
    let mut chars = Vec::new();
    let mut origin = Vec::new();
    let mut buffer = String::new();
    for page in pages {
        // Pages meet with a space.
        if chars.last().is_some_and(|c| *c != ' ') {
            chars.push(' ');
            origin.push((page.page, 0));
        }
        for (index, (value, _)) in page.chars.iter().enumerate() {
            buffer.clear();
            for c in value.chars() {
                fold(c, &mut buffer);
            }
            for c in buffer.chars() {
                if c == ' ' && (chars.is_empty() || chars.last() == Some(&' ')) {
                    continue;
                }
                chars.push(c);
                origin.push((page.page, index));
            }
        }
    }
    Folded { chars, origin }
}

fn occurrences(haystack: &[char], needle: &[char]) -> Vec<usize> {
    if needle.is_empty() || needle.len() > haystack.len() {
        return Vec::new();
    }
    let first = needle[0];
    (0..=haystack.len() - needle.len()).filter(|&i| haystack[i] == first && haystack[i..i + needle.len()] == *needle).collect()
}

/// How many characters of `context` agree with the text next to a match.
fn agreement(text: &[char], at: usize, context: &[char], before: bool) -> usize {
    if before {
        context.iter().rev().zip(text[..at].iter().rev()).take_while(|(a, b)| a == b).count()
    } else {
        context.iter().zip(text[at..].iter()).take_while(|(a, b)| a == b).count()
    }
}

/// Finds a quote in the pages.
pub fn find(pages: &[PageChars], quote: &Quote) -> Option<Found> {
    let needle: Vec<char> = normalize(&quote.exact).trim().chars().collect();
    if needle.is_empty() {
        return None;
    }
    let text = fold_pages(pages);
    let prefix: Vec<char> = normalize(&quote.prefix).chars().collect();
    let suffix: Vec<char> = normalize(&quote.suffix).chars().collect();
    let score = |start: usize, end: usize| -> f64 {
        let context = agreement(&text.chars, start, &prefix, true).min(64) + agreement(&text.chars, end + 1, &suffix, false).min(64);
        let distance = quote.page.map_or(0.0, |p| (text.origin[start].0 as f64 - p as f64).abs());
        context as f64 * 2.0 - distance
    };
    let best = |candidates: Vec<(usize, usize)>| candidates.into_iter().max_by(|a, b| score(a.0, a.1).total_cmp(&score(b.0, b.1)).then(b.0.cmp(&a.0)));
    let found = |(start, end): (usize, usize), exact: bool| Found { start: text.origin[start], end: text.origin[end], exact };

    let exact: Vec<(usize, usize)> = occurrences(&text.chars, &needle).into_iter().map(|s| (s, s + needle.len() - 1)).collect();
    if let Some(hit) = best(exact) {
        return Some(found(hit, true));
    }
    // The quote's start and end, about its length apart (a word changed, a line broke differently).
    if needle.len() < 24 {
        return None;
    }
    let edge = (needle.len() / 4).clamp(12, 32);
    let (head, tail) = (&needle[..edge], &needle[needle.len() - edge..]);
    let (shortest, longest) = (needle.len() * 3 / 4, needle.len() * 5 / 4 + 8);
    let tails = occurrences(&text.chars, tail);
    let mut candidates = Vec::new();
    for start in occurrences(&text.chars, head) {
        for &t in &tails {
            let end = t + edge - 1;
            let length = end + 1 - start;
            if t >= start && length >= shortest && length <= longest {
                candidates.push((start, end));
            }
        }
    }
    best(candidates).map(|hit| found(hit, false))
}

/// Text around a range, folded: `n` characters before and after (to anchor again later).
pub fn context(pages: &[PageChars], found: &Found, n: usize) -> (String, String) {
    let text = fold_pages(pages);
    let Some(start) = text.origin.iter().position(|o| *o == found.start) else { return Default::default() };
    let Some(end) = text.origin.iter().rposition(|o| *o == found.end) else { return Default::default() };
    let before: String = text.chars[start.saturating_sub(n)..start].iter().collect();
    let after: String = text.chars[(end + 1).min(text.chars.len())..(end + 1 + n).min(text.chars.len())].iter().collect();
    (before, after)
}

/// The rectangles of a range on each page, one per line.
pub fn bounds(pages: &[PageChars], found: &Found) -> Vec<(usize, Vec<[f32; 4]>)> {
    let mut out = Vec::new();
    for page in pages.iter().filter(|p| p.page >= found.start.0 && p.page <= found.end.0) {
        let from = if page.page == found.start.0 { found.start.1 } else { 0 };
        let to = if page.page == found.end.0 { found.end.1 } else { page.chars.len().saturating_sub(1) };
        let mut lines: Vec<[f32; 4]> = Vec::new();
        for (_, rect) in page.chars.iter().take(to + 1).skip(from) {
            let Some(r) = rect.filter(|r| r.iter().all(|v| v.is_finite()) && r[2] > r[0] && r[3] > r[1]) else { continue };
            match lines.last_mut() {
                // Same line: the rectangles overlap by at least half the smaller height.
                Some(line) if (line[3].min(r[3]) - line[1].max(r[1])) >= (line[3] - line[1]).min(r[3] - r[1]) * 0.5 && r[0] >= line[0] - 1.0 => {
                    *line = [line[0].min(r[0]), line[1].min(r[1]), line[2].max(r[2]), line[3].max(r[3])];
                }
                _ => lines.push(r),
            }
        }
        if !lines.is_empty() {
            out.push((page.page, lines));
        }
    }
    out
}

/// An annotation's payload anchored again in these pages: its `range` and pdf-text anchor
/// (with the quote's prefix and suffix kept for next time), `None` when its quote is not there.
/// An approximate match is marked `anchor.approximate`.
pub fn reanchor(payload: &Json, pages: &[PageChars]) -> Option<Json> {
    let anchor = payload.get("anchor");
    let exact = anchor.and_then(|a| a.get("quote")).and_then(Json::as_str).or_else(|| payload.get("text").and_then(Json::as_str))?;
    let field = |name: &str| anchor.and_then(|a| a.get(name)).and_then(Json::as_str).unwrap_or_default().to_string();
    let page = anchor
        .and_then(|a| a["pages"].get(0)?["page"].as_u64())
        .or_else(|| payload.get("range").and_then(|r| r["start"]["page"].as_u64()))
        .map(|p| p as usize);
    let quote = Quote { exact: exact.to_string(), prefix: field("prefix"), suffix: field("suffix"), page };
    let found = find(pages, &quote)?;
    let (prefix, suffix) = context(pages, &found, 32);
    let rects: Vec<Json> = bounds(pages, &found)
        .into_iter()
        .map(|(page, lines)| json!({ "page": page, "bounds": lines.iter().map(|r| json!({ "left": r[0], "top": r[1], "right": r[2], "bottom": r[3] })).collect::<Vec<_>>() }))
        .collect();
    let mut out = payload.clone();
    let object = out.as_object_mut()?;
    object.insert("range".into(), json!({ "start": { "page": found.start.0, "index": found.start.1 }, "end": { "page": found.end.0, "index": found.end.1 } }));
    let mut anchor = json!({ "kind": "pdf-text", "version": 1, "pages": rects, "quote": exact, "prefix": prefix, "suffix": suffix });
    if !found.exact {
        anchor["approximate"] = json!(true);
    }
    object.insert("anchor".into(), anchor);
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pages(texts: &[&str]) -> Vec<PageChars> {
        texts
            .iter()
            .enumerate()
            .map(|(p, t)| PageChars { page: p, chars: t.chars().enumerate().map(|(i, c)| (c.to_string(), Some([i as f32, 10.0, i as f32 + 1.0, 20.0]))).collect() })
            .collect()
    }

    #[test]
    fn a_highlight_anchors_to_the_text_recognised_in_a_scanned_page() {
        // PDFium finds nothing on the scanned page 1; OCR read it (Japanese and Russian).
        let pdfium = vec![PageChars { page: 0, chars: pages(&["Printed text."])[0].chars.clone() }, PageChars { page: 1, chars: vec![(" ".into(), None)] }];
        let ocr = crate::ocr::OcrPage { engine: "vision".into(), languages: vec![], text: PageChars { page: 1, chars: pages(&["", "睡眠は記憶を固める。 Сон укрепляет память."])[1].chars.clone() } };
        let merged = with_ocr(pdfium, &[ocr]);
        assert_eq!((merged.len(), merged[0].chars.len()), (2, 13), "the page with text keeps its own");
        let payload = json!({ "id": "h", "text": "Сон укрепляет", "anchor": { "kind": "pdf-text", "quote": "Сон укрепляет", "pages": [{ "page": 1 }] } });
        let moved = reanchor(&payload, &merged).expect("anchors in the recognised text");
        assert_eq!(moved["range"], json!({ "start": { "page": 1, "index": 11 }, "end": { "page": 1, "index": 23 } }));
        assert_eq!(moved["anchor"]["pages"][0]["page"], 1);
        assert_eq!(moved["anchor"]["pages"][0]["bounds"][0]["left"], 11.0);
        assert!(reanchor(&json!({ "text": "記憶を固める" }), &merged).is_some());
    }

    #[test]
    fn finds_a_quote_by_its_text_context_and_page() {
        let doc = pages(&["The model is trained. The model is tested on held-out data.", "Results: the model is tested again."]);
        let q = |exact: &str, prefix: &str, suffix: &str, page: Option<usize>| find(&doc, &Quote { exact: exact.into(), prefix: prefix.into(), suffix: suffix.into(), page });
        // Case, whitespace and a typographic dash fold away.
        let hit = q("THE  MODEL is tested on held‐out", "", "", None).unwrap();
        assert_eq!((hit.start, hit.end, hit.exact), ((0, 22), (0, 52), true));
        // Several matches: the prefix and suffix choose, then the nearest page.
        assert_eq!(q("the model is tested", "results: ", "", None).unwrap().start, (1, 9));
        assert_eq!(q("the model is tested", "", " on held", None).unwrap().start, (0, 22));
        assert_eq!(q("the model is tested", "", " again", None).unwrap().start, (1, 9));
        assert_eq!(q("the model is tested", "", "", Some(1)).unwrap().start, (1, 9));
        // Across a page break.
        let across = q("held-out data. Results:", "", "", None).unwrap();
        assert_eq!((across.start, across.end), ((0, 45), (1, 7)));
        assert!(q("not in this document", "", "", None).is_none());
    }

    #[test]
    fn a_changed_word_still_anchors_approximately_and_payloads_take_range_and_rects() {
        let doc = pages(&["Preface.", "We show that sparse attention scales linearly with the length of the input sequence here."]);
        let hit = find(&doc, &Quote { exact: "We show that sparse attention grows linearly with the length of the input sequence".into(), ..Default::default() }).unwrap();
        assert!(!hit.exact);
        assert_eq!((hit.start, hit.end), ((1, 0), (1, 82)));

        let payload = json!({"id":"a","text":"sparse attention scales","color":"blue","range":{"start":{"page":5,"index":0},"end":{"page":5,"index":3}},"comment":"kept"});
        let moved = reanchor(&payload, &doc).unwrap();
        assert_eq!(moved["range"], json!({"start":{"page":1,"index":13},"end":{"page":1,"index":35}}));
        assert_eq!(moved["anchor"]["kind"], "pdf-text");
        assert_eq!(moved["anchor"]["pages"][0]["page"], 1);
        assert_eq!(moved["anchor"]["pages"][0]["bounds"], json!([{"left":13.0,"top":10.0,"right":36.0,"bottom":20.0}]));
        assert_eq!((moved["anchor"]["prefix"].as_str(), moved["anchor"]["suffix"].as_str()), (Some("preface. we show that "), Some(" linearly with the length of the")));
        assert_eq!((moved["comment"].as_str(), moved["color"].as_str()), (Some("kept"), Some("blue")));
        assert!(reanchor(&json!({"id":"b","text":"absent words entirely"}), &doc).is_none());
    }

    #[test]
    fn reads_pages_through_the_pdf_text_seam() {
        let call = |method: &str, args: &Json| -> std::result::Result<Json, String> {
            match method {
                "open" => Ok(json!({"id": "x", "pages": 2})),
                "page" => Ok(json!({"page": args["page"], "chars": [{"value": "a", "bounds": [0, 0, 1, 1]}, {"value": "b", "bounds": null}]})),
                "close" => Ok(Json::Null),
                _ => Err("no".into()),
            }
        };
        let pages = read_pdf(&call, "/x.pdf").unwrap();
        assert_eq!(pages.len(), 2);
        assert_eq!(pages[1].chars, vec![("a".to_string(), Some([0.0, 0.0, 1.0, 1.0])), ("b".to_string(), None)]);
    }
}
