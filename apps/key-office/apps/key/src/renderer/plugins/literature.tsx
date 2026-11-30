// org.key.literature in the renderer: the database search tab and its palette row.
import { lazyComponent } from "../lazy";
import { contributeView } from "../contributions/views";
import { contributeMenu, PALETTE_LEAD, type PaletteContext } from "../contributions/menus";
import { openDatabaseSearch } from "../db-search-entry";

const DatabaseSearchPage = lazyComponent(() => import("../DatabaseSearchPage").then((m) => m.default));

contributeView("org.key.literature", { id: "databases", title: "Database search", icon: "database", opens: [], ui: { kind: "native", component: "databases" } }, ({ invoke, workspaceId, viewId, active }) => (
  <DatabaseSearchPage invoke={invoke} workspaceId={workspaceId} viewId={viewId} active={active} />
));

contributeMenu<PaletteContext>("org.key.literature", { menu: "palette", action: "databases", title: "Search databases…", icon: "database", group: PALETTE_LEAD, order: 50, when: "workspace.open" }, {
  keywords: "pubmed scopus web of science openalex systematic review query builder",
  run: ({ workspaceId }) => workspaceId && openDatabaseSearch(workspaceId),
});
