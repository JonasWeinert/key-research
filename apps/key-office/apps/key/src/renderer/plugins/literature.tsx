// org.key.literature in the renderer: the database search tab and its palette row, and the
// seam that lends its search building to other plugins.
import { lazyComponent } from "../lazy";
import { contributeView } from "../contributions/views";
import { contributeMenu, PALETTE_LEAD, type PaletteContext } from "../contributions/menus";
import { openDatabaseSearch } from "../db-search-entry";
import { provideSeam } from "../contributions/seams";
import * as query from "../db-query";
import { QueryBuilder } from "../db-query-builder";
import { QueryText } from "../db-query-text";
import { DatabasePicker, DatabaseStrip, readDefaultDatabases } from "../db-picker";
import { dbSearchApi } from "../db-search-api";
import { TranslationsPanel, useQueryPreview } from "../db-translations";

const DatabaseSearchPage = lazyComponent(() => import("../DatabaseSearchPage").then((m) => m.default));

contributeView("org.key.literature", { id: "databases", title: "Database search", icon: "database", opens: [], ui: { kind: "native", component: "databases" } }, ({ invoke, workspaceId, viewId, active }) => (
  <DatabaseSearchPage invoke={invoke} workspaceId={workspaceId} viewId={viewId} active={active} />
));

contributeMenu<PaletteContext>("org.key.literature", { menu: "palette", action: "databases", title: "Search databases…", icon: "database", group: PALETTE_LEAD, order: 50, when: "workspace.open" }, {
  keywords: "pubmed scopus web of science openalex systematic review query builder",
  run: ({ workspaceId }) => workspaceId && openDatabaseSearch(workspaceId),
});

// What database search lends other plugins' UI (contributions/seams.ts): its query builder,
// database picker, translations and search API, for a systematic review's own searches.

/** `org.key.literature.search`: building and running database searches elsewhere. */
export interface LiteratureSearch {
  query: Pick<typeof query, "addConcept" | "addTerms" | "cleanQuery" | "describeQuery" | "emptyQuery" | "isEmptyQuery" | "makeTerm" | "readQuery" | "splitTerms" | "topParts">;
  QueryBuilder: typeof QueryBuilder;
  QueryText: typeof QueryText;
  DatabasePicker: typeof DatabasePicker;
  DatabaseStrip: typeof DatabaseStrip;
  readDefaultDatabases: typeof readDefaultDatabases;
  dbSearchApi: typeof dbSearchApi;
  TranslationsPanel: typeof TranslationsPanel;
  useQueryPreview: typeof useQueryPreview;
}
provideSeam<LiteratureSearch>("org.key.literature", "org.key.literature.search", { query, QueryBuilder, QueryText, DatabasePicker, DatabaseStrip, readDefaultDatabases, dbSearchApi, TranslationsPanel, useQueryPreview });
