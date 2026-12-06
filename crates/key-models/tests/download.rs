// Downloads against a local mock of Hugging Face's resolve endpoint: ranges and resume,
// checksum mismatches, one shared download for concurrent callers, offline, remove, import.
use key_models::{FileSpec, Models, Spec, sha256_file};
use std::{
    collections::HashMap,
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    thread,
};

#[derive(Default)]
struct Behaviour {
    /// Requests for a path that answer with corrupted bytes.
    corrupt: usize,
    /// Requests that send only half of the range and then close.
    drop_after_half: usize,
    /// Each answer waits this long first (a slow connection).
    delay_ms: u64,
}

struct Mock {
    base: String,
    requests: Arc<Mutex<Vec<(String, String)>>>,
    behaviour: Arc<Mutex<Behaviour>>,
    hits: Arc<AtomicUsize>,
}

fn mock(files: HashMap<String, Vec<u8>>) -> Mock {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let requests = Arc::new(Mutex::new(Vec::new()));
    let behaviour = Arc::new(Mutex::new(Behaviour::default()));
    let hits = Arc::new(AtomicUsize::new(0));
    let (log, how, count) = (requests.clone(), behaviour.clone(), hits.clone());
    let files = Arc::new(files);
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let (files, log, how, count) = (files.clone(), log.clone(), how.clone(), count.clone());
            thread::spawn(move || serve(stream, &files, &log, &how, &count));
        }
    });
    Mock { base, requests, behaviour, hits }
}

fn serve(mut stream: TcpStream, files: &HashMap<String, Vec<u8>>, log: &Mutex<Vec<(String, String)>>, how: &Mutex<Behaviour>, count: &AtomicUsize) {
    let mut head = Vec::new();
    let mut byte = [0u8; 1];
    while !head.ends_with(b"\r\n\r\n") {
        if stream.read(&mut byte).unwrap_or(0) == 0 {
            return;
        }
        head.push(byte[0]);
    }
    let head = String::from_utf8_lossy(&head).to_string();
    let path = head.split_whitespace().nth(1).unwrap_or("").to_string();
    let range = head
        .lines()
        .find_map(|l| l.strip_prefix("Range: bytes="))
        .unwrap_or("")
        .to_string();
    count.fetch_add(1, Ordering::SeqCst);
    log.lock().unwrap().push((path.clone(), range.clone()));
    let delay = how.lock().unwrap().delay_ms;
    thread::sleep(std::time::Duration::from_millis(delay));
    let Some(bytes) = files.get(&path) else {
        let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
        return;
    };
    let (start, end) = range
        .split_once('-')
        .map(|(a, b)| (a.parse::<usize>().unwrap(), b.parse::<usize>().unwrap().min(bytes.len() - 1)))
        .unwrap_or((0, bytes.len() - 1));
    let mut body = bytes[start..=end].to_vec();
    let mut behaviour = how.lock().unwrap();
    let mut cut = None;
    if behaviour.corrupt > 0 {
        behaviour.corrupt -= 1;
        body[0] ^= 0xff;
    } else if behaviour.drop_after_half > 0 {
        behaviour.drop_after_half -= 1;
        cut = Some(body.len() / 2);
    }
    drop(behaviour);
    let header = format!(
        "HTTP/1.1 206 Partial Content\r\nContent-Type: application/octet-stream\r\nContent-Length: {}\r\nContent-Range: bytes {start}-{end}/{}\r\n\r\n",
        body.len(),
        bytes.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(&body[..cut.unwrap_or(body.len())]);
}

fn hash(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

fn spec(id: &str, files: &[(&str, &[u8])]) -> Spec {
    Spec {
        id: id.into(),
        name: "Test model".into(),
        title: "Test".into(),
        purpose: "Tests".into(),
        repo: format!("JonasWeinert/{id}"),
        revision: "abc123".into(),
        license: "Apache-2.0".into(),
        license_url: "https://www.apache.org/licenses/LICENSE-2.0".into(),
        upstream: "https://example.org".into(),
        files: files
            .iter()
            .map(|(path, bytes)| FileSpec { path: path.to_string(), size: bytes.len() as u64, sha256: hash(bytes), upstream: None, legacy: None })
            .collect(),
    }
}

fn payload(len: usize, seed: u8) -> Vec<u8> {
    (0..len).map(|i| (i as u8).wrapping_mul(31).wrapping_add(seed)).collect()
}

fn setup(id: &str, files: &[(&str, Vec<u8>)]) -> (tempfile::TempDir, Models, Mock) {
    let served = files.iter().map(|(p, b)| (format!("/JonasWeinert/{id}/resolve/abc123/{p}"), b.clone())).collect();
    let server = mock(served);
    let root = tempfile::tempdir().unwrap();
    let borrowed: Vec<(&str, &[u8])> = files.iter().map(|(p, b)| (*p, b.as_slice())).collect();
    let models = Models::with_manifest(root.path(), vec![spec(id, &borrowed)], Some(server.base.clone())).with_chunk(1000);
    (root, models, server)
}

#[test]
fn downloads_in_ranges_verifies_and_is_reused() {
    let model = payload(4500, 1);
    let tokenizer = payload(300, 2);
    let (_root, models, server) = setup("m1", &[("onnx/model.onnx", model.clone()), ("tokenizer.json", tokenizer)]);
    assert_eq!(models.status("m1").unwrap().state, "missing");
    let dir = models.ensure("m1").unwrap();
    assert_eq!(std::fs::read(dir.join("onnx/model.onnx")).unwrap(), model);
    let status = models.status("m1").unwrap();
    assert_eq!((status.state.as_str(), status.received, status.total), ("ready", 4800, 4800));
    // Which source it came from is kept and shown.
    assert!(status.source.as_deref().is_some_and(|s| s.starts_with("Key’s repository (")), "{:?}", status.source);
    assert!(!status.from_upstream);
    let ranges: Vec<String> = server.requests.lock().unwrap().iter().filter(|(p, _)| p.ends_with("model.onnx")).map(|(_, r)| r.clone()).collect();
    assert_eq!(ranges, ["0-999", "1000-1999", "2000-2999", "3000-3999", "4000-4499"]);
    // Ready models are not fetched again, by this or a fresh handle.
    let before = server.hits.load(Ordering::SeqCst);
    models.ensure("m1").unwrap();
    assert!(models.clone().ready("m1"));
    assert_eq!(server.hits.load(Ordering::SeqCst), before);
}

#[test]
fn a_dropped_connection_resumes_where_it_stopped() {
    let model = payload(3000, 3);
    let (_root, models, server) = setup("m2", &[("model.onnx", model.clone())]);
    server.behaviour.lock().unwrap().drop_after_half = 1;
    let dir = models.ensure("m2").unwrap();
    assert_eq!(std::fs::read(dir.join("model.onnx")).unwrap(), model);
    let ranges: Vec<String> = server.requests.lock().unwrap().iter().map(|(_, r)| r.clone()).collect();
    assert_eq!(ranges[..2], ["0-999".to_string(), "500-1499".to_string()]);
}

#[test]
fn a_partial_file_from_an_earlier_run_is_resumed() {
    let model = payload(2500, 4);
    let (root, models, server) = setup("m3", &[("model.onnx", model.clone())]);
    let dir = root.path().join("m3/abc123");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("model.onnx.part"), &model[..1200]).unwrap();
    assert_eq!(models.status("m3").unwrap().received, 1200);
    models.ensure("m3").unwrap();
    let ranges: Vec<String> = server.requests.lock().unwrap().iter().map(|(_, r)| r.clone()).collect();
    assert_eq!(ranges, ["1200-2199", "2200-2499"]);
}

#[test]
fn a_checksum_mismatch_is_rejected_and_fetched_again() {
    let model = payload(1500, 5);
    let (root, models, server) = setup("m4", &[("model.onnx", model.clone())]);
    server.behaviour.lock().unwrap().corrupt = 1;
    let dir = models.ensure("m4").unwrap();
    assert_eq!(sha256_file(&dir.join("model.onnx")).unwrap(), hash(&model));
    assert_eq!(server.hits.load(Ordering::SeqCst), 4);
    // Corrupt every time: the model is not installed and says why.
    let (_r, models, server) = setup("m5", &[("model.onnx", model)]);
    server.behaviour.lock().unwrap().corrupt = 100;
    let error = models.ensure("m5").unwrap_err();
    assert!(error.contains("checksum"), "{error}");
    let status = models.status("m5").unwrap();
    assert_eq!(status.state, "failed");
    assert!(!root.path().join("m5/abc123/model.onnx").exists());
}

#[test]
fn concurrent_callers_share_one_download() {
    let model = payload(5000, 6);
    let (_root, models, server) = setup("m6", &[("model.onnx", model)]);
    let handles: Vec<_> = (0..4).map(|_| {
        let models = models.clone();
        thread::spawn(move || models.ensure("m6").unwrap())
    }).collect();
    for handle in handles {
        handle.join().unwrap();
    }
    assert_eq!(server.hits.load(Ordering::SeqCst), 5);
}

#[test]
fn another_process_holding_the_lock_is_waited_for() {
    let model = payload(800, 7);
    let (root, models, server) = setup("m7", &[("model.onnx", model.clone())]);
    let lock = root.path().join("m7/.lock");
    std::fs::create_dir_all(lock.parent().unwrap()).unwrap();
    std::fs::write(&lock, "1").unwrap();
    assert_eq!(models.status("m7").unwrap().state, "downloading");
    // "The other process" finishes: it installs the file and releases the lock.
    let other = models.clone();
    let finisher = thread::spawn(move || {
        thread::sleep(std::time::Duration::from_millis(600));
        let source = tempfile::NamedTempFile::new().unwrap();
        std::fs::write(source.path(), &model).unwrap();
        std::fs::remove_file(&lock).unwrap();
        other.import(source.path()).unwrap();
    });
    let waiter = models.clone();
    let dir = thread::spawn(move || waiter.ensure("m7").unwrap()).join().unwrap();
    finisher.join().unwrap();
    assert!(dir.join("model.onnx").is_file());
    assert!(server.hits.load(Ordering::SeqCst) <= 1);
}

#[test]
fn offline_fails_cleanly_and_the_model_stays_missing() {
    let root = tempfile::tempdir().unwrap();
    // Nothing listens on this port.
    let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let model = payload(100, 8);
    let models = Models::with_manifest(root.path(), vec![spec("m8", &[("model.onnx", &model)])], Some(format!("http://127.0.0.1:{port}")));
    let error = models.ensure("m8").unwrap_err();
    assert!(error.contains("Couldn't reach"), "{error}");
    assert_eq!(models.status("m8").unwrap().state, "failed");
    assert!(models.path("m8").is_none());
}

#[test]
fn remove_frees_the_disk_and_the_model_downloads_again() {
    let model = payload(1200, 9);
    let (root, models, server) = setup("m9", &[("model.onnx", model)]);
    models.ensure("m9").unwrap();
    assert!(models.status("m9").unwrap().disk_bytes >= 1200);
    models.remove("m9").unwrap();
    assert!(!root.path().join("m9").exists());
    let status = models.status("m9").unwrap();
    assert_eq!((status.state.as_str(), status.disk_bytes), ("missing", 0));
    let before = server.hits.load(Ordering::SeqCst);
    models.ensure("m9").unwrap();
    assert!(server.hits.load(Ordering::SeqCst) > before);
}

#[test]
fn a_file_added_by_hand_is_installed_only_when_its_hash_matches() {
    let model = payload(700, 10);
    let root = tempfile::tempdir().unwrap();
    let models = Models::with_manifest(root.path(), vec![spec("m10", &[("model.onnx", &model)])], Some("http://127.0.0.1:9".into()));
    let wrong = tempfile::NamedTempFile::new().unwrap();
    std::fs::write(wrong.path(), payload(700, 11)).unwrap();
    assert!(models.import(wrong.path()).is_err());
    let right = tempfile::NamedTempFile::new().unwrap();
    std::fs::write(right.path(), &model).unwrap();
    assert_eq!(models.import(right.path()).unwrap(), ["m10"]);
    assert_eq!(models.status("m10").unwrap().state, "ready");
}

#[test]
fn an_older_copy_in_the_legacy_place_is_adopted() {
    let model = payload(900, 12);
    let root = tempfile::tempdir().unwrap();
    let mut spec = spec("m11", &[("model.gguf", &model)]);
    spec.files[0].legacy = Some("old/model.gguf".into());
    std::fs::create_dir_all(root.path().join("old")).unwrap();
    std::fs::write(root.path().join("old/model.gguf"), &model).unwrap();
    let models = Models::with_manifest(root.path(), vec![spec], Some("http://127.0.0.1:9".into()));
    assert_eq!(models.file("m11", "model.gguf").unwrap(), root.path().join("m11/abc123/model.gguf"));
    assert!(!root.path().join("old/model.gguf").exists());
}

#[test]
fn a_background_request_downloads_and_calls_back() {
    let model = payload(2100, 13);
    let (_root, models, _server) = setup("m12", &[("model.onnx", model)]);
    let (tx, rx) = std::sync::mpsc::channel();
    assert!(!models.request("m12", true, Some(Box::new(move || tx.send(()).unwrap()))));
    rx.recv_timeout(std::time::Duration::from_secs(10)).unwrap();
    assert!(models.ready("m12"));
}

// The real Hub (HTTPS, redirects to its CDN, ranges, upstream fallback):
// `cargo test -p key-models -- --ignored`.
#[test]
#[ignore]
fn the_real_hub_serves_the_reader_model() {
    let root = tempfile::tempdir().unwrap();
    let spec = key_models::manifest().iter().find(|s| s.id == key_models::READER_EMBEDDINGS).unwrap().clone();
    let models = Models::with_manifest(root.path(), vec![spec], None);
    let dir = models.ensure(key_models::READER_EMBEDDINGS).unwrap();
    assert!(dir.join("onnx/model_quantized.onnx").is_file());
}

#[test]
fn a_cancelled_download_stops_at_once_and_resumes_later() {
    let model = payload(20_000, 7);
    let (_root, models, server) = setup("m-cancel", &[("model.bin", model.clone())]);
    server.behaviour.lock().unwrap().delay_ms = 40;
    let running = models.clone();
    let download = thread::spawn(move || running.ensure("m-cancel"));
    while server.hits.load(Ordering::SeqCst) < 2 {
        thread::sleep(std::time::Duration::from_millis(5));
    }
    assert!(models.cancel("m-cancel"));
    let error = download.join().unwrap().unwrap_err();
    assert!(error.contains("cancelled"), "{error}");
    let asked = server.hits.load(Ordering::SeqCst);
    assert!(asked < 10, "stopped long before the 20 ranges ({asked})");
    assert_eq!(models.status("m-cancel").unwrap().state, "failed");
    // Asked again, it resumes after what arrived.
    server.behaviour.lock().unwrap().delay_ms = 0;
    let dir = models.ensure("m-cancel").unwrap();
    assert_eq!(std::fs::read(dir.join("model.bin")).unwrap(), model);
    assert!(server.hits.load(Ordering::SeqCst) - asked < 20);
    assert!(!models.cancel("m-cancel"), "nothing runs now");
}

#[test]
fn an_automatic_download_waits_while_the_person_waits_on_the_network() {
    let model = payload(3_000, 9);
    let (_root, models, server) = setup("m-yield", &[("model.bin", model.clone())]);
    // The person's request in flight: the automatic download does not take a range yet.
    let person = key_safe_http::InteractiveFlight::begin(key_safe_http::Priority::Interactive);
    let automatic = models.clone();
    let download = thread::spawn(move || automatic.ensure_automatic("m-yield"));
    thread::sleep(std::time::Duration::from_millis(300));
    assert_eq!(server.hits.load(Ordering::SeqCst), 0, "no range while the person waits");
    drop(person);
    let dir = download.join().unwrap().unwrap();
    assert_eq!(std::fs::read(dir.join("model.bin")).unwrap(), model);
    // A download someone waits for never pauses.
    let (_root, models, server) = setup("m-now", &[("model.bin", model.clone())]);
    let person = key_safe_http::InteractiveFlight::begin(key_safe_http::Priority::Interactive);
    models.ensure("m-now").unwrap();
    drop(person);
    assert!(server.hits.load(Ordering::SeqCst) >= 3);
}

/// An engine for one platform: its archive comes from Key's mirror like a model's files, is
/// verified, unpacked once beside itself through process.run, and its program runs there.
#[test]
#[cfg(unix)]
fn an_engine_downloads_unpacks_and_runs_through_process_run() {
    use key_models::{EnginePlatform, EngineSpec};
    use key_process::{LocalProcess, Process, ProcessRequest};
    // The fixture engine: a shell script in a .tar.gz, as a release archive would hold it.
    let build = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(build.path().join("echo-engine/bin")).unwrap();
    std::fs::write(build.path().join("echo-engine/bin/echo-engine"), "#!/bin/sh\necho \"transcribed $1\"\n").unwrap();
    let made = std::process::Command::new("/usr/bin/tar").args(["-czf", "engine.tar.gz", "echo-engine"]).current_dir(build.path()).status().unwrap();
    assert!(made.success());
    let archive = std::fs::read(build.path().join("engine.tar.gz")).unwrap();
    let server = mock([("/JonasWeinert/key-echo-engine/resolve/rev1/test-os/engine.tar.gz".to_string(), archive.clone())].into());
    let engine = EngineSpec {
        id: "echo-engine".into(),
        name: "Echo".into(),
        title: "Echo engine".into(),
        purpose: "Tests".into(),
        version: "1.0.0".into(),
        repo: "JonasWeinert/key-echo-engine".into(),
        revision: "rev1".into(),
        license: "MIT".into(),
        license_url: "https://opensource.org/license/mit".into(),
        upstream: "https://example.org".into(),
        used_by: "org.key.transcribe".into(),
        release: None,
        platforms: [(
            "test-os".to_string(),
            EnginePlatform {
                files: vec![FileSpec { path: "test-os/engine.tar.gz".into(), size: archive.len() as u64, sha256: hash(&archive), upstream: None, legacy: None }],
                archive: Some("test-os/engine.tar.gz".into()),
                binary: "test-os/echo-engine/bin/echo-engine".into(),
            },
        )]
        .into(),
    };
    let root = tempfile::tempdir().unwrap();
    let models = Models::with_manifest(root.path(), vec![], Some(server.base.clone())).with_engines(vec![engine.clone()], "test-os");
    assert!(models.engine_path("echo-engine").is_none());
    assert_eq!(models.status("echo-engine").unwrap().state, "missing");
    let binary = models.engine_binary("echo-engine").unwrap();
    assert!(binary.ends_with("test-os/echo-engine/bin/echo-engine"));
    assert_eq!(models.engine_path("echo-engine"), Some(binary.clone()));
    let hits = server.hits.load(Ordering::SeqCst);
    assert_eq!(models.engine_binary("echo-engine").unwrap(), binary, "reused");
    assert_eq!(server.hits.load(Ordering::SeqCst), hits, "no second download");
    let work = tempfile::tempdir().unwrap();
    let (code, out) = LocalProcess::new().run(&ProcessRequest { argv: vec![binary.to_string_lossy().into(), "audio.wav".into()], cwd: work.path().into(), ..Default::default() }).unwrap();
    assert_eq!((code, out.trim()), (0, "transcribed audio.wav"));
    // Another platform has no build: said plainly.
    let other = Models::with_manifest(root.path(), vec![], Some(server.base.clone())).with_engines(vec![engine], "plan9-mips");
    assert!(other.engine_binary("echo-engine").unwrap_err().contains("no build for this computer (plan9-mips)"));
}
