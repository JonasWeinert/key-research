//! macOS's own spell checker in the DOCX back-end (`src/spell.rs`): German, Italian and Czech, which
//! Key ships no dictionary for, get their misspellings marked and suggestions offered; English
//! and Spanish (Key's Language pack) are still spelled by craft-proof's dictionaries. Layout never
//! waits: the marks appear once the worker has answered and the idle tick has laid out the
//! paragraphs that waited.
//!
//! Needs craft-i18n (`CRAFT_I18N_DIR`) for the Spanish pack; skips without it. Prints the cost
//! per paragraph with `--nocapture`.
#![cfg(target_os = "macos")]
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::sync::Arc;
use std::time::{Duration, Instant};

use key_office_docx::host::Core;
use key_office_docx::ipc::Memory;
use key_office_docx::render::Snapshots;
use serde_json::{Value, json};

fn core() -> Core {
    let snaps = Arc::new(Snapshots::default());
    let sink = Arc::new(Memory::default());
    let r = key_office_docx::render::start_renderer(snaps.clone(), sink.clone());
    Core::new(snaps, r, sink)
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

/// A new document in `lang` holding `text`.
fn document(c: &mut Core, lang: &str, text: &str) -> u64 {
    let d = call(c, "doc.new", json!({}))["doc"].as_u64().unwrap();
    call(c, "input.text", json!({"doc": d, "text": text}));
    run(c, d, "review.language", json!({"lang": lang, "scope": "document"}));
    d
}

/// The words the layout underlines as misspelled (squiggles, not the commands).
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
                        out.push(text.get(a..b).unwrap_or("").to_string());
                    }
                }
            }
        }
    }
    out.dedup();
    out
}

struct Case {
    lang: &'static str,
    text: &'static str,
    wrong: &'static [(&'static str, &'static str)],
    correct: &'static [&'static str],
}

const SYSTEM: &[Case] = &[
    Case {
        lang: "de-DE",
        text: "Die Gesellschaft untersucht die Wirtschaftlichkeit der Energieversorgung, aber der Berricht enthält einen Fehlerr.",
        wrong: &[("Berricht", "Bericht"), ("Fehlerr", "Fehler")],
        correct: &["Gesellschaft", "Wirtschaftlichkeit", "Energieversorgung", "enthält"],
    },
    Case {
        lang: "it-IT",
        text: "La città ha una biblioteca bellisima e un muzeo molto antico, perché la storia è importante.",
        wrong: &[("bellisima", "bellissima"), ("muzeo", "museo")],
        correct: &["città", "biblioteca", "antico", "perché", "storia"],
    },
    Case {
        lang: "cs-CZ",
        text: "Náš dúm stojí na kopci a v zahradě roste starý strom, pod kterým spí náš pes a stará kočka.",
        wrong: &[("dúm", "dům")],
        correct: &["Náš", "stojí", "kopci", "zahradě", "starý", "strom"],
    },
];

const SHIPPED: &[Case] = &[
    Case {
        lang: "en-US",
        text: "We recieve the results tomorrow and the commitee will meet afterwards to discuss them.",
        wrong: &[("recieve", "receive"), ("commitee", "committee")],
        correct: &["results", "tomorrow", "afterwards"],
    },
    Case {
        lang: "es-ES",
        text: "La escuella de la ciudad tiene un libbro nuevo para los niños y una canción para trabajar.",
        wrong: &[("escuella", "escuela"), ("libbro", "libro")],
        correct: &["ciudad", "niños", "canción", "trabajar"],
    },
];

/// The issues the commands report (they wait for the checker), checked against a case.
fn check_case(c: &mut Core, d: u64, case: &Case) {
    let issues = run(c, d, "review.issues", json!({}));
    let spelling: Vec<&Value> = issues.as_array().unwrap().iter().filter(|i| i["kind"] == "spelling").collect();
    let marked: Vec<&str> = spelling.iter().filter_map(|i| i["text"].as_str()).collect();
    for (word, fix) in case.wrong {
        let issue = spelling.iter().find(|i| i["text"] == *word).unwrap_or_else(|| panic!("{}: {word} not marked ({marked:?})", case.lang));
        let s = run(c, d, "review.suggestions", json!({"pos": issue["start"]}));
        let sugg: Vec<&str> = s["suggestions"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
        assert!(sugg.contains(fix), "{}: {word} suggests {sugg:?}, not {fix}", case.lang);
    }
    for word in case.correct {
        assert!(!marked.contains(word), "{}: the correct {word} is marked", case.lang);
    }
}

#[test]
fn system_spelling_marks_german_italian_and_czech_and_leaves_english_and_spanish_to_the_packs() {
    let Some(i18n) = std::env::var_os("CRAFT_I18N_DIR").filter(|d| !d.is_empty()) else {
        eprintln!("skipped: CRAFT_I18N_DIR is unset (Key's Spanish Language pack)");
        return;
    };
    wordcraft_engine::proof::packs::set_packs_dir(Some(std::path::Path::new(&i18n).join("language-packs")));
    assert!(key_office_docx::spell::install(), "macOS's spell checker is installed");
    let mut c = core();

    // Layout first: nothing waits for the checker, the marks come with the idle tick.
    let docs: Vec<(u64, &Case)> = SYSTEM.iter().map(|case| (document(&mut c, case.lang, case.text), case)).collect();
    assert!(key_office_docx::spell::settle(Duration::from_secs(20)), "the checker caught up");
    c.idle();
    for &(d, case) in &docs {
        let marks = squiggled(&mut c, d);
        let want: Vec<String> = case.wrong.iter().map(|(w, _)| w.to_string()).collect();
        assert_eq!(marks, want, "{}: squiggles", case.lang);
        assert!(!c.docs.get_mut(&d).unwrap().s.refresh_proofing(), "{}: nothing waits any more", case.lang);
    }
    // The commands: marks and the checker's suggestions.
    for &(d, case) in &docs {
        check_case(&mut c, d, case);
    }
    // Ignore All takes a word's mark away in that language too.
    let (d, _) = docs[0];
    run(&mut c, d, "review.ignoreAll", json!({"word": "Berricht"}));
    assert_eq!(squiggled(&mut c, d), ["Fehlerr"]);

    // English and Spanish: craft-proof's own dictionaries, never asked of the checker.
    for case in SHIPPED {
        let d = document(&mut c, case.lang, case.text);
        let marks = squiggled(&mut c, d);
        let want: Vec<String> = case.wrong.iter().map(|(w, _)| w.to_string()).collect();
        assert_eq!(marks, want, "{}: squiggles at once, from the dictionary", case.lang);
        check_case(&mut c, d, case);
    }
    // The spell server timing out: the words are asked about again, not taken as right.
    let retried = key_office_docx::spell::stats().unwrap().retried;
    key_office_macspell::simulate_timeouts(2);
    let d = document(&mut c, "it-IT", "Il giardinno della nonna è pieno di fiori e di alberi da frutto.");
    assert!(key_office_docx::spell::settle(Duration::from_secs(20)));
    c.idle();
    assert_eq!(squiggled(&mut c, d), ["giardinno"], "marked after the retry");
    assert!(key_office_docx::spell::stats().unwrap().retried > retried, "the timed-out words were asked about again");

    let stats = key_office_docx::spell::stats().unwrap();
    assert!(!stats.asked.contains_key("en") && !stats.asked.contains_key("es"), "asked {:?}", stats.asked);
    assert!(stats.asked.contains_key("de") && stats.asked.contains_key("it") && stats.asked.contains_key("cs"), "asked {:?}", stats.asked);
}

/// Real German words the cost test writes its paragraphs from.
const VOCABULARY: &str = "Abend Abteilung Angebot Antwort Arbeit Aufgabe Augenblick Ausbildung Ausstellung Bahnhof Bedeutung Beispiel Bericht Beruf Bewegung Bild Bildung Brief Bruder Buch Bühne Bürger Dach Datum Denkmal Dorf Ecke Ehe Eindruck Einfluss Entscheidung Entwicklung Erfahrung Ergebnis Erinnerung Fabrik Fahrrad Familie Farbe Fenster Ferien Fluss Forschung Frage Freiheit Freund Frühling Garten Gebäude Gedanke Gefühl Gegend Geld Gemeinde Geschichte Gesellschaft Gesetz Gesicht Gespräch Gewicht Glück Grenze Grund Gruppe Hafen Handel Haus Heimat Herbst Himmel Hochschule Hoffnung Hund Insel Jahr Jahrhundert Jugend Kampf Karte Kirche Klasse Kleid Kollege Kosten Kraft Krankenhaus Krieg Küche Kunst Landschaft Leben Lehrer Leistung Licht Liebe Lösung Luft Macht Markt Maschine Meer Meinung Menge Mensch Mittag Monat Morgen Musik Mutter Nachbar Nachricht Nacht Natur Norden Ordnung Ort Papier Person Pflanze Politik Preis Prüfung Rathaus Raum Recht Regel Regen Reise Richtung Ruhe Sache Schiff Schule Schwester Seite Sicherheit Sommer Sonne Sprache Stadt Stelle Stimme Straße Stunde Süden Tag Tatsache Teil Tier Tisch Tochter Uhr Umwelt Unterricht Ursache Vater Verein Verhältnis Verkehr Vertrag Volk Vorschlag Wahl Wald Wand Wasser Weg Welt Werk Wetter Winter Wirtschaft Wissenschaft Woche Wohnung Wort Zeit Zeitung Zimmer Zukunft Zug alt arbeiten bauen bekannt beginnen bleiben bringen dunkel einfach entdecken erklären erzählen fahren fallen finden fragen fremd froh ganz gehen genau gestern glauben groß gut halten heute hören jung kaufen kennen klein kommen lachen lang laufen leicht lernen lesen machen morgen neu offen schnell schreiben schön sehen spielen sprechen stark stehen suchen tragen treffen wahr warm wichtig wissen wohnen zeigen ziehen und oder aber denn weil dass wenn als wie mit nach bei von aus über unter zwischen durch für ohne gegen die der das ein eine einem einen einer nicht auch noch schon sehr immer wieder";

/// Paragraphs of `words` German words each, from [`VOCABULARY`] in a fixed pseudo-random order,
/// some of them misspelled (a letter doubled).
fn german(paragraphs: usize, words: usize) -> Vec<String> {
    let vocab: Vec<&str> = VOCABULARY.split(' ').collect();
    let mut seed = 0x2545_f491_4f6c_dd1du64;
    let mut next = move || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };
    (0..paragraphs)
        .map(|_| {
            let mut p: Vec<String> = (0..words)
                .map(|_| {
                    let w = vocab[((next() >> 20) % vocab.len() as u64) as usize];
                    if (next() >> 40) % 50 == 0 {
                        let k = w.char_indices().nth(2).map_or(0, |(i, _)| i);
                        let c = w[k..].chars().next().unwrap_or('e');
                        format!("{}{c}{}", &w[..k], &w[k..])
                    } else {
                        w.to_string()
                    }
                })
                .collect();
            p[0] = p[0].chars().next().map(|c| c.to_uppercase().collect::<String>() + &p[0][c.len_utf8()..]).unwrap_or_default();
            p.join(" ") + "."
        })
        .collect()
}

/// What a paragraph costs: the spell server's time per paragraph of new text (on the worker, off
/// the command thread), what typing pays on the command thread (nothing waits for the checker),
/// and layout's overhead with the answers known against no provider at all.
#[test]
fn system_spelling_cost_per_paragraph() {
    assert!(key_office_docx::spell::install());
    let mut c = core();
    let paras = german(100, 60);
    let d = call(&mut c, "doc.new", json!({}))["doc"].as_u64().unwrap();
    run(&mut c, d, "review.language", json!({"lang": "de-DE", "scope": "document"}));
    let before = key_office_docx::spell::stats().unwrap();
    let t0 = Instant::now();
    run(&mut c, d, "text.insert", json!({"text": paras.join("\n")}));
    let pasted = t0.elapsed();
    let t1 = Instant::now();
    assert!(key_office_docx::spell::settle(Duration::from_secs(120)));
    let waited = t1.elapsed();
    let after = key_office_docx::spell::stats().unwrap();
    let t2 = Instant::now();
    assert!(c.docs.get_mut(&d).unwrap().s.refresh_proofing());
    let marks = squiggled(&mut c, d);
    let refreshed = t2.elapsed();
    let words = after.checked - before.checked;
    let server = after.check_time - before.check_time;
    // A full layout (every paragraph proofed again) with every answer known, against none.
    let full = |c: &mut Core| {
        let e = c.docs.get_mut(&d).unwrap();
        (0..15)
            .map(|_| {
                let t = Instant::now();
                e.s.relayout();
                e.s.layout();
                t.elapsed()
            })
            .min()
            .unwrap_or_default()
    };
    let with = full(&mut c);
    wordcraft_layout::spelling::set_provider(None);
    let without = full(&mut c);
    key_office_docx::spell::install();
    let with = with.min(full(&mut c));
    let n = paras.len() as u32;
    eprintln!(
        "system spelling, {n} German paragraphs of 60 words: {words} distinct words checked by the worker in {server:?} \
         ({:?} a paragraph, {:.0} µs a word), caught up {waited:?} after the paste; the paste itself took {pasted:?} on the \
         command thread; laying out the {n} paragraphs that waited took {refreshed:?}; a full layout {with:?} with the checker's \
         answers known, {without:?} without a checker ({:?} a paragraph); {} misspellings marked",
        server / n,
        server.as_secs_f64() * 1e6 / words.max(1) as f64,
        with.saturating_sub(without) / n,
        marks.len(),
    );
    assert!(words > 0 && !marks.is_empty());
}

/// Keystrokes while the checker's answers stream in on a long document (`KEY_DOCX_SPELL_LONG`, a
/// .docx, laid out as German): each keystroke and each refresh stays incremental. Prints the
/// numbers; run with `--ignored --nocapture`.
#[test]
#[ignore = "needs KEY_DOCX_SPELL_LONG (a long .docx)"]
fn keystrokes_stay_incremental_while_answers_stream_in() {
    let Some(path) = std::env::var_os("KEY_DOCX_SPELL_LONG") else { return };
    assert!(key_office_docx::spell::install());
    let mut c = core();
    let t = Instant::now();
    let d = call(&mut c, "doc.open", json!({"path": path.to_str().unwrap()}))["doc"].as_u64().unwrap();
    let opened = t.elapsed();
    let t = Instant::now();
    run(&mut c, d, "review.language", json!({"lang": "de-DE", "scope": "document"}));
    let german = t.elapsed();
    let pages = c.docs.get_mut(&d).unwrap().s.layout().pages.len();
    let blocks = c.docs[&d].s.doc.body.len();
    // Type in the middle while answers come in; a pause (idle tick) after every 10 keys.
    c.docs.get_mut(&d).unwrap().s.sel = wordcraft_engine::Selection::caret(wordcraft_doc::Pos::body(blocks / 2, 0));
    let (mut keys, mut refreshes) = (Vec::new(), Vec::new());
    let mut incremental = 0;
    let started = Instant::now();
    for i in 0..400 {
        let t = Instant::now();
        call(&mut c, "input.text", json!({"doc": d, "text": if i % 7 == 6 { " " } else { "e" }}));
        keys.push(t.elapsed());
        incremental += usize::from(c.docs[&d].s.layout_was_incremental());
        if i % 10 == 9 {
            let t = Instant::now();
            c.refresh_spelling();
            refreshes.push(t.elapsed());
        }
        if key_office_docx::spell::caught_up() && i >= 200 {
            break;
        }
    }
    let typing = started.elapsed();
    let caught = key_office_docx::spell::settle(Duration::from_secs(300));
    let t = Instant::now();
    let refreshed = c.docs.get_mut(&d).unwrap().s.refresh_proofing();
    c.docs.get_mut(&d).unwrap().s.layout();
    let last = t.elapsed();
    let last_incremental = c.docs[&d].s.layout_was_incremental();
    // Steady state: new words typed in a checked document, then a pause.
    for w in ["Wörtter ", "Bahnhoff ", "Kirchturmm ", "Fahrradd ", "Gartenzaunn "] {
        call(&mut c, "input.text", json!({"doc": d, "text": w}));
    }
    assert!(key_office_docx::spell::settle(Duration::from_secs(10)));
    let e = c.docs.get_mut(&d).unwrap();
    let t = Instant::now();
    let local = e.s.refresh_proofing();
    let reproofed = t.elapsed();
    e.s.layout();
    let local_layout = t.elapsed() - reproofed;
    let local_incremental = e.s.layout_was_incremental();
    let st = key_office_docx::spell::stats().unwrap();
    keys.sort();
    let pct = |v: &[Duration], p: usize| v.get(v.len() * p / 100).copied().unwrap_or_default();
    eprintln!(
        "{pages} pages, {blocks} blocks: opened in {opened:?}, laid out as German in {german:?}; {} keystrokes over {typing:?} \
         ({incremental} incremental): median {:?}, p90 {:?}, max {:?}; {} refreshes while answers came in: {:?}; \
         caught up: {caught}, the last refresh ({refreshed}) {last:?} (incremental: {last_incremental}); \
         the worker checked {} words in {:?}, {} asked again; after typing new words in the checked document: \
         refresh ({local}) {reproofed:?} and layout {local_layout:?} (incremental: {local_incremental})",
        keys.len(),
        pct(&keys, 50),
        pct(&keys, 90),
        keys.last().copied().unwrap_or_default(),
        refreshes.len(),
        refreshes,
        st.checked,
        st.check_time,
        st.retried,
    );
    assert!(local && local_incremental && last_incremental && incremental == keys.len());
}
