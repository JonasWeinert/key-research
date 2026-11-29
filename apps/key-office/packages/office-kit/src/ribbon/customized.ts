// The user's ribbon (File › Options › Customize Ribbon, kept by the engine: host query
// `ribbonLayout`) over the built-in tabs: tab order, hidden tabs, custom tabs, and custom groups
// after a tab's own groups, each command a button.
import { big, small, stack, type Control, type GroupDef, type TabDef } from "./model";

export interface RibbonLayout {
  tabs: { name: string; custom: boolean; hidden: boolean; groups: { name: string; commands: string[] }[] }[];
  qat: string[];
  ribbonDefault: boolean;
  qatDefault: boolean;
}

/** The host's `ribbonLayout` answer, or null when it isn't one. */
export function parseLayout(v: unknown): RibbonLayout | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!Array.isArray(o.tabs)) return null;
  const s = (x: unknown) => (typeof x === "string" ? x : "");
  return {
    tabs: o.tabs.map((t) => {
      const x = (t ?? {}) as Record<string, unknown>;
      const groups = Array.isArray(x.groups) ? x.groups : [];
      return {
        name: s(x.name),
        custom: x.custom === true,
        hidden: x.hidden === true,
        groups: groups.map((g) => {
          const y = (g ?? {}) as Record<string, unknown>;
          return { name: s(y.name), commands: (Array.isArray(y.commands) ? y.commands : []).filter((c): c is string => typeof c === "string") };
        }),
      };
    }),
    qat: (Array.isArray(o.qat) ? o.qat : []).filter((c): c is string => typeof c === "string"),
    ribbonDefault: o.ribbonDefault !== false,
    qatDefault: o.qatDefault !== false,
  };
}

/** A custom group: up to three commands as large buttons, more as stacks of three small ones. */
export function customGroup(tab: string, name: string, commands: string[]): GroupDef {
  const controls: Control[] = commands.length <= 3 ? commands.map((c) => big(c)) : [];
  if (commands.length > 3) for (let i = 0; i < commands.length; i += 3) controls.push(stack(...commands.slice(i, i + 3).map((c) => small(c))));
  return { id: `custom:${tab}:${name}`, title: name, icon: "more", controls };
}

/** The visible built-in tabs as the layout orders, hides and extends them. Built-in tabs the layout
 *  doesn't name (shown by the state, like Developer) keep their place at the end. */
export function applyLayout(tabs: TabDef[], layout: RibbonLayout | null): TabDef[] {
  if (!layout || layout.ribbonDefault) return tabs;
  const out: TabDef[] = [];
  let k = 0;
  for (const entry of layout.tabs) {
    const groups = entry.groups.map((g) => customGroup(entry.name, g.name, g.commands));
    if (entry.custom) {
      if (!entry.hidden) out.push({ name: entry.name, keytip: `Y${++k}`, groups });
      continue;
    }
    const tab = tabs.find((t) => t.name === entry.name);
    if (!tab || entry.hidden) continue;
    out.push(groups.length ? { ...tab, groups: [...tab.groups, ...groups] } : tab);
  }
  for (const t of tabs) if (!layout.tabs.some((e) => e.name === t.name)) out.push(t);
  return out;
}
