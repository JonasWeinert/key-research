//! Key citations in DOCX. A Key citation is a hyperlink with the address Key's notes use
//! (`key://source/<id>?cite=<items>`, see Key's `note-editor/citations.ts`), its text the
//! formatted citation. Zotero, Mendeley, EndNote, Citavi and Word citation fields are listed (with
//! their items and embedded CSL-JSON where the field carries them) and can be converted. The
//! bibliography is a block of paragraphs between the bookmark `_Key_Bibliography`'s ends; Key's
//! document citation data (style, locale, CSL-JSON) is a custom XML part.

use std::sync::Arc;

use serde_json::{Value, json};
use wordcraft_doc::edit::Fragment;
use wordcraft_doc::para::{NoteKind, OBJ};
use wordcraft_doc::{Block, CharProps, Document, InlineObject, Paragraph, PartKind, Pos, StoryRef};
use wordcraft_engine::{Selection, Session};

use crate::doc::DocEntry;
use crate::protocol::{BibliographyEntry, CiteItemRef, DocCitation, PageRect};
use key_office_kit::cite::Piece;
use crate::render::Snapshots;

pub const BIB_BOOKMARK: &str = "_Key_Bibliography";
pub const BIB_STYLE: &str = "Bibliography";
/// The custom XML part holding Key's citation data.
pub const DATA_PART: &str = "customXml/keyCitations.xml";
pub const DATA_NS: &str = "urn:key:citations:1";
pub(crate) const EMBEDDED_PARTS: &str = "wordcraft:embedded.parts";
pub(crate) const CUSTOM_XML_ROOTS: &str = "wordcraft:customXml.roots";
const CUSTOM_XML_REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml";
/// Most citations listed (no real document comes near it).
const MAX_CITATIONS: usize = 50_000;

pub use key_office_kit::cite::{CiteIds, is_key_link, items_of_href};

/// A citation as found in the document.
#[derive(Clone, Debug)]
pub struct Found {
    pub id: String,
    pub kind: &'static str,
    pub(crate) key: String,
    pub href: Option<String>,
    pub text: String,
    pub(crate) items: Option<Vec<CiteItemRef>>,
    pub(crate) embedded: Option<Vec<Value>>,
    pub note: u32,
    /// The whole citation: the link's text, or a field from its start marker to after its end.
    pub whole: (Pos, Pos),
    /// Its text (a field's result).
    pub text_range: (Pos, Pos),
    /// A simple field (one object holding its result).
    pub(crate) simple: bool,
    /// Zotero's bookmarks mode: the bookmark holding the citation (its code is in the document
    /// properties `<name>_1`, `<name>_2`…).
    pub(crate) bref: Option<String>,
    /// A Key citation's links, one per work (one for the older form), and what reading them back
    /// said: its group, the older form, links to rewrite (works deleted, split or edited by hand).
    pub hrefs: Vec<String>,
    pub group: Option<String>,
    pub legacy: bool,
    pub repair: bool,
}

// ── Reading ──────────────────────────────────────────────────────────────────

/// Every story: the body, then the parts (headers, notes, text boxes…).
pub fn stories(doc: &Document) -> Vec<StoryRef> {
    std::iter::once(StoryRef::Body).chain(doc.parts.keys().map(|id| StoryRef::Part(*id))).collect()
}

/// Every simple field's position and instruction, story by story.
pub fn all_fields(doc: &Document) -> Vec<(Pos, String)> {
    let mut out = Vec::new();
    for story in stories(doc) {
        for path in doc.para_paths(story) {
            let Some(p) = doc.para(story, &path) else { continue };
            for (off, o) in p.objects_with_offsets() {
                if let InlineObject::Field { instr, .. } = o {
                    out.push((Pos { story, path: path.clone(), off }, instr.clone()));
                }
            }
        }
    }
    for story in stories(doc) {
        for r in doc.field_ranges(story) {
            out.push((r.start, r.instr));
        }
    }
    out
}

/// The field kind of a citation field code, and whether it is a citation (not a bibliography).
pub(crate) fn field_kind(instr: &str) -> Option<&'static str> {
    let t = instr.trim_start();
    let up = t.to_ascii_uppercase();
    let word = up.split_whitespace().next().unwrap_or("");
    if word == "CITATION" {
        return Some("word");
    }
    if word != "ADDIN" {
        return None;
    }
    let rest = up[5..].trim_start();
    if rest.starts_with("ZOTERO_ITEM") {
        Some("zotero")
    } else if rest.starts_with("CSL_CITATION") || rest.starts_with("MENDELEY CITATION") || rest.starts_with("MENDELEY_CITATION") {
        Some("mendeley")
    } else if rest.starts_with("EN.CITE") && !rest.starts_with("EN.CITE.DATA") {
        Some("endnote")
    } else if rest.starts_with("CITAVIPLACEHOLDER") || rest.starts_with("CITAVI.PLACEHOLDER") {
        Some("citavi")
    } else if crate::managers::other_manager(t).is_some() {
        Some("other")
    } else {
        None
    }
}

/// The JSON object in a field code (from its first `{` to the last `}` that parses).
pub(crate) fn json_in(instr: &str) -> Option<Value> {
    let start = instr.find('{')?;
    let body = &instr[start..];
    let mut end = body.len();
    while let Some(i) = body[..end].rfind('}') {
        if let Ok(v) = serde_json::from_str::<Value>(&body[..=i]) {
            return Some(v);
        }
        end = i;
    }
    None
}

fn s_of(v: Option<&Value>) -> Option<String> {
    match v? {
        Value::String(s) => Some(s.clone()).filter(|s| !s.is_empty()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// Items and embedded CSL-JSON of a Zotero or Mendeley field.
pub(crate) fn csl_items(v: &Value) -> (Vec<CiteItemRef>, Vec<Value>) {
    let mut items = Vec::new();
    let mut embedded = Vec::new();
    for it in v.get("citationItems").and_then(Value::as_array).into_iter().flatten() {
        let uri = it
            .get("uris")
            .and_then(Value::as_array)
            .and_then(|u| u.first())
            .and_then(Value::as_str)
            .map(str::to_string)
            .or_else(|| s_of(it.get("uri")));
        let id = uri.or_else(|| s_of(it.get("id"))).or_else(|| it.get("itemData").and_then(|d| s_of(d.get("id")))).unwrap_or_default();
        items.push(CiteItemRef {
            id,
            locator: s_of(it.get("locator")),
            label: s_of(it.get("label")),
            prefix: s_of(it.get("prefix")),
            suffix: s_of(it.get("suffix")),
            suppress_author: it.get("suppress-author").and_then(Value::as_bool).filter(|b| *b),
            author_only: it.get("author-only").and_then(Value::as_bool).filter(|b| *b),
            narrative: None,
        });
        if let Some(d) = it.get("itemData") {
            embedded.push(d.clone());
        }
    }
    (items, embedded)
}

fn xml_tag<'a>(xml: &'a str, tag: &str) -> Option<&'a str> {
    let open = format!("<{tag}>");
    let start = xml.find(&open)? + open.len();
    let end = xml[start..].find(&format!("</{tag}>"))? + start;
    Some(&xml[start..end])
}

fn strip_tags(s: &str) -> String {
    let mut out = String::new();
    let mut inside = false;
    for c in s.chars() {
        match c {
            '<' => inside = true,
            '>' => inside = false,
            c if !inside => out.push(c),
            _ => {}
        }
    }
    out.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").trim().to_string()
}

/// Items of an EndNote field (`<EndNote><Cite>…`): record numbers, and a CSL-ish item each.
pub(crate) fn endnote_items(instr: &str) -> (Vec<CiteItemRef>, Vec<Value>) {
    let mut items = Vec::new();
    let mut embedded = Vec::new();
    for cite in instr.split("<Cite").skip(1) {
        let cite = cite.split("</Cite>").next().unwrap_or(cite);
        // A citation Key wrote has no record number until EndNote links it to its library.
        let Some(rec) = xml_tag(cite, "RecNum")
            .map(strip_tags)
            .or_else(|| xml_tag(cite, "title").map(|t| format!("key-{}", crate::roundtrip::hash(&strip_tags(t)))))
        else {
            continue;
        };
        let id = format!("endnote:{rec}");
        items.push(CiteItemRef {
            id: id.clone(),
            locator: xml_tag(cite, "Pages").map(strip_tags).filter(|s| !s.is_empty()),
            prefix: xml_tag(cite, "Prefix").map(strip_tags).filter(|s| !s.is_empty()),
            suffix: xml_tag(cite, "Suffix").map(strip_tags).filter(|s| !s.is_empty()),
            ..Default::default()
        });
        let mut d = json!({"id": id});
        if let Some(t) = xml_tag(cite, "title").map(strip_tags) {
            d["title"] = json!(t);
        }
        let authors: Vec<Value> =
            cite.split("<author>").skip(1).filter_map(|a| a.split("</author>").next()).map(|a| json!({"literal": strip_tags(a)})).collect();
        if !authors.is_empty() {
            d["author"] = json!(authors);
        }
        if let Some(y) = xml_tag(cite, "Year").map(strip_tags).and_then(|y| y.parse::<i64>().ok()) {
            d["issued"] = json!({"date-parts": [[y]]});
        }
        if let Some(t) = xml_tag(cite, "secondary-title").map(strip_tags) {
            d["container-title"] = json!(t);
        }
        // Identifiers and the rest of the record (EndNote's XML export names).
        for (k, tag) in
            [("volume", "volume"), ("issue", "number"), ("page", "pages"), ("publisher", "publisher"), ("publisher-place", "pub-location")]
        {
            if let Some(v) = xml_tag(cite, tag).map(strip_tags).filter(|v| !v.is_empty()) {
                d[k] = json!(v);
            }
        }
        if let Some(doi) = xml_tag(cite, "electronic-resource-num").map(strip_tags).and_then(|v| doi_in(&v)) {
            d["DOI"] = json!(doi);
        }
        if let Some(v) = xml_tag(cite, "isbn").map(strip_tags).filter(|v| !v.is_empty()) {
            // EndNote keeps ISBNs and ISSNs in one field.
            let key = if v.chars().filter(char::is_ascii_alphanumeric).count() == 8 { "ISSN" } else { "ISBN" };
            d[key] = json!(v);
        }
        // PubMed's id: the accession number of a record from PubMed (NLM).
        let from_pubmed = ["remote-database-provider", "remote-database-name"]
            .iter()
            .filter_map(|t| xml_tag(cite, t).map(strip_tags))
            .any(|v| v.contains("NLM") || v.to_ascii_lowercase().contains("pubmed") || v.to_ascii_lowercase().contains("medline"));
        if let Some(v) =
            xml_tag(cite, "accession-num").map(strip_tags).filter(|v| from_pubmed && !v.is_empty() && v.chars().all(|c| c.is_ascii_digit()))
        {
            d["PMID"] = json!(v);
        }
        if let Some(u) = xml_tag(cite, "url").map(strip_tags).filter(|v| !v.is_empty()) {
            // A DOI link is the DOI too.
            if d.get("DOI").is_none()
                && u.to_ascii_lowercase().contains("doi.org/")
                && let Some(doi) = doi_in(&u)
            {
                d["DOI"] = json!(doi);
            }
            d["URL"] = json!(u);
        }
        embedded.push(d);
    }
    (items, embedded)
}

/// A DOI in a field that may hold one among other text (`10.…`, without a `doi:` or URL prefix).
fn doi_in(s: &str) -> Option<String> {
    let i = s.find("10.")?;
    let doi: String = s[i..].chars().take_while(|c| !c.is_whitespace() && *c != ';' && *c != ',').collect();
    doi.contains('/').then_some(doi)
}

/// Items of a Word `CITATION Tag \l 1033 \p 4 \m Other` field, with the document's sources.
pub(crate) fn word_items(doc: &Document, instr: &str) -> (Vec<CiteItemRef>, Vec<Value>) {
    let words: Vec<&str> = instr.split_whitespace().collect();
    let mut tags = Vec::new();
    let mut locator = None;
    let mut i = 1;
    if let Some(t) = words.get(1).filter(|t| !t.starts_with('\\')) {
        tags.push(t.trim_matches('"').to_string());
        i = 2;
    }
    while i < words.len() {
        match words[i].to_ascii_lowercase().as_str() {
            "\\m" => {
                if let Some(t) = words.get(i + 1) {
                    tags.push(t.trim_matches('"').to_string());
                }
                i += 1;
            }
            "\\p" => {
                locator = words.get(i + 1).map(|t| t.trim_matches('"').to_string());
                i += 1;
            }
            "\\l" | "\\f" | "\\s" | "\\v" => i += 1,
            _ => {}
        }
        i += 1;
    }
    let mut items = Vec::new();
    let mut embedded = Vec::new();
    for (k, tag) in tags.iter().enumerate() {
        items.push(CiteItemRef { id: format!("word:{tag}"), locator: if k == 0 { locator.clone() } else { None }, ..Default::default() });
        if let Some(src) = doc.sources.iter().find(|s| s.tag == *tag) {
            let mut d = json!({"id": format!("word:{tag}"), "title": src.title});
            let authors: Vec<Value> = src.author.split(';').map(str::trim).filter(|a| !a.is_empty()).map(|a| json!({"literal": a})).collect();
            if !authors.is_empty() {
                d["author"] = json!(authors);
            } else if !src.corporate.is_empty() {
                d["author"] = json!([{"literal": src.corporate}]);
            }
            if let Ok(y) = src.year.trim().parse::<i64>() {
                d["issued"] = json!({"date-parts": [[y]]});
            }
            for (k, v) in [
                ("container-title", &src.journal),
                ("publisher", &src.publisher),
                ("publisher-place", &src.city),
                ("volume", &src.volume),
                ("issue", &src.issue),
                ("page", &src.pages),
                ("URL", &src.url),
                ("DOI", &src.doi),
            ] {
                if !v.is_empty() {
                    d[k] = json!(v);
                }
            }
            d["type"] = json!(match src.kind.as_str() {
                "JournalArticle" | "ArticleInAPeriodical" => "article-journal",
                "Book" => "book",
                "BookSection" => "chapter",
                "ConferenceProceedings" => "paper-conference",
                "Report" => "report",
                "InternetSite" | "DocumentFromInternetSite" => "webpage",
                _ => "document",
            });
            embedded.push(d);
        }
    }
    (items, embedded)
}

pub(crate) fn plain_between(doc: &Document, a: &Pos, b: &Pos) -> String {
    let mut out = String::new();
    if a.story != b.story {
        return out;
    }
    for path in doc.paths_between(a, b) {
        let Some(p) = doc.para(a.story, &path) else { continue };
        let from = if path == a.path { a.off } else { 0 };
        let to = if path == b.path { b.off } else { p.text.len() };
        if from.min(to) <= to && to <= p.text.len() {
            if !out.is_empty() {
                out.push('\n');
            }
            // The text as shown: tracked deletions left out.
            for (range, props) in p.run_ranges() {
                if props.del.is_some() {
                    continue;
                }
                let (a, b) = (range.start.max(from.min(to)), range.end.min(to));
                if let Some(t) = p.text.get(a..b).filter(|_| a < b) {
                    out.extend(t.chars().filter(|c| *c != OBJ));
                }
            }
        }
    }
    out
}

/// One paragraph's Key citation links, `(start, end, href)` by run: Key's own test of the address
/// (`is_key_link`: `key://source/…` and the public reference page's links, docs/citation-links.md).
fn key_links(para: &Paragraph) -> Vec<(usize, usize, String)> {
    let mut out: Vec<(usize, usize, String)> = Vec::new();
    let mut off = 0usize;
    for run in &para.runs {
        if let Some(l) = run.props.link.as_deref().filter(|l| is_key_link(l)) {
            match out.last_mut() {
                Some(last) if last.1 == off && last.2 == l => last.1 = off + run.len,
                _ => out.push((off, off + run.len, l.to_string())),
            }
        }
        off += run.len;
    }
    for l in &mut out {
        l.1 = l.1.min(para.text.len());
    }
    out
}

/// Key citations in `story`: each paragraph's links read back as citations, adjacent links of one
/// group (one link per work) one citation.
fn citation_spans(doc: &Document, story: StoryRef) -> Vec<(Pos, Pos, key_office_kit::cite::LinkGroup)> {
    let mut out = Vec::new();
    for path in doc.para_paths(story) {
        let Some(para) = doc.para(story, &path) else { continue };
        let links = key_links(para);
        if links.is_empty() {
            continue;
        }
        for g in key_office_kit::cite::link_groups(&para.text, &links) {
            out.push((Pos::new(story, path.clone(), g.start), Pos::new(story, path.clone(), g.end), g));
        }
    }
    out
}

/// The citations of one story, in order, each with its position.
fn story_citations(doc: &Document, story: StoryRef, note: u32) -> Vec<Found> {
    let mut out: Vec<Found> = Vec::new();
    for (a, b, g) in citation_spans(doc, story) {
        let Some(p) = doc.para(story, &a.path) else { continue };
        let href = g.hrefs[0].clone();
        out.push(Found {
            id: String::new(),
            kind: "key",
            key: href.clone(),
            items: Some(key_office_kit::cite::group_items(&g.group)),
            href: Some(href),
            text: p.text.get(a.off..b.off).unwrap_or("").chars().filter(|c| *c != OBJ).collect(),
            embedded: None,
            note,
            whole: (a.clone(), b.clone()),
            text_range: (a, b),
            simple: false,
            bref: None,
            hrefs: g.hrefs,
            group: g.group.group,
            legacy: g.group.legacy,
            repair: g.group.repair,
        });
    }
    let obj = OBJ.len_utf8();
    let fields = doc.field_ranges(story);
    for r in &fields {
        let Some(kind) = field_kind(&r.instr) else { continue };
        // EndNote's data field nested inside its citation field is the citation's, not one more.
        if fields.iter().any(|o| o.depth < r.depth && o.start < r.start && o.end > r.end && field_kind(&o.instr).is_some()) {
            continue;
        }
        let content = Pos { off: r.start.off + obj, ..r.start.clone() };
        let after = Pos { off: r.end.off + obj, ..r.end.clone() };
        let whole = wrapping_control(doc, &r.start, &after, "CitaviPlaceholder").unwrap_or((r.start.clone(), after));
        let (items, embedded) =
            parse_items(doc, kind, &r.instr, fields.iter().filter(|o| o.start > r.start && o.end < r.end).map(|o| o.instr.as_str()));
        out.push(Found {
            id: String::new(),
            kind,
            key: r.instr.clone(),
            href: None,
            text: plain_between(doc, &content, &r.end),
            items,
            embedded,
            note,
            whole,
            text_range: (content, r.end.clone()),
            simple: false,
            bref: None,
            hrefs: Vec::new(),
            group: None,
            legacy: false,
            repair: false,
        });
    }
    for path in doc.para_paths(story) {
        let Some(p) = doc.para(story, &path) else { continue };
        for (off, o) in p.objects_with_offsets() {
            let InlineObject::Field { instr, result, .. } = o else { continue };
            let Some(kind) = field_kind(instr) else { continue };
            let at = Pos { story, path: path.clone(), off };
            let after = Pos { off: off + obj, ..at.clone() };
            let (items, embedded) = parse_items(doc, kind, instr, std::iter::empty());
            out.push(Found {
                id: String::new(),
                kind,
                key: instr.clone(),
                href: None,
                text: result.clone(),
                items,
                embedded,
                note,
                whole: (at.clone(), after.clone()),
                text_range: (at, after),
                simple: true,
                bref: None,
                hrefs: Vec::new(),
                group: None,
                legacy: false,
                repair: false,
            });
        }
    }
    out.extend(control_citations(doc, story, note));
    out.extend(bookmark_citations(doc, story, note));
    out.sort_by(|a, b| a.whole.0.cmp(&b.whole.0));
    out
}

/// The content control a field sits in alone (tag starting with `tag`): its start and the
/// position after its end.
fn wrapping_control(doc: &Document, start: &Pos, after: &Pos, tag: &str) -> Option<(Pos, Pos)> {
    let obj = OBJ.len_utf8();
    let before = start.off.checked_sub(obj)?;
    let p = doc.para(start.story, &start.path)?;
    let q = doc.para(after.story, &after.path)?;
    match (p.object_at(before), q.object_at(after.off)) {
        (Some(InlineObject::ControlStart { control }), Some(InlineObject::ControlEnd)) if control.tag.starts_with(tag) => {
            Some((Pos { off: before, ..start.clone() }, Pos { off: after.off + obj, ..after.clone() }))
        }
        _ => None,
    }
}

pub(crate) const MENDELEY_CITE_TAG: &str = "MENDELEY_CITATION_v3_";

/// A content control's tag: the whole of a long one the engine holds a placeholder for (see
/// `package`'s long tags).
pub(crate) fn control_tag<'a>(doc: &Document, tag: &'a str) -> std::borrow::Cow<'a, str> {
    match doc.passthrough.get(crate::package::LONG_TAGS).and_then(|t| crate::package::long_tag(t, tag)) {
        Some(full) => std::borrow::Cow::Owned(full),
        None => std::borrow::Cow::Borrowed(tag),
    }
}

/// Mendeley Cite's citations: content controls tagged `MENDELEY_CITATION_v3_<base64 JSON>`.
fn control_citations(doc: &Document, story: StoryRef, note: u32) -> Vec<Found> {
    let obj = OBJ.len_utf8();
    let mut out = Vec::new();
    for path in doc.para_paths(story) {
        let Some(p) = doc.para(story, &path) else { continue };
        if !p.objects.iter().any(|o| matches!(o, InlineObject::ControlStart { control } if control.tag.starts_with(MENDELEY_CITE_TAG))) {
            continue;
        }
        let objs: Vec<(usize, &InlineObject)> = p.objects_with_offsets().collect();
        for (i, (off, o)) in objs.iter().enumerate() {
            let InlineObject::ControlStart { control } = o else { continue };
            let tag = control_tag(doc, &control.tag);
            let Some(b64) = tag.strip_prefix(MENDELEY_CITE_TAG) else { continue };
            // Its end in the same paragraph (controls nest).
            let mut depth = 0usize;
            let end = objs[i + 1..].iter().find_map(|(eo, x)| match x {
                InlineObject::ControlStart { .. } => {
                    depth += 1;
                    None
                }
                InlineObject::ControlEnd if depth == 0 => Some(*eo),
                InlineObject::ControlEnd => {
                    depth -= 1;
                    None
                }
                _ => None,
            });
            let Some(end) = end else { continue };
            let at = Pos { story, path: path.clone(), off: *off };
            let content = Pos { off: off + obj, ..at.clone() };
            let close = Pos { off: end, ..at.clone() };
            let (items, embedded) = decode_base64_json(b64).map(|v| csl_items(&v)).unwrap_or_default();
            out.push(Found {
                id: String::new(),
                kind: "mendeley",
                key: tag.to_string(),
                href: None,
                text: plain_between(doc, &content, &close),
                items: (!items.is_empty()).then_some(items),
                embedded: (!embedded.is_empty()).then_some(embedded),
                note,
                whole: (at, Pos { off: end + obj, ..close.clone() }),
                text_range: (content, close),
                simple: false,
                bref: None,
                hrefs: Vec::new(),
                group: None,
                legacy: false,
                repair: false,
            });
        }
    }
    out
}

const ZOTERO_BREF: &str = "ZOTERO_BREF_";
/// Zotero's citations in OpenDocument (LibreOffice, and Key's LibreOffice add-in): reference
/// marks named `ZOTERO_ITEM CSL_CITATION {…} RND<id>`, the code in the name; read as bookmarks.
pub(crate) const ZOTERO_MARK: &str = "ZOTERO_ITEM ";

/// Whether a bookmark is a Zotero citation's: bookmarks mode, or an OpenDocument reference mark.
pub(crate) fn zotero_bookmark(name: &str) -> bool {
    name.starts_with(ZOTERO_BREF) || name.starts_with(ZOTERO_MARK)
}

/// A reference mark's code: its name without the ` RND<id>` that keeps names apart.
pub(crate) fn mark_code(name: &str) -> Option<&str> {
    name.starts_with(ZOTERO_MARK).then(|| name.rfind(" RND").map_or(name, |i| &name[..i]).trim_end())
}

/// Zotero's citations in bookmarks mode: bookmarks `ZOTERO_BREF_<id>` around the text, the field
/// code in the document properties `ZOTERO_BREF_<id>_1`, `_2`… (in order); and OpenDocument's
/// reference marks, the code in the name.
fn bookmark_citations(doc: &Document, story: StoryRef, note: u32) -> Vec<Found> {
    let obj = OBJ.len_utf8();
    let mut starts: Vec<(String, Pos)> = Vec::new();
    let mut out = Vec::new();
    for path in doc.para_paths(story) {
        let Some(p) = doc.para(story, &path) else { continue };
        for (off, o) in p.objects_with_offsets() {
            match o {
                InlineObject::BookmarkStart { name } if zotero_bookmark(name) => {
                    starts.push((name.clone(), Pos { story, path: path.clone(), off }))
                }
                InlineObject::BookmarkEnd { name } if zotero_bookmark(name) => {
                    let Some(i) = starts.iter().position(|(n, _)| n == name) else { continue };
                    let (name, at) = starts.remove(i);
                    let code = bookmark_code(doc, &name);
                    if field_kind(&format!("ADDIN {}", code.trim_start().trim_start_matches("ADDIN").trim_start())) != Some("zotero") {
                        continue;
                    }
                    let content = Pos { off: at.off + obj, ..at.clone() };
                    let close = Pos { story, path: path.clone(), off };
                    let (items, embedded) = parse_items(doc, "zotero", &code, std::iter::empty());
                    out.push(Found {
                        id: String::new(),
                        kind: "zotero",
                        key: code,
                        href: None,
                        text: plain_between(doc, &content, &close),
                        items,
                        embedded,
                        note,
                        whole: (at, Pos { off: off + obj, ..close.clone() }),
                        text_range: (content, close),
                        simple: false,
                        bref: Some(name),
                        hrefs: Vec::new(),
                        group: None,
                        legacy: false,
                        repair: false,
                    });
                }
                _ => {}
            }
        }
    }
    out
}

/// A bookmarks-mode citation's field code, from its numbered document properties.
pub(crate) fn bookmark_code(doc: &Document, name: &str) -> String {
    if let Some(code) = mark_code(name) {
        return code.to_string();
    }
    let prefix = format!("{name}_");
    let mut parts: Vec<(u32, &str)> = doc
        .custom_props
        .iter()
        .filter_map(|p| p.name.strip_prefix(&prefix).and_then(|n| n.parse::<u32>().ok()).map(|n| (n, p.value.as_str())))
        .collect();
    parts.sort_by_key(|p| p.0);
    parts.into_iter().map(|p| p.1).collect()
}

/// Drops a bookmarks-mode citation's document properties.
pub(crate) fn drop_bookmark_code(doc: &mut Document, name: &str) {
    let prefix = format!("{name}_");
    doc.custom_props.retain(|p| !p.name.strip_prefix(&prefix).is_some_and(|n| n.parse::<u32>().is_ok()));
}

pub(crate) fn decode_base64_json(b64: &str) -> Option<Value> {
    let clean: String = b64.chars().filter(|c| !c.is_whitespace()).collect();
    serde_json::from_slice(&crate::package::lenient_base64(&clean)?).ok()
}

/// Items of a Citavi placeholder (`ADDIN CitaviPlaceholder{<base64 JSON>}`): its entries' references.
fn citavi_items(instr: &str) -> (Vec<CiteItemRef>, Vec<Value>) {
    let (mut items, mut embedded) = (Vec::new(), Vec::new());
    let Some(v) = instr.find('{').zip(instr.rfind('}')).filter(|(a, b)| a < b).and_then(|(a, b)| decode_base64_json(&instr[a + 1..b])) else {
        return (items, embedded);
    };
    for e in v.get("Entries").and_then(Value::as_array).into_iter().flatten() {
        let r = e.get("Reference");
        let Some(rid) = s_of(e.get("ReferenceId")).or_else(|| r.and_then(|r| s_of(r.get("Id")))) else { continue };
        let id = format!("citavi:{rid}");
        let page = e.get("PageRange").and_then(|p| s_of(p.get("OriginalString")));
        items.push(CiteItemRef { id: id.clone(), locator: page, prefix: s_of(e.get("Prefix")), suffix: s_of(e.get("Suffix")), ..Default::default() });
        let Some(r) = r else { continue };
        let mut d = json!({"id": id});
        if let Some(t) = s_of(r.get("Title")) {
            d["title"] = json!(t);
        }
        let authors: Vec<Value> = r
            .get("Authors")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(|a| match (s_of(a.get("LastName")), s_of(a.get("FirstName"))) {
                (Some(l), Some(f)) => json!({"family": l, "given": f}),
                (Some(l), None) => json!({"family": l}),
                _ => json!({"literal": s_of(a.get("FullName")).unwrap_or_default()}),
            })
            .collect();
        if !authors.is_empty() {
            d["author"] = json!(authors);
        }
        if let Some(y) = s_of(r.get("Year")).and_then(|y| y.trim().get(..4).and_then(|y| y.parse::<i64>().ok())) {
            d["issued"] = json!({"date-parts": [[y]]});
        }
        if let Some(t) = r.get("Periodical").and_then(|p| s_of(p.get("Name"))) {
            d["container-title"] = json!(t);
        }
        for (k, f) in [
            ("publisher", "Publisher"),
            ("volume", "Volume"),
            ("issue", "Number"),
            ("page", "PageRange"),
            ("DOI", "Doi"),
            ("ISBN", "Isbn"),
            ("PMID", "PubMedId"),
            ("URL", "OnlineAddress"),
        ] {
            if let Some(v) = s_of(r.get(f)) {
                d[k] = json!(v);
            }
        }
        d["type"] = json!(match r.get("ReferenceType").and_then(Value::as_str).unwrap_or("") {
            "JournalArticle" | "NewspaperArticle" => "article-journal",
            "Book" | "BookEdited" => "book",
            "Contribution" => "chapter",
            "ConferenceProceedings" => "paper-conference",
            "Thesis" => "thesis",
            "InternetDocument" => "webpage",
            _ => "document",
        });
        embedded.push(d);
    }
    (items, embedded)
}

fn parse_items<'a>(doc: &Document, kind: &str, instr: &str, nested: impl Iterator<Item = &'a str>) -> (Option<Vec<CiteItemRef>>, Option<Vec<Value>>) {
    let (items, embedded) = match kind {
        "zotero" | "mendeley" => json_in(instr).map(|v| csl_items(&v)).unwrap_or_default(),
        "endnote" => {
            let mut all = instr.to_string();
            for n in nested {
                all.push_str(n);
            }
            endnote_items(&all)
        }
        "word" => word_items(doc, instr),
        "citavi" if instr.to_ascii_uppercase().contains("CITAVI.PLACEHOLDER") => crate::managers::citavi5_items(instr),
        "citavi" => citavi_items(instr),
        "other" => match crate::managers::other_manager(instr).as_deref() {
            Some("Papers") => crate::managers::papers_items(instr),
            Some("Paperpile") => (crate::managers::paperpile_items(instr), Vec::new()),
            // RefWorks' payload form isn't confirmed: named only.
            Some("RefWorks") | None => (Vec::new(), Vec::new()),
            Some(_) => json_in(instr).map(|v| csl_items(&v)).unwrap_or_default(),
        },
        _ => (Vec::new(), Vec::new()),
    };
    ((!items.is_empty()).then_some(items), (!embedded.is_empty()).then_some(embedded))
}

/// Every citation in document order: the body's, with each note's at its reference mark.
pub fn find(doc: &Document) -> Vec<Found> {
    let mut events: Vec<(Pos, Vec<Found>)> = story_citations(doc, StoryRef::Body, 0).into_iter().map(|f| (f.whole.0.clone(), vec![f])).collect();
    let (mut foot, mut end) = (0u32, 0u32);
    let mut seen = std::collections::HashSet::new();
    for path in doc.para_paths(StoryRef::Body) {
        let Some(p) = doc.para(StoryRef::Body, &path) else { continue };
        for (off, o) in p.objects_with_offsets() {
            if let InlineObject::NoteRef { kind, id, custom } = o {
                let n = match kind {
                    NoteKind::Footnote => &mut foot,
                    NoteKind::Endnote => &mut end,
                };
                if custom.is_empty() {
                    *n = n.saturating_add(1);
                }
                if seen.insert(*id) {
                    let found = story_citations(doc, StoryRef::Part(*id), (*n).max(1));
                    if !found.is_empty() {
                        events.push((Pos::new(StoryRef::Body, path.clone(), off), found));
                    }
                }
            }
        }
    }
    // Text boxes and headers: after the body.
    for story in stories(doc) {
        if let StoryRef::Part(id) = story
            && !seen.contains(&id)
            && doc.parts.get(&id).is_some_and(|p| !matches!(p.kind, PartKind::Footnote | PartKind::Endnote))
        {
            let found = story_citations(doc, story, 0);
            if !found.is_empty() {
                events.push((Pos::new(StoryRef::Body, wordcraft_doc::Path(vec![u32::MAX]), id as usize), found));
            }
        }
    }
    events.sort_by(|a, b| a.0.cmp(&b.0));
    let mut out: Vec<Found> = events.into_iter().flat_map(|(_, f)| f).collect();
    out.truncate(MAX_CITATIONS);
    out
}

/// The citations with their ids.
pub fn list(e: &mut DocEntry) -> Vec<Found> {
    let mut found = find(&e.s.doc);
    let keys: Vec<String> = found.iter().map(|f| format!("{}\u{1}{}", f.kind, f.key)).collect();
    for (f, id) in found.iter_mut().zip(e.cites.assign(&keys)) {
        f.id = id;
    }
    found
}

/// Every rectangle of a citation's text, on every page it is on.
fn rects_of(e: &mut DocEntry, f: &Found) -> Vec<PageRect> {
    let layout = e.s.layout();
    let (a, b) = &f.text_range;
    let rects = if f.simple || a == b {
        layout.selection_rects(&e.s.doc, &f.whole.0, &f.whole.1, e.s.page_hint)
    } else {
        layout.selection_rects(&e.s.doc, a, b, e.s.page_hint)
    };
    // A citation without text (an EndNote field with no result): where it sits, as a caret.
    if rects.is_empty() {
        return match layout.caret_on(&f.whole.0, e.s.page_hint) {
            Some(c) => vec![PageRect { page: c.page, x: c.x, y: c.top, w: c.width.max(1.0), h: c.height }],
            None => Vec::new(),
        };
    }
    rects.iter().map(|(page, r)| PageRect { page: *page, x: r.x, y: r.y, w: r.w, h: r.h }).collect()
}

/// The bounds of the rectangles on the first page.
fn union_on_first_page(rects: &[PageRect]) -> Option<PageRect> {
    let page = rects.first()?.page;
    let (mut x0, mut y0, mut x1, mut y1) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
    for r in rects.iter().filter(|r| r.page == page) {
        x0 = x0.min(r.x);
        y0 = y0.min(r.y);
        x1 = x1.max(r.x + r.w);
        y1 = y1.max(r.y + r.h);
    }
    Some(PageRect { page, x: x0, y: y0, w: x1 - x0, h: y1 - y0 })
}

/// Up to `n` characters of the paragraph before `a` and after `b` (objects left out).
fn around(doc: &Document, a: &Pos, b: &Pos, n: usize) -> (String, String) {
    let text = |p: &Pos, before: bool| -> String {
        let Some(para) = doc.para(p.story, &p.path) else { return String::new() };
        let off = p.off.min(para.text.len());
        let part = if before { para.text.get(..off) } else { para.text.get(off..) }.unwrap_or("");
        let chars: Vec<char> = part.chars().filter(|c| *c != OBJ).collect();
        let take: String =
            if before { chars[chars.len().saturating_sub(n)..].iter().collect() } else { chars[..chars.len().min(n)].iter().collect() };
        take
    };
    (text(a, true), text(b, false))
}

fn to_doc_citation(e: &mut DocEntry, f: &Found) -> DocCitation {
    let rects = rects_of(e, f);
    let (before, after) = around(&e.s.doc, &f.whole.0, &f.whole.1, 60);
    DocCitation {
        id: f.id.clone(),
        kind: f.kind.into(),
        manager: (f.kind == "other").then(|| crate::managers::other_manager(&f.key)).flatten(),
        origin: e.roundtrip.as_ref().filter(|_| f.kind == "key").and_then(|rt| rt.origin_of(f.href.as_deref().unwrap_or(""))),
        href: f.href.clone(),
        text: f.text.clone(),
        items: f.items.clone(),
        embedded: f.embedded.clone(),
        note_index: f.note,
        where_: union_on_first_page(&rects),
        rects: Some(rects),
        before: Some(before),
        after: Some(after),
        group: f.group.clone(),
        legacy: f.legacy,
        repair: f.repair,
    }
}

// ── Citations as one unit (caret, Backspace/Delete, typing) ──────────────────

/// The citations in the paragraph at `p`, whole (a field from its start marker to after its end
/// marker). Cheap: only `p`'s paragraph is read unless it holds objects (fields).
pub fn spans_near(doc: &Document, p: &Pos) -> Vec<(Pos, Pos)> {
    let Some(para) = doc.para(p.story, &p.path) else { return Vec::new() };
    let at = |off: usize| Pos { off, ..p.clone() };
    // A citation's links (one per work) are one unit, as the citation they make.
    let links = key_links(para);
    let mut out: Vec<(Pos, Pos)> =
        if links.is_empty() { Vec::new() } else { key_office_kit::cite::link_groups(&para.text, &links).into_iter().map(|g| (at(g.start), at(g.end))).collect() };
    if para.objects.is_empty() {
        return out;
    }
    let obj = OBJ.len_utf8();
    let fields = doc.field_ranges(p.story);
    for r in &fields {
        if field_kind(&r.instr).is_none() || (r.start.path != p.path && r.end.path != p.path) {
            continue;
        }
        if fields.iter().any(|o| o.depth < r.depth && o.start < r.start && o.end > r.end && field_kind(&o.instr).is_some()) {
            continue;
        }
        out.push((r.start.clone(), Pos { off: r.end.off + obj, ..r.end.clone() }));
    }
    for (off, o) in para.objects_with_offsets() {
        if let InlineObject::Field { instr, .. } = o
            && field_kind(instr).is_some()
        {
            out.push((at(off), at(off + obj)));
        }
    }
    out.sort();
    out
}

/// The citation `p` is strictly inside of.
fn span_around(doc: &Document, p: &Pos) -> Option<(Pos, Pos)> {
    spans_near(doc, p).into_iter().find(|(a, b)| a < p && p < b)
}

/// The citation the selection is exactly.
fn span_selected(s: &Session) -> Option<(Pos, Pos)> {
    let (from, to) = s.sel.ordered();
    if from == to {
        return None;
    }
    spans_near(&s.doc, &from).into_iter().find(|(a, b)| *a == from && *b == to)
}

/// After a caret move from `prev`: a caret that landed inside a citation goes to its far side in
/// the direction it moved, so arrows step over a citation as one unit (Shift extends over it whole).
pub fn snap_after_move(s: &mut Session, prev: &Pos, extend: bool) {
    let focus = s.sel.focus.clone();
    let Some((a, b)) = span_around(&s.doc, &focus) else { return };
    let to = if focus > *prev { b } else { a };
    let anchor = if extend { s.sel.anchor.clone() } else { to.clone() };
    s.set_selection(Selection { anchor, focus: to });
}

/// The citation `p` is in or at an edge of (start ≤ p ≤ end), the one starting at `p` first.
fn span_touching(doc: &Document, p: &Pos, starting: bool) -> Option<(Pos, Pos)> {
    spans_near(doc, p).into_iter().find(|(a, b)| if starting { a <= p && p < b } else { a < p && p <= b })
}

/// What an edit replacing the selection does to the citations it reaches into. A citation is
/// replaced or removed whole, never in part (a part of its text typed over or pasted into would
/// split its link in two, two citations of the same works).
enum Reach {
    /// The selection reaches into no citation.
    None,
    /// The selection is within one citation (or exactly it).
    Inside((Pos, Pos)),
    /// The selection reaches into citations from outside: widened to take them whole.
    Widened(Selection),
}

fn reach(s: &Session) -> Reach {
    if s.sel.is_collapsed() {
        return span_around(&s.doc, &s.sel.focus).map_or(Reach::None, Reach::Inside);
    }
    let (from, to) = s.sel.ordered();
    let first = span_touching(&s.doc, &from, true);
    let last = span_touching(&s.doc, &to, false);
    if let (Some(x), Some(y)) = (&first, &last)
        && x == y
    {
        return Reach::Inside(x.clone());
    }
    let from2 = first.filter(|(a, _)| *a < from).map_or(from.clone(), |(a, _)| a);
    let to2 = last.filter(|(_, b)| to < *b).map_or(to.clone(), |(_, b)| b);
    if from2 == from && to2 == to {
        return Reach::None;
    }
    let forward = s.sel.anchor <= s.sel.focus;
    Reach::Widened(if forward { Selection { anchor: from2, focus: to2 } } else { Selection { anchor: to2, focus: from2 } })
}

/// Backspace/Delete next to a citation: the first press selects it, the next removes it (and a
/// space it leaves doubled). Some(command) when it handled the key. A selection within a
/// citation selects it whole; one reaching into a citation from outside takes it whole.
pub fn delete_key(s: &mut Session, forward: bool) -> Option<&'static str> {
    if let Some((a, b)) = span_selected(s) {
        edit(s, "Remove Citation", false, |doc, sel| {
            let at = delete_tidy(doc, &a, &b)?;
            let at = remove_empty_note(doc, at.story).unwrap_or(at);
            *sel = Selection::caret(doc.clamp(&at));
            Ok(())
        })
        .ok()?;
        return Some("cite.remove");
    }
    if !s.sel.is_collapsed() {
        match reach(s) {
            Reach::Inside((a, b)) => {
                s.set_selection(Selection { anchor: a, focus: b });
                return Some("cite.select");
            }
            Reach::Widened(sel) => s.set_selection(sel),
            Reach::None => {}
        }
        return None;
    }
    let caret = s.sel.focus.clone();
    let hit = spans_near(&s.doc, &caret).into_iter().find(|(a, b)| (*a < caret && caret < *b) || if forward { *a == caret } else { *b == caret })?;
    s.set_selection(Selection { anchor: hit.0, focus: hit.1 });
    Some("cite.select")
}

/// Typing (and pasting, an input method's text, Enter, Tab) never lands inside a citation: a
/// caret inside one, or a selection within one or of it whole, moves to just after it first; a
/// selection reaching into one from outside takes it in whole, so it is replaced whole.
pub fn leave_for_typing(s: &mut Session) {
    match reach(s) {
        Reach::Inside((_, b)) => s.set_selection(Selection::caret(b)),
        Reach::Widened(sel) => s.set_selection(sel),
        Reach::None => {}
    }
}

// ── Writing ──────────────────────────────────────────────────────────────────

/// Applies `f` to a copy of the document; when it changed anything, the change is one undo step
/// (or joins the previous one with `merge`), the document is marked changed and laid out again.
fn edit<T>(s: &mut Session, label: &str, merge: bool, f: impl FnOnce(&mut Document, &mut Selection) -> Result<T, String>) -> Result<T, String> {
    let mut doc = s.doc.clone();
    let mut sel = s.sel.clone();
    let v = f(&mut doc, &mut sel)?;
    if doc.same_content(&s.doc) {
        return Ok(v);
    }
    if !(merge && s.can_undo()) {
        s.checkpoint(label);
    }
    s.close_typing();
    s.doc = doc;
    s.doc.ensure_nonempty();
    s.sel = sel;
    s.touch();
    s.clamp_selection();
    Ok(v)
}

/// Replaces the text of [a, b) in one paragraph with `text`, formatted as the first character
/// was (or `base`), with link `href` when given.
pub(crate) fn replace_text(doc: &mut Document, a: &Pos, b: &Pos, text: &str, href: Option<&str>, base: Option<CharProps>) -> Result<Pos, String> {
    if a.path != b.path || a.story != b.story {
        return Err("a citation spans paragraphs".into());
    }
    let p = doc.para_mut(a.story, &a.path).map_err(|e| e.to_string())?;
    let mut props = base.unwrap_or_else(|| p.props_of_char(a.off.min(p.text.len().saturating_sub(1))).clone());
    if let Some(h) = href {
        props.link = Some(h.to_string());
    }
    if b.off > a.off {
        p.delete(a.off, b.off).map_err(|e| e.to_string())?;
    }
    let n = p.insert_text(a.off, text, &props).map_err(|e| e.to_string())?;
    p.touch();
    Ok(Pos { off: a.off + n, ..a.clone() })
}

/// Replaces [a, b) in one paragraph with a citation's pieces, each link its own run, formatted
/// as the first character was (or `base`).
pub(crate) fn replace_pieces(doc: &mut Document, a: &Pos, b: &Pos, pieces: &[Piece], base: Option<CharProps>) -> Result<Pos, String> {
    if a.path != b.path || a.story != b.story {
        return Err("a citation spans paragraphs".into());
    }
    let p = doc.para_mut(a.story, &a.path).map_err(|e| e.to_string())?;
    let props = base.unwrap_or_else(|| p.props_of_char(a.off.min(p.text.len().saturating_sub(1))).clone());
    if b.off > a.off {
        p.delete(a.off, b.off).map_err(|e| e.to_string())?;
    }
    let mut off = a.off;
    for piece in pieces.iter().filter(|p| !p.text.is_empty()) {
        let props = CharProps { link: piece.href.clone(), ..props.clone() };
        off += p.insert_text(off, &piece.text, &props).map_err(|e| e.to_string())?;
    }
    p.touch();
    Ok(Pos { off, ..a.clone() })
}

/// A citation's pieces from a command's arguments (`pieces: [{text, href?}]`), when given.
fn pieces_arg(a: &Value) -> Option<Vec<Piece>> {
    let list: Vec<Piece> = serde_json::from_value(a.get("pieces")?.clone()).ok()?;
    (!list.is_empty() && list.iter().any(|p| p.href.as_deref().is_some_and(is_key_link))).then_some(list)
}

/// Moves a position through the replacement of [a, b) by text ending at `end`: a position at or
/// after the old end stays after the new text, one inside it goes to its end.
fn map_pos(p: &Pos, a: &Pos, b: &Pos, end: &Pos) -> Pos {
    if p.story != a.story || *p <= *a {
        return p.clone();
    }
    if *p < *b {
        return end.clone();
    }
    if p.path == b.path {
        // After the old end in its paragraph: shifted by the change in length.
        let off = (p.off as isize + end.off as isize - b.off as isize).max(end.off as isize) as usize;
        return Pos { off, path: end.path.clone(), ..p.clone() };
    }
    p.clone()
}

fn map_sel(sel: &mut Selection, a: &Pos, b: &Pos, end: &Pos) {
    sel.anchor = map_pos(&sel.anchor, a, b, end);
    sel.focus = map_pos(&sel.focus, a, b, end);
}

/// Rewrites one citation's text (and address, or its pieces: one link per work); the selection
/// follows. A round-trip citation (its address marks the original it saves back to) keeps one link.
pub(crate) fn rewrite(doc: &mut Document, sel: &mut Selection, f: &Found, text: &str, href: Option<&str>, pieces: Option<&[Piece]>) -> Result<(), String> {
    let marked = f.href.as_deref().and_then(crate::roundtrip::mark_of).is_some();
    if let Some(pieces) = pieces.filter(|_| f.kind == "key" && !marked && f.text_range.0.path == f.text_range.1.path) {
        let hrefs: Vec<&str> = pieces.iter().filter_map(|p| p.href.as_deref()).collect();
        if f.text == key_office_kit::cite::pieces::to_text(pieces) && hrefs == f.hrefs.iter().map(String::as_str).collect::<Vec<_>>() {
            return Ok(());
        }
        let (a, b) = &f.text_range;
        let base = doc.para(a.story, &a.path).and_then(|p| (b.off > a.off).then(|| CharProps { del: None, link: None, ..p.props_of_char(a.off).clone() }));
        let end = replace_pieces(doc, a, b, pieces, base)?;
        map_sel(sel, a, b, &end);
        return Ok(());
    }
    let same_text = f.text == text;
    let same_href = href.is_none() || href == f.href.as_deref();
    if same_text && same_href {
        return Ok(());
    }
    if f.simple {
        let p = doc.para_mut(f.whole.0.story, &f.whole.0.path).map_err(|e| e.to_string())?;
        if let Some(InlineObject::Field { result, .. }) = p.object_at_mut(f.whole.0.off) {
            *result = text.to_string();
        }
        p.touch();
        return Ok(());
    }
    let (a, b) = &f.text_range;
    if a.path == b.path {
        // Host edits aren't tracked: the new text is not marked deleted like a struck-out first character.
        let base = doc.para(a.story, &a.path).and_then(|p| (b.off > a.off).then(|| CharProps { del: None, ..p.props_of_char(a.off).clone() }));
        let href = href.or(f.href.as_deref()).filter(|_| f.kind == "key");
        let end = replace_text(doc, a, b, text, href, base)?;
        map_sel(sel, a, b, &end);
    } else {
        let at = doc.delete_range(a, b).map_err(|e| e.to_string())?;
        let p = doc.para_mut(at.story, &at.path).map_err(|e| e.to_string())?;
        let props = p.props_of_char(at.off.saturating_sub(1)).clone();
        let n = p.insert_text(at.off, text, &props).map_err(|e| e.to_string())?;
        p.touch();
        let end = Pos { off: at.off + n, ..at.clone() };
        for q in [&mut sel.anchor, &mut sel.focus] {
            if q.story == a.story && *q > *a && *q <= *b {
                *q = end.clone();
            }
        }
    }
    Ok(())
}

fn ensure_bib_style(doc: &mut Document) {
    if doc.styles.get(BIB_STYLE).is_none() {
        Arc::make_mut(&mut doc.styles).upsert(wordcraft_doc::styles::Style {
            id: BIB_STYLE.into(),
            name: BIB_STYLE.into(),
            kind: wordcraft_doc::styles::StyleKind::Paragraph,
            based_on: Some("Normal".into()),
            next: Some(BIB_STYLE.into()),
            ..Default::default()
        });
    }
}

/// An entry's HTML (`<i>`, `<b>`, `<sup>`, `<sub>`, small caps) as one paragraph's runs over `base`.
fn entry_paragraph(entry: &BibliographyEntry, base: &CharProps, hanging: bool) -> Paragraph {
    let mut p = Paragraph::new();
    p.mark = base.clone();
    let html = entry.html.trim();
    if html.is_empty() || !html.contains('<') {
        let t = if html.is_empty() { entry.text.as_str() } else { html };
        let _ = p.insert_text(0, &decode_entities(t), base);
    } else {
        let d = wordcraft_formats::html::import(html);
        for b in d.body.iter() {
            let Some(src) = b.as_para() else { continue };
            for (range, props) in src.run_ranges() {
                let Some(t) = src.text.get(range) else { continue };
                let t: String = t.chars().filter(|c| *c != OBJ).collect();
                if t.is_empty() {
                    continue;
                }
                let mut pr = base.clone();
                for (on, field) in [
                    (props.bold.is_some(), 0),
                    (props.italic.is_some(), 1),
                    (props.small_caps.is_some(), 2),
                    (props.vert_align.is_some(), 3),
                    (props.underline.is_some(), 4),
                ] {
                    if on {
                        match field {
                            0 => pr.bold = props.bold,
                            1 => pr.italic = props.italic,
                            2 => pr.small_caps = props.small_caps,
                            3 => pr.vert_align = props.vert_align,
                            _ => pr.underline = props.underline,
                        }
                    }
                }
                if props.link.is_some() {
                    pr.link = props.link.clone();
                }
                let at = p.text.len();
                let _ = p.insert_text(at, &t, &pr);
            }
        }
        if p.text.is_empty() {
            let _ = p.insert_text(0, &entry.text, base);
        }
    }
    p.props.style = Some(BIB_STYLE.into());
    if hanging {
        p.props.indent_left = Some(36.0);
        p.props.indent_first = Some(-36.0);
    }
    p.normalize();
    p.touch();
    p
}

fn decode_entities(s: &str) -> String {
    s.replace("&nbsp;", "\u{a0}").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&amp;", "&")
}

/// The bibliography paragraphs: (story, first path, last path).
pub(crate) fn bibliography(doc: &Document) -> Option<(StoryRef, wordcraft_doc::Path, wordcraft_doc::Path)> {
    for story in stories(doc) {
        let mut first = None;
        for path in doc.para_paths(story) {
            let Some(p) = doc.para(story, &path) else { continue };
            for o in &p.objects {
                match o {
                    InlineObject::BookmarkStart { name } if name == BIB_BOOKMARK => first = Some(path.clone()),
                    InlineObject::BookmarkEnd { name } if name == BIB_BOOKMARK => {
                        if let Some(f) = first.take() {
                            return Some((story, f, path.clone()));
                        }
                    }
                    _ => {}
                }
            }
        }
    }
    None
}

/// The entries as paragraphs, the first starting and the last ending with the bookmark.
fn bib_paragraphs(entries: &[BibliographyEntry], base: &CharProps, hanging: bool) -> Vec<Paragraph> {
    let mut paras: Vec<Paragraph> = entries.iter().map(|e| entry_paragraph(e, base, hanging)).collect();
    if paras.is_empty() {
        let mut p = Paragraph::new();
        p.props.style = Some(BIB_STYLE.into());
        paras.push(p);
    }
    if let Some(first) = paras.first_mut() {
        let _ = first.insert_object(0, InlineObject::BookmarkStart { name: BIB_BOOKMARK.into() }, base);
    }
    if let Some(last) = paras.last_mut() {
        let end = last.text.len();
        let _ = last.insert_object(end, InlineObject::BookmarkEnd { name: BIB_BOOKMARK.into() }, base);
    }
    paras
}

/// Sets the paragraph props of the paragraphs from `a` to `b` to those of `paras`.
fn set_para_props(doc: &mut Document, story: StoryRef, a: &Pos, b: &Pos, paras: &[Paragraph]) {
    for (path, src) in doc.paths_between(a, b).into_iter().zip(paras) {
        if let Ok(p) = doc.para_mut(story, &path) {
            p.props = src.props.clone();
            p.touch();
        }
    }
}

/// Replaces the bibliography block's paragraphs with `entries`. `false` when there is none.
fn replace_bibliography(doc: &mut Document, entries: &[BibliographyEntry], hanging: bool) -> Result<bool, String> {
    let Some((story, first, last)) = bibliography(doc) else { return Ok(false) };
    ensure_bib_style(doc);
    let base = doc.para(story, &first).map(|p| p.props_of_char(0).clone()).unwrap_or_default();
    let base = CharProps { link: None, ..base };
    let last_len = doc.para(story, &last).map_or(0, |p| p.text.len());
    let a = Pos { story, path: first, off: 0 };
    let b = Pos { story, path: last, off: last_len };
    let paras = bib_paragraphs(entries, &base, hanging);
    let at = doc.delete_range(&a, &b).map_err(|e| e.to_string())?;
    let frag = Fragment { blocks: paras.iter().cloned().map(Block::Para).collect(), ..Default::default() };
    let end = doc.insert_fragment(&at, &frag).map_err(|e| e.to_string())?;
    set_para_props(doc, story, &at, &end, &paras);
    Ok(true)
}

/// Inserts the bibliography block at the selection (replacing one already there).
fn insert_bibliography(doc: &mut Document, sel: &mut Selection, entries: &[BibliographyEntry], hanging: bool) -> Result<(), String> {
    // One per document: an existing block goes first.
    if let Some((story, first, last)) = bibliography(doc) {
        let last_len = doc.para(story, &last).map_or(0, |p| p.text.len());
        let a = Pos { story, path: first, off: 0 };
        let b = Pos { story, path: last, off: last_len };
        doc.delete_range(&a, &b).map_err(|e| e.to_string())?;
        *sel = Selection::caret(doc.clamp(&sel.focus));
    }
    ensure_bib_style(doc);
    let (from, to) = sel.ordered();
    let at = if from != to { doc.delete_range(&from, &to).map_err(|e| e.to_string())? } else { from };
    let para = doc.para(at.story, &at.path).ok_or("no paragraph at the selection")?;
    let base = CharProps { link: None, ..para.props_of_char(at.off.saturating_sub(1)).clone() };
    let before = para.text.get(..at.off).is_some_and(|t| t.chars().any(|c| c != OBJ));
    let after = para.text.get(at.off..).is_some_and(|t| t.chars().any(|c| c != OBJ));
    let paras = bib_paragraphs(entries, &base, hanging);
    let mut blocks: Vec<Block> = Vec::new();
    if before {
        blocks.push(Block::Para(Paragraph::new()));
    }
    blocks.extend(paras.iter().cloned().map(Block::Para));
    if after {
        blocks.push(Block::Para(Paragraph::new()));
    }
    let frag = Fragment { blocks, ..Default::default() };
    let end = doc.insert_fragment(&at, &frag).map_err(|e| e.to_string())?;
    // The bibliography's paragraphs: from the block after `at` (when text was before it).
    let story = at.story;
    let paths = doc.paths_between(&at, &end);
    let skip = usize::from(before);
    for (path, src) in paths.into_iter().skip(skip).zip(&paras) {
        if let Ok(p) = doc.para_mut(story, &path) {
            p.props = src.props.clone();
            p.touch();
        }
    }
    *sel = Selection::caret(end);
    Ok(())
}

// ── Custom XML data ───────────────────────────────────────────────────────────

pub(crate) fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

pub(crate) fn data_key(doc: &Document) -> Option<String> {
    doc.passthrough.keys().find(|k| k.eq_ignore_ascii_case(DATA_PART)).cloned().or_else(|| {
        doc.passthrough
            .iter()
            .find(|(k, v)| {
                k.to_ascii_lowercase().starts_with("customxml/")
                    && !k.to_ascii_lowercase().contains("itemprops")
                    && String::from_utf8_lossy(v).contains(DATA_NS)
            })
            .map(|(k, _)| k.clone())
    })
}

pub fn get_data(doc: &Document) -> Option<Value> {
    let key = data_key(doc)?;
    let xml = String::from_utf8_lossy(doc.passthrough.get(&key)?).into_owned();
    let start = xml.find("<data>")? + "<data>".len();
    let end = xml[start..].find("</data>")? + start;
    serde_json::from_str(&decode_entities(&xml[start..end])).ok()
}

pub fn set_data(doc: &mut Document, data: &Value) {
    let key = data_key(doc).unwrap_or_else(|| DATA_PART.to_string());
    let json = serde_json::to_string(data).unwrap_or_else(|_| "{}".into());
    let xml = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<keyCitations xmlns=\"{DATA_NS}\"><data>{}</data></keyCitations>",
        xml_escape(&json)
    );
    doc.passthrough.insert(key.clone(), Arc::new(xml.into_bytes()));
    let add = |doc: &mut Document, list: &str, line: String| {
        let mut text = doc.passthrough.get(list).map(|b| String::from_utf8_lossy(b).into_owned()).unwrap_or_default();
        if !text.lines().any(|l| l.split('\t').any(|f| f.eq_ignore_ascii_case(&key))) {
            text.push_str(&line);
            doc.passthrough.insert(list.into(), Arc::new(text.into_bytes()));
        }
    };
    add(doc, EMBEDDED_PARTS, format!("P\t{key}\tapplication/xml\n"));
    add(doc, CUSTOM_XML_ROOTS, format!("D\t{CUSTOM_XML_REL}\t{key}\n"));
}

// ── Notes ─────────────────────────────────────────────────────────────────────

fn note_kind(doc: &Document, story: StoryRef) -> Option<PartKind> {
    match story {
        StoryRef::Part(id) => doc.parts.get(&id).map(|p| p.kind).filter(|k| matches!(k, PartKind::Footnote | PartKind::Endnote)),
        StoryRef::Body => None,
    }
}

fn note_ref_pos(doc: &Document, id: u32) -> Option<Pos> {
    for path in doc.para_paths(StoryRef::Body) {
        let Some(p) = doc.para(StoryRef::Body, &path) else { continue };
        if let Some((off, _)) = p.objects_with_offsets().find(|(_, o)| matches!(o, InlineObject::NoteRef { id: n, .. } if *n == id)) {
            return Some(Pos::new(StoryRef::Body, path, off));
        }
    }
    None
}

/// After a citation left a note, the note goes too when nothing else is in it. Returns where
/// its reference mark was.
fn remove_empty_note(doc: &mut Document, story: StoryRef) -> Option<Pos> {
    let StoryRef::Part(id) = story else { return None };
    note_kind(doc, story)?;
    let blocks = doc.story(story)?;
    for b in blocks {
        if let Some(p) = b.as_para() {
            if p.text.chars().any(|c| c != OBJ && !c.is_whitespace()) {
                return None;
            }
            if !p.objects.iter().all(|o| o.is_marker() || matches!(o, InlineObject::NoteRef { .. })) {
                return None;
            }
        }
    }
    let at = note_ref_pos(doc, id)?;
    let after = Pos { off: at.off + OBJ.len_utf8(), ..at.clone() };
    doc.delete_range(&at, &after).ok()?;
    doc.parts.remove(&id);
    Some(at)
}

/// Deletes [a, b) and a space left doubled (or before punctuation) by it.
fn delete_tidy(doc: &mut Document, a: &Pos, b: &Pos) -> Result<Pos, String> {
    let at = doc.delete_range(a, b).map_err(|e| e.to_string())?;
    if let Ok(p) = doc.para_mut(at.story, &at.path) {
        let before = p.text[..at.off.min(p.text.len())].chars().next_back();
        let next = p.text.get(at.off..).and_then(|t| t.chars().next());
        if before == Some(' ') && (next.is_none_or(|c| c == ' ' || ".,;:)]!?".contains(c))) {
            let _ = p.delete(at.off - 1, at.off);
            p.touch();
            return Ok(Pos { off: at.off - 1, ..at });
        }
    }
    Ok(at)
}

/// Runs `references.footnote`/`endnote` at `at`: the caret lands in the new note.
fn new_note(s: &mut Session, at: Pos, note: u8) -> Result<Pos, String> {
    s.sel = Selection::caret(at);
    let cmd = if note == 2 { "references.endnote" } else { "references.footnote" };
    s.run(cmd, &json!({})).map_err(|e| e.to_string())?;
    Ok(s.sel.focus.clone())
}

// ── Commands ──────────────────────────────────────────────────────────────────

fn found_by_id(e: &mut DocEntry, id: &str) -> Result<Found, String> {
    list(e).into_iter().find(|f| f.id == id).ok_or_else(|| format!("no citation `{id}`"))
}

fn arg_str<'a>(a: &'a Value, k: &str) -> Option<&'a str> {
    a.get(k).and_then(Value::as_str)
}

pub fn dispatch(e: &mut DocEntry, snaps: &Snapshots, command: &str, a: &Value) -> Result<Value, String> {
    let patch = |e: &mut DocEntry, reveal: bool| serde_json::to_value(e.patch(snaps, false, reveal)).unwrap_or(Value::Null);
    let merge = a.get("mergeUndo").and_then(Value::as_bool).unwrap_or(false);
    match command {
        "cite.list" => {
            let found = list(e);
            let out: Vec<DocCitation> = found.iter().map(|f| to_doc_citation(e, f)).collect();
            Ok(serde_json::to_value(out).unwrap_or(Value::Null))
        }
        "cite.at" => {
            let (from, to) = e.s.sel.ordered();
            let found = list(e);
            let hit = found.into_iter().find(|f| {
                f.whole.0.story == from.story
                    && f.whole.0 <= from
                    && (to < f.whole.1 || (to == f.whole.1 && from < to) || (from == to && from <= f.whole.1 && from > f.whole.0))
            });
            Ok(match hit {
                Some(f) => serde_json::to_value(to_doc_citation(e, &f)).unwrap_or(Value::Null),
                None => Value::Null,
            })
        }
        "cite.insert" => {
            let href = arg_str(a, "href").ok_or("`href` is required")?.to_string();
            let text = arg_str(a, "text").filter(|t| !t.is_empty()).ok_or("`text` is required")?.to_string();
            let note = a.get("note").and_then(Value::as_u64).unwrap_or(0) as u8;
            // The bibliography block is rewritten whole: a citation there would be lost.
            if let Some((story, first, last)) = bibliography(&e.s.doc) {
                let f = &e.s.sel.focus;
                if f.story == story && f.path >= first && f.path <= last {
                    return Err("a citation can't go in the bibliography".into());
                }
            }
            let mark = e.s.undo_mark();
            let in_note = note_kind(&e.s.doc, e.s.sel.focus.story).is_some();
            if note > 0 && !in_note {
                let (from, to) = e.s.sel.ordered();
                if from != to {
                    edit(&mut e.s, "Insert Citation", false, |doc, sel| {
                        let at = doc.delete_range(&from, &to).map_err(|e| e.to_string())?;
                        *sel = Selection::caret(at);
                        Ok(())
                    })?;
                }
                let at = e.s.sel.focus.clone();
                new_note(&mut e.s, at, note)?;
            }
            let base = e.s.typing_props();
            let pieces = pieces_arg(a);
            edit(&mut e.s, "Insert Citation", false, |doc, sel| {
                let (from, to) = sel.ordered();
                let at = if from != to { doc.delete_range(&from, &to).map_err(|e| e.to_string())? } else { from };
                let base = Some(CharProps { link: None, ..base });
                let end = match &pieces {
                    Some(pieces) => replace_pieces(doc, &at, &at, pieces, base)?,
                    None => replace_text(doc, &at, &at, &text, Some(&href), base)?,
                };
                *sel = Selection::caret(end);
                Ok(())
            })?;
            if e.s.undo_mark() > mark + 1 {
                e.s.merge_undo_since(mark);
            }
            let caret = e.s.sel.focus.clone();
            let found = list(e);
            let id = found
                .iter()
                .find(|f| f.kind == "key" && f.whole.1 == caret)
                .or_else(|| found.iter().find(|f| f.href.as_deref() == Some(href.as_str()) || f.hrefs.iter().any(|h| *h == href)))
                .map(|f| f.id.clone())
                .unwrap_or_default();
            Ok(json!({"id": id, "patch": patch(e, true)}))
        }
        "cite.apply" => {
            let updates: Vec<Value> = a.get("updates").and_then(Value::as_array).cloned().unwrap_or_default();
            let bib: Option<crate::protocol::BibliographyUpdate> =
                a.get("bibliography").filter(|b| !b.is_null()).and_then(|b| serde_json::from_value(b.clone()).ok());
            let found = list(e);
            let mut todo: Vec<(Found, String, Option<String>, Option<Vec<Piece>>)> = Vec::new();
            for u in &updates {
                let (Some(id), Some(text)) = (arg_str(u, "id"), arg_str(u, "text")) else { continue };
                if let Some(f) = found.iter().find(|f| f.id == id) {
                    // A round-trip citation keeps the mark of the original it saves back to.
                    let href = arg_str(u, "href").map(|h| crate::roundtrip::carry_mark(f.href.as_deref(), h));
                    todo.push((f.clone(), text.to_string(), href, pieces_arg(u)));
                }
            }
            // Last first, so earlier positions stay valid.
            todo.sort_by(|x, y| y.0.whole.0.cmp(&x.0.whole.0));
            edit(&mut e.s, "Update Citations", merge, |doc, sel| {
                for (f, text, href, pieces) in &todo {
                    if text.is_empty() {
                        continue;
                    }
                    rewrite(doc, sel, f, text, href.as_deref(), pieces.as_deref())?;
                }
                if let Some(b) = &bib {
                    replace_bibliography(doc, &b.entries, b.hanging_indent)?;
                }
                Ok(())
            })?;
            // The rewritten citations keep their ids, also when their address changed.
            for (f, _, href, pieces) in &todo {
                let first = pieces.as_ref().filter(|_| f.href.as_deref().and_then(crate::roundtrip::mark_of).is_none()).and_then(|p| p.iter().find_map(|p| p.href.clone()));
                if let Some(h) = first.as_deref().or(href.as_deref()).filter(|_| f.kind == "key") {
                    e.cites.rekey(&f.id, format!("key\u{1}{h}"));
                }
            }
            let _ = list(e);
            Ok(json!({"patch": patch(e, false)}))
        }
        "cite.insertBibliography" => {
            let entries: Vec<BibliographyEntry> = a.get("entries").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default();
            let hanging = a.get("hangingIndent").and_then(Value::as_bool).unwrap_or(true);
            edit(&mut e.s, "Insert Bibliography", merge, |doc, sel| insert_bibliography(doc, sel, &entries, hanging))?;
            Ok(json!({"patch": patch(e, true)}))
        }
        "cite.convert" => {
            let conv: Vec<Value> = a.get("conversions").and_then(Value::as_array).cloned().unwrap_or_default();
            let found = list(e);
            let mut todo: Vec<(Found, String, String, Option<Vec<Piece>>)> = conv
                .iter()
                .filter_map(|c| {
                    let f = found.iter().find(|f| Some(f.id.as_str()) == arg_str(c, "id"))?;
                    let pieces = pieces_arg(c);
                    let text = pieces.as_deref().map(key_office_kit::cite::pieces::to_text).or_else(|| arg_str(c, "text").map(str::to_string)).unwrap_or_else(|| f.text.clone());
                    Some((f.clone(), arg_str(c, "href")?.to_string(), text, pieces))
                })
                .collect();
            // A Key citation is its link's text: with no text it would be no citation at all, and
            // the field it replaces would be lost. Those are left as they are and reported.
            let skipped: Vec<String> = todo.iter().filter(|t| t.2.trim().is_empty()).map(|t| t.0.id.clone()).collect();
            todo.retain(|t| !t.2.trim().is_empty());
            todo.sort_by(|x, y| y.0.whole.0.cmp(&x.0.whole.0));
            edit(&mut e.s, "Convert Citations", merge, |doc, sel| {
                for (f, href, text, pieces) in &todo {
                    let base = doc.para(f.text_range.0.story, &f.text_range.0.path).map(|p| {
                        let off = if f.simple { f.whole.0.off } else { f.text_range.0.off };
                        CharProps { link: None, del: None, ..p.props_of_char(off).clone() }
                    });
                    let at = doc.delete_range(&f.whole.0, &f.whole.1).map_err(|e| e.to_string())?;
                    if let Some(b) = &f.bref {
                        drop_bookmark_code(doc, b);
                    }
                    let end = match pieces {
                        Some(pieces) => replace_pieces(doc, &at, &at, pieces, base)?,
                        None => replace_text(doc, &at, &at, text, Some(href), base)?,
                    };
                    if f.whole.0.path == f.whole.1.path {
                        map_sel(sel, &f.whole.0, &f.whole.1, &end);
                    } else {
                        for q in [&mut sel.anchor, &mut sel.focus] {
                            if q.story == at.story && *q > f.whole.0 && *q <= f.whole.1 {
                                *q = end.clone();
                            }
                        }
                    }
                }
                Ok(())
            })?;
            Ok(json!({"patch": patch(e, false), "skipped": skipped}))
        }
        "cite.select" => {
            let id = arg_str(a, "id").ok_or("`id` is required")?;
            let f = found_by_id(e, id)?;
            e.s.set_selection(Selection { anchor: f.whole.0.clone(), focus: f.whole.1.clone() });
            Ok(json!({"patch": patch(e, true)}))
        }
        "cite.remove" => {
            let id = arg_str(a, "id").ok_or("`id` is required")?;
            let f = found_by_id(e, id)?;
            edit(&mut e.s, "Remove Citation", merge, |doc, sel| {
                let at = delete_tidy(doc, &f.whole.0, &f.whole.1)?;
                if let Some(b) = &f.bref {
                    drop_bookmark_code(doc, b);
                }
                let at = remove_empty_note(doc, at.story).unwrap_or(at);
                *sel = Selection::caret(doc.clamp(&at));
                Ok(())
            })?;
            Ok(json!({"patch": patch(e, true)}))
        }
        "cite.place" => {
            let ids: Vec<String> = a.get("ids").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default();
            let note = a.get("note").and_then(Value::as_u64).unwrap_or(0) as u8;
            let mark = e.s.undo_mark();
            let saved = e.s.sel.clone();
            for id in &ids {
                let Ok(f) = found_by_id(e, id) else { continue };
                let current = note_kind(&e.s.doc, f.whole.0.story);
                let target = match note {
                    1 => Some(PartKind::Footnote),
                    2 => Some(PartKind::Endnote),
                    _ => None,
                };
                if current == target || (f.whole.0.story != StoryRef::Body && current.is_none()) {
                    continue;
                }
                let frag = e.s.doc.copy_range(&f.whole.0, &f.whole.1);
                // Take it out; where it goes in the text: its place, or its note's mark.
                let at = edit(&mut e.s, "Move Citation", false, |doc, sel| {
                    let at = delete_tidy(doc, &f.whole.0, &f.whole.1)?;
                    let at = match at.story {
                        StoryRef::Body => at,
                        StoryRef::Part(pid) => match remove_empty_note(doc, at.story) {
                            Some(p) => p,
                            None => {
                                let r = note_ref_pos(doc, pid).ok_or("the note's reference mark was not found")?;
                                Pos { off: r.off + OBJ.len_utf8(), ..r }
                            }
                        },
                    };
                    *sel = Selection::caret(at.clone());
                    Ok(at)
                })?;
                let to = match target {
                    None => at,
                    Some(k) => new_note(&mut e.s, at, if k == PartKind::Endnote { 2 } else { 1 })?,
                };
                edit(&mut e.s, "Move Citation", false, |doc, _| {
                    doc.insert_fragment(&to, &frag).map_err(|e| e.to_string())?;
                    Ok(())
                })?;
            }
            if e.s.undo_mark() > mark + 1 {
                e.s.merge_undo_since(mark);
            }
            e.s.set_selection(saved);
            e.s.clamp_selection();
            Ok(json!({"patch": patch(e, false)}))
        }
        "cite.setData" => {
            let mut data = a.get("data").cloned().filter(Value::is_object).ok_or("`data` (object) is required")?;
            // What `cite.getData` adds isn't the document's.
            if let Some(o) = data.as_object_mut() {
                o.remove("roundTrip");
                o.remove("format");
            }
            if let Some(rt) = &mut e.roundtrip {
                rt.saw_style(data.get("style").and_then(Value::as_str));
            }
            let same = get_data(&e.s.doc).as_ref() == Some(&data);
            if !same {
                set_data(&mut e.s.doc, &data);
                e.s.dirty = true;
            }
            Ok(json!({}))
        }
        "cite.getData" => {
            let mut data = get_data(&e.s.doc);
            // Round-trip mode: which manager the citations are saved back for.
            if let Some(rt) = &e.roundtrip {
                let d = data.get_or_insert_with(|| json!({}));
                d["roundTrip"] = rt.info();
            }
            Ok(data.unwrap_or(Value::Null))
        }
        // Round-trip mode off: the document's citations are saved as Key's from now on.
        "cite.useKeyFormat" => {
            let was = e.roundtrip.take().map(|rt| rt.manager);
            if was.is_some() {
                e.s.dirty = true;
            }
            Ok(json!({"was": was}))
        }
        // The document's citation format: `key` (Key's links), `zotero` or `endnote` (saved as
        // that manager's fields). Switching converts the citations already there on save.
        "cite.setFormat" => {
            let format = arg_str(a, "format").ok_or("`format` is required")?;
            let was = e.roundtrip.as_ref().map(|rt| rt.format);
            if was == Some(format) || (was.is_none() && format == "key") {
                return Ok(json!({"format": format, "changed": false}));
            }
            match format {
                "key" => e.roundtrip = None,
                "zotero" | "endnote" => e.roundtrip = crate::roundtrip::RoundTrip::for_format(format),
                other => return Err(format!("`format` is key, zotero or endnote, not `{other}`")),
            }
            e.s.dirty = true;
            let info = e.roundtrip.as_ref().map(|rt| rt.info());
            Ok(json!({"format": format, "changed": true, "roundTrip": info}))
        }
        "cite.context" => {
            let (from, to) = e.s.sel.ordered();
            let (before, after) = around(&e.s.doc, &from, &to, 80);
            Ok(json!({"before": before, "after": after}))
        }
        other => Err(format!("unknown command `{other}`")),
    }
}
