// Helpers shared by the layout, table and simple-form dialogs (page setup, line numbers, table tools…).
import type { EditorController } from "../../state/editor";
import { arr, errorText, num, obj, query, runAll } from "../shared";

/** The caret section's page setup as `layout.section` returns it (engine `SectionProps`, camelCase, points). */
export interface SectionProps {
  pageW: number;
  pageH: number;
  landscape: boolean;
  marginTop: number;
  marginBottom: number;
  marginLeft: number;
  marginRight: number;
  header: number;
  footer: number;
  gutter: number;
  titlePage: boolean;
  rtl: boolean;
  valign: "top" | "center" | "justify" | "bottom";
  pageNumStart: number | null;
  pageNumFormat: string;
  lineNumbers: { countBy: number; start: number; distance: number; restart: "page" | "section" | "continuous" } | null;
  docGrid: { type: "default" | "lines" | "linesAndChars" | "snapToChars"; linePitch: number; charSpace: number } | null;
  columns: { count: number; space: number; separator: boolean; widths: [number, number][] };
}

/** The section holding the caret (`layout.section`, a pure engine command). */
export async function readSection(editor: EditorController): Promise<SectionProps> {
  const v = obj(await query(editor, "layout.section"));
  const s = v as unknown as SectionProps;
  return {
    ...s,
    pageW: num(v.pageW, 612)!,
    pageH: num(v.pageH, 792)!,
    landscape: v.landscape === true,
    marginTop: num(v.marginTop, 72)!,
    marginBottom: num(v.marginBottom, 72)!,
    marginLeft: num(v.marginLeft, 72)!,
    marginRight: num(v.marginRight, 72)!,
    gutter: num(v.gutter, 0)!,
    titlePage: v.titlePage === true,
    rtl: v.rtl === true,
    valign: (typeof v.valign === "string" ? v.valign : "top") as SectionProps["valign"],
    pageNumStart: num(v.pageNumStart, null),
    pageNumFormat: typeof v.pageNumFormat === "string" ? v.pageNumFormat : "decimal",
    lineNumbers: v.lineNumbers ? (v.lineNumbers as SectionProps["lineNumbers"]) : null,
    docGrid: v.docGrid ? (v.docGrid as SectionProps["docGrid"]) : null,
  };
}

/** The document's settings (engine `Settings`, camelCase) from the host's `doc.props`; tolerant of
 * `{settings: …}` or the settings at the top level. Empty when the host lacks it. */
export async function readSettings(editor: EditorController): Promise<Record<string, unknown>> {
  try {
    const p = obj(await query(editor, "doc.props"));
    return obj(p.settings ?? p);
  } catch {
    return {};
  }
}

/** Runs a dialog's commands as one undo step when the host offers `cmd.runSteps` (all or nothing),
 * else one after another. */
export async function runSteps(editor: EditorController, commands: [string, unknown?][]): Promise<void> {
  if (commands.length === 0) return;
  if (commands.length === 1) {
    await editor.run(commands[0][0], commands[0][1]);
    return;
  }
  try {
    const run = editor.client.run as unknown as (c: string, a: unknown) => Promise<{ patch?: Parameters<EditorController["apply"]>[0] }>;
    const r = await run.call(editor.client, "cmd.runSteps", { doc: editor.state.doc, commands: commands.map(([id, params]) => ({ id, params })) });
    if (r?.patch) editor.apply(r.patch);
  } catch (e) {
    if (!/unknown|not found|unsupported|no such/i.test(errorText(e))) throw e;
    await runAll(editor, commands);
  }
}

/** UTF-8 length (engine positions count bytes). */
export const utf8Length = (s: string) => new TextEncoder().encode(s).length;

/** A position at another byte offset in the same paragraph. */
export function withOff(pos: unknown, off: number): Record<string, unknown> {
  return { ...obj(pos), off };
}

/** Engine positions in document order (story aside): by path, then offset. */
export function comparePos(a: unknown, b: unknown): number {
  const pa = arr(obj(a).path).map(Number);
  const pb = arr(obj(b).path).map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? -1) - (pb[i] ?? -1);
    if (d) return d;
  }
  return (num(obj(a).off, 0) ?? 0) - (num(obj(b).off, 0) ?? 0);
}

/** The caret's table as the host's `table.info` query describes it (see the dialogs that use it). */
export interface TableInfo {
  /** The caret's cell, 0-based. */
  row: number;
  col: number;
  /** Every cell's plain text, row by row. */
  cells: string[][];
  /** Whether the first row repeats as a header row. */
  headerRow: boolean;
  /** Cell margins in points: top, left, bottom, right (the table's, else its style's, else Word's). */
  cellMargins: [number, number, number, number];
  /** Split Cells: how many cells it would split, the selected rows, the most cells in one selected row,
   * and for one cell its column span and the rows it spans. */
  split: { targets: number; rows: number; perRow: number; span: number; height: number };
}

/** `table.info` (host-provided), or null outside a table / when the host lacks it. */
export async function readTable(editor: EditorController): Promise<TableInfo | null> {
  try {
    const v = obj(await query(editor, "table.info"));
    if (!Object.keys(v).length) return null;
    const split = obj(v.split);
    const m = arr(v.cellMargins).map((x) => num(x, 0)!);
    return {
      row: num(v.row, 0)!,
      col: num(v.col, 0)!,
      cells: arr(v.cells).map((r) => arr(r).map((c) => (typeof c === "string" ? c : ""))),
      headerRow: v.headerRow === true,
      cellMargins: (m.length === 4 ? m : [0, 5.4, 0, 5.4]) as TableInfo["cellMargins"],
      split: { targets: num(split.targets, 1)!, rows: num(split.rows, 1)!, perRow: num(split.perRow, 1)!, span: num(split.span, 1)!, height: num(split.height, 1)! },
    };
  } catch {
    return null;
  }
}

/** Whether the caret is in a table, from command states (table commands are disabled outside one). */
export function inTable(editor: EditorController): boolean {
  const s = editor.state.commands["table.deleteRow"] ?? editor.state.commands["table.split"];
  return s ? s.enabled : true;
}

/** An engine `Rgb` (`[r,g,b]`) or colour string as `#RRGGBB`. */
export function rgbHex(v: unknown): string | null {
  if (Array.isArray(v) && v.length === 3) return "#" + v.map((x) => Number(x).toString(16).padStart(2, "0")).join("").toUpperCase();
  if (typeof v === "string" && /^#?[0-9a-f]{6}$/i.test(v)) return ("#" + v.replace("#", "")).toUpperCase();
  return null;
}
