// What the Format dialogs share: the selected shape, reading a shape's JSON, and the current
// surface's placeholders in the master views.
import { query } from "@key/office-kit/dialogs/engine";
import type { EditorController } from "@key/office-kit/state/editor";
import type { SelectionGeometry, ShapeFormat } from "../../engine/protocol";
import type { PptxController } from "../../state/controller";
import { obj, str } from "./params";

export const deckOf = (editor: EditorController) => editor as PptxController;

/** The selected shape the host reports (`format.shape`, or `format.extra.shape`). */
export function selectedShape(editor: EditorController): ShapeFormat | null {
  const f = editor.state.format as { shape?: ShapeFormat; extra?: Record<string, unknown> };
  return f.shape ?? (f.extra?.shape as ShapeFormat | undefined) ?? null;
}

/** The deck's selection (the kit types the DOCX one). */
export const deckSelection = (editor: EditorController) => editor.state.selection as unknown as Partial<SelectionGeometry>;
/** Selected shape ids on the surface: the host's `shapes`, else the handles' ids. */
export function selectedIds(sel: unknown): number[] {
  const s = sel as Partial<SelectionGeometry>;
  if (Array.isArray(s.shapes)) return s.shapes;
  return (s.handles ?? []).map((h) => h.id).filter((id): id is number => typeof id === "number");
}

/** The selected shapes' ids: the request's own `ids`/`id`, else the selection, else the shape being edited. */
export function targetIds(editor: EditorController, seed: Record<string, unknown> = {}): number[] {
  if (Array.isArray(seed.ids)) return seed.ids.filter((x): x is number => typeof x === "number");
  if (typeof seed.id === "number") return [seed.id];
  const sel = deckSelection(editor);
  const ids = selectedIds(sel);
  if (ids.length) return ids;
  const editing = sel.editing?.shape;
  if (typeof editing === "number") return [editing];
  const shape = selectedShape(editor);
  return shape ? [shape.id] : [];
}

/** `shape.inspect`: `{box, shape}` with the model's JSON (null when it fails). */
export async function inspectShape(editor: EditorController, id: number): Promise<Record<string, unknown> | null> {
  try {
    return obj(await query(editor, "shape.inspect", { id }));
  } catch {
    return null;
  }
}

/** The placeholder kinds on the surface being edited (Slide, Handout or Notes Master view): the host
 *  has no query for them, so this selects all on the surface, reads each, and puts the selection back.
 *  Null while text is being edited or when it fails. */
export async function surfacePlaceholderKinds(editor: EditorController): Promise<string[] | null> {
  if (deckSelection(editor).editing) return null;
  const before = selectedIds(editor.state.selection);
  const doc = editor.state.doc;
  try {
    const all = await editor.client.run("cmd.run", { doc, id: "edit.selectAll", params: {} });
    const ids = selectedIds(all.patch.selection);
    const kinds: string[] = [];
    for (const id of ids) {
      const ph = obj(obj((await inspectShape(editor, id))?.shape).ph);
      const kind = str(ph.kind);
      if (kind) kinds.push(kind);
    }
    return kinds;
  } catch {
    return null;
  } finally {
    try {
      const back = await editor.client.run("cmd.run", { doc, id: "edit.select", params: { ids: before } });
      editor.apply(back.patch);
    } catch {
      /* the selection stays as select-all left it */
    }
  }
}
