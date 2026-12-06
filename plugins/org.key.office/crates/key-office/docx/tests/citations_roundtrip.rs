//! Round-trip mode over the citation corpus: a file with another manager's citations opens with
//! them as Key citations and saves them back in that manager's format.
//!
//! - Open → save with no edits: the package is the one a save without round-trip mode writes
//!   (every part but the core and app properties byte for byte), for every synthetic document
//!   and (ignored test, `$KEY_DOCX_CITE_CORPUS`) every real one.
//! - Open → edit one citation → save: only that citation changed, it is still the manager's
//!   (listed again with its works), and the validator finds nothing new.
//! - A new citation is written in the document's format, with its works.
//! - Exports for Zotero, for Word and as plain text, and reopening them.
//!
//! ```sh
//! cargo test --manifest-path plugins/org.key.office/crates/key-office/Cargo.toml -p key-office-docx --test citations_roundtrip
//! KEY_DOCX_CITE_CORPUS=/path/to/docs cargo test --manifest-path plugins/org.key.office/crates/key-office/Cargo.toml -p key-office-docx --test citations_roundtrip -- --ignored --nocapture
//! ```
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::collections::{BTreeMap, BTreeSet};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use key_office_docx::host::Core;
use key_office_docx::ipc::Memory;
use key_office_docx::render::{Renderer, Snapshots};
use serde_json::{Value, json};

fn core() -> (Core, Arc<Renderer>) {
    let snaps = Arc::new(Snapshots::default());
    let sink = Arc::new(Memory::default());
    let r = key_office_docx::render::start_renderer(snaps.clone(), sink.clone());
    (Core::new(snaps, r.clone(), sink), r)
}

fn call(c: &mut Core, cmd: &str, args: Value) -> Value {
    c.dispatch_safe(cmd, &args, &[]).map(|r| r.result).unwrap_or_else(|e| panic!("{cmd}: {e}"))
}

fn export(c: &mut Core, d: u64, extra: Value) -> Vec<u8> {
    let mut args = json!({"doc": d, "format": "docx"});
    if let (Some(a), Some(e)) = (args.as_object_mut(), extra.as_object()) {
        a.extend(e.clone());
    }
    let r = c.dispatch_safe("doc.export", &args, &[]).unwrap_or_else(|e| panic!("doc.export: {e}"));
    r.binary.unwrap_or_default()
}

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

fn validator_errors(bytes: &[u8]) -> BTreeSet<String> {
    let r = wordcraft_validate::validate_bytes(bytes);
    r.findings
        .iter()
        .filter(|f| matches!(f.severity, wordcraft_validate::Severity::Corrupt | wordcraft_validate::Severity::Error))
        .map(|f| format!("{}: {}", f.rule, f.message))
        .collect()
}

/// Parts two saves of the same document write differently whatever their citations.
fn stamped(name: &str) -> bool {
    matches!(name, "docProps/core.xml" | "docProps/app.xml")
}

/// The parts that differ between two packages.
fn differing(a: &Pkg, b: &Pkg) -> Vec<String> {
    let names: BTreeSet<&String> = a.keys().chain(b.keys()).collect();
    names.into_iter().filter(|n| !stamped(n) && a.get(*n) != b.get(*n)).map(|n| n.to_string()).collect()
}

fn first_difference(a: &[u8], b: &[u8]) -> String {
    let (a, b) = (text(a), text(b));
    let at = a.chars().zip(b.chars()).position(|(x, y)| x != y).unwrap_or(a.len().min(b.len()));
    let from = at.saturating_sub(120);
    let snip = |s: &str| s.chars().skip(from).take(320).collect::<String>();
    format!("at char {at}:\n  plain: {}\n  round: {}", snip(&a), snip(&b))
}

fn fixtures() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/citations")
}

fn fixture(name: &str) -> PathBuf {
    fixtures().join(format!("{name}.docx"))
}

fn open(c: &mut Core, path: &Path, round_trip: bool) -> u64 {
    call(c, "doc.open", json!({"path": path.to_str().unwrap(), "roundTrip": round_trip}))["doc"].as_u64().unwrap()
}

fn list(c: &mut Core, d: u64) -> Vec<Value> {
    call(c, "cite.list", json!({"doc": d})).as_array().cloned().unwrap_or_default()
}

fn out_dir(tag: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("key-docx-roundtrip-{tag}-{}", std::process::id()));
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// A citation as `cite.list` shows it, for comparing: its kind, text and works.
fn shape(c: &Value) -> String {
    let items: Vec<String> = c["items"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|i| {
            format!(
                "{}|{}|{}|{}",
                i["locator"].as_str().unwrap_or(""),
                i["prefix"].as_str().unwrap_or(""),
                i["suffix"].as_str().unwrap_or(""),
                i["label"].as_str().unwrap_or("")
            )
        })
        .collect();
    let titles: Vec<String> = c["embedded"].as_array().into_iter().flatten().map(|e| e["title"].as_str().unwrap_or("").to_string()).collect();
    format!("{} {} [{}] {{{}}}", c["kind"].as_str().unwrap_or(""), c["text"].as_str().unwrap_or(""), items.join(", "), titles.join("; "))
}

/// A story part with text runs the engine joined (one `w:t` for two, same formatting) put back
/// together: what Word reads the same.
fn joined(b: &[u8]) -> String {
    text(b).replace("</w:t><w:t xml:space=\"preserve\">", "").replace("</w:t><w:t>", "").replace("<w:t>", "<w:t xml:space=\"preserve\">")
}

/// How an untouched round trip compares with a save without it.
#[derive(Debug, PartialEq)]
enum Same {
    Bytes,
    /// The same but for text runs joined in a paragraph a citation was in.
    JoinedRuns,
}

/// Open → save with no edits: the same package as a save without round-trip mode.
fn untouched(path: &Path) -> Result<(usize, usize, Same), String> {
    let (mut c, _r) = core();
    let plain = open(&mut c, path, false);
    let before = list(&mut c, plain);
    let a = export(&mut c, plain, json!({}));
    let round = open(&mut c, path, true);
    let data = call(&mut c, "cite.getData", json!({"doc": round}));
    let converted = data["roundTrip"]["converted"].as_u64().unwrap_or(0) as usize;
    let during = list(&mut c, round);
    let foreign_before = before.iter().filter(|x| x["kind"] != json!("key")).count();
    let foreign_during = during.iter().filter(|x| x["kind"] != json!("key")).count();
    if foreign_before - foreign_during != converted {
        return Err(format!("{converted} converted, but {foreign_before} foreign citations became {foreign_during}"));
    }
    let b = export(&mut c, round, json!({}));
    // And through `doc.save` (the engine's save, then the round-trip rewrite of the file).
    let dir = out_dir("untouched");
    let saved = dir.join(path.file_name().unwrap());
    call(&mut c, "doc.save", json!({"doc": round, "path": saved.to_str().unwrap()}));
    let s = std::fs::read(&saved).unwrap();
    let (pa, pb, ps) = (unzip(&a), unzip(&b), unzip(&s));
    let mut problems = Vec::new();
    let mut same = Same::Bytes;
    for (what, pkg) in [("export", &pb), ("save", &ps)] {
        for n in differing(&pa, pkg) {
            let (x, y) = (pa.get(&n).map_or(&[][..], |v| v), pkg.get(&n).map_or(&[][..], |v| v));
            if n.starts_with("word/") && joined(x) == joined(y) {
                same = Same::JoinedRuns;
                continue;
            }
            problems.push(format!("{what}: {n} differs {}", first_difference(x, y)));
        }
    }
    let _ = std::fs::remove_dir_all(&dir);
    if problems.is_empty() { Ok((converted, foreign_before, same)) } else { Err(problems.join("\n")) }
}

const ROUND_TRIP_FIXTURES: [&str; 14] = [
    "zotero-intext",
    "zotero-notes",
    "zotero-bookmarks",
    "mendeley-desktop",
    "mendeley-cite",
    "mendeley-cite-long",
    "endnote-inline",
    "endnote-flddata",
    "word-citations",
    "placements",
    "tracked",
    "mixed",
    "citavi",
    "papers",
];

#[test]
fn untouched_citations_save_back_byte_for_byte() {
    let mut failures = Vec::new();
    let mut names: Vec<PathBuf> = std::fs::read_dir(fixtures())
        .unwrap()
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|x| x == "docx"))
        .collect();
    names.sort();
    for p in &names {
        let stem = p.file_stem().unwrap().to_string_lossy().to_string();
        match untouched(p) {
            // The synthetic documents: byte for byte.
            Ok((_, _, Same::JoinedRuns)) => failures.push(format!("{stem}: text runs were joined")),
            Ok((converted, foreign, Same::Bytes)) => {
                // Every citation of a manager Key writes is converted (Citavi, Papers… stay).
                let expect_some = ROUND_TRIP_FIXTURES[..12].contains(&stem.as_str());
                if expect_some && converted == 0 {
                    failures.push(format!("{stem}: nothing converted ({foreign} foreign)"));
                }
            }
            Err(e) => failures.push(format!("{stem}: {e}")),
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n\n"));
}

/// A Key citation's address for these works.
fn href(items: &Value) -> String {
    let list: Vec<key_office_docx::protocol::CiteItemRef> = serde_json::from_value(items.clone()).unwrap();
    key_office_kit::cite::cite_href(&list).unwrap()
}

/// Open, edit the first round-trip citation (a page and its text), save; the reopened file's
/// citations: the same but that one.
fn edit_one(name: &str) -> Result<(), String> {
    let path = fixture(name);
    let (mut c, _r) = core();
    let plain = open(&mut c, &path, false);
    let before: Vec<String> = list(&mut c, plain).iter().map(shape).collect();
    let d = open(&mut c, &path, true);
    let now = list(&mut c, d);
    let target = now.iter().find(|x| x["href"].as_str().is_some_and(|h| h.contains("#keyrt-"))).ok_or("no round-trip citation")?;
    let origin = target["origin"].as_str().unwrap_or("").to_string();
    let mut items = target["items"].clone();
    items[0]["locator"] = json!("99");
    let new_href = href(&items);
    call(&mut c, "cite.apply", json!({"doc": d, "updates": [{"id": target["id"], "text": "(Edited, p. 99)", "href": new_href}]}));
    let after_edit = list(&mut c, d);
    let kept = after_edit.iter().find(|x| x["id"] == target["id"]).ok_or("the edited citation lost its id")?;
    if !kept["href"].as_str().unwrap_or("").contains("#keyrt-") {
        return Err("the edited citation lost its round-trip mark".into());
    }
    let bytes = export(&mut c, d, json!({}));
    let errors = validator_errors(&bytes);
    let base_errors = validator_errors(&std::fs::read(&path).unwrap());
    let new_errors: Vec<&String> = errors.difference(&base_errors).collect();
    if !new_errors.is_empty() {
        return Err(format!("validator: {new_errors:?}"));
    }
    let dir = out_dir("edit");
    let saved = dir.join(format!("{name}.docx"));
    std::fs::write(&saved, &bytes).unwrap();
    let re = open(&mut c, &saved, false);
    let after: Vec<String> = list(&mut c, re).iter().map(shape).collect();
    let _ = std::fs::remove_dir_all(&dir);
    if after.len() != before.len() {
        return Err(format!("{} citations became {}:\n{before:#?}\n{after:#?}", before.len(), after.len()));
    }
    let changed: Vec<(usize, &String, &String)> =
        before.iter().zip(&after).enumerate().filter(|(_, (a, b))| a != b).map(|(i, (a, b))| (i, a, b)).collect();
    if changed.len() != 1 {
        return Err(format!("{} citations changed, not one: {changed:#?}", changed.len()));
    }
    let (_, was, is) = changed[0];
    let kind = was.split(' ').next().unwrap_or("");
    if !is.starts_with(&format!("{kind} (Edited, p. 99)")) || !is.contains("99|") {
        return Err(format!("the edited citation isn't {origin}'s any more, or lost the edit: {was} → {is}"));
    }
    Ok(())
}

#[test]
fn an_edited_citation_is_the_only_one_that_changes() {
    let mut failures = Vec::new();
    for name in [
        "zotero-intext",
        "zotero-notes",
        "zotero-bookmarks",
        "mendeley-desktop",
        "mendeley-cite",
        "mendeley-cite-long",
        "endnote-inline",
        "endnote-flddata",
        "word-citations",
        "placements",
        "tracked",
    ] {
        if let Err(e) = edit_one(name) {
            failures.push(format!("{name}: {e}"));
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n\n"));
}

/// A new citation of a work the document cites and one only Key knows: written in the
/// document's format, both works with their details.
fn new_citation(name: &str, kind: &str) -> Result<(), String> {
    let path = fixture(name);
    let (mut c, _r) = core();
    let d = open(&mut c, &path, true);
    let cited = list(&mut c, d);
    let known = cited.iter().find(|x| x["kind"] == json!("key")).ok_or("no Key citation")?;
    let known_id = known["items"][0]["id"].as_str().unwrap().to_string();
    // A work from the library: its CSL-JSON in Key's data, as the session stores it.
    let mut data = call(&mut c, "cite.getData", json!({"doc": d}));
    let items = data["items"].as_array_mut().unwrap();
    items.push(json!({"id": "lib-lee", "type": "article-journal", "title": "Wheel Thrown Forms", "author": [{"family": "Lee", "given": "Ann"}], "issued": {"date-parts": [[2021]]}, "DOI": "10.5555/wheel.2021"}));
    call(&mut c, "cite.setData", json!({"doc": d, "data": data}));
    call(&mut c, "cmd.run", json!({"doc": d, "id": "caret.docStart"}));
    call(&mut c, "input.text", json!({"doc": d, "text": "New "}));
    let h = href(&json!([{"id": known_id, "locator": "3"}, {"id": "lib-lee"}]));
    call(&mut c, "cite.insert", json!({"doc": d, "href": h, "text": "(Known, p. 3; Lee, 2021)"}));
    let bytes = export(&mut c, d, json!({}));
    if std::env::var_os("KEY_RT_DUMP").is_some() {
        std::fs::write(std::env::temp_dir().join(format!("key-rt-new-{name}.docx")), &bytes).unwrap();
    }
    let errors = validator_errors(&bytes);
    let base_errors = validator_errors(&std::fs::read(&path).unwrap());
    let new_errors: Vec<&String> = errors.difference(&base_errors).collect();
    if !new_errors.is_empty() {
        return Err(format!("validator: {new_errors:?}"));
    }
    let pkg = unzip(&bytes);
    if pkg.keys().any(|k| k.eq_ignore_ascii_case("customXml/keyCitations.xml")) {
        return Err("Key's citation data was saved".into());
    }
    let dir = out_dir("new");
    let saved = dir.join(format!("{name}.docx"));
    std::fs::write(&saved, &bytes).unwrap();
    let re = open(&mut c, &saved, false);
    let after = list(&mut c, re);
    let _ = std::fs::remove_dir_all(&dir);
    let new = after
        .iter()
        .find(|x| x["text"] == json!("(Known, p. 3; Lee, 2021)"))
        .ok_or_else(|| format!("the new citation is missing: {:#?}", after.iter().map(shape).collect::<Vec<_>>()))?;
    if new["kind"] != json!(kind) {
        return Err(format!("the new citation is {} not {kind}", new["kind"]));
    }
    let s = shape(new);
    if !s.contains("Wheel Thrown Forms") || !s.contains("3|") {
        return Err(format!("the new citation lost a work or its page: {s} in {:#?}", after.iter().map(|x| x.to_string()).collect::<Vec<_>>()));
    }
    if after.iter().any(|x| x["kind"] == json!("key")) {
        return Err("a Key citation was left".into());
    }
    Ok(())
}

#[test]
fn a_new_citation_is_written_in_the_documents_format() {
    let mut failures = Vec::new();
    for (name, kind) in [
        ("zotero-intext", "zotero"),
        ("zotero-bookmarks", "zotero"),
        ("mendeley-desktop", "mendeley"),
        ("mendeley-cite", "mendeley"),
        ("mendeley-cite-long", "mendeley"),
        ("endnote-inline", "endnote"),
        ("word-citations", "word"),
    ] {
        if let Err(e) = new_citation(name, kind) {
            failures.push(format!("{name}: {e}"));
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n\n"));
}

#[test]
fn the_documents_style_drives_key_and_a_new_style_goes_back() {
    let (mut c, _r) = core();
    let d = open(&mut c, &fixture("zotero-intext"), true);
    let data = call(&mut c, "cite.getData", json!({"doc": d}));
    assert_eq!(data["style"], json!("apa"), "{data}");
    assert_eq!(data["locale"], json!("en-US"));
    assert_eq!(data["roundTrip"]["format"], json!("zotero"));
    assert_eq!(data["roundTrip"]["support"], json!("full"));
    assert!(data["roundTrip"]["notice"].as_str().unwrap().contains("Zotero-compatible"));
    // The citations are Key's now, with their works as document-only works.
    let l = list(&mut c, d);
    assert!(l.iter().all(|x| x["kind"] == json!("key") && x["origin"] == json!("Zotero")), "{l:#?}");
    assert!(l.iter().all(|x| x["items"][0]["id"].as_str().unwrap().starts_with("doc:")));
    // Same style: the citations are saved as they were even with Key's own text.
    let ids: Vec<Value> = l.iter().map(|x| x["id"].clone()).collect();
    let updates: Vec<Value> = ids.iter().map(|id| json!({"id": id, "text": "(Doe 2020)"})).collect();
    call(&mut c, "cite.apply", json!({"doc": d, "updates": updates}));
    let mut data = call(&mut c, "cite.getData", json!({"doc": d}));
    call(&mut c, "cite.setData", json!({"doc": d, "data": data.clone()}));
    let same = unzip(&export(&mut c, d, json!({})));
    let doc_xml = text(&same["word/document.xml"]);
    assert!(doc_xml.contains("(Doe, ") && !doc_xml.contains("(Doe 2020)"), "Zotero's own text is kept");
    // A new style: every citation takes Key's text, and Zotero's preferences the style.
    data["style"] = json!("ieee");
    call(&mut c, "cite.setData", json!({"doc": d, "data": data}));
    let updates: Vec<Value> = ids.iter().map(|id| json!({"id": id, "text": "[1]"})).collect();
    call(&mut c, "cite.apply", json!({"doc": d, "updates": updates}));
    let pkg = unzip(&export(&mut c, d, json!({})));
    let props = text(&pkg["docProps/custom.xml"]);
    assert!(props.contains("styles/ieee"), "{props}");
    let doc_xml = text(&pkg["word/document.xml"]);
    assert!(doc_xml.contains("ZOTERO_ITEM") && doc_xml.contains(">[1]<"), "{doc_xml}");
    assert!(
        doc_xml.contains("&quot;formattedCitation&quot;:&quot;[1]&quot;") || doc_xml.contains("\"formattedCitation\":\"[1]\""),
        "Zotero's code says the new text"
    );
}

#[test]
fn a_bibliography_goes_back_in_the_managers_field() {
    let (mut c, _r) = core();
    let d = open(&mut c, &fixture("zotero-intext"), true);
    let marks = call(&mut c, "query", json!({"doc": d, "name": "bookmarks.list"}));
    assert!(marks.to_string().contains("_Key_Bibliography"), "Zotero's bibliography is Key's block: {marks}");
    let entries = json!([{"id": "a", "html": "Doe, J. (2020). <i>Kilns</i>. Rewritten.", "text": "Doe, J. (2020). Kilns. Rewritten."}]);
    call(&mut c, "cite.apply", json!({"doc": d, "updates": [], "bibliography": {"entries": entries, "hangingIndent": true}}));
    let pkg = unzip(&export(&mut c, d, json!({})));
    let xml = text(&pkg["word/document.xml"]);
    assert!(xml.contains("ZOTERO_BIBL") && xml.contains("Rewritten."), "{xml}");
    assert!(!xml.contains("_Key_Bibliography"));
    // A bibliography Key inserts in a Zotero document is Zotero's too.
    let (mut c, _r) = core();
    let d = open(&mut c, &fixture("zotero-notes"), true);
    call(&mut c, "cmd.run", json!({"doc": d, "id": "caret.docEnd"}));
    call(&mut c, "input.key", json!({"doc": d, "key": "Enter", "code": "Enter", "mods": {}}));
    call(&mut c, "cite.insertBibliography", json!({"doc": d, "entries": entries, "hangingIndent": true}));
    let xml = text(&unzip(&export(&mut c, d, json!({})))["word/document.xml"]);
    assert!(xml.contains("ZOTERO_BIBL") && xml.contains("Rewritten."), "{xml}");
}

#[test]
fn key_documents_stay_keys_and_switching_to_key_format_sticks() {
    let (mut c, _r) = core();
    let d = open(&mut c, &fixture("key-citations"), true);
    assert!(call(&mut c, "cite.getData", json!({"doc": d}))["roundTrip"].is_null());
    let (mut c, _r) = core();
    let d = open(&mut c, &fixture("zotero-intext"), true);
    let r = call(&mut c, "cite.useKeyFormat", json!({"doc": d}));
    assert_eq!(r["was"], json!("Zotero"));
    let bytes = export(&mut c, d, json!({}));
    let pkg = unzip(&bytes);
    assert!(pkg.contains_key("customXml/keyCitations.xml"));
    let dir = out_dir("keyformat");
    let saved = dir.join("k.docx");
    std::fs::write(&saved, &bytes).unwrap();
    let re = open(&mut c, &saved, true);
    let _ = std::fs::remove_dir_all(&dir);
    assert!(call(&mut c, "cite.getData", json!({"doc": re}))["roundTrip"].is_null(), "a file switched to Key's format opens as Key's");
    assert!(list(&mut c, re).iter().all(|x| x["kind"] == json!("key")));
}

#[test]
fn exports_for_zotero_word_and_plain_text() {
    let dir = out_dir("export");
    for (source, round) in [("key-citations", false), ("mendeley-desktop", true), ("word-citations", true)] {
        let (mut c, _r) = core();
        let d = open(&mut c, &fixture(source), round);
        let n = list(&mut c, d).len();
        for (target, kind) in [("zotero", "zotero"), ("word", "word")] {
            let bytes = export(&mut c, d, json!({"citations": target}));
            let errs = validator_errors(&bytes);
            let base = validator_errors(&std::fs::read(fixture(source)).unwrap());
            assert!(errs.difference(&base).next().is_none(), "{source} for {target}: {errs:?}");
            let path = dir.join(format!("{source}-{target}.docx"));
            std::fs::write(&path, &bytes).unwrap();
            let re = open(&mut c, &path, false);
            let l = list(&mut c, re);
            assert_eq!(l.len(), n, "{source} for {target}: {:#?}", l);
            assert!(
                l.iter().all(|x| x["kind"] == json!(kind) && x["embedded"].as_array().is_some_and(|e| !e.is_empty())),
                "{source} for {target}: {:#?}",
                l
            );
            let pkg = unzip(&bytes);
            assert!(!pkg.contains_key("customXml/keyCitations.xml"), "{source} for {target}");
            if target == "zotero" {
                assert!(text(&pkg["docProps/custom.xml"]).contains("ZOTERO_PREF_1"), "{source}: Zotero's preferences");
            }
            // Back in Key: the round-trip path makes them Key's again.
            let again = open(&mut c, &path, true);
            let back = list(&mut c, again);
            assert!(back.iter().all(|x| x["kind"] == json!("key")), "{source} for {target} reopened: {back:#?}");
        }
        let bytes = export(&mut c, d, json!({"params": {"citations": "plain"}}));
        let pkg = unzip(&bytes);
        let xml = text(&pkg["word/document.xml"]);
        assert!(!xml.contains("key://") && !xml.contains("ADDIN") && !xml.contains("CITATION"), "{source} plain: {xml}");
        let path = dir.join(format!("{source}-plain.docx"));
        std::fs::write(&path, &bytes).unwrap();
        let re = open(&mut c, &path, true);
        assert!(list(&mut c, re).is_empty(), "{source} plain has no citations");
    }
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
#[ignore = "needs $KEY_DOCX_CITE_CORPUS (a folder of real .docx files)"]
fn real_corpus_round_trips() {
    let dir = PathBuf::from(std::env::var("KEY_DOCX_CITE_CORPUS").expect("KEY_DOCX_CITE_CORPUS"));
    let mut files: Vec<PathBuf> =
        std::fs::read_dir(&dir).unwrap().filter_map(|e| e.ok().map(|e| e.path())).filter(|p| p.extension().is_some_and(|x| x == "docx")).collect();
    files.sort();
    let mut failures = Vec::new();
    println!("{:<34} {:>9} {:>9}  result", "file", "foreign", "converted");
    for p in &files {
        let name = p.file_name().unwrap().to_string_lossy().to_string();
        match untouched(p) {
            Ok((conv, foreign, same)) => {
                println!(
                    "{name:<34} {foreign:>9} {conv:>9}  {}",
                    if same == Same::Bytes { "byte-identical" } else { "identical but for joined text runs" }
                )
            }
            Err(e) => {
                println!("{name:<34} {:>9} {:>9}  DIFFERS", "?", "?");
                failures.push(format!("{name}: {e}"));
            }
        }
        // An edit and a new citation in each real file with round-trip citations.
        let (mut c, _r) = core();
        let d = open(&mut c, p, true);
        let l = list(&mut c, d);
        if let Some(t) = l.iter().find(|x| x["href"].as_str().is_some_and(|h| h.contains("#keyrt-"))) {
            let mut items = t["items"].clone();
            items[0]["locator"] = json!("99");
            call(&mut c, "cite.apply", json!({"doc": d, "updates": [{"id": t["id"], "text": "(Edited, p. 99)", "href": href(&items)}]}));
            let bytes = export(&mut c, d, json!({}));
            let new_errors: Vec<String> = validator_errors(&bytes).difference(&validator_errors(&std::fs::read(p).unwrap())).cloned().collect();
            let saved = std::env::temp_dir().join(format!("key-rt-real-{}-{name}", std::process::id()));
            std::fs::write(&saved, &bytes).unwrap();
            let re = open(&mut c, &saved, false);
            let after = list(&mut c, re);
            let _ = std::fs::remove_file(&saved);
            let edited = after.iter().filter(|x| x["text"] == json!("(Edited, p. 99)") && x["kind"] != json!("key")).count();
            println!(
                "{:<34} edit: {} validator: {}",
                "",
                if edited == 1 { "ok" } else { "LOST" },
                if new_errors.is_empty() { "clean".into() } else { format!("{new_errors:?}") }
            );
            if edited != 1 || !new_errors.is_empty() {
                failures.push(format!("{name}: edit {edited}, validator {new_errors:?}"));
            }
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n\n"));
}

/// The `w:tag` values of a story part, in order.
fn tags(xml: &str) -> Vec<String> {
    xml.split("<w:tag w:val=\"").skip(1).filter_map(|t| t.split('"').next().map(str::to_string)).collect()
}

#[test]
fn long_mendeley_cite_tags_keep_every_work() {
    // The engine keeps 1024 characters of a content control's tag; this one is several thousand.
    let path = fixture("mendeley-cite-long");
    let orig = text(&unzip(&std::fs::read(&path).unwrap())["word/document.xml"]);
    let orig_tags = tags(&orig);
    assert!(orig_tags[0].len() > 4000, "the fixture's tag is real-size: {}", orig_tags[0].len());
    for round in [false, true] {
        let (mut c, _r) = core();
        let d = open(&mut c, &path, round);
        let l = list(&mut c, d);
        if round {
            // Its three works, with their details, are Key's for the session.
            assert_eq!(l[0]["items"].as_array().unwrap().len(), 3, "{:#?}", l[0]);
            assert_eq!(l[0]["origin"], json!("Mendeley"));
        } else {
            assert_eq!(l[0]["kind"], json!("mendeley"));
            assert_eq!(l[0]["items"].as_array().unwrap().len(), 3, "{:#?}", l[0]);
            let titles: Vec<&str> = l[0]["embedded"].as_array().unwrap().iter().map(|e| e["title"].as_str().unwrap()).collect();
            assert!(titles.iter().any(|t| t.starts_with("Wheels, Stoking")), "{titles:?}");
            assert!(l[0]["embedded"][0]["abstract"].as_str().unwrap().ends_with("decides for them."));
        }
        // Saved (an edit elsewhere): the tags are the file's, byte for byte, and nothing of the
        // workaround is in the file.
        call(&mut c, "cmd.run", json!({"doc": d, "id": "caret.docStart"}));
        call(&mut c, "input.text", json!({"doc": d, "text": "Edited. "}));
        let dir = out_dir("longtags");
        let saved = dir.join(format!("long-{round}.docx"));
        call(&mut c, "doc.save", json!({"doc": d, "path": saved.to_str().unwrap()}));
        for bytes in [std::fs::read(&saved).unwrap(), export(&mut c, d, json!({}))] {
            let pkg = unzip(&bytes);
            let xml = text(&pkg["word/document.xml"]);
            assert!(xml.contains("Edited. "));
            assert_eq!(tags(&xml), orig_tags, "round trip {round}");
            assert!(!xml.contains("KEYTAG") && !pkg.keys().any(|k| k.contains("controlTags")), "round trip {round}");
        }
        // Reopened: the same three works.
        let re = open(&mut c, &saved, false);
        let again = list(&mut c, re);
        assert_eq!(again[0]["embedded"].as_array().map(Vec::len), Some(3), "round trip {round}: {:#?}", again[0]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}

/// The citation pieces of a package, by part: each story part's field codes (its `w:instrText`
/// and `w:instr` text, in order), `w:fldData`, content control tags and bookmark names; and the
/// parts managers keep their data in (custom properties, custom XML such as Word's `b:Sources`).
fn citation_pieces(pkg: &Pkg) -> BTreeMap<String, String> {
    fn between(xml: &str, open: &str, close: &str) -> Vec<String> {
        let mut out = Vec::new();
        let mut rest = xml;
        while let Some(i) = rest.find(open) {
            let after = &rest[i + open.len()..];
            // Past the open tag's attributes; a self-closing tag holds nothing.
            let Some((attrs, body)) = after.split_once('>') else { break };
            if attrs.ends_with('/') {
                rest = body;
                continue;
            }
            let end = body.find(close).unwrap_or(body.len());
            out.push(body[..end].to_string());
            rest = &body[end..];
        }
        out
    }
    let mut out = BTreeMap::new();
    for (name, bytes) in pkg {
        // A text box's VML copy (`mc:Fallback`) holds the same fields again: Word writes it, the
        // fixtures don't, so only the first copy counts.
        let mut xml = text(bytes);
        while let Some(a) = xml.find("<mc:Fallback") {
            let Some(z) = xml[a..].find("</mc:Fallback>").map(|z| a + z + "</mc:Fallback>".len()) else { break };
            xml.replace_range(a..z, "");
        }
        if (name.starts_with("customXml/item") && !name.contains("Props")) || name == "docProps/custom.xml" {
            out.insert(name.clone(), xml);
        } else if name.starts_with("word/") && name.ends_with(".xml") && !name.contains("_rels") {
            let codes: String = between(&xml, "<w:instrText", "</w:instrText>").concat();
            let simple: Vec<String> = xml.split(" w:instr=\"").skip(1).filter_map(|t| t.split('"').next().map(str::to_string)).collect();
            let data = between(&xml, "<w:fldData", "</w:fldData>");
            let bookmarks: Vec<String> =
                xml.split("<w:bookmarkStart").skip(1).filter_map(|t| t.split("w:name=\"").nth(1)?.split('"').next().map(str::to_string)).collect();
            let control_tags = tags(&xml);
            if !codes.is_empty() || !simple.is_empty() || !data.is_empty() || !control_tags.is_empty() {
                out.insert(name.clone(), format!("codes={codes}\nsimple={simple:?}\nfldData={data:?}\ntags={control_tags:?}\nbookmarks={bookmarks:?}"));
            }
        }
    }
    out
}

/// Open in round-trip mode → save with no edits: every citation piece is the original file's,
/// byte for byte (field codes, field data, control tags, bookmarks, custom properties, Word's
/// sources part).
#[test]
fn untouched_citations_keep_the_original_files_codes_and_data() {
    let mut failures = Vec::new();
    for name in ROUND_TRIP_FIXTURES {
        let path = fixture(name);
        let original = citation_pieces(&unzip(&std::fs::read(&path).unwrap()));
        let (mut c, _r) = core();
        let d = open(&mut c, &path, true);
        let dir = out_dir("pieces");
        let saved = dir.join(format!("{name}.docx"));
        call(&mut c, "doc.save", json!({"doc": d, "path": saved.to_str().unwrap()}));
        let pkg = unzip(&std::fs::read(&saved).unwrap());
        let _ = std::fs::remove_dir_all(&dir);
        if pkg.keys().any(|k| k.contains("endnoteData") || k.contains("fieldCodes")) {
            failures.push(format!("{name}: Key's records went into the file"));
        }
        let after = citation_pieces(&pkg);
        for (part, was) in &original {
            match after.get(part) {
                Some(is) if is == was => {}
                Some(is) => failures.push(format!("{name}: {part} differs {}", first_difference(was.as_bytes(), is.as_bytes()))),
                None => failures.push(format!("{name}: {part} lost its citation pieces")),
            }
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

/// One format to another and back: a Key citation of two works (one link per work, a page on the
/// second) saved as Zotero's or EndNote's citation, opened again (round-trip mode), switched to
/// Key's format and saved, keeps its two works and the page.
fn key_to_and_back(target: &str) -> Result<(), String> {
    use key_office_kit::cite::pieces;
    let (mut c, _r) = core();
    let d = call(&mut c, "doc.new", json!({}))["doc"].as_u64().unwrap();
    let works = json!([
        {"id": "lib-doe", "type": "article-journal", "title": "Kiln Atmospheres", "author": [{"family": "Doe", "given": "Jo"}], "issued": {"date-parts": [[2020]]}},
        {"id": "lib-roe", "type": "book", "title": "Glaze Chemistry", "author": [{"family": "Roe", "given": "Al"}], "issued": {"date-parts": [[2021]]}, "publisher": "Clay Press"},
    ]);
    call(&mut c, "cite.setData", json!({"doc": d, "data": {"style": "apa", "items": works}}));
    call(&mut c, "input.text", json!({"doc": d, "text": "Clay "}));
    let items = [json!({"id": "lib-doe"}), json!({"id": "lib-roe", "locator": "4"})];
    let parts = [
        pieces::Part { text: "(".into(), item: None },
        pieces::Part { text: "Doe, 2020".into(), item: Some(0) },
        pieces::Part { text: "; ".into(), item: None },
        pieces::Part { text: "Roe, 2021, p. 4".into(), item: Some(1) },
        pieces::Part { text: ")".into(), item: None },
    ];
    let ps = pieces::build_key(&items, "g1", &parts, "(Doe, 2020; Roe, 2021, p. 4)").unwrap();
    call(&mut c, "cite.insert", json!({"doc": d, "href": ps[0].href, "text": "(Doe, 2020; Roe, 2021, p. 4)", "pieces": ps}));
    assert_eq!(list(&mut c, d).len(), 1);
    // Key → the manager's format.
    let dir = out_dir(&format!("formats-{target}"));
    let theirs = dir.join("theirs.docx");
    std::fs::write(&theirs, export(&mut c, d, json!({"citations": target}))).unwrap();
    let plain = open(&mut c, &theirs, false);
    let found = list(&mut c, plain);
    let field = found.iter().find(|x| x["kind"] == json!(target)).ok_or_else(|| format!("no {target} citation: {found:?}"))?;
    if field["items"].as_array().map(Vec::len) != Some(2) || !shape(field).contains("4|") {
        return Err(format!("{target} lost a work or the page: {}", shape(field)));
    }
    // … → Key: round-trip mode, then Key's format chosen for the document.
    let round = open(&mut c, &theirs, true);
    call(&mut c, "cite.useKeyFormat", json!({"doc": round}));
    let ours = dir.join("ours.docx");
    std::fs::write(&ours, export(&mut c, round, json!({}))).unwrap();
    let back = open(&mut c, &ours, false);
    let found = list(&mut c, back);
    let _ = std::fs::remove_dir_all(&dir);
    let key = found.iter().find(|x| x["kind"] == json!("key")).ok_or_else(|| format!("no Key citation back: {found:?}"))?;
    let got: Vec<(String, String)> = key["items"].as_array().unwrap().iter().map(|i| (i["id"].as_str().unwrap_or("").to_string(), i["locator"].as_str().unwrap_or("").to_string())).collect();
    if got.len() != 2 || got[1].1 != "4" || !got[0].1.is_empty() {
        return Err(format!("{target} → Key: {got:?}"));
    }
    // The works are the document's own again, with their records.
    let data = call(&mut c, "cite.getData", json!({"doc": back}));
    let titles: Vec<&str> = data["items"].as_array().into_iter().flatten().filter_map(|w| w["title"].as_str()).collect();
    if !(titles.contains(&"Kiln Atmospheres") && titles.contains(&"Glaze Chemistry")) {
        return Err(format!("{target} → Key lost the works' records: {titles:?}"));
    }
    Ok(())
}

#[test]
fn key_citations_go_to_zotero_and_endnote_and_come_back() {
    let failures: Vec<String> = ["zotero", "endnote"].iter().filter_map(|t| key_to_and_back(t).err().map(|e| format!("{t}: {e}"))).collect();
    assert!(failures.is_empty(), "{failures:#?}");
}

/// The document's citation format chosen in Key: Zotero's saves every citation as Zotero's (the
/// ones already there too), Key's again saves Key's links.
#[test]
fn choosing_a_format_converts_the_citations_already_there() {
    let (mut c, _r) = core();
    let d = call(&mut c, "doc.new", json!({}))["doc"].as_u64().unwrap();
    call(&mut c, "cite.setData", json!({"doc": d, "data": {"style": "apa", "items": [{"id": "lib-doe", "type": "book", "title": "Kilns", "author": [{"family": "Doe"}], "issued": {"date-parts": [[2020]]}}]}}));
    call(&mut c, "input.text", json!({"doc": d, "text": "Clay "}));
    call(&mut c, "cite.insert", json!({"doc": d, "href": href(&json!([{"id": "lib-doe", "locator": "9"}])), "text": "(Doe, 2020, p. 9)"}));
    let r = call(&mut c, "cite.setFormat", json!({"doc": d, "format": "zotero"}));
    assert_eq!((r["changed"].as_bool(), r["roundTrip"]["format"].as_str()), (Some(true), Some("zotero")));
    assert_eq!(call(&mut c, "cite.getData", json!({"doc": d}))["roundTrip"]["format"], "zotero");
    let dir = out_dir("set-format");
    let saved = dir.join("zotero.docx");
    std::fs::write(&saved, export(&mut c, d, json!({}))).unwrap();
    let z = open(&mut c, &saved, false);
    let found = list(&mut c, z);
    assert_eq!(found.iter().map(|x| x["kind"].as_str().unwrap()).collect::<Vec<_>>(), ["zotero"], "{found:?}");
    assert_eq!(found[0]["items"][0]["locator"], "9");
    // Back to Key's format: Key's links again.
    call(&mut c, "cite.setFormat", json!({"doc": d, "format": "key"}));
    let saved = dir.join("key.docx");
    std::fs::write(&saved, export(&mut c, d, json!({}))).unwrap();
    let k = open(&mut c, &saved, false);
    assert_eq!(list(&mut c, k)[0]["kind"], "key");
    let _ = std::fs::remove_dir_all(&dir);
    assert!(c.dispatch_safe("cite.setFormat", &json!({"doc": d, "format": "mendeley"}), &[]).is_err());
}
