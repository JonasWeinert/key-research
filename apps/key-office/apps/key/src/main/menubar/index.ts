// S9: the menu bar. The shell owns its skeleton (Key, File, Edit, View, Go, Window, Help), one
// file per menu here; Library, Source, Annotate, Cite and Tools belong to their plugins and go
// when the plugin is off; Insert, Format and Table come from the editor of the tab in front.
// Entries naming a command (`command:<id>`) are projected through the command system
// (command-menu.ts), so the palette, the keymap and the menu stay one list.
import { contributedMenu, PLUGIN_MENUS, withContributions, type MenubarEntry } from "./contributed";
import { editMenu } from "./edit";
import { fileMenu } from "./file";
import { goMenu } from "./go";
import type { MenubarHost, MenuItem } from "./host";
import { keyMenu } from "./key";
import { viewMenu } from "./view";
import { windowMenu } from "./window";

export type { MenubarHost, MenuItem, TabGroupEntry } from "./host";
export { menubarEntries, TITLED, type MenubarEntry } from "./contributed";

/** The bar's menus before command projection: `help` is the Help menu (command-menu.ts's
 *  helpMenu), placed last. */
export function menubarTemplate(host: MenubarHost, entries: readonly MenubarEntry[], help: MenuItem[]): MenuItem[] {
  const run = (command: string) => host.command(command);
  return [
    keyMenu(host),
    withContributions(fileMenu(host), "file", entries, run),
    withContributions(editMenu(host), "edit", entries, run),
    withContributions(viewMenu(host), "view", entries, run),
    withContributions(goMenu(host), "go", entries, run),
    ...PLUGIN_MENUS.flatMap((menu) => contributedMenu(menu, entries, run) ?? []),
    // S7: Window lists the tab groups, and plugins add to it too (Tab Bookmarks…, Tab Sets…).
    withContributions(windowMenu(host), "window", entries, run),
    ...help,
  ];
}

/** The menu bar as data (ui.menubar.get): titles, command ids, shortcuts and states, without
 *  the click handlers. */
export interface MenubarNode {
  label: string;
  id?: string;
  command?: string;
  role?: string;
  accelerator?: string;
  enabled: boolean;
  checked?: boolean;
  submenu?: MenubarNode[];
}
export function menubarTree(items: readonly MenuItem[]): MenubarNode[] {
  return items.flatMap((item): MenubarNode[] => {
    if (item.type === "separator") return [];
    const label = item.label ?? (item.role ? roleLabel(item.role) : "");
    const command = item.id?.startsWith("command:") ? item.id.slice(8) : undefined;
    return [{
      label,
      ...(item.id ? { id: item.id } : {}),
      ...(command ? { command } : {}),
      ...(item.role ? { role: item.role } : {}),
      ...(item.accelerator ? { accelerator: item.accelerator } : {}),
      enabled: item.enabled !== false,
      ...(item.type === "checkbox" || item.type === "radio" ? { checked: !!item.checked } : {}),
      ...(Array.isArray(item.submenu) ? { submenu: menubarTree(item.submenu) } : {}),
    }];
  });
}
const roleLabel = (role: string) => role.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());
