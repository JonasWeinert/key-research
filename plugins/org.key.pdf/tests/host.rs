// org.key.pdf over a workspace host's real packages (docs/architecture/plugin-packages.md,
// "Tests"): the reader's page commands reach the engine through the host's plugin list, bytes in
// and pixels out; the host's own users of the engine (the reader's companion, the legacy
// library's extraction) reach it through `pdf_engine`; and while the plugin is off all of them
// are refused while the rest of the host answers. The host compiles this file under cfg(test)
// from its generated registration list (plugins.rs).
mod tests {
    use crate::backend::{Host, MemoryCompanionStorage, CompanionStorage, sha256_hex};
    use crate::ipc::Output;
    use key_store::pdf::{EngineReply, EngineRequest, PaperPreprocessingDto, TextPageDto};
    use serde_json::{Value, json};
    use std::path::Path;

    fn fixture() -> (std::path::PathBuf, Vec<u8>) {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/interaction.pdf");
        let bytes = std::fs::read(&path).unwrap();
        (path, bytes)
    }

    // PDFium is not thread safe: in-process engines (tests only) take turns.
    static ENGINE: std::sync::Mutex<()> = std::sync::Mutex::new(());

    fn with_host(run: impl FnOnce(&Host, &dyn Fn(&str, Value, &[u8]) -> Result<Output, String>)) {
        let _turn = ENGINE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        // SAFETY: set before this test's engine starts; the engine runs in this process because
        // a test's executable is the test runner, not the host's helper.
        unsafe { std::env::set_var("KEY_PDF_ENGINE_IN_PROCESS", "1") };
        let root = tempfile::tempdir().unwrap();
        let host = Host::new(root.path().to_path_buf()).unwrap();
        let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
        let headers = http::HeaderMap::new();
        let call = |command: &str, args: Value, bytes: &[u8]| runtime.block_on(host.dispatch(command, &args, bytes, &headers));
        run(&host, &call);
    }

    fn json(output: Result<Output, String>) -> Value {
        match output.unwrap() {
            Output::Json(value) => value,
            Output::Binary(_) => panic!("expected JSON"),
        }
    }

    #[test]
    fn the_readers_page_commands_answer_through_the_package_and_are_refused_while_it_is_off() {
        with_host(|host, call| {
            let (_, bytes) = fixture();
            let document = json(call("native_open_buffer", json!({"id": "doc"}), &bytes));
            assert!(document["pages"].as_array().is_some_and(|p| !p.is_empty()));
            let text = json(call("native_text", json!({"id": "doc", "page": 0}), &[]));
            assert!(text["text"].as_str().unwrap().contains("Select this sentence"));
            let render = json!({"requestId": 7, "id": "doc", "page": 0, "width": 32, "height": 32, "x": 0, "y": 0, "rectWidth": 32, "rectHeight": 32});
            let Ok(Output::Binary(pixels)) = call("native_render", render.clone(), &[]) else { panic!("pixels") };
            assert_eq!(pixels.len(), 32 * 32 * 4);
            assert!(!json(call("native_search", json!({"id": "doc", "query": "sentence"}), &[])).as_array().unwrap().is_empty());
            // The host's own way in: the engine's text, as the indexer and companion ask it.
            let Ok(EngineReply::Text(page)) = host.pdf_engine().request(EngineRequest::Text { id: "doc".into(), page: 0 }) else { panic!("text") };
            assert_eq!(page.text, text["text"].as_str().unwrap());

            json(call("plugins_state", json!({"disabled": ["org.key.pdf"]}), &[]));
            let off = Err("PDF is turned off in Settings › Plugins".to_string());
            for (command, args) in [("native_text", json!({"id": "doc", "page": 0})), ("native_render", render.clone()), ("native_close", json!({"id": "doc"}))] {
                assert_eq!(call(command, args, &[]).map(|_| ()), off.clone().map(|_: ()| ()), "{command}");
            }
            assert_eq!(host.pdf_engine().request(EngineRequest::Close { id: "doc".into() }).err(), off.clone().err());
            // The rest of the host keeps answering.
            assert!(call("store_status", json!({}), &[]).is_ok());

            json(call("plugins_state", json!({"disabled": []}), &[]));
            json(call("native_open_buffer", json!({"id": "doc"}), &bytes));
            assert_eq!(json(call("native_text", json!({"id": "doc", "page": 0}), &[])), text);
        });
    }

    #[test]
    fn canonical_native_pages_are_persisted_without_retaining_whole_document_text() {
        with_host(|host, _| {
            let root = tempfile::tempdir().unwrap();
            let library = key_library::Library::open(root.path()).unwrap();
            let (_, bytes) = fixture();
            let hash = sha256_hex(&bytes);
            // What the older library keeps of a PDF: the engine's analysis and each page's text,
            // every page its own record (the reader's repaired pages are kept the same way).
            let engine = host.pdf_engine();
            let Ok(EngineReply::Preprocessing(analysis)) = engine.send(EngineRequest::Preprocess { id: hash.clone() }, bytes.clone()) else { panic!("analysis") };
            library.register(&hash, "Interaction", analysis.document.pages.len()).unwrap();
            for page in 0..analysis.document.pages.len() {
                let Ok(EngineReply::Text(text)) = engine.request(EngineRequest::Text { id: hash.clone(), page }) else { panic!("text") };
                let text: TextPageDto = text;
                library.put(&hash, "native-page", "pdfium-v4", &page.to_string(), &text).unwrap();
            }
            library.put(&hash, "analysis", "pdfium-v4", "document", &analysis).unwrap();

            let analysis: PaperPreprocessingDto = library.get(&hash, "analysis", "pdfium-v4", "document").unwrap().unwrap();
            let storage = MemoryCompanionStorage { library: Some(library.clone()), ..Default::default() };
            let generation = storage.begin(hash.clone(), analysis.document.clone());
            storage.set_document_hash(&hash, generation, hash.clone());
            assert!(storage.install_local_analysis(&hash, generation, analysis, Vec::new()));
            let snapshot = storage.snapshot(&hash).unwrap();
            assert!(snapshot.has_native_text);
            assert!(storage.snapshot_since(&hash, Some(snapshot.analysis_revision)).unwrap().analysis.is_none());
            assert!(storage.records.lock().unwrap()[&hash].text_pages.is_empty());
            assert!(storage.page(&hash, 0).unwrap().text.contains("Select this sentence"));
        });
    }
}
