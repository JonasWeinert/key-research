//! What the DOCX back-end shares with the PPTX one (`src/spell.rs`, the kit's `proof`): the
//! proofing language and Do Not Check Spelling written as `w:lang` / `w:noProof` and read back,
//! Key's one user dictionary file, Ignore All and Add to Dictionary from any editor reaching every
//! document's marks, and the shared `proof.*` commands.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::io::Read;
use std::sync::{Arc, Mutex};

use key_office_docx::host::Core;
use key_office_docx::ipc::Memory;
use key_office_docx::render::Snapshots;
use key_office_kit::proof;
use serde_json::{Value, json};

/// The dictionaries are process-wide: one test at a time.
static SERIAL: Mutex<()> = Mutex::new(());

fn core() -> Core {
    core_with_sink().0
}

fn core_with_sink() -> (Core, Arc<Memory>) {
    let snaps = Arc::new(Snapshots::default());
    let sink = Arc::new(Memory::default());
    let r = key_office_docx::render::start_renderer(snaps.clone(), sink.clone());
    key_office_docx::spell::install();
    (Core::new(snaps, r, sink.clone()), sink)
}

/// The `doc.patch` events sent so far.
fn patch_events(sink: &Memory) -> usize {
    sink.0
        .lock()
        .unwrap()
        .iter()
        .filter_map(|f| key_office_docx::ipc::read_frame(&mut f.as_slice()).ok().flatten())
        .filter(|(h, _)| h["id"] == json!(0) && h["result"]["event"] == json!("doc.patch"))
        .count()
}

fn call(c: &mut Core, cmd: &str, args: Value) -> Value {
    match c.dispatch_safe(cmd, &args, &[]) {
        Ok(r) => r.result,
        Err(e) => panic!("{cmd}: {e}"),
    }
}

fn run(c: &mut Core, doc: u64, id: &str, params: Value) -> Value {
    call(c, "cmd.run", json!({"doc": doc, "id": id, "params": params}))["value"].clone()
}

fn tmp(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("key-office-docx-proofing-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir.join(name)
}

fn part(path: &std::path::Path, name: &str) -> String {
    let mut z = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
    let mut s = String::new();
    z.by_name(name).unwrap().read_to_string(&mut s).unwrap();
    s
}

/// The words the layout marks as misspelled now (the squiggles, as laid out).
fn squiggled(c: &mut Core, d: u64) -> Vec<String> {
    let e = c.docs.get_mut(&d).unwrap();
    let l = e.s.layout();
    let mut out = Vec::new();
    for page in &l.pages {
        for it in &page.items {
            if let wordcraft_layout::Placed::Lines { para, path, story, .. } = it {
                let text = e.s.doc.para(*story, path).map(|p| p.text.clone()).unwrap_or_default();
                for &(a, b, grammar) in &para.issues {
                    if !grammar {
                        out.push(text.get(a..b).unwrap_or("").to_lowercase());
                    }
                }
            }
        }
    }
    out
}

#[test]
fn proofing_language_and_do_not_check_save_as_w_lang_and_reopen() {
    let _one = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let mut c = core();
    let d = call(&mut c, "doc.new", json!({}))["doc"].as_u64().unwrap();
    call(&mut c, "input.text", json!({"doc": d, "text": "Hallo bonjour tout le monde"}));
    run(&mut c, d, "review.language", json!({"lang": "fr-FR", "scope": "document"}));
    run(&mut c, d, "caret.docStart", json!({}));
    run(&mut c, d, "select.word", json!({}));
    run(&mut c, d, "review.language", json!({"lang": "de-DE", "noProof": true}));
    let path = tmp("lang.docx");
    call(&mut c, "doc.save", json!({"doc": d, "path": path.to_str().unwrap()}));
    let xml = part(&path, "word/document.xml");
    assert!(xml.contains(r#"w:val="de-DE""#) && xml.contains("<w:noProof/>") && xml.contains(r#"w:val="fr-FR""#), "{xml}");
    // Reopened and saved again: the same marks (the engine read them back).
    let d2 = call(&mut c, "doc.open", json!({"path": path.to_str().unwrap()}))["doc"].as_u64().unwrap();
    let again = tmp("lang-again.docx");
    call(&mut c, "doc.save", json!({"doc": d2, "path": again.to_str().unwrap()}));
    let xml2 = part(&again, "word/document.xml");
    for needle in [r#"w:val="de-DE""#, "<w:noProof/>", r#"w:val="fr-FR""#] {
        assert_eq!(xml.matches(needle).count(), xml2.matches(needle).count(), "{needle}: {xml2}");
    }
    // The caret's language and Do Not Check, as the Language dialog opens on them.
    run(&mut c, d2, "caret.docStart", json!({}));
    let state = call(&mut c, "doc.state", json!({"doc": d2}));
    assert_eq!(state["format"]["lang"], "de-DE", "{}", state["format"]);
    assert_eq!(state["format"]["extra"]["noProof"], true);
}

#[test]
fn one_user_dictionary_and_ignore_list_for_documents_and_decks() {
    let _one = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
    let file = tmp("custom-dictionary.txt");
    let _ = std::fs::remove_file(&file);
    proof::set_user_dictionary_file(Some(file.clone()));
    let (mut c, sink) = core_with_sink();
    let d = call(&mut c, "doc.new", json!({}))["doc"].as_u64().unwrap();
    call(&mut c, "input.text", json!({"doc": d, "text": "The frobnicatrix and the zwonkle met a glorpnik today."}));
    let before = squiggled(&mut c, d);
    assert!(["frobnicatrix", "zwonkle", "glorpnik"].iter().all(|w| before.iter().any(|b| b == w)), "{before:?}");
    // Word's Add to Dictionary writes Key's file.
    run(&mut c, d, "review.addToDictionary", json!({"word": "Frobnicatrix"}));
    assert!(std::fs::read_to_string(&file).unwrap().lines().any(|l| l == "frobnicatrix"));
    assert!(!squiggled(&mut c, d).iter().any(|w| w == "frobnicatrix"));
    assert!(proof::check_paragraph("A frobnicatrix.", &[(0..15, proof::ProofLang::En)]).iter().all(|i| i.kind != proof::IssueKind::Spelling));
    // A deck's Add to Dictionary and Ignore All (the kit's): the idle tick sends the document's
    // marks again.
    c.idle();
    c.flush_events();
    let sent = patch_events(&sink);
    proof::learn("zwonkle").unwrap();
    proof::ignore("glorpnik");
    c.idle();
    c.flush_events();
    assert!(patch_events(&sink) > sent, "the marks went to the UI without it asking");
    let after = squiggled(&mut c, d);
    assert!(!after.iter().any(|w| w == "zwonkle" || w == "glorpnik"), "{after:?}");
    // Word's Ignore All reaches the kit's list (a deck's checker).
    call(&mut c, "input.text", json!({"doc": d, "text": " A quaffle too."}));
    run(&mut c, d, "caret.docEnd", json!({}));
    run(&mut c, d, "caret.wordLeft", json!({}));
    run(&mut c, d, "review.ignoreAll", json!({"word": "quaffle"}));
    let spelt = |t: &str| {
        proof::check_paragraph(t, &[(0..t.len(), proof::ProofLang::En)]).into_iter().filter(|i| i.kind == proof::IssueKind::Spelling).count()
    };
    assert_eq!(spelt("We saw a quaffle."), 0);
    // The shared commands: the same languages as a deck lists, and the dictionary.
    let langs = call(&mut c, "proof.languages", json!({"doc": d}));
    assert_eq!(langs["languages"].as_array().unwrap().len(), proof::LANGUAGES.len());
    let words = call(&mut c, "proof.dictionary", json!({"doc": d, "remove": ["frobnicatrix", "zwonkle"]}));
    assert_eq!(words["file"], json!(file));
    assert!(!words["words"].as_array().unwrap().iter().any(|w| w == "zwonkle"));
    c.idle();
    assert!(squiggled(&mut c, d).iter().any(|w| w == "zwonkle"), "taken out of the dictionary, marked again");
    proof::set_user_dictionary_file(None);
}
