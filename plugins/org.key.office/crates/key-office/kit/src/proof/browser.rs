//! The browser's spell checker (Chromium's, in Key's Electron app) for text the office editors
//! draw themselves: the host can't ask it, so it keeps the browser's answers ("verdicts") and the
//! words it still wants answered. Key's main process takes the wanted words
//! (`proof.wanted`, after a `proof.wanted` event says there are some), checks them with
//! `webFrame.isWordMisspelled` in a hidden page and gives the answers back (`proof.verdicts`, with
//! the misspelled words' suggestions from `webFrame.getWordSuggestions`).
//!
//! Callers that mustn't wait (layout, the proofing worker) get what is known and the rest is
//! wanted; [`answered`](BrowserSpelling::answered) moves with every batch of answers, so they ask
//! again. Callers that may wait (F7, the issues list) wait a moment for the answers and take a
//! word nobody answered as right. Words are wanted in the order they were first asked about:
//! layout asks in document order and the deck's worker about the slide on screen, so what is
//! shown is answered first.
//!
//! The browser's checker doesn't take a language per word (on macOS it is `NSSpellChecker` in
//! its automatic-language mode, and Electron ignores `setSpellCheckerLanguages` there): answers
//! are kept per word, for every language.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Condvar, Mutex, OnceLock, PoisonError};
use std::time::{Duration, Instant};

/// Answers kept before the oldest are forgotten (a hostile document's random words).
const MAX_KNOWN: usize = 200_000;
/// Words handed out at once, at most.
pub const MAX_TAKE: usize = 2000;
/// A word handed out and not answered after this long is wanted again.
const RETRY_AFTER: Duration = Duration::from_secs(15);
/// How long a caller that may wait waits for the answers.
const WAIT: Duration = Duration::from_secs(3);
/// Suggestions kept per word.
pub const MAX_SUGGESTIONS: usize = 8;

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// An answer: whether the word is misspelled, and the browser's suggestions for it.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Verdict {
    pub misspelled: bool,
    pub suggestions: Vec<String>,
}

#[derive(Default)]
struct Wanted {
    queue: VecDeque<Box<str>>,
    queued: HashSet<Box<str>>,
    /// Handed out, waiting for answers, with when.
    out: HashMap<Box<str>, Instant>,
    /// The app was told there are words (it asks until it gets none).
    told: bool,
}

pub struct BrowserSpelling {
    known: Mutex<HashMap<Box<str>, Verdict>>,
    wanted: Mutex<Wanted>,
    came: Condvar,
    answered: AtomicU64,
}

/// Whether the app said it answers (a `proof.configure` with the browser's engine).
static LISTENING: AtomicBool = AtomicBool::new(false);

/// The process's browser checker.
pub fn browser() -> &'static BrowserSpelling {
    static B: OnceLock<BrowserSpelling> = OnceLock::new();
    B.get_or_init(|| BrowserSpelling { known: Mutex::default(), wanted: Mutex::default(), came: Condvar::new(), answered: AtomicU64::new(0) })
}

/// Whether the app answers (otherwise a wait is not waited).
pub fn set_listening(on: bool) {
    LISTENING.store(on, Ordering::Release);
}

impl BrowserSpelling {
    /// For each of `words`: `Some(true)` misspelled, `Some(false)` right, `None` not known yet
    /// (now wanted). With `wait`, waits a moment for the answers; a word still unanswered is
    /// right.
    pub fn check(&self, words: &[&str], wait: bool) -> Vec<Option<bool>> {
        let mut out = self.known_of(words);
        if out.iter().all(Option::is_some) {
            return out;
        }
        self.want(words.iter().zip(&out).filter(|(_, a)| a.is_none()).map(|(w, _)| *w));
        if !wait {
            return out;
        }
        if LISTENING.load(Ordering::Acquire) {
            let until = Instant::now() + WAIT;
            let mut known = lock(&self.known);
            loop {
                if words.iter().all(|w| known.contains_key(*w)) {
                    break;
                }
                let now = Instant::now();
                if now >= until {
                    break;
                }
                known = self.came.wait_timeout(known, until - now).map(|(k, _)| k).unwrap_or_else(|e| e.into_inner().0);
            }
        }
        let known = lock(&self.known);
        for (o, w) in out.iter_mut().zip(words) {
            if o.is_none() {
                *o = Some(known.get(*w).is_some_and(|v| v.misspelled));
            }
        }
        out
    }

    fn known_of(&self, words: &[&str]) -> Vec<Option<bool>> {
        let known = lock(&self.known);
        words.iter().map(|w| known.get(*w).map(|v| v.misspelled)).collect()
    }

    fn want<'a>(&self, words: impl Iterator<Item = &'a str>) {
        let mut w = lock(&self.wanted);
        let mut added = false;
        for word in words {
            if w.queued.contains(word) || w.out.contains_key(word) {
                continue;
            }
            let k: Box<str> = word.into();
            w.queued.insert(k.clone());
            w.queue.push_back(k);
            added = true;
        }
        if added && !w.told {
            w.told = true;
            drop(w);
            super::emit(&serde_json::json!({"event": "proof.wanted"}));
        }
    }

    /// The browser's suggestions for a word it answered about (none for a word it hasn't).
    pub fn suggest(&self, word: &str, max: usize) -> Vec<String> {
        lock(&self.known).get(word).map(|v| v.suggestions.iter().take(max).cloned().collect()).unwrap_or_default()
    }

    /// Up to `max` wanted words, first asked first; words handed out long ago and still
    /// unanswered come again. None left: the next wanted word tells the app again.
    pub fn take(&self, max: usize) -> Vec<String> {
        let mut w = lock(&self.wanted);
        let now = Instant::now();
        let stale: Vec<Box<str>> = w.out.iter().filter(|(_, at)| now.duration_since(**at) >= RETRY_AFTER).map(|(k, _)| k.clone()).collect();
        for k in stale {
            w.out.remove(&k);
            if w.queued.insert(k.clone()) {
                w.queue.push_front(k);
            }
        }
        let mut out = Vec::new();
        while out.len() < max.min(MAX_TAKE) {
            let Some(k) = w.queue.pop_front() else { break };
            w.queued.remove(&k);
            out.push(k.to_string());
            w.out.insert(k, now);
        }
        if out.is_empty() {
            w.told = false;
        }
        out
    }

    /// The browser's answers: kept, and callers asked again ([`Self::answered`]).
    pub fn answer(&self, verdicts: Vec<(String, Verdict)>) {
        if verdicts.is_empty() {
            return;
        }
        {
            let mut known = lock(&self.known);
            if known.len() + verdicts.len() > MAX_KNOWN {
                known.clear();
            }
            let mut w = lock(&self.wanted);
            for (word, mut v) in verdicts {
                v.suggestions.truncate(MAX_SUGGESTIONS);
                let k: Box<str> = word.into();
                w.out.remove(&k);
                if w.queued.remove(&k) {
                    w.queue.retain(|q| *q != k);
                }
                known.insert(k, v);
            }
        }
        self.answered.fetch_add(1, Ordering::AcqRel);
        self.came.notify_all();
    }

    /// Forgets every answer (the browser's dictionary or languages changed): words are wanted
    /// again as they are asked about.
    pub fn forget(&self) {
        lock(&self.known).clear();
        let mut w = lock(&self.wanted);
        w.out.clear();
        drop(w);
        self.answered.fetch_add(1, Ordering::AcqRel);
    }

    /// Counts the batches of answers: when it moves, ask again.
    pub fn answered(&self) -> u64 {
        self.answered.load(Ordering::Acquire)
    }

    /// Whether no word waits to be handed out or answered.
    pub fn caught_up(&self) -> bool {
        let w = lock(&self.wanted);
        w.queue.is_empty() && w.out.is_empty()
    }

    /// Words wanted and not yet handed out.
    pub fn queued(&self) -> usize {
        lock(&self.wanted).queue.len()
    }
}

/// Parses `proof.verdicts {words: [{word, misspelled, suggestions?}]}`.
pub fn parse_verdicts(a: &serde_json::Value) -> Vec<(String, Verdict)> {
    a.get("words")
        .and_then(serde_json::Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(|v| {
                    let word = v.get("word")?.as_str()?.to_string();
                    let misspelled = v.get("misspelled").and_then(serde_json::Value::as_bool).unwrap_or(false);
                    let suggestions = v
                        .get("suggestions")
                        .and_then(serde_json::Value::as_array)
                        .map(|s| s.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
                        .unwrap_or_default();
                    Some((word, Verdict { misspelled, suggestions }))
                })
                .collect()
        })
        .unwrap_or_default()
}

/// A checker of its own, for tests (the process's is shared).
#[cfg(test)]
pub(crate) fn fresh() -> BrowserSpelling {
    BrowserSpelling { known: Mutex::default(), wanted: Mutex::default(), came: Condvar::new(), answered: AtomicU64::new(0) }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn unknown_words_are_wanted_once_in_order_and_answers_are_kept() {
        let b = fresh();
        assert_eq!(b.check(&["recieve", "the", "recieve"], false), [None, None, None]);
        assert_eq!(b.check(&["teh"], false), [None]);
        // Each word once, first asked first.
        assert_eq!(b.take(10), ["recieve", "the", "teh"]);
        // Handed out: not handed out again while its answer is coming.
        assert_eq!(b.check(&["recieve"], false), [None]);
        assert!(b.take(10).is_empty() && !b.caught_up());
        let g = b.answered();
        b.answer(vec![
            ("recieve".into(), Verdict { misspelled: true, suggestions: vec!["receive".into(), "relieve".into()] }),
            ("the".into(), Verdict::default()),
        ]);
        assert_ne!(b.answered(), g, "callers ask again");
        assert_eq!(b.check(&["recieve", "the", "teh"], false), [Some(true), Some(false), None]);
        assert_eq!(b.suggest("recieve", 1), ["receive"]);
        assert!(b.suggest("the", 5).is_empty());
        b.answer(vec![("teh".into(), Verdict { misspelled: true, suggestions: Vec::new() })]);
        assert!(b.caught_up());
        // A caller that may wait takes a word nobody answers as right (nobody listens here).
        assert_eq!(b.check(&["zorblax"], true), [Some(false)]);
        b.forget();
        assert_eq!(b.check(&["recieve"], false), [None]);
    }

    #[test]
    fn verdicts_parse_from_the_app() {
        let v = parse_verdicts(
            &serde_json::json!({"words": [{"word": "recieve", "misspelled": true, "suggestions": ["receive"]}, {"word": "the", "misspelled": false}, {"nope": 1}]}),
        );
        assert_eq!(v.len(), 2);
        assert_eq!(v[0], ("recieve".into(), Verdict { misspelled: true, suggestions: vec!["receive".into()] }));
        assert!(!v[1].1.misspelled);
    }
}
