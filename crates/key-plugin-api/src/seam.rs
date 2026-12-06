//! Seams (DeepSeek Harness, docs/capability-seams.md): a service definition, its providers
//! and its consumers. A plugin consumes a seam by id and version, never by importing whoever
//! provides it, so a provider can be replaced without touching consumers. Registrations are
//! reversible: unloading a plugin withdraws its providers (Cordis `ctx.effect()`).
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum Cardinality {
    /// One active provider; the user picks which (e.g. the PDF renderer).
    Single,
    /// Every provider contributes; consumers see the union (e.g. importers, search providers).
    Multi,
    /// Every provider is asked in order until one answers (e.g. metadata extractors).
    Chain,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SeamProvision {
    pub seam: String,
    /// The seam version implemented (semver).
    pub version: String,
    /// Ordering within `chain` seams and default choice within `single` ones; higher first.
    #[serde(default)]
    pub priority: i32,
    /// For `chain` and `multi` seams: when this provider applies, e.g. `url.host == 'link.springer.com'`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<crate::When>,
    /// For an open seam with a call surface (`SEAM_ACTIONS`): which of this plugin's own actions
    /// answers each of the seam's actions, e.g. `{"media.transcribe":
    /// "com.example.local-transcriber.transcribe"}`. When the person picks this provider, the
    /// kernel runs a call to a seam action as the mapped action; one it does not map is answered
    /// by the seam's default provider.
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub actions: std::collections::BTreeMap<String, String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SeamUse {
    pub seam: String,
    /// Semver requirement, e.g. `^1`.
    pub version: String,
    /// The plugin still loads when nobody provides it; consumers check at call time.
    #[serde(default)]
    pub optional: bool,
}

/// A seam the kernel knows. Core plugins define their own seams in their manifests' actions;
/// this table holds the ones the architecture fixes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SeamDefinition {
    pub id: &'static str,
    pub cardinality: Cardinality,
    /// Sealed seams have exactly one provider, the kernel; no plugin may provide or hook them.
    pub sealed: bool,
    pub owner: &'static str,
}

const fn seam(
    id: &'static str,
    cardinality: Cardinality,
    sealed: bool,
    owner: &'static str,
) -> SeamDefinition {
    SeamDefinition {
        id,
        cardinality,
        sealed,
        owner,
    }
}

use Cardinality::{Chain, Multi, Single};

/// The user's decision (2026-11-30): sealed seams are secrets and credentials, scheduler and
/// allocation, plugin and permission manager, store integrity, sync conflict resolution,
/// signing and updates, and the audit log. Undo and history were added on 2026-11-30 (Q6):
/// plugins observe them (`history.changed`) but never provide or intercept them. File and
/// folder dialogs and drag-out were sealed the same day: a replacement would see every file
/// the user picks or drags. Plugins still call them with the `os` permission.
pub const SEAMS: &[SeamDefinition] = &[
    seam("kernel.secrets", Single, true, "kernel"),
    seam("kernel.scheduler", Single, true, "kernel"),
    seam("kernel.plugins", Single, true, "kernel"),
    seam("kernel.permissions", Single, true, "kernel"),
    seam("kernel.store.integrity", Single, true, "kernel"),
    seam("kernel.sync.conflicts", Single, true, "kernel"),
    seam("kernel.updates", Single, true, "kernel"),
    seam("kernel.audit", Single, true, "kernel"),
    seam("kernel.history", Single, true, "kernel"),
    // Running programs (the user's R and Python, Key's on-demand engines): confined runs only
    // the kernel starts (crates/key-process); a replacement would see and run anything.
    seam("process.run", Single, true, "kernel"),
    // Open kernel seams: replaceable, interceptable.
    seam("kernel.sync.transport", Single, false, "kernel"),
    seam("kernel.settings.storage", Single, false, "kernel"),
    // Native OS interfaces (Q12): kernel services in Rust, reached through the `os`
    // permission. Dialogs and drag-out are sealed; the others keep the kernel as default
    // provider and accept replacements. Window-bound presentation (sheets, drag sessions)
    // is drawn by a thin adapter in main; policy, handles and audit stay in Rust.
    seam("os.share", Single, false, "kernel"),
    seam("os.mail", Single, false, "kernel"),
    seam("os.notifications", Single, false, "kernel"),
    seam("os.dialogs", Single, true, "kernel"),
    seam("os.files", Single, false, "kernel"),
    seam("os.dragOut", Single, true, "kernel"),
    seam("os.services", Single, false, "kernel"),
    // Core plugin seams.
    seam("pdf.renderer", Single, false, "org.key.pdf"),
    seam("pdf.text", Single, false, "org.key.pdf"),
    seam("ocr.engine", Single, false, "org.key.pdf"),
    // Anchor kinds readers contribute to annotations (an EPUB's CFI): org.key.annotations
    // keeps them as written; each provider resolves its own.
    seam("annotation.anchor", Multi, false, "org.key.annotations"),
    seam("cite.processor", Single, false, "org.key.citations"),
    seam("cite.styles", Multi, false, "org.key.citations"),
    seam("cite.locales", Multi, false, "org.key.citations"),
    seam("office.engine", Single, false, "org.key.office"),
    seam("office.citations", Multi, false, "org.key.office"),
    seam("database.columnTypes", Multi, false, "org.key.databases"),
    seam("database.formula", Single, false, "org.key.databases"),
    seam("note.editor", Single, false, "org.key.notes"),
    seam("search.index", Single, false, "org.key.search"),
    seam("search.providers", Multi, false, "org.key.search"),
    seam("search.embeddings", Single, false, "org.key.search"),
    seam("metadata.extractors", Chain, false, "org.key.metadata"),
    seam("metadata.resolvers", Chain, false, "org.key.metadata"),
    seam("metadata.fulltext", Chain, false, "org.key.metadata"),
    seam("media.transcriber", Single, false, "org.key.media"),
    seam("files.storage", Single, false, "org.key.files"),
    seam("files.importers", Multi, false, "org.key.files"),
    seam("files.exporters", Multi, false, "org.key.files"),
    seam("share.targets", Multi, false, "shell"),
    // Where an output (a review's table, figure or text) can be inserted: Key's DOCX editor,
    // notes, linked files, the browser bridge and the Word and LibreOffice add-ins.
    seam("documents.insertTargets", Multi, false, "shell"),
    seam("ai.models", Multi, false, "org.key.ai"),
];

pub fn seam_definition(id: &str) -> Option<&'static SeamDefinition> {
    SEAMS.iter().find(|s| s.id == id)
}

pub fn is_sealed(id: &str) -> bool {
    seam_definition(id).is_some_and(|s| s.sealed)
}

/// The catalogue actions through which other plugins call an open seam's active provider. A
/// third-party plugin runs them only when its manifest `consumes` the seam (and its `actions`
/// permission names them); the seam's providers run their own.
pub const SEAM_ACTIONS: &[(&str, &[&str])] = &[("media.transcriber", &["media.transcribe", "media.transcribe.*"]), ("ocr.engine", &["pdf.ocr", "pdf.ocr.*"])];

/// The open seam whose call surface `action` is, if any.
pub fn seam_of_action(action: &str) -> Option<&'static str> {
    SEAM_ACTIONS.iter().find(|(_, patterns)| patterns.iter().any(|p| match p.strip_suffix(".*") {
        Some(prefix) => action.len() > prefix.len() + 1 && action.starts_with(prefix) && action.as_bytes()[prefix.len()] == b'.',
        None => *p == action,
    })).map(|(seam, _)| *seam)
}
