//! Review sketch of Key's plugin contract (docs/architecture/plugins.md). Nothing uses it
//! yet. The types are the manifest a plugin ships, the contributions it declares, the seams
//! it provides or consumes, its hooks and event filters, its permissions, its JSON data and
//! its scheduler request. `schema::manifest_schema()` exports the JSON Schema the TS types
//! are checked against; `wit::catalogue_wit()` generates WIT from B1's action catalogue.
#![forbid(unsafe_code)]

pub mod contribution;
pub mod data;
pub mod hook;
pub mod layout;
pub mod manifest;
pub mod permission;
pub mod scheduler;
pub mod schema;
pub mod seam;
pub mod theme;
pub mod ui;
pub mod validate;
pub mod when;
pub mod wit;

pub use contribution::*;
pub use data::*;
pub use hook::*;
pub use manifest::*;
pub use permission::*;
pub use scheduler::*;
pub use seam::*;
pub use validate::Issue;
pub use when::When;

/// The plugin API this crate describes. Manifests name a semver requirement on it (`keyApi`).
pub const API_VERSION: &str = "0.1.0";
