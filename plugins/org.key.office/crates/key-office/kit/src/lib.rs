//! The host plumbing Key's office engines share: Key's framing ([`ipc`]), the dev WebSocket
//! ([`ws`]), Key's citation addresses ([`cite`]), proofing ([`proof`]: craft-proof, Key's Language
//! packs and macOS's spell checker, one worker), one render queue, tile cache and byte budget for every document of every engine
//! ([`render`]), the request router ([`host`]) and what the embedding app tells every engine
//! ([`Settings`]). An engine adds a [`host::Backend`] and a [`render::TileSource`].
#![deny(clippy::unwrap_used, clippy::expect_used)]

pub mod cite;
pub mod comment;
pub mod host;
pub mod ipc;
pub mod proof;
pub mod render;
pub mod ws;

/// Document ids are unique across engines in one process ([`render::Ids`]).
pub type DocId = u64;

/// Runs at a low priority: indexing (`--extract`) is background work.
pub fn lower_priority() {
    #[cfg(unix)]
    let _ = rustix::process::setpriority_process(None, 10);
}

/// What the embedding app (Key's main process) tells the engines, from the environment. The
/// variables keep their `KEY_DOCX_` names (Key's main process and its smokes set them).
#[derive(Clone, Debug, Default)]
pub struct Settings {
    /// Where crash recovery copies go (`KEY_DOCX_RECOVERY_DIR`); none: no copies. Each engine
    /// keeps its own records in it.
    pub recovery_dir: Option<std::path::PathBuf>,
    /// The app's user (`KEY_DOCX_AUTHOR`): signs new comments and tracked changes.
    pub author: Option<String>,
    /// The app's name (`KEY_DOCX_APP_NAME`): messages the engines word with their own product
    /// name carry it.
    pub app_name: Option<String>,
    /// The Language packs the app ships (`KEY_DOCX_LANGUAGE_PACKS`): spelling and hyphenation
    /// beyond the embedded English.
    pub language_packs: Option<std::path::PathBuf>,
    /// Key's user dictionary file (`KEY_OFFICE_USER_DICTIONARY`): Add to Dictionary in any
    /// document of any engine writes it, every engine reads it. None: words are kept for the
    /// session only.
    pub user_dictionary: Option<std::path::PathBuf>,
    /// The spell checker Key chose (`KEY_OFFICE_SPELLING`: browser, system or builtin) and its
    /// options (`KEY_OFFICE_GRAMMAR`, `KEY_OFFICE_CHECK_SPELLING`: 0 or 1); `proof.configure`
    /// changes them later.
    pub spelling: Option<String>,
    pub grammar: Option<bool>,
    pub check_spelling: Option<bool>,
}

impl Settings {
    pub fn from_env() -> Settings {
        let path = |k: &str| std::env::var_os(k).filter(|d| !d.is_empty()).map(std::path::PathBuf::from);
        let flag = |k: &str| {
            std::env::var(k).ok().and_then(|v| match v.as_str() {
                "1" | "true" => Some(true),
                "0" | "false" => Some(false),
                _ => None,
            })
        };
        Settings {
            recovery_dir: path("KEY_DOCX_RECOVERY_DIR"),
            author: std::env::var("KEY_DOCX_AUTHOR").ok(),
            app_name: std::env::var("KEY_DOCX_APP_NAME").ok(),
            language_packs: path("KEY_DOCX_LANGUAGE_PACKS"),
            user_dictionary: path("KEY_OFFICE_USER_DICTIONARY"),
            spelling: std::env::var("KEY_OFFICE_SPELLING").ok().filter(|s| !s.is_empty()),
            grammar: flag("KEY_OFFICE_GRAMMAR"),
            check_spelling: flag("KEY_OFFICE_CHECK_SPELLING"),
        }
    }
}
