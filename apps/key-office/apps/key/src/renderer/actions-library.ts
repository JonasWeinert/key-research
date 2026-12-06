/** Typed renderer calls into the Rust catalogue. No data logic or legacy fallback. */
import { bridge } from "./preload-bridge";
import type { Collection, Invoke, Facets, LibraryStatus, Note, SearchResult, Source, SourceGraph, SourcePage, PersonPageData, VenuePageData, TopicPageData, TagPageData, MergeSuggestion, Person, RelationMapData, MapNode } from "./library-api";
// Types only (no runtime dependency on the shell's kit).
import type { Analysis, Catalog, PreviewRow } from "./FormulaBuilder";
import type { DatabaseTypes } from "./database-client";
import type { FormulaResult } from "./formula";
import type { Highlight } from "./item-actions";
import type { WorkspaceSettingsState } from "./workspace-settings-api";
import type { AnalysisReport, HostFind } from "../../../../../../plugins/org.key.search/ui/api";
import type { ActionTransportOptions } from "../shared/actions";
import type { BatchEdit, CleanupPick, CleanupReport, DuplicateReport, JournalEntry, MergePreview, Operation, Published, RefreshProposal, RetractionSummary } from "../../../../../../plugins/org.key.library/ui/library-hygiene";
import type { SelectionOverview } from "../../../../../../plugins/org.key.library/ui/SelectionPanel";
import type { ItemLinks as LibraryItemLinks, LinkTarget as LibraryLinkTarget } from "../../../../../../plugins/org.key.library/ui/item-links";
import type { HighlightUse as LibraryHighlightUse } from "../../../../../../plugins/org.key.library/ui/highlight-usage";
import type { PluginColumn } from "../../../../../../plugins/org.key.library/ui/plugin-fields";
import type { RecordItem } from "./WorkspaceContent";
import type { Suggestion, TagIndex } from "../../../../../../plugins/org.key.library/ui/tag-analysis";
import type { ApplyResult, ManagerPlan, PlannedChange, TagOperation } from "../../../../../../plugins/org.key.library/ui/tag-plan";
import type { PropertyDefinition } from "./PropertySheets";
import type { OutlineEntry } from "../../../../../../plugins/org.key.pdf/ui/reader/pdfjs/OutlinePanel";
import type { ReadAloudItem, ReadAloudSkip, ReadAloudStatus, ReadAloudVoice } from "../../../../../../plugins/org.key.pdf/ui/read-aloud";
import type { Cell as FillCell, CellMark as FillCellMark, Estimate as FillEstimate, Item as FillItem, Marks as FillMarks, Passage as FillPassage, Recipe as FillRecipe, RunSummary as FillRunSummary } from "../../../../../../plugins/org.key.fill/ui/api";

/** annotation.query's and annotation.export's filters (each one given must match). */
export interface AnnotationQuery {
  colors?: string[];
  text?: string | null;
  tags?: string[];
  kinds?: ("highlight" | "underline" | "strike" | "ink" | "region" | "bookmark")[];
  sources?: string[];
  ids?: string[];
}
/** An annotation annotation.query found, with its source. */
export interface FoundAnnotation {
  sourceId: string;
  sourceTitle: string;
  page?: number | null;
  annotation: Highlight;
}
/** annotation.export: the same text three ways; `cited` when the citation style cited it. */
export interface AnnotationExport {
  markdown: string;
  html: string;
  text: string;
  count: number;
  cited: boolean;
}
export interface LibraryFilter {
  field: string; value: string; op?: string | null; key?: string | null;
  negate?: boolean; any?: LibraryFilter[]; valueType?: string | null;
}
export interface LibraryQuery {
  collectionId?: string | null; tag?: string | null; tagExact?: boolean;
  kind?: string | null; itemType?: string | null; scope?: string | null;
  ids?: string[] | null; text?: string | null; filters?: LibraryFilter[];
  yearFrom?: number | null; yearTo?: number | null; sort?: string | null;
  descending?: boolean; sorts?: { field: string; descending?: boolean }[];
  group?: string | null; offset?: number; limit?: number | null;
}
type DB = DatabaseTypes;
type DatabaseId = { databaseId: string };
type Id = { id: string };
type Ids = { ids: string[] };
type Empty = Record<string, never>;
type HistoryStep = { entry: JournalEntry | null; state: Record<string, unknown> };
export type WorkspaceProperty = { name: string; type?: string; options?: string[]; formula?: string } & Record<string, unknown>;
type Recipe = FillRecipe;
type RecipeInput = Omit<Partial<Recipe>, "rule"> & { rule?: Partial<Recipe["rule"]>; autoSince?: number };
type FillScope = { ids?: string[] | null; all?: boolean | null; collectionId?: string | null; again?: boolean | null };
type RunId = { runId: string };
type FillCellId = Id & { property: string };
type FillSummary = FillRunSummary;
type FillReview = { accepted: number; rejected: number; changedSince: number; entry: JournalEntry | null };
export type WorkspaceRecord = Omit<RecordItem, "documentHash"> & { documentHash: string | null; updatedAt: number };
/** A value an agent thread set: its actor ("agent:<api session id>"), journal entry and time. */
export type AgentMark = { actor: string; seq: number; at: number };
/** One thread's live journal entries on a source, newest first. */
export type AgentChanges = { actor: string; seqs: number[]; at: number };
/** `fields` keys are the source's (`title`, `creators`, `properties.<name>`). */
export type SourceAgentProvenance = { fields: Record<string, AgentMark>; tags: Record<string, AgentMark>; changes: AgentChanges[] };

/** A field the source page shows for an item type. */
export type ItemTypeField = { key: string; label: string; kind?: string };
/** How long a workspace's history is kept (key-store HistorySettings). */
export interface HistorySettings {
  /** Days a change is kept; null: forever. */
  keepDays: number | null;
  /** The most the history may take, in bytes; null: no limit. */
  maxBytes: number | null;
  /** Changes older than this many days are combined. */
  compactAfterDays: number;
}
/** The size of a workspace's history (key-store history_stats). */
export interface HistoryStats {
  entries: number;
  pinned: number;
  bytes: number;
  oldest: number | null;
}
/** A workspace record as the library answers it (a database, a container). */
export interface LibraryRecord { id: string; kind: string; title: string; body: string; properties: Record<string, unknown>; revision: number; documentHash?: string | null }

export interface LibraryActionContract {
  "fill.property.apply": [{ hash: string; name: string; value: string | number | boolean; expectedValue: unknown; provenance: unknown }, null];
  "fill.property.copyKnown": [{ hashes: string[]; name: string; input: string }, { filled: number; skipped: number; method: string }];
  "fill.property.context": [{ hash: string; inputs: string[] }, Record<string, unknown>];
  "fill.property.recipe.get": [{ name: string }, Record<string, unknown> | null];
  "fill.property.recipe.save": [{ name: string; config: unknown }, null];
  "workspace.settings.get": [Empty, WorkspaceSettingsState];
  "workspace.settings.update": [{ patch: Partial<Record<"citationStyle" | "citationLocale" | "lookups" | "findPdfOnAdd" | "addFromSource" | "battery" | "defaultCollectionId", unknown>> }, WorkspaceSettingsState];
  "search.analysis.options": [{ layoutModel?: boolean | null; reanalyzeOutdated?: boolean | null }, { layoutModel: boolean; outdated: number }];
  "search.analysis.get": [Id, AnalysisReport & { layoutModelState: string; citations: { seq: number; page: number; start: number; end: number; rect: number[]; text: string; numbers: number[] }[] }];
  "search.analysis.markdown": [Id, string | null];
  "search.analysis.rerun": [Id, boolean];
  "library.record.get": [{ id: string }, WorkspaceRecord | null];
  "library.record.list": [{ projectId?: string | null; query?: string | null; limit?: number | null; offset?: number | null }, WorkspaceRecord[]];
  "library.record.save": [{ id?: string | null; kind: string; title: string; properties: Record<string, unknown>; body: string; expectedRevision?: number | null }, WorkspaceRecord];
  "library.project.list": [Empty, { id: string; name: string; folder: string }[]];
  "library.project.create": [{ name: string }, { id: string; name: string; folder: string }];
  "library.project.setMembership": [{ projectId: string; recordId: string; present: boolean }, null];
  "link.get": [{ kind: string; id: string }, LibraryItemLinks];
  "link.targets": [{ text?: string | null; kinds?: string[] | null; limit?: number | null }, LibraryLinkTarget[]];
  "library.person.get": [Id, PersonPageData | null];
  "library.venue.get": [Id, VenuePageData | null];
  "library.topic.get": [Id, TopicPageData | null];
  "library.tag.get": [Id, TagPageData | null];
  "library.person.merge.suggestions": [Empty, MergeSuggestion[]];
  "library.person.merge": [{ keep: string; other: string }, Person];
  "library.person.merge.dismiss": [{ personId: string; otherId: string }, null];
  "library.relation.map": [{ kind: string; id: string; limit?: number | null }, RelationMapData | null];
  "library.relation.centers": [{ text: string }, MapNode[]];
  "annotation.highlight.list": [{ hash: string }, Highlight[]];
  // R8: annotations across the workspace, and their export with citations (org.key.annotations).
  "annotation.query": [AnnotationQuery & { sort?: "updated" | "source" | null; limit?: number | null; offset?: number | null }, { items: FoundAnnotation[]; total: number }];
  "annotation.export": [AnnotationQuery & { style?: string | null; locale?: string | null }, AnnotationExport];
  "library.document.list": [{ filter?: Record<string, unknown> | null; projectId?: string | null; removed?: boolean | null; sort?: string | null; statuses?: string[] | null; documentHashes?: string[] | null; limit?: number | null; offset?: number | null }, { documents: unknown[]; total: number; counts: Record<string, number>; nextOffset: number | null }];
  "library.document.setProcessing": [{ hash: string; action: string }, unknown];
  "library.document.delete": [{ hash: string }, unknown];
  "library.document.setRemoved": [{ hash: string; removed: boolean }, null];
  "library.document.setLabels": [{ hash: string; tags: string[]; collections: string[] }, null];
  "library.document.update": [{ hash: string; title: string; year: number | null; authors: string[] }, null];
  "library.property.setValue": [{ hash: string; name: string; value: unknown }, null];
  "library.outline.get": [Id, OutlineEntry[] | null];
  "library.outline.set": [{ id: string; entries: OutlineEntry[] | null }, OutlineEntry[] | null];
  // Read Aloud in the PDF reader and reading mode (org.key.pdf read_aloud.rs).
  "pdf.readAloud.start": [{ reader: string; items: ReadAloudItem[]; skip?: ReadAloudSkip; from?: { item: number; offset?: number } | null; rate?: number | null; voice?: string | null; command?: string | null }, ReadAloudStatus];
  "pdf.readAloud.control": [{ action: "playPause" | "next" | "previous" | "stop" | "rate"; rate?: number | null }, ReadAloudStatus];
  "pdf.readAloud.status": [Empty, ReadAloudStatus];
  "pdf.readAloud.voices": [Empty, { voices: ReadAloudVoice[] }];
  // User databases (crates/key-actions/src/databases.rs).
  "database.create": [{ title: string }, DB["DatabaseRecord"]];
  "database.open": [DatabaseId, DB["DatabaseOpen"]];
  "database.delete": [DatabaseId, boolean];
  "database.window": [DatabaseId & { view: DB["DatabaseViewSpec"]; offset: number; limit: number; group?: string | null }, DB["DatabaseWindow"]];
  "database.rowIds": [DatabaseId & { view: DB["DatabaseViewSpec"]; offset: number; limit: number }, { revision: number; ids: string[] }];
  "database.rowPosition": [DatabaseId & { rowId: string; view: DB["DatabaseViewSpec"] }, number | null];
  "database.row": [DatabaseId & { rowId: string; viewer?: string }, DB["DatabasePageRow"] | null];
  "database.cellRefs": [DatabaseId & { rowId: string; columnId: string; offset: number; limit: number }, { refs: DB["DatabaseRef"][]; resolvedRefs: DB["ResolvedDatabaseRef"][]; total: number }];
  "database.resolve": [{ refs: DB["DatabaseRef"][] }, DB["ResolvedDatabaseRef"][]];
  "database.suggestions": [DatabaseId & { search: string }, { titleColumn: string; window: DB["DatabaseWindow"] }];
  "database.cell.linkMatching": [DatabaseId & { rowId: string; columnId: string; search: string; apply?: boolean }, { refs: DB["DatabaseRef"][]; resolvedRefs: DB["ResolvedDatabaseRef"][]; added: number; capped: boolean; applied: DB["DatabaseApply"] | null }];
  "database.rankBetween": [{ left?: string | null; right?: string | null }, string];
  "database.operators": [{ types: string[] }, Record<string, string[]>];
  "database.formula.check": [DatabaseId & { formula: string; columnId?: string | null }, DB["DatabaseFormulaCheck"]];
  "database.formula.previewRows": [DatabaseId & { formula: string; rowIds?: string[] | null; limit?: number | null }, { rows: PreviewRow[] }];
  "database.rollupFields": [DatabaseId & { relation: string }, { fields: DB["DatabaseRollupField"][] }];
  "database.apply": [DatabaseId & { baseRevision: number; ops: DB["DatabaseOp"][] }, DB["DatabaseApply"]];
  "scheduler.residency.set": [DatabaseId & { state: DB["DatabaseResidency"] }, null];
  "database.addChoices": [DatabaseId & { item: DB["DatabaseRef"] }, DB["DatabaseAddChoices"]];
  "database.addMatching": [DatabaseId & { kind: string; filters?: DB["DatabaseFilterToken"][] | null; keepAdding?: string | null }, DB["DatabaseAddResult"]];
  "database.autoAddRules": [DatabaseId, DB["DatabaseAutoAddRule"][]];
  "database.removeAutoAdd": [DatabaseId & { ruleId: string }, boolean];
  // Containers (B1): table databases kept together; records as the library keeps them.
  "database.container.get": [{ id: string }, { container: LibraryRecord; databases: LibraryRecord[] }];
  "database.container.save": [{ id?: string; title: string; databases: string[]; expectedRevision?: number }, LibraryRecord];
  "database.container.addTable": [{ id: string; title: string }, { container: LibraryRecord; database: LibraryRecord }];
  // The global task index (B2).
  "database.tasks.list": [DB["DatabaseTaskFilter"], DB["DatabaseTasks"]];
  // Shared types and their views (B3).
  "database.type.list": [Record<string, never>, DB["DatabaseSharedType"][]];
  "database.type.save": [{ type: Omit<DB["DatabaseSharedType"], "id" | "revision"> & { id?: string }; expectedRevision?: number }, DB["DatabaseSharedType"]];
  "database.type.delete": [{ id: string }, boolean];
  "database.typeView.save": [{ id?: string; title: string; typeId: string; expectedRevision?: number }, LibraryRecord];
  "database.typeView.window": [{ id: string; offset: number; limit: number }, DB["DatabaseTypeView"]];
  "database.typeView.setCell": [{ rowId: string; field: string; value: unknown }, DB["DatabaseApply"]];
  // Templates made for each new row (B4).
  "database.template.list": [Record<string, never>, DB["DatabaseTemplate"][]];
  "database.template.save": [{ template: Omit<DB["DatabaseTemplate"], "id" | "revision"> & { id?: string }; expectedRevision?: number }, DB["DatabaseTemplate"]];
  "database.template.delete": [{ id: string }, boolean];
  "library.item.view": [{ item: DB["DatabaseRef"] }, DB["ItemView"]];
  "link.highlightUses": [{ sourceId: string; highlightId: string }, LibraryHighlightUse[]];
  "fill.recipe.list": [Empty, Recipe[]];
  "fill.recipe.starters": [Empty, Recipe[]];
  "fill.recipe.save": [{ recipe: RecipeInput }, Recipe];
  "fill.recipe.delete": [Id, null];
  "fill.recipe.export": [{ recipe: RecipeInput }, { text: string }];
  "fill.recipe.import": [{ text: string }, Recipe];
  "fill.recipe.validate": [{ recipe: RecipeInput }, Recipe];
  "fill.estimate": [FillScope & { recipe: RecipeInput }, FillEstimate];
  "fill.run.create": [FillScope & { recipe: RecipeInput; sample?: boolean | null; auto?: boolean | null; provider?: string | null; model?: string | null }, FillSummary];
  "fill.run.next": [RunId & { max?: number | null }, { requests: ({ sourceId: string } & Record<string, unknown>)[]; status: string }];
  "fill.run.answer": [RunId & { sourceId: string; content?: string | null; error?: string | null; tokensIn?: number | null; tokensOut?: number | null }, { status: string }];
  "fill.run.status": [RunId & { status: string }, FillSummary];
  "fill.run.list": [{ limit?: number | null }, FillSummary[]];
  "fill.run.get": [RunId & { offset?: number | null; limit?: number | null; passages?: boolean | null }, { run: FillSummary; items: FillItem[] }];
  "fill.run.passages": [RunId & { sourceId: string }, FillPassage[]];
  "fill.run.review": [RunId & { accept?: string[] | null; reject?: string[] | null; edits?: Record<string, unknown> | null; all?: boolean | null }, FillReview];
  "fill.run.undo": [RunId, { undone: number; reopened: number }];
  "fill.run.delete": [RunId, null];
  "fill.autoCandidates": [{ limit?: number | null; settleMs?: number | null }, { recipe: Recipe; ids: string[]; again?: boolean; capped?: boolean; waiting?: number; dailyTokens?: number }[]];
  "fill.sync": [Empty, number];
  "fill.marks": [Empty, FillMarks];
  "fill.sourceCells": [Id, Record<string, FillCellMark>];
  "fill.cell.get": [FillCellId, FillCell | null];
  "fill.cell.useAnswer": [FillCellId, { entry: JournalEntry | null }];
  "fill.cell.keep": [FillCellId, { entry: JournalEntry | null }];
  "fill.againIds": [{ recipeId: string; ids?: string[] | null; includeEdited?: boolean | null }, string[]];
  "library.source.graph": [Id, SourceGraph];
  "database.formula.catalog": [Empty, Catalog];
  "database.formula.status": [Empty, { updating: boolean }];
  "database.formula.evaluate": [{ formula: string; id?: string | null; properties?: Record<string, unknown> | null }, FormulaResult];
  "database.formula.analyze": [{ formula: string; name?: string | null }, Analysis];
  "database.formula.preview": [{ formula: string; ids?: string[] | null; limit?: number | null }, { rows: PreviewRow[] }];
  "database.formula.format": [{ blocks: unknown }, { formula: string }];
  "database.formula.prompt": [{ description: string }, { system: string; prompt: string; maxTokens: number; temperature: number; json: boolean }];
  "database.formula.parseAnswer": [{ content: string }, { formula: string; explanation: string; analysis: Analysis }];
  "library.property.list": [Empty, PropertyDefinition[]];
  "library.property.save": [{ name: string; config: Record<string, unknown> }, null];
  "library.property.rename": [{ name: string; newName: string }, { attribute: WorkspaceProperty }];
  "library.property.delete": [{ name: string; deleteValues?: boolean | null }, number];
  "library.property.options": [{ name: string }, { id: string; value: string; position: number; count: number }[]];
  "library.property.option.rename": [{ name: string; from: string; to: string }, number];
  "library.source.get": [Id, Source | null];
  /** V8: where a citation's locator is in the source's file (library.source.openAt, Rust). */
  "library.source.openAt": [{ sourceId: string; locator?: { label?: string; value: string } | null }, { found: boolean; page?: number; top?: number; heading?: string; note?: string }];
  "library.summary.get": [Empty, { sources: number; notes: number }];
  /** Key's item types (crates/key-store/src/item_types.rs), with the workspace's field orders. */
  "library.itemType.list": [Empty, { types: Array<{ id: string; label: string; listed: boolean; csl: string; kind: string; fields: ItemTypeField[]; ordered?: boolean }>; defaultFields: ItemTypeField[]; moreFields: ItemTypeField[] }];
  "library.itemType.fields.set": [{ itemType: string; fields: string[] | null }, { fields: ItemTypeField[] }];
  "library.source.selection": [Ids, SelectionOverview];
  "library.source.list": [LibraryQuery, SourcePage];
  "library.source.facets": [LibraryQuery, Facets];
  "library.source.search": [Omit<LibraryQuery, "text"> & { text: string; mode?: string | null; passagesPerSource?: number | null }, SearchResult];
  "library.source.create": [{ source: { kind: string } & Record<string, unknown> }, Source];
  "library.source.update": [Ids & { edit: BatchEdit; label?: string | null }, Operation];
  "library.source.trash": [Ids & { trashed?: boolean | null }, number];
  "library.source.delete": [Ids, number];
  "library.source.tag": [Ids & { add?: string[] | null; remove?: string[] | null }, number];
  "library.duplicate.list": [{ withSources?: boolean | null }, DuplicateReport];
  "library.duplicate.summary": [Empty, { count: number; pending?: boolean; exactGroups?: number; exactRemovable?: number }];
  "library.duplicate.markDistinct": [Ids, Operation];
  "library.merge.preview": [Ids & { keep?: string | null }, MergePreview];
  "library.merge.apply": [{ request: { keep: string; others: string[]; fields?: Record<string, unknown> } }, Operation];
  "library.merge.exact": [Empty, Operation];
  "library.version.link": [Ids & { linked?: boolean | null }, Operation];
  "library.version.list": [Id, Source[]];
  "library.cleanup.list": [{ ids?: string[] | null }, CleanupReport];
  "library.cleanup.apply": [{ picks: CleanupPick[] }, Operation];
  "library.tag.list": [Empty, TagIndex];
  "library.tag.suggest": [{ dismissed?: string[] | null; maxThemes?: number | null }, Suggestion[]];
  "library.tag.previewConversion": [{ tags: string[] }, { name: string; values: Record<string, string> }];
  "library.tag.plan": [{ plan: ManagerPlan }, PlannedChange];
  "library.tag.apply": [{ operations: TagOperation[]; label?: string | null; withIndex?: boolean | null }, ApplyResult];
  "library.relation.list": [Id, { manual: Source[]; cites: Source[]; citedBy: Source[]; versions: Source[] }];
  "library.relation.link": [{ a: string; b: string; linked?: boolean | null }, Operation];
  "library.collection.list": [Empty, Collection[]];
  "library.collection.create": [{ name: string; parentId?: string | null }, Collection];
  "library.collection.update": [Id & { name?: string | null; parentId?: string | null }, boolean];
  "library.collection.reorder": [Ids & { parentId?: string | null }, boolean];
  "library.collection.delete": [Id, null];
  "library.collection.setMembership": [Ids & { collectionId: string; present?: boolean | null }, number];
  "note.list": [{ sourceId?: string | null }, Note[]];
  // Plugins' queryable fields as library columns and inspector rows (org.key.library's plugin-fields.tsx).
  "plugin.data.columns": [Empty, PluginColumn[]];
  "plugin.data.columnValues": [{ ids: string[]; keys: string[] }, Record<string, Record<string, unknown>>];
  "plugin.data.field.set": [{ plugin: string; item: { kind: "source"; id: string }; field: string; data: unknown; expectedRevision?: number | null; undoable?: boolean | null }, number];
  "plugin.data.field.delete": [{ plugin: string; item: { kind: "source"; id: string }; field: string; expectedRevision?: number | null; undoable?: boolean | null }, boolean];
  "note.get": [Id, Note | null];
  "note.save": [{ id?: string | null; sourceId?: string | null; title?: string | null; body: string }, Note];
  "note.metadata": [Id & { patch: Record<string, unknown> }, Note];
  "note.delete": [Id, null];
  "history.undo": [Empty, HistoryStep];
  "history.redo": [Empty, HistoryStep];
  /** `actor`: only the entries that actor made ("agent:<threadId>"); `before`: entries older than that seq (the last page's `next`, null at the end). Entries carry `changes` (the values they wrote). */
  "history.list": [{ limit?: number | null; actor?: string | null; sourceId?: string | null; before?: number | null }, { undo: JournalEntry | null; redo: JournalEntry | null; entries: JournalEntry[]; next?: number | null }];
  /** One entry undone out of order; later edits keep theirs. */
  "history.undoEntry": [{ seq: number }, HistoryStep];
  /** The reverse of one entry as a new one (an undone entry is re-applied); changed values come back as conflicts unless `force`. */
  "history.revert": [{ seq: number; fields?: string[] | null; force?: boolean | null }, { entry: JournalEntry | null; conflicts: { id: string; field: string; expected: unknown; current: unknown }[]; state: Record<string, unknown> }];
  /** Every later entry (with sourceId: the later entries that changed that source) undone in one step one Undo reverses; changed values come back as conflicts and nothing is written unless `force`. */
  "history.rollback": [{ seq: number; sourceId?: string | null; force?: boolean | null }, { entry: JournalEntry | null; conflicts: { id: string; field: string; expected: unknown; current: unknown }[]; undone: number[]; outside: number[]; state: Record<string, unknown> }];
  /** Keeps (or stops keeping) one entry past the history's limits; false when there is no such entry. */
  "history.pin": [{ seq: number; pinned: boolean }, boolean];
  "history.settings.get": [Empty, HistorySettings];
  /** All three fields, applied at once: a shorter keep time removes older entries for good. */
  "history.settings.set": [HistorySettings, HistorySettings];
  "history.stats": [Empty, HistoryStats];
  /** Every entry an agent thread made, undone newest first; entries with changes outside the library are skipped. */
  "history.undoActor": [{ actor: string }, { undone: JournalEntry[]; skipped: number[]; state: Record<string, unknown> }];
  /** Which tags and fields an agent thread set and the person has not touched since (key-store journal.rs). */
  "library.source.provenance": [Id, SourceAgentProvenance];
  "workspace.uiState.get": [{ key: string }, unknown];
  "workspace.uiState.set": [{ key: string; value: unknown }, boolean];
  "search.index.status": [Empty, LibraryStatus];
  "library.status.get": [Empty, LibraryStatus];
  "search.index.control": [{ action: "pause" | "resume" | "retry_failed" | "retry" | "reindex" | "warm"; ids?: string[] | null }, boolean | number];
  "search.index.prioritize": [Ids & { reason: "visible" | "selected" | "opened" }, boolean];
  // Item 15: canvases and source details.
  "library.canvas.list": [Empty, CanvasSummary[]];
  "library.canvas.get": [Id, StoredCanvas | null];
  "library.canvas.create": [{ title?: string | null }, StoredCanvas];
  "library.canvas.save": [{ id?: string | null; title?: string | null; doc?: unknown }, StoredCanvas];
  "library.canvas.delete": [Id, null];
  "library.source.details": [{ hash: string }, { tags: string[]; collections: string[]; properties: Record<string, unknown> }];
  // Item 12: the selection inbox, search everywhere and the scholarly lookup.
  "library.inbox.state": [{ works: object[] }, InboxState[]];
  "library.inbox.save": [{ work: object; origin?: object | null }, InboxState & { existed: boolean }];
  "library.inbox.overview": [Ids, InboxOverview];
  "library.inbox.add": [Ids & { collections?: string[] | null }, InboxAdded];
  "library.inbox.addUndo": [{ added: InboxAdded["added"] }, number];
  "library.inbox.works": [Ids, unknown[]];
  "library.inbox.items": [InboxQuery & { view?: "unread" | "all" | "saved" | "dismissed"; offset?: number; limit?: number | null; keep?: string[] }, InboxItemPage];
  "library.inbox.set": [Ids & { read?: boolean | null; saved?: boolean | null; dismissed?: boolean | null }, number];
  "library.inbox.added": [{ id: string; sourceId: string }, boolean];
  "library.inbox.markRead": [InboxQuery, number];
  "library.inbox.counts": [{ since?: number | null }, InboxCounts];
  "library.find": [{ text?: string | null; kinds?: string[] | null; titlesOnly?: boolean | null; limit?: number | null; filters?: object[] | null; item?: object | null; show?: string[] | null; counted?: boolean | null; phase?: string | null }, HostFind];
  /** S8: library.find in every workspace (main's fan-out); no workspaceId. */
  "library.find.all": [{ text?: string | null; kinds?: string[] | null; titlesOnly?: boolean | null; limit?: number | null; filters?: object[] | null; show?: string[] | null; counted?: boolean | null; phase?: string | null; first?: string | null }, HostFind & { workspaces: { workspaceId: string; workspaceName: string; ok: boolean; timedOut?: boolean; error?: string; all: number }[] }];
  "library.scholarly.lookup": [{ resource: string }, import("@key-reader/engines/types").ScholarlyMetadata];
}
/** A work's place: in the Inbox (its item), in the library (its source) or neither. */
export type InboxState = { state: "none" | "inbox" | "library"; itemId?: string; sourceId?: string };
/** A work in the Inbox: saved by the user (origin) or delivered by a sender (a feed or alert). */
export interface InboxWork {
  title: string;
  authors?: string[];
  year?: number | null;
  venue?: string | null;
  abstract?: string | null;
  doi?: string | null;
  ids?: { openalex?: string; arxiv?: string; pmid?: string };
  landingUrl?: string | null;
  pdfUrl?: string | null;
  type?: string | null;
  published?: string | null;
}
export interface InboxItem {
  id: string;
  work: InboxWork;
  published?: string | null;
  foundAt: number;
  read: boolean;
  saved: boolean;
  dismissed: boolean;
  sourceId?: string | null;
  added: boolean;
  inLibrary?: string | null;
  /** The titles and ids of the senders (feeds, alerts) that delivered it. */
  subscriptions: string[];
  subscriptionIds: string[];
  /** Saved by the user from somewhere (not delivered). */
  origin?: { kind: string; label?: string | null; query?: string | null; sourceId?: string | null; url?: string | null; at?: number } | null;
  /** How it fits the library (computed in the kernel from local data); null when nothing does. */
  fit?: InboxFit | null;
}
/** "Fits your library": score 0..1, the library sources it cites (≤5), people and topics it shares. */
export interface InboxFit {
  score: number;
  cites: { id: string; title: string }[];
  authors: string[];
  topics: string[];
}
export interface InboxItemPage {
  items: InboxItem[];
  total: number;
  nextOffset: number | null;
  unread: number;
  saved: number;
}
export interface InboxCounts {
  unread: number;
  /** Unread and found since the Inbox was last looked at. */
  fresh: number;
  /** How many senders deliver into it. */
  subscriptions: number;
  latest?: number | null;
}
/** An Inbox selection's overview (the selection panel, selection-inbox.tsx); its counts and years in
 *  the selection frame's shapes. */
type OverviewCount = { value: string; count: number };
export interface InboxOverview {
  total: number;
  itemTypes: OverviewCount[];
  years: { min: number | null; max: number | null; histogram: { from: number; to: number; count: number }[]; without: number };
  authors: OverviewCount[];
  authorCount: number;
  journals: OverviewCount[];
  journalCount: number;
  feeds: { id: string; title: string; kind: string; count: number }[];
  savedByYou: number;
  inLibrary: number;
  possiblyInLibrary: number;
  openAccess: number;
  withPdfLink: number;
  retracted: number;
  missingDoi: number;
  missingAbstract: number;
  unread: number;
  saved: number;
  inLibraryIds: string[];
  possibleIds: string[];
}
/** Which Inbox items: one sender's (a feed or alert), one kind of sender's, or what the user saved. */
type InboxQuery = {
  /** A sender's id, or "fits": only what fits the library, from any sender. */
  subscriptionId?: string | null;
  kind?: string | null;
  savedByYou?: boolean;
  /** newest (default) or best: what fits the library first, by fit score, then newest. */
  sort?: "newest" | "best" | null;
};
/** What an Inbox add did: the items that became sources, and the ones it left and why. */
export type InboxAdded = { added: { itemId: string; sourceId: string }[]; skipped: { itemId: string; sourceId?: string | null; reason: string }[] };
export type CanvasSummary = { id: string; title: string; createdAt: number; updatedAt: number };
export type StoredCanvas = CanvasSummary & { doc: unknown };
type Params<K extends keyof LibraryActionContract> = { workspaceId: string } & (LibraryActionContract[K][0] extends Empty ? object : LibraryActionContract[K][0]);
export function libraryAction<K extends keyof LibraryActionContract>(name: K, params: Params<K>, options?: ActionTransportOptions): Promise<LibraryActionContract[K][1]> {
  return bridge().action(name, params as Record<string, unknown>, options);
}
/** One source's fields patched by hand (library.source.update), then the source as saved. */
export async function patchSource(workspaceId: string, id: string, patch: Record<string, unknown>): Promise<Source> {
  await libraryAction("library.source.update", { workspaceId, ids: [id], edit: { patch, byHand: true }, label: null });
  const saved = await libraryAction("library.source.get", { workspaceId, id });
  if (!saved) throw Error("The source is no longer in this workspace");
  return saved;
}
/** One entity page read for every caller (pages, hover cards, item previews). */
const ENTITY_ACTION = { person: "library.person.get", venue: "library.venue.get", topic: "library.topic.get", tag: "library.tag.get" } as const;
export function entityPage(workspaceId: string, kind: keyof typeof ENTITY_ACTION, id: string) {
  return libraryAction(ENTITY_ACTION[kind], { workspaceId, id }) as Promise<LibraryActionContract[(typeof ENTITY_ACTION)[typeof kind]][1]>;
}

/** Undo or redo the latest library operation; answers the toast text ("Undo: Tag 14 sources"). */
export async function stepJournal(invoke: Invoke, workspaceId: string, undo: boolean): Promise<string | undefined> {
  const result = await libraryAction(undo ? "history.undo" : "history.redo", { workspaceId });
  if (!result.entry) return undo ? "Nothing to undo" : "Nothing to redo";
  return `${undo ? "Undo" : "Redo"}: ${result.entry.label}`;
}
