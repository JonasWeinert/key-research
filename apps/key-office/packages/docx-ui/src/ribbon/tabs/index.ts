// Every tab in Word's order, the contextual tabs the selection brings up, and lookups the
// command search and keytips use (which tab and group a command lives in).
import type { EditorSnapshot } from "../../state/editor";
import type { TabDef } from "@key/office-kit/ribbon/model";
import { findCommand as findCommandIn, searchEntries as searchEntriesIn, type ControlHit, type SearchEntry } from "@key/office-kit/ribbon/search";

export { parseLocation, type ControlHit, type SearchEntry } from "@key/office-kit/ribbon/search";
import { chartDesign, equation, headerFooter, outlining, pictureFormat, shapeFormat, smartArtDesign, tableDesign, tableLayout } from "./contextual";
import { home } from "./home";
import { insert } from "./insert";
import { design, draw, layout } from "./page";
import { developer, help, mailings, references, review, view } from "./review";
import "./compact";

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

/** Every place a command appears (Word's tabs unless given). */
export function findCommand(id: string, tabs: TabDef[] = ALL_TABS): ControlHit[] {
  return findCommandIn(id, tabs);
}
export function searchEntries(tabs: TabDef[] = ALL_TABS): SearchEntry[] {
  return searchEntriesIn(tabs);
}
