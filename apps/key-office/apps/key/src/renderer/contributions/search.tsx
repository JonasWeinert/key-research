// The shell's way to org.key.search (plugins/org.key.search/ui/api.ts): the seams it provides,
// read when used, so the search window, the palette's results, indexing progress and lit-up words
// are there while the plugin is on and leave (plain text, the commands only, no progress) while it
// is off. Hooks here keep the same hooks either way and follow the plugin as it comes and goes.
import { useEffect, useState, type ComponentProps } from "react";
import { seam, useSeam } from "./seams";
import type { SearchActivity, SearchFind, SearchGroup, SearchPalette, SearchPopupSeam, SearchText, SourceProgress } from "../../../../../../../plugins/org.key.search/ui/api";
import { snippetParts, type Invoke } from "../library-api";

export const SEARCH_OFF = "Search is turned off in Settings › Plugins";

export const searchText = () => seam<SearchText>("org.key.search.text");
export const searchFind = () => seam<SearchFind>("org.key.search.find");
export const useSearchText = () => useSeam<SearchText>("org.key.search.text");
export const useSearchFind = () => useSeam<SearchFind>("org.key.search.find");
export const useSearchActivity = () => useSeam<SearchActivity>("org.key.search.activity");
export const useSearchPalette = () => useSeam<SearchPalette>("org.key.search.palette");
export const useSearchPopup = () => useSeam<SearchPopupSeam>("org.key.search.popup");

// Lit-up words: plain text while Search is off.
export function Highlight(props: ComponentProps<SearchText["Highlight"]>) {
  const text = useSearchText();
  if (text) return <text.Highlight {...props} />;
  return props.text ? <>{props.text}</> : null;
}
export function Snippet(props: ComponentProps<SearchText["Snippet"]>) {
  const text = useSearchText();
  if (text) return <text.Snippet {...props} />;
  return <>{snippetParts(props.snippet).map((part) => part.text).join("")}</>;
}
export const queryPattern: SearchText["queryPattern"] = (...queries) => searchText()?.queryPattern(...queries);
export const filterTerms: SearchText["filterTerms"] = (filters) => searchText()?.filterTerms(filters) ?? "";
export const hasMatch: SearchText["hasMatch"] = (text, pattern) => searchText()?.hasMatch(text, pattern) ?? false;

// A reader's analysis (a PDF's references header): nothing while Search is off.
export function AnalysisStatus(props: ComponentProps<SearchText["AnalysisStatus"]>) {
  const text = useSearchText();
  return text ? <text.AnalysisStatus {...props} /> : null;
}
export const analysisWorking: SearchText["working"] = (report) => searchText()?.working(report) ?? false;

// The result sections: their headers and which are folded.
export function SectionHeader(props: ComponentProps<SearchFind["SectionHeader"]>) {
  const find = useSearchFind();
  return find ? <find.SectionHeader {...props} /> : null;
}
const NO_GROUPS: SearchGroup[] = [];
/** The sections in their order; none while Search is off (nothing is found then). */
export const searchGroups = (): SearchGroup[] => searchFind()?.GROUPS ?? NO_GROUPS;
/** Which sections are folded, shared with every search in the window. */
export function useCollapsedGroups() {
  const find = useSearchFind();
  const [collapsed, setCollapsed] = useState<SearchGroup[]>(() => find?.collapsedGroups.read() ?? NO_GROUPS);
  useEffect(() => {
    if (!find) return;
    setCollapsed(find.collapsedGroups.read());
    return find.collapsedGroups.subscribe(setCollapsed);
  }, [find]);
  return { collapsed, toggle: (group: SearchGroup, open?: boolean) => find?.collapsedGroups.toggle(group, open) };
}

// Indexing as it runs: nothing while Search is off.
export function ActivityBanner(props: ComponentProps<SearchActivity["ActivityBanner"]>) {
  const activity = useSearchActivity();
  return activity ? <activity.ActivityBanner {...props} /> : null;
}
export function ActivityPanel(props: ComponentProps<SearchActivity["ActivityPanel"]>) {
  const activity = useSearchActivity();
  return activity ? <activity.ActivityPanel {...props} /> : null;
}
export function SourceMetadata(props: ComponentProps<SearchActivity["SourceMetadata"]>) {
  const activity = useSearchActivity();
  return activity ? <activity.SourceMetadata {...props} /> : null;
}
const activitySeam = () => seam<SearchActivity>("org.key.search.activity");
export const isIndexing: SearchActivity["isActive"] = (a) => activitySeam()?.isActive(a) ?? false;
export const jobProgress: SearchActivity["jobProgress"] = (...args) => activitySeam()?.jobProgress(...args);
export const referencesProgress: SearchActivity["referencesProgress"] = (...args) => activitySeam()?.referencesProgress(...args);
export const olderSources: SearchActivity["olderSources"] = (backfill) => activitySeam()?.olderSources(backfill) ?? 0;

const NO_PROGRESS: SourceProgress = {};
/** A PDF source's indexing and references as they run, for its page; nothing while Search is off. */
export function useSourceProgress(invoke: Invoke, workspaceId: string, sourceId: string, kind: string | undefined, indexStatus: string | undefined): SourceProgress {
  const activity = useSearchActivity();
  const [progress, setProgress] = useState<SourceProgress>(NO_PROGRESS);
  useEffect(() => {
    if (kind !== "pdf" || !activity) return setProgress(NO_PROGRESS);
    return activity.watchSourceProgress(invoke, workspaceId, sourceId, setProgress);
    // indexStatus: a re-run or a new file starts polling again.
  }, [activity, invoke, workspaceId, sourceId, kind, indexStatus]);
  return progress;
}
