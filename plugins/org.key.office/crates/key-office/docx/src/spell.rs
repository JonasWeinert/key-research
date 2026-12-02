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
//!
//! When Key chooses the checker (`proof.configure`, `KEY_OFFICE_SPELLING`), the provider spells
//! every language with it in place of craft-proof ([`SpellingProvider::replaces`]): the
//! browser's (its answers come from Key's app, so layout marks a word once they have) or macOS's.
//! Key's app-wide Check spelling as you type and grammar options are given to every session.
//!
//! What the DOCX and PPTX editors share is the kit's ([`key_office_kit::proof`]): every session
//! saves Add to Dictionary to Key's one user dictionary file ([`prepare`]); Ignore All here reaches
//! the kit's list and the kit's reaches WordCraft's ([`install`], [`host_command`]); a word added or
//! ignored in another document (a deck, another window) lays the documents out again
//! ([`refresh_dictionary`]); `proof.languages` and `proof.dictionary` are the kit's commands.

use std::sync::Arc;

use wordcraft_engine::proof::ProofLang;
use wordcraft_layout::spelling::SpellingProvider;

/// The kit's chosen checker behind WordCraft's provider seam: the browser's or macOS's for every
/// language ([`key_office_kit::proof::replaces`]), or macOS's for the languages craft-proof has no
/// dictionary for.
struct Provider;

impl SpellingProvider for Provider {
    fn spells(&self, lang: ProofLang) -> bool {
        key_office_kit::proof::provider_spells(lang)
    }
    fn check(&self, lang: ProofLang, words: &[&str], wait: bool) -> Vec<Option<bool>> {
        key_office_kit::proof::provider_check(lang, words, wait)
    }
    fn suggest(&self, lang: ProofLang, word: &str, max: usize) -> Vec<String> {
        key_office_kit::proof::provider_suggest(lang, word, max)
    }
    fn replaces(&self, lang: ProofLang) -> bool {
        key_office_kit::proof::replaces(lang)
    }
}

/// The checker's answers so far: when they move, paragraphs that waited are proofed again.
pub fn answered() -> u64 {
    key_office_kit::proof::answered()
}

/// Whether no checker has words queued or under way.
pub fn caught_up() -> bool {
    key_office_kit::proof::caught_up()
}

pub use key_office_kit::proof::system::{Stats, settle, stats};

/// WordCraft's provider for the engine Key chose (none: craft-proof alone, when macOS's checker
/// is off and Key chose nothing). Installed again when the engine changes, which clears what
/// WordCraft keeps about which languages it covers.
fn provide() {
    let on = key_office_kit::proof::engine() != key_office_kit::proof::Engine::Builtin || key_office_kit::proof::system::system().is_some();
    wordcraft_layout::spelling::set_provider(on.then(|| Arc::new(Provider) as Arc<dyn SpellingProvider>));
}

/// Joins WordCraft's Ignore All list to the kit's, and installs the chosen spell checker as the
/// spelling provider. Whether one is installed.
pub fn install() -> bool {
    key_office_kit::proof::on_ignore(wordcraft_layout::spelling::ignore_word);
    key_office_kit::proof::on_engine(provide);
    provide();
    key_office_kit::proof::engine() != key_office_kit::proof::Engine::Builtin || key_office_kit::proof::system::system().is_some()
}

/// Key's app-wide proofing options now: check spelling as you type, mark grammar.
pub fn options() -> (bool, bool) {
    (key_office_kit::proof::check_as_you_type(), key_office_kit::proof::grammar())
}

/// Key's app-wide proofing options in a session: Check spelling as you type and Mark grammar
/// errors (off with the browser's checker, which has no grammar).
fn apply_options(s: &mut wordcraft_engine::Session) {
    let (check, grammar) = options();
    let _ = s.run("file.options", &serde_json::json!({"checkSpelling": check, "markGrammar": grammar}));
}

/// A new session saves Add to Dictionary (and File › Options' custom dictionary, by default) to
/// Key's user dictionary file, the one the PPTX back-end writes.
pub fn prepare(s: &mut wordcraft_engine::Session) {
    if let Some(file) = key_office_kit::proof::user_dictionary_file() {
        if s.user_dict_path.is_none() {
            s.user_dict_path = Some(file.clone());
        }
        s.default_user_dict_path = Some(file);
    }
    if key_office_kit::proof::engine() != key_office_kit::proof::Engine::Builtin {
        apply_options(s);
    }
}

/// The engine commands that change what proofing answers; they lay their own document out again.
const DICTIONARY_COMMANDS: &[&str] = &["review.addToDictionary", "review.ignoreAll", "file.options"];

/// `cmd.run` of the proofing commands the kit shares: Ignore All goes to the kit's list too (the
/// PPTX back-end's checker reads it). `None`: the engine's own.
pub fn host_command(e: &mut crate::doc::DocEntry, id: &str, params: &serde_json::Value) -> Result<Option<serde_json::Value>, String> {
    if !DICTIONARY_COMMANDS.contains(&id) {
        return Ok(None);
    }
    let v = e.s.run(id, params).map_err(|e| e.to_string())?;
    if id == "review.ignoreAll"
        && let Some(w) = v.get("ignored").and_then(serde_json::Value::as_str)
    {
        key_office_kit::proof::ignore(w);
    }
    if id == "review.addToDictionary"
        && let Some(w) = v.get("added").and_then(serde_json::Value::as_str)
    {
        key_office_kit::proof::learned_elsewhere(w);
    }
    e.proof_generation = key_office_kit::proof::generation();
    Ok(Some(v))
}

/// A document whose marks are older than the kit's dictionaries (a word added or ignored in a
/// deck or another document): laid out again now (the layout follows craft-proof's dictionary
/// generation, so only the marks change) for the idle tick to send; whether it was.
pub fn refresh_dictionary(e: &mut crate::doc::DocEntry) -> bool {
    let g = key_office_kit::proof::generation();
    if e.proof_generation == g {
        return false;
    }
    e.proof_generation = g;
    // Only when Key's options changed: a document's own Check Spelling as You Type stays.
    if key_office_kit::proof::engine() != key_office_kit::proof::Engine::Builtin && e.proof_options != options() {
        apply_options(&mut e.s);
        e.proof_options = options();
    }
    e.s.layout();
    e.count_issues();
    true
}
