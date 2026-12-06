//! Turning org.key.pdf off and on again (docs/architecture/plugin-packages.md, "Disabling"):
//! the kernel lets a core package be switched off while the rest of the app keeps working, the
//! workspace host stops the engine and refuses its reader commands and `pdf_engine` by name,
//! a PDF's annotations stay in the library, and turning it on restores the engine.
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, Kernel, PluginState, Registry};
use key_plugin::{Host, Payload, Plugins};
use key_store::Store;
use key_store::pdf::{EngineReply, EngineRequest, decode_reply};
use serde_json::{Value, json};
use std::path::PathBuf;

fn kernel() -> Kernel {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../first-party");
    let registry = Registry::load_dir(&dir).unwrap();
    assert!(registry.issues.is_empty(), "{:?}", registry.issues);
    let manifest = registry.manifest("org.key.pdf").expect("the package's manifest sits beside the first-party ones");
    assert_eq!(serde_json::to_value(&manifest.layer).unwrap(), "core");
    Kernel::new(registry, Audit::memory(), None)
}

fn verdict(k: &mut Kernel, action: &str, params: Value) -> String {
    let call: Call = serde_json::from_value(json!({"caller": Caller::Ui { window_id: 1 }, "action": action, "params": params})).unwrap();
    match k.decide(call).verdict {
        Verdict::Refuse { code, .. } => code,
        Verdict::Confirm { .. } => "confirm".into(),
        Verdict::Allow => "allow".into(),
    }
}

#[test]
fn the_kernel_switches_pdf_off_and_the_rest_of_the_app_keeps_working() {
    let mut k = kernel();
    k.disable("org.key.pdf").unwrap();
    assert_eq!(k.registry.state("org.key.pdf"), Some(PluginState::Disabled));
    // PDF sources stay in the library; highlights stay listed and found by search.
    let w = json!({"workspaceId": "w1"});
    assert_eq!(verdict(&mut k, "library.summary.get", w.clone()), "allow");
    assert_eq!(verdict(&mut k, "annotation.highlight.list", w.clone()), "allow");
    assert_eq!(verdict(&mut k, "note.list", w), "allow");
    k.enable("org.key.pdf").unwrap();
    assert_eq!(k.registry.state("org.key.pdf"), Some(PluginState::Enabled));
}

fn fixture() -> Vec<u8> {
    std::fs::read(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/fixtures/interaction.pdf")).unwrap()
}

fn engine(plugins: &Plugins, request: EngineRequest, bytes: &[u8]) -> Result<EngineReply, String> {
    match plugins.call("pdf_engine", &serde_json::to_value(request).unwrap(), bytes).unwrap()? {
        Payload::Binary(frame) => decode_reply(&frame).unwrap(),
        Payload::Json(_) => panic!("pdf_engine answers with a frame"),
    }
}

#[test]
fn the_host_stops_the_engine_refuses_its_commands_and_keeps_annotations() {
    // SAFETY: set before any engine starts in this test binary; nothing reads it concurrently.
    unsafe { std::env::set_var("KEY_PDF_ENGINE_IN_PROCESS", "1") };
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let plugins = Plugins::new(vec![key_pdf::plugin()], Host::new(store.clone()));
    let bytes = fixture();
    let paper = store.insert_source(serde_json::from_value(json!({"kind": "pdf", "title": "Paper"})).unwrap()).unwrap().id;
    let highlight = json!({"id": "h1", "text": "Select this sentence", "color": "green", "anchor": {"pages": [{"page": 0}]}});
    store.apply_annotations(&paper, &[highlight.clone()], &[]).unwrap();

    let Ok(EngineReply::Document(document)) = engine(&plugins, EngineRequest::OpenBytes { id: "a".into() }, &bytes) else { panic!("opens") };
    assert!(!document.pages.is_empty());
    let Ok(EngineReply::Text(text)) = engine(&plugins, EngineRequest::Text { id: "a".into(), page: 0 }, &[]) else { panic!("reads") };
    assert!(text.text.contains("Select this sentence"));
    // The reader's own commands: a page's text and a render's pixels.
    let page = plugins.dispatch("native_text", &json!({"id": "a", "page": 0})).unwrap().unwrap();
    assert_eq!(page["text"], json!(text.text));
    let render = json!({"requestId": 1, "id": "a", "page": 0, "width": 64, "height": 64, "x": 0, "y": 0, "rectWidth": 64, "rectHeight": 64});
    let Some(Ok(Payload::Binary(pixels))) = plugins.call("native_render", &render, &[]) else { panic!("renders") };
    assert_eq!(pixels.len(), 64 * 64 * 4);

    plugins.set_disabled(&["org.key.pdf".into()]);
    let off = "PDF is turned off in Settings › Plugins";
    assert_eq!(plugins.dispatch("native_text", &json!({"id": "a", "page": 0})), Some(Err(off.into())));
    assert_eq!(plugins.call("native_render", &render, &[]).map(|r| r.err()), Some(Some(off.into())));
    assert_eq!(engine(&plugins, EngineRequest::Text { id: "a".into(), page: 0 }, &[]).err(), Some(off.into()));
    // Its data is the library's and stays where it is.
    // (Stored as model v2: the payload upgraded as it was written.)
    let kept = store.annotations(&paper).unwrap();
    assert_eq!((kept.len(), &kept[0]["id"], &kept[0]["text"], &kept[0]["color"], kept[0]["v"].as_i64()), (1, &highlight["id"], &highlight["text"], &highlight["color"], Some(2)));

    plugins.set_disabled(&[]);
    // A new engine: documents open again (the old one's handles went with it).
    assert!(engine(&plugins, EngineRequest::Text { id: "a".into(), page: 0 }, &[]).is_err());
    let Ok(EngineReply::Document(_)) = engine(&plugins, EngineRequest::OpenBytes { id: "a".into() }, &bytes) else { panic!("opens again") };
    let Ok(EngineReply::Search(matches)) = engine(&plugins, EngineRequest::Search { id: "a".into(), query: "sentence".into() }, &[]) else { panic!("searches") };
    assert!(!matches.is_empty());
    let Ok(EngineReply::Search(cached)) = engine(&plugins, EngineRequest::SearchPages { pages: vec![text], query: "sentence".into() }, &[]) else { panic!("searches pages") };
    assert_eq!(cached.len(), matches.iter().filter(|m| m.page == 0).count());
    assert_eq!(store.annotations(&paper).unwrap(), kept);
}
