// org.key.search in the renderer: the search tab and the status bar's background-work item.
import { contributeActivityItem } from "../contributions/activity";
import { contributeView } from "../contributions/views";
import SearchPage from "../SearchPage";
import { contributeStatusItem } from "../contributions/status";
import { useWorkStatus } from "../work-status";
import { provideSeam } from "../contributions/seams";
import { Highlight } from "../search-highlight";
import { AnalysisStatus, working } from "../reader-analysis";

contributeView("org.key.search", { id: "search", title: "Search", icon: "search", opens: [], ui: { kind: "native", component: "search" } }, ({ invoke, workspaceId, viewId, active }) => (
  <SearchPage invoke={invoke} workspaceId={workspaceId} active={active} viewId={viewId} />
));

// The status bar's background-work item, after the leading items and before the other plugins'.
contributeStatusItem("org.key.search", { id: "work", order: 50 }, { use: useWorkStatus });

// The activity bar's Search: the workspace search (⌘⇧F).
contributeActivityItem("org.key.search", { id: "search", title: "Search", icon: "search", order: 200, when: "workspace.open" }, {
  current: (cx) => cx.section === "search",
  run: () => window.dispatchEvent(new Event("key:search")),
});

/** `org.key.search.text`: search terms lit up in a text, and a reader's analysis state, for other
 *  plugins' UI (web results, a saved web page's reader). */
export interface SearchText {
  Highlight: typeof Highlight;
  AnalysisStatus: typeof AnalysisStatus;
  working: typeof working;
}
provideSeam<SearchText>("org.key.search", "org.key.search.text", { Highlight, AnalysisStatus, working });
