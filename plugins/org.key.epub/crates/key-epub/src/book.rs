// A book read for Key: its chapters in spine order, sanitised; its table of contents with each
// entry's place on the book's page; one page of HTML with every chapter as a section (what the
// reader shows, and what reading mode reflows); its text by section for search; and anchors
// (quote and EPUB CFI) for places in it. Offsets are UTF-16 units into the page's text, as the
// reader's text index counts them.
use crate::archive::Archive;
use crate::cfi;
use crate::opf::{self, Metadata, Package};
use crate::sanitize::{self, Context};
use crate::xml::{self, Element, Node};
use base64::Engine as _;
use serde::Serialize;
use serde_json::{Value as Json, json};
use std::collections::HashMap;
use std::io::{Read, Seek};
use std::path::Path;

/// The largest book file Key opens.
pub const MAX_BOOK_BYTES: u64 = 1024 * 1024 * 1024;
/// The most chapters read from one book.
pub const MAX_CHAPTERS: usize = 5_000;
/// The largest picture inlined, and all of a book's pictures together.
const MAX_PICTURE_BYTES: usize = 12 * 1024 * 1024;
const MAX_PICTURES_BYTES: usize = 160 * 1024 * 1024;
/// Context kept either side of a quote.
const CONTEXT: usize = 32;

#[derive(Clone, Debug)]
pub struct Chapter {
    pub idref: String,
    pub path: String,
    pub title: Option<String>,
    pub lang: Option<String>,
    /// The sanitised body content.
    pub nodes: Vec<Node>,
    /// Where its text starts in the page's text, and how long it is.
    pub start: usize,
    pub length: usize,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TocEntry {
    pub title: String,
    pub depth: usize,
    pub chapter: usize,
    /// The element id on the book's page (`c3`, `c3-intro`).
    pub target: String,
    /// Where it is in the page's text.
    pub offset: usize,
}

#[derive(Clone, Debug)]
pub struct Book {
    pub metadata: Metadata,
    pub chapters: Vec<Chapter>,
    pub toc: Vec<TocEntry>,
    text: Vec<u16>,
}

fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

fn sniff_image(bytes: &[u8]) -> Option<&'static str> {
    match bytes {
        [0x89, b'P', b'N', b'G', ..] => Some("image/png"),
        [0xFF, 0xD8, 0xFF, ..] => Some("image/jpeg"),
        [b'G', b'I', b'F', b'8', ..] => Some("image/gif"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("image/webp"),
        _ => {
            let head = String::from_utf8_lossy(&bytes[..bytes.len().min(512)]).to_ascii_lowercase();
            head.contains("<svg").then_some("image/svg+xml")
        }
    }
}

impl Book {
    pub fn open(path: &Path) -> Result<Book, String> {
        let file = std::fs::File::open(path).map_err(|e| format!("The book cannot be opened: {e}"))?;
        let size = file.metadata().map_err(|e| e.to_string())?.len();
        if size > MAX_BOOK_BYTES {
            return Err("This book is too large to open".into());
        }
        Book::read(std::io::BufReader::new(file))
    }

    pub fn from_bytes(bytes: Vec<u8>) -> Result<Book, String> {
        Book::read(std::io::Cursor::new(bytes))
    }

    pub fn read<R: Read + Seek>(reader: R) -> Result<Book, String> {
        let mut zip = Archive::new(reader)?;
        let package = opf::read(&mut zip)?;
        Book::assemble(&mut zip, package)
    }

    fn assemble<R: Read + Seek>(zip: &mut Archive<R>, package: Package) -> Result<Book, String> {
        let spine: Vec<(String, String, String)> = package
            .spine
            .iter()
            .take(MAX_CHAPTERS)
            .map(|s| match package.item(&s.idref) {
                Some(item) => (s.idref.clone(), item.path.clone(), item.media_type.clone()),
                None => (s.idref.clone(), String::new(), String::new()),
            })
            .collect();
        let chapter_of: HashMap<String, usize> = spine.iter().enumerate().filter(|(_, s)| !s.1.is_empty()).map(|(i, s)| (s.1.clone(), i)).rev().collect();
        let mut pictures: HashMap<String, Option<String>> = HashMap::new();
        let mut inlined = 0usize;
        let mut chapters = Vec::with_capacity(spine.len());
        let mut start = 0;
        for (n, (idref, path, media_type)) in spine.iter().enumerate() {
            let readable = !path.is_empty() && (media_type.is_empty() || media_type.contains("html") || media_type.contains("xml"));
            let document = if readable { zip.text(path).ok().map(|t| xml::parse_document(&t)) } else { None };
            let body = document.as_ref().and_then(|d| d.find("body"));
            let lang = document.as_ref().and_then(|d| d.find("html")).and_then(|h| h.attr("lang").or(h.attr("xml:lang"))).map(str::to_string);
            let nodes = match body {
                Some(body) => {
                    let mut picture = |name: &str| -> Option<String> {
                        if let Some(found) = pictures.get(name) {
                            return found.clone();
                        }
                        let declared = package.item_at(name).map(|i| i.media_type.clone()).filter(|m| m.starts_with("image/"));
                        let found = zip.read(name).ok().filter(|b| b.len() <= MAX_PICTURE_BYTES && inlined + b.len() <= MAX_PICTURES_BYTES).and_then(|bytes| {
                            let mime = sniff_image(&bytes).map(str::to_string).or(declared)?;
                            inlined += bytes.len();
                            Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(&bytes)))
                        });
                        pictures.insert(name.to_string(), found.clone());
                        found
                    };
                    let mut cx = Context { chapter: n, path, chapters: &chapter_of, picture: &mut picture };
                    sanitize::sanitize_body(body, &mut cx)
                }
                None => Vec::new(),
            };
            let mut text = String::new();
            sanitize::text_of(&nodes, &mut text);
            let length = utf16_len(&text);
            let title = first_heading(&nodes);
            chapters.push(Chapter { idref: idref.clone(), path: path.clone(), title, lang, nodes, start, length });
            start += length;
        }
        let mut text = Vec::with_capacity(start);
        for chapter in &chapters {
            let mut t = String::new();
            sanitize::text_of(&chapter.nodes, &mut t);
            text.extend(t.encode_utf16());
        }
        let mut book = Book { metadata: package.metadata.clone(), chapters, toc: Vec::new(), text };
        for point in &package.toc {
            let Some(&chapter) = chapter_of.get(&point.path) else { continue };
            let target = sanitize::chapter_id(chapter, point.fragment.as_deref());
            let within = point.fragment.as_ref().and_then(|_| offset_of_id(&book.chapters[chapter].nodes, &target)).unwrap_or(0);
            book.toc.push(TocEntry { title: point.title.clone(), depth: point.depth, chapter, target, offset: book.chapters[chapter].start + within });
        }
        // A chapter's title: its table of contents entry, else its first heading.
        let Book { chapters, toc, .. } = &mut book;
        for (n, chapter) in chapters.iter_mut().enumerate() {
            if let Some(entry) = toc.iter().filter(|e| e.chapter == n).min_by_key(|e| e.offset) {
                chapter.title = Some(entry.title.clone());
            }
        }
        if book.metadata.title.is_empty() {
            book.metadata.title = book.chapters.iter().find_map(|c| c.title.clone()).unwrap_or_default();
        }
        Ok(book)
    }

    /// The page's text (what the reader's text index of the page counts).
    pub fn text(&self) -> String {
        String::from_utf16_lossy(&self.text)
    }

    pub fn text_units(&self) -> &[u16] {
        &self.text
    }

    /// The page's text length and checksum (FNV-1a over UTF-16 units, as web_reflow's).
    pub fn fingerprint(&self) -> (usize, u32) {
        let mut h: u32 = 0x811c_9dc5;
        for &u in &self.text {
            h ^= u as u32;
            h = h.wrapping_mul(16_777_619);
        }
        (self.text.len(), h)
    }

    /// The book as one page: each chapter a section, in spine order. Its text has no other
    /// characters than the chapters' (no white space between the sections).
    pub fn html(&self) -> String {
        let mut out = String::with_capacity(self.text.len() * 2 + 1024);
        let lang = self.metadata.language.clone().or_else(|| self.chapters.iter().find_map(|c| c.lang.clone())).unwrap_or_default();
        out.push_str("<!doctype html><html");
        if !lang.is_empty() {
            out.push_str(" lang=\"");
            out.push_str(&lang.replace(['"', '<', '>', '&'], ""));
            out.push('"');
        }
        out.push_str("><head><meta charset=\"utf-8\"><title>");
        let mut title = String::new();
        sanitize::to_html(&[Node::Text(self.metadata.title.clone())], &mut title);
        out.push_str(&title);
        out.push_str("</title><style>");
        out.push_str(PAGE_STYLE);
        out.push_str("</style></head><body><article class=\"key-book\">");
        for (n, chapter) in self.chapters.iter().enumerate() {
            let mut attrs = vec![("id".to_string(), format!("c{n}")), ("class".to_string(), "key-chapter".to_string()), ("data-epub-idref".to_string(), chapter.idref.clone())];
            if let Some(lang) = &chapter.lang {
                attrs.push(("lang".into(), lang.clone()));
            }
            sanitize::element_html(&Element { name: "section".into(), attrs, children: chapter.nodes.clone() }, &mut out);
        }
        out.push_str("</article></body></html>");
        out
    }

    /// The chapter a page offset is in (the next one at a boundary when `forward`).
    pub fn chapter_at(&self, offset: usize, forward: bool) -> Option<usize> {
        if self.chapters.is_empty() {
            return None;
        }
        let found = self.chapters.iter().position(|c| offset >= c.start && (offset < c.start + c.length || (!forward && offset == c.start + c.length)));
        // An empty chapter, or the very end: the last chapter that starts at or before it.
        found.or_else(|| self.chapters.iter().rposition(|c| c.start <= offset))
    }

    /// The EPUB CFI of `start..end` (page offsets); a range across chapters ends with the first.
    pub fn cfi(&self, start: usize, end: usize) -> Option<String> {
        let (start, end) = (start.min(self.text.len()), end.min(self.text.len()).max(start.min(self.text.len())));
        let n = self.chapter_at(start, true)?;
        let chapter = &self.chapters[n];
        let local_start = start - chapter.start;
        let local_end = end.min(chapter.start + chapter.length) - chapter.start;
        let a = cfi::point_at(&chapter.nodes, local_start, true);
        let b = if local_end == local_start { a.clone() } else { cfi::point_at(&chapter.nodes, local_end, false) };
        Some(cfi::write(n, &chapter.idref, &a, &b))
    }

    /// Where an EPUB CFI is on the page: `start..end`; `None` when its place is not in this book.
    pub fn resolve(&self, cfi: &str) -> Option<(usize, usize)> {
        let parsed = cfi::parse(cfi)?;
        let n = match &parsed.idref {
            Some(idref) if self.chapters.get(parsed.spine).is_none_or(|c| &c.idref != idref) => self.chapters.iter().position(|c| &c.idref == idref)?,
            _ => parsed.spine,
        };
        let chapter = self.chapters.get(n)?;
        let a = cfi::offset_of(&chapter.nodes, &parsed.start)?;
        let b = cfi::offset_of(&chapter.nodes, &parsed.end)?;
        Some((chapter.start + a.min(b), chapter.start + a.max(b)))
    }

    /// The anchor a highlight of `start..end` keeps: its EPUB CFI, the quote with its context
    /// (also as the web reader's selectors, so the reader places it as it places a saved page's).
    pub fn anchor(&self, start: usize, end: usize) -> Option<Json> {
        let len = self.text.len();
        let (start, end) = (start.min(len), end.min(len));
        if end <= start {
            return None;
        }
        let slice = |a: usize, b: usize| String::from_utf16_lossy(&self.text[a..b]);
        let quote = slice(start, end);
        if quote.trim().is_empty() {
            return None;
        }
        let prefix = slice(start.saturating_sub(CONTEXT), start);
        let suffix = slice(end, (end + CONTEXT).min(len));
        let cfi = self.cfi(start, end)?;
        let chapter = self.chapter_at(start, true)?;
        Some(json!({
            "kind": "epub-cfi",
            "version": 1,
            "cfi": cfi,
            "chapter": chapter,
            "quote": quote,
            "prefix": prefix,
            "suffix": suffix,
            "selectors": [
                { "type": "TextQuoteSelector", "exact": quote, "prefix": prefix, "suffix": suffix },
                { "type": "TextPositionSelector", "start": start, "end": end },
            ],
        }))
    }

    /// Where an anchor is on the page: by its CFI when the text there is still its quote, else as
    /// the web reader finds a quote (position, then quote and context, then spacing ignored).
    pub fn locate(&self, anchor: &Json, fallback: &str) -> Option<(usize, usize)> {
        let quote: Vec<u16> = anchor["quote"].as_str().unwrap_or(fallback).encode_utf16().collect();
        if let Some((a, b)) = anchor["cfi"].as_str().and_then(|c| self.resolve(c)) {
            if quote.is_empty() || self.text.get(a..b) == Some(&quote[..]) {
                return Some((a, b));
            }
        }
        key_reflow::web_reflow::anchor_range(&self.text, &web_anchor(anchor), fallback)
    }

    /// The book's text by section (key-index `DocumentText`), for search: each chapter, split at
    /// its headings; a section's anchor is `heading:<the element id on the page>`.
    pub fn document_text(&self) -> Json {
        let mut sections: Vec<Json> = Vec::new();
        for (n, chapter) in self.chapters.iter().enumerate() {
            let mut walk = Sections { sections: vec![Section { anchor: format!("heading:c{n}"), heading: chapter.title.clone().unwrap_or_default(), level: 1, paragraphs: Vec::new() }], buffer: String::new(), chapter: n };
            walk.nodes(&chapter.nodes);
            walk.flush();
            for s in walk.sections {
                if s.paragraphs.is_empty() && s.heading.is_empty() {
                    continue;
                }
                sections.push(json!({ "anchor": s.anchor, "heading": s.heading, "level": s.level, "paragraphs": s.paragraphs }));
            }
        }
        json!({ "title": self.metadata.title, "sections": sections })
    }
}

/// An EPUB anchor as the web reader's (its selectors, or its quote and context).
pub fn web_anchor(anchor: &Json) -> Json {
    let mut web = json!({ "kind": "web", "version": 1, "selectors": anchor["selectors"].clone() });
    if !web["selectors"].is_array() {
        web["selectors"] = json!([{ "type": "TextQuoteSelector", "exact": anchor["quote"], "prefix": anchor["prefix"].as_str().unwrap_or(""), "suffix": anchor["suffix"].as_str().unwrap_or("") }]);
    }
    web
}

/// A book's page style: the text set for reading, pictures within the column. Document content:
/// the same in both themes.
const PAGE_STYLE: &str = "html{background:#fff;color:#1d1d1f}body{margin:0;padding:40px 28px 120px;font:18px/1.62 'Iowan Old Style',Georgia,serif}\
article.key-book{max-width:38em;margin:0 auto}section.key-chapter+section.key-chapter{border-top:1px solid #e2e2e2;margin-top:3em;padding-top:2.4em}\
img{max-width:100%;height:auto}pre{white-space:pre-wrap}h1,h2,h3,h4{line-height:1.25}a{color:#0b6e69}table{border-collapse:collapse}td,th{padding:2px 6px;vertical-align:top}\
[data-epub-type~=footnote],[data-epub-type~=endnote]{font-size:.88em}";

fn first_heading(nodes: &[Node]) -> Option<String> {
    for node in nodes {
        if let Node::Element(e) = node {
            if matches!(e.name.as_str(), "h1" | "h2" | "h3") {
                let text = e.text().split_whitespace().collect::<Vec<_>>().join(" ");
                if !text.is_empty() {
                    return Some(text);
                }
            }
            if let Some(found) = first_heading(&e.children) {
                return Some(found);
            }
        }
    }
    None
}

/// The text offset in `nodes` where the element with `id` starts.
pub fn offset_of_id(nodes: &[Node], id: &str) -> Option<usize> {
    fn walk(nodes: &[Node], id: &str, pos: &mut usize) -> bool {
        for node in nodes {
            match node {
                Node::Text(t) => *pos += utf16_len(t),
                Node::Element(e) => {
                    if e.attr("id") == Some(id) || walk(&e.children, id, pos) {
                        return true;
                    }
                }
            }
        }
        false
    }
    let mut pos = 0;
    walk(nodes, id, &mut pos).then_some(pos)
}

struct Section {
    anchor: String,
    heading: String,
    level: u32,
    paragraphs: Vec<String>,
}

struct Sections {
    sections: Vec<Section>,
    buffer: String,
    chapter: usize,
}

const BLOCKS: &[&str] = &[
    "p", "div", "section", "article", "aside", "header", "footer", "nav", "main", "figure", "figcaption", "blockquote", "pre", "ul", "ol", "li", "dl", "dt", "dd", "table", "thead",
    "tbody", "tfoot", "tr", "th", "td", "caption", "hr", "br", "address", "details", "summary", "center",
];

impl Sections {
    fn flush(&mut self) {
        let text = self.buffer.split_whitespace().collect::<Vec<_>>().join(" ");
        self.buffer.clear();
        if !text.is_empty() {
            self.sections.last_mut().expect("a section").paragraphs.push(text);
        }
    }

    fn nodes(&mut self, nodes: &[Node]) {
        for node in nodes {
            match node {
                Node::Text(t) => self.buffer.push_str(t),
                Node::Element(e) => {
                    let name = e.name.as_str();
                    if let Some(level) = name.strip_prefix('h').and_then(|l| l.parse::<u32>().ok()).filter(|l| (1..=6).contains(l)) {
                        self.flush();
                        let heading = e.text().split_whitespace().collect::<Vec<_>>().join(" ");
                        if heading.is_empty() {
                            continue;
                        }
                        let anchor = format!("heading:{}", e.attr("id").map(str::to_string).unwrap_or_else(|| format!("c{}", self.chapter)));
                        // The chapter's first heading names its first section.
                        let first = self.sections.len() == 1 && self.sections[0].paragraphs.is_empty();
                        if first {
                            self.sections[0].heading = heading;
                            self.sections[0].level = level;
                            if e.attr("id").is_some() {
                                self.sections[0].anchor = anchor;
                            }
                        } else {
                            self.sections.push(Section { anchor, heading, level, paragraphs: Vec::new() });
                        }
                        continue;
                    }
                    let block = BLOCKS.contains(&name);
                    if block {
                        self.flush();
                    }
                    self.nodes(&e.children);
                    if block {
                        self.flush();
                    } else if name == "img" {
                        if let Some(alt) = e.attr("alt").filter(|a| !a.trim().is_empty()) {
                            self.buffer.push(' ');
                            self.buffer.push_str(alt);
                            self.buffer.push(' ');
                        }
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pictures_are_recognised_by_their_bytes() {
        assert_eq!(sniff_image(b"\x89PNG\r\n\x1a\n"), Some("image/png"));
        assert_eq!(sniff_image(b"<?xml version='1.0'?><svg xmlns='x'/>"), Some("image/svg+xml"));
        assert_eq!(sniff_image(b"<html><script>"), None);
    }
}
