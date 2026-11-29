// Every tab in Word's order, the contextual tabs the selection brings up, and lookups the
// command search and keytips use (which tab and group a command lives in).
import type { EditorSnapshot } from "../../state/editor";
import type { CommandItem, Control, GroupDef, MenuItem, MenuSpec, TabDef } from "../model";
import { chartDesign, equation, headerFooter, outlining, pictureFormat, shapeFormat, smartArtDesign, tableDesign, tableLayout } from "./contextual";
import { home } from "./home";
import { insert } from "./insert";
import { design, draw, layout } from "./page";
import { developer, help, mailings, references, review, view } from "./review";

/** The built-in tabs after File, in Word's order. */
export const TABS: TabDef[] = [home, insert, draw, design, layout, references, mailings, review, view, developer, help];
/** Contextual tabs, in the order Word shows them. */
export const CONTEXTUAL: TabDef[] = [outlining, headerFooter, tableDesign, tableLayout, pictureFormat, shapeFormat, chartDesign, smartArtDesign, equation];
export const ALL_TABS: TabDef[] = [...TABS, ...CONTEXTUAL];

const on = (s: EditorSnapshot, id: string) => s.commands[id]?.enabled === true;

/** Contexts of the selection: from the host (`format.extra.contexts`), else read from what it sends. */
export function activeContexts(s: EditorSnapshot): Set<string> {
  const out = new Set<string>();
  const sent = s.format.extra?.contexts;
  if (Array.isArray(sent)) for (const c of sent) out.add(String(c));
  else {
    for (const h of s.selection.handles ?? []) {
      if (h.kind === "picture") out.add("picture");
      else if (h.kind === "shape" || h.kind === "textBox") out.add("shape");
      else if (h.kind === "chart") out.add("chart");
      else if (h.kind === "equation") out.add("equation");
      else if (h.kind === "cell" || h.kind === "column" || h.kind === "tableMove") out.add("table");
    }
    if (on(s, "table.insertRowAbove") && on(s, "table.selectTable")) out.add("table");
    if (on(s, "equation.exit")) out.add("equation");
    if (on(s, "insert.closeHeader")) out.add("headerFooter");
    if (on(s, "smartArt.addShape")) out.add("smartArt");
  }
  if (out.has("textBox") || out.has("canvas")) out.add("shape");
  if (s.view.mode === "outline") out.add("outline");
  return out;
}

/** Tabs to show for this state: Outlining first after File, the rest after the built-in ones. */
export function visibleTabs(s: EditorSnapshot): { tabs: TabDef[]; contextual: TabDef[] } {
  const ctx = activeContexts(s);
  const contextual = CONTEXTUAL.filter((t) => t.contextual && ctx.has(t.contextual));
  const developerShown = s.commands["developer.designMode"] !== undefined || s.format.extra?.developerTab === true;
  return { tabs: TABS.filter((t) => t !== developer || developerShown), contextual };
}

/** The tab a contextual one jumps to when it appears (Word selects Picture Format etc. at once). */
export function autoSelect(prev: Set<string>, next: Set<string>): string | null {
  const order: [string, string][] = [["equation", "Equation"], ["outline", "Outlining"], ["headerFooter", "Header & Footer"], ["picture", "Picture Format"], ["shape", "Shape Format"], ["chart", "Chart Design"], ["smartArt", "SmartArt Design"]];
  for (const [ctx, tab] of order) if (next.has(ctx) && !prev.has(ctx)) return tab;
  return null;
}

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
export function findCommand(id: string, tabs: TabDef[] = ALL_TABS): ControlHit[] {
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
export function searchEntries(tabs: TabDef[] = ALL_TABS): SearchEntry[] {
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
