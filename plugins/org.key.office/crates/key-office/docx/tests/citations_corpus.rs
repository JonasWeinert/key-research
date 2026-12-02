//! Citations through the host over a corpus of documents: open, list, render, insert a Key
//! citation and a bibliography, convert foreign citations, save, reopen, list again, and check
//! that the saved package kept what it did not change (foreign fields and their data, content
//! controls, bookmarks, custom properties, custom XML parts, relationships, content types).
//!
//! `synthetic_fixtures` runs over `tests/fixtures/citations/*.docx` (built by
//! `make_fixtures.py`, no private content). `real_corpus` is ignored: it runs over every `.docx`
//! in `$KEY_DOCX_CITE_CORPUS` and prints a matrix; `$KEY_DOCX_CITE_OUT` keeps the saved files.
//!
//! ```sh
//! cargo test --manifest-path plugins/org.key.office/crates/key-office/Cargo.toml -p key-office-docx --test citations_corpus
//! KEY_DOCX_CITE_CORPUS=/path/to/docs cargo test --manifest-path plugins/org.key.office/crates/key-office/Cargo.toml -p key-office-docx --test citations_corpus -- --ignored --nocapture
//! ```
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::collections::{BTreeMap, BTreeSet};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Instant;

use key_office_docx::host::Core;
use key_office_docx::ipc::Memory;
use key_office_docx::render::{Job, Renderer, Snapshots};
use serde_json::{Value, json};

// ── Host ─────────────────────────────────────────────────────────────────────

fn core() -> (Core, Arc<Renderer>) {
    let snaps = Arc::new(Snapshots::default());
    let sink = Arc::new(Memory::default());
    let r = key_office_docx::render::start_renderer(snaps.clone(), sink.clone());
    (Core::new(snaps, r.clone(), sink), r)
}

fn call(c: &mut Core, cmd: &str, args: Value) -> Result<Value, String> {
    c.dispatch_safe(cmd, &args, &[]).map(|r| r.result)
}

const KEY_HREF: &str = "key://source/corpus-test?cite=%5B%7B%22id%22%3A%22corpus-test%22%2C%22locator%22%3A%227%22%7D%5D";

// ── Package ──────────────────────────────────────────────────────────────────

type Pkg = BTreeMap<String, Vec<u8>>;

fn unzip(bytes: &[u8]) -> Pkg {
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes)).expect("a zip");
    let mut out = Pkg::new();
    for i in 0..z.len() {
        let mut f = z.by_index(i).unwrap();
        if f.is_dir() {
            continue;
        }
        let mut b = Vec::new();
        f.read_to_end(&mut b).unwrap();
        out.insert(f.name().to_string(), b);
    }
    out
}

fn text(b: &[u8]) -> String {
    String::from_utf8_lossy(b).into_owned()
}

/// A minimal XML tokenizer: enough to follow fields, controls, bookmarks and relationships.
enum Tok<'a> {
    Open { name: &'a str, attrs: &'a str, empty: bool },
    Close { name: &'a str },
    Text(&'a str),
}

fn tokens(xml: &str) -> Vec<Tok<'_>> {
    let mut out = Vec::new();
    let mut i = 0;
    let b = xml.as_bytes();
    while i < b.len() {
        if b[i] == b'<' {
            if xml[i..].starts_with("<!--") {
                i = xml[i..].find("-->").map_or(b.len(), |e| i + e + 3);
                continue;
            }
            if xml[i..].starts_with("<![CDATA[") {
                let e = xml[i..].find("]]>").map_or(b.len(), |e| i + e);
                out.push(Tok::Text(&xml[i + 9..e]));
                i = e + 3;
                continue;
            }
            let Some(e) = xml[i..].find('>').map(|e| i + e) else { break };
            let inner = &xml[i + 1..e];
            if inner.starts_with('?') || inner.starts_with('!') {
            } else if let Some(n) = inner.strip_prefix('/') {
                out.push(Tok::Close { name: n.trim() });
            } else {
                let empty = inner.ends_with('/');
                let inner = inner.trim_end_matches('/');
                let (name, attrs) = inner.split_once(|c: char| c.is_whitespace()).unwrap_or((inner, ""));
                out.push(Tok::Open { name, attrs, empty });
            }
            i = e + 1;
        } else {
            let e = xml[i..].find('<').map_or(b.len(), |e| i + e);
            out.push(Tok::Text(&xml[i..e]));
            i = e;
        }
    }
    out
}

fn unescape(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(a) = rest.find('&') {
        out.push_str(&rest[..a]);
        let tail = &rest[a..];
        let Some(e) = tail.find(';') else {
            out.push_str(tail);
            return out;
        };
        let ent = &tail[1..e];
        let c = match ent {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            _ => ent
                .strip_prefix("#x")
                .and_then(|h| u32::from_str_radix(h, 16).ok())
                .or_else(|| ent.strip_prefix('#').and_then(|d| d.parse().ok()))
                .and_then(char::from_u32),
        };
        match c {
            Some(c) => out.push(c),
            None => out.push_str(&tail[..=e]),
        }
        rest = &tail[e + 1..];
    }
    out.push_str(rest);
    out
}

fn attr(attrs: &str, name: &str) -> Option<String> {
    let mut rest = attrs;
    while let Some(i) = rest.find(name) {
        let before_ok = i == 0 || rest.as_bytes()[i - 1].is_ascii_whitespace();
        let after = rest[i + name.len()..].trim_start();
        if before_ok && let Some(v) = after.strip_prefix('=') {
            let v = v.trim_start();
            let q = v.chars().next()?;
            let v = &v[1..];
            let e = v.find(q)?;
            return Some(unescape(&v[..e]));
        }
        rest = &rest[i + name.len()..];
    }
    None
}

/// What a story part carries that a citation manager reads back.
#[derive(Default, Debug)]
struct Facts {
    /// Every field's code (trimmed) and `w:fldData`, in order.
    fields: Vec<(String, String)>,
    sdts: Vec<(String, String)>,
    bookmarks: Vec<String>,
    /// Relationship ids used by the part.
    rids: BTreeSet<String>,
}

fn is_story(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    n.starts_with("word/")
        && n.ends_with(".xml")
        && ["document", "footnotes", "endnotes", "header", "footer", "comments", "glossary/document"]
            .iter()
            .any(|p| n["word/".len()..].starts_with(p))
}

/// EndNote's XML from a `w:fldData` value (base64, NUL-terminated).
fn endnote_data(data: &str) -> Option<String> {
    let clean: String = data.chars().filter(|c| !c.is_whitespace()).collect();
    let b = key_office_docx::package::lenient_base64(&clean)?;
    let s = String::from_utf8(b).ok()?;
    let s = s.trim_end_matches('\0').trim().to_string();
    s.starts_with("<EndNote").then_some(s)
}

fn squash(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Fields, controls, bookmarks and relationship ids of one part. Word's fallback copies of text
/// boxes (`mc:Fallback`) are skipped. EndNote's citation data in `w:fldData` (and its nested
/// `EN.CITE.DATA` field) counts as part of its field code, the form the host keeps it in.
fn facts_of(xml: &str, f: &mut Facts) {
    struct Open {
        code: String,
        data: String,
        inline: String,
    }
    let mut stack: Vec<Open> = Vec::new();
    let (mut in_instr, mut in_data, mut in_sdt_pr) = (false, false, false);
    let mut fallback = 0usize;
    let mut sdt_tag: Option<(String, String)> = None;
    for t in tokens(xml) {
        match t {
            Tok::Open { name: "mc:Fallback", empty: false, .. } => fallback += 1,
            Tok::Close { name: "mc:Fallback" } => fallback = fallback.saturating_sub(1),
            _ if fallback > 0 => {}
            Tok::Open { name, attrs, empty } => {
                for k in ["r:id", "r:embed", "r:link", "r:pict", "r:dm", "r:lo", "r:qs", "r:cs"] {
                    if let Some(v) = attr(attrs, k) {
                        f.rids.insert(v);
                    }
                }
                match name {
                    "w:fldChar" => match attr(attrs, "w:fldCharType").as_deref() {
                        Some("begin") => {
                            stack.push(Open { code: String::new(), data: String::new(), inline: String::new() });
                            in_data = !empty;
                        }
                        Some("end") => {
                            if let Some(mut o) = stack.pop() {
                                let code = squash(&o.code).to_ascii_uppercase();
                                if code == "ADDIN EN.CITE.DATA"
                                    && let Some(x) = endnote_data(&o.data)
                                    && let Some(parent) = stack.last_mut()
                                {
                                    parent.inline = x;
                                    continue;
                                }
                                if code == "ADDIN EN.CITE"
                                    && let Some(x) = (!o.inline.is_empty()).then(|| o.inline.clone()).or_else(|| endnote_data(&o.data))
                                {
                                    o.code = format!("ADDIN EN.CITE {x}");
                                    o.data.clear();
                                }
                                f.fields.push((o.code.trim().to_string(), o.data.trim().to_string()));
                            }
                        }
                        _ => {}
                    },
                    "w:fldData" if !empty => in_data = true,
                    "w:instrText" | "w:delInstrText" if !empty => in_instr = true,
                    "w:fldSimple" => {
                        f.fields.push((attr(attrs, "w:instr").unwrap_or_default().trim().to_string(), String::new()));
                    }
                    "w:sdtPr" if !empty => {
                        in_sdt_pr = true;
                        sdt_tag = Some((String::new(), String::new()));
                    }
                    "w:tag" if in_sdt_pr => {
                        if let Some(t) = sdt_tag.as_mut() {
                            t.0 = attr(attrs, "w:val").unwrap_or_default();
                        }
                    }
                    "w:id" if in_sdt_pr => {
                        if let Some(t) = sdt_tag.as_mut() {
                            t.1 = attr(attrs, "w:val").unwrap_or_default();
                        }
                    }
                    "w:bookmarkStart" => f.bookmarks.push(attr(attrs, "w:name").unwrap_or_default()),
                    _ => {}
                }
            }
            Tok::Close { name } => match name {
                "w:instrText" | "w:delInstrText" => in_instr = false,
                "w:fldData" | "w:fldChar" => in_data = false,
                "w:sdtPr" => {
                    in_sdt_pr = false;
                    if let Some(t) = sdt_tag.take() {
                        f.sdts.push(t);
                    }
                }
                _ => {}
            },
            Tok::Text(s) => {
                if in_instr && let Some(o) = stack.last_mut() {
                    o.code.push_str(&unescape(s));
                } else if in_data && let Some(o) = stack.last_mut() {
                    o.data.push_str(s.trim());
                }
            }
        }
    }
}

fn story_facts(pkg: &Pkg) -> Facts {
    let mut f = Facts::default();
    for (name, b) in pkg {
        if is_story(name) {
            facts_of(&text(b), &mut f);
        }
    }
    f
}

/// The citation kind of a field code (citations only, not bibliographies).
fn code_kind(code: &str) -> Option<&'static str> {
    let up = code.trim().to_ascii_uppercase();
    if up.starts_with("CITATION ") || up == "CITATION" {
        return Some("word");
    }
    let rest = up.strip_prefix("ADDIN")?.trim_start();
    if rest.starts_with("ZOTERO_ITEM") {
        Some("zotero")
    } else if rest.starts_with("CSL_CITATION") || rest.starts_with("MENDELEY CITATION") {
        Some("mendeley")
    } else if rest.starts_with("EN.CITE") && !rest.starts_with("EN.CITE.DATA") {
        Some("endnote")
    } else if rest.starts_with("CITAVIPLACEHOLDER") || rest.starts_with("CITAVI.PLACEHOLDER") {
        Some("citavi")
    } else {
        key_office_docx::managers::other_manager(code).map(|_| "other")
    }
}

fn sdt_kind(tag: &str) -> Option<&'static str> {
    if tag.starts_with("MENDELEY_CITATION_v3_") { Some("mendeley") } else { None }
}

/// Foreign citations by kind (their codes), for comparing packages.
fn foreign(f: &Facts, props: &BTreeMap<String, String>) -> BTreeMap<&'static str, Vec<String>> {
    let mut out: BTreeMap<&'static str, Vec<String>> = BTreeMap::new();
    for (code, _) in &f.fields {
        if let Some(k) = code_kind(code) {
            out.entry(k).or_default().push(code.clone());
        }
    }
    for b in f.bookmarks.iter().filter(|b| b.starts_with("ZOTERO_BREF_")) {
        let code: String = (1..).map_while(|i| props.get(&format!("{b}_{i}"))).map(String::as_str).collect();
        if !code.is_empty() {
            out.entry("zotero").or_default().push(format!("bookmark:{b}:{code}"));
        }
    }
    for (tag, _) in &f.sdts {
        if let Some(k) = sdt_kind(tag) {
            out.entry(k).or_default().push(format!("sdt:{tag}"));
        }
    }
    out
}

fn custom_props(pkg: &Pkg) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    let Some(b) = pkg.get("docProps/custom.xml") else { return out };
    let xml = text(b);
    let mut cur: Option<String> = None;
    let mut val = String::new();
    for t in tokens(&xml) {
        match t {
            Tok::Open { name: "property", attrs, .. } => {
                cur = attr(attrs, "name");
                val.clear();
            }
            Tok::Close { name: "property" } => {
                if let Some(n) = cur.take() {
                    out.insert(n, val.clone());
                }
            }
            Tok::Text(s) if cur.is_some() => val.push_str(&unescape(s)),
            _ => {}
        }
    }
    out
}

/// XML with the declaration and whitespace between tags left out.
fn xml_norm(b: &[u8]) -> String {
    let s = text(b);
    let s = if s.trim_start().starts_with("<?xml") { s[s.find("?>").map_or(0, |i| i + 2)..].to_string() } else { s };
    let mut out = String::new();
    for t in tokens(&s) {
        match t {
            Tok::Open { name, attrs, empty } => {
                let mut a: Vec<&str> = attrs.split_whitespace().collect();
                a.sort_unstable();
                out.push_str(&format!("<{name} {}{}>", a.join(" "), if empty { "/" } else { "" }));
            }
            Tok::Close { name } => out.push_str(&format!("</{name}>")),
            Tok::Text(x) if !x.trim().is_empty() => out.push_str(&unescape(x)),
            Tok::Text(_) => {}
        }
    }
    out
}

fn rels_of(pkg: &Pkg, rels: &str) -> Vec<(String, String, String, bool)> {
    let Some(b) = pkg.get(rels) else { return Vec::new() };
    let xml = text(b);
    tokens(&xml)
        .into_iter()
        .filter_map(|t| match t {
            Tok::Open { name: "Relationship", attrs, .. } => Some((
                attr(attrs, "Id").unwrap_or_default(),
                attr(attrs, "Type").unwrap_or_default(),
                attr(attrs, "Target").unwrap_or_default(),
                attr(attrs, "TargetMode").is_some_and(|m| m.eq_ignore_ascii_case("External")),
            )),
            _ => None,
        })
        .collect()
}

/// The rels part of a part, and the part a relative target names from it.
fn rels_name(part: &str) -> String {
    let (dir, file) = part.rsplit_once('/').unwrap_or(("", part));
    if dir.is_empty() { format!("_rels/{file}.rels") } else { format!("{dir}/_rels/{file}.rels") }
}

fn resolve(source: &str, target: &str) -> String {
    if let Some(abs) = target.strip_prefix('/') {
        return abs.to_string();
    }
    let mut dir: Vec<&str> = source.rsplit_once('/').map(|(d, _)| d.split('/').collect()).unwrap_or_default();
    for seg in target.split('/') {
        match seg {
            ".." => {
                dir.pop();
            }
            "." | "" => {}
            s => dir.push(s),
        }
    }
    dir.join("/")
}

fn find_ci<'a>(pkg: &'a Pkg, name: &str) -> Option<&'a String> {
    let n = percent_decode(name).to_ascii_lowercase();
    pkg.keys().find(|k| k.to_ascii_lowercase() == n)
}

fn percent_decode(s: &str) -> String {
    let mut out = Vec::new();
    let b = s.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%'
            && let Some(h) = s.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok())
        {
            out.push(h);
            i += 3;
            continue;
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Structural problems of a package: dangling relationships, ids used without a relationship,
/// parts nothing points at, parts without a content type.
fn structure(pkg: &Pkg) -> Vec<String> {
    let mut out = Vec::new();
    let mut targeted: BTreeSet<String> = BTreeSet::new();
    for name in pkg.keys().filter(|k| k.ends_with(".rels")) {
        let source = name.replace("_rels/", "").trim_end_matches(".rels").to_string();
        let source = if name.starts_with("_rels/") { String::new() } else { source };
        for (id, _ty, target, external) in rels_of(pkg, name) {
            if external {
                continue;
            }
            let part = if source.is_empty() { target.trim_start_matches('/').to_string() } else { resolve(&source, &target) };
            match find_ci(pkg, &part) {
                Some(k) => {
                    targeted.insert(k.clone());
                }
                None => out.push(format!("dangling relationship {id} in {name} → {part}")),
            }
        }
    }
    for (name, b) in pkg {
        if !name.ends_with(".xml") || name.ends_with(".rels") {
            continue;
        }
        let mut f = Facts::default();
        facts_of(&text(b), &mut f);
        if f.rids.is_empty() {
            continue;
        }
        let ids: BTreeSet<String> = rels_of(pkg, &rels_name(name)).into_iter().map(|r| r.0).collect();
        for id in &f.rids {
            if !ids.contains(id) {
                out.push(format!("{name} uses relationship {id}, which its rels part lacks"));
            }
        }
    }
    let ct = pkg.get("[Content_Types].xml").map(|b| text(b)).unwrap_or_default();
    let mut defaults = BTreeSet::new();
    let mut overrides = BTreeSet::new();
    for t in tokens(&ct) {
        if let Tok::Open { name, attrs, .. } = t {
            match name {
                "Default" => {
                    defaults.insert(attr(attrs, "Extension").unwrap_or_default().to_ascii_lowercase());
                }
                "Override" => {
                    overrides.insert(attr(attrs, "PartName").unwrap_or_default().trim_start_matches('/').to_ascii_lowercase());
                }
                _ => {}
            }
        }
    }
    for name in pkg.keys() {
        if name == "[Content_Types].xml" {
            continue;
        }
        let lower = name.to_ascii_lowercase();
        let ext = lower.rsplit_once('.').map_or("", |(_, e)| e);
        if !overrides.contains(&lower) && !defaults.contains(ext) {
            out.push(format!("{name} has no content type"));
        }
        if !name.ends_with(".rels") && !targeted.contains(name) && !name.starts_with("[trash]") {
            out.push(format!("orphan part {name}"));
        }
    }
    for o in &overrides {
        if find_ci(pkg, o).is_none() {
            out.push(format!("content type override for missing part /{o}"));
        }
    }
    out
}

fn validator_errors(bytes: &[u8]) -> BTreeSet<String> {
    let r = wordcraft_validate::validate_bytes(bytes);
    r.findings
        .iter()
        .filter(|f| matches!(f.severity, wordcraft_validate::Severity::Corrupt | wordcraft_validate::Severity::Error))
        .map(|f| format!("{}: {}", f.rule, f.message))
        .collect()
}

/// What `orig` kept in `saved` beyond the story parts: problems found.
fn preservation(orig: &Pkg, saved: &Pkg, strict_fields: bool, converted: &BTreeMap<String, usize>) -> Vec<String> {
    let mut out = Vec::new();
    let (fo, fs) = (story_facts(orig), story_facts(saved));
    // Foreign citations: the same codes (minus the converted ones), byte for byte.
    let (po, ps) = (custom_props(orig), custom_props(saved));
    let (ko, ks) = (foreign(&fo, &po), foreign(&fs, &ps));
    let zotero_converted = converted.contains_key("zotero");
    for (kind, codes) in &ko {
        let left: Vec<String> = ks.get(kind).cloned().unwrap_or_default();
        let conv = converted.get(*kind).copied().unwrap_or(0);
        if left.len() + conv != codes.len() {
            out.push(format!("{kind}: {} citations before, {} converted, {} after", codes.len(), conv, left.len()));
        }
        let mut pool = codes.clone();
        for c in &left {
            match pool.iter().position(|o| o == c) {
                Some(i) => {
                    pool.remove(i);
                }
                None => out.push(format!("{kind}: a citation's code changed: {}", c.chars().take(90).collect::<String>())),
            }
        }
    }
    for kind in ks.keys() {
        if !ko.contains_key(kind) {
            out.push(format!("{kind}: citations appeared that were not in the original"));
        }
    }
    // Field data (EndNote's base64 citations).
    let data_o: Vec<&String> = fo.fields.iter().map(|f| &f.1).filter(|d| !d.is_empty()).collect();
    let data_s: Vec<&String> = fs.fields.iter().map(|f| &f.1).filter(|d| !d.is_empty()).collect();
    if strict_fields && data_o.len() != data_s.len() {
        out.push(format!("w:fldData: {} before, {} after", data_o.len(), data_s.len()));
    }
    for d in &data_s {
        if !data_o.contains(d) {
            out.push("w:fldData changed".into());
        }
    }
    if !strict_fields && data_s.len() > data_o.len() {
        out.push("w:fldData added".into());
    }
    // Other fields (bibliographies, page numbers, TOC…).
    if strict_fields {
        let other = |f: &Facts| -> Vec<String> {
            // HYPERLINK fields are read as links and saved as w:hyperlink.
            let mut v: Vec<String> = f
                .fields
                .iter()
                .filter(|(c, _)| code_kind(c).is_none() && !c.trim_start().to_ascii_uppercase().starts_with("HYPERLINK"))
                .map(|(c, _)| squash(c))
                .collect();
            v.sort();
            v
        };
        let (a, b) = (other(&fo), other(&fs));
        let lost: Vec<&String> = a.iter().filter(|c| !b.contains(c)).collect();
        if !lost.is_empty() {
            out.push(format!(
                "other fields lost or changed: {}",
                lost.iter().take(4).map(|s| s.chars().take(60).collect::<String>()).collect::<Vec<_>>().join(" | ")
            ));
        }
    }
    // Content controls: tags and ids (Mendeley Cite, Citavi), minus converted Mendeley Cite ones.
    let sdt_o: Vec<&(String, String)> = fo.sdts.iter().filter(|(t, _)| !t.is_empty()).collect();
    let sdt_s: Vec<&(String, String)> = fs.sdts.iter().filter(|(t, _)| !t.is_empty()).collect();
    for s in &sdt_o {
        if !sdt_s.contains(s)
            && !(converted.contains_key("mendeley") && sdt_kind(&s.0).is_some())
            && !(converted.contains_key("citavi") && s.0.starts_with("CitaviPlaceholder#"))
        {
            out.push(format!("content control lost or changed: tag {} id {}", s.0.chars().take(40).collect::<String>(), s.1));
        }
    }
    // Bookmarks.
    let bs: BTreeSet<&String> = fs.bookmarks.iter().collect();
    let lost: Vec<&String> = fo
        .bookmarks
        .iter()
        .filter(|b| !b.is_empty() && !bs.contains(b) && b.as_str() != "_GoBack" && !(zotero_converted && b.starts_with("ZOTERO_BREF_")))
        .collect();
    if !lost.is_empty() {
        out.push(format!("bookmarks lost: {}", lost.iter().take(5).map(|s| s.as_str()).collect::<Vec<_>>().join(", ")));
    }
    // Custom document properties (Zotero's preferences and bookmarks, Mendeley's).
    for (k, v) in &po {
        match ps.get(k) {
            None if zotero_converted && k.starts_with("ZOTERO_BREF_") => {}
            None => out.push(format!("custom property {k} lost")),
            Some(s) if s != v => out.push(format!("custom property {k} changed")),
            _ => {}
        }
    }
    // Custom XML parts (Word's sources, SharePoint metadata…) and their properties, by content.
    let custom_xml = |p: &Pkg| -> Vec<(String, String, bool)> {
        p.iter()
            .filter(|(k, _)| k.to_ascii_lowercase().starts_with("customxml/") && k.ends_with(".xml"))
            .map(|(k, b)| (k.clone(), xml_norm(b), text(b).contains("urn:key:citations:1")))
            .collect()
    };
    let (co, cs) = (custom_xml(orig), custom_xml(saved));
    for (k, norm, key) in &co {
        if *key {
            continue;
        }
        let raw = &orig[k];
        // Byte for byte (Word's sources and SharePoint metadata included), under any name.
        if saved.values().any(|b| b == raw) {
            continue;
        }
        if cs.iter().any(|(_, n, _)| n == norm) {
            out.push(format!("custom XML {k} rewritten (same content)"));
        } else {
            out.push(format!("custom XML {k} lost or changed"));
        }
    }
    if !cs.iter().any(|(_, _, key)| *key) {
        out.push("Key's citation data part is missing".into());
    }
    // Other parts by name: media and embeddings byte for byte.
    for (k, b) in orig {
        let lower = k.to_ascii_lowercase();
        if (lower.starts_with("word/media/") || lower.starts_with("word/embeddings/"))
            && saved.get(k).is_none_or(|s| s != b)
            && !saved.values().any(|s| s == b)
        {
            out.push(format!("{k} lost or changed"));
        }
    }
    // Structure of the saved package, beyond what the original already had.
    let before: BTreeSet<String> = structure(orig).into_iter().collect();
    for p in structure(saved) {
        if !before.contains(&p) {
            out.push(p);
        }
    }
    out
}

/// Parts in `orig`, compared by name with `saved`: (identical, changed, missing names).
fn part_diff(orig: &Pkg, saved: &Pkg) -> (usize, usize, Vec<String>) {
    let (mut same, mut changed, mut missing) = (0, 0, Vec::new());
    for (k, b) in orig {
        match saved.get(k) {
            Some(s) if s == b => same += 1,
            Some(_) => changed += 1,
            None if saved.values().any(|s| s == b) => same += 1,
            // Word's leftovers from an interrupted save; not parts of the package.
            None if k.starts_with("[trash]/") => {}
            None => missing.push(k.clone()),
        }
    }
    (same, changed, missing)
}

// ── The run ──────────────────────────────────────────────────────────────────

#[derive(Default, Debug)]
struct Row {
    name: String,
    open_ms: u128,
    list_ms: u128,
    kinds: BTreeMap<String, usize>,
    order: Vec<String>,
    items: usize,
    embedded: usize,
    notes: usize,
    rects: usize,
    /// Neighbouring main-text citations listed against page order (a later page first).
    inversions: usize,
    render: String,
    converted: BTreeMap<String, usize>,
    save_ms: u128,
    reopen: String,
    kinds_after: BTreeMap<String, usize>,
    problems_keep: Vec<String>,
    problems_convert: Vec<String>,
    unchanged_parts: (usize, usize, Vec<String>),
    validator_new: Vec<String>,
    errors: Vec<String>,
    list: Vec<Value>,
    list_after: Vec<Value>,
    saved: Vec<PathBuf>,
}

fn kinds(list: &[Value]) -> BTreeMap<String, usize> {
    let mut m = BTreeMap::new();
    for c in list {
        *m.entry(c["kind"].as_str().unwrap_or("?").to_string()).or_insert(0) += 1;
    }
    m
}

fn fmt_kinds(m: &BTreeMap<String, usize>) -> String {
    if m.is_empty() {
        return "-".into();
    }
    m.iter().map(|(k, v)| format!("{k}:{v}")).collect::<Vec<_>>().join(" ")
}

/// The whole check on one document. `all`: convert every foreign citation that shows text, not
/// only the first of each kind.
fn run(path: &Path, out_dir: &Path, all: bool) -> Row {
    let stem = path.file_stem().unwrap().to_string_lossy().to_string();
    let name = if all { format!("{stem}.all") } else { stem.clone() };
    let mut row = Row { name: if all { format!("{stem} (all)") } else { stem }, ..Default::default() };
    let orig_bytes = std::fs::read(path).unwrap();
    let orig = unzip(&orig_bytes);
    let (mut c, r) = core();

    let t = Instant::now();
    let opened = match call(&mut c, "doc.open", json!({"path": path.to_str().unwrap(), "roundTrip": false})) {
        Ok(v) => v,
        Err(e) => {
            row.errors.push(format!("open: {e}"));
            return row;
        }
    };
    row.open_ms = t.elapsed().as_millis();
    let d = opened["doc"].as_u64().unwrap();

    let t = Instant::now();
    let list = call(&mut c, "cite.list", json!({"doc": d})).unwrap();
    row.list_ms = t.elapsed().as_millis();
    let list: Vec<Value> = list.as_array().cloned().unwrap_or_default();
    row.kinds = kinds(&list);
    row.order = list.iter().map(|c| c["kind"].as_str().unwrap_or("?").to_string()).collect();
    row.items = list.iter().filter(|c| c["items"].as_array().is_some_and(|a| !a.is_empty())).count();
    row.embedded = list.iter().filter(|c| c["embedded"].as_array().is_some_and(|a| !a.is_empty())).count();
    row.notes = list.iter().filter(|c| c["noteIndex"].as_u64().unwrap_or(0) > 0).count();
    row.rects = list.iter().filter(|c| c["where"].is_object()).count();
    let pages: Vec<u64> = list.iter().filter(|c| c["noteIndex"] == json!(0)).filter_map(|c| c["where"]["page"].as_u64()).collect();
    row.inversions = pages.windows(2).filter(|w| w[1] < w[0]).count();
    row.list = list.clone();

    // A page draws.
    row.render = match r.run(&Job::Tile { doc: d, page: 0, scale: 1.0, tx: 0, ty: 0, size: 512, dark: None }) {
        Ok(t) if t.binary.as_ref().is_some_and(|b| !b.is_empty()) => "ok".into(),
        Ok(_) => "empty".into(),
        Err(e) => format!("error: {e}"),
    };

    // A Key citation at the end, a bibliography after it, then one batch rewrite of both.
    let step = |c: &mut Core, cmd: &str, a: Value, errs: &mut Vec<String>| -> Option<Value> {
        match call(c, cmd, a) {
            Ok(v) => Some(v),
            Err(e) => {
                errs.push(format!("{cmd}: {e}"));
                None
            }
        }
    };
    step(&mut c, "cmd.run", json!({"doc": d, "id": "caret.docEnd"}), &mut row.errors);
    step(&mut c, "input.key", json!({"doc": d, "key": "Enter", "code": "Enter", "mods": {}}), &mut row.errors);
    step(&mut c, "input.text", json!({"doc": d, "text": "Corpus check "}), &mut row.errors);
    let ins = step(&mut c, "cite.insert", json!({"doc": d, "href": KEY_HREF, "text": "(Test, 2026)"}), &mut row.errors);
    let key_id = ins.as_ref().and_then(|v| v["id"].as_str()).unwrap_or("").to_string();
    if ins.is_some() && key_id.is_empty() {
        row.errors.push("cite.insert returned no id".into());
    }
    step(&mut c, "input.key", json!({"doc": d, "key": "Enter", "code": "Enter", "mods": {}}), &mut row.errors);
    let entries = json!([{"id": "corpus-test", "html": "Test, T. (2026). <i>Corpus</i>.", "text": "Test, T. (2026). Corpus."}]);
    step(&mut c, "cite.insertBibliography", json!({"doc": d, "entries": entries, "hangingIndent": true}), &mut row.errors);
    let entries2 = json!([
        {"id": "corpus-test", "html": "Test, T. (2026). <i>Corpus</i>. Key Press.", "text": "Test, T. (2026). Corpus. Key Press."},
        {"id": "other", "html": "Other, O. (2025). <b>More</b>.", "text": "Other, O. (2025). More."}
    ]);
    step(
        &mut c,
        "cite.apply",
        json!({"doc": d, "updates": [{"id": key_id, "text": "(Test, 2026, p. 7)"}], "bibliography": {"entries": entries2, "hangingIndent": true}, "mergeUndo": true}),
        &mut row.errors,
    );
    step(
        &mut c,
        "cite.setData",
        json!({"doc": d, "data": {"style": "apa", "locale": "en-US", "items": [{"id": "corpus-test", "title": "Corpus"}]}}),
        &mut row.errors,
    );
    let mid = call(&mut c, "cite.list", json!({"doc": d})).unwrap();
    let mid: Vec<Value> = mid.as_array().cloned().unwrap_or_default();
    let expect_key = row.kinds.get("key").copied().unwrap_or(0) + 1;
    if kinds(&mid).get("key").copied().unwrap_or(0) != expect_key {
        row.errors.push(format!("after insert: {} (expected key:{expect_key})", fmt_kinds(&kinds(&mid))));
    }
    if !mid.iter().any(|c| c["text"] == json!("(Test, 2026, p. 7)")) {
        row.errors.push("the inserted citation's rewrite is missing".into());
    }

    // Save once with every foreign citation in place.
    let keep = out_dir.join(format!("{name}.keep.docx"));
    let t = Instant::now();
    if let Err(e) = call(&mut c, "doc.save", json!({"doc": d, "path": keep.to_str().unwrap()})) {
        row.errors.push(format!("save: {e}"));
        return row;
    }
    row.save_ms = t.elapsed().as_millis();
    let keep_bytes = std::fs::read(&keep).unwrap();
    let keep_pkg = unzip(&keep_bytes);
    row.problems_keep = preservation(&orig, &keep_pkg, true, &BTreeMap::new());
    row.unchanged_parts = part_diff(&orig, &keep_pkg);
    let vo = validator_errors(&orig_bytes);
    row.validator_new = validator_errors(&keep_bytes).into_iter().filter(|e| !vo.contains(e)).collect();
    row.saved.push(keep.clone());

    // Convert the first citation of each foreign kind that shows text, keeping its text. A kind
    // whose citations all lack text (EndNote fields without a result) is sent too: the host must
    // leave it alone and say so.
    let mut conv = Vec::new();
    let mut expect_skipped = Vec::new();
    let foreign_kinds: BTreeSet<&str> = mid.iter().filter_map(|c| c["kind"].as_str()).filter(|k| *k != "key").collect();
    if all {
        for c in mid.iter().filter(|c| c["kind"] != json!("key") && c["text"].as_str().is_some_and(|t| !t.trim().is_empty())) {
            let n = conv.len();
            conv.push(json!({"id": c["id"], "href": format!("key://source/converted-{n}"), "text": c["text"]}));
            *row.converted.entry(c["kind"].as_str().unwrap_or("").to_string()).or_insert(0) += 1;
        }
    }
    for k in foreign_kinds.into_iter().filter(|_| !all) {
        let of_kind: Vec<&Value> = mid.iter().filter(|c| c["kind"] == json!(k)).collect();
        let pick = of_kind.iter().find(|c| c["text"].as_str().is_some_and(|t| !t.trim().is_empty())).copied();
        let n = conv.len();
        match pick {
            Some(c) => {
                conv.push(json!({"id": c["id"], "href": format!("key://source/converted-{n}"), "text": c["text"]}));
                *row.converted.entry(k.to_string()).or_insert(0) += 1;
            }
            None => {
                conv.push(json!({"id": of_kind[0]["id"], "href": format!("key://source/converted-{n}")}));
                expect_skipped.push(of_kind[0]["id"].clone());
            }
        }
    }
    // And one without text in a kind that has some with text, when there is one.
    if let Some(c) = mid
        .iter()
        .filter(|_| !all)
        .find(|c| c["kind"] != json!("key") && c["text"].as_str().is_some_and(|t| t.trim().is_empty()) && !expect_skipped.contains(&c["id"]))
    {
        conv.push(json!({"id": c["id"], "href": "key://source/converted-empty"}));
        expect_skipped.push(c["id"].clone());
    }
    if !conv.is_empty()
        && let Some(r) = step(&mut c, "cite.convert", json!({"doc": d, "conversions": conv}), &mut row.errors)
    {
        let skipped: Vec<Value> = r["skipped"].as_array().cloned().unwrap_or_default();
        if skipped != expect_skipped {
            row.errors.push(format!("convert skipped {skipped:?}, expected {expect_skipped:?}"));
        }
        conv.retain(|c| !expect_skipped.contains(&c["id"]));
    }
    let conv_path = out_dir.join(format!("{name}.convert.docx"));
    if let Err(e) = call(&mut c, "doc.save", json!({"doc": d, "path": conv_path.to_str().unwrap()})) {
        row.errors.push(format!("save after convert: {e}"));
        return row;
    }
    let conv_pkg = unzip(&std::fs::read(&conv_path).unwrap());
    row.problems_convert = preservation(&orig, &conv_pkg, false, &row.converted);
    row.saved.push(conv_path.clone());

    // Reopen and list again.
    let (mut c2, _) = core();
    match call(&mut c2, "doc.open", json!({"path": conv_path.to_str().unwrap(), "roundTrip": false})) {
        Ok(o) => {
            let d2 = o["doc"].as_u64().unwrap();
            let after = call(&mut c2, "cite.list", json!({"doc": d2})).unwrap();
            let after: Vec<Value> = after.as_array().cloned().unwrap_or_default();
            row.kinds_after = kinds(&after);
            let mut want = row.kinds.clone();
            *want.entry("key".into()).or_insert(0) += 1;
            for (k, n) in &row.converted {
                *want.entry("key".into()).or_insert(0) += n;
                let e = want.entry(k.clone()).or_insert(0);
                *e -= n;
            }
            want.retain(|_, v| *v > 0);
            let mut problems = Vec::new();
            if want != row.kinds_after {
                problems.push(format!("expected {}, got {}", fmt_kinds(&want), fmt_kinds(&row.kinds_after)));
            }
            if !after.iter().any(|c| c["text"] == json!("(Test, 2026, p. 7)") && c["items"][0]["locator"] == json!("7")) {
                problems.push("Key citation lost".into());
            }
            let marks = call(&mut c2, "query", json!({"doc": d2, "name": "bookmarks.list"})).unwrap_or(Value::Null);
            if !marks.as_array().is_some_and(|a| a.iter().any(|b| b["name"] == json!("_Key_Bibliography"))) {
                problems.push("bibliography bookmark lost".into());
            }
            let data = call(&mut c2, "cite.getData", json!({"doc": d2})).unwrap_or(Value::Null);
            if data["style"] != json!("apa") {
                problems.push("citation data lost".into());
            }
            // Converted citations keep their text.
            for cv in &conv {
                if !after.iter().any(|c| c["href"] == cv["href"] && c["text"] == cv["text"]) {
                    problems.push(format!("converted {} lost its text", cv["href"].as_str().unwrap_or("")));
                }
            }
            // A second save of the reopened file keeps every custom XML part (Key's data, Word's
            // sources, SharePoint metadata) byte for byte.
            let again = out_dir.join(format!("{name}.resave.docx"));
            match call(&mut c2, "doc.save", json!({"doc": d2, "path": again.to_str().unwrap()})) {
                Ok(_) => {
                    let p2 = unzip(&std::fs::read(&again).unwrap());
                    for (k, b) in conv_pkg.iter().filter(|(k, _)| k.to_ascii_lowercase().starts_with("customxml/")) {
                        if p2.get(k) != Some(b) {
                            problems.push(format!("resave changed {k}"));
                        }
                    }
                }
                Err(e) => problems.push(format!("resave: {e}")),
            }
            row.reopen = if problems.is_empty() { "ok".into() } else { problems.join("; ") };
            row.list_after = after;
        }
        Err(e) => row.reopen = format!("reopen failed: {e}"),
    }
    row
}

fn print_matrix(rows: &[Row]) {
    println!();
    println!(
        "| document | open ms | list ms | citations | items/emb | notes | rects | order | render | convert | save ms | reopen | keep-save preservation | convert-save preservation | parts same/changed/missing | new validator errors |"
    );
    println!("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
    for r in rows {
        let cell = |v: &[String]| if v.is_empty() { "ok".to_string() } else { v.join("; ").replace('|', "/") };
        println!(
            "| {} | {} | {} | {} | {}/{} | {} | {} | {} | {} | {} | {} | {} | {} | {} | {}/{}/{} | {} |",
            r.name,
            r.open_ms,
            r.list_ms,
            fmt_kinds(&r.kinds),
            r.items,
            r.embedded,
            r.notes,
            r.rects,
            if r.inversions == 0 { "ok".to_string() } else { format!("{} inversions", r.inversions) },
            r.render,
            fmt_kinds(&r.converted),
            r.save_ms,
            r.reopen.replace('|', "/"),
            cell(&r.problems_keep),
            cell(&r.problems_convert),
            r.unchanged_parts.0,
            r.unchanged_parts.1,
            r.unchanged_parts.2.len(),
            cell(&r.validator_new),
        );
        if !r.errors.is_empty() {
            println!("|   errors: {} |", r.errors.join("; "));
        }
        if !r.unchanged_parts.2.is_empty() {
            println!("|   missing parts: {} |", r.unchanged_parts.2.join(", "));
        }
    }
}

fn out_dir(tag: &str) -> PathBuf {
    let dir = std::env::var_os("KEY_DOCX_CITE_OUT")
        .map(PathBuf::from)
        .unwrap_or_else(|| std::env::temp_dir().join(format!("key-docx-cite-{tag}-{}", std::process::id())));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn docx_in(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = std::fs::read_dir(dir)
        .unwrap()
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("docx")) && !p.file_name().unwrap().to_string_lossy().starts_with("~$"))
        .collect();
    v.sort();
    v
}

// ── Tests ────────────────────────────────────────────────────────────────────

/// What each synthetic fixture must list, in order (kinds), and what else it must show.
fn expected(name: &str) -> Option<(&'static [&'static str], fn(&Row) -> Vec<String>)> {
    fn none(_: &Row) -> Vec<String> {
        Vec::new()
    }
    fn all_items(r: &Row) -> Vec<String> {
        r.list
            .iter()
            .filter(|c| c["items"].as_array().is_none_or(|a| a.is_empty()))
            .map(|c| format!("{} citation {:?} has no items", c["kind"], c["text"]))
            .collect()
    }
    fn all_embedded(r: &Row) -> Vec<String> {
        let mut v = all_items(r);
        v.extend(
            r.list
                .iter()
                .filter(|c| c["kind"] != json!("key") && c["embedded"].as_array().is_none_or(|a| a.is_empty()))
                .map(|c| format!("{} citation {:?} has no embedded data", c["kind"], c["text"])),
        );
        v
    }
    /// Its citations' managers, and the first one's first work (DOI and locator) when given.
    fn other(r: &Row, manager: &str, doi: bool, locator: Option<&str>) -> Vec<String> {
        let mut v = Vec::new();
        let c = &r.list[0];
        if c["manager"] != json!(manager) {
            v.push(format!("manager {} (expected {manager})", c["manager"]));
        }
        if doi && c["embedded"][0]["DOI"] != json!("10.1234/kilns.2020.12") {
            v.push(format!("embedded {}", c["embedded"]));
        }
        if let Some(l) = locator
            && c["items"][0]["locator"] != json!(l)
        {
            v.push(format!("items {}", c["items"]));
        }
        v
    }
    fn papers(r: &Row) -> Vec<String> {
        let mut v = all_embedded(r);
        v.extend(other(r, "Papers", true, None));
        if r.list[0]["embedded"][0]["container-title"] != json!("Journal of Ceramics")
            || r.list[0]["embedded"][0]["issued"]["date-parts"][0][0] != json!(2020)
        {
            v.push(format!("embedded {}", r.list[0]["embedded"]));
        }
        v
    }
    fn paperpile(r: &Row) -> Vec<String> {
        // Works by id only: the add-in's field holds no bibliographic data.
        let mut v = all_items(r);
        v.extend(other(r, "Paperpile", false, Some("2")));
        v
    }
    fn refworks(r: &Row) -> Vec<String> {
        other(r, "RefWorks", false, None)
    }
    fn generic(r: &Row) -> Vec<String> {
        let mut v = all_embedded(r);
        v.extend(other(r, "ACME", true, Some("3")));
        v
    }
    fn citavi5(r: &Row) -> Vec<String> {
        let mut v = all_embedded(r);
        let c = &r.list[0];
        if c["embedded"][0]["DOI"] != json!("10.1234/kilns.2020.12")
            || c["items"][0]["locator"] != json!("12")
            || c["embedded"][0]["author"][0]["family"] != json!("Doe")
        {
            v.push(format!("citation {c}"));
        }
        v
    }
    fn endnote(r: &Row) -> Vec<String> {
        let mut v = all_embedded(r);
        let d = &r.list[0]["embedded"][0];
        if d["DOI"] != json!("10.1234/rec.12") || d["PMID"] != json!("314112") || d["ISSN"] != json!("1234-5678") {
            v.push(format!("identifiers {d}"));
        }
        v
    }
    fn mixed(r: &Row) -> Vec<String> {
        let managers: Vec<&str> = r.list.iter().filter(|c| c["kind"] == json!("other")).map(|c| c["manager"].as_str().unwrap_or("")).collect();
        let mut v: Vec<String> = all_items(r).into_iter().filter(|m| !m.contains("(Doe 2020)\"")).collect();
        if managers != ["Papers", "Paperpile", "RefWorks", "ACME"] {
            v.push(format!("managers {managers:?}"));
        }
        v
    }
    fn notes(r: &Row) -> Vec<String> {
        let mut v = all_embedded(r);
        let idx: Vec<u64> = r.list.iter().map(|c| c["noteIndex"].as_u64().unwrap_or(0)).collect();
        if idx != [1, 2] {
            v.push(format!("note indexes {idx:?}, expected [1, 2]"));
        }
        v
    }
    fn zotero(r: &Row) -> Vec<String> {
        let mut v = all_embedded(r);
        let first = &r.list[0];
        if first["text"] != json!("(Doe, 2020, p. 12)") || first["items"][0]["locator"] != json!("12") {
            v.push(format!("first citation: {first}"));
        }
        if r.list[1]["items"].as_array().map(Vec::len) != Some(2) || r.list[1]["items"][1]["prefix"] != json!("see ") {
            v.push(format!("second citation's items: {}", r.list[1]["items"]));
        }
        v
    }
    fn key(r: &Row) -> Vec<String> {
        let mut v = all_items(r);
        let texts: Vec<&str> = r.list.iter().map(|c| c["text"].as_str().unwrap_or("")).collect();
        if texts != ["(Doe, 2020, p. 12)", "(Roe, 2019)"] {
            v.push(format!("texts {texts:?}"));
        }
        if r.list[0]["items"][0]["locator"] != json!("12") {
            v.push("the first Key citation's locator".into());
        }
        v
    }
    fn word(r: &Row) -> Vec<String> {
        let mut v = all_embedded(r);
        let ids: Vec<Vec<String>> = r
            .list
            .iter()
            .map(|c| c["items"].as_array().into_iter().flatten().map(|i| i["id"].as_str().unwrap_or("").to_string()).collect())
            .collect();
        if ids != [vec!["word:Doe20".to_string()], vec!["word:Doe20".to_string(), "word:Roe19".to_string()]] {
            v.push(format!("items {ids:?}"));
        }
        v
    }
    fn placements(r: &Row) -> Vec<String> {
        let mut v = all_embedded(r);
        if r.notes != 1 {
            v.push(format!("{} citations in notes, expected 1", r.notes));
        }
        v
    }
    fn tracked(r: &Row) -> Vec<String> {
        let mut v = all_embedded(r);
        if r.list[0]["text"] != json!("(Doe, 2020)") {
            v.push(format!("text {} (the deleted text shows)", r.list[0]["text"]));
        }
        v
    }
    Some(match name {
        "blank" => (&[], none),
        "zotero-intext" => (&["zotero", "zotero"], zotero),
        "zotero-notes" => (&["zotero", "zotero"], notes),
        "zotero-bookmarks" => (&["zotero"], all_embedded),
        "mendeley-desktop" => (&["mendeley"], all_embedded),
        "mendeley-cite" => (&["mendeley"], all_embedded),
        // A tag of several kilobytes (the engine keeps 1024 characters of one): all its works.
        "mendeley-cite-long" => (&["mendeley", "mendeley"], all_embedded),
        // The second has no result: no text, but its works and a place.
        "endnote-inline" => (&["endnote", "endnote"], endnote),
        "endnote-flddata" => (&["endnote"], all_embedded),
        "citavi" => (&["citavi"], all_embedded),
        "word-citations" => (&["word", "word"], word),
        "key-citations" => (&["key", "key"], key),
        // Body, footnote, table cell, text box, header.
        "placements" => (&["zotero", "zotero", "zotero", "zotero", "zotero"], placements),
        "tracked" => (&["zotero"], tracked),
        "mixed" => {
            (&["zotero", "mendeley", "mendeley", "endnote", "endnote", "citavi", "word", "key", "other", "other", "other", "other", "citavi"], mixed)
        }
        "papers" => (&["other"], papers),
        "paperpile" => (&["other"], paperpile),
        "refworks" => (&["other"], refworks),
        "csl-generic" => (&["other"], generic),
        "citavi5" => (&["citavi"], citavi5),
        _ => return None,
    })
}

/// Problems the host can't fix (the engine's upstream DOCX writer causes them), as (part of the
/// message, why): printed, not failed. Drop an entry once upstream fixes it.
const KNOWN: &[(&str, &str)] = &[];

fn known(p: &str) -> Option<&'static str> {
    KNOWN.iter().find(|(k, _)| p.contains(k)).map(|(_, why)| *why)
}

#[test]
fn synthetic_fixtures() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/citations");
    let out = out_dir("synthetic");
    let mut rows = Vec::new();
    let mut failures = Vec::new();
    for path in docx_in(&dir) {
        let row = run(&path, &out, false);
        let name = row.name.clone();
        let Some((order, extra)) = expected(&name) else {
            failures.push(format!("{name}: no expectations"));
            rows.push(row);
            continue;
        };
        let mut f: Vec<String> = row.errors.clone();
        if row.order != order {
            f.push(format!("listed {:?}, expected {order:?}", row.order));
        } else {
            f.extend(extra(&row));
        }
        if row.render != "ok" {
            f.push(format!("render: {}", row.render));
        }
        if row.rects != row.list.len() {
            f.push(format!("{} of {} citations have a place on a page", row.rects, row.list.len()));
        }
        // What a conversion takes away with the citation, and what it leaves.
        if let Some(conv) = row.saved.get(1) {
            let pkg = unzip(&std::fs::read(conv).unwrap());
            let facts = story_facts(&pkg);
            let tags: Vec<&str> = facts.sdts.iter().map(|t| t.0.as_str()).collect();
            let props = custom_props(&pkg);
            let check = |ok: bool, what: &str, f: &mut Vec<String>| {
                if !ok {
                    f.push(format!("after convert: {what}"));
                }
            };
            match name.as_str() {
                "zotero-bookmarks" => {
                    check(!props.keys().any(|k| k.starts_with("ZOTERO_BREF_")), "the bookmark's code properties are gone", &mut f);
                    check(!facts.bookmarks.iter().any(|b| b.starts_with("ZOTERO_BREF_")), "the bookmark is gone", &mut f);
                    check(props.contains_key("ZOTERO_PREF_1"), "Zotero's preferences stay", &mut f);
                }
                "citavi" => {
                    check(!tags.iter().any(|t| t.starts_with("CitaviPlaceholder#")), "the placeholder control is gone", &mut f);
                    check(tags.contains(&"CitaviBibliography"), "the bibliography control stays", &mut f);
                }
                "mendeley-cite" | "mendeley-cite-long" => {
                    // One of each kind is converted: the long document keeps its other citation.
                    let left = if name == "mendeley-cite" { 0 } else { 1 };
                    check(
                        tags.iter().filter(|t| t.starts_with("MENDELEY_CITATION_v3_")).count() == left,
                        "the converted citation's control is gone",
                        &mut f,
                    );
                    check(tags.contains(&"MENDELEY_BIBLIOGRAPHY"), "the bibliography control stays", &mut f);
                }
                _ => {}
            }
        }
        if row.reopen != "ok" {
            f.push(format!("reopen: {}", row.reopen));
        }
        f.extend(row.problems_keep.iter().map(|p| format!("keep-save: {p}")));
        f.extend(row.problems_convert.iter().map(|p| format!("convert-save: {p}")));
        f.extend(row.validator_new.iter().map(|p| format!("validator: {p}")));
        if !row.unchanged_parts.2.is_empty() {
            f.push(format!("parts missing after save: {:?}", row.unchanged_parts.2));
        }
        for m in f {
            match known(&m) {
                Some(why) => println!("known upstream: {name}: {m} ({why})"),
                None => failures.push(format!("{name}: {m}")),
            }
        }
        rows.push(row);
    }
    print_matrix(&rows);
    assert!(rows.len() >= 14, "the fixtures are there ({} found)", rows.len());
    assert!(failures.is_empty(), "\n{}", failures.join("\n"));
}

/// Word's sources edited in the session: the new part keeps the sources' GUIDs, `RefOrder`, the
/// style attributes (until the style changes) and the data store's `itemID`, with the right
/// content type.
#[test]
fn edited_word_sources_keep_what_word_tracks() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/citations/word-citations.docx");
    let orig = unzip(&std::fs::read(&path).unwrap());
    let out = out_dir("sources");
    let (mut c, _) = core();
    let d = call(&mut c, "doc.open", json!({"path": path.to_str().unwrap(), "roundTrip": false})).unwrap()["doc"].as_u64().unwrap();
    call(
        &mut c,
        "cmd.run",
        json!({"doc": d, "id": "references.sources", "params": {"add": {"author": "Poe, Pat", "year": "2018", "title": "Wheels"}}}),
    )
    .unwrap();
    let saved_path = out.join("sources-edited.docx");
    call(&mut c, "doc.save", json!({"doc": d, "path": saved_path.to_str().unwrap()})).unwrap();
    let bytes = std::fs::read(&saved_path).unwrap();
    let saved = unzip(&bytes);
    let item = text(saved.values().find(|b| text(b).contains("<b:Sources")).expect("a sources part"));
    for want in [
        "<b:Guid>{11111111-2222-3333-4444-555555555555}</b:Guid>",
        "<b:Guid>{66666666-7777-8888-9999-000000000000}</b:Guid>",
        "<b:RefOrder>1</b:RefOrder>",
        "<b:RefOrder>2</b:RefOrder>",
        "Version=\"6\"",
        "SelectedStyle=\"\\APASixthEditionOfficeOnline.xsl\"",
        "<b:Title>Wheels</b:Title>",
    ] {
        assert!(item.contains(want), "{want} in {item}");
    }
    let props = saved.iter().find(|(k, _)| k.to_ascii_lowercase().contains("itemprops")).map(|(_, b)| text(b)).unwrap();
    assert!(props.contains("{A1B2C3D4-0000-4000-8000-00000000AB01}"), "{props}");
    assert!(validator_errors(&bytes).is_empty(), "{:?}", validator_errors(&bytes));
    assert!(structure(&saved).is_empty(), "{:?}", structure(&saved));
    // A new style: the new style's attributes, the sources' GUIDs still there.
    call(&mut c, "cmd.run", json!({"doc": d, "id": "references.citationStyle", "params": {"style": "MLA"}})).unwrap();
    call(&mut c, "doc.save", json!({"doc": d, "path": saved_path.to_str().unwrap()})).unwrap();
    let saved = unzip(&std::fs::read(&saved_path).unwrap());
    let item = text(saved.values().find(|b| text(b).contains("<b:Sources")).unwrap());
    assert!(item.contains("StyleName=\"MLA\"") && !item.contains("APASixth"), "{item}");
    assert!(item.contains("<b:Guid>{11111111-2222-3333-4444-555555555555}</b:Guid>"), "{item}");
    // Unedited, the part is the original's, byte for byte (the corpus test checks that too).
    let (mut c, _) = core();
    let d = call(&mut c, "doc.open", json!({"path": path.to_str().unwrap(), "roundTrip": false})).unwrap()["doc"].as_u64().unwrap();
    let exported = c.dispatch_safe("doc.export", &json!({"doc": d, "format": "docx"}), &[]).unwrap().binary.unwrap();
    let saved = unzip(&exported);
    assert!(saved.values().any(|b| *b == orig["customXml/item1.xml"]), "export keeps the sources part");
    assert!(saved.values().any(|b| *b == orig["customXml/itemProps1.xml"]), "export keeps its itemProps");
}

/// Every citation converted, wherever it is (notes, table cells, text boxes, headers, tracked
/// changes, content controls, bookmarks).
#[test]
fn synthetic_convert_everything() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/citations");
    let out = out_dir("synthetic-all");
    let mut failures = Vec::new();
    let mut rows = Vec::new();
    for path in docx_in(&dir) {
        let row = run(&path, &out, true);
        let name = row.name.clone();
        let mut f: Vec<String> = row.errors.clone();
        if row.reopen != "ok" {
            f.push(format!("reopen: {}", row.reopen));
        }
        // Only citations without text stay foreign.
        let left: usize = row.kinds_after.iter().filter(|(k, _)| k.as_str() != "key").map(|(_, n)| n).sum();
        let blank = row.list.iter().filter(|c| c["kind"] != json!("key") && c["text"].as_str().is_some_and(|t| t.trim().is_empty())).count();
        if left != blank {
            f.push(format!("{left} foreign citations left, expected {blank}: {}", fmt_kinds(&row.kinds_after)));
        }
        f.extend(row.problems_convert.iter().map(|p| format!("convert-save: {p}")));
        f.extend(row.validator_new.iter().map(|p| format!("validator: {p}")));
        for m in f {
            if known(&m).is_none() {
                failures.push(format!("{name}: {m}"));
            }
        }
        rows.push(row);
    }
    print_matrix(&rows);
    assert!(failures.is_empty(), "\n{}", failures.join("\n"));
}

#[test]
#[ignore = "needs $KEY_DOCX_CITE_CORPUS (a folder of real .docx files)"]
fn real_corpus() {
    let Some(dir) = std::env::var_os("KEY_DOCX_CITE_CORPUS") else {
        panic!("set KEY_DOCX_CITE_CORPUS to a folder of .docx files");
    };
    let out = out_dir("real");
    let rows: Vec<Row> = docx_in(Path::new(&dir)).iter().flat_map(|p| [run(p, &out, false), run(p, &out, true)]).collect();
    print_matrix(&rows);
    // What the library can match with certainty: distinct works with a DOI, PMID or ISBN in their
    // embedded data, or a Zotero item URI as their id.
    println!();
    println!("| document | works | DOI | PMID | ISBN | Zotero URI | any |");
    println!("|---|---|---|---|---|---|---|");
    for r in rows.iter().filter(|r| !r.name.ends_with("(all)")) {
        let mut works: BTreeMap<String, Value> = BTreeMap::new();
        for c in r.list.iter().filter(|c| c["kind"] != json!("key")) {
            let items = c["items"].as_array().cloned().unwrap_or_default();
            let emb = c["embedded"].as_array().cloned().unwrap_or_default();
            for (i, it) in items.iter().enumerate() {
                let id = it["id"].as_str().unwrap_or("").to_string();
                let d = if emb.len() == items.len() { emb[i].clone() } else { Value::Null };
                works.entry(id).or_insert(d);
            }
        }
        let has = |d: &Value, k: &str| {
            d[k].as_str().is_some_and(|v| !v.trim().is_empty()) || (k == "PMID" && d["note"].as_str().is_some_and(|n| n.contains("PMID:")))
        };
        let n = |k: &str| works.values().filter(|d| has(d, k)).count();
        let zot = works.keys().filter(|id| id.contains("zotero.org/")).count();
        let any = works.iter().filter(|(id, d)| id.contains("zotero.org/") || ["DOI", "PMID", "ISBN"].iter().any(|k| has(d, k))).count();
        println!("| {} | {} | {} | {} | {} | {} | {} |", r.name, works.len(), n("DOI"), n("PMID"), n("ISBN"), zot, any);
    }
    if let Ok(path) = std::env::var("KEY_DOCX_CITE_JSON") {
        let v: Vec<Value> = rows
            .iter()
            .map(|r| {
                json!({
                    "name": r.name, "openMs": r.open_ms, "listMs": r.list_ms, "kinds": r.kinds, "items": r.items,
                    "embedded": r.embedded, "notes": r.notes, "rects": r.rects, "inversions": r.inversions, "render": r.render,
                    "converted": r.converted, "saveMs": r.save_ms, "reopen": r.reopen, "kindsAfter": r.kinds_after,
                    "keep": r.problems_keep, "convert": r.problems_convert, "parts": [r.unchanged_parts.0, r.unchanged_parts.1, r.unchanged_parts.2],
                    "validator": r.validator_new, "errors": r.errors, "saved": r.saved,
                })
            })
            .collect();
        let mut f = std::fs::File::create(path).unwrap();
        f.write_all(serde_json::to_string_pretty(&v).unwrap().as_bytes()).unwrap();
    }
}

/// Saves that don't go through `doc.save` (the Save button and Save As run the engine's
/// `file.save`/`file.saveAs`) keep Word's original sources part too.
#[test]
fn engine_saves_keep_word_sources() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/citations/word-citations.docx");
    let orig = unzip(&std::fs::read(&path).unwrap());
    let out = out_dir("engine-saves");
    let (mut c, _) = core();
    let d = call(&mut c, "doc.open", json!({"path": path.to_str().unwrap(), "roundTrip": false})).unwrap()["doc"].as_u64().unwrap();
    call(&mut c, "input.text", json!({"doc": d, "text": "x"})).unwrap();
    let saved_path = out.join("save-as.docx");
    call(&mut c, "cmd.run", json!({"doc": d, "id": "file.saveAs", "params": {"path": saved_path.to_str().unwrap()}})).unwrap();
    let saved = unzip(&std::fs::read(&saved_path).unwrap());
    assert!(saved.values().any(|b| *b == orig["customXml/item1.xml"]), "Save As keeps the sources part");
    call(&mut c, "input.text", json!({"doc": d, "text": "y"})).unwrap();
    call(&mut c, "cmd.run", json!({"doc": d, "id": "file.save", "params": {}})).unwrap();
    let saved = unzip(&std::fs::read(&saved_path).unwrap());
    assert!(saved.values().any(|b| *b == orig["customXml/item1.xml"]), "Save keeps the sources part");
    assert!(saved.values().any(|b| *b == orig["customXml/itemProps1.xml"]), "Save keeps its itemProps");
}
