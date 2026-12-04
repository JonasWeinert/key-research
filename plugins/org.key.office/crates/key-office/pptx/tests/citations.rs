//! Key citations on slides survive key-pptx's PPTX writer and reader. PPTX has no fields,
//! so a citation is a run whose hyperlink is Key's address (`key://source/<id>?cite=…`, as in
//! notes and DOCX); its works travel in the deck's tags (`p:custDataLst` → `ppt/tags/tagN.xml`),
//! a shape's tags say which citation ids it holds (docs/office/office-architecture.md, C).
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::io::Read;
use std::sync::Arc;

use deckcraft_engine::Session;
use deckcraft_engine::cmd::file::{open_presentation, save_bytes};
use deckcraft_engine::model::text::{Action, Run, TextBody};
use serde_json::json;

const HREF: &str = "key://source/8f2c1a?cite=%5B%7B%22id%22%3A%228f2c1a%22%2C%22locator%22%3A%2212%22%7D%5D";

#[test]
fn a_citation_on_a_slide_round_trips_through_pptx() {
    let mut s = Session::with_new();
    s.execute("shape.insert", &json!({"preset": "rect", "rect": [40, 40, 400, 80]})).expect("shape");
    // The engine's own link command makes a well-formed hyperlink; move it from the shape onto a
    // run (the citation's text).
    s.execute("insert.hyperlink", &json!({"url": HREF})).expect("link");
    let works =
        json!([{"id": "8f2c1a", "type": "article-journal", "title": "A study", "author": [{"family": "Smith"}], "issued": {"date-parts": [[2020]]}}])
            .to_string();
    s.edit(|p, _| {
        let slide = Arc::make_mut(&mut p.slides[0]);
        let shape = slide.shapes.last_mut().ok_or_else(|| deckcraft_engine::EngineError::Other("no shape".into()))?;
        let link = shape.click.take().ok_or_else(|| deckcraft_engine::EngineError::Other("no link".into()))?;
        let mut body = TextBody::from_text("Effects were large ");
        let mut cite = Run::new("(Smith 2020)");
        cite.props.link = Some(link);
        body.paragraphs[0].runs.push(cite);
        shape.text = Some(body);
        shape.tags.push(("KEY_CITATIONS".into(), "c1".into()));
        p.tags.push(("KEY_CITATION_DATA".into(), works.clone()));
        // A stable slide identity for `key://…#slide:<id>` links (survives reordering).
        Arc::make_mut(&mut p.slides[0]).tags.push(("KEY_SLIDE".into(), "3b9e".into()));
        Ok(())
    })
    .expect("edit");
    let doc = s.doc().expect("doc").doc.clone();
    let bytes = save_bytes(&doc, "pptx").expect("save");

    // The package carries the link target and the tag parts.
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).expect("zip");
    let names: Vec<String> = zip.file_names().map(str::to_string).collect();
    assert!(names.iter().any(|n| n.starts_with("ppt/tags/")), "tag parts written: {names:?}");
    let mut rels = String::new();
    zip.by_name("ppt/slides/_rels/slide1.xml.rels").expect("slide rels").read_to_string(&mut rels).expect("read");
    assert!(rels.contains("key://source/8f2c1a"), "the run's hyperlink target is Key's address");

    // And reads back as it was.
    let back = open_presentation("cited.pptx", &bytes).expect("reopen");
    let shape = back.slides[0].shapes.iter().find(|sh| sh.tags.iter().any(|(k, _)| k == "KEY_CITATIONS")).expect("shape tags kept");
    let run = shape.text.as_ref().expect("text").paragraphs[0].runs.iter().find(|r| r.props.link.is_some()).expect("cited run");
    assert_eq!(run.text, "(Smith 2020)");
    match &run.props.link.as_ref().expect("link").action {
        Action::Url { url } => assert_eq!(url, HREF),
        other => panic!("unexpected action {other:?}"),
    }
    assert!(back.slides[0].tags.iter().any(|(k, v)| k == "KEY_SLIDE" && v == "3b9e"), "slide tags kept");
    let data = back.tags.iter().find(|(k, _)| k == "KEY_CITATION_DATA").map(|(_, v)| v.clone()).expect("deck tags kept");
    assert_eq!(serde_json::from_str::<serde_json::Value>(&data).expect("json"), serde_json::from_str::<serde_json::Value>(&works).expect("json"));
}

/// Citation managers have no citation form in PowerPoint files: Zotero, Mendeley, Citavi and
/// Paperpile paste formatted text, EndNote's PowerPoint tool (Windows) inserts static text, Papers'
/// Magic Citations type text. So a deck's other-manager citations are its text, kept as is, and
/// the "plain" export makes Key's citations the same: text without Key's link or tags.
#[test]
fn a_plain_export_keeps_citation_text_and_drops_keys_links_and_tags() {
    let mut s = Session::with_new();
    s.execute("shape.insert", &json!({"preset": "rect", "rect": [40, 40, 400, 80]})).expect("shape");
    s.execute("insert.hyperlink", &json!({"url": HREF})).expect("link");
    s.execute("shape.insert", &json!({"preset": "rect", "rect": [40, 200, 400, 80]})).expect("shape");
    s.execute("insert.hyperlink", &json!({"url": "https://example.org/paper"})).expect("web link");
    s.edit(|p, _| {
        let slide = Arc::make_mut(&mut p.slides[0]);
        let n = slide.shapes.len();
        let web = slide.shapes[n - 1].click.take().ok_or_else(|| deckcraft_engine::EngineError::Other("no link".into()))?;
        let key = slide.shapes[n - 2].click.take().ok_or_else(|| deckcraft_engine::EngineError::Other("no link".into()))?;
        let mut body = TextBody::from_text("Effects were large ");
        let mut cite = Run::new("(Smith 2020)");
        cite.props.link = Some(key);
        body.paragraphs[0].runs.push(cite);
        slide.shapes[n - 2].text = Some(body);
        slide.shapes[n - 2].tags.push(("KEY_CITATIONS".into(), "8f2c1a".into()));
        // A citation as EndNote or Zotero puts it on a slide: text, here beside a web link.
        let mut other = TextBody::from_text("As shown before (Jones et al., 2019) ");
        let mut site = Run::new("the paper");
        site.props.link = Some(web);
        other.paragraphs[0].runs.push(site);
        slide.shapes[n - 1].text = Some(other);
        slide.shapes[n - 1].tags.push(("OTHER_TAG".into(), "kept".into()));
        p.tags.push(("KEY_CITATION_DATA".into(), "{}".into()));
        Ok(())
    })
    .expect("edit");
    let doc = s.doc().expect("doc").doc.clone();
    let flat = key_office_pptx::cite::flattened(&doc);
    let bytes = save_bytes(&flat, "pptx").expect("save");
    let back = open_presentation("plain.pptx", &bytes).expect("reopen");
    let shapes = &back.slides[0].shapes;
    let runs: Vec<&Run> = shapes.iter().filter_map(|sh| sh.text.as_ref()).flat_map(|t| t.paragraphs.iter().flat_map(|p| p.runs.iter())).collect();
    let text: String = runs.iter().map(|r| r.content()).collect();
    assert!(text.contains("Effects were large (Smith 2020)"), "{text}");
    assert!(text.contains("As shown before (Jones et al., 2019) the paper"), "{text}");
    let urls: Vec<String> = runs
        .iter()
        .filter_map(|r| match &r.props.link.as_ref()?.action {
            Action::Url { url } => Some(url.clone()),
            _ => None,
        })
        .collect();
    assert_eq!(urls, vec!["https://example.org/paper".to_string()], "Key's link went, the web link stayed");
    assert!(!back.tags.iter().any(|(k, _)| k == "KEY_CITATION_DATA"), "no citation data");
    assert!(!shapes.iter().any(|sh| sh.tags.iter().any(|(k, _)| k == "KEY_CITATIONS")), "no citation tags");
    assert!(shapes.iter().any(|sh| sh.tags.iter().any(|(k, v)| k == "OTHER_TAG" && v == "kept")), "other tags kept");
    // The deck itself keeps its citation data.
    assert!(doc.tags.iter().any(|(k, _)| k == "KEY_CITATION_DATA"));
}
