// org.key.search in the renderer: the search tab, the status bar's background-work item and the
// sidebar's line while the on-device search model downloads.
import { contributeActivityItem } from "../contributions/activity";
import { contributeHost, type AppHostContext } from "../contributions/hosts";
import { ModelProgressPill, useModelProgress } from "../model-progress";
import { contributeView } from "../contributions/views";
import SearchPage from "../SearchPage";
import { contributeStatusItem } from "../contributions/status";
import { useWorkStatus } from "../work-status";
import { provideSeam } from "../contributions/seams";
import { lazy, type ComponentType } from "react";
import type { SearchPickerProps } from "../search-picker/SearchPicker";
import { Highlight } from "../search-highlight";
import { AnalysisStatus, working } from "../reader-analysis";
import { KindChips } from "../SearchPage";
import { EMPTY_FIND, kindOf, useFind } from "../global-search";
import { filterTerms, queryPattern } from "../search-highlight";
import { FoundHit, byItem } from "../search-results";
import { SectionHeader, Snippet, useCollapsedGroups } from "../search-sections";

/** `org.key.search.find`: the workspace search and its result pieces, for views that search
 *  inside themselves (a note's library panel, the note editor's @ menu). */
export interface SearchFind {
  useFind: typeof useFind;
  EMPTY_FIND: typeof EMPTY_FIND;
  kindOf: typeof kindOf;
  filterTerms: typeof filterTerms;
  queryPattern: typeof queryPattern;
  byItem: typeof byItem;
  KindChips: typeof KindChips;
  FoundHit: typeof FoundHit;
  /** The grouped sections (titles, text, meaning): their headers, snippets and folding. */
  SectionHeader: typeof SectionHeader;
  Snippet: typeof Snippet;
  useCollapsedGroups: typeof useCollapsedGroups;
}
/** `org.key.search.picker`: the search picker, for the citation finder (org.key.citations), which
 *  shows it in cite mode. Loaded the first time a finder opens. */
export interface SearchPickerSeam {
  SearchPicker: ComponentType<SearchPickerProps>;
}
provideSeam<SearchPickerSeam>("org.key.search", "org.key.search.picker", { SearchPicker: lazy(() => import("../search-picker/SearchPicker").then((m) => ({ default: m.SearchPicker }))) });
provideSeam<SearchFind>("org.key.search", "org.key.search.find", { useFind, EMPTY_FIND, kindOf, filterTerms, queryPattern, byItem, KindChips, FoundHit, SectionHeader, Snippet, useCollapsedGroups });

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

/** The model is shared by every workspace (the kernel's model store), so any host can report it.
 *  It is search's, not AI providers': it stays while that plugin is off. */
function ModelProgressLine({ invoke, workspaceId, workspaces }: AppHostContext) {
  return <ModelProgressPill progress={useModelProgress(invoke, workspaceId || workspaces[0]?.id)} />;
}
contributeHost("org.key.search", { id: "model-progress", slot: "sidebar.footer", order: 10 }, { render: (cx) => <ModelProgressLine {...cx} /> });
