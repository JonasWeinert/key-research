//! Proofing the office engines share: craft-proof (English from the embedded Language data, the
//! languages of Key's Language packs, `KEY_DOCX_LANGUAGE_PACKS`) plus macOS's own spell checker
//! for the languages craft-proof has no dictionary for ([`system`]), with one user dictionary and
//! one Ignore All list for every document.
//!
//! What both editors offer the same way lives here: the proofing languages listed in the Language
//! dialog ([`LANGUAGES`], [`languages`]), Key's user dictionary file (`KEY_OFFICE_USER_DICTIONARY`,
//! read at [`configure`], written by [`learn`] and [`forget`]; the DOCX engine's Add to Dictionary
//! writes the same file), Ignore All ([`ignore`], which an engine with its own list joins with
//! [`on_ignore`]) and the host commands both back-ends answer alike ([`command`]).
//!
//! An engine that draws the marks itself (the DOCX back-end, in WordCraft's layout) installs
//! [`system`] as its provider. An engine whose marks the UI draws (the PPTX back-end) asks the
//! [`Proofer`]: a paragraph's issues come from its cache, or the paragraph is queued for the
//! proofing worker and the engine asks again once [`Proofer::answered`] moves. Typing never waits
//! for a dictionary or the spell server.
//!
//! Which spell checker spells is Key's choice ([`Engine`], `proof.configure`, Key's Settings ›
//! Spelling & AutoCorrect): the browser's ([`browser`], Key's default: answers come from Key's
//! app), macOS's for every language it spells ([`system`], in the text's own language), or, when
//! nobody chose (tests, the harness, the command line), craft-proof with macOS for the languages
//! it lacks, as before. Whatever the engine, Key's user dictionary and Ignore All apply, and the
//! app hears of every change to them (`proof.dictionaryChanged`, `proof.ignored` events) so text
//! the browser spells (Key's notes) follows.

pub mod browser;
pub mod system;

use std::collections::{HashMap, HashSet, VecDeque};
use std::hash::{Hash, Hasher};
use std::ops::Range;
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock, PoisonError};

pub use craft_proof::{Issue, IssueKind, ProofLang};

/// Paragraphs whose issues are kept before the oldest are forgotten.
const MAX_CACHED: usize = 50_000;

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The spell checker the office editors spell with.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Engine {
    /// craft-proof (English, the Language packs) with macOS for the languages it has no
    /// dictionary for: the host on its own, before Key says.
    Builtin,
    /// The browser's (Chromium's) checker, through Key's app ([`browser`]). No grammar.
    Browser,
    /// macOS's `NSSpellChecker` in the text's language, for every language it spells;
    /// craft-proof's dictionaries for the rest. Grammar: craft-proof's rules.
    System,
}

impl Engine {
    pub fn parse(s: &str) -> Option<Engine> {
        Some(match s {
            "builtin" => Engine::Builtin,
            "browser" => Engine::Browser,
            "system" => Engine::System,
            _ => return None,
        })
    }

    pub fn name(self) -> &'static str {
        match self {
            Engine::Builtin => "builtin",
            Engine::Browser => "browser",
            Engine::System => "system",
        }
    }
}

static ENGINE: AtomicU8 = AtomicU8::new(0);
static GRAMMAR: AtomicBool = AtomicBool::new(true);
static CHECK: AtomicBool = AtomicBool::new(true);
/// Bumped when the engine or an option changes.
static SETTINGS_GENERATION: AtomicU64 = AtomicU64::new(0);

/// The engine spelling now.
pub fn engine() -> Engine {
    match ENGINE.load(Ordering::Acquire) {
        1 => Engine::Browser,
        2 => Engine::System,
        _ => Engine::Builtin,
    }
}

/// Whether grammar is marked as you type (never with the browser's engine, which has none).
pub fn grammar() -> bool {
    engine() != Engine::Browser && GRAMMAR.load(Ordering::Acquire)
}

/// Check spelling as you type, app-wide (each document can still turn it off for itself).
pub fn check_as_you_type() -> bool {
    CHECK.load(Ordering::Acquire)
}

fn engine_hooks() -> &'static Mutex<Vec<fn()>> {
    static H: Mutex<Vec<fn()>> = Mutex::new(Vec::new());
    &H
}

/// What an engine that keeps its own view of the checker does when Key picks another one
/// (the DOCX back-end installs WordCraft's provider again).
pub fn on_engine(hook: fn()) {
    let mut hooks = lock(engine_hooks());
    if !hooks.contains(&hook) {
        hooks.push(hook);
    }
}

/// Sets the engine and options (`None`: unchanged); whether anything changed. Documents are
/// proofed again ([`generation`] moves).
pub fn set_spelling(engine: Option<Engine>, grammar: Option<bool>, check: Option<bool>) -> bool {
    let was = (self::engine(), GRAMMAR.load(Ordering::Acquire), check_as_you_type());
    if let Some(e) = engine {
        let code = match e {
            Engine::Builtin => 0,
            Engine::Browser => 1,
            Engine::System => 2,
        };
        ENGINE.store(code, Ordering::Release);
        browser::set_listening(e == Engine::Browser);
    }
    if let Some(g) = grammar {
        GRAMMAR.store(g, Ordering::Release);
    }
    if let Some(c) = check {
        CHECK.store(c, Ordering::Release);
    }
    let now = (self::engine(), GRAMMAR.load(Ordering::Acquire), check_as_you_type());
    if now == was {
        return false;
    }
    SETTINGS_GENERATION.fetch_add(1, Ordering::AcqRel);
    if now.0 != was.0 {
        let hooks = lock(engine_hooks()).clone();
        for h in hooks {
            h();
        }
    }
    true
}

/// The engine and options as `proof.configure` answers them.
pub fn spelling_settings() -> serde_json::Value {
    serde_json::json!({"engine": engine().name(), "grammar": GRAMMAR.load(Ordering::Acquire), "checkAsYouType": check_as_you_type()})
}

type EventFn = Box<dyn Fn(&serde_json::Value) + Send + Sync>;
/// Sends the app an event (the first router's sink; nothing before one started).
static EVENTS: OnceLock<EventFn> = OnceLock::new();

/// Where proofing's events go (once per process).
pub fn set_events(f: EventFn) {
    let _ = EVENTS.set(f);
}

pub(crate) fn emit(event: &serde_json::Value) {
    if let Some(f) = EVENTS.get() {
        f(event);
    }
}

/// The checkers' answers so far: when it moves, paragraphs that waited are proofed again.
pub fn answered() -> u64 {
    system::answered().wrapping_add(browser::browser().answered())
}

/// Whether no checker has words queued or under way.
pub fn caught_up() -> bool {
    system::caught_up() && (engine() != Engine::Browser || browser::browser().caught_up())
}

/// Whether `lang` is spelled by the chosen engine in place of craft-proof's dictionary.
pub fn replaces(lang: ProofLang) -> bool {
    lang != ProofLang::Other
        && match engine() {
            Engine::Builtin => false,
            Engine::Browser => true,
            Engine::System => system::system().is_some_and(|s| s.spells(lang)),
        }
}

/// For a spelling provider (WordCraft's): whether it spells `lang`, asked for languages
/// craft-proof has no dictionary for.
pub fn provider_spells(lang: ProofLang) -> bool {
    match engine() {
        Engine::Browser => lang != ProofLang::Other,
        _ => system::system().is_some_and(|s| s.spells(lang)),
    }
}

/// For a spelling provider: the chosen engine's answers for `words` in `lang` (`None`: not
/// known yet; never with `wait`).
pub fn provider_check(lang: ProofLang, words: &[&str], wait: bool) -> Vec<Option<bool>> {
    match engine() {
        Engine::Browser => browser::browser().check(words, wait),
        _ => match system::system() {
            Some(s) => s.check(lang, words, wait),
            None => vec![Some(false); words.len()],
        },
    }
}

/// For a spelling provider: the chosen engine's suggestions (may block).
pub fn provider_suggest(lang: ProofLang, word: &str, max: usize) -> Vec<String> {
    match engine() {
        Engine::Browser => browser::browser().suggest(word, max),
        _ => system::system().map(|s| s.suggest(lang, word, max)).unwrap_or_default(),
    }
}

/// `proof.configure {engine?, grammar?, checkAsYouType?}`, `proof.wanted {max?}` and
/// `proof.verdicts {words, reset?}`: answered on the router's reader thread, at once (a command
/// thread may be waiting for verdicts).
pub fn router_command(command: &str, a: &serde_json::Value) -> Option<Result<serde_json::Value, String>> {
    Some(match command {
        "proof.configure" => (|| {
            let engine = match a.get("engine").and_then(serde_json::Value::as_str) {
                Some(e) => Some(Engine::parse(e).ok_or_else(|| format!("unknown spelling engine {e:?} (browser, system or builtin)"))?),
                None => None,
            };
            let flag = |k: &str| a.get(k).and_then(serde_json::Value::as_bool);
            let changed = set_spelling(engine, flag("grammar"), flag("checkAsYouType"));
            let mut v = spelling_settings();
            v["changed"] = changed.into();
            Ok(v)
        })(),
        "proof.wanted" => {
            let max = a.get("max").and_then(serde_json::Value::as_u64).map_or(browser::MAX_TAKE, |m| usize::try_from(m).unwrap_or(usize::MAX));
            Ok(serde_json::json!({"words": browser::browser().take(max)}))
        }
        "proof.verdicts" => {
            let b = browser::browser();
            if a.get("reset").and_then(serde_json::Value::as_bool) == Some(true) {
                b.forget();
            }
            b.answer(browser::parse_verdicts(a));
            Ok(serde_json::json!({"answered": b.answered(), "queued": b.queued()}))
        }
        _ => return None,
    })
}

/// Tells craft-proof where Key's Language packs are and reads Key's user dictionary (once per
/// process; every engine calls it).
pub fn configure(settings: &crate::Settings) {
    static DONE: OnceLock<()> = OnceLock::new();
    DONE.get_or_init(|| {
        if let Some(packs) = settings.language_packs.clone() {
            craft_proof::packs::set_packs_dir(Some(packs));
        }
        if let Some(file) = settings.user_dictionary.clone() {
            set_user_dictionary_file(Some(file));
        }
        set_spelling(settings.spelling.as_deref().and_then(Engine::parse), settings.grammar, settings.check_spelling);
    });
}

fn dictionary_file() -> &'static Mutex<Option<std::path::PathBuf>> {
    static F: Mutex<Option<std::path::PathBuf>> = Mutex::new(None);
    &F
}

/// Key's user dictionary file: its words are read now and every word added or taken out is
/// written to it (`None`: words are kept for the session only).
pub fn set_user_dictionary_file(file: Option<std::path::PathBuf>) {
    if let Some(f) = &file {
        craft_proof::load_user_dictionary(f);
    }
    *lock(dictionary_file()) = file;
}

/// The file Add to Dictionary writes (an engine that saves the dictionary itself, as the DOCX
/// engine does, is given this one).
pub fn user_dictionary_file() -> Option<std::path::PathBuf> {
    lock(dictionary_file()).clone()
}

/// Writes the user dictionary to its file (merging words another process saved), `removed`
/// staying out.
fn save(removed: &[String]) -> Result<(), String> {
    let Some(file) = user_dictionary_file() else { return Ok(()) };
    craft_proof::save_user_dictionary(&file, removed).map_err(|e| format!("Key's dictionary couldn't be saved to {}: {e}", file.display()))
}

/// What an engine with an Ignore All list of its own (WordCraft's layout) does when a word is
/// ignored anywhere.
pub fn on_ignore(hook: fn(&str)) {
    let mut hooks = lock(ignore_hooks());
    if !hooks.contains(&hook) {
        hooks.push(hook);
    }
}

fn ignore_hooks() -> &'static Mutex<Vec<fn(&str)>> {
    static H: Mutex<Vec<fn(&str)>> = Mutex::new(Vec::new());
    &H
}

/// Words Ignore All took this session in the languages [`system`] spells (craft-proof keeps its
/// own), and how often that list changed.
fn ignored() -> &'static Mutex<HashSet<String>> {
    static I: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    I.get_or_init(Mutex::default)
}
static IGNORE_GENERATION: AtomicU64 = AtomicU64::new(0);

/// Every word Ignore All took this session (`proof.ignored`).
fn ignored_all() -> &'static Mutex<HashSet<String>> {
    static I: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    I.get_or_init(Mutex::default)
}

/// A number that changes whenever proofing would answer differently: a word added to the user
/// dictionary or ignored, the dictionaries or Language packs changed.
pub fn generation() -> u64 {
    craft_proof::dictionary_generation()
        .wrapping_add(IGNORE_GENERATION.load(Ordering::Relaxed) << 32)
        .wrapping_add(SETTINGS_GENERATION.load(Ordering::Relaxed) << 48)
}

/// Ignore All: `word` is right in every language and document for the rest of the session (not
/// added to the dictionary, as in Word and PowerPoint).
pub fn ignore(word: &str) {
    let w = word.trim();
    if w.is_empty() {
        return;
    }
    craft_proof::ignore_word(w);
    if let Some(k) = craft_proof::custom_word(w) {
        lock(ignored()).insert(k.clone());
        lock(ignored_all()).insert(k);
    }
    IGNORE_GENERATION.fetch_add(1, Ordering::Relaxed);
    let hooks = lock(ignore_hooks()).clone();
    for h in hooks {
        h(w);
    }
    emit(&serde_json::json!({"event": "proof.ignored", "word": w}));
}

/// Add to Dictionary: Key's user dictionary, which every language and document reads, saved to
/// its file. The word is known for the session even when the file can't be written (the error).
pub fn learn(word: &str) -> Result<String, String> {
    let w = word.trim();
    if craft_proof::custom_word(w).is_none() {
        return Err(format!("{w:?} isn't a single word of at most {} characters", craft_proof::MAX_CUSTOM_WORD_CHARS));
    }
    craft_proof::add_word(w);
    emit(&serde_json::json!({"event": "proof.dictionaryChanged", "added": [w]}));
    save(&[])?;
    Ok(w.to_string())
}

/// An engine added `word` to Key's dictionary itself (WordCraft's Add to Dictionary): the app
/// hears of it as of any other.
pub fn learned_elsewhere(word: &str) {
    emit(&serde_json::json!({"event": "proof.dictionaryChanged", "added": [word]}));
}

/// Takes a word out of the user dictionary (and its file); whether it was there.
pub fn forget(word: &str) -> Result<bool, String> {
    let w = word.trim();
    let was = craft_proof::remove_word(w);
    emit(&serde_json::json!({"event": "proof.dictionaryChanged", "removed": [w]}));
    save(&[w.to_string()])?;
    Ok(was)
}

/// The proofing languages the Language dialogs list (Word's and PowerPoint's most used; a
/// document's own language is listed besides when it isn't one of them).
pub const LANGUAGES: &[&str] = &[
    "en-US",
    "en-GB",
    "en-AU",
    "en-CA",
    "en-IN",
    "en-IE",
    "en-NZ",
    "en-ZA",
    "de-DE",
    "de-CH",
    "fr-FR",
    "fr-CA",
    "es-ES",
    "es-MX",
    "es-419",
    "es-UY",
    "it-IT",
    "pt-BR",
    "pt-PT",
    "nl-NL",
    "sv-SE",
    "da-DK",
    "nb-NO",
    "fi-FI",
    "et-EE",
    "pl-PL",
    "cs-CZ",
    "uk-UA",
    "ru-RU",
    "be-BY",
    "sr-Cyrl-RS",
    "sr-Latn-RS",
    "el-GR",
    "tr-TR",
    "ja-JP",
    "zh-CN",
    "zh-TW",
    "ko-KR",
    "id-ID",
    "ar-SA",
    "he-IL",
];

/// How text in `lang` is spelled: with a dictionary of Key's (embedded or a Language pack),
/// by macOS's spell checker, or not at all.
pub fn checked_by(lang: ProofLang) -> &'static str {
    if lang == ProofLang::Other {
        return "none";
    }
    match engine() {
        Engine::Browser => return "browser",
        Engine::System if replaces(lang) => return "system",
        _ => {}
    }
    if lang.is_english() || (lang.is_proofed() && craft_proof::missing_dictionary(Some(&lang.tag())).is_none()) {
        return "dictionary";
    }
    match system::system() {
        Some(sys) if system_covers(&sys, lang) => "system",
        _ => "none",
    }
}

/// [`LANGUAGES`] (and `also`, when not among them) with how each is checked: `{tag, check}`.
pub fn languages(also: &[&str]) -> Vec<serde_json::Value> {
    let mut tags: Vec<&str> = LANGUAGES.to_vec();
    for t in also {
        if !t.is_empty() && !tags.iter().any(|x| x.eq_ignore_ascii_case(t)) {
            tags.push(t);
        }
    }
    tags.into_iter().map(|t| serde_json::json!({"tag": t, "check": checked_by(ProofLang::from_tag(Some(t)))})).collect()
}

/// The proofing commands every back-end answers alike, on its command thread (they may wait for
/// the spell server): `proof.languages {also?: [tag]}` → `{languages: [{tag, check}]}`,
/// `proof.dictionary {add?: [word], remove?: [word]}` → `{words, file}`, `proof.ignored` →
/// `{words}` (Ignore All this session), `proof.replacements` → `{entries: [{from, to}]}` (macOS's
/// text replacements, which Key's AutoCorrect can use). `None`: not one of them.
pub fn command(command: &str, a: &serde_json::Value) -> Option<Result<serde_json::Value, String>> {
    let strings = |k: &str| -> Vec<String> {
        a.get(k).and_then(serde_json::Value::as_array).map(|v| v.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default()
    };
    Some(match command {
        "proof.languages" => {
            let also = strings("also");
            Ok(serde_json::json!({"languages": languages(&also.iter().map(String::as_str).collect::<Vec<_>>())}))
        }
        "proof.dictionary" => (|| {
            for w in strings("add") {
                learn(&w)?;
            }
            for w in strings("remove") {
                forget(&w)?;
            }
            Ok(serde_json::json!({"words": craft_proof::user_dictionary(), "file": user_dictionary_file()}))
        })(),
        "proof.ignoreAll" => match a.get("word").and_then(serde_json::Value::as_str).map(str::trim).filter(|w| !w.is_empty()) {
            Some(w) => {
                ignore(w);
                Ok(serde_json::json!({"ignored": w}))
            }
            None => Err("`word` is required".into()),
        },
        "proof.ignored" => {
            let mut words: Vec<String> = lock(ignored_all()).iter().cloned().collect();
            words.sort_unstable();
            Ok(serde_json::json!({"words": words}))
        }
        "proof.replacements" => {
            let entries: Vec<serde_json::Value> =
                key_office_macspell::replacements().into_iter().map(|(from, to)| serde_json::json!({"from": from, "to": to})).collect();
            Ok(serde_json::json!({"entries": entries}))
        }
        _ => return None,
    })
}

/// Whether [`system`] spells `lang` for craft-proof: a language it has no dictionary for now.
fn system_covers(sys: &system::SystemSpelling, lang: ProofLang) -> bool {
    static COVERED: OnceLock<Mutex<(u64, HashMap<ProofLang, bool>)>> = OnceLock::new();
    let m = COVERED.get_or_init(Mutex::default);
    let g = craft_proof::dictionary_generation();
    let cached = {
        let mut m = lock(m);
        if m.0 != g {
            *m = (g, HashMap::new());
        }
        m.1.get(&lang).copied()
    };
    if let Some(c) = cached {
        return c;
    }
    let c = !lang.is_english()
        && lang != ProofLang::Other
        && (!lang.is_proofed() || craft_proof::missing_dictionary(Some(&lang.tag())).is_some())
        && sys.spells(lang);
    lock(m).1.insert(lang, c);
    c
}

/// The user dictionary's words (composed, lower case) as of the current generation.
fn user_words() -> Arc<HashSet<String>> {
    static U: OnceLock<Mutex<(Option<u64>, Arc<HashSet<String>>)>> = OnceLock::new();
    let m = U.get_or_init(Mutex::default);
    let g = craft_proof::dictionary_generation();
    let mut m = lock(m);
    if m.0 != Some(g) {
        *m = (Some(g), Arc::new(craft_proof::user_dictionary().into_iter().collect()));
    }
    m.1.clone()
}

/// What any language takes as right: single letters, words without letters or with digits, words
/// in capitals, words in web and e-mail addresses (craft-proof's defaults, as WordCraft's
/// provider seam has them).
fn accepted(text: &str, a: usize, b: usize, word: &str) -> bool {
    let w = word.trim_matches(|c: char| !c.is_alphanumeric() && c != '\'').trim_matches('\'');
    if w.chars().count() <= 1 || !w.chars().any(char::is_alphabetic) || w.chars().any(|c| c.is_ascii_digit()) {
        return true;
    }
    if w.chars().any(char::is_uppercase) && !w.chars().any(char::is_lowercase) {
        return true;
    }
    let start = text.get(..a).and_then(|t| t.char_indices().rev().find(|(_, c)| c.is_whitespace())).map_or(0, |(i, c)| i + c.len_utf8());
    let end = text.get(b..).and_then(|t| t.find(char::is_whitespace)).map_or(text.len(), |i| b + i);
    let token = text.get(start..end).unwrap_or("");
    token.contains("://") || token.contains('@') || token.starts_with("www.")
}

/// The spelling mark's message in `lang`'s language (English for those not listed).
fn message(lang: ProofLang) -> &'static str {
    match lang.tag().split('-').next().unwrap_or("") {
        "de" => "Möglicher Rechtschreibfehler",
        "it" => "Possibile errore di ortografia",
        "cs" => "Možná pravopisná chyba",
        "nl" => "Mogelijke spelfout",
        "fr" => "Faute d’orthographe possible",
        "sv" => "Möjligt stavfel",
        "da" => "Mulig stavefejl",
        "nb" | "nn" | "no" => "Mulig stavefeil",
        "fi" => "Mahdollinen kirjoitusvirhe",
        _ => "Possible spelling mistake",
    }
}

/// The issues of one paragraph, `spans` the language of each byte range (a range in
/// [`ProofLang::Other`] isn't checked: no-proof runs, fields), by the chosen [`Engine`]: the
/// browser's spelling; or craft-proof's spelling and grammar with [`system`]'s spelling for the
/// languages it covers (all it spells with [`Engine::System`]). Waits for the checker; call it
/// off the command thread ([`Proofer`]) or for an explicit check.
pub fn check_paragraph(text: &str, spans: &[(Range<usize>, ProofLang)]) -> Vec<Issue> {
    check_paragraph_with(text, spans, true).0
}

/// [`check_paragraph`], and whether every word was answered: without `wait` the browser's
/// checker isn't waited for (its words are wanted, and [`answered`] moves when they come).
pub fn check_paragraph_with(text: &str, spans: &[(Range<usize>, ProofLang)], wait: bool) -> (Vec<Issue>, bool) {
    let engine = engine();
    let mut out = if engine == Engine::Browser {
        Vec::new()
    } else {
        let mut found = craft_proof::check_text_with(text, spans, &craft_proof::Options::default(), engine == Engine::Builtin || grammar(), false);
        if engine == Engine::System {
            let mut replaced: HashMap<ProofLang, bool> = HashMap::new();
            found.retain(|i| i.kind != IssueKind::Spelling || !*replaced.entry(i.lang).or_insert_with(|| replaces(i.lang)));
        }
        found
    };
    let sys = system::system();
    let ours = |lang: ProofLang| match engine {
        Engine::Builtin => sys.as_ref().is_some_and(|s| system_covers(s, lang)),
        Engine::Browser | Engine::System => replaces(lang),
    };
    let lang_at = |i: usize| spans.iter().find(|(r, _)| r.contains(&i)).map_or(ProofLang::En, |s| s.1);
    let mut asked: Vec<(ProofLang, Vec<(usize, usize)>)> = Vec::new();
    let user = user_words();
    let ignored = lock(ignored()).clone();
    for (a, b) in craft_proof::words(text) {
        let lang = lang_at(a);
        let Some(word) = text.get(a..b) else { continue };
        if !ours(lang) || accepted(text, a, b, word) {
            continue;
        }
        if craft_proof::custom_word(word).is_some_and(|k| user.contains(&k) || ignored.contains(&k)) {
            continue;
        }
        match asked.iter_mut().find(|(l, _)| *l == lang) {
            Some((_, v)) => v.push((a, b)),
            None => asked.push((lang, vec![(a, b)])),
        }
    }
    let mut complete = true;
    for (lang, spans) in asked {
        let words: Vec<&str> = spans.iter().filter_map(|&(a, b)| text.get(a..b)).collect();
        let answers = match (engine, sys.as_ref()) {
            (Engine::Browser, _) => browser::browser().check(&words, wait),
            (_, Some(s)) => s.check(lang, &words, true),
            (_, None) => continue,
        };
        for (&(a, b), bad) in spans.iter().zip(answers) {
            match bad {
                Some(true) => {
                    out.push(Issue { start: a, end: b, kind: IssueKind::Spelling, message: message(lang).into(), suggestions: Vec::new(), lang })
                }
                Some(false) => {}
                None => complete = false,
            }
        }
    }
    out.sort_by_key(|i| (i.start, i.end));
    (out, complete)
}

/// Suggestions for a word misspelled in `lang`, best first, from the checker that marked it:
/// the browser's, macOS's for the languages it spells, else craft-proof's. May block.
pub fn suggest(word: &str, lang: ProofLang, max: usize) -> Vec<String> {
    match engine() {
        Engine::Browser => return browser::browser().suggest(word, max),
        Engine::System if replaces(lang) => return system::system().map(|s| s.suggest(lang, word, max)).unwrap_or_default(),
        _ => {}
    }
    if let Some(sys) = system::system()
        && system_covers(&sys, lang)
    {
        return sys.suggest(lang, word, max);
    }
    craft_proof::suggest_in(word, max, lang)
}

/// A paragraph to proof: its text and the language of each byte range.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Para {
    pub text: String,
    pub spans: Vec<(Range<usize>, ProofLang)>,
}

impl Para {
    fn key(&self) -> u64 {
        let mut h = std::collections::hash_map::DefaultHasher::new();
        self.hash(&mut h);
        h.finish()
    }
}

#[derive(Default)]
struct State {
    /// Issues by paragraph key, with the [`generation`] they were found at and, for a
    /// paragraph with words still unanswered, the [`answered`] count then.
    done: HashMap<u64, (u64, Option<u64>, Arc<Vec<Issue>>)>,
    order: VecDeque<u64>,
    queue: VecDeque<(u64, Para)>,
    queued: HashSet<u64>,
    busy: bool,
}

/// Whether a paragraph's issues found at `f` are out of date at generation `g`: the dictionaries
/// or the engine changed, or answers came for the words it waited for.
fn stale(f: &(u64, Option<u64>, Arc<Vec<Issue>>), g: u64) -> bool {
    f.0 != g || f.1.is_some_and(|at| at != answered())
}

/// The proofing worker: paragraphs checked off the command threads, their issues kept.
pub struct Proofer {
    state: Mutex<State>,
    work: Condvar,
    idle: Condvar,
    answered: AtomicU64,
}

/// The process's proofing worker (started on first use).
pub fn proofer() -> &'static Proofer {
    static P: OnceLock<&'static Proofer> = OnceLock::new();
    P.get_or_init(|| {
        let p: &'static Proofer =
            Box::leak(Box::new(Proofer { state: Mutex::default(), work: Condvar::new(), idle: Condvar::new(), answered: AtomicU64::new(0) }));
        if std::thread::Builder::new().name("key-office-proof".into()).spawn(move || p.run()).is_err() {
            lock(&p.state).busy = true;
        }
        p
    })
}

impl Proofer {
    fn run(&self) {
        loop {
            let (key, para) = {
                let mut s = lock(&self.state);
                s.busy = false;
                self.idle.notify_all();
                while s.queue.is_empty() {
                    s = self.work.wait(s).unwrap_or_else(PoisonError::into_inner);
                }
                let Some((k, p)) = s.queue.pop_front() else { continue };
                s.queued.remove(&k);
                s.busy = true;
                (k, p)
            };
            let g = generation();
            let at = answered();
            let (issues, complete) = std::panic::catch_unwind(|| check_paragraph_with(&para.text, &para.spans, false)).unwrap_or((Vec::new(), true));
            let mut s = lock(&self.state);
            if s.done.insert(key, (g, (!complete).then_some(at), Arc::new(issues))).is_none() {
                s.order.push_back(key);
            }
            while s.order.len() > MAX_CACHED {
                if let Some(old) = s.order.pop_front() {
                    s.done.remove(&old);
                }
            }
            drop(s);
            self.answered.fetch_add(1, Ordering::AcqRel);
        }
    }

    /// The paragraph's issues as last found (`None`: not yet), queuing it when they are missing or
    /// out of date. Never waits.
    pub fn issues(&self, para: &Para) -> Option<Arc<Vec<Issue>>> {
        let key = para.key();
        let g = generation();
        let mut s = lock(&self.state);
        let found = s.done.get(&key).cloned();
        if found.as_ref().is_none_or(|f| stale(f, g)) && s.queued.insert(key) {
            s.queue.push_back((key, para.clone()));
            self.work.notify_one();
        }
        found.map(|(_, _, i)| i)
    }

    /// Whether `para`'s issues are up to date.
    pub fn knows(&self, para: &Para) -> bool {
        let g = generation();
        lock(&self.state).done.get(&para.key()).is_some_and(|f| !stale(f, g))
    }

    /// Counts the paragraphs checked: when it moves, ask again.
    pub fn answered(&self) -> u64 {
        self.answered.load(Ordering::Acquire)
    }

    /// Whether paragraphs are queued or being checked.
    pub fn busy(&self) -> bool {
        let s = lock(&self.state);
        s.busy || !s.queue.is_empty()
    }

    /// Waits (at most `limit`) until nothing is queued; whether it caught up.
    pub fn settle(&self, limit: std::time::Duration) -> bool {
        let until = std::time::Instant::now() + limit;
        let mut s = lock(&self.state);
        while s.busy || !s.queue.is_empty() {
            let now = std::time::Instant::now();
            if now >= until {
                return false;
            }
            s = self.idle.wait_timeout(s, until - now).map(|(s, _)| s).unwrap_or_else(|e| e.into_inner().0);
        }
        true
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    /// The dictionaries are process-wide: one test at a time.
    static SERIAL: Mutex<()> = Mutex::new(());

    fn para(text: &str) -> Para {
        Para { text: text.into(), spans: vec![(0..text.len(), ProofLang::En)] }
    }

    #[test]
    fn paragraphs_are_proofed_off_the_caller_and_kept() {
        let _one = lock(&SERIAL);
        let p = proofer();
        let typed = para("A sentense with a mistake");
        // The first ask doesn't wait: the worker checks it.
        let first = p.issues(&typed);
        assert!(p.settle(std::time::Duration::from_secs(60)));
        let issues = p.issues(&typed).expect("checked");
        assert!(first.is_none() || first.as_deref() == Some(&*issues));
        let words: Vec<&str> = issues.iter().filter(|i| i.kind == IssueKind::Spelling).map(|i| &typed.text[i.start..i.end]).collect();
        assert_eq!(words, ["sentense"]);
        assert!(p.knows(&typed));
        // A paragraph in no language has no marks.
        let none = Para { text: "Qwzx blorft".into(), spans: vec![(0..11, ProofLang::Other)] };
        assert!(check_paragraph(&none.text, &none.spans).is_empty());
    }

    #[test]
    fn the_browsers_engine_marks_words_once_the_app_answered() {
        let _one = lock(&SERIAL);
        assert!(set_spelling(Some(Engine::Browser), None, None));
        let text = "A sentense with a mistaek";
        let spans = [(0..text.len(), ProofLang::En)];
        // Nothing is known: no marks yet, the paragraph waits, the words are wanted.
        let (issues, complete) = check_paragraph_with(text, &spans, false);
        assert!(issues.is_empty() && !complete, "{issues:?}");
        let wanted = router_command("proof.wanted", &serde_json::json!({})).unwrap().unwrap();
        let words: Vec<String> = wanted["words"].as_array().unwrap().iter().map(|w| w.as_str().unwrap().to_string()).collect();
        assert!(words.contains(&"sentense".to_string()) && words.contains(&"mistaek".to_string()), "{words:?}");
        assert!(!words.contains(&"A".to_string()), "single letters are right without asking");
        // The app's answers: only the browser's verdicts mark (craft-proof isn't asked).
        let verdicts: Vec<serde_json::Value> = words
            .iter()
            .map(|w| serde_json::json!({"word": w, "misspelled": w == "mistaek", "suggestions": if w == "mistaek" { vec!["mistake"] } else { vec![] }}))
            .collect();
        let at = answered();
        router_command("proof.verdicts", &serde_json::json!({"words": verdicts})).unwrap().unwrap();
        assert_ne!(answered(), at, "waiting paragraphs are asked again");
        let (issues, complete) = check_paragraph_with(text, &spans, false);
        let marked: Vec<&str> = issues.iter().map(|i| &text[i.start..i.end]).collect();
        assert_eq!((marked, complete), (vec!["mistaek"], true));
        assert_eq!(suggest("mistaek", ProofLang::En, 3), ["mistake"]);
        assert_eq!(checked_by(ProofLang::En), "browser");
        assert!(!grammar(), "the browser's checker has no grammar");
        // Key's dictionary still applies.
        learn("Mistaek").unwrap();
        assert!(check_paragraph_with(text, &spans, false).0.is_empty());
        forget("mistaek").unwrap();
        let v = router_command("proof.configure", &serde_json::json!({"engine": "builtin"})).unwrap().unwrap();
        assert_eq!(v["engine"], "builtin");
        assert!(router_command("proof.configure", &serde_json::json!({"engine": "hunspell"})).unwrap().is_err());
        assert_eq!(checked_by(ProofLang::En), "dictionary");
    }

    #[test]
    fn the_systems_engine_spells_english_too() {
        let _one = lock(&SERIAL);
        if system::system().filter(|s| s.spells(ProofLang::En)).is_none() {
            eprintln!("skipped: no system spell checker for English here");
            return;
        }
        set_spelling(Some(Engine::System), Some(true), None);
        assert!(replaces(ProofLang::En));
        let text = "A sentense with a mistaek";
        let issues = check_paragraph(text, &[(0..text.len(), ProofLang::En)]);
        let marked: Vec<&str> = issues.iter().filter(|i| i.kind == IssueKind::Spelling).map(|i| &text[i.start..i.end]).collect();
        assert_eq!(marked, ["sentense", "mistaek"], "{issues:?}");
        assert_eq!(checked_by(ProofLang::En), "system");
        assert!(suggest("mistaek", ProofLang::En, 5).iter().any(|s| s == "mistake"));
        set_spelling(Some(Engine::Builtin), None, None);
    }

    #[test]
    fn german_is_spelled_by_macos_where_craft_proof_has_no_dictionary() {
        let _one = lock(&SERIAL);
        let de = ProofLang::from_tag(Some("de-DE"));
        if system::system().filter(|s| s.spells(de)).is_none() {
            eprintln!("skipped: no system spell checker for German here");
            return;
        }
        let text = "Das ist ein Fehlr im Satz";
        let issues = check_paragraph(text, &[(0..text.len(), de)]);
        let words: Vec<&str> = issues.iter().filter(|i| i.kind == IssueKind::Spelling).map(|i| &text[i.start..i.end]).collect();
        assert_eq!(words, ["Fehlr"], "{issues:?}");
        assert!(suggest("Fehlr", de, 5).iter().any(|s| s == "Fehler"));
    }

    #[test]
    fn ignore_all_and_add_to_dictionary_apply_everywhere() {
        let _one = lock(&SERIAL);
        let g = generation();
        ignore("Keyword");
        assert_ne!(generation(), g, "proofing answers differently now");
        assert!(check_paragraph("Keyword is fine", &[(0..15, ProofLang::En)]).iter().all(|i| i.start != 0));
        assert_eq!(learn("Grumblewort").unwrap(), "Grumblewort");
        assert!(check_paragraph("the grumblewort grows", &[(0..21, ProofLang::En)]).iter().all(|i| i.kind != IssueKind::Spelling));
        assert!(learn("two words").is_err());
        assert!(!suggest("sentense", ProofLang::En, 5).is_empty());
    }

    #[test]
    fn add_to_dictionary_writes_keys_file_and_a_new_process_reads_it() {
        let _one = lock(&SERIAL);
        let dir = std::env::temp_dir().join(format!("key-office-dict-{}", std::process::id()));
        let file = dir.join("custom-dictionary.txt");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        // A word another process saved before this one started.
        std::fs::write(&file, "zorblax\n").unwrap();
        set_user_dictionary_file(Some(file.clone()));
        assert!(check_paragraph("a zorblax here", &[(0..14, ProofLang::En)]).iter().all(|i| i.kind != IssueKind::Spelling));
        assert_eq!(learn("Quibblewort").unwrap(), "Quibblewort");
        let saved = std::fs::read_to_string(&file).unwrap();
        assert!(saved.lines().any(|l| l == "quibblewort") && saved.lines().any(|l| l == "zorblax"), "{saved}");
        // `proof.dictionary` lists, adds and removes the same words.
        let v = command("proof.dictionary", &serde_json::json!({"remove": ["zorblax"]})).unwrap().unwrap();
        let words: Vec<&str> = v["words"].as_array().unwrap().iter().filter_map(|w| w.as_str()).collect();
        assert!(words.contains(&"quibblewort") && !words.contains(&"zorblax"), "{v}");
        assert!(!std::fs::read_to_string(&file).unwrap().contains("zorblax"));
        assert!(!check_paragraph("a zorblax here", &[(0..14, ProofLang::En)]).is_empty());
        forget("quibblewort").unwrap();
        set_user_dictionary_file(None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    static HOOKED: Mutex<Vec<String>> = Mutex::new(Vec::new());
    fn hook(w: &str) {
        lock(&HOOKED).push(w.to_string());
    }

    #[test]
    fn ignore_all_reaches_every_engines_list() {
        let _one = lock(&SERIAL);
        on_ignore(hook);
        on_ignore(hook);
        ignore("  Flumpish ");
        assert_eq!(*lock(&HOOKED), ["Flumpish"], "each hook once, with the trimmed word");
    }

    #[test]
    fn both_editors_list_the_same_languages_and_how_each_is_checked() {
        let _one = lock(&SERIAL);
        let v = command("proof.languages", &serde_json::json!({"also": ["kl-GL", "en-us"]})).unwrap().unwrap();
        let list = v["languages"].as_array().unwrap();
        assert_eq!(list.len(), LANGUAGES.len() + 1, "a document's own language is added once");
        let check = |tag: &str| list.iter().find(|l| l["tag"] == tag).map(|l| l["check"].as_str().unwrap().to_string()).unwrap();
        assert_eq!(check("en-US"), "dictionary");
        assert_eq!(check("en-GB"), "dictionary");
        assert!(["system", "none"].contains(&check("kl-GL").as_str()));
        assert!(command("proof.nothing", &serde_json::json!({})).is_none());
        // Every tag is one craft-proof reads.
        for t in LANGUAGES {
            assert!(craft_proof::lang::normalize_tag(t).is_some(), "{t}");
        }
    }
}
