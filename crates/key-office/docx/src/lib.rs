//! key-docx-host: Key's DOCX editor host. Owns the engine sessions and speaks Key's framed
//! protocol (docs/key/host-protocol.md) over stdio, or a WebSocket for the UI's dev harness.
#![deny(clippy::unwrap_used, clippy::expect_used)]

pub mod cite;
pub mod crop;
pub mod doc;
pub mod extract;
pub mod host;
pub mod hover;
pub mod ipc;
pub mod keys;
pub mod managers;
pub mod package;
pub mod pointer;
pub mod protocol;
pub mod query;
pub mod render;
pub mod spell;
pub mod states;
pub mod ws;
