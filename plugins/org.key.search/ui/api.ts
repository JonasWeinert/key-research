// org.key.search's seams, as types other plugins and the shell import with `import type`
// (docs/architecture/plugin-packages.md §4). Each is provided by ui/index.tsx and gone while
// Search is off: a consumer then draws no search, no indexing progress and no lit-up words, and
// a command already under way says Search is off.
import type { ComponentType } from "react";
import type { Highlight, Snippet, filterTerms, hasMatch, queryPattern } from "./search-highlight";
import type { AnalysisStatus, working } from "./reader-analysis";
import type { KindChips } from "./SearchPage";
import type { EMPTY_FIND, kindOf, openSearchTab, useFind } from "./global-search";
import type { FoundHit, byItem } from "./search-results";
import type { SectionHeader, Snippet as SectionSnippet, collapsedGroups, useCollapsedGroups } from "./search-sections";
import type { GROUPS, searchAll, searchTitles } from "./unified-search";
import type { ActivityBanner, ActivityPanel, isActive, jobProgress, olderSources, referencesProgress } from "./index-activity";
import type { watchSourceProgress } from "./source-progress";
import type { usePaletteSearch } from "./palette-search";
import type SearchPopup from "./SearchPopup";
import type SearchSourceMetadata from "./SearchSourceMetadata";
import type { SearchPickerProps } from "./search-picker/SearchPicker";

export type { AnalysisReport } from "./reader-analysis";
export type { Found, Found3, HostFind, SearchGroup, SearchOptions } from "./unified-search";
export type { FindState } from "./global-search";
export type { SourceProgress, StageProgress } from "./source-progress";
export type { PaletteSearch, PaletteSearchArgs } from "./palette-search";

export const SEARCH = "org.key.search";
/** What a control says while the plugin is off. */
export const SEARCH_OFF = "Search is turned off in Settings › Plugins";

/** `org.key.search.find`: the workspace search and its result pieces, for views that search
 *  inside themselves (a note's library panel, the note editor's @ menu, the note pickers). */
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
  Snippet: typeof SectionSnippet;
  useCollapsedGroups: typeof useCollapsedGroups;
  /** Which sections are folded, without a hook (the shell's `useCollapsedGroups`). */
  collapsedGroups: typeof collapsedGroups;
  GROUPS: typeof GROUPS;
  /** Titles at once, then everything (a note picker's two steps). */
  searchTitles: typeof searchTitles;
  searchAll: typeof searchAll;
}

/** `org.key.search.picker`: the search picker, for the citation finder (org.key.citations), which
 *  shows it in cite mode. Loaded the first time a finder opens. */
export interface SearchPickerSeam {
  SearchPicker: ComponentType<SearchPickerProps>;
}

/** `org.key.search.text`: search terms lit up in a text, and a reader's analysis state, for other
 *  plugins' UI (web results, a saved web page's reader, a PDF's reader, the library's results). */
export interface SearchText {
  Highlight: typeof Highlight;
  Snippet: typeof Snippet;
  queryPattern: typeof queryPattern;
  filterTerms: typeof filterTerms;
  hasMatch: typeof hasMatch;
  AnalysisStatus: typeof AnalysisStatus;
  working: typeof working;
}

/** `org.key.search.activity`: indexing as it runs (the Sources banner, Settings' panel, a row's
 *  ring), a source's analysis on its page and a found work's details on Home. */
export interface SearchActivity {
  ActivityBanner: typeof ActivityBanner;
  ActivityPanel: typeof ActivityPanel;
  isActive: typeof isActive;
  jobProgress: typeof jobProgress;
  referencesProgress: typeof referencesProgress;
  olderSources: typeof olderSources;
  watchSourceProgress: typeof watchSourceProgress;
  SourceMetadata: typeof SearchSourceMetadata;
}

/** `org.key.search.palette`: the search half of the shell's palette (Open Quickly, Send to…). */
export interface SearchPalette {
  usePaletteSearch: typeof usePaletteSearch;
}

/** `org.key.search.popup`: the search window (⌘P, ⌘⇧F, ⌘K) and a search opened as a tab. */
export interface SearchPopupSeam {
  SearchPopup: typeof SearchPopup;
  openSearchTab: typeof openSearchTab;
}
