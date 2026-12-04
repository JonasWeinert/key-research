//! Where the kernel-dispatched hooks other than `action.run` run (K6): each at the actions of
//! the package that owns the operation. Before an approved call runs, its `before` hooks pass
//! `{action, params}` through their listeners (rewritten params are decided again, a veto
//! stops the call); `search.rank` passes `{action, params, result}` after the search, and its
//! listeners reorder the results. Main runs them through `hooks.begin`/`hooks.step` for every
//! hook the decision names (`Decision::hooks`), only when a plugin that is on listens.
use serde::{Deserialize, Serialize};

/// When a hook runs around its action.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Stage {
    /// Over `{action, params}` before the call runs.
    Before,
    /// Over `{action, params, result}` once it ran, before the caller gets the result.
    Result,
}

/// A hook at an action of its owning package.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationHook {
    pub hook: String,
    pub stage: Stage,
}

/// Hook, stage and the actions that are its operation.
pub const OPERATION_HOOKS: &[(&str, Stage, &[&str])] = &[
    // org.key.library: sources.
    ("item.create", Stage::Before, &["library.source.create", "library.source.ingest", "library.source.importUrl"]),
    ("item.update", Stage::Before, &["library.source.update", "library.source.tag"]),
    ("item.delete", Stage::Before, &["library.source.delete", "library.source.trash"]),
    // Imports and exports of the library, its bibliographies, EndNote and Zotero, and Office.
    ("import.parse", Stage::Before, &["library.import.files", "library.bibliography.import", "library.endnote.import", "library.zotero.import"]),
    ("export.write", Stage::Before, &["library.bibliography.export", "library.export.markdown.run", "office.document.export", "review.export"]),
    // org.key.metadata: applying looked-up metadata, and the library's duplicate merge.
    ("metadata.merge", Stage::Before, &["metadata.apply", "library.merge.apply"]),
    // org.key.office's citations.
    ("cite.insert", Stage::Before, &["office.citation.insert", "office.citation.cite"]),
    // The library's search: listeners reorder what it found.
    ("search.rank", Stage::Result, &["library.source.search"]),
    // The share sheet.
    ("share.prepare", Stage::Before, &["ui.share.save", "ui.share.print", "ui.share.officeExport", "os.share.show"]),
    ("note.save", Stage::Before, &["note.save"]),
    // org.key.pdf: a PDF opened in Key's reader.
    ("pdf.open", Stage::Before, &["library.file.openPdf"]),
    // Requests to an AI provider: org.key.ai's, the review's and the agent's.
    ("ai.request", Stage::Before, &["ai.describeFormula", "ai.suggestTagMerges", "review.ai.suggest", "review.ai.extract", "agent.send"]),
];

/// The hooks an action is the operation of, in table order.
pub fn hooks_of(action: &str) -> Vec<OperationHook> {
    OPERATION_HOOKS
        .iter()
        .filter(|(_, _, actions)| actions.contains(&action))
        .map(|(hook, stage, _)| OperationHook { hook: (*hook).into(), stage: *stage })
        .collect()
}
