/** Window plumbing shared by legacy shell controls and explicit catalogue actions. */
import {
  activeWorkspaceTab, addGroupWithTab, findTab, MAX_GROUPS, moveWorkspaceTab,
  pinWorkspaceTab, reorderWorkspaceTab, singleWorkspaceTab, splitWorkspaceTab,
  type GroupSide, type WorkspaceTabsState,
} from "../shared/tab-model";

export interface TabLayoutHost {
  state: WorkspaceTabsState;
}
export interface TabLayoutEffects<W> {
  layout(window: W): void;
  focusShown(window: W): void;
  changed(window: W): void;
  home(window: W): void;
  launcher(): string;
}
export function tabLayoutActions<W extends TabLayoutHost>(effects: TabLayoutEffects<W>) {
  return {
    move(window: W, tabId: string, groupId: string, index?: number) {
      window.state = moveWorkspaceTab(window.state, tabId, groupId, index);
      effects.layout(window);
      effects.focusShown(window);
    },
    split(window: W, tabId: string, groupId: string, side: GroupSide) {
      window.state = splitWorkspaceTab(window.state, tabId, groupId, side);
      effects.layout(window);
      effects.focusShown(window);
    },
    splitRight(window: W, tabId = activeWorkspaceTab(window.state)?.id) {
      const found = tabId ? findTab(window.state, tabId) : undefined;
      if (!found) return effects.home(window);
      if (window.state.groups.length >= MAX_GROUPS) return;
      if (found.group.tabs.length > 1) window.state = splitWorkspaceTab(window.state, found.tab.id, found.group.id, "right");
      else window.state = addGroupWithTab(window.state, singleWorkspaceTab(effects.launcher()), found.group.id, "right");
      effects.layout(window);
      effects.focusShown(window);
    },
    reorder(window: W, tabId: string, index: number) {
      window.state = reorderWorkspaceTab(window.state, tabId, index);
      effects.changed(window);
    },
    pin(window: W, tabId: string, pinned: boolean) {
      window.state = pinWorkspaceTab(window.state, tabId, pinned);
      effects.changed(window);
    },
  };
}
