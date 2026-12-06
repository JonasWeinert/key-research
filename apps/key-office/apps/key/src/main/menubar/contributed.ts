// S9: the menus plugins and the editor in front contribute (renderer/contributions/menubar.ts
// sends them): Library, Source, Annotate, Cite, Insert, Format, Table and Tools, and entries
// added to the shell's own menus. A menu with no entries is not on the bar.
import type { MenuItem } from "./host";

export const MENUBAR_MENUS = ["file", "edit", "view", "go", "library", "source", "annotate", "cite", "insert", "format", "table", "tools", "window", "help"] as const;
export type MenubarMenu = (typeof MENUBAR_MENUS)[number];
export const PLUGIN_MENUS: readonly MenubarMenu[] = ["library", "source", "annotate", "cite", "insert", "format", "table", "tools"];
export const MENU_LABELS: Record<MenubarMenu, string> = {
  file: "File", edit: "Edit", view: "View", go: "Go", library: "Library", source: "Source", annotate: "Annotate", cite: "Cite",
  insert: "Insert", format: "Format", table: "Table", tools: "Tools", window: "Window", help: "Help",
};

/** `scoped`: the command works only in a view, editor or surface, which keeps its keys: the
 *  menu shows them without registering them. */
export interface MenubarEntry { menu: MenubarMenu; group: string; submenu?: string; order: number; command: string; title: string; enabled: boolean; scoped?: boolean }

/** Checks what a renderer sent: entries with a known menu, a command id and a title. */
export function menubarEntries(input: unknown): MenubarEntry[] {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 2000).flatMap((raw): MenubarEntry[] => {
    if (!raw || typeof raw !== "object") return [];
    const { menu, group, submenu, order, command, title, enabled, scoped } = raw as Record<string, unknown>;
    if (!(MENUBAR_MENUS as readonly unknown[]).includes(menu) || typeof command !== "string" || !/^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/.test(command) || typeof title !== "string" || !title.trim()) return [];
    return [{
      menu: menu as MenubarMenu, group: typeof group === "string" ? group.slice(0, 80) : "", order: typeof order === "number" && Number.isFinite(order) ? order : 0,
      ...(typeof submenu === "string" && submenu.trim() ? { submenu: submenu.slice(0, 80) } : {}),
      command, title: title.slice(0, 200), enabled: enabled !== false, ...(scoped === true ? { scoped: true } : {}),
    }];
  });
}

/** Contributed entries keep the title the renderer sent (command-menu.ts's `titled`). */
export const TITLED = new WeakSet<object>();

/** One menu's entries: groups (in the order their first entry asks) between separators, an
 *  editor's toolbar groups as submenus. Clicks run the command in the focused window. */
export function contributedItems(entries: readonly MenubarEntry[], run: (command: string) => void): MenuItem[] {
  const groups = new Map<string, MenubarEntry[]>();
  for (const e of [...entries].sort((a, b) => a.order - b.order)) groups.set(e.group, [...(groups.get(e.group) ?? []), e]);
  const item = (e: MenubarEntry): MenuItem => {
    const made: MenuItem = { id: `command:${e.command}`, label: e.title, enabled: e.enabled, ...(e.scoped ? { registerAccelerator: false } : {}), click: () => run(e.command) };
    TITLED.add(made);
    return made;
  };
  const sections = [...groups.values()].map((list) => {
    const out: MenuItem[] = [];
    const subs = new Map<string, MenuItem[]>();
    for (const e of list) {
      if (!e.submenu) { out.push(item(e)); continue; }
      if (!subs.has(e.submenu)) {
        const sub: MenuItem[] = [];
        subs.set(e.submenu, sub);
        out.push({ label: e.submenu, submenu: sub });
      }
      subs.get(e.submenu)!.push(item(e));
    }
    return out;
  });
  return sections.flatMap((s, i) => (i ? [{ type: "separator" as const }, ...s] : s));
}

/** A plugin menu for the bar, or none when nothing is in it. */
export function contributedMenu(menu: MenubarMenu, entries: readonly MenubarEntry[], run: (command: string) => void): MenuItem | undefined {
  const mine = entries.filter((e) => e.menu === menu);
  return mine.length ? { label: MENU_LABELS[menu], submenu: contributedItems(mine, run) } : undefined;
}

/** A shell menu with the entries plugins added to it, after a separator. */
export function withContributions(menu: MenuItem, which: MenubarMenu, entries: readonly MenubarEntry[], run: (command: string) => void): MenuItem {
  const mine = entries.filter((e) => e.menu === which);
  if (!mine.length || !Array.isArray(menu.submenu)) return menu;
  return { ...menu, submenu: [...menu.submenu, { type: "separator" }, ...contributedItems(mine, run)] };
}
