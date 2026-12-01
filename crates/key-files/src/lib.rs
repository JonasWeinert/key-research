//! The kernel's files service: reading and saving connected files inside their folder (confinement,
//! encodings, revision fences, atomic saves, delimited tables) and the raw pseudo-terminal
//! (`pty`). No UI or application state. Runs, run environments and terminals as a workspace has
//! them are org.key.files' (plugins/org.key.files/crates/key-linked-files).
pub mod commands;
pub mod content;
pub mod delimited;
pub mod pty;
pub mod save;
pub mod windows;
