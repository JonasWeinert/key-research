// The Window menu: the system's window entries (or the workspaces window's), and S7's Tab Groups
// list for the window in front, each group with the entries of its chip's menu.
import type { MenubarHost, MenuItem, TabGroupEntry } from "./host";

const groupLabel = (g: TabGroupEntry) => g.name || `Unnamed ${g.color} group`;

/** The Tab Groups submenu: a new group for the tab in front, then every group of the window. */
export function tabGroupsMenu(host: MenubarHost): MenuItem {
  const groups = host.window.tabGroups();
  const w = host.window;
  return {
    label: "Tab Groups",
    submenu: [
      { label: "Add Tab to New Group", enabled: w.canGroupActiveTab(), click: () => w.groupActiveTab() },
      ...(groups.length ? [{ type: "separator" as const }] : [{ label: "No tab groups", enabled: false }]),
      ...groups.map((g): MenuItem => ({
        label: groupLabel(g),
        submenu: [
          { label: "Go to Group", click: () => w.showGroup(g.id) },
          { label: g.collapsed ? "Show Group's Tabs" : "Fold Group", click: () => w.foldGroup(g.id, !g.collapsed) },
          { label: "Rename Group…", click: () => w.renameGroup(g.id) },
          { label: "New Tab in Group", click: () => w.newTabInGroup(g.id) },
          { type: "separator" },
          { label: "Ungroup", click: () => w.removeGroup(g.id, false) },
          { label: g.tabs === 1 ? "Close Group's Tab" : `Close Group's ${g.tabs} Tabs`, click: () => w.removeGroup(g.id, true) },
        ],
      })),
    ],
  };
}

/** The Window menu with the Tab Groups list before the system's window list. */
export function windowMenu(host: MenubarHost): MenuItem {
  const base: MenuItem = host.launcher?.windowMenu() ?? { role: "windowMenu" };
  const items: MenuItem[] = Array.isArray(base.submenu)
    ? base.submenu
    : [{ role: "minimize" }, { role: "zoom" }, ...(host.platform === "darwin" ? [{ type: "separator" as const }, { role: "front" as const }] : [{ role: "close" as const }])];
  return { ...base, role: "windowMenu", submenu: [...items, { type: "separator" }, tabGroupsMenu(host)] };
}
