/** Typed renderer calls into the Rust catalogue. No data logic or legacy fallback. */
import { bridge, type Collection, type Facets, type LibraryStatus, type Note, type SearchResult, type Source, type SourcePage } from "./library-api";
import type { ActionTransportOptions } from "../shared/actions";
import type { JournalEntry } from "./library-hygiene";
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
export interface LibraryActionContract {
  "library.source.get": [Id, Source | null];
  "library.summary": [Empty, { sources: number; notes: number }];
  "library.source.selection": [Ids, unknown];
  "library.source.list": [LibraryQuery, SourcePage];
  "library.facets": [LibraryQuery, Facets];
  "library.source.search": [Omit<LibraryQuery, "text"> & { text: string; mode?: string | null; passagesPerSource?: number | null }, SearchResult];
  "library.source.create": [{ source: { kind: string } & Record<string, unknown> }, Source];
  "library.source.update": [Id & { patch: Record<string, unknown>; byHand?: boolean | null }, Source];
  "library.source.trash": [Ids & { trashed?: boolean | null }, number];
  "library.source.delete": [Ids, number];
  "library.source.tag": [Ids & { add?: string[] | null; remove?: string[] | null }, number];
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
  "library.history.list": [{ limit?: number | null }, Record<string, unknown>];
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
