/** Shell controls supply explicit ids; menus/windows retain their separate shell verbs. */
import type { TabsApi, TabDrop } from "./tab-strip";
import { tabMenuOffer } from "./tab-menu";
import { validateUiAction, type UiActionName, type UiActionParams, type UiWindow } from "../shared/actions-ui";

export interface ShellLayoutBridge {
  tabAction(action: string, params?: Record<string, unknown>): Promise<unknown>;
  action<T>(name: string, params: Record<string, unknown>): Promise<T>;
}
export function shellLayoutApi(bridge: ShellLayoutBridge, windowId?: number) {
  const run = async <K extends UiActionName>(name: K, params: Omit<UiActionParams[K], "windowId">) =>
    bridge.action<UiWindow>(name, validateUiAction(name, { windowId, ...params }) as Record<string, unknown>);
  return {
    splitRight: (tabId: string | null | undefined) => run("ui.tab.split", { tabId: tabId ?? "", direction: "right" }),
    focusGroup: (groupId: string) => run("ui.group.focus", { groupId }),
    resize: (groupIds: string[], sizes: number[], done: boolean) => run("ui.group.resize", { groupIds, sizes, done }),
    equalize: () => run("ui.group.equalize", {}),
    history: (viewId: string, step: -1 | 1) => run("ui.pane.navigate", { viewId, step }),
    reorder: (tabId: string, index: number) => run("ui.tab.reorder", { tabId, index }),
    dropTab: (drop: TabDrop) => drop.kind === "move"
      ? run("ui.tab.move", { tabId: drop.tabId, groupId: drop.groupId, index: drop.index })
      : run("ui.tab.split", { tabId: drop.tabId, groupId: drop.groupId, direction: drop.side }),
  };
}
export function groupTabsApi(bridge: ShellLayoutBridge, windowId: number | undefined, groupId: string): TabsApi {
  const layout = shellLayoutApi(bridge, windowId);
  return {
    activate: tabId => bridge.tabAction("activate", { tabId }),
    close: tabId => bridge.tabAction("close", { tabId }),
    reorder: layout.reorder,
    dropTab: layout.dropTab,
    showNewMenu: () => bridge.tabAction("new", { groupId }),
    showMenu: (x, y) => bridge.tabAction("tab-menu", { x, y, groupId }),
    showTabMenu: (tabId, x, y) => { const contributed = tabMenuOffer(tabId); return bridge.tabAction("tab-context-menu", { tabId, x, y, ...(contributed ? { contributed } : {}) }); },
    tearOff: tabId => bridge.tabAction("tear-off", { tabId }),
    showTagMenu: (tagId, x, y) => bridge.tabAction("tab-group-menu", { groupTag: tagId, x, y }),
    updateTag: (tagId, patch) => bridge.action<UiWindow>("ui.tabGroup.update", validateUiAction("ui.tabGroup.update", { windowId, groupTag: tagId, ...patch }) as Record<string, unknown>),
    notifyChromePressed: () => { void bridge.tabAction("chrome-pressed"); },
  };
}
