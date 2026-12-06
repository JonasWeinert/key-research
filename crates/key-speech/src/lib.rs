//! Read Aloud: text as a queue of sentences that the system's speech program speaks one at a
//! time, so reading can be paused, skipped forwards and backwards, and sped up.
//!
//! Moved out of key-docx's engine (`crates/engine/src/speech.rs`, through
//! `vendor/patches/key-docx`), so Key's PDF reader and the DOCX editor read aloud the same way.
//! What is about a particular document (which text, citations, where a sentence is) stays with
//! the document's owner; this crate has the generic parts:
//!
//! - [`split_sentences`] and [`tidy`]: sentences in plain text, abbreviations ("et al.", "Fig.",
//!   initials) kept inside them.
//! - [`speech_language`] / [`detect_language`]: each sentence is spoken in its own language, the
//!   text's tag or else the script of its letters (Cyrillic, Greek, Arabic, Hebrew, CJK, Thai…),
//!   so a Russian sentence gets a Russian voice where one is installed instead of being spelled
//!   out letter by letter. The system's own voice stays whenever it already speaks the language,
//!   and without a voice for the language the default voice speaks. Speech Dispatcher is the
//!   exception: it can't be asked for its default language, so it is told the language of every
//!   sentence.
//! - [`Player`]: the speech runs on a worker thread (desktop only): it starts `say` (macOS),
//!   `espeak-ng` / `espeak` (Linux, BSD) or the Windows speech synthesizer (PowerShell) for the
//!   current sentence, or talks to Speech Dispatcher over its socket when neither espeak is
//!   installed, and moves on when the sentence ends. Commands only change the shared state and
//!   wake the worker, which stops the running sentence when the state changed under it. A chosen
//!   voice ([`Player::set_voice`]) or a speech command of the user's own ([`Player::set_command`],
//!   a local or self-hosted text-to-speech program) replaces the automatic choice.

mod lang;
mod player;
mod system;
mod text;

pub use lang::{detect_language, plain_tag, speech_language};
pub use player::{Backend, Player, Snapshot, Speakable, State};
pub use system::{Voice, voices};
pub use text::{split_sentences, tidy};

/// Longest sentence handed to the speech program (longer ones are split at a space).
pub const MAX_SENTENCE: usize = 600;
/// Longest utterance, even with no space to split at (a long URL, a run of letters): it is cut
/// there, mid-word.
pub const MAX_UTTERANCE: usize = 2 * MAX_SENTENCE;
/// Speed limits (1.0 = the normal speed).
pub const MIN_RATE: f32 = 0.5;
pub const MAX_RATE: f32 = 3.0;

#[cfg(test)]
mod tests;
