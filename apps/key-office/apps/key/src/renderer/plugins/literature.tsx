// org.key.literature in the renderer: the database search tab.
import { lazyComponent } from "../lazy";
import { contributeView } from "../contributions/views";

const DatabaseSearchPage = lazyComponent(() => import("../DatabaseSearchPage").then((m) => m.default));

contributeView("org.key.literature", { id: "databases", title: "Database search", icon: "database", opens: [], ui: { kind: "native", component: "databases" } }, ({ invoke, workspaceId, viewId, active }) => (
  <DatabaseSearchPage invoke={invoke} workspaceId={workspaceId} viewId={viewId} active={active} />
));
