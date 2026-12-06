// S9: the menu bar keeps every entry the old template in shell-main.ts had (moved ones are still
// on the bar, in their new menu), plugins' menus go with their plugin, and no two entries on the
// bar register the same shortcut.
import { describe, expect, it, vi } from "vitest";
import { projectCommandMenus, type MenuCommand } from "../command-menu";
import { COMMAND_DEFAULTS } from "../../renderer/commands/catalog";
import { manifestDefaults } from "../../renderer/contributions/keybindings";
import { declaredMenubar } from "../../renderer/contributions/menubar";
import { menubarTemplate, menubarTree, TITLED, type MenubarEntry, type MenubarHost, type MenuItem } from "./index";

/** Every entry of the menu bar before S9, by menu (roles by their role name). */
const BEFORE: Record<string, string[]> = {
  Key: ["about", "Key Settings…", "Workspace Settings…", "services", "hide", "hideOthers", "unhide", "quit"],
  File: ["New Tab", "New Window", "Switch Workspace…", "Switch to Workspace", "Open Workspace in New Window", "Workspace Settings…", "New Workspace…", "Open Workspace", "All Workspaces…", "Open…", "Save", "Save As…", "Share…", "Save Page to Library", "Move Tab to New Window", "Close Tab", "Close Other Tabs", "Close Group", "Close Window"],
  Edit: ["Undo", "Redo", "cut", "copy", "paste", "pasteAndMatchStyle", "delete", "selectAll", "Speech", "startSpeaking", "stopSpeaking"],
  View: ["Split Right", "Focus Group", "Move Tab to Group", "Left", "Right", "Equalize Group Widths", "Customise Sidebar…", "Customise Bottom Bar…", "Back", "Forward", "Show Previous Tab", "Show Next Tab", "Show All Tabs", "Pin Tab", "Go to Tab", ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `Tab ${n}`), "Last Tab", "Reload", "toggleDevTools", "resetZoom", "zoomIn", "zoomOut", "togglefullscreen"],
  Go: ["Open Quickly…", "Commands…", "Search Everything…", "Look Up Selection", "Copy Link", "Copy Reference", "Copy In-Text Citation", "Edit Citation", "Open Cited Work", "Send To…", "Show Inspector", "All Highlights", "Reopen Closed Tab", "Keyboard Shortcuts"],
  Window: ["windowMenu"],
};

const host = (): MenubarHost => ({
  platform: "darwin",
  command: vi.fn(),
  emit: vi.fn(),
  workspaceItems: () => [{ label: "No workspaces", enabled: false }],
  launcher: { newWorkspace: vi.fn(), openWorkspaceMenu: () => [], showAll: vi.fn(), windowMenu: () => ({ role: "windowMenu" }) },
  pluginItems: () => [],
  file: { newTab: vi.fn(), newWindow: vi.fn(), open: vi.fn(), save: vi.fn(), savePage: vi.fn(), moveTabToNewWindow: vi.fn(), closeTab: vi.fn(), closeOtherTabs: vi.fn(), closeGroup: vi.fn(), closeWindow: vi.fn() },
  edit: { history: vi.fn() },
  view: { splitRight: vi.fn(), focusGroup: vi.fn(), moveToGroup: vi.fn(), equalizeGroups: vi.fn(), history: vi.fn(), stepTab: vi.fn(), allTabs: vi.fn(), pinTab: vi.fn(), selectTab: vi.fn(), reload: vi.fn() },
  go: { reopenClosed: vi.fn() },
  window: { tabGroups: () => [], canGroupActiveTab: () => true, groupActiveTab: vi.fn(), showGroup: vi.fn(), foldGroup: vi.fn(), renameGroup: vi.fn(), newTabInGroup: vi.fn(), removeGroup: vi.fn() },
});

/** What a window whose plugins are all on sends (contributions/menubar.ts), every command available. */
const allOn = (): MenubarEntry[] =>
  declaredMenubar().map((d) => ({ menu: d.menu, group: d.group, order: d.order, command: d.command, title: d.title ?? d.command, enabled: true }));

/** The commands' default keys, as the renderer reports them (catalog.ts and the manifests). */
function commandsOf(items: readonly MenuItem[]): MenuCommand[] {
  const ids = new Set<string>();
  const walk = (list: readonly MenuItem[]) => list.forEach((i) => { if (i.id?.startsWith("command:")) ids.add(i.id.slice(8)); if (Array.isArray(i.submenu)) walk(i.submenu); });
  walk(items);
  return [...ids].map((id) => ({ id, title: id, keys: COMMAND_DEFAULTS[id]?.keys ?? manifestDefaults(id)?.keys ?? {} }));
}

function bar(entries: readonly MenubarEntry[]) {
  const template = menubarTemplate(host(), entries, []);
  return projectCommandMenus(template, commandsOf(template), {}, "mac", () => {}, TITLED);
}
const names = (items: readonly MenuItem[]): string[] => items.flatMap((i) => [...(i.label ? [i.label] : i.role ? [i.role] : []), ...(Array.isArray(i.submenu) ? names(i.submenu) : [])]);

describe("the menu bar", () => {
  it("keeps every entry it had before S9", () => {
    // As authored (the running app also titles command entries from the renderer's commands).
    const reachable = new Set(names(menubarTemplate(host(), allOn(), [])));
    const missing = Object.entries(BEFORE).flatMap(([menu, list]) => list.filter((n) => !reachable.has(n)).map((n) => `${menu} › ${n}`));
    expect(missing).toEqual([]);
  });

  it("puts the citation entries in Cite and the library's in Library, and drops a plugin's menu with its plugin", () => {
    const full = bar(allOn());
    const menu = (label: string) => full.find((m) => m.label === label);
    expect(names((menu("Cite")?.submenu ?? []) as MenuItem[])).toEqual(["Copy Reference", "Copy In-Text Citation", "Edit Citation", "Open Cited Work"]);
    expect(names((menu("Library")?.submenu ?? []) as MenuItem[])).toContain("All Highlights");
    const withoutCitations = bar(allOn().filter((e) => !["copy-citation", "copy-in-text", "citation.edit", "citation.open-cited"].includes(e.command)));
    expect(withoutCitations.some((m) => m.label === "Cite")).toBe(false);
  });

  it("gives no shortcut to two different things, with Send To on ⌥⌘S apart from Save As", () => {
    // One command in two menus (Workspace Settings… in Key and File) is one thing.
    const keys = new Map<string, Set<string>>();
    const walk = (list: readonly MenuItem[], path: string) =>
      list.forEach((i) => {
        const at = `${path} › ${i.label ?? i.role}`;
        const key = i.accelerator?.toLowerCase().replace("cmdorctrl", "command");
        if (key && i.registerAccelerator !== false) keys.set(key, new Set([...(keys.get(key) ?? []), i.id ?? at]));
        if (Array.isArray(i.submenu)) walk(i.submenu, at);
      });
    const full = bar(allOn());
    walk(full, "");
    expect([...keys].filter(([, at]) => at.size > 1).map(([key, at]) => [key, [...at]])).toEqual([]);
    type Node = ReturnType<typeof menubarTree>[number];
    const all = (list: Node[]): Node[] => list.flatMap((n) => [n, ...all(n.submenu ?? [])]);
    const nodes = all(menubarTree(full));
    const keyOf = (pick: (n: Node) => boolean) => nodes.find(pick)?.accelerator;
    expect(keyOf((n) => n.command === "send-to")).toBe("Command+Alt+S");
    expect(keyOf((n) => n.label === "Save As…")).toBe("CmdOrCtrl+Shift+S");
    expect(keyOf((n) => n.command === "copy-citation")).toBe("Command+Shift+C");
  });

  it("lists the window's tab groups under Window › Tab Groups, each with its chip's entries (S7)", () => {
    const h = host();
    h.window.tabGroups = () => [{ id: "t1", name: "Reading", color: "teal", collapsed: true, tabs: 3 }, { id: "t2", name: "", color: "red", collapsed: false, tabs: 1 }];
    const window = menubarTemplate(h, [], []).find((m) => m.role === "windowMenu")!;
    const groups = (window.submenu as MenuItem[]).find((i) => i.label === "Tab Groups")!;
    const items = groups.submenu as MenuItem[];
    expect(items.map((i) => i.label ?? i.type)).toEqual(["Add Tab to New Group", "separator", "Reading", "Unnamed red group"]);
    expect(names((items[2].submenu as MenuItem[]))).toEqual(["Go to Group", "Show Group's Tabs", "Rename Group…", "New Tab in Group", "Ungroup", "Close Group's 3 Tabs"]);
    (items[2].submenu as MenuItem[])[0].click!({} as never, undefined, {} as never);
    expect(h.window.showGroup).toHaveBeenCalledWith("t1");
    (items[3].submenu as MenuItem[]).at(-1)!.click!({} as never, undefined, {} as never);
    expect(h.window.removeGroup).toHaveBeenCalledWith("t2", true);
  });
});
