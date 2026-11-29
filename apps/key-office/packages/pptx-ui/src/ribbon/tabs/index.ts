// PowerPoint's tabs in its order, the contextual tabs the selection brings up, and the lookups
// the command search and keytips use.
import { findCommand as findCommandIn, searchEntries as searchEntriesIn, type ControlHit, type SearchEntry } from "@key/office-kit/ribbon/search";
import type { TabDef } from "@key/office-kit/ribbon/model";
import type { EditorSnapshot } from "@key/office-kit/state/editor";
import { chartDesign, handoutMaster, notesMaster, pictureFormat, playback, shapeFormat, slideMaster, smartArtDesign, tableDesign, tableLayout } from "./contextual";
import { animations, design, review, slideShow, transitions, view } from "./deck";
import { home, insert } from "./home";
import "./compact";

export { parseLocation, type ControlHit, type SearchEntry } from "@key/office-kit/ribbon/search";

/** The built-in tabs, in PowerPoint's order. */
export const TABS: TabDef[] = [home, insert, design, transitions, animations, slideShow, review, view];
/** Contextual tabs, in the order PowerPoint shows them. */
export const CONTEXTUAL: TabDef[] = [slideMaster, handoutMaster, notesMaster, shapeFormat, pictureFormat, tableDesign, tableLayout, chartDesign, smartArtDesign, playback];
export const ALL_TABS: TabDef[] = [...TABS, ...CONTEXTUAL];

/** Kinds of selected objects (`selection.handles[].kind`, `format.shape.kind`) by context. */
const KIND: Record<string, string> = {
  shape: "shape", textBox: "shape", placeholder: "shape", line: "shape", connector: "shape", group: "shape", ink: "shape", object: "shape",
  picture: "picture", table: "table", cell: "table", cells: "table", chart: "chart", smartArt: "smartArt", media: "media",
};

/** Contexts of the selection: from the host (`format.extra.contexts`), else read from what it sends. */
export function activeContexts(s: EditorSnapshot): Set<string> {
  const out = new Set<string>();
  const sent = s.format.extra?.contexts;
  if (Array.isArray(sent)) for (const c of sent) out.add(String(c));
  else {
    for (const h of s.selection.handles ?? []) if (KIND[h.kind]) out.add(KIND[h.kind]);
    const kind = (s.format.extra?.shape as { kind?: string } | null | undefined)?.kind;
    if (kind && KIND[kind]) out.add(KIND[kind]);
  }
  // A picture is a shape too in PowerPoint only for Picture Format; a table cell's text is the table's.
  const mode = (s.view.extra?.deck as { mode?: string } | undefined)?.mode;
  if (mode === "slideMaster" || mode === "handoutMaster" || mode === "notesMaster") out.add(mode);
  return out;
}

export function visibleTabs(s: EditorSnapshot): { tabs: TabDef[]; contextual: TabDef[] } {
  const ctx = activeContexts(s);
  return { tabs: TABS, contextual: CONTEXTUAL.filter((t) => t.contextual && ctx.has(t.contextual)) };
}

/** The tab a contextual one jumps to when it appears (PowerPoint selects Shape Format etc. at once). */
export function autoSelect(prev: Set<string>, next: Set<string>): string | null {
  const order: [string, string][] = [["slideMaster", "Slide Master"], ["handoutMaster", "Handout Master"], ["notesMaster", "Notes Master"], ["picture", "Picture Format"], ["table", "Table Design"], ["chart", "Chart Design"], ["smartArt", "SmartArt Design"], ["media", "Playback"]];
  for (const [ctx, tab] of order) if (next.has(ctx) && !prev.has(ctx)) return tab;
  return null;
}

/** Every place a command appears (PowerPoint's tabs unless given). */
export function findCommand(id: string, tabs: TabDef[] = ALL_TABS): ControlHit[] {
  return findCommandIn(id, tabs);
}
export function searchEntries(tabs: TabDef[] = ALL_TABS): SearchEntry[] {
  return searchEntriesIn(tabs);
}
