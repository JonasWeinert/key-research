// What org.key.literature offers other plugins' UI, through renderer seams (contributions/seams.ts).
// Consumers import these types only (`import type`), never the package's modules.
import type { ComponentType, MouseEvent } from "react";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type * as Query from "./db-query";
import type { DatabasePicker, DatabaseStrip, readDefaultDatabases } from "./db-picker";
import type { QueryBuilder } from "./db-query-builder";
import type { QueryText } from "./db-query-text";
import type { DbSearchApi } from "./db-search-api";
import type { TranslationsPanel, useQueryPreview } from "./db-translations";

export type { Concept, DbConnector, DbQuery, DbRecord, DbSearchApi, QGroup, QNode, QTerm, RunPage } from "./db-search-api";

/** `org.key.literature.entry`: ways into database search from other searches (the "Databases"
 *  pill beside "Web", the search picker's button). */
export interface LiteratureEntry {
  openDatabaseSearch(workspaceId: string, text?: string): void;
  DatabasesPill: ComponentType<{ onClick: (e: MouseEvent) => void; pressed?: boolean }>;
  /** The search picker's "Search literature databases": its words in the Database search tab
   *  (`onOpen` closes the picker first). On the picker's Online side, and always while web is off. */
  PickerDatabasesButton: ComponentType<{ workspaceId: string; text: string; onOpen: () => void }>;
}

/** `org.key.literature.settings`: the database connectors' group in Settings › Accounts & API keys. */
export interface LiteratureSettings {
  ConnectorsGroup: ComponentType<{ workspaceId?: string }>;
}

/** `org.key.literature.search`: database search's query builder, pickers and previews, for a
 *  search kept elsewhere (a review's searches). */
export interface LiteratureSearch {
  dbSearchApi(invoke: Invoke, workspaceId: string): Promise<DbSearchApi>;
  query: Pick<typeof Query, "addConcept" | "addTerms" | "cleanQuery" | "describeQuery" | "emptyQuery" | "isEmptyQuery" | "makeTerm" | "readQuery" | "splitTerms" | "topParts">;
  QueryBuilder: typeof QueryBuilder;
  QueryText: typeof QueryText;
  DatabasePicker: typeof DatabasePicker;
  DatabaseStrip: typeof DatabaseStrip;
  readDefaultDatabases: typeof readDefaultDatabases;
  TranslationsPanel: typeof TranslationsPanel;
  useQueryPreview: typeof useQueryPreview;
}
