//! org.key.ocr over a real workspace store: a scanned PDF's page (no text of its own, drawn
//! through a stand-in `pdf.text` seam) is read by an engine, and its words become the page's
//! character sequence the reader, search and anchors use; Tesseract runs through process.run as
//! a stand-in script (no engine is downloaded); the kernel routes the actions to the plugin.
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, Kernel, PluginState, Registry};
use key_ocr::recognized::{Line, Word, page_chars, word_spans};
use key_ocr::tesseract::{self, Resolver, Tesseract};
use key_ocr::{Engine, Ocr, Run, TesseractEngine, pick};
use key_plugin::{Instance, Service, ServiceError};
use key_store::Store;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

/// The host's `pdf.text` for a one-page scanned PDF: no text, a white page when drawn.
fn scanned_pdf(drawn: Arc<Mutex<Vec<(u64, u64)>>>, dir: PathBuf) -> Service {
    Arc::new(move |method: &str, args: &Value| match method {
        "open" => Ok(json!({ "id": "doc", "pages": 1, "sizes": [[612.0, 792.0]] })),
        "page" => Ok(json!({ "page": args["page"], "chars": [{ "value": " ", "bounds": null }] })),
        "render" => {
            let (w, h) = (args["width"].as_u64().unwrap(), args["height"].as_u64().unwrap());
            drawn.lock().unwrap().push((w, h));
            let path = dir.join("page.bgra");
            std::fs::write(&path, vec![255u8; (w * h * 4) as usize]).unwrap();
            Ok(json!({ "path": path, "width": w, "height": h }))
        }
        "close" => Ok(Value::Null),
        other => Err(ServiceError::from(format!("no {other}"))),
    })
}

/// An engine that reads two lines: Russian and Japanese.
struct Reads;
impl Engine for Reads {
    fn id(&self) -> &'static str {
        "vision"
    }
    fn ready(&self) -> bool {
        true
    }
    fn reads(&self, _: &[String]) -> bool {
        true
    }
    fn recognize(&self, image: &Path, _: u32, _: u32, _: &[String], _: &Run) -> Result<Vec<Line>, String> {
        assert!(std::fs::read(image).unwrap().starts_with(b"BM"), "the engine reads a BMP");
        Ok(vec![
            Line { words: vec![Word { text: "Сон".into(), bounds: [0.1, 0.1, 0.16, 0.13] }, Word { text: "важен".into(), bounds: [0.17, 0.1, 0.27, 0.13] }] },
            Line { words: vec![Word { text: "睡眠は大切".into(), bounds: [0.1, 0.2, 0.35, 0.23] }] },
        ])
    }
}

fn pdf_source(store: &Store, dir: &Path) -> String {
    let file = dir.join("scan.pdf");
    std::fs::write(&file, b"%PDF-1.7 scan").unwrap();
    store.insert_source(serde_json::from_value(json!({"kind": "pdf", "title": "Scan", "filePath": file, "fileHash": "scanhash", "indexStatus": "no_text"})).unwrap()).unwrap().id
}

#[test]
fn engine_output_becomes_the_pages_character_sequence() {
    let lines = vec![
        Line { words: vec![Word { text: "Hi".into(), bounds: [0.1, 0.1, 0.2, 0.12] }, Word { text: "you".into(), bounds: [0.3, 0.1, 0.6, 0.12] }] },
        Line { words: vec![Word { text: "مرحبا".into(), bounds: [0.5, 0.2, 1.0, 0.22] }] },
    ];
    let page = page_chars(3, &lines);
    let text: String = page.chars.iter().map(|(v, _)| v.as_str()).collect();
    assert_eq!((page.page, text.as_str()), (3, "Hi you\nمرحبا"));
    // Each character takes its share of the word's box; breaks have none, as PDFium's do.
    assert_eq!(page.chars[0].1, Some([0.1, 0.1, 0.15, 0.12]));
    assert_eq!(page.chars[2], (" ".to_string(), None));
    assert_eq!(page.chars[6], ("\n".to_string(), None));
    // Right to left: the first letter is at the right edge.
    let first = page.chars[7].1.unwrap();
    assert!((first[2] - 1.0).abs() < 1e-6 && (first[0] - 0.9).abs() < 1e-6, "{first:?}");
    // Vision's ranges count UTF-16 units.
    assert_eq!(word_spans("a 𝔸b  c"), vec![("a".into(), 0, 1), ("𝔸b".into(), 2, 3), ("c".into(), 7, 1)]);
}

#[test]
fn a_scanned_pdf_is_recognised_kept_and_read_back_for_the_reader() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path().join("ws")).unwrap();
    let id = pdf_source(&store, dir.path());
    assert_eq!(store.sources_awaiting_ocr(5).unwrap(), vec![id.clone()], "no_text waits for recognition");
    let drawn = Arc::new(Mutex::new(Vec::new()));
    let plugin = Ocr::new(store.clone(), Some(scanned_pdf(drawn.clone(), dir.path().to_path_buf())), None, vec![Arc::new(Reads)]);
    // The idle job takes up the scanned PDF (analysis status no_text) by itself.
    let swept = plugin.dispatch("ocr_sweep", &json!({})).unwrap().unwrap();
    assert_eq!(swept["recognised"]["pages"], json!([0]), "{swept}");
    assert_eq!(swept["recognised"]["engine"], "vision");
    // About 300 dpi for a Letter page, within the engine's 32 MiB tile budget.
    let (w, h) = drawn.lock().unwrap()[0];
    assert!(w > 2450 && w <= 2550 && (h * 612 / 792).abs_diff(w) < 3 && w * h * 4 <= 32 << 20, "{w}x{h}");
    assert!(store.sources_awaiting_ocr(5).unwrap().is_empty());
    // Kept by file and indexed again.
    let kept = store.ocr_pages("scanhash").unwrap();
    assert_eq!(kept[0].text.chars.iter().map(|(v, _)| v.as_str()).collect::<String>(), "Сон важен\n睡眠は大切");
    assert_eq!(store.source(&id).unwrap().unwrap().index_status, "pending");
    // The reader's NativeTextPage.
    let text = plugin.dispatch("ocr_text", &json!({ "hash": "scanhash" })).unwrap().unwrap();
    assert_eq!(text["pages"][0]["text"], "Сон важен\n睡眠は大切");
    assert_eq!(text["pages"][0]["characters"][0]["bounds"]["left"].as_f64().unwrap() as f32, 0.1);
    assert_eq!(plugin.dispatch("ocr_text", &json!({ "source": id })).unwrap().unwrap()["pages"], text["pages"]);
    // A web page has no pages to read.
    let web = store.insert_source(serde_json::from_value(json!({"kind": "web", "title": "Page"})).unwrap()).unwrap().id;
    assert!(plugin.dispatch("ocr_recognize", &json!({ "source": web })).unwrap().unwrap_err().contains("PDF"));
    assert_eq!(plugin.dispatch("ocr_cancel", &json!({ "source": id })).unwrap().unwrap(), json!({ "cancelled": false }));
}

struct Fixture(PathBuf);
impl Resolver for Fixture {
    fn tesseract(&self) -> Result<Tesseract, String> {
        Ok(Tesseract { binary: self.0.clone(), tessdata: None })
    }
}

#[test]
#[cfg(unix)]
fn tesseract_is_the_fallback_through_process_run() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path().join("ws")).unwrap();
    let id = pdf_source(&store, dir.path());
    // The stand-in checks its arguments and writes `<out>.tsv` as `tesseract IMG OUT -l L tsv` does.
    let program = dir.path().join("tesseract");
    std::fs::write(
        &program,
        "#!/bin/sh\n[ -f \"$1\" ] && [ \"$3\" = -l ] && [ \"$4\" = ukr+chi_sim ] && [ \"$7\" = tsv ] || { echo bad args \"$@\" >&2; exit 2; }\n\
         printf 'level\\tpage_num\\tblock_num\\tpar_num\\tline_num\\tword_num\\tleft\\ttop\\twidth\\theight\\tconf\\ttext\\n\
1\\t1\\t0\\t0\\t0\\t0\\t0\\t0\\t2550\\t3300\\t-1\\t\\n\
5\\t1\\t1\\t1\\t1\\t1\\t255\\t330\\t510\\t66\\t95\\tПривіт\\n\
5\\t1\\t1\\t1\\t1\\t2\\t816\\t330\\t255\\t66\\t93\\tсвіт\\n\
5\\t1\\t1\\t1\\t2\\t1\\t255\\t660\\t510\\t66\\t91\\t你好世界\\n' > \"$2.tsv\"\n",
    )
    .unwrap();
    std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
    let engines: Vec<Arc<dyn Engine>> = vec![Arc::new(TesseractEngine(Arc::new(Fixture(program))))];
    let plugin = Ocr::new(store.clone(), Some(scanned_pdf(Arc::default(), dir.path().to_path_buf())), None, engines.clone());
    let done = plugin.dispatch("ocr_recognize", &json!({ "source": id, "engine": "tesseract", "languages": ["uk", "zh-Hans"] })).unwrap().unwrap();
    assert_eq!((done["engine"].as_str(), done["pages"].clone()), (Some("tesseract"), json!([0])), "{done}");
    let page = &store.ocr_pages("scanhash").unwrap()[0];
    assert_eq!(page.text.chars.iter().map(|(v, _)| v.as_str()).collect::<String>(), "Привіт світ\n你好世界");
    let first = page.text.chars[0].1.unwrap();
    assert!((0.09..0.11).contains(&first[0]) && (0.09..0.11).contains(&first[1]) && first[2] - first[0] < 0.05, "{first:?}");
    assert_eq!(page.languages, vec!["uk".to_string(), "zh-Hans".to_string()]);
    // Vision first where it reads the languages; the named engine otherwise.
    assert_eq!(pick(&engines, Some("tesseract"), &[]).unwrap().id(), "tesseract");
    assert!(pick(&engines, Some("other"), &[]).is_err());
    assert_eq!(tesseract::languages(&[]), "eng");
    assert_eq!(tesseract::languages(&["ja".into(), "ko".into(), "ar".into(), "zh-Hant".into()]), "jpn+kor+ara+chi_tra");
}

/// A real Vision run on an image of text drawn by macOS (no download).
#[test]
#[cfg(target_os = "macos")]
fn vision_reads_text_on_this_mac() {
    if !key_ocr::vision::available() {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    // A white image with large black letters in a dot font.
    let (w, h) = (600u32, 140u32);
    let mut pixels = vec![255u8; (w * h * 4) as usize];
    // "KEY 42" in a 5x7 dot font, scaled 10x.
    let glyphs: [&[&str; 7]; 6] = [
        &["1...1", "1..1.", "1.1..", "11...", "1.1..", "1..1.", "1...1"],
        &["11111", "1....", "1....", "1111.", "1....", "1....", "11111"],
        &["1...1", "1...1", ".1.1.", "..1..", "..1..", "..1..", "..1.."],
        &[".....", ".....", ".....", ".....", ".....", ".....", "....."],
        &["...1.", "..11.", ".1.1.", "1..1.", "11111", "...1.", "...1."],
        &[".111.", "1...1", "....1", "...1.", "..1..", ".1...", "11111"],
    ];
    for (g, rows) in glyphs.iter().enumerate() {
        for (y, row) in rows.iter().enumerate() {
            for (x, dot) in row.chars().enumerate() {
                if dot != '1' {
                    continue;
                }
                for dy in 0..10 {
                    for dx in 0..10 {
                        let (px, py) = (30 + g as u32 * 90 + x as u32 * 10 + dx, 35 + y as u32 * 10 + dy);
                        let at = ((py * w + px) * 4) as usize;
                        pixels[at..at + 3].copy_from_slice(&[0, 0, 0]);
                    }
                }
            }
        }
    }
    let image = dir.path().join("page.bmp");
    key_ocr::image::write_bmp(&pixels, w, h, &image).unwrap();
    let lines = key_ocr::vision::recognize(&image, &["en".into()]).unwrap();
    let text: String = page_chars(0, &lines).chars.iter().map(|(v, _)| v.as_str()).collect();
    assert!(text.chars().filter(|c| !c.is_whitespace()).collect::<String>().contains("KEY42"), "Vision read {text:?}");
    let first = lines[0].words[0].bounds;
    assert!(first[0] < 0.2 && first[1] > 0.1 && first[3] < 0.9, "{first:?}");
    assert!(key_ocr::vision::supported_languages().iter().any(|l| l.starts_with("zh") || l.starts_with("ja")), "non-Latin scripts");
}

fn decide(k: &mut Kernel, action: &str, params: Value) -> String {
    let call: Call = serde_json::from_value(json!({"caller": Caller::Ui { window_id: 1 }, "action": action, "params": params})).unwrap();
    let d = k.decide(call);
    if action.starts_with("pdf.ocr") {
        assert_eq!(d.owner.as_deref(), Some("org.key.ocr"), "{action}");
    }
    match d.verdict {
        Verdict::Refuse { code, .. } => code,
        Verdict::Confirm { .. } => "confirm".into(),
        Verdict::Allow => "allow".into(),
    }
}

#[test]
fn the_kernel_routes_recognition_to_the_plugin_and_refuses_it_while_off() {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../first-party");
    let registry = Registry::load_dir(&dir).unwrap();
    assert!(registry.issues.is_empty(), "{:?}", registry.issues);
    assert!(registry.manifest("org.key.ocr").is_some());
    let mut k = Kernel::new(registry, Audit::memory(), None);
    assert_eq!(decide(&mut k, "pdf.ocr.text", json!({"workspaceId": "w1", "hash": "h"})), "allow");
    assert_ne!(decide(&mut k, "pdf.ocr", json!({"workspaceId": "w1", "source": "s"})), "plugin_disabled");
    k.disable("org.key.ocr").unwrap();
    assert_eq!(k.registry.state("org.key.ocr"), Some(PluginState::Disabled));
    assert_eq!(decide(&mut k, "pdf.ocr", json!({"workspaceId": "w1", "source": "s"})), "plugin_disabled");
}
