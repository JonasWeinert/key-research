//! macOS's own spell checker as WordCraft's spelling provider (`wordcraft_layout::spelling`): it
//! spells the languages Key ships no dictionary for (German, Italian, Czech, and any other one
//! macOS spells and craft-proof has no dictionary for); English and the languages of Key's
//! Language packs stay craft-proof's. The checker itself is the office kit's
//! ([`key_office_kit::proof::system`]), shared with the PPTX back-end.
//!
//! Layout never waits for it. A word it hasn't seen is queued for its worker thread; the host's
//! idle tick then lays out again just the paragraphs that waited ([`answered`],
//! `Session::refresh_proofing`). Commands (F7, the issues list) ask for the words they need at
//! once. Suggestions are asked for on demand and kept.
//!
//! `KEY_DOCX_SYSTEM_SPELLING=0` leaves it out. Elsewhere than macOS it is never installed.

use std::sync::Arc;

pub use key_office_kit::proof::system::{Stats, answered, caught_up, settle, stats};
use key_office_kit::proof::system::{SystemSpelling, system};
use wordcraft_engine::proof::ProofLang;
use wordcraft_layout::spelling::SpellingProvider;

/// The kit's checker behind WordCraft's provider seam.
struct Provider(Arc<SystemSpelling>);

impl SpellingProvider for Provider {
    fn spells(&self, lang: ProofLang) -> bool {
        self.0.spells(lang)
    }
    fn check(&self, lang: ProofLang, words: &[&str], wait: bool) -> Vec<Option<bool>> {
        self.0.check(lang, words, wait)
    }
    fn suggest(&self, lang: ProofLang, word: &str, max: usize) -> Vec<String> {
        self.0.suggest(lang, word, max)
    }
}

/// Installs macOS's spell checker as the spelling provider (once; on macOS, unless
/// `KEY_DOCX_SYSTEM_SPELLING=0`). Whether it is installed.
pub fn install() -> bool {
    let Some(s) = system() else { return false };
    wordcraft_layout::spelling::set_provider(Some(Arc::new(Provider(s))));
    true
}
