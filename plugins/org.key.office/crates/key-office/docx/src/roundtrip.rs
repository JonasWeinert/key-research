//! Round-trip mode: a Word file another manager's citations came in with is edited with Key's
//! citations and saved back in that manager's format.
//!
//! As the file opens ([`open`]), each Zotero, Mendeley, Word or EndNote citation becomes a Key
//! citation for the session: its field (or control, or bookmark) is copied whole and kept by
//! number, the text in its place is a Key link whose address ends in `#keyrt-<n>`, and the works
//! it embeds are document-only works (`doc:` ids) in Key's citation data, with the document's own
//! style and locale. Every save ([`RoundTrip::write_back`]) puts the originals back: a citation
//! whose works, locators, prefixes and suffixes are the same (and the style the same) is its
//! original copy again, byte for byte; an edited one is its original with the manager's code and
//! text rewritten (its other works keep their records); a new one is written in the document's
//! main format. Bibliographies go back in the manager's field; Key's citation data stays out of
//! the file unless Key citations remain in it. Citavi, Papers, Paperpile and other managers'
//! citations ("weak") stay as they are and new citations stay Key's.
//!
//! [`export`] writes a copy in a chosen form (Zotero fields, Word citations, plain text) whatever
//! the document came in as.

use std::collections::HashMap;
use std::sync::{Arc, OnceLock};

use base64::Engine as _;
use serde_json::{Value, json};
use wordcraft_doc::control::ContentControl;
use wordcraft_doc::edit::Fragment;
use wordcraft_doc::para::OBJ;
use wordcraft_doc::{CharProps, Document, InlineObject, Pos, Source, StoryRef};

use crate::cite::{self, Found};
use crate::protocol::CiteItemRef;
use key_office_kit::cite::{cite_href, compact_item, items_of_href};

/// What a round-trip citation's address ends in: `#keyrt-<n>`, `n` its original.
pub const MARK: &str = "#keyrt-";
const CSL_SCHEMA: &str = "https://github.com/citation-style-language/schema/raw/master/csl-citation.json";
pub const ZOTERO_BIBL: &str = " ADDIN ZOTERO_BIBL {\"uncited\":[],\"omitted\":[],\"custom\":[]} CSL_BIBLIOGRAPHY ";
const MENDELEY_BIBL: &str = " ADDIN Mendeley Bibliography CSL_BIBLIOGRAPHY ";
const ENDNOTE_BIBL: &str = " ADDIN EN.REFLIST ";
const WORD_BIBL: &str = " BIBLIOGRAPHY ";
const ZOTERO_BREF: &str = "ZOTERO_BREF_";
/// Word's custom property limit, as Zotero chunks its codes.
const CHUNK: usize = 255;

/// How a citation sits in the document.
#[derive(Clone, Debug, PartialEq)]
enum Form {
    /// A range field (`FieldStart` … `FieldEnd`).
    Range,
    /// A simple field (one object with its result).
    Simple,
    /// A content control (Mendeley Cite).
    Control,
    /// Zotero's bookmarks mode: a bookmark, the code in document properties.
    Bookmark(String),
}

/// A citation as the file had it.
#[derive(Clone, Debug)]
struct Original {
    kind: &'static str,
    form: Form,
    frag: Fragment,
    /// Its field code, control tag or (bookmarks mode) stored code.
    code: String,
    /// The works as cited (`doc:` ids), and what makes each the same work.
    items: Vec<CiteItemRef>,
    identities: Vec<String>,
    /// Each work's own record in the manager's form: a CSL citation item (Zotero, Mendeley), a
    /// `<Cite>` element (EndNote), a source tag (Word).
    raw: Vec<Value>,
}

#[derive(Clone, Debug)]
struct Bib {
    instr: String,
    text: String,
}

/// A document in round-trip mode.
#[derive(Clone, Debug)]
pub struct RoundTrip {
    /// The manager the document is saved for: `zotero`, `mendeley`, `word`, `endnote`, `citavi`, `other`.
    pub format: &'static str,
    pub manager: String,
    /// `full`, `partial` (EndNote) or `weak`.
    pub support: &'static str,
    pub converted: usize,
    pub kept: usize,
    originals: Vec<Original>,
    /// Key citations the file already had (they stay Key's).
    key_hrefs: Vec<String>,
    /// The style Key formats with as the session started (`None` until known).
    style_at_open: Option<String>,
    /// The document's own style: a CSL id, or Word's style name.
    doc_style: Option<String>,
    bib: Option<Bib>,
    /// Key's data part and its package lists as the file had them (`None`: absent).
    parts: Vec<(String, Option<Arc<Vec<u8>>>)>,
    /// A Mendeley Cite control to make new ones from.
    control: Option<ContentControl>,
    /// Zotero's bookmarks mode.
    bookmarks: bool,
    /// Zotero in OpenDocument: citations are reference marks (bookmarks here) with the code in
    /// their names.
    marks: bool,
}

fn manager_name(kind: &str) -> &'static str {
    match kind {
        "zotero" => "Zotero",
        "mendeley" => "Mendeley",
        "word" => "Word",
        "endnote" => "EndNote",
        "citavi" => "Citavi",
        "key" => "Key",
        _ => "Other",
    }
}

fn support_of(kind: &str) -> &'static str {
    match kind {
        "zotero" | "mendeley" | "word" => "full",
        "endnote" => "partial",
        _ => "weak",
    }
}

fn can_write(kind: &str) -> bool {
    support_of(kind) != "weak"
}

// ── Works ────────────────────────────────────────────────────────────────────

fn norm(s: &str) -> String {
    let mut out = String::new();
    let mut inside = false;
    let mut space = false;
    for c in s.chars() {
        match c {
            '<' => inside = true,
            '>' => inside = false,
            _ if inside => {}
            c if c.is_alphanumeric() => {
                if space && !out.is_empty() {
                    out.push(' ');
                }
                space = false;
                out.extend(c.to_lowercase());
            }
            _ => space = true,
        }
    }
    out
}

fn creators(csl: &Value) -> Option<&Vec<Value>> {
    ["author", "editor", "translator"].iter().find_map(|k| csl.get(*k).and_then(Value::as_array).filter(|a| !a.is_empty()))
}

fn first_family(csl: &Value) -> String {
    let Some(a) = creators(csl).and_then(|c| c.first()) else { return String::new() };
    a.get("family")
        .and_then(Value::as_str)
        .map(str::to_string)
        .or_else(|| a.get("literal").and_then(Value::as_str).map(|l| l.split(',').next().unwrap_or("").trim().to_string()))
        .unwrap_or_default()
}

fn year_of(csl: &Value) -> Option<String> {
    let d = csl.get("issued")?;
    match d.get("date-parts").and_then(|p| p.get(0)).and_then(|p| p.get(0)) {
        Some(Value::Number(n)) => return Some(n.to_string()),
        Some(Value::String(s)) if !s.is_empty() => return Some(s.clone()),
        _ => {}
    }
    let lit = d.get("literal").and_then(Value::as_str)?;
    let digits: String = lit.chars().skip_while(|c| !c.is_ascii_digit()).take(4).collect();
    (digits.len() == 4).then_some(digits)
}

/// What makes two CSL items the same work: the DOI, else title, first author and year (as
/// office-kit's `workIdentity`).
pub fn work_identity(csl: &Value) -> Option<String> {
    let doi = csl.get("DOI").and_then(Value::as_str).unwrap_or("").trim().to_ascii_lowercase();
    let doi = ["https://doi.org/", "http://doi.org/", "https://dx.doi.org/", "http://dx.doi.org/"]
        .iter()
        .find_map(|p| doi.strip_prefix(p))
        .map(str::to_string)
        .unwrap_or(doi);
    if !doi.is_empty() {
        return Some(format!("doi:{doi}"));
    }
    let title = norm(csl.get("title").and_then(Value::as_str).unwrap_or(""));
    if title.is_empty() {
        return None;
    }
    Some(format!("t:{title}|{}|{}", norm(&first_family(csl)), year_of(csl).unwrap_or_default()))
}

fn base36(mut n: u32) -> String {
    const D: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    if n == 0 {
        return "0".into();
    }
    let mut out = Vec::new();
    while n > 0 {
        out.push(D[(n % 36) as usize]);
        n /= 36;
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

/// office-kit's `hash` (FNV-1a both ways over UTF-16 units, base 36).
pub(crate) fn hash(text: &str) -> String {
    let units: Vec<u16> = text.encode_utf16().collect();
    let mut h: u32 = 0x811c9dc5;
    for u in &units {
        h ^= u32::from(*u);
        h = h.wrapping_mul(0x01000193);
    }
    let mut g: u32 = 0x01000193;
    for u in units.iter().rev() {
        g ^= u32::from(*u);
        g = g.wrapping_mul(0x811c9dc5);
    }
    format!("{}{}", base36(h), base36(g))
}

/// The document-only id of a work (office-kit's `docIdFor`).
pub fn doc_id_for(csl: &Value) -> String {
    let key = work_identity(csl).unwrap_or_else(|| serde_json::to_string(csl).unwrap_or_default());
    format!("doc:{}", hash(&key))
}

fn csl_id(v: &Value) -> Option<String> {
    match v.get("id")? {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// Key's citation data's works by id.
fn csl_by_id(data: &Value) -> HashMap<String, Value> {
    data.get("items").and_then(Value::as_array).into_iter().flatten().filter_map(|i| Some((csl_id(i)?, i.clone()))).collect()
}

/// A short random-looking id (no RNG in the host: the clock and a counter).
fn fresh_id(len: usize) -> String {
    static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let n = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let mut s = String::new();
    let mut k = 0u32;
    while s.len() < len {
        s.push_str(&hash(&format!("{t}:{n}:{k}")));
        k += 1;
    }
    s.truncate(len);
    s.to_ascii_uppercase()
}

fn uuid() -> String {
    let h = fresh_id(32).to_ascii_lowercase();
    let h: String = h.chars().map(|c| if c.is_ascii_hexdigit() { c } else { char::from(b'a' + (c as u8 % 6)) }).collect();
    format!("{}-{}-4{}-8{}-{}", &h[..8], &h[8..12], &h[13..16], &h[17..20], &h[20..32])
}

// ── Styles ───────────────────────────────────────────────────────────────────

/// The styles Key ships (`data/citation/index.json`).
fn bundled() -> &'static Vec<String> {
    static IDS: OnceLock<Vec<String>> = OnceLock::new();
    IDS.get_or_init(|| {
        let v: Value = serde_json::from_str(include_str!("../../../../../../data/citation/index.json")).unwrap_or(Value::Null);
        v.get("styles")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|s| s.get("id").and_then(Value::as_str).map(str::to_string))
            .collect()
    })
}

/// The last segment of a CSL style id or URL.
fn short_id(id: &str) -> String {
    id.trim().trim_end_matches('/').rsplit('/').next().unwrap_or(id).trim_end_matches(".csl").to_string()
}

/// The Key style for a CSL style id: itself when Key ships it, else its family's.
pub fn key_style_for_csl(id: &str) -> String {
    let s = short_id(id);
    if bundled().contains(&s) {
        return s;
    }
    let family = [
        ("apa", "apa"),
        ("chicago-note", "chicago-notes-bibliography"),
        ("chicago-full", "chicago-notes-bibliography"),
        ("chicago", "chicago-author-date"),
        ("modern-language-association", "modern-language-association"),
        ("mla", "modern-language-association"),
        ("harvard", "harvard-cite-them-right"),
        ("ieee", "ieee"),
        ("vancouver", "elsevier-vancouver"),
        ("nature", "nature"),
        ("american-medical-association", "american-medical-association"),
        ("american-psychological-association", "apa"),
        ("turabian", "chicago-notes-bibliography"),
        ("iso690", "iso690-author-date-en"),
        ("springer", "springer-basic-author-date"),
        ("elsevier", "elsevier-harvard"),
    ];
    family.iter().find(|(p, _)| s.starts_with(p)).map(|(_, k)| (*k).to_string()).unwrap_or_default()
}

/// Word's style names and Key's.
const WORD_STYLES: [(&str, &str); 9] = [
    ("APA", "apa"),
    ("Chicago", "chicago-author-date"),
    ("Harvard (Anglia)", "harvard-anglia-ruskin-university"),
    ("Harvard - Anglia", "harvard-anglia-ruskin-university"),
    ("IEEE", "ieee"),
    ("MLA", "modern-language-association"),
    ("ISO 690 (author-date)", "iso690-author-date-en"),
    ("ISO 690 (numerical)", "iso690-numeric-en"),
    ("Turabian", "chicago-author-date"),
];

fn key_style_for_word(name: &str) -> String {
    let n = name.trim().trim_start_matches('\\').trim_end_matches(".xsl");
    WORD_STYLES
        .iter()
        .find(|(w, _)| w.eq_ignore_ascii_case(n) || n.to_ascii_uppercase().starts_with(&w.to_ascii_uppercase()))
        .map(|(_, k)| (*k).to_string())
        .unwrap_or_default()
}

fn word_style_for_key(style: &str) -> Option<&'static str> {
    let exact = WORD_STYLES.iter().find(|(_, k)| *k == style).map(|(w, _)| *w);
    exact.or_else(|| {
        [("apa", "APA"), ("chicago", "Chicago"), ("harvard", "Harvard (Anglia)"), ("ieee", "IEEE"), ("modern-language", "MLA")]
            .iter()
            .find(|(p, _)| style.starts_with(p))
            .map(|(_, w)| *w)
    })
}

fn attr_in<'a>(xml: &'a str, tag: &str, name: &str) -> Option<&'a str> {
    let at = xml.find(&format!("<{tag} "))?;
    let rest = &xml[at..];
    let end = rest.find('>')?;
    let head = &rest[..end];
    let key = format!("{name}=\"");
    let s = head.find(&key)? + key.len();
    let e = head[s..].find('"')? + s;
    Some(&head[s..e])
}

fn set_attr_in(xml: &str, tag: &str, name: &str, value: &str) -> String {
    let Some(at) = xml.find(&format!("<{tag} ")) else { return xml.to_string() };
    let Some(end) = xml[at..].find('>').map(|e| e + at) else { return xml.to_string() };
    let head = &xml[at..end];
    let key = format!("{name}=\"");
    let new_head = match head.find(&key) {
        Some(s) => {
            let s = s + key.len();
            let e = head[s..].find('"').map_or(head.len(), |e| e + s);
            format!("{}{}{}", &head[..s], cite::xml_escape(value).replace('"', "&quot;"), &head[e..])
        }
        None => {
            let trimmed = head.trim_end_matches('/');
            let slash = &head[trimmed.len()..];
            format!("{trimmed} {name}=\"{}\"{slash}", cite::xml_escape(value).replace('"', "&quot;"))
        }
    };
    format!("{}{}{}", &xml[..at], new_head, &xml[end..])
}

fn zotero_prefs(doc: &Document) -> String {
    let mut out = String::new();
    for i in 1.. {
        match doc.custom_prop(&format!("ZOTERO_PREF_{i}")) {
            Some(v) => out.push_str(v),
            None => break,
        }
        if i > 10_000 {
            break;
        }
    }
    out
}

/// The document's own style and locale for its format.
fn doc_style(doc: &Document, format: &str) -> (Option<String>, Option<String>) {
    match format {
        "zotero" => {
            let p = zotero_prefs(doc);
            (attr_in(&p, "style", "id").map(str::to_string), attr_in(&p, "style", "locale").map(str::to_string).filter(|l| !l.is_empty()))
        }
        "mendeley" => (
            ["Mendeley Citation Style_1", "MENDELEY_CITATION_STYLE"]
                .iter()
                .find_map(|n| doc.custom_prop(n))
                .map(str::to_string)
                .filter(|s| !s.is_empty()),
            None,
        ),
        "word" => (doc.settings.bib_style.clone(), None),
        _ => (None, None),
    }
}

fn key_style_of(format: &str, style: Option<&str>) -> String {
    match (format, style) {
        ("word", Some(s)) => key_style_for_word(s),
        (_, Some(s)) => key_style_for_csl(s),
        _ => String::new(),
    }
}

/// Writes Key's style `style` (and `locale`) into the document's own preferences.
fn set_doc_style(d: &mut Document, format: &str, style: &str, locale: Option<&str>) {
    if style.is_empty() {
        return;
    }
    let url = format!("http://www.zotero.org/styles/{style}");
    match format {
        "zotero" => {
            let mut p = zotero_prefs(d);
            if p.is_empty() {
                p = format!(
                    "<data data-version=\"3\" zotero-version=\"7.0\"><session id=\"{}\"/><style id=\"{url}\" locale=\"{}\" hasBibliography=\"1\" bibliographyStyleHasBeenSet=\"1\"/><prefs><pref name=\"fieldType\" value=\"Field\"/></prefs></data>",
                    fresh_id(8),
                    cite::xml_escape(locale.unwrap_or("en-US"))
                );
            } else {
                p = set_attr_in(&p, "style", "id", &url);
                if let Some(l) = locale {
                    p = set_attr_in(&p, "style", "locale", l);
                }
            }
            wordcraft_zotero::fields::set_prefs(d, &p);
        }
        "mendeley" => {
            let mut set = false;
            if d.custom_prop("Mendeley Citation Style_1").is_some() {
                d.set_custom_prop("Mendeley Citation Style_1", &url);
                set = true;
            }
            if d.custom_prop("MENDELEY_CITATION_STYLE").is_some() {
                d.set_custom_prop("MENDELEY_CITATION_STYLE", &format!("https://www.zotero.org/styles/{style}"));
                set = true;
            }
            if !set {
                d.set_custom_prop("Mendeley Citation Style_1", &url);
            }
        }
        "word" => {
            if let Some(w) = word_style_for_key(style) {
                d.settings.bib_style = Some(w.to_string());
            }
        }
        _ => {}
    }
}

// ── Reading the originals ────────────────────────────────────────────────────

fn s_of(v: Option<&Value>) -> Option<String> {
    match v? {
        Value::String(s) => Some(s.clone()).filter(|s| !s.is_empty()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// A CSL citation item's locator, prefix, suffix… as Key cites them.
fn csl_ref(it: &Value) -> CiteItemRef {
    CiteItemRef {
        id: String::new(),
        locator: s_of(it.get("locator")),
        label: s_of(it.get("label")),
        prefix: s_of(it.get("prefix")),
        suffix: s_of(it.get("suffix")),
        suppress_author: it.get("suppress-author").and_then(Value::as_bool).filter(|b| *b),
        author_only: it.get("author-only").and_then(Value::as_bool).filter(|b| *b),
        narrative: None,
    }
}

/// Each work of a citation: as Key cites it, its CSL-JSON, its record in the manager's form.
fn works_of(doc: &Document, f: &Found, form: &Form) -> Option<Vec<(CiteItemRef, Value, Value)>> {
    let mut out = Vec::new();
    match f.kind {
        "zotero" | "mendeley" => {
            let v = match form {
                Form::Control => cite::decode_base64_json(f.key.strip_prefix(cite::MENDELEY_CITE_TAG)?)?,
                _ => cite::json_in(&f.key)?,
            };
            for it in v.get("citationItems").and_then(Value::as_array)? {
                let csl = it.get("itemData").filter(|d| d.is_object())?.clone();
                out.push((csl_ref(it), csl, it.clone()));
            }
        }
        "endnote" => {
            for block in f.key.split("<Cite").skip(1) {
                let inner = block.split("</Cite>").next().unwrap_or(block);
                let raw = format!("<Cite{inner}</Cite>");
                // A citation Key wrote has no record number yet: read it all the same.
                let src = if raw.contains("<RecNum>") {
                    raw.clone()
                } else {
                    raw.replacen("<Cite>", &format!("<Cite><RecNum>key{}</RecNum>", hash(&raw)), 1)
                };
                let (items, embedded) = cite::endnote_items(&src);
                let (r, e) = (items.into_iter().next()?, embedded.into_iter().next()?);
                if e.get("title").is_none() && e.get("author").is_none() {
                    return None;
                }
                out.push((r, e, Value::String(raw)));
            }
        }
        "word" => {
            let (items, embedded) = cite::word_items(doc, &f.key);
            for r in items {
                let e = embedded.iter().find(|e| csl_id(e).as_deref() == Some(r.id.as_str()))?.clone();
                let tag = r.id.strip_prefix("word:").unwrap_or(&r.id).to_string();
                out.push((r, e, Value::String(tag)));
            }
        }
        _ => return None,
    }
    (!out.is_empty()).then_some(out)
}

fn original_of(doc: &Document, f: &Found) -> Option<(Original, Vec<Value>)> {
    let (a, b) = &f.whole;
    if a.story != b.story || a.path != b.path || f.text.trim().is_empty() || !can_write(f.kind) {
        return None;
    }
    let form = if let Some(name) = &f.bref {
        Form::Bookmark(name.clone())
    } else if f.simple {
        Form::Simple
    } else if f.key.starts_with(cite::MENDELEY_CITE_TAG) {
        Form::Control
    } else {
        Form::Range
    };
    let works = works_of(doc, f, &form)?;
    let mut o =
        Original { kind: f.kind, form, frag: doc.copy_range(a, b), code: f.key.clone(), items: Vec::new(), identities: Vec::new(), raw: Vec::new() };
    let mut csls = Vec::new();
    for (mut r, mut csl, raw) in works {
        let id = doc_id_for(&csl);
        o.identities.push(work_identity(&csl).unwrap_or_else(|| id.clone()));
        csl["id"] = json!(id);
        r.id = id;
        o.items.push(r);
        o.raw.push(raw);
        csls.push(csl);
    }
    Some((o, csls))
}

/// Text props of a citation's text, for the link put in its place.
fn base_props(doc: &Document, f: &Found) -> Option<CharProps> {
    doc.para(f.text_range.0.story, &f.text_range.0.path).map(|p| {
        let off = if f.simple { f.whole.0.off } else { f.text_range.0.off };
        CharProps { link: None, del: None, ..p.props_of_char(off).clone() }
    })
}

/// Whether a bibliography field is this manager's.
fn bib_kind(instr: &str) -> Option<&'static str> {
    let up = instr.trim().to_ascii_uppercase();
    if up.starts_with("ADDIN ZOTERO_BIBL") {
        Some("zotero")
    } else if up.starts_with("ADDIN MENDELEY BIBLIOGRAPHY") || (up.starts_with("ADDIN") && up.contains("CSL_BIBLIOGRAPHY")) {
        Some("mendeley")
    } else if up.starts_with("ADDIN EN.REFLIST") {
        Some("endnote")
    } else if up.split_whitespace().next() == Some("BIBLIOGRAPHY") {
        Some("word")
    } else {
        None
    }
}

fn visible(s: &str) -> bool {
    s.chars().any(|c| c != OBJ && !c.is_whitespace())
}

/// The bibliography's paragraphs' text (markers left out).
fn bib_text(doc: &Document) -> Option<String> {
    let (story, first, last) = cite::bibliography(doc)?;
    let len = doc.para(story, &last).map_or(0, |p| p.text.len());
    Some(cite::plain_between(doc, &Pos { story, path: first, off: 0 }, &Pos { story, path: last, off: len }))
}

/// The manager's bibliography field becomes Key's bibliography block (its paragraphs between
/// `_Key_Bibliography`'s ends), when the field holds whole paragraphs.
fn adopt_bibliography(doc: &mut Document, format: &str) -> Option<Bib> {
    if cite::bibliography(doc).is_some() {
        return None;
    }
    for story in cite::stories(doc) {
        for r in doc.field_ranges(story) {
            if bib_kind(&r.instr) != Some(format) || r.depth > 0 {
                continue;
            }
            let (p, q) = (doc.para(story, &r.start.path)?, doc.para(story, &r.end.path)?);
            let obj = OBJ.len_utf8();
            if visible(p.text.get(..r.start.off).unwrap_or("x")) || visible(q.text.get(r.end.off + obj..).unwrap_or("x")) {
                return None;
            }
            let base = CharProps { link: None, ..p.props_of_char(r.start.off).clone() };
            let end = r.end.clone();
            doc.insert_object(&end, InlineObject::BookmarkEnd { name: cite::BIB_BOOKMARK.into() }, &base).ok()?;
            let after = Pos { off: r.start.off + obj, ..r.start.clone() };
            doc.insert_object(&after, InlineObject::BookmarkStart { name: cite::BIB_BOOKMARK.into() }, &base).ok()?;
            return Some(Bib { instr: r.instr.clone(), text: bib_text(doc).unwrap_or_default() });
        }
    }
    None
}

fn tally(found: &[Found]) -> Vec<(&'static str, String, usize)> {
    let mut counts: Vec<(&'static str, String, usize)> = Vec::new();
    for f in found.iter().filter(|f| f.kind != "key") {
        let name =
            if f.kind == "other" { crate::managers::other_manager(&f.key).unwrap_or_else(|| "Other".into()) } else { manager_name(f.kind).into() };
        match counts.iter_mut().find(|c| c.0 == f.kind && c.1 == name) {
            Some(c) => c.2 += 1,
            None => counts.push((f.kind, name, 1)),
        }
    }
    counts
}

/// Turns a file's other managers' citations into Key citations for the session (see the
/// module's docs). `None`: the file is Key's own (it carries Key's citation data), or cites with
/// no other manager.
pub fn open(doc: &mut Document) -> Option<RoundTrip> {
    let data = cite::get_data(doc);
    // A file Key saved in round-trip mode with Key citations left in it says so in its data.
    let saved_for = data.as_ref().and_then(|d| d.get("format")).and_then(Value::as_str).map(str::to_string);
    if data.is_some() && saved_for.as_deref().is_none_or(|f| f == "key") {
        return None;
    }
    let found = cite::find(doc);
    let counts = tally(&found);
    // The main format: the one the file was saved for, else the most citations (a format Key
    // writes first on a tie, then the first cited).
    let mut best: Option<&(&'static str, String, usize)> = counts.iter().find(|c| Some(c.0) == saved_for.as_deref());
    if best.is_none() {
        for c in &counts {
            let better = match best {
                None => true,
                Some(b) => c.2 > b.2 || (c.2 == b.2 && can_write(c.0) && !can_write(b.0)),
            };
            if better {
                best = Some(c);
            }
        }
    }
    let (format, manager, _) = best?.clone();
    let mut rt = RoundTrip {
        format,
        manager,
        support: support_of(format),
        converted: 0,
        kept: 0,
        originals: Vec::new(),
        key_hrefs: Vec::new(),
        style_at_open: None,
        doc_style: None,
        bib: None,
        parts: Vec::new(),
        control: None,
        bookmarks: format == "zotero" && zotero_prefs(doc).contains("name=\"fieldType\" value=\"Bookmark\""),
        marks: format == "zotero" && found.iter().any(|f| f.bref.as_deref().is_some_and(|b| b.starts_with(cite::ZOTERO_MARK))),
    };
    let key = cite::data_key(doc).unwrap_or_else(|| cite::DATA_PART.to_string());
    for k in [key, cite::EMBEDDED_PARTS.to_string(), cite::CUSTOM_XML_ROOTS.to_string()] {
        let v = doc.passthrough.get(&k).cloned();
        rt.parts.push((k, v));
    }
    let mut data = data.unwrap_or_else(|| json!({}));
    let mut items: Vec<Value> = data.get("items").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut plan: Vec<(Found, Original)> = Vec::new();
    for f in &found {
        if f.kind == "key" {
            rt.key_hrefs.push(f.href.clone().unwrap_or_default());
            continue;
        }
        match original_of(doc, f) {
            Some((o, csls)) => {
                for c in csls {
                    if !items.iter().any(|i| csl_id(i) == csl_id(&c)) {
                        items.push(c);
                    }
                }
                if o.form == Form::Control && rt.control.is_none() {
                    rt.control = o.frag.blocks.iter().filter_map(|b| b.as_para()).flat_map(|p| p.objects.iter()).find_map(|x| match x {
                        InlineObject::ControlStart { control } => Some((**control).clone()),
                        _ => None,
                    });
                }
                plan.push((f.clone(), o));
            }
            None => rt.kept += 1,
        }
    }
    // Last first, so the earlier positions stay where they are.
    let mut done = vec![false; plan.len()];
    for (n, (f, o)) in plan.iter().enumerate().rev() {
        let Ok(href) = cite_href(&o.items) else { continue };
        let href = format!("{href}{MARK}{n}");
        let base = base_props(doc, f);
        let Ok(at) = doc.delete_range(&f.whole.0, &f.whole.1) else { continue };
        if cite::replace_text(doc, &at, &at, &f.text, Some(&href), base).is_err() {
            // Put it back as it was.
            let _ = doc.insert_fragment(&at, &o.frag);
            continue;
        }
        done[n] = true;
    }
    rt.converted = done.iter().filter(|d| **d).count();
    rt.kept += plan.len() - rt.converted;
    // Originals keep their numbers (a failed one is never referred to).
    rt.originals = plan.into_iter().map(|(_, o)| o).collect();
    if can_write(format) {
        rt.bib = adopt_bibliography(doc, format);
    }
    let (style, locale) = doc_style(doc, format);
    rt.doc_style = style.clone();
    let key_style = key_style_of(format, style.as_deref());
    if !key_style.is_empty() {
        data["style"] = json!(key_style);
        // The document's own style when Key ships it; otherwise the session's first style
        // (Key may have the document's style installed) is the one it started with.
        let exact = format == "word" || style.as_deref().is_some_and(|s| short_id(s) == key_style);
        if exact {
            rt.style_at_open = Some(key_style);
        }
    }
    if let Some(l) = locale {
        data["locale"] = json!(l);
    }
    if let Some(o) = data.as_object_mut() {
        o.remove("format");
        o.remove("roundTrip");
        o.remove("rendered");
    }
    data["items"] = json!(items);
    cite::set_data(doc, &data);
    Some(rt)
}

/// The original a round-trip address names.
pub fn mark_of(href: &str) -> Option<usize> {
    href.rsplit_once(MARK).and_then(|(_, n)| n.parse().ok())
}

pub fn strip_mark(href: &str) -> &str {
    href.rsplit_once(MARK).filter(|(_, n)| n.parse::<usize>().is_ok()).map_or(href, |(h, _)| h)
}

/// A round-trip citation edited to a new address keeps its original's mark.
pub fn carry_mark(old: Option<&str>, new: &str) -> String {
    match old.and_then(mark_of) {
        Some(n) if !new.contains('#') => format!("{new}{MARK}{n}"),
        _ => new.to_string(),
    }
}

impl RoundTrip {
    /// What `cite.getData` says about it (`roundTrip`).
    pub fn info(&self) -> Value {
        let m = &self.manager;
        let notice = match self.support {
            "full" => format!("{m} document — citations stay {m}-compatible."),
            "partial" => format!(
                "{m} document — citations stay {m}-compatible. New citations carry their details but no {m} record: {m} shows them unformatted until they are linked to its library."
            ),
            _ => format!("{m} citations stay as they are; new citations are Key citations, which {m} doesn't read."),
        };
        let mut v = json!({
            "format": self.format,
            "manager": m,
            "support": self.support,
            "converted": self.converted,
            "kept": self.kept,
            "notice": notice,
        });
        if let Some(s) = &self.doc_style {
            v["docStyle"] = json!(s);
            let short = if self.format == "word" { key_style_for_word(s) } else { short_id(s) };
            if !short.is_empty() {
                v["styleId"] = json!(short);
            }
        }
        v
    }

    /// The manager a citation (by its address) is saved back as.
    pub fn origin_of(&self, href: &str) -> Option<String> {
        match mark_of(href).and_then(|n| self.originals.get(n)) {
            Some(o) => Some(manager_name(o.kind).to_string()),
            None if can_write(self.format) && !self.key_hrefs.iter().any(|h| h == href) => Some(self.manager.clone()),
            None => None,
        }
    }

    /// The style Key formats with is known now: the first one set is the session's own.
    pub fn saw_style(&mut self, style: Option<&str>) {
        if self.style_at_open.is_none()
            && let Some(s) = style.filter(|s| !s.is_empty())
        {
            self.style_at_open = Some(s.to_string());
        }
    }

    /// An export for another manager than the document's: nothing of its own to keep.
    /// A document whose citations are saved in `format` from now on (`zotero` or `endnote`):
    /// every Key citation in it is written in that format on save, the ones there already too.
    pub fn for_format(format: &str) -> Option<RoundTrip> {
        match format {
            "zotero" => Some(RoundTrip::blank("zotero")),
            "endnote" => Some(RoundTrip::blank("endnote")),
            _ => None,
        }
    }

    fn blank(format: &'static str) -> RoundTrip {
        RoundTrip {
            format,
            manager: manager_name(format).into(),
            support: support_of(format),
            converted: 0,
            kept: 0,
            originals: Vec::new(),
            key_hrefs: Vec::new(),
            style_at_open: Some(String::new()),
            doc_style: None,
            bib: None,
            parts: Vec::new(),
            control: None,
            bookmarks: false,
            marks: false,
        }
    }

    /// The document as saved: its citations back in the manager's format (see the module's
    /// docs). On a failure the document is saved as Key's (nothing is lost).
    pub fn write_back(&self, src: &Document) -> Document {
        match self.convert(src, false) {
            Ok(d) => d,
            Err(e) => {
                log::warn!("round trip: saving the citations as {} failed, saved as Key citations: {e}", self.manager);
                src.clone()
            }
        }
    }

    fn convert(&self, src: &Document, export: bool) -> Result<Document, String> {
        let mut d = src.clone();
        let data = cite::get_data(&d).unwrap_or_else(|| json!({}));
        let csl = csl_by_id(&data);
        let style_now = data.get("style").and_then(Value::as_str).unwrap_or("").to_string();
        let locale = data.get("locale").and_then(Value::as_str).map(str::to_string);
        let style_changed = self.style_at_open.as_deref().is_some_and(|s| s != style_now) && !style_now.is_empty();
        let records = Records::new(&self.originals);
        let found = cite::find(&d);
        let mut used = vec![false; self.originals.len()];
        let mut key_left: Vec<&str> = self.key_hrefs.iter().map(String::as_str).collect();
        enum Act {
            Restore(usize, bool),
            New,
            /// A Key citation the file had.
            KeepOriginal,
            /// One Key writes as Key's (a manager it doesn't write).
            Keep,
        }
        let mut acts: Vec<(&Found, Act)> = Vec::new();
        for f in found.iter().filter(|f| f.kind == "key") {
            let href = f.href.as_deref().unwrap_or("");
            let mark = mark_of(href).filter(|n| *n < used.len() && !used[*n]);
            let act = if let Some(n) = mark {
                used[n] = true;
                let edited = style_changed || !same_works(&self.originals[n], &items_of_href(href), &csl);
                Act::Restore(n, edited)
            } else if let Some(k) = key_left.iter().position(|h| *h == strip_mark(href)) {
                key_left.remove(k);
                Act::KeepOriginal
            } else if can_write(self.format) {
                Act::New
            } else {
                Act::Keep
            };
            acts.push((f, act));
        }
        let mut new_sources: Vec<Source> = Vec::new();
        for (f, act) in acts.iter().rev() {
            let href = f.href.as_deref().unwrap_or("");
            let items = items_of_href(href);
            match act {
                Act::Restore(n, edited) => {
                    let o = &self.originals[*n];
                    let at = d.delete_range(&f.whole.0, &f.whole.1).map_err(|e| e.to_string())?;
                    let end = d.insert_fragment(&at, &o.frag).map_err(|e| e.to_string())?;
                    if *edited {
                        let code = self.code_for(o.kind, &o.form, Some(o), &items, &f.text, f.note, &records, &csl, &d, &mut new_sources);
                        rewrite_original(&mut d, &at, &end, &o.form, &code, &f.text)?;
                    }
                }
                Act::New => {
                    let base = base_props(&d, f).unwrap_or_default();
                    let form = self.new_form();
                    let code = self.code_for(self.format, &form, None, &items, &f.text, f.note, &records, &csl, &d, &mut new_sources);
                    let at = d.delete_range(&f.whole.0, &f.whole.1).map_err(|e| e.to_string())?;
                    self.insert_new(&mut d, &at, &form, &code, &f.text, &base)?;
                }
                Act::Keep if mark_of(href).is_some() => {
                    cite::replace_text(&mut d, &f.whole.0, &f.whole.1, &f.text, Some(strip_mark(href)), None)?;
                }
                Act::Keep | Act::KeepOriginal => {}
            }
        }
        // Key citations of Key's own making stay in the file: their data has to come along.
        let keys_left = acts.iter().any(|(_, a)| matches!(a, Act::Keep));
        // New Word sources, once each.
        for s in new_sources {
            if !d.sources.iter().any(|x| x.tag == s.tag) {
                d.sources.push(s);
            }
        }
        // Citations taken out: a bookmarks-mode one's code goes too.
        for (o, u) in self.originals.iter().zip(&used) {
            if let (false, Form::Bookmark(name)) = (u, &o.form) {
                cite::drop_bookmark_code(&mut d, name);
            }
        }
        if can_write(self.format) {
            self.bibliography_back(&mut d)?;
        }
        if style_changed || (export && !style_now.is_empty()) {
            set_doc_style(&mut d, self.format, &style_now, locale.as_deref());
        }
        if keys_left {
            // Key citations stay: so does their data, saying which format the file is for.
            let mut data = data;
            data["format"] = json!(self.format);
            cite::set_data(&mut d, &data);
        } else if export {
            remove_data_part(&mut d);
        } else {
            for (k, v) in &self.parts {
                match v {
                    Some(b) => {
                        d.passthrough.insert(k.clone(), b.clone());
                    }
                    None => {
                        d.passthrough.remove(k);
                    }
                }
            }
        }
        Ok(d)
    }

    /// How a new citation is written: as the document's own ones are.
    fn new_form(&self) -> Form {
        match self.format {
            "word" => Form::Simple,
            "zotero" if self.marks => Form::Bookmark(format!("{}RND{}", cite::ZOTERO_MARK, fresh_id(10))),
            "zotero" if self.bookmarks => Form::Bookmark(format!("{ZOTERO_BREF}{}", fresh_id(12))),
            "mendeley" if self.control.is_some() && !self.originals.iter().any(|o| o.kind == "mendeley" && o.form == Form::Range) => Form::Control,
            _ => Form::Range,
        }
    }

    /// The manager's code for a citation of `items` shown as `text`: an edited original's
    /// (its other records kept), or a new one.
    #[allow(clippy::too_many_arguments)]
    fn code_for(
        &self,
        kind: &str,
        form: &Form,
        o: Option<&Original>,
        items: &[CiteItemRef],
        text: &str,
        note: u32,
        records: &Records,
        csl: &HashMap<String, Value>,
        d: &Document,
        new_sources: &mut Vec<Source>,
    ) -> String {
        match kind {
            "zotero" | "mendeley" => {
                let base = o.and_then(|o| match &o.form {
                    Form::Control => o.code.strip_prefix(cite::MENDELEY_CITE_TAG).and_then(cite::decode_base64_json),
                    _ => cite::json_in(&o.code),
                });
                let j = csl_citation(kind, form, base, items, text, note, records, csl);
                let body = serde_json::to_string(&j).unwrap_or_default();
                match form {
                    Form::Control => format!("{}{}", cite::MENDELEY_CITE_TAG, base64::engine::general_purpose::STANDARD.encode(body.as_bytes())),
                    Form::Bookmark(_) => format!("ZOTERO_ITEM CSL_CITATION {body}"),
                    _ => {
                        let (pre, post) = match o {
                            Some(o) => around_json(&o.code),
                            None if kind == "zotero" => (" ADDIN ZOTERO_ITEM CSL_CITATION ".to_string(), " ".to_string()),
                            None => (" ADDIN CSL_CITATION ".to_string(), " ".to_string()),
                        };
                        format!("{pre}{body}{post}")
                    }
                }
            }
            "endnote" => {
                let cites: String = items
                    .iter()
                    .enumerate()
                    .map(|(i, it)| {
                        let shown = (i == 0).then_some(text);
                        match records.find("endnote", it, csl).and_then(Value::as_str) {
                            Some(raw) => endnote_cite_update(raw, it, shown),
                            None => endnote_cite_new(it, csl.get(&it.id), shown),
                        }
                    })
                    .collect();
                let (pre, post) = match o {
                    Some(o) => {
                        let a = o.code.find("<EndNote>").unwrap_or(0);
                        let b = o.code.rfind("</EndNote>").map_or(o.code.len(), |b| b + "</EndNote>".len());
                        (o.code[..a].to_string(), o.code[b..].to_string())
                    }
                    None => (" ADDIN EN.CITE ".to_string(), " ".to_string()),
                };
                let pre = if pre.trim().is_empty() { " ADDIN EN.CITE ".to_string() } else { pre };
                format!("{pre}<EndNote>{cites}</EndNote>{post}")
            }
            "word" => {
                let lcid = o
                    .and_then(|o| {
                        let w: Vec<&str> = o.code.split_whitespace().collect();
                        w.iter().position(|x| x.eq_ignore_ascii_case("\\l")).and_then(|i| w.get(i + 1)).map(|s| s.to_string())
                    })
                    .unwrap_or_else(|| "1033".into());
                let mut tags = Vec::new();
                for it in items {
                    let tag = match records.find("word", it, csl).and_then(Value::as_str) {
                        Some(t) => t.to_string(),
                        None => {
                            let s = word_source(d, new_sources, csl.get(&it.id), &it.id);
                            let t = s.tag.clone();
                            if !new_sources.iter().any(|x| x.tag == t) {
                                new_sources.push(s);
                            }
                            t
                        }
                    };
                    tags.push(tag);
                }
                let first = items.first().cloned().unwrap_or_default();
                let mut code = format!(" CITATION {} \\l {lcid} ", tags.first().cloned().unwrap_or_default());
                if let Some(p) = first.locator.as_deref().filter(|p| !p.is_empty()) {
                    code.push_str(&format!("\\p {} ", quote_word(p)));
                }
                if let Some(p) = first.prefix.as_deref().filter(|p| !p.is_empty()) {
                    code.push_str(&format!("\\f {} ", quote_word(p)));
                }
                if let Some(p) = first.suffix.as_deref().filter(|p| !p.is_empty()) {
                    code.push_str(&format!("\\s {} ", quote_word(p)));
                }
                if first.suppress_author == Some(true) {
                    code.push_str("\\n ");
                }
                for t in tags.iter().skip(1) {
                    code.push_str(&format!("\\m {t} "));
                }
                code
            }
            _ => String::new(),
        }
    }

    fn insert_new(&self, d: &mut Document, at: &Pos, form: &Form, code: &str, text: &str, base: &CharProps) -> Result<(), String> {
        let e = |e: wordcraft_doc::DocError| e.to_string();
        match form {
            Form::Simple => {
                let field = InlineObject::Field {
                    instr: code.to_string(),
                    result: text.to_string(),
                    locked: false,
                    dirty: false,
                    code: false,
                    form: String::new(),
                };
                d.insert_object(at, field, base).map_err(e)?;
            }
            Form::Range => {
                let cur = d.insert_object(at, InlineObject::FieldStart { instr: code.to_string(), locked: false, dirty: false }, base).map_err(e)?;
                let cur = d.insert_text(&cur, text, base).map_err(e)?;
                d.insert_object(&cur, InlineObject::FieldEnd, base).map_err(e)?;
            }
            Form::Control => {
                let mut c = self.control.clone().unwrap_or_default();
                c.tag = code.to_string();
                c.id = Some(-(1_000_000_000 + (u32::from_str_radix(&fresh_id(6).to_ascii_lowercase(), 36).unwrap_or(1) % 1_000_000_000) as i64));
                let cur = d.insert_object(at, InlineObject::ControlStart { control: Box::new(c) }, base).map_err(e)?;
                let cur = d.insert_text(&cur, text, base).map_err(e)?;
                d.insert_object(&cur, InlineObject::ControlEnd, base).map_err(e)?;
            }
            Form::Bookmark(name) => {
                let mark = name.starts_with(cite::ZOTERO_MARK);
                let name = if mark { mark_name(code, name) } else { name.clone() };
                let cur = d.insert_object(at, InlineObject::BookmarkStart { name: name.clone() }, base).map_err(e)?;
                let cur = d.insert_text(&cur, text, base).map_err(e)?;
                d.insert_object(&cur, InlineObject::BookmarkEnd { name: name.clone() }, base).map_err(e)?;
                if !mark {
                    set_bookmark_code(d, &name, code);
                }
            }
        }
        Ok(())
    }

    /// Key's bibliography block back in the manager's field: as the file had it when its text is
    /// the same, else around Key's entries.
    fn bibliography_back(&self, d: &mut Document) -> Result<(), String> {
        let Some((story, first, last)) = cite::bibliography(d) else { return Ok(()) };
        let now = bib_text(d).unwrap_or_default();
        let field_left = d
            .para(story, &first)
            .is_some_and(|p| p.objects.iter().any(|o| matches!(o, InlineObject::FieldStart { instr, .. } if bib_kind(instr).is_some())));
        remove_bib_bookmarks(d, story);
        if field_left && self.bib.as_ref().is_some_and(|b| b.text == now) {
            return Ok(());
        }
        if field_left {
            // Edited by hand inside the manager's field: its field stays around it.
            return Ok(());
        }
        let instr = match (&self.bib, self.format) {
            (Some(b), _) => b.instr.clone(),
            (None, "zotero") => ZOTERO_BIBL.into(),
            (None, "mendeley") => MENDELEY_BIBL.into(),
            (None, "endnote") => ENDNOTE_BIBL.into(),
            (None, _) => WORD_BIBL.into(),
        };
        let last_len = d.para(story, &last).map_or(0, |p| p.text.len());
        let base = d.para(story, &first).map(|p| CharProps { link: None, ..p.props_of_char(0).clone() }).unwrap_or_default();
        let e = |e: wordcraft_doc::DocError| e.to_string();
        d.insert_object(&Pos { story, path: last.clone(), off: last_len }, InlineObject::FieldEnd, &base).map_err(e)?;
        d.insert_object(&Pos { story, path: first, off: 0 }, InlineObject::FieldStart { instr, locked: false, dirty: false }, &base).map_err(e)?;
        Ok(())
    }
}

fn remove_bib_bookmarks(d: &mut Document, story: StoryRef) {
    let obj = OBJ.len_utf8();
    let mut at: Vec<Pos> = Vec::new();
    for path in d.para_paths(story) {
        let Some(p) = d.para(story, &path) else { continue };
        for (off, o) in p.objects_with_offsets() {
            if matches!(o, InlineObject::BookmarkStart { name } | InlineObject::BookmarkEnd { name } if name == cite::BIB_BOOKMARK) {
                at.push(Pos { story, path: path.clone(), off });
            }
        }
    }
    for p in at.iter().rev() {
        let _ = d.delete_range(p, &Pos { off: p.off + obj, ..p.clone() });
    }
}

/// Key's citation data part out of the package (and out of its lists).
fn remove_data_part(d: &mut Document) {
    let Some(key) = cite::data_key(d) else { return };
    d.passthrough.remove(&key);
    for list in [cite::EMBEDDED_PARTS, cite::CUSTOM_XML_ROOTS] {
        if let Some(b) = d.passthrough.get(list) {
            let text = String::from_utf8_lossy(b).into_owned();
            let kept: String = text.lines().filter(|l| !l.split('\t').any(|f| f.eq_ignore_ascii_case(&key))).map(|l| format!("{l}\n")).collect();
            d.passthrough.insert(list.to_string(), Arc::new(kept.into_bytes()));
        }
    }
}

/// Same works (by id or identity), locators, prefixes and suffixes, in order.
fn same_works(o: &Original, now: &[CiteItemRef], csl: &HashMap<String, Value>) -> bool {
    o.items.len() == now.len()
        && o.items.iter().zip(&o.identities).zip(now).all(|((a, ident), b)| {
            let same_work = a.id == b.id || csl.get(&b.id).and_then(work_identity).is_some_and(|i| i == *ident);
            let (mut a, mut b) = (compact_item(a), compact_item(b));
            a.id.clear();
            b.id.clear();
            same_work && a == b
        })
}

/// The originals' records by work, to write a work the file already knew as it knew it.
struct Records {
    by: Vec<(&'static str, String, String, Value)>,
}

impl Records {
    fn new(originals: &[Original]) -> Records {
        let mut by = Vec::new();
        for o in originals {
            for ((it, ident), raw) in o.items.iter().zip(&o.identities).zip(&o.raw) {
                by.push((o.kind, it.id.clone(), ident.clone(), raw.clone()));
            }
        }
        Records { by }
    }
    fn find(&self, kind: &str, it: &CiteItemRef, csl: &HashMap<String, Value>) -> Option<&Value> {
        let ident = csl.get(&it.id).and_then(work_identity);
        self.by.iter().find(|(k, id, idt, _)| *k == kind && (*id == it.id || ident.as_deref() == Some(idt.as_str()))).map(|r| &r.3)
    }
}

/// The text of a field code before its JSON and after it.
fn around_json(code: &str) -> (String, String) {
    let a = code.find('{').unwrap_or(code.len());
    let b = code.rfind('}').map_or(code.len(), |b| b + 1);
    (code[..a].to_string(), code[b.max(a)..].to_string())
}

/// A work's CSL-JSON as another manager embeds it (Key's own bookkeeping left out).
fn embeddable(csl: &Value, id: &str) -> Value {
    let mut c = csl.clone();
    if let Some(o) = c.as_object_mut() {
        o.retain(|k, _| !k.starts_with('_'));
    }
    c["id"] = json!(id);
    c
}

fn set_or_remove(v: &mut Value, key: &str, value: Option<Value>) {
    if let Some(o) = v.as_object_mut() {
        match value {
            Some(x) => {
                o.insert(key.into(), x);
            }
            None => {
                o.remove(key);
            }
        }
    }
}

/// A CSL citation (Zotero's, Mendeley Desktop's or Mendeley Cite's) of `items`.
#[allow(clippy::too_many_arguments)]
fn csl_citation(
    kind: &str,
    form: &Form,
    base: Option<Value>,
    items: &[CiteItemRef],
    text: &str,
    note: u32,
    records: &Records,
    csl: &HashMap<String, Value>,
) -> Value {
    let control = *form == Form::Control;
    let mut j = base.filter(Value::is_object).unwrap_or_else(|| match (kind, control) {
        ("zotero", _) => json!({"citationID": fresh_id(8), "properties": {}, "citationItems": [], "schema": CSL_SCHEMA}),
        (_, true) => json!({
            "citationID": format!("MENDELEY_CITATION_{}", uuid()),
            "properties": {"noteIndex": 0},
            "isEdited": false,
            "manualOverride": {"isManuallyOverridden": false, "citeprocText": "", "manualOverrideText": ""},
            "citationTag": cite::MENDELEY_CITE_TAG,
            "citationItems": [],
        }),
        _ => json!({"citationID": format!("MENDELEY_CITATION_{}", uuid()), "citationItems": [], "mendeley": {}, "properties": {"noteIndex": 0}, "schema": CSL_SCHEMA}),
    });
    let list: Vec<Value> = items
        .iter()
        .enumerate()
        .map(|(i, it)| {
            let mut item = match records.find(kind, it, csl) {
                Some(raw) => raw.clone(),
                None => {
                    let data = csl.get(&it.id).map(|c| embeddable(c, &it.id)).unwrap_or_else(|| json!({"id": it.id, "type": "document"}));
                    if kind == "mendeley" {
                        let id = if control { uuid() } else { format!("ITEM-{}", i + 1) };
                        let mut d = data;
                        d["id"] = json!(id);
                        if control { json!({"id": id, "itemData": d, "isTemporary": false}) } else { json!({"id": id, "itemData": d}) }
                    } else {
                        json!({"id": it.id, "itemData": data})
                    }
                }
            };
            set_or_remove(&mut item, "locator", it.locator.clone().map(Value::String));
            set_or_remove(&mut item, "label", it.locator.as_ref().map(|_| Value::String(it.label.clone().unwrap_or_else(|| "page".into()))));
            set_or_remove(&mut item, "prefix", it.prefix.clone().map(Value::String));
            set_or_remove(&mut item, "suffix", it.suffix.clone().map(Value::String));
            set_or_remove(&mut item, "suppress-author", it.suppress_author.filter(|b| *b).map(Value::Bool));
            set_or_remove(&mut item, "author-only", it.author_only.filter(|b| *b).map(Value::Bool));
            item
        })
        .collect();
    j["citationItems"] = json!(list);
    if !j.get("properties").is_some_and(Value::is_object) {
        j["properties"] = json!({});
    }
    j["properties"]["noteIndex"] = json!(note);
    match (kind, control) {
        ("zotero", _) => {
            j["properties"]["formattedCitation"] = json!(text);
            j["properties"]["plainCitation"] = json!(text);
            set_or_remove(&mut j["properties"], "dontUpdate", None);
        }
        (_, true) => {
            j["isEdited"] = json!(false);
            if !j.get("manualOverride").is_some_and(Value::is_object) {
                j["manualOverride"] = json!({});
            }
            j["manualOverride"]["isManuallyOverridden"] = json!(false);
            j["manualOverride"]["citeprocText"] = json!(text);
            j["manualOverride"]["manualOverrideText"] = json!("");
        }
        _ => {
            if !j.get("mendeley").is_some_and(Value::is_object) {
                j["mendeley"] = json!({});
            }
            for k in ["formattedCitation", "plainTextFormattedCitation", "previouslyFormattedCitation"] {
                j["mendeley"][k] = json!(text);
            }
        }
    }
    j
}

fn esc(s: &str) -> String {
    cite::xml_escape(s)
}

/// Sets (or adds, before `before`) an element's text in an EndNote `<Cite>`.
fn set_cite_tag(xml: &str, tag: &str, value: Option<&str>, before: &[&str]) -> String {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    // Only the Cite's own children, not the record's.
    let head_end = xml.find("<record>").unwrap_or(xml.len());
    if let Some(a) = xml[..head_end].find(&open)
        && let Some(b) = xml[a..].find(&close).map(|b| b + a)
    {
        return match value {
            Some(v) => format!("{}{}{}", &xml[..a + open.len()], esc(v), &xml[b..]),
            None => format!("{}{}", &xml[..a], &xml[b + close.len()..]),
        };
    }
    let Some(v) = value else { return xml.to_string() };
    let at = before
        .iter()
        .filter_map(|t| xml[..head_end].find(&format!("<{t}>")))
        .min()
        .unwrap_or(head_end.min(xml.rfind("</Cite>").unwrap_or(xml.len())));
    format!("{}{open}{}{close}{}", &xml[..at], esc(v), &xml[at..])
}

fn endnote_cite_update(raw: &str, it: &CiteItemRef, shown: Option<&str>) -> String {
    let mut x = raw.to_string();
    x = set_cite_tag(&x, "Pages", it.locator.as_deref(), &["Prefix", "Suffix", "DisplayText", "record"]);
    x = set_cite_tag(&x, "Prefix", it.prefix.as_deref(), &["Suffix", "DisplayText", "record"]);
    x = set_cite_tag(&x, "Suffix", it.suffix.as_deref(), &["DisplayText", "record"]);
    match shown {
        Some(t) => set_cite_tag(&x, "DisplayText", Some(t), &["record"]),
        None => set_cite_tag(&x, "DisplayText", None, &[]),
    }
}

fn endnote_ref_type(t: &str) -> (&'static str, u32) {
    match t {
        "book" => ("Book", 6),
        "chapter" => ("Book Section", 5),
        "paper-conference" => ("Conference Proceedings", 10),
        "thesis" => ("Thesis", 32),
        "report" => ("Report", 27),
        "webpage" | "post-weblog" => ("Web Page", 12),
        "article-journal" | "article" => ("Journal Article", 17),
        _ => ("Generic", 13),
    }
}

fn names(csl: &Value, key: &str) -> Vec<(String, String)> {
    csl.get(key)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|a| match (a.get("family").and_then(Value::as_str), a.get("given").and_then(Value::as_str), a.get("literal").and_then(Value::as_str)) {
            (Some(f), g, _) => (f.to_string(), g.unwrap_or("").to_string()),
            (None, _, Some(l)) => (l.to_string(), String::new()),
            _ => (String::new(), String::new()),
        })
        .filter(|n| !n.0.is_empty())
        .collect()
}

fn str_field(csl: &Value, key: &str) -> Option<String> {
    s_of(csl.get(key))
}

/// A new EndNote `<Cite>` from Key's CSL-JSON: no record number (EndNote links it to its library
/// when citations are updated there).
fn endnote_cite_new(it: &CiteItemRef, csl: Option<&Value>, shown: Option<&str>) -> String {
    let empty = json!({});
    let c = csl.unwrap_or(&empty);
    let authors = names(c, "author");
    let year = year_of(c).unwrap_or_default();
    let mut x = String::from("<Cite>");
    if let Some((f, _)) = authors.first() {
        x.push_str(&format!("<Author>{}</Author>", esc(f)));
    }
    if !year.is_empty() {
        x.push_str(&format!("<Year>{}</Year>", esc(&year)));
    }
    for (tag, v) in [("Pages", &it.locator), ("Prefix", &it.prefix), ("Suffix", &it.suffix)] {
        if let Some(v) = v.as_deref().filter(|v| !v.is_empty()) {
            x.push_str(&format!("<{tag}>{}</{tag}>", esc(v)));
        }
    }
    if let Some(t) = shown {
        x.push_str(&format!("<DisplayText>{}</DisplayText>", esc(t)));
    }
    let (rname, rnum) = endnote_ref_type(c.get("type").and_then(Value::as_str).unwrap_or(""));
    x.push_str(&format!("<record><ref-type name=\"{rname}\">{rnum}</ref-type>"));
    if !authors.is_empty() {
        x.push_str("<contributors><authors>");
        for (f, g) in &authors {
            let n = if g.is_empty() { f.clone() } else { format!("{f}, {g}") };
            x.push_str(&format!("<author>{}</author>", esc(&n)));
        }
        x.push_str("</authors></contributors>");
    }
    x.push_str("<titles>");
    if let Some(t) = str_field(c, "title") {
        x.push_str(&format!("<title>{}</title>", esc(&t)));
    }
    if let Some(t) = str_field(c, "container-title") {
        x.push_str(&format!("<secondary-title>{}</secondary-title>", esc(&t)));
    }
    x.push_str("</titles>");
    for (tag, key) in [("pages", "page"), ("volume", "volume"), ("number", "issue"), ("publisher", "publisher"), ("pub-location", "publisher-place")]
    {
        if let Some(v) = str_field(c, key) {
            x.push_str(&format!("<{tag}>{}</{tag}>", esc(&v)));
        }
    }
    if !year.is_empty() {
        x.push_str(&format!("<dates><year>{}</year></dates>", esc(&year)));
    }
    if let Some(v) = str_field(c, "ISBN").or_else(|| str_field(c, "ISSN")) {
        x.push_str(&format!("<isbn>{}</isbn>", esc(&v)));
    }
    if let Some(v) = str_field(c, "DOI") {
        x.push_str(&format!("<electronic-resource-num>{}</electronic-resource-num>", esc(&v)));
    }
    if let Some(v) = str_field(c, "URL") {
        x.push_str(&format!("<urls><related-urls><url>{}</url></related-urls></urls>", esc(&v)));
    }
    x.push_str("</record></Cite>");
    x
}

fn quote_word(s: &str) -> String {
    if s.contains(char::is_whitespace) || s.contains('"') { format!("\"{}\"", s.replace('"', "'")) } else { s.to_string() }
}

/// A Word source for a work Word's sources don't have yet (a fresh tag).
fn word_source(d: &Document, pending: &[Source], csl: Option<&Value>, id: &str) -> Source {
    let empty = json!({});
    let c = csl.unwrap_or(&empty);
    let authors = names(c, "author");
    let year = year_of(c).unwrap_or_default();
    let stem: String = authors.first().map(|a| a.0.clone()).unwrap_or_else(|| "Src".into()).chars().filter(|c| c.is_alphanumeric()).take(3).collect();
    let yy: String = year.chars().rev().take(2).collect::<Vec<_>>().into_iter().rev().collect();
    let taken = |t: &str| d.sources.iter().chain(pending).any(|s| s.tag == t);
    // The same work asked for twice in one save: its first source.
    let key_tag = format!("Key{}", hash(id));
    if let Some(s) = pending.iter().find(|s| s.title == str_field(c, "title").unwrap_or_default() && s.tag.starts_with(&format!("{stem}{yy}"))) {
        return s.clone();
    }
    let mut tag = format!("{stem}{yy}");
    if tag.is_empty() || taken(&tag) {
        tag = (1..).map(|n| format!("{stem}{yy}{n}")).find(|t| !taken(t)).unwrap_or(key_tag);
    }
    let kind = match c.get("type").and_then(Value::as_str).unwrap_or("") {
        "article-journal" | "article" => "JournalArticle",
        "article-magazine" | "article-newspaper" => "ArticleInAPeriodical",
        "book" => "Book",
        "chapter" => "BookSection",
        "paper-conference" => "ConferenceProceedings",
        "report" => "Report",
        "webpage" | "post-weblog" => "InternetSite",
        _ => "Misc",
    };
    Source {
        tag,
        kind: kind.into(),
        author: authors.iter().map(|(f, g)| if g.is_empty() { f.clone() } else { format!("{f}, {g}") }).collect::<Vec<_>>().join("; "),
        title: str_field(c, "title").unwrap_or_default(),
        year,
        publisher: str_field(c, "publisher").unwrap_or_default(),
        city: str_field(c, "publisher-place").unwrap_or_default(),
        journal: str_field(c, "container-title").unwrap_or_default(),
        volume: str_field(c, "volume").unwrap_or_default(),
        issue: str_field(c, "issue").unwrap_or_default(),
        pages: str_field(c, "page").unwrap_or_default(),
        url: str_field(c, "URL").unwrap_or_default(),
        doi: str_field(c, "DOI").unwrap_or_default(),
        ..Default::default()
    }
}

/// A reference mark's name for `code`: the code, then the ` RND<id>` of `old` (or a new one).
fn mark_name(code: &str, old: &str) -> String {
    let rnd = old.rfind(" RND").map(|i| old[i..].to_string()).or_else(|| old.rfind("RND").map(|i| format!(" {}", &old[i..])));
    format!("{}{}", code.trim(), rnd.unwrap_or_else(|| format!(" RND{}", fresh_id(10))))
}

/// `cite.zoteroField {items: [CiteItemRef], csl: [CSL-JSON], text, noteIndex?}`: a Zotero
/// citation as Key's Word and LibreOffice add-ins insert it, so a file they wrote opens in
/// round-trip mode (and in Zotero) as Zotero's: `code` for Word's field (`ADDIN ZOTERO_ITEM
/// CSL_CITATION {…}`), `mark` for LibreOffice's reference mark (the same, with ` RND<id>`).
pub fn zotero_field_command(a: &Value) -> Result<Value, String> {
    let items: Vec<CiteItemRef> = serde_json::from_value(a.get("items").cloned().unwrap_or(json!([]))).map_err(|e| format!("items: {e}"))?;
    if items.is_empty() {
        return Err("name the works to cite (`items`)".into());
    }
    let csl: Vec<Value> = a.get("csl").and_then(Value::as_array).cloned().unwrap_or_default();
    let text = a.get("text").and_then(Value::as_str).ok_or("`text` is required")?;
    let note = a.get("noteIndex").and_then(Value::as_u64).unwrap_or(0) as u32;
    let (code, mark) = zotero_field(&items, &csl, text, note);
    Ok(json!({"code": code, "mark": mark}))
}

/// What EndNote can't be given for a citation Key writes: its record numbers.
pub const ENDNOTE_NOTICE: &str = "EndNote citations from Key carry each work's details but no EndNote record numbers: EndNote matches them to its library when it next formats the document.";

/// `cite.field {items, csl, text?, parts?, pieces?, group?, format?, target?, noteIndex?}`: a
/// citation in the document format chosen for it, as Key's add-ins and editors write it.
/// `key` (the default): its pieces, one link per work carrying its group (`pieces` as
/// `library.cite.render` gave them, or cut here from `text` and the engine's `parts`);
/// `zotero`: Word's field `code` and LibreOffice's reference `mark`; `endnote` (Word only):
/// Word's field `code`, with a `notice` (EndNote is partial: no record numbers).
pub fn citation_field_command(a: &Value) -> Result<Value, String> {
    let format = a.get("format").and_then(Value::as_str).unwrap_or("key");
    let target = a.get("target").and_then(Value::as_str).unwrap_or("word");
    if !matches!(target, "word" | "libreoffice" | "docx" | "odt") {
        return Err(format!("`target` is word or libreoffice, not `{target}`"));
    }
    let items: Vec<CiteItemRef> = serde_json::from_value(a.get("items").cloned().unwrap_or(json!([]))).map_err(|e| format!("items: {e}"))?;
    if items.is_empty() || items.len() > 64 {
        return Err("name 1 to 64 works to cite (`items`)".into());
    }
    let text = a.get("text").and_then(Value::as_str).filter(|t| !t.trim().is_empty());
    match format {
        "key" => {
            use key_office_kit::cite::{Piece, is_key_link, pieces};
            let given: Option<Vec<Piece>> = a.get("pieces").filter(|v| !v.is_null()).map(|v| serde_json::from_value(v.clone())).transpose().map_err(|e| format!("pieces: {e}"))?;
            let group = a.get("group").and_then(Value::as_str).filter(|g| pieces::valid_group(g)).map_or_else(pieces::new_group_id, str::to_string);
            let list = match given.filter(|p| !p.is_empty()) {
                Some(list) => {
                    if list.iter().any(|p| p.href.as_deref().is_some_and(|h| !is_key_link(h))) {
                        return Err("A Key citation's links are Key's citation addresses".into());
                    }
                    list
                }
                None => {
                    let text = text.ok_or("`text` (or `pieces`) is required")?;
                    let parts: Vec<pieces::Part> = a.get("parts").filter(|v| !v.is_null()).map(|v| serde_json::from_value(v.clone())).transpose().map_err(|e| format!("parts: {e}"))?.unwrap_or_default();
                    let values: Vec<Value> = items.iter().map(|i| serde_json::to_value(compact_item(i)).unwrap_or(Value::Null)).collect();
                    pieces::build_key(&values, &group, &parts, text)?
                }
            };
            let group = list.iter().find_map(|p| p.href.as_deref().and_then(pieces::read)).and_then(|l| l.group).unwrap_or(group);
            Ok(json!({"format": "key", "group": group, "text": pieces::to_text(&list), "pieces": list}))
        }
        "zotero" => {
            let csl: Vec<Value> = a.get("csl").and_then(Value::as_array).cloned().unwrap_or_default();
            let note = a.get("noteIndex").and_then(Value::as_u64).unwrap_or(0) as u32;
            let (code, mark) = zotero_field(&items, &csl, text.ok_or("`text` is required")?, note);
            Ok(json!({"format": "zotero", "code": code, "mark": mark}))
        }
        "endnote" => {
            if matches!(target, "libreoffice" | "odt") {
                return Err("EndNote reads its citations from Word documents only: use Key's or Zotero's format in LibreOffice".into());
            }
            let csl: HashMap<String, Value> = a.get("csl").and_then(Value::as_array).into_iter().flatten().filter_map(|c| csl_id(c).map(|id| (id, c.clone()))).collect();
            Ok(json!({"format": "endnote", "code": endnote_field(&items, &csl, text.ok_or("`text` is required")?), "notice": ENDNOTE_NOTICE}))
        }
        other => Err(format!("`format` is key, zotero or endnote, not `{other}`")),
    }
}

/// The citations an app Key does not edit found in its document (Key's Word and LibreOffice
/// add-ins), and the document's format: `links` are its Key links in order (`{href, text,
/// between?}`: `between` is the text since the link before, absent at a paragraph's start), read
/// back as one citation per group; `fields` are its citation field codes (Word's, or LibreOffice's
/// reference mark names), Zotero's and EndNote's. A document holding Zotero or EndNote citations
/// keeps that format; one with Key links is Key's; otherwise there is none yet.
pub fn citation_read_command(a: &Value) -> Result<Value, String> {
    use key_office_kit::cite::{group_items, pieces};
    let seen: Vec<pieces::Seen> = serde_json::from_value(a.get("links").cloned().filter(|v| !v.is_null()).unwrap_or(json!([]))).map_err(|e| format!("links: {e}"))?;
    let mut citations = Vec::new();
    let mut kinds: Vec<&str> = Vec::new();
    for code in a.get("fields").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str) {
        let instr = if code.trim_start().to_ascii_uppercase().starts_with("ZOTERO_ITEM") { format!(" ADDIN {}", code.trim_start()) } else { code.to_string() };
        let kind = match cite::field_kind(&instr) {
            Some("zotero") => "zotero",
            Some("endnote") => "endnote",
            _ => continue,
        };
        let (items, _) = if kind == "zotero" { cite::json_in(&instr).map(|v| cite::csl_items(&v)).unwrap_or_default() } else { cite::endnote_items(&instr) };
        kinds.push(kind);
        citations.push(json!({"format": kind, "items": items}));
    }
    for g in pieces::reconcile(&seen) {
        let items = group_items(&g);
        kinds.push("key");
        citations.push(json!({"format": "key", "items": items, "group": g.group, "text": g.text, "links": g.links, "legacy": g.legacy, "repair": g.repair}));
    }
    let format = ["zotero", "endnote", "key"].into_iter().find(|f| kinds.contains(f));
    Ok(json!({"format": format, "citations": citations}))
}

/// A new EndNote citation of `items` shown as `text`: Word's field code (`ADDIN EN.CITE
/// <EndNote>…</EndNote>`), each work's record written from its CSL-JSON, no record numbers.
pub fn endnote_field(items: &[CiteItemRef], csl: &HashMap<String, Value>, text: &str) -> String {
    let cites: String = items.iter().enumerate().map(|(i, it)| endnote_cite_new(it, csl.get(&it.id), (i == 0).then_some(text))).collect();
    format!(" ADDIN EN.CITE <EndNote>{cites}</EndNote> ")
}

/// A new Zotero citation of `items` shown as `text`: the Word field code and the OpenDocument
/// reference mark's name.
pub fn zotero_field(items: &[CiteItemRef], csl: &[Value], text: &str, note: u32) -> (String, String) {
    let by: HashMap<String, Value> = csl.iter().filter_map(|c| csl_id(c).map(|id| (id, c.clone()))).collect();
    let j = csl_citation("zotero", &Form::Range, None, items, text, note, &Records { by: Vec::new() }, &by);
    let body = serde_json::to_string(&j).unwrap_or_default();
    (format!(" ADDIN ZOTERO_ITEM CSL_CITATION {body} "), format!("ZOTERO_ITEM CSL_CITATION {body} RND{}", fresh_id(10)))
}

fn set_bookmark_code(d: &mut Document, name: &str, code: &str) {
    cite::drop_bookmark_code(d, name);
    let chars: Vec<char> = code.chars().collect();
    for (i, chunk) in chars.chunks(CHUNK).enumerate() {
        d.set_custom_prop(&format!("{name}_{}", i + 1), &chunk.iter().collect::<String>());
    }
}

/// An original put back at [at, end) gets the new code and text.
fn rewrite_original(d: &mut Document, at: &Pos, end: &Pos, form: &Form, code: &str, text: &str) -> Result<(), String> {
    let obj = OBJ.len_utf8();
    if *form == Form::Simple {
        let p = d.para_mut(at.story, &at.path).map_err(|e| e.to_string())?;
        if let Some(InlineObject::Field { instr, result, .. }) = p.object_at_mut(at.off) {
            *instr = code.to_string();
            *result = text.to_string();
        }
        p.touch();
        return Ok(());
    }
    if at.path != end.path || end.off < at.off + 2 * obj {
        return Err("a citation put back spans paragraphs".into());
    }
    let a = Pos { off: at.off + obj, ..at.clone() };
    let b = Pos { off: end.off - obj, ..end.clone() };
    let base =
        d.para(a.story, &a.path).map(|p| CharProps { link: None, del: None, ..p.props_of_char(if b.off > a.off { a.off } else { at.off }).clone() });
    cite::replace_text(d, &a, &b, text, None, base)?;
    match form {
        Form::Bookmark(name) if name.starts_with(cite::ZOTERO_MARK) => {
            // The code is the reference mark's name: both its ends are renamed.
            let new = mark_name(code, name);
            for (pos, off) in [(at, at.off), (end, end.off - obj)] {
                let p = d.para_mut(pos.story, &pos.path).map_err(|e| e.to_string())?;
                match p.object_at_mut(off) {
                    Some(InlineObject::BookmarkStart { name: n } | InlineObject::BookmarkEnd { name: n }) => *n = new.clone(),
                    _ => return Err("the citation put back is not where it was".into()),
                }
                p.touch();
            }
        }
        Form::Bookmark(name) => set_bookmark_code(d, name, code),
        _ => {
            let p = d.para_mut(at.story, &at.path).map_err(|e| e.to_string())?;
            match p.object_at_mut(at.off) {
                Some(InlineObject::FieldStart { instr, .. }) => *instr = code.to_string(),
                Some(InlineObject::ControlStart { control }) => control.tag = code.to_string(),
                _ => return Err("the citation put back is not where it was".into()),
            }
            p.touch();
        }
    }
    Ok(())
}

/// A copy of the document for another manager (`zotero`, `word`) or as plain text (`plain`).
pub fn export(doc: &Document, rt: Option<&RoundTrip>, target: &str) -> Result<Document, String> {
    match target {
        "plain" => Ok(plain(doc)),
        "zotero" | "word" | "mendeley" | "endnote" => {
            let format: &'static str = match target {
                "zotero" => "zotero",
                "word" => "word",
                "mendeley" => "mendeley",
                _ => "endnote",
            };
            match rt.filter(|r| r.format == format) {
                Some(r) => r.convert(doc, true),
                None => RoundTrip::blank(format).convert(doc, true),
            }
        }
        "key" => Ok(doc.clone()),
        other => Err(format!("`citations` is zotero, endnote, word, mendeley, plain or key, not `{other}`")),
    }
}

/// Every citation and bibliography as its text: no links, fields or citation data.
fn plain(doc: &Document) -> Document {
    let mut d = doc.clone();
    let found = cite::find(&d);
    for f in found.iter().rev() {
        if f.whole.0.path != f.whole.1.path {
            continue;
        }
        let base = base_props(&d, f);
        if let Ok(at) = d.delete_range(&f.whole.0, &f.whole.1) {
            let _ = cite::replace_text(&mut d, &at, &at, &f.text, None, base);
        }
        if let Some(b) = &f.bref {
            cite::drop_bookmark_code(&mut d, b);
        }
    }
    for story in cite::stories(&d) {
        remove_bib_bookmarks(&mut d, story);
        // Bibliography fields: their result stays, their markers go.
        let obj = OBJ.len_utf8();
        let mut marks: Vec<Pos> = Vec::new();
        for r in d.field_ranges(story) {
            let up = r.instr.trim().to_ascii_uppercase();
            if bib_kind(&r.instr).is_some() || up.contains("BIBLIOGRAPHY") {
                marks.push(r.start.clone());
                marks.push(r.end.clone());
            }
        }
        marks.sort();
        for p in marks.iter().rev() {
            let _ = d.delete_range(p, &Pos { off: p.off + obj, ..p.clone() });
        }
    }
    remove_data_part(&mut d);
    d
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn ids_and_identities_match_office_kit() {
        // docIdFor({DOI: "10.1/X"}) in office-kit's model.ts.
        assert_eq!(work_identity(&json!({"DOI": "https://doi.org/10.1/X"})).as_deref(), Some("doi:10.1/x"));
        assert_eq!(
            work_identity(&json!({"title": "Kilns <i>and</i> Their Fires!", "author": [{"family": "Doe"}], "issued": {"date-parts": [[2020]]}}))
                .as_deref(),
            Some("t:kilns and their fires|doe|2020")
        );
        assert!(doc_id_for(&json!({"DOI": "10.1/x"})).starts_with("doc:"));
        assert_eq!(hash("a"), hash("a"));
        assert_ne!(hash("a"), hash("b"));
    }

    #[test]
    fn styles_map_both_ways() {
        assert_eq!(key_style_for_csl("http://www.zotero.org/styles/apa"), "apa");
        assert_eq!(key_style_for_csl("http://www.zotero.org/styles/chicago-note-bibliography-16th-edition"), "chicago-notes-bibliography");
        assert_eq!(key_style_for_csl("http://www.zotero.org/styles/some-journal-nobody-ships"), "");
        assert_eq!(key_style_for_word("\\APASixthEditionOfficeOnline.xsl"), "apa");
        assert_eq!(key_style_for_word("MLA"), "modern-language-association");
        assert_eq!(word_style_for_key("ieee"), Some("IEEE"));
        let p = "<data><style id=\"http://www.zotero.org/styles/apa\" locale=\"en-US\"/></data>";
        assert_eq!(attr_in(p, "style", "id"), Some("http://www.zotero.org/styles/apa"));
        let q = set_attr_in(p, "style", "id", "http://www.zotero.org/styles/ieee");
        assert_eq!(attr_in(&q, "style", "id"), Some("http://www.zotero.org/styles/ieee"));
        assert_eq!(attr_in(&q, "style", "locale"), Some("en-US"));
    }

    #[test]
    fn marks_follow_edits() {
        let h = "key://source/doc:x?cite=%5B%5D#keyrt-3";
        assert_eq!(mark_of(h), Some(3));
        assert_eq!(strip_mark(h), "key://source/doc:x?cite=%5B%5D");
        assert_eq!(carry_mark(Some(h), "key://source/doc:y"), "key://source/doc:y#keyrt-3");
        assert_eq!(carry_mark(None, "key://source/doc:y"), "key://source/doc:y");
    }

    #[test]
    fn endnote_cites_are_updated_in_place() {
        let raw = "<Cite><Author>Doe</Author><Year>2020</Year><RecNum>12</RecNum><DisplayText>(Doe, 2020)</DisplayText><record><pages>1-9</pages></record></Cite>";
        let it = CiteItemRef { id: "x".into(), locator: Some("4".into()), ..Default::default() };
        let out = endnote_cite_update(raw, &it, Some("(Doe, 2020, p. 4)"));
        assert!(out.contains("<RecNum>12</RecNum><Pages>4</Pages><DisplayText>(Doe, 2020, p. 4)</DisplayText>"), "{out}");
        assert!(out.contains("<record><pages>1-9</pages></record>"));
        let new = endnote_cite_new(&it, Some(&json!({"title": "T", "author": [{"family": "Roe", "given": "R"}], "DOI": "10.1/x"})), None);
        assert!(new.contains("<author>Roe, R</author>") && new.contains("<electronic-resource-num>10.1/x</electronic-resource-num>"), "{new}");
        assert!(!new.contains("RecNum"));
    }
}
