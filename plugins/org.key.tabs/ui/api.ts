// org.key.tabs's calls: its plugin records (key-tabs: `tabs.bookmark.*`, `tabs.set.*`) and the
// shell's tab recipes (`ui.tab.ref`, `ui.tab.openRef`, `ui.tabs.saved`, `ui.tabs.restore`; `ui.tab.openRef` is S8's).
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/preload-bridge";
import { shellUi, shellWindowId } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import type { UiContext } from "../../../apps/key-office/apps/key/src/shared/actions-ui";

export interface Bookmark {
  id: string;
  title: string;
  /** The tab it reopens (shared/tab-ref.ts `TabRef`). */
  ref: Record<string, unknown>;
  created: number;
}
export interface TabSetSummary {
  id: string;
  name: string;
  tabCount: number;
  created: number;
  updated: number;
}
export interface TabSet {
  id: string;
  name: string;
  tabs: Record<string, unknown>;
  created: number;
  updated: number;
}

export function tabsCalls(workspaceId: string, action: <T>(name: string, params: Record<string, unknown>) => Promise<T> = (name, params) => bridge().action(name, params)) {
  const call = <T,>(name: string, params: Record<string, unknown> = {}) => action<T>(name, { workspaceId, ...params });
  return {
    bookmarks: () => call<Bookmark[]>("tabs.bookmark.list"),
    addBookmark: (title: string, ref: Record<string, unknown>) => call<Bookmark>("tabs.bookmark.add", { title, ref }),
    renameBookmark: (id: string, title: string) => call<Bookmark>("tabs.bookmark.rename", { id, title }),
    removeBookmark: (id: string) => call<{ removed: boolean }>("tabs.bookmark.remove", { id }),
    reorderBookmarks: (ids: string[]) => call<Bookmark[]>("tabs.bookmark.reorder", { ids }),
    sets: () => call<TabSetSummary[]>("tabs.set.list"),
    set: (id: string) => call<TabSet>("tabs.set.get", { id }),
    saveSet: (name: string, tabs: Record<string, unknown>, id?: string) => call<TabSet>("tabs.set.save", { name, tabs, ...(id ? { id } : {}) }),
    renameSet: (id: string, name: string) => call<TabSet>("tabs.set.rename", { id, name }),
    removeSet: (id: string) => call<{ removed: boolean }>("tabs.set.remove", { id }),
  };
}

/** The tab in front in this window. */
export async function activeTabId(): Promise<string | undefined> {
  const windowId = shellWindowId();
  const context = await bridge().action<UiContext>("ui.context", { windowId });
  return context.windows.find((w) => w.windowId === windowId)?.activeTabId ?? undefined;
}

/** Bookmarks `tabId` (the tab in front without one); the bookmark, or why it could not. */
export async function bookmarkTab(workspaceId: string, tabId?: string): Promise<Bookmark> {
  const id = tabId ?? (await activeTabId());
  if (!id) throw Error("No tab to bookmark");
  const { ref, title } = await shellUi.tabRef(id);
  if (!ref) throw Error("Home can't be bookmarked");
  return tabsCalls(workspaceId).addBookmark(title.trim() || "Untitled", ref);
}
