//! The `metadata.extractors` seam end to end over the page corpus: key-store's web_meta
//! reading with the first-party WASM extractors (plugins/packages) run by the plugin host.
//! Every page reads identically or better than with the generic reading alone.
use key_plugin_host::serve::extract_page;
use key_plugin_host::{Closed, Host, Snapshot, discover};
use key_store::web_meta::{extract_with, extractors::PageExtractors};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::Arc;

struct ThroughHost(Arc<Host>);

impl PageExtractors for ThroughHost {
    fn extract(&self, snapshot: &Value) -> Vec<Value> {
        let s: Snapshot = serde_json::from_value(snapshot.clone()).unwrap();
        extract_page(&self.0, &s)["proposals"].as_array().cloned().unwrap_or_default()
    }
}

fn repo() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn first_party() -> Arc<Host> {
    let host = Arc::new(Host::new(Arc::new(Closed)).unwrap());
    let (packages, issues) = discover(&repo().join("plugins/packages"));
    assert!(issues.is_empty(), "first-party packages verify against plugins/packages/digests.json: {issues:?}");
    assert!(packages.iter().any(|p| p.manifest.id == "org.key.springer"));
    for p in packages {
        let id = p.manifest.id.clone();
        host.add(p);
        host.set_enabled(&id, true).unwrap();
    }
    host
}

/// How many of the reviewed expectations a reading meets.
fn score(c: &key_store::ingest::Candidate, expected: &Value) -> (usize, Vec<String>) {
    let mut misses = Vec::new();
    let fields = &expected["fields"];
    let text = |k: &str| c.fields.get(k).and_then(Value::as_str).map(str::to_string);
    for key in ["title", "containerTitle", "itemType"] {
        let want = fields[key].as_str().map(str::to_string);
        if text(key) != want {
            misses.push(format!("{key}: {:?} (want {want:?})", text(key)));
        }
    }
    let year = |s: Option<&str>| s.and_then(|s| s.get(..4)).map(str::to_string);
    if year(fields["date"].as_str()) != year(text("date").as_deref()) {
        misses.push(format!("date: {:?}", text("date")));
    }
    for key in ["doi", "isbn"] {
        if let Some(want) = expected["identifiers"][key].as_str()
            && text(key).as_deref().map(str::to_ascii_lowercase) != Some(want.to_ascii_lowercase())
        {
            misses.push(format!("{key}: {:?} (want {want})", text(key)));
        }
    }
    if c.creators.len() != expected["authors"].as_array().map_or(0, Vec::len) {
        misses.push(format!("authors: {} (want {})", c.creators.len(), expected["authors"]));
    }
    (8 - misses.len(), misses)
}

#[test]
fn the_corpus_reads_identically_or_better_with_the_extractor_plugins() {
    let host = first_party();
    let plugins = ThroughHost(host.clone());
    let corpus = repo().join("apps/key-office/extensions/key-browser/test/corpus");
    let inventory: Value = serde_json::from_str(&std::fs::read_to_string(corpus.join("inventory.json")).unwrap()).unwrap();
    let mut improved = Vec::new();
    let mut pages = 0;
    for entry in inventory["entries"].as_array().unwrap().iter().filter(|e| e["htmlPresent"] == true) {
        let name = entry["name"].as_str().unwrap();
        let expected: Value = serde_json::from_str(&std::fs::read_to_string(corpus.join(format!("fixtures/{name}.expected.json"))).unwrap()).unwrap();
        let html = std::fs::read_to_string(corpus.join(format!("fixtures/{name}.html"))).unwrap();
        let url = expected["url"].as_str().unwrap();
        let base = extract_with(&html, url, None).unwrap().candidate;
        let with = extract_with(&html, url, Some(&plugins)).unwrap().candidate;
        let (before, _) = score(&base, &expected["expected"]);
        let (after, misses) = score(&with, &expected["expected"]);
        assert!(after >= before, "{name} reads worse with the plugins: {misses:?}");
        if host.extractors_for(url).is_empty() {
            assert_eq!(json!(base.fields), json!(with.fields), "{name}: no plugin applies, so nothing changes");
        } else if after > before {
            improved.push(name.to_string());
        }
        pages += 1;
    }
    assert!(pages > 40, "the corpus has its pages ({pages})");
    // The tracked "SpringerLink as container" bug: the book page now reads as a book alone.
    assert_eq!(improved, vec!["springer-book".to_string()]);
}

#[test]
fn the_springer_book_has_no_container_and_its_isbn() {
    let host = first_party();
    let corpus = repo().join("apps/key-office/extensions/key-browser/test/corpus/fixtures");
    let html = std::fs::read_to_string(corpus.join("springer-book.html")).unwrap();
    let url = "https://link.springer.com/book/10.1007/978-0-387-84858-7";
    let base = extract_with(&html, url, None).unwrap().candidate;
    assert_eq!(base.fields["containerTitle"], "SpringerLink", "the generic reading's mistake");
    let c = extract_with(&html, url, Some(&ThroughHost(host))).unwrap().candidate;
    assert!(!c.fields.contains_key("containerTitle"));
    assert_eq!(c.fields["itemType"], "book");
    assert_eq!(c.fields["isbn"], "9780387848587");
    assert_eq!(c.fields["publisher"], "Springer New York");
    assert_eq!(c.creators.len(), 3);
}

#[test]
fn a_turned_off_extractor_is_not_asked() {
    let host = first_party();
    host.set_enabled("org.key.springer", false).unwrap();
    assert!(host.extractors_for("https://link.springer.com/book/x").is_empty());
    let r = extract_page(&host, &Snapshot { url: "https://link.springer.com/book/x".into(), ..Default::default() });
    assert_eq!(r, json!({"proposals": [], "errors": []}));
}

#[cfg(unix)]
#[test]
fn workspace_hosts_reach_the_extractors_through_the_socket() {
    let host = first_party();
    let dir = tempfile::tempdir().unwrap();
    let socket = dir.path().join("sock/plugins.sock");
    key_plugin_host::serve::serve_socket(host, &socket).unwrap();
    // The first call compiles the component; an unoptimised test build takes over 10 s for it.
    let client = key_store::web_meta::extractors::SocketExtractors { path: socket, timeout: std::time::Duration::from_secs(120) };
    let html = std::fs::read_to_string(repo().join("apps/key-office/extensions/key-browser/test/corpus/fixtures/springer-book.html")).unwrap();
    let c = extract_with(&html, "https://link.springer.com/book/10.1007/978-0-387-84858-7", Some(&client)).unwrap().candidate;
    assert!(!c.fields.contains_key("containerTitle"));
    assert_eq!(c.fields["isbn"], "9780387848587");
}
