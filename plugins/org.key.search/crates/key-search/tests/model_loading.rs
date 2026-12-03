//! A search never waits for the search model: while llama-server starts (up to 90 s on a cold
//! Mac) the library's search answers at once by keywords, and so it does when the server is
//! slow to embed the query; once the model is there, searches use vectors again. Runs against
//! a stand-in server (tests/fake-llama-server.py, needs python3) over a model folder that only
//! looks downloaded.
use key_plugin::Instance;
use key_search::Search;
use key_store::Store;
use serde_json::json;
use std::path::Path;
use std::time::{Duration, Instant};

/// A models folder in which the search model counts as downloaded and verified (sparse files
/// of the right size, its checksums stamped).
fn fake_models(root: &Path) {
    let spec = key_models::manifest().iter().find(|s| s.id == key_models::EMBEDDINGS).unwrap();
    let dir = root.join(&spec.id).join(&spec.revision);
    std::fs::create_dir_all(&dir).unwrap();
    let mut stamp = serde_json::Map::new();
    for file in &spec.files {
        let path = dir.join(&file.path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::File::create(&path).unwrap().set_len(file.size).unwrap();
        stamp.insert(file.path.clone(), json!(file.sha256));
    }
    std::fs::write(dir.join(".verified"), serde_json::to_vec(&stamp).unwrap()).unwrap();
    assert!(key_models::Models::new(root).ready(key_models::EMBEDDINGS));
}

fn timed(search: &Search, text: &str) -> (String, Duration) {
    let started = Instant::now();
    let found = search.dispatch("store_search", &json!({ "text": text })).unwrap().unwrap();
    (found.to_string(), started.elapsed())
}

#[test]
fn searches_go_by_keywords_while_the_model_starts_and_by_meaning_once_it_is_there() {
    if std::process::Command::new("python3").arg("--version").output().is_err() {
        eprintln!("skipped: no python3 for the stand-in server");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let models = dir.path().join("models");
    fake_models(&models);
    let control = dir.path().join("control");
    std::fs::create_dir_all(&control).unwrap();
    let server = dir.path().join("llama-server");
    std::fs::copy(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fake-llama-server.py"), &server).unwrap();
    std::process::Command::new("chmod").arg("+x").arg(&server).status().unwrap();
    // The server takes three seconds to come up, as a model loading.
    std::fs::write(control.join("start_delay_ms"), "3000").unwrap();
    // SAFETY: set before any thread of this test binary reads them (one test in this file).
    unsafe {
        std::env::set_var("KEY_MODEL_DIR", &models);
        std::env::set_var("KEY_LLAMA_SERVER", &server);
        std::env::set_var("FAKE_LLAMA_DIR", &control);
        std::env::set_var("KEY_EMBED_BULK_SERVER", "0");
        std::env::set_var(key_models::AUTO_ENV, "0");
    }
    let store = Store::open(&dir.path().join("library")).unwrap();
    let input = serde_json::from_value(json!({"kind": "reference", "title": "Bed nets", "abstract": "Insecticide-treated bed nets cut malaria in rural villages by half.", "indexStatus": "pending"})).unwrap();
    let id = store.insert_source(input).unwrap().id;
    let started = Instant::now();
    let search = Search::new(store.clone(), None, None);

    // While the model starts: every search answers at once, by keywords.
    let mut found = false;
    while started.elapsed() < Duration::from_millis(2_500) {
        let (hits, took) = timed(&search, "malaria villages");
        assert!(took < Duration::from_millis(300), "a search waited {took:?} for the model");
        found |= hits.contains(&id);
        std::thread::sleep(Duration::from_millis(100));
    }
    assert!(found, "keyword hits while the model starts");
    assert_eq!(std::fs::read_to_string(control.join("queries")).unwrap_or_default().lines().count(), 0);

    // Once it is there, the query is embedded (searched by meaning too) and the passage has
    // its vector.
    let ready = Instant::now();
    loop {
        let (hits, took) = timed(&search, "malaria villages");
        let queries = std::fs::read_to_string(control.join("queries")).unwrap_or_default().lines().count();
        if queries > 0 && store.vector_count().unwrap() > 0 {
            assert!(hits.contains(&id));
            assert!(took < Duration::from_millis(500), "{took:?}");
            break;
        }
        assert!(ready.elapsed() < Duration::from_secs(30), "the model never came up");
        std::thread::sleep(Duration::from_millis(200));
    }

    // A server slow to embed the query: keywords after a few hundred milliseconds.
    std::fs::write(control.join("embed_delay_ms"), "3000").unwrap();
    let (hits, took) = timed(&search, "malaria villages");
    assert!(hits.contains(&id));
    assert!(took < Duration::from_millis(1_000), "{took:?}");
    search.stop();
}
