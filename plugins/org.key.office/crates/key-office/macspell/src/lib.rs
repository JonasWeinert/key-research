//! macOS's own spell checker (`NSSpellChecker`, the one TextEdit and Pages use) for
//! Key's office host: which languages it spells, which of a list of words it finds misspelled, and
//! its guesses for one. Every call goes through one lock (AppKit doesn't promise the shared
//! checker is thread-safe) inside its own autorelease pool, so worker threads can call it. On
//! other systems it spells nothing.
#![deny(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

/// Most words, and UTF-16 units, sent to the spell server in one string: bigger strings made it
/// time out ("NSSpellServer dataFromCheckingString timed out") and answer nothing.
const MAX_WORDS: usize = 64;
const MAX_UNITS: usize = 2048;

/// A call that finds nothing more but took this long timed out on the server (which then answers
/// "no misspelling"); a call takes a few milliseconds.
const TIMED_OUT: std::time::Duration = std::time::Duration::from_millis(400);

/// Calls still to be taken as timed out ([`simulate_timeouts`]).
static SIMULATED: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// Tests: the next `n` calls to the spell server answer as if they had timed out.
#[doc(hidden)]
pub fn simulate_timeouts(n: usize) {
    SIMULATED.store(n, std::sync::atomic::Ordering::SeqCst);
}

/// Whether a call is to be taken as timed out ([`simulate_timeouts`]).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn simulated_timeout() -> bool {
    use std::sync::atomic::Ordering::SeqCst;
    let mut n = SIMULATED.load(SeqCst);
    while n > 0 {
        match SIMULATED.compare_exchange_weak(n, n - 1, SeqCst, SeqCst) {
            Ok(_) => return true,
            Err(now) => n = now,
        }
    }
    false
}

/// The languages it spells, as it names them (`de`, `it`, `cs`, `pt_BR`, `en_GB`…).
pub fn languages() -> Vec<String> {
    imp::languages()
}

/// For each of `words`, whether it is misspelled in `language` (one of [`languages`]), or `None`
/// when the spell server timed out before it got to the word (ask again). Words are checked a few
/// dozen at a time, one string each, so it costs a call to the spell server per misspelling and
/// per string, not per word.
pub fn misspelled(words: &[&str], language: &str) -> Vec<Option<bool>> {
    let mut out = Vec::with_capacity(words.len());
    let mut start = 0;
    while start < words.len() {
        let mut end = start;
        let mut units = 0;
        while end < words.len() && end - start < MAX_WORDS {
            let n = words.get(end).map_or(0, |w| w.encode_utf16().count() + 1);
            if end > start && units + n > MAX_UNITS {
                break;
            }
            units += n;
            end += 1;
        }
        out.extend(imp::misspelled(words.get(start..end).unwrap_or_default(), language));
        start = end;
    }
    out
}

/// Its guesses for a misspelled word in `language`, best first.
pub fn guesses(word: &str, language: &str) -> Vec<String> {
    imp::guesses(word, language)
}

/// The text replacements set in System Settings › Keyboard (`omw` → "On my way!"), as
/// `(replace, with)` pairs sorted by what they replace.
pub fn replacements() -> Vec<(String, String)> {
    let mut out = imp::replacements();
    out.sort();
    out
}

/// Where each of `words` lies, in UTF-16 units, in the words joined with line breaks, and that
/// string: the spell server's ranges are found again in it.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn joined(words: &[&str]) -> (String, Vec<(usize, usize)>) {
    let mut text = String::new();
    let mut spans = Vec::with_capacity(words.len());
    let mut at = 0;
    for w in words {
        if !text.is_empty() {
            text.push('\n');
            at += 1;
        }
        let n = w.encode_utf16().count();
        spans.push((at, at + n));
        text.push_str(w);
        at += n;
    }
    (text, spans)
}

#[cfg(target_os = "macos")]
mod imp {
    use std::sync::{Mutex, PoisonError};

    use objc2::rc::autoreleasepool;
    use objc2_app_kit::NSSpellChecker;
    use objc2_foundation::{NSRange, NSString};

    /// Held around every use of the shared checker.
    static CHECKER: Mutex<()> = Mutex::new(());

    pub(super) fn languages() -> Vec<String> {
        let _held = CHECKER.lock().unwrap_or_else(PoisonError::into_inner);
        autoreleasepool(|_| NSSpellChecker::sharedSpellChecker().availableLanguages().to_vec().iter().map(|l| l.to_string()).collect())
    }

    pub(super) fn misspelled(words: &[&str], language: &str) -> Vec<Option<bool>> {
        let (text, spans) = super::joined(words);
        let mut out = vec![Some(false); words.len()];
        let _held = CHECKER.lock().unwrap_or_else(PoisonError::into_inner);
        autoreleasepool(|_| {
            let checker = NSSpellChecker::sharedSpellChecker();
            let string = NSString::from_str(&text);
            let lang = NSString::from_str(language);
            let len = string.length();
            let mut from = 0usize;
            // At most one call per word and one more.
            for _ in 0..=words.len() {
                if from >= len {
                    break;
                }
                let t0 = std::time::Instant::now();
                let found = check(&checker, &string, from, &lang);
                let done = found.location >= len || found.length == 0 || found.location < from;
                if super::simulated_timeout() || (done && t0.elapsed() >= super::TIMED_OUT) {
                    // Timed out: the words from `from` on are unanswered.
                    for (o, &(_, e)) in out.iter_mut().zip(&spans) {
                        if e > from {
                            *o = None;
                        }
                    }
                    break;
                }
                if done {
                    break;
                }
                let (a, b) = (found.location, found.location + found.length);
                for (i, &(s, e)) in spans.iter().enumerate() {
                    if s < b
                        && a < e
                        && let Some(o) = out.get_mut(i)
                    {
                        *o = Some(true);
                    }
                }
                from = b;
            }
        });
        out
    }

    /// The first misspelling at or after `from` (UTF-16 units), not wrapping around.
    #[allow(unsafe_code)]
    fn check(checker: &NSSpellChecker, string: &NSString, from: usize, lang: &NSString) -> NSRange {
        let from = isize::try_from(from).unwrap_or(isize::MAX);
        // SAFETY: `wordCount` may be null (AppKit then doesn't count); every other argument is a
        // live object or a plain value.
        unsafe {
            checker.checkSpellingOfString_startingAt_language_wrap_inSpellDocumentWithTag_wordCount(
                string,
                from,
                Some(lang),
                false,
                0,
                std::ptr::null_mut(),
            )
        }
    }

    pub(super) fn guesses(word: &str, language: &str) -> Vec<String> {
        let _held = CHECKER.lock().unwrap_or_else(PoisonError::into_inner);
        autoreleasepool(|_| {
            let checker = NSSpellChecker::sharedSpellChecker();
            let string = NSString::from_str(word);
            let lang = NSString::from_str(language);
            let range = NSRange::new(0, string.length());
            checker
                .guessesForWordRange_inString_language_inSpellDocumentWithTag(range, &string, Some(&lang), 0)
                .map(|list| list.to_vec().iter().map(|g| g.to_string()).collect())
                .unwrap_or_default()
        })
    }

    pub(super) fn replacements() -> Vec<(String, String)> {
        let _held = CHECKER.lock().unwrap_or_else(PoisonError::into_inner);
        autoreleasepool(|_| {
            let (keys, values) = NSSpellChecker::sharedSpellChecker().userReplacementsDictionary().to_vecs();
            keys.iter().zip(values.iter()).map(|(k, v)| (k.to_string(), v.to_string())).collect()
        })
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    pub(super) fn replacements() -> Vec<(String, String)> {
        Vec::new()
    }
    pub(super) fn languages() -> Vec<String> {
        Vec::new()
    }
    pub(super) fn misspelled(words: &[&str], _: &str) -> Vec<Option<bool>> {
        vec![Some(false); words.len()]
    }
    pub(super) fn guesses(_: &str, _: &str) -> Vec<String> {
        Vec::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn joined_words_know_their_utf16_ranges() {
        let (text, spans) = joined(&["dům", "😀a", "b"]);
        assert_eq!(text, "dům\n😀a\nb");
        assert_eq!(spans, vec![(0, 3), (4, 7), (8, 9)]);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn it_spells_german_italian_and_czech() {
        let langs = languages();
        for l in ["de", "it", "cs"] {
            assert!(langs.iter().any(|x| x == l), "{l} in {langs:?}");
        }
        assert_eq!(misspelled(&["Haus", "Fehlerr", "Straße", "Wasserr"], "de"), [false, true, false, true].map(Some));
        assert_eq!(misspelled(&["casa", "bellisima", "perché"], "it"), [false, true, false].map(Some));
        assert_eq!(misspelled(&["dům", "dúm", "pes"], "cs"), [false, true, false].map(Some));
        // A call that times out leaves the words from where it was on unanswered.
        simulate_timeouts(1);
        assert_eq!(misspelled(&["Fehlerr", "Haus", "Wasserr"], "de"), [None, None, None]);
        assert_eq!(misspelled(&["Fehlerr", "Haus", "Wasserr"], "de"), [Some(true), Some(false), Some(true)]);
        assert!(guesses("dúm", "cs").iter().any(|g| g == "dům"));
        // More words than one string takes.
        let many: Vec<String> = (0..150).map(|i| if i % 50 == 7 { "Fehlerr".into() } else { "Haus".into() }).collect();
        let refs: Vec<&str> = many.iter().map(String::as_str).collect();
        let found = misspelled(&refs, "de");
        assert_eq!(found.iter().filter(|m| **m == Some(true)).count(), 3);
        assert!([7, 57, 107].iter().all(|&i| found[i] == Some(true)));
    }
}
