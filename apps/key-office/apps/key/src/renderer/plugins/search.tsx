// org.key.search in the renderer: the search tab.
import { contributeView } from "../contributions/views";
import SearchPage from "../SearchPage";

contributeView("org.key.search", { id: "search", title: "Search", icon: "search", opens: [], ui: { kind: "native", component: "search" } }, ({ invoke, workspaceId, viewId, active }) => (
  <SearchPage invoke={invoke} workspaceId={workspaceId} active={active} viewId={viewId} />
));
