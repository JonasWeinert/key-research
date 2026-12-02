// Table Layout › Merge Cells (`table.merge` on the ribbon, no params): the engine takes the cell
// range (`from`, `to`); the selected range is `document.inspect`'s `selection.cells`
// (`[table id, [r, c], [r, c]]`). One cell selected: nothing to merge, said so.
import { query } from "@key/office-kit/dialogs/engine";
import type { EditorController } from "@key/office-kit/state/editor";
import { registerUiCommand } from "../../state/controller";

type Cell = [number, number];
const isCell = (v: unknown): v is Cell => Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === "number");

/** The merge params for a `selection.cells` answer, or null when it isn't a range of several cells. */
export function mergeParams(cells: unknown): { id: number; from: Cell; to: Cell } | null {
  if (!Array.isArray(cells) || cells.length < 3 || typeof cells[0] !== "number" || !isCell(cells[1]) || !isCell(cells[2])) return null;
  const [id, a, b] = cells as [number, Cell, Cell];
  if (a[0] === b[0] && a[1] === b[1]) return null;
  return { id, from: [Math.min(a[0], b[0]), Math.min(a[1], b[1])], to: [Math.max(a[0], b[0]), Math.max(a[1], b[1])] };
}

registerUiCommand("table.merge", async (editor: EditorController, params?: unknown) => {
  const p = (params ?? {}) as Record<string, unknown>;
  let run: unknown = params;
  if (!isCell(p.from) || !isCell(p.to)) {
    const doc = (await query(editor, "document.inspect", {})) as { selection?: { cells?: unknown } } | null;
    const range = mergeParams(doc?.selection?.cells);
    if (!range) {
      editor.host.notify?.("Select two or more cells to merge.", "info");
      return;
    }
    run = { ...p, ...range };
  }
  const { patch } = await editor.client.run("cmd.run", { doc: editor.state.doc, id: "table.merge", params: run });
  editor.apply(patch);
});
