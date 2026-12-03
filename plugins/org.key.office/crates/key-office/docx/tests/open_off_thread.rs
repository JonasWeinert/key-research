//! Opening a large document doesn't hold up typing in the others: the file is read, parsed and
//! laid out on an opener thread, and the command thread only adds the ready session.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::sync::Arc;
use std::time::{Duration, Instant};

use key_office_docx::ipc::{self, Memory};
use serde_json::{Value, json};

/// A Word document of `paragraphs` paragraphs of a few sentences each, written to a temp file.
fn large_docx(name: &str, paragraphs: usize) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("key-office-docx-open-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join(name);
    let line = "The quick brown fox jumps over the lazy dog while the committee reviews the draft once more. ";
    let text: Vec<String> = (0..paragraphs).map(|i| format!("{i}. {}", line.repeat(3))).collect();
    let doc = wordcraft_doc::Document::from_text(&text.join("\n"));
    let bytes = wordcraft_engine::io::save_bytes_with("large.docx", &doc, None, &Default::default()).unwrap();
    std::fs::write(&path, bytes).unwrap();
    path
}

struct Host {
    router: key_office_kit::host::Router,
    sink: Arc<Memory>,
}

impl Host {
    fn start() -> Host {
        let sink = Arc::new(Memory::default());
        let router = key_office_kit::host::Router::new(sink.clone(), &[key_office_docx::start]);
        Host { router, sink }
    }
    fn send(&self, id: u64, cmd: &str, args: Value) {
        let (env, bin) = ipc::parse_frame(&ipc::encode_request(id, cmd, &args, &[])).unwrap();
        self.router.handle(env, bin);
    }
    /// The ids answered so far, in order.
    fn answered(&self) -> Vec<u64> {
        self.sink
            .0
            .lock()
            .unwrap()
            .iter()
            .filter_map(|f| ipc::read_frame(&mut f.as_slice()).unwrap().unwrap().0["id"].as_u64())
            .filter(|id| *id != 0)
            .collect()
    }
    fn answer(&self, id: u64) -> Value {
        let end = Instant::now() + Duration::from_secs(120);
        loop {
            for f in self.sink.0.lock().unwrap().iter() {
                let (h, _) = ipc::read_frame(&mut f.as_slice()).unwrap().unwrap();
                if h["id"].as_u64() == Some(id) {
                    return h;
                }
            }
            assert!(Instant::now() < end, "no answer to {id}");
            std::thread::sleep(Duration::from_millis(1));
        }
    }
}

/// Opens `large` while typing in an open document; (typing latency, open time, order answered).
fn type_while_opening(large: &std::path::Path) -> (Duration, Duration, Vec<u64>) {
    let host = Host::start();
    host.send(1, "doc.new", json!({}));
    let a = host.answer(1)["result"]["doc"].as_u64().unwrap();
    host.send(2, "input.text", json!({"doc": a, "text": "warm "}));
    host.answer(2);
    let t0 = Instant::now();
    host.send(10, "doc.open", json!({"path": large.to_str().unwrap()}));
    host.send(11, "input.text", json!({"doc": a, "text": "x"}));
    let typed = host.answer(11);
    let typing = t0.elapsed();
    assert_eq!(typed["ok"], json!(true), "{typed}");
    let opened = host.answer(10);
    let open = t0.elapsed();
    assert_eq!(opened["ok"], json!(true), "{opened}");
    let b = opened["result"]["doc"].as_u64().unwrap();
    assert_ne!(a, b);
    // The opened document is a working one: it answers and has its pages.
    assert!(opened["result"]["pages"].as_array().is_some_and(|p| !p.is_empty()), "{opened}");
    host.send(12, "input.text", json!({"doc": b, "text": "y"}));
    assert_eq!(host.answer(12)["ok"], json!(true));
    let order = host.answered();
    host.router.close();
    (typing, open, order)
}

#[test]
fn typing_in_one_document_is_answered_while_another_opens() {
    let large = large_docx("typing-while-opening.docx", 1500);
    let (_, _, order) = type_while_opening(&large);
    let pos = |id: u64| order.iter().position(|x| *x == id).unwrap();
    assert!(pos(11) < pos(10), "typing waited for the open: {order:?}");
}

#[test]
fn an_open_that_fails_is_answered_and_the_host_closes() {
    let host = Host::start();
    host.send(1, "doc.open", json!({"path": "/nonexistent/key-office-open.docx"}));
    host.send(2, "doc.new", json!({}));
    assert_eq!(host.answer(1)["ok"], json!(false));
    assert_eq!(host.answer(2)["ok"], json!(true));
    // An open still under way when the host closes is answered before the command thread ends.
    let large = large_docx("open-at-close.docx", 300);
    host.send(3, "doc.open", json!({"path": large.to_str().unwrap()}));
    host.router.close();
    assert!(host.answered().contains(&3));
}

/// The numbers for the docs: `cargo test --release -p key-office-docx --test open_off_thread -- --ignored --nocapture`.
#[test]
#[ignore = "a measurement"]
fn measure_typing_latency_while_a_large_document_opens() {
    let large = large_docx("measure.docx", 6000);
    eprintln!("document: {} KB", std::fs::metadata(&large).unwrap().len() / 1024);
    for _ in 0..3 {
        let (typing, open, _) = type_while_opening(&large);
        eprintln!("typing answered after {typing:?}; the open after {open:?}");
    }
}
