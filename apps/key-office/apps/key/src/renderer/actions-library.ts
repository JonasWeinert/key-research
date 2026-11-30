/** Typed renderer calls into the Rust catalogue. No data logic or legacy fallback. */
import { bridge, type Collection, type Facets, type LibraryStatus, type Note, type SearchResult, type Source, type SourcePage } from "./library-api";
import type { ActionTransportOptions } from "../shared/actions";
import type { BatchEdit, DuplicateReport, JournalEntry, MergePreview, Operation, Published, RefreshProposal, RetractionSummary } from "./library-hygiene";
import type { SelectionOverview } from "./SelectionPanel";
import type { Suggestion, TagIndex } from "./tag-analysis";
import type { ApplyResult, ManagerPlan, PlannedChange, TagOperation } from "./tag-plan";
import type { Reading, ReadingStatus } from "./reading-ui";
import type { PropertyDefinition } from "./PropertySheets";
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
type Id = { id: string };
type Ids = { ids: string[] };
type Empty = Record<string, never>;
type HistoryStep = { entry: JournalEntry | null; state: Record<string, unknown> };
export type WorkspaceProperty = { name: string; type?: string; options?: string[]; formula?: string } & Record<string, unknown>;
export interface LibraryActionContract {
  "library.properties.list": [Empty, PropertyDefinition[]];
  "library.properties.save": [{ name: string; config: Record<string, unknown> }, null];
  "library.properties.rename": [{ name: string; newName: string }, { attribute: WorkspaceProperty }];
  "library.properties.delete": [{ name: string; deleteValues?: boolean | null }, number];
  "library.properties.options": [{ name: string }, { id: string; value: string; position: number; count: number }[]];
  "library.properties.renameOption": [{ name: string; from: string; to: string }, number];
  "library.source.get": [Id, Source | null];
  "library.summary": [Empty, { sources: number; notes: number }];
  "library.source.selection": [Ids, SelectionOverview];
  "library.source.list": [LibraryQuery, SourcePage];
  "library.facets": [LibraryQuery, Facets];
  "library.source.search": [Omit<LibraryQuery, "text"> & { text: string; mode?: string | null; passagesPerSource?: number | null }, SearchResult];
  "library.source.create": [{ source: { kind: string } & Record<string, unknown> }, Source];
  "library.source.update": [Id & { patch: Record<string, unknown>; byHand?: boolean | null }, Source];
  "library.source.trash": [Ids & { trashed?: boolean | null }, number];
  "library.source.delete": [Ids, number];
  "library.source.tag": [Ids & { add?: string[] | null; remove?: string[] | null }, number];
  "library.source.edit": [Ids & { edit: BatchEdit; label?: string | null }, Operation];
  "library.duplicates.list": [{ withSources?: boolean | null }, DuplicateReport];
  "library.duplicates.summary": [Empty, { count: number; pending?: boolean; exactGroups?: number; exactRemovable?: number }];
  "library.duplicates.distinct": [Ids, Operation];
  "library.merge.preview": [Ids & { keep?: string | null }, MergePreview];
  "library.merge.apply": [{ request: { keep: string; others: string[]; fields?: Record<string, unknown> } }, Operation];
  "library.merge.exact": [Empty, Operation];
  "library.versions.link": [Ids & { linked?: boolean | null }, Operation];
  "library.versions.list": [Id, Source[]];
  "library.metadata.preview": [Ids, RefreshProposal[]];
  "library.metadata.apply": [{ items: { id: string; fields: Record<string, unknown> }[] }, Operation];
  "library.metadata.addPublished": [Id & { published: Published }, { id: string; entry: JournalEntry | null }];
  "library.retractions.list": [Empty, RetractionSummary];
  "library.retractions.seen": [Empty, boolean];
  "library.retractions.dismiss": [Ids & { dismissed?: boolean | null }, number];
  "library.retractions.check": [{ ids?: string[] | null }, { checked: number; flagged: number }];
  "library.tags.index": [Empty, TagIndex];
  "library.tags.suggestions": [{ dismissed?: string[] | null; maxThemes?: number | null }, Suggestion[]];
  "library.tags.convertDefaults": [{ tags: string[] }, { name: string; values: Record<string, string> }];
  "library.tags.plan": [{ plan: ManagerPlan }, PlannedChange];
  "library.tags.apply": [{ operations: TagOperation[]; label?: string | null; withIndex?: boolean | null }, ApplyResult];
  "library.reading.get": [Id, Reading];
  "library.reading.event": [Id & { kind?: string | null; page?: number | null; pageCount?: number | null }, Reading];
  "library.reading.set": [Ids & { status?: ReadingStatus | null }, Operation];
  "library.related.list": [Id, { manual: Source[]; cites: Source[]; citedBy: Source[]; versions: Source[] }];
  "library.related.link": [{ a: string; b: string; linked?: boolean | null }, Operation];
  "library.collection.list": [Empty, Collection[]];
  "library.collection.create": [{ name: string; parentId?: string | null }, Collection];
  "library.collection.update": [Id & { name?: string | null; parentId?: string | null }, boolean];
  "library.collection.reorder": [Ids & { parentId?: string | null }, boolean];
  "library.collection.delete": [Id, null];
  "library.collection.membership": [Ids & { collectionId: string; present?: boolean | null }, number];
  "library.note.list": [{ sourceId?: string | null }, Note[]];
  "library.note.get": [Id, Note | null];
  "library.note.save": [{ id?: string | null; sourceId?: string | null; title?: string | null; body: string }, Note];
  "library.note.metadata": [Id & { patch: Record<string, unknown> }, Note];
  "library.note.delete": [Id, null];
  "library.history.undo": [Empty, HistoryStep];
  "library.history.redo": [Empty, HistoryStep];
  "library.history.list": [{ limit?: number | null }, { undo: JournalEntry | null; redo: JournalEntry | null; entries: JournalEntry[] }];
  "library.ui.get": [{ key: string }, unknown];
  "library.ui.set": [{ key: string; value: unknown }, boolean];
  "library.index.status": [Empty, LibraryStatus];
  "library.index.control": [{ action: "pause" | "resume" | "retry_failed" | "retry" | "reindex"; ids?: string[] | null }, boolean | number];
  "library.index.prioritize": [Ids & { reason: "visible" | "selected" | "opened" }, boolean];
}
type Params<K extends keyof LibraryActionContract> = { workspaceId: string } & (LibraryActionContract[K][0] extends Empty ? object : LibraryActionContract[K][0]);
export function libraryAction<K extends keyof LibraryActionContract>(name: K, params: Params<K>, options?: ActionTransportOptions): Promise<LibraryActionContract[K][1]> {
  return bridge().action(name, params as Record<string, unknown>, options);
}
