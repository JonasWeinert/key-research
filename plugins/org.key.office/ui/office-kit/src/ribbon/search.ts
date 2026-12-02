// Walking a ribbon's tabs: where a command sits (keytips, the command search) and every
// searchable control and menu row.
import type { CommandItem, Control, GroupDef, MenuItem, MenuSpec, TabDef } from "./model";

/** `Home › Font › Underline` → `{ tab: "Home", group: "Font" }` (`File`, "" and the like give no group). */
export function parseLocation(location: string): { tab: string; group?: string; rest: string[] } {
  const parts = location.split("›").map((p) => p.trim()).filter(Boolean);
  return { tab: parts[0] ?? "", group: parts[1], rest: parts.slice(2) };
}

export interface ControlHit {
  tab: TabDef;
  group: GroupDef;
  label?: string;
  params?: unknown;
  /** The command's own button (not a row in its menu). */
  direct: boolean;
}

function menuItems(spec: MenuSpec | undefined): CommandItem[] {
  if (!Array.isArray(spec)) return [];
  const out: CommandItem[] = [];
  for (const m of spec as MenuItem[]) {
    if (!m.kind || m.kind === "command") out.push(m as CommandItem);
    else if (m.kind === "submenu") out.push(...menuItems(m.items));
  }
  return out;
}

/** Every place a command appears: its buttons and the rows of static menus. */
export function findCommand(id: string, tabs: TabDef[]): ControlHit[] {
  const hits: ControlHit[] = [];
  for (const tab of tabs)
    for (const group of tab.groups) {
      if (group.launcher?.cmd === id) hits.push({ tab, group, label: group.launcher.tip, params: group.launcher.params, direct: true });
      const walk = (c: Control) => {
        if (c.type === "row" || c.type === "stack") return c.items.forEach(walk);
        if (c.type === "separator") return;
        if (c.cmd === id || c.about === id) hits.push({ tab, group, label: c.label, params: c.params, direct: true });
        const spec = c.type === "split" || c.type === "menu" ? c.menu : c.type === "gallery" ? c.footer : c.type === "color" ? c.extra : undefined;
        for (const m of menuItems(spec)) if (m.cmd === id || m.about === id) hits.push({ tab, group, label: m.label, params: m.params, direct: false });
      };
      group.controls.forEach(walk);
    }
  return hits;
}

/** Commands and labelled menu rows, for the command search: `path` is where they sit. */
export interface SearchEntry {
  label: string;
  path: string;
  cmd: string;
  params?: unknown;
}
export function searchEntries(tabs: TabDef[]): SearchEntry[] {
  const out: SearchEntry[] = [];
  for (const tab of tabs)
    for (const group of tab.groups) {
      const path = `${tab.label ?? tab.name} › ${group.title}`;
      const walk = (c: Control, under?: string) => {
        if (c.type === "row" || c.type === "stack") return c.items.forEach((x) => walk(x, under));
        if (c.type === "separator") return;
        const label = c.label?.replace(/\n/g, " ");
        if (c.cmd && label && c.type !== "menu") out.push({ label, path, cmd: c.cmd, params: c.params });
        const spec = c.type === "split" || c.type === "menu" ? c.menu : c.type === "gallery" ? c.footer : c.type === "color" ? c.extra : undefined;
        const sub = label ? `${path} › ${label}` : path;
        for (const m of menuItems(spec)) if (m.label) out.push({ label: m.label, path: sub, cmd: m.cmd, params: m.params });
      };
      group.controls.forEach((c) => walk(c));
    }
  return out;
}
