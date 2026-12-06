//! Key's office host, the DOCX back-end: owns the WordCraft engine sessions (vendor/key-docx) and
//! answers Key's protocol for them (docs/office/host-protocol.md). Tiles come from the kit's
//! shared renderer, which draws the snapshots [`host::Core`] publishes ([`render`]).
#![deny(clippy::unwrap_used, clippy::expect_used)]

pub mod anchors;
pub mod cite;
pub mod comments;
pub mod crop;
pub mod doc;
pub mod extract;
pub mod host;
pub mod hover;
pub mod keys;
pub mod managers;
pub mod package;
pub mod pointer;
pub mod protocol;
pub mod query;
pub mod render;
pub mod roundtrip;
pub mod spell;
pub mod states;
pub mod vim;

/// Key's framing (the kit's), where this crate's code and tests have always found it.
pub use key_office_kit::ipc;

pub use host::{EXTENSIONS, KIND, start};
