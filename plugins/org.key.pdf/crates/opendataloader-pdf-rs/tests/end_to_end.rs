use opendataloader_pdf::model::Block;
use opendataloader_pdf::{convert, ConvertOptions};
use std::path::{Path, PathBuf};

/// PDFium is not safe to use from two threads at once: the tests that convert take turns.
static PDFIUM: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/fixtures").join(name)
}

/// The labels of every reference list on `page`.
fn reference_labels(document: &opendataloader_pdf::model::Document, page: usize) -> Vec<Option<String>> {
    document
        .pages
        .iter()
        .filter(|p| p.number == page)
        .flat_map(|p| &p.blocks)
        .flat_map(|b| match b {
            Block::ReferenceList { items, .. } => items.iter().map(|i| i.label.clone()).collect(),
            _ => Vec::new(),
        })
        .collect()
}

/// A layout model on this machine: OPENDATALOADER_ONNX_MODEL, the file next to the crate, or
/// the dev cache (`node tools/models/fetch.mjs pp-doclayoutv4-int8`).
#[cfg(feature = "onnx")]
fn v4_model() -> Option<PathBuf> {
    let cache = std::env::var_os("HOME").map(|home| PathBuf::from(home).join("Library/Caches/Key/dev-models/pp-doclayoutv4-int8"));
    std::env::var_os("OPENDATALOADER_ONNX_MODEL")
        .map(PathBuf::from)
        .into_iter()
        .chain([opendataloader_pdf::bundled_onnx_model_path()])
        .chain(cache.and_then(|dir| std::fs::read_dir(dir).ok()).into_iter().flatten().flatten().map(|e| e.path().join("model_int8.onnx")))
        .find(|path| path.is_file())
}

#[test]
fn numbered_references_are_split_at_each_entry_without_the_model() {
    let _turn = PDFIUM.lock().unwrap_or_else(|e| e.into_inner());
    let document = convert(&fixture("PUBMED_30253764.pdf"), &ConvertOptions { pages: Some(vec![11]), ..ConvertOptions::default() }).unwrap();
    let labels = reference_labels(&document, 11);
    let expected: Vec<Option<String>> = (1..=33).map(|n| Some(n.to_string())).collect();
    assert_eq!(labels, expected);
}

#[cfg(feature = "onnx")]
#[test]
fn the_v4_model_leads_its_pages_and_finds_every_reference_entry() {
    let _turn = PDFIUM.lock().unwrap_or_else(|e| e.into_inner());
    let Some(model) = v4_model() else {
        eprintln!("skipped: no PP-DocLayoutV4 model on this machine");
        return;
    };
    let options = ConvertOptions { pages: Some(vec![1, 11]), onnx_model: Some(model), ..ConvertOptions::default() };
    let document = convert(&fixture("PUBMED_30253764.pdf"), &options).unwrap();
    assert_eq!(document.layout_model_pages, [1, 11]);
    let expected: Vec<Option<String>> = (1..=33).map(|n| Some(n.to_string())).collect();
    assert_eq!(reference_labels(&document, 11), expected);
    // Every entry keeps its lines (sentence and highlight geometry).
    for page in &document.pages {
        for block in &page.blocks {
            if let Block::ReferenceList { items, .. } = block {
                assert!(items.iter().all(|item| !item.lines.is_empty()));
            }
        }
    }
    // The first page's title is a heading.
    assert!(document.pages[0].blocks.iter().any(|b| matches!(b, Block::Heading { text, .. } if text.contains("malaria") || text.contains("Malaria"))));
}

#[cfg(feature = "onnx")]
#[test]
fn selected_pages_are_the_first_and_the_bibliography() {
    let _turn = PDFIUM.lock().unwrap_or_else(|e| e.into_inner());
    let Some(model) = v4_model() else {
        eprintln!("skipped: no PP-DocLayoutV4 model on this machine");
        return;
    };
    let options = ConvertOptions { onnx_model: Some(model), model_pages: opendataloader_pdf::ModelPages::Selected { budget: 3 }, ..ConvertOptions::default() };
    let document = convert(&fixture("PUBMED_30253764.pdf"), &options).unwrap();
    assert!(document.layout_model_pages.len() <= 3);
    assert!(document.layout_model_pages.contains(&1) && document.layout_model_pages.contains(&11), "{:?}", document.layout_model_pages);
    assert_eq!(reference_labels(&document, 11).len(), 33);
}

#[test]
fn optional_engines_are_disabled_by_default() {
    let options = ConvertOptions::default();
    assert!(options.onnx_model.is_none());
    assert!(options.xml_input.is_none());
}

#[cfg(feature = "onnx")]
#[test]
fn bundled_model_is_present() {
    let model = opendataloader_pdf::bundled_onnx_model_path();
    // Downloaded on demand, not in the repository (see README).
    if !model.is_file() {
        eprintln!("skipped: no local layout model at {}", model.display());
        return;
    }
    assert!(
        model.is_file(),
        "missing bundled model at {}",
        model.display()
    );
    assert!(std::fs::metadata(model).unwrap().len() > 60_000_000);
}
