//! Register-wide facts kept in one table across owners (docs/architecture/plugins.md §2.4):
//! deprecated names (§7, the naming review) and which writes are destructive (change 3).
//!
//! Deprecated action names. A renamed
//! action keeps its old name here for the deprecation window: two minor releases and at least
//! six months. Calls resolve an old name to the new one; discovery (the catalogue, the local
//! API's `GET /v1/actions`, MCP `tools/list`) never lists an old name.
//!
//! The table covers every owner's names, including the UI's and Office's, because the register
//! is one: the TypeScript federation reads it from `fixtures/aliases.json`
//! (`cargo run --manifest-path crates/key-actions/Cargo.toml --example register`, which
//! writes `fixtures/register.json`).
use serde::Serialize;

/// When the deprecation window for these names opened (Key 0.x; the window closes no earlier
/// than six months later and after two minor releases).
pub const DEPRECATED_SINCE: &str = "2026-11-30";

/// `(old, new)`, one row per renamed action. Most keep their parameters; the merged ones map
/// them (`PARAMETER_MAPPED`), and those mappings live with the owner of the new action.
pub const ALIASES: &[(&str, &str)] = &[
    // Schema merges (plugins.md §7 rule 6): one action with a target or direction.
    ("library.source.edit", "library.source.update"),
    ("ui.source.open", "ui.tab.open"),
    ("ui.content.open", "ui.tab.open"),
    ("ui.tab.splitRight", "ui.tab.split"),
    ("library.note.list", "note.list"),
    ("library.note.get", "note.get"),
    ("library.note.save", "note.save"),
    ("library.note.metadata", "note.metadata"),
    ("library.note.delete", "note.delete"),
    ("library.database.create", "database.create"),
    ("library.database.open", "database.open"),
    ("library.database.delete", "database.delete"),
    ("library.database.window", "database.window"),
    ("library.database.rowIds", "database.rowIds"),
    ("library.database.rowPosition", "database.rowPosition"),
    ("library.database.row", "database.row"),
    ("library.database.cellRefs", "database.cellRefs"),
    ("library.database.resolve", "database.resolve"),
    ("library.database.suggestions", "database.suggestions"),
    ("library.database.rankBetween", "database.rankBetween"),
    ("library.database.operators", "database.operators"),
    ("library.database.rollupFields", "database.rollupFields"),
    ("library.database.apply", "database.apply"),
    ("library.database.addChoices", "database.addChoices"),
    ("library.database.addMatching", "database.addMatching"),
    ("library.database.autoAddRules", "database.autoAddRules"),
    ("library.database.removeAutoAdd", "database.removeAutoAdd"),
    ("library.database.formulaCheck", "database.formula.check"),
    (
        "library.database.formulaPreview",
        "database.formula.previewRows",
    ),
    ("library.formula.catalog", "database.formula.catalog"),
    ("library.formula.status", "database.formula.status"),
    ("library.formula.evaluate", "database.formula.evaluate"),
    ("library.formula.analyze", "database.formula.analyze"),
    ("library.formula.preview", "database.formula.preview"),
    ("library.formula.prompt", "database.formula.prompt"),
    ("library.formula.fromAnswer", "database.formula.parseAnswer"),
    ("library.formula.print", "database.formula.format"),
    ("library.database.residency", "scheduler.residency.set"),
    // plugins.md §2.10 names the monitor `kernel.activity.list`; the scheduler owns it.
    ("kernel.activity.list", "scheduler.activity.list"),
    ("library.fill.recipes", "fill.recipe.list"),
    ("library.fill.starters", "fill.recipe.starters"),
    ("library.fill.recipe.save", "fill.recipe.save"),
    ("library.fill.recipe.delete", "fill.recipe.delete"),
    ("library.fill.recipe.export", "fill.recipe.export"),
    ("library.fill.recipe.import", "fill.recipe.import"),
    ("library.fill.recipe.validate", "fill.recipe.validate"),
    ("library.fill.estimate", "fill.estimate"),
    ("library.fill.run.create", "fill.run.create"),
    ("library.fill.run.next", "fill.run.next"),
    ("library.fill.run.answer", "fill.run.answer"),
    ("library.fill.run.status", "fill.run.status"),
    ("library.fill.run.list", "fill.run.list"),
    ("library.fill.run.get", "fill.run.get"),
    ("library.fill.run.passages", "fill.run.passages"),
    ("library.fill.run.review", "fill.run.review"),
    ("library.fill.run.undo", "fill.run.undo"),
    ("library.fill.run.delete", "fill.run.delete"),
    ("library.fill.autoCandidates", "fill.autoCandidates"),
    ("library.fill.sync", "fill.sync"),
    ("library.fill.marks", "fill.marks"),
    ("library.fill.sourceCells", "fill.sourceCells"),
    ("library.fill.cell.get", "fill.cell.get"),
    ("library.fill.cell.useAnswer", "fill.cell.useAnswer"),
    ("library.fill.cell.keep", "fill.cell.keep"),
    ("library.fill.againIds", "fill.againIds"),
    ("library.propertyFill.apply", "fill.property.apply"),
    ("library.propertyFill.copyKnown", "fill.property.copyKnown"),
    ("library.propertyFill.context", "fill.property.context"),
    (
        "library.propertyFill.recipe.get",
        "fill.property.recipe.get",
    ),
    (
        "library.propertyFill.recipe.save",
        "fill.property.recipe.save",
    ),
    // org.key.literature's first names (renamed to the verb list before release).
    ("literature.search.resume", "literature.search.run"),
    ("literature.term.suggest", "literature.term.list"),
    ("literature.problem.report", "literature.problem.create"),
    ("literature.query.parse", "literature.query.check"),
    ("workspace.fill.start", "fill.driver.start"),
    ("workspace.fill.pause", "fill.driver.pause"),
    ("workspace.fill.resume", "fill.driver.resume"),
    ("workspace.fill.cancel", "fill.driver.cancel"),
    ("workspace.fill.active", "fill.driver.active"),
    ("library.metadata.preview", "metadata.preview"),
    ("library.metadata.apply", "metadata.apply"),
    ("library.metadata.addPublished", "metadata.published.add"),
    ("library.retractions.list", "metadata.retraction.list"),
    ("library.retractions.check", "metadata.retraction.check"),
    ("library.retractions.dismiss", "metadata.retraction.dismiss"),
    ("library.retractions.seen", "metadata.retraction.markSeen"),
    ("library.openalex.extra", "metadata.citationsByYear.get"),
    ("library.source.enrich", "metadata.enrich"),
    ("library.source.refresh", "metadata.metrics.get"),
    ("library.person.refresh", "metadata.person.refresh"),
    ("library.venue.refresh", "metadata.venue.refresh"),
    ("library.index.status", "search.index.status"),
    ("library.index.control", "search.index.control"),
    ("library.index.prioritize", "search.index.prioritize"),
    ("library.analysis.options", "search.analysis.options"),
    ("library.source.analysis", "search.analysis.get"),
    ("library.source.markdown", "search.analysis.markdown"),
    ("library.source.reanalyze", "search.analysis.rerun"),
    ("library.history.undo", "history.undo"),
    ("library.history.redo", "history.redo"),
    ("library.history.list", "history.list"),
    ("library.settings.get", "workspace.settings.get"),
    ("library.settings.update", "workspace.settings.update"),
    ("library.ui.get", "workspace.uiState.get"),
    ("library.ui.set", "workspace.uiState.set"),
    ("library.highlights.list", "annotation.highlight.list"),
    ("library.links.get", "link.get"),
    ("library.links.targets", "link.targets"),
    ("library.links.highlightUses", "link.highlightUses"),
    ("library.tags.index", "library.tag.list"),
    ("library.tags.suggestions", "library.tag.suggest"),
    ("library.tags.plan", "library.tag.plan"),
    ("library.tags.apply", "library.tag.apply"),
    (
        "library.tags.convertDefaults",
        "library.tag.previewConversion",
    ),
    ("library.properties.list", "library.property.list"),
    ("library.properties.save", "library.property.save"),
    ("library.properties.rename", "library.property.rename"),
    ("library.properties.delete", "library.property.delete"),
    ("library.properties.options", "library.property.options"),
    (
        "library.properties.renameOption",
        "library.property.option.rename",
    ),
    (
        "library.people.mergeSuggestions",
        "library.person.merge.suggestions",
    ),
    ("library.people.merge", "library.person.merge"),
    (
        "library.people.dismissMerge",
        "library.person.merge.dismiss",
    ),
    ("library.projects.list", "library.project.list"),
    ("library.projects.create", "library.project.create"),
    (
        "library.projects.membership",
        "library.project.setMembership",
    ),
    ("library.records.get", "library.record.get"),
    ("library.records.list", "library.record.list"),
    ("library.records.save", "library.record.save"),
    ("library.versions.link", "library.version.link"),
    ("library.versions.list", "library.version.list"),
    ("library.duplicates.list", "library.duplicate.list"),
    ("library.duplicates.summary", "library.duplicate.summary"),
    (
        "library.duplicates.distinct",
        "library.duplicate.markDistinct",
    ),
    (
        "library.collection.membership",
        "library.collection.setMembership",
    ),
    ("library.related.list", "library.relation.list"),
    ("library.related.link", "library.relation.link"),
    ("library.relations.map", "library.relation.map"),
    ("library.relations.centers", "library.relation.centers"),
    ("library.facets", "library.source.facets"),
    ("library.summary", "library.summary.get"),
    ("library.documents.page", "library.document.list"),
    (
        "library.documents.processing",
        "library.document.setProcessing",
    ),
    ("library.source.setRemoved", "library.document.setRemoved"),
    ("library.source.setLabels", "library.document.setLabels"),
    ("library.source.updateMetadata", "library.document.update"),
    ("library.source.purge", "library.document.delete"),
    ("library.source.setProperty", "library.property.setValue"),
    ("ui.sidebar.width", "ui.sidebar.setWidth"),
    ("ui.inspector.width", "ui.inspector.setWidth"),
    ("ui.pane.title", "ui.pane.setTitle"),
    ("ui.pane.history", "ui.pane.navigate"),
    ("workspace.info", "workspace.get"),
    ("host.capabilities", "office.host.capabilities"),
    ("document.open", "office.document.open"),
    ("document.new", "office.document.new"),
    ("document.save", "office.document.save"),
    ("document.export", "office.document.export"),
    ("document.exportFor", "office.document.exportFor"),
    ("document.close", "office.document.close"),
    ("document.info", "office.document.info"),
    ("document.setProperties", "office.document.setProperties"),
    ("document.outline", "office.document.outline"),
    ("document.text", "office.document.text"),
    ("text.find", "office.text.find"),
    ("text.replaceAll", "office.text.replaceAll"),
    ("text.insert", "office.text.insert"),
    ("text.set", "office.text.set"),
    ("style.apply", "office.style.apply"),
    ("slides.list", "office.slide.list"),
    ("slides.get", "office.slide.get"),
    ("slides.add", "office.slide.add"),
    ("slides.duplicate", "office.slide.duplicate"),
    ("slides.move", "office.slide.move"),
    ("slides.delete", "office.slide.delete"),
    ("slides.notes", "office.slide.notes"),
    ("engine.commands", "office.engine.commands"),
    ("engine.command", "office.engine.command"),
    ("engine.query", "office.engine.query"),
    ("actions.batch", "office.batch.run"),
    ("citations.insert", "office.citation.insert"),
    ("citations.list", "office.citation.list"),
    ("citations.update", "office.citation.update"),
    ("citations.remove", "office.citation.remove"),
    ("citations.convert", "office.citation.convert"),
    ("citations.bibliography", "office.bibliography.insert"),
    ("citations.getData", "office.citation.data.get"),
    ("citations.setData", "office.citation.data.set"),
    ("citations.useKeyFormat", "office.citation.adoptKeyFormat"),
    ("citations.setFormat", "office.citation.format.set"),
    ("citations.refresh", "office.citation.refresh"),
    ("citations.cite", "office.citation.cite"),
    ("citations.scan", "office.citation.scan"),
    ("citations.scanText", "office.citation.scanText"),
    ("citations.field", "office.citation.field"),
    ("citations.read", "office.citation.read"),
    ("citations.pick", "office.citation.pick"),
    ("citations.match", "office.citation.match"),
    ("citations.open", "office.citation.open"),
    // One action for every citation format (Key's, Zotero's, EndNote's): the Zotero-only one
    // maps to it with `format: "zotero"`.
    ("citations.zoteroField", "office.citation.field"),
    ("office.citation.zoteroField", "office.citation.field"),
    ("addins.status", "office.addin.status"),
    ("addins.install", "office.addin.install"),
    ("addins.setup", "office.addin.setup"),
    ("addins.uninstall", "office.addin.uninstall"),
];

/// Aliases whose old parameters are rewritten for the new action: `ui.source.open` and
/// `ui.content.open` become `ui.tab.open {target}`, `ui.tab.splitRight` becomes
/// `ui.tab.split {direction: "right"}` (the TypeScript UI owner maps them, in
/// `main/actions.ts`). `library.source.edit` keeps its parameters unchanged.
pub const PARAMETER_MAPPED: &[&str] = &["ui.source.open", "ui.content.open", "ui.tab.splitRight", "office.citation.zoteroField", "citations.zoteroField"];

/// The current name for `name`: itself unless it is a deprecated alias.
pub fn resolve_alias(name: &str) -> &str {
    ALIASES
        .iter()
        .find(|(old, _)| *old == name)
        .map_or(name, |(_, new)| new)
}

/// Writes that lose or overwrite the user's data beyond undo or the Trash: permanent deletes,
/// merges, unlinks, file writes and renames on disk, discarding a document's recovery copy.
/// A destructive call from an external client (local API, MCP) is confirmed in Key unless its
/// grant pre-approves destructive actions; MCP's `destructiveHint` is this fact.
pub const DESTRUCTIVE: &[&str] = &[
    // Resources the user grants: a resident slot, higher safety limits.
    "scheduler.resident.set",
    "scheduler.limits.set",
    "library.source.delete",
    "library.collection.delete",
    "library.merge.apply",
    "library.merge.exact",
    "library.person.merge",
    "library.property.delete",
    "library.document.delete",
    "library.file.write",
    "library.file.text.save",
    "library.folder.unlink",
    "library.fileNames.renameApply",
    "library.cite.removeStyle",
    "database.delete",
    "fill.recipe.delete",
    "fill.run.delete",
    "office.document.close",
    "office.text.replaceAll",
    "office.slide.delete",
    "office.citation.remove",
    "plugin.data.delete",
    // A shorter history removes older journal entries for good.
    "history.settings.set",
];

/// Whether a current action name is destructive.
pub fn is_destructive(name: &str) -> bool {
    DESTRUCTIVE.contains(&name)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisterTable {
    pub version: u32,
    pub deprecated_since: &'static str,
    pub aliases: std::collections::BTreeMap<&'static str, &'static str>,
    pub parameter_mapped: Vec<&'static str>,
    pub destructive: Vec<&'static str>,
    /// Actions that run as the calling plugin: main or the kernel stamps the caller.
    pub plugin_caller: Vec<&'static str>,
}

/// The table as the TypeScript federation reads it.
pub fn register_table() -> RegisterTable {
    let mut destructive = DESTRUCTIVE.to_vec();
    destructive.sort_unstable();
    RegisterTable {
        version: 1,
        deprecated_since: DEPRECATED_SINCE,
        aliases: ALIASES.iter().copied().collect(),
        parameter_mapped: PARAMETER_MAPPED.to_vec(),
        destructive,
        plugin_caller: crate::plugin_data::PLUGIN_CALLER.to_vec(),
    }
}
