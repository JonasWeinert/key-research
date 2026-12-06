// org.key.search in the renderer: the search tab, the search window, the status bar's
// background-work item, the sidebar's line while the on-device search model downloads and the
// seams the shell and other plugins draw search with (ui/api.ts). All of it leaves while Search
// is off.
import { contributeActivityItem } from "../../../apps/key-office/apps/key/src/renderer/contributions/activity";
import { contributeHost, type AppHostContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { ModelProgressPill, useModelProgress } from "../../../apps/key-office/apps/key/src/renderer/model-progress";
import { contributeView } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import SearchPage from "./SearchPage";
import { contributeStatusItem } from "../../../apps/key-office/apps/key/src/renderer/contributions/status";
import { useWorkStatus } from "./work-status";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { lazy } from "react";
import { Highlight, Snippet as TextSnippet, filterTerms, hasMatch, queryPattern } from "./search-highlight";
import { AnalysisStatus, working } from "./reader-analysis";
import { KindChips } from "./SearchPage";
import { EMPTY_FIND, kindOf, openSearchTab, useFind } from "./global-search";
import { FoundHit, byItem } from "./search-results";
import { SectionHeader, Snippet, collapsedGroups, useCollapsedGroups } from "./search-sections";
import { GROUPS, searchAll, searchTitles } from "./unified-search";
import { ActivityBanner, ActivityPanel, isActive, jobProgress, olderSources, referencesProgress } from "./index-activity";
import { watchSourceProgress } from "./source-progress";
import { usePaletteSearch } from "./palette-search";
import SearchPopup from "./SearchPopup";
import SearchSourceMetadata from "./SearchSourceMetadata";
import { registerLookUp } from "./look-up";
import "./help";
import { SEARCH, type SearchActivity, type SearchFind, type SearchPalette, type SearchPickerSeam, type SearchPopupSeam, type SearchText } from "./api";

export type { SearchActivity, SearchFind, SearchPalette, SearchPickerSeam, SearchPopupSeam, SearchText } from "./api";

registerLookUp();
provideSeam<SearchPickerSeam>(SEARCH, "org.key.search.picker", { SearchPicker: lazy(() => import("./search-picker/SearchPicker").then((m) => ({ default: m.SearchPicker }))) });
provideSeam<SearchFind>(SEARCH, "org.key.search.find", { useFind, EMPTY_FIND, kindOf, filterTerms, queryPattern, byItem, KindChips, FoundHit, SectionHeader, Snippet, useCollapsedGroups, collapsedGroups, GROUPS, searchTitles, searchAll });
provideSeam<SearchActivity>(SEARCH, "org.key.search.activity", { ActivityBanner, ActivityPanel, isActive, jobProgress, referencesProgress, olderSources, watchSourceProgress, SourceMetadata: SearchSourceMetadata });
provideSeam<SearchPalette>(SEARCH, "org.key.search.palette", { usePaletteSearch });
provideSeam<SearchPopupSeam>(SEARCH, "org.key.search.popup", { SearchPopup, openSearchTab });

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

provideSeam<SearchText>(SEARCH, "org.key.search.text", { Highlight, Snippet: TextSnippet, queryPattern, filterTerms, hasMatch, AnalysisStatus, working });

/** The model is shared by every workspace (the kernel's model store), so any host can report it.
 *  It is search's, not AI providers': it stays while that plugin is off. */
function ModelProgressLine({ invoke, workspaceId, workspaces }: AppHostContext) {
  return <ModelProgressPill progress={useModelProgress(invoke, workspaceId || workspaces[0]?.id)} />;
}
contributeHost("org.key.search", { id: "model-progress", slot: "sidebar.footer", order: 10 }, { render: (cx) => <ModelProgressLine {...cx} /> });
