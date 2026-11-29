//! macOS's own spell checker (`key-office-macspell`) for the languages craft-proof has no
//! dictionary for (German, Italian, Czech, and any other one macOS spells): English and the
//! languages of Key's Language packs stay craft-proof's. Every office engine shares it: the DOCX
//! back-end installs it as WordCraft's spelling provider, the PPTX back-end's proofing worker asks
//! it ([`super::check_paragraph`]).
//!
//! Callers that mustn't wait (layout) get what it knows: a word it hasn't seen is queued for a
//! worker thread, which asks the spell server a few dozen words of one language at a time and
//! keeps every answer, and [`answered`] counts its answers so the caller proofs again. Callers
//! that may wait (commands, the proofing worker) are answered at once. Suggestions are asked for
//! on demand and kept.
//!
//! `KEY_DOCX_SYSTEM_SPELLING=0` leaves it out. Elsewhere than macOS it is never started.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock, PoisonError};

use craft_proof::ProofLang;

/// Words sent to the spell server at once by the worker.
const BATCH: usize = 64;
/// Answers kept per language before they are forgotten (a hostile document's random words).
const MAX_KNOWN: usize = 200_000;
/// Times a word the spell server timed out on is asked about again before it is taken as right.
const TRIES: u8 = 3;

/// The installed checker, once [`install`] ran.
static SYSTEM: OnceLock<Arc<SystemSpelling>> = OnceLock::new();

/// macOS's spell checker, started on first use (on macOS, unless `KEY_DOCX_SYSTEM_SPELLING=0`).
pub fn system() -> Option<Arc<SystemSpelling>> {
    if !cfg!(target_os = "macos") || std::env::var("KEY_DOCX_SYSTEM_SPELLING").is_ok_and(|v| v == "0") {
        return None;
    }
    Some(SYSTEM.get_or_init(SystemSpelling::start).clone())
}

/// How many times the worker has had answers since the host started: when it changes, the
/// paragraphs that waited can be laid out again.
pub fn answered() -> u64 {
    SYSTEM.get().map_or(0, |s| s.answered.load(Ordering::Acquire))
}

/// Whether the worker has nothing queued or under way.
pub fn caught_up() -> bool {
    SYSTEM.get().is_none_or(|s| {
        let q = s.queue.lock().unwrap_or_else(PoisonError::into_inner);
        q.words.is_empty() && !q.busy
    })
}

/// What it has done, for tests and measurements.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Stats {
    /// Words asked about, by the language's tag (each word once: the rest are answered from memory).
    pub asked: HashMap<String, u64>,
    /// Words checked by the spell server, and the time it took.
    pub checked: u64,
    /// Words asked about again because the spell server timed out on them.
    pub retried: u64,
    pub check_time: std::time::Duration,
    /// Words still queued for the worker.
    pub queued: usize,
}

/// Its [`Stats`] (`None` when it isn't installed).
pub fn stats() -> Option<Stats> {
    let s = SYSTEM.get()?;
    let queued = s.queue.lock().unwrap_or_else(PoisonError::into_inner).words.len();
    let mut out = s.stats.lock().unwrap_or_else(PoisonError::into_inner).clone();
    out.queued = queued;
    Some(out)
}

/// Waits (at most `limit`) until the worker has nothing queued; whether it hasn't.
pub fn settle(limit: std::time::Duration) -> bool {
    let Some(s) = SYSTEM.get() else { return true };
    let until = std::time::Instant::now() + limit;
    let mut q = s.queue.lock().unwrap_or_else(PoisonError::into_inner);
    while !q.words.is_empty() || q.busy {
        let now = std::time::Instant::now();
        if now >= until {
            return false;
        }
        q = s.idle.wait_timeout(q, until - now).map(|(q, _)| q).unwrap_or_else(|e| e.into_inner().0);
    }
    true
}

#[derive(Default)]
struct Queue {
    /// Words to check, with how many times the spell server timed out on them.
    words: VecDeque<(ProofLang, String, u8)>,
    queued: HashSet<(ProofLang, String)>,
    /// The worker is checking a batch.
    busy: bool,
}

pub struct SystemSpelling {
    /// The languages the spell server spells (`de`, `pt_BR`…), once the worker asked.
    languages: OnceLock<Vec<String>>,
    /// The spell server's name for each language asked about (`None`: it doesn't spell it).
    names: Mutex<HashMap<ProofLang, Option<String>>>,
    /// Whether each word is misspelled, by language.
    known: Mutex<HashMap<ProofLang, HashMap<Box<str>, bool>>>,
    guesses: Mutex<HashMap<(ProofLang, String), Vec<String>>>,
    queue: Mutex<Queue>,
    work: Condvar,
    idle: Condvar,
    answered: AtomicU64,
    stats: Mutex<Stats>,
}

impl SystemSpelling {
    fn start() -> Arc<SystemSpelling> {
        let s = Arc::new(SystemSpelling {
            languages: OnceLock::new(),
            names: Mutex::default(),
            known: Mutex::default(),
            guesses: Mutex::default(),
            queue: Mutex::default(),
            work: Condvar::new(),
            idle: Condvar::new(),
            answered: AtomicU64::new(0),
            stats: Mutex::default(),
        });
        let worker = s.clone();
        let started = std::thread::Builder::new().name("key-office-spelling".into()).spawn(move || worker.run());
        if started.is_err() {
            // No worker: nothing is spelled rather than waiting for one.
            let _ = s.languages.set(Vec::new());
        }
        s
    }

    /// The worker: asks the spell server which languages it has (its first contact, ~40 ms, off
    /// the command thread), then checks queued words a batch of one language at a time.
    fn run(&self) {
        let langs = std::panic::catch_unwind(key_office_macspell::languages).unwrap_or_default();
        let _ = self.languages.set(langs);
        loop {
            let (lang, batch) = {
                let mut q = self.queue.lock().unwrap_or_else(PoisonError::into_inner);
                q.busy = false;
                self.idle.notify_all();
                while q.words.is_empty() {
                    q = self.work.wait(q).unwrap_or_else(PoisonError::into_inner);
                }
                let Some(lang) = q.words.front().map(|w| w.0) else { continue };
                let mut batch = Vec::with_capacity(BATCH);
                let mut rest = VecDeque::with_capacity(q.words.len());
                while let Some((l, w, tries)) = q.words.pop_front() {
                    if l == lang && batch.len() < BATCH {
                        q.queued.remove(&(l, w.clone()));
                        batch.push((w, tries));
                    } else {
                        rest.push_back((l, w, tries));
                    }
                }
                q.words = rest;
                q.busy = true;
                (lang, batch)
            };
            let refs: Vec<&str> = batch.iter().map(|w| w.0.as_str()).collect();
            if let Some(answers) = self.ask(lang, &refs) {
                // Words the server timed out on go to the back of the queue, a few times; then
                // they are taken as right.
                let mut again = Vec::new();
                let mut kept: (Vec<&str>, Vec<bool>) = (Vec::new(), Vec::new());
                for (a, (w, tries)) in answers.iter().zip(&batch) {
                    match a {
                        None if tries + 1 < TRIES => again.push((lang, w.clone(), tries + 1)),
                        a => {
                            kept.0.push(w);
                            kept.1.push(a.unwrap_or(false));
                        }
                    }
                }
                self.remember(lang, &kept.0, &kept.1);
                if !again.is_empty() {
                    let mut st = self.stats.lock().unwrap_or_else(PoisonError::into_inner);
                    st.retried += again.len() as u64;
                    drop(st);
                    let mut q = self.queue.lock().unwrap_or_else(PoisonError::into_inner);
                    for (l, w, t) in again {
                        if q.queued.insert((l, w.clone())) {
                            q.words.push_back((l, w, t));
                        }
                    }
                }
            }
            self.answered.fetch_add(1, Ordering::AcqRel);
        }
    }

    /// The spell server's answers for `words` (`None` when it doesn't spell `lang`; a word's
    /// `None`: the server timed out before it).
    fn ask(&self, lang: ProofLang, words: &[&str]) -> Option<Vec<Option<bool>>> {
        let name = self.name(lang)?;
        let t0 = std::time::Instant::now();
        let answers = std::panic::catch_unwind(|| key_office_macspell::misspelled(words, &name)).ok()?;
        let mut st = self.stats.lock().unwrap_or_else(PoisonError::into_inner);
        st.checked += words.len() as u64;
        st.check_time += t0.elapsed();
        Some(answers)
    }

    fn remember(&self, lang: ProofLang, words: &[&str], answers: &[bool]) {
        let mut known = self.known.lock().unwrap_or_else(PoisonError::into_inner);
        let map = known.entry(lang).or_default();
        if map.len() + words.len() > MAX_KNOWN {
            map.clear();
        }
        for (w, &m) in words.iter().zip(answers) {
            map.insert((*w).into(), m);
        }
    }

    /// The spell server's name for `lang`: its tag with the region (`pt_PT`), else the language
    /// alone (`de` for `de-ch` too), else its first regional one (`pt_BR` for `pt`).
    fn name(&self, lang: ProofLang) -> Option<String> {
        if let Some(n) = self.names.lock().unwrap_or_else(PoisonError::into_inner).get(&lang) {
            return n.clone();
        }
        let available = self.languages.wait();
        let tag = lang.tag().to_ascii_lowercase();
        let mut parts = tag.split('-');
        let primary = parts.next().unwrap_or("").to_string();
        let region = parts.find(|p| p.len() == 2 || (p.len() == 3 && p.bytes().all(|b| b.is_ascii_digit())));
        let find = |want: &str| available.iter().find(|a| a.eq_ignore_ascii_case(want)).cloned();
        let name = if primary.is_empty() || primary == "en" {
            None
        } else {
            region
                .and_then(|r| find(&format!("{primary}_{r}")))
                .or_else(|| find(&primary))
                .or_else(|| available.iter().find(|a| a.to_ascii_lowercase().starts_with(&format!("{primary}_"))).cloned())
        };
        self.names.lock().unwrap_or_else(PoisonError::into_inner).insert(lang, name.clone());
        name
    }
}

impl SystemSpelling {
    /// Whether it spells `lang` (waits for its first contact with the spell server).
    pub fn spells(&self, lang: ProofLang) -> bool {
        self.name(lang).is_some()
    }

    /// For each of `words` (in `lang`): `Some(true)` misspelled, `Some(false)` right, `None` not
    /// known yet. Without `wait` it doesn't block: it answers what it knows and checks the rest
    /// on its worker. With `wait` every word is answered.
    pub fn check(&self, lang: ProofLang, words: &[&str], wait: bool) -> Vec<Option<bool>> {
        let mut out: Vec<Option<bool>> = Vec::with_capacity(words.len());
        let mut missing: Vec<&str> = Vec::new();
        {
            let known = self.known.lock().unwrap_or_else(PoisonError::into_inner);
            let map = known.get(&lang);
            for w in words {
                let a = map.and_then(|m| m.get(*w)).copied();
                if a.is_none() {
                    missing.push(w);
                }
                out.push(a);
            }
        }
        if missing.is_empty() {
            return out;
        }
        missing.sort_unstable();
        missing.dedup();
        *self.stats.lock().unwrap_or_else(PoisonError::into_inner).asked.entry(lang.tag().into_owned()).or_default() += missing.len() as u64;
        if wait {
            let Some(mut answers) = self.ask(lang, &missing) else { return words.iter().map(|_| Some(false)).collect() };
            // Words the server timed out on are asked once more, then taken as right.
            let again: Vec<&str> = missing.iter().zip(&answers).filter(|(_, a)| a.is_none()).map(|(w, _)| *w).collect();
            if !again.is_empty() {
                let second = self.ask(lang, &again).unwrap_or_default();
                let mut second = second.into_iter();
                for a in answers.iter_mut().filter(|a| a.is_none()) {
                    *a = second.next().flatten();
                }
            }
            let answers: Vec<bool> = answers.into_iter().map(|a| a.unwrap_or(false)).collect();
            self.remember(lang, &missing, &answers);
            for (o, w) in out.iter_mut().zip(words) {
                if o.is_none() {
                    *o = missing.binary_search(w).ok().and_then(|i| answers.get(i).copied());
                }
            }
            return out;
        }
        let mut q = self.queue.lock().unwrap_or_else(PoisonError::into_inner);
        for w in missing {
            if q.queued.insert((lang, w.to_string())) {
                q.words.push_back((lang, w.to_string(), 0));
            }
        }
        self.work.notify_one();
        out
    }

    /// Its guesses for a misspelled word, best first, at most `max` (may block).
    pub fn suggest(&self, lang: ProofLang, word: &str, max: usize) -> Vec<String> {
        let key = (lang, word.to_string());
        if let Some(g) = self.guesses.lock().unwrap_or_else(PoisonError::into_inner).get(&key) {
            return g.iter().take(max).cloned().collect();
        }
        let Some(name) = self.name(lang) else { return Vec::new() };
        let g = std::panic::catch_unwind(|| key_office_macspell::guesses(word, &name)).unwrap_or_default();
        let mut cache = self.guesses.lock().unwrap_or_else(PoisonError::into_inner);
        if cache.len() >= 4096 {
            cache.clear();
        }
        cache.insert(key, g.clone());
        g.into_iter().take(max).collect()
    }
}
