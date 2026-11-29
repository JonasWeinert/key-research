//! Proofing the office engines share: craft-proof (English from the embedded Language data, the
//! languages of Key's Language packs, `KEY_DOCX_LANGUAGE_PACKS`) plus macOS's own spell checker
//! for the languages craft-proof has no dictionary for ([`system`]), with one user dictionary and
//! one Ignore All list for every document.
//!
//! An engine that draws the marks itself (the DOCX back-end, in WordCraft's layout) installs
//! [`system`] as its provider. An engine whose marks the UI draws (the PPTX back-end) asks the
//! [`Proofer`]: a paragraph's issues come from its cache, or the paragraph is queued for the
//! proofing worker and the engine asks again once [`Proofer::answered`] moves. Typing never waits
//! for a dictionary or the spell server.

pub mod system;

use std::collections::{HashMap, HashSet, VecDeque};
use std::hash::{Hash, Hasher};
use std::ops::Range;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock, PoisonError};

pub use craft_proof::{Issue, IssueKind, ProofLang};

/// Paragraphs whose issues are kept before the oldest are forgotten.
const MAX_CACHED: usize = 50_000;

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Tells craft-proof where Key's Language packs are (once per process; every engine calls it).
pub fn configure(settings: &crate::Settings) {
    static DONE: OnceLock<()> = OnceLock::new();
    DONE.get_or_init(|| {
        if let Some(packs) = settings.language_packs.clone() {
            craft_proof::packs::set_packs_dir(Some(packs));
        }
    });
}

/// Words Ignore All took this session in the languages [`system`] spells (craft-proof keeps its
/// own), and how often that list changed.
fn ignored() -> &'static Mutex<HashSet<String>> {
    static I: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    I.get_or_init(Mutex::default)
}
static IGNORE_GENERATION: AtomicU64 = AtomicU64::new(0);

/// A number that changes whenever proofing would answer differently: a word added to the user
/// dictionary or ignored, the dictionaries or Language packs changed.
pub fn generation() -> u64 {
    craft_proof::dictionary_generation().wrapping_add(IGNORE_GENERATION.load(Ordering::Relaxed) << 32)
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
        lock(ignored()).insert(k);
    }
    IGNORE_GENERATION.fetch_add(1, Ordering::Relaxed);
}

/// Add to Dictionary: Key's user dictionary, which every language and document reads.
pub fn learn(word: &str) -> Result<String, String> {
    let w = word.trim();
    if craft_proof::custom_word(w).is_none() {
        return Err(format!("{w:?} isn't a single word of at most {} characters", craft_proof::MAX_CUSTOM_WORD_CHARS));
    }
    craft_proof::add_word(w);
    Ok(w.to_string())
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
/// [`ProofLang::Other`] isn't checked: no-proof runs, fields): craft-proof's spelling and grammar,
/// and [`system`]'s spelling for the languages it covers. Waits for the spell server; call it off
/// the command thread ([`Proofer`]) or for an explicit check.
pub fn check_paragraph(text: &str, spans: &[(Range<usize>, ProofLang)]) -> Vec<Issue> {
    let mut out = craft_proof::check_text_with(text, spans, &craft_proof::Options::default(), true, false);
    if let Some(sys) = system::system() {
        let lang_at = |i: usize| spans.iter().find(|(r, _)| r.contains(&i)).map_or(ProofLang::En, |s| s.1);
        let mut asked: Vec<(ProofLang, Vec<(usize, usize)>)> = Vec::new();
        let user = user_words();
        let ignored = lock(ignored()).clone();
        for (a, b) in craft_proof::words(text) {
            let lang = lang_at(a);
            let Some(word) = text.get(a..b) else { continue };
            if !system_covers(&sys, lang) || accepted(text, a, b, word) {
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
        for (lang, spans) in asked {
            let words: Vec<&str> = spans.iter().filter_map(|&(a, b)| text.get(a..b)).collect();
            for (&(a, b), bad) in spans.iter().zip(sys.check(lang, &words, true)) {
                if bad == Some(true) {
                    out.push(Issue { start: a, end: b, kind: IssueKind::Spelling, message: message(lang).into(), suggestions: Vec::new(), lang });
                }
            }
        }
    }
    out.sort_by_key(|i| (i.start, i.end));
    out
}

/// Suggestions for a word misspelled in `lang`, best first: macOS's for the languages it spells
/// for craft-proof, else craft-proof's. May block.
pub fn suggest(word: &str, lang: ProofLang, max: usize) -> Vec<String> {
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
    /// Issues by paragraph key, with the [`generation`] they were found at.
    done: HashMap<u64, (u64, Arc<Vec<Issue>>)>,
    order: VecDeque<u64>,
    queue: VecDeque<(u64, Para)>,
    queued: HashSet<u64>,
    busy: bool,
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
            let issues = std::panic::catch_unwind(|| check_paragraph(&para.text, &para.spans)).unwrap_or_default();
            let mut s = lock(&self.state);
            if s.done.insert(key, (g, Arc::new(issues))).is_none() {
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
        if found.as_ref().is_none_or(|(at, _)| *at != g) && s.queued.insert(key) {
            s.queue.push_back((key, para.clone()));
            self.work.notify_one();
        }
        found.map(|(_, i)| i)
    }

    /// Whether `para`'s issues are up to date.
    pub fn knows(&self, para: &Para) -> bool {
        let g = generation();
        lock(&self.state).done.get(&para.key()).is_some_and(|(at, _)| *at == g)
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
}
