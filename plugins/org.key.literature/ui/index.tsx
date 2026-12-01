// org.key.literature in the renderer (docs/architecture/plugin-packages.md): loaded by the shell
// from the packages' ui/index.tsx, never imported. Everything it shows is a contribution: the
// Database search tab and its palette row, and the seams other plugins draw from (the ways in
// from other searches, the connectors' group in Settings › Services, and the query builder a
// review's searches use). Switched off, every one of them goes at once and comes back when it
// is switched on.
// Its explanations, in the shell's help registry (the help point).
import "./help";
import { lazyComponent } from "../../../apps/key-office/apps/key/src/renderer/lazy";
import { contributeView } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { contributeMenu, PALETTE_LEAD, type PaletteContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { LiteratureEntry, LiteratureSearch, LiteratureSettings } from "./api";
import DatabaseConnectorsSettings from "./DatabaseConnectorsSettings";
import { DatabasePicker, DatabaseStrip, readDefaultDatabases } from "./db-picker";
import { addConcept, addTerms, cleanQuery, describeQuery, emptyQuery, isEmptyQuery, makeTerm, readQuery, splitTerms, topParts } from "./db-query";
import { QueryBuilder } from "./db-query-builder";
import { QueryText } from "./db-query-text";
import { dbSearchApi } from "./db-search-api";
import { DatabasesPill, openDatabaseSearch } from "./db-search-entry";
import { TranslationsPanel, useQueryPreview } from "./db-translations";
// What the query builder draws with, wherever it is shown (the Database search tab, a review).
import "./db-search.css";
import "./db-boolean.css";

const OWNER = "org.key.literature";
const DatabaseSearchPage = lazyComponent(() => import("./DatabaseSearchPage").then((m) => m.default));

contributeView(OWNER, { id: "databases", title: "Database search", icon: "database", opens: [], ui: { kind: "native", component: "databases" } }, ({ invoke, workspaceId, viewId, active }) => (
  <DatabaseSearchPage invoke={invoke} workspaceId={workspaceId} viewId={viewId} active={active} />
));

contributeMenu<PaletteContext>(OWNER, { menu: "palette", action: "databases", title: "Search databases…", icon: "database", group: PALETTE_LEAD, order: 50, when: "workspace.open" }, {
  keywords: "pubmed scopus web of science openalex systematic review query builder",
  run: ({ workspaceId }) => workspaceId && openDatabaseSearch(workspaceId),
});

provideSeam<LiteratureEntry>(OWNER, "org.key.literature.entry", { openDatabaseSearch, DatabasesPill });
provideSeam<LiteratureSettings>(OWNER, "org.key.literature.settings", { ConnectorsGroup: DatabaseConnectorsSettings });
provideSeam<LiteratureSearch>(OWNER, "org.key.literature.search", {
  dbSearchApi,
  query: { addConcept, addTerms, cleanQuery, describeQuery, emptyQuery, isEmptyQuery, makeTerm, readQuery, splitTerms, topParts },
  QueryBuilder,
  QueryText,
  DatabasePicker,
  DatabaseStrip,
  readDefaultDatabases,
  TranslationsPanel,
  useQueryPreview,
});
