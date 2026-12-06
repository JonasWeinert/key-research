import { ActionRunError } from "../shared/actions";
import type { UiWindow } from "../shared/actions-ui";

/** The existing shell IPC snapshot keeps its persistence ids and content payloads. */
interface ShellView {
  id: string; title: string; kind?: string; workspaceId?: string;
  content?: { section: string; noteId?: string; sourceId?: string; canvasId?: string; fileId?: string; entityId?: string; record?: { id?: string } };
}
interface ShellSnapshot {
  workspaceId: string;
  groups: { id: string; tabIds: string[]; activeTabId: string | null; size?: number }[];
  tabs: { id: string; groupId: string; title: string; pinned?: boolean; groupTag?: string; views: ShellView[]; panel?: ShellView }[];
  tagGroups?: { id: string; name: string; color: string; collapsed?: boolean }[];
  activeGroupId?: string;
  activeTabId: string | null;
  activeViewId?: string;
}
export function uiWindowSnapshot(windowId: number, state: ShellSnapshot, focused = false): UiWindow {
  return {
    windowId, workspaceId: state.workspaceId, focused,
    ...(state.activeGroupId === undefined ? {} : { activeGroupId: state.activeGroupId }),
    groups: state.groups.map(group => ({ groupId: group.id, tabIds: [...group.tabIds], activeTabId: group.activeTabId, ...(group.size === undefined ? {} : { size: group.size }) })),
    tabs: state.tabs.map(tab => ({ tabId: tab.id, groupId: tab.groupId, title: tab.title, pinned: Boolean(tab.pinned), ...(tab.groupTag ? { groupTag: tab.groupTag } : {}), views: [...tab.views, ...(tab.panel ? [tab.panel] : [])].map(view => {
      const content = view.content;
      const itemId = content?.noteId ?? content?.sourceId ?? content?.canvasId ?? content?.fileId ?? content?.entityId ?? content?.record?.id;
      const itemKind = content?.sourceId ? "source" : content?.fileId ? "file" : content?.section;
      return { viewId: view.id, title: view.title, kind: view.kind ?? "home", workspaceId: view.workspaceId ?? null, ...(itemId && itemKind ? { item: { kind: itemKind, id: itemId } } : {}) };
    }) })),
    ...(state.tagGroups?.length ? { tagGroups: state.tagGroups.map(g => ({ ...g })) } : {}),
    activeTabId: state.activeTabId, activeViewId: state.activeViewId ?? null,
  };
}
/** Used again after async loading: stale groups/workspaces/owners cannot redirect an open. */
export function requireUiOpenTarget(current: UiWindow | undefined, workspaceId: string, groupId: string, owner?: { windowId: number; groupId: string }): void {
  const fail = (message: string): never => { throw new ActionRunError({ action: "ui.tab.open", code: "target_unavailable", message }); };
  if (!current || current.workspaceId !== workspaceId || !current.groups.some(group => group.groupId === groupId)) fail("The specified window, workspace or group is no longer available");
  if (owner && (owner.windowId !== current!.windowId || owner.groupId !== groupId)) fail("This content is already open in another window or group; activate that tab explicitly");
}
