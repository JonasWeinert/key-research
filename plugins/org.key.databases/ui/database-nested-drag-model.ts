import type { DatabaseOp, DatabaseViewSpec, databaseCommands } from "../../../apps/key-office/apps/key/src/renderer/database-client";

type Commands = ReturnType<typeof databaseCommands>;
export type NestedDrop = "before" | "inside" | "after";
/** The central half of a row makes a child; its edges place a sibling. */
export function nestedDropZone(y: number, top: number, height: number): NestedDrop {
  const fraction = height > 0 ? (y - top) / height : 0.5;
  return fraction < 0.25 ? "before" : fraction > 0.75 ? "after" : "inside";
}
export async function prepareNestedDrop(commands: Commands, databaseId: string, movingId: string, target: { id: string; parentId: string | null }, zone: NestedDrop): Promise<DatabaseOp[]> {
  if (movingId === target.id) return [];
  if (zone === "inside") return [{ type: "setParent", rowId: movingId, parentId: target.id, after: null }];
  if (zone === "after") return [{ type: "setParent", rowId: movingId, parentId: target.parentId, after: target.id }];
  const view: DatabaseViewSpec = { filter: { kind: "condition", column: "$parent", op: target.parentId ? "is" : "empty", value: target.parentId } };
  const position = await commands.rowPosition(databaseId, target.id, view);
  if (position === null) throw Error("The target row no longer exists.");
  const start = Math.max(0, position - 2);
  const window = await commands.window(databaseId, view, start, position - start + 1);
  if (window.rows[position - start]?.id !== target.id) throw Error("The row order changed. Try again.");
  const previous = window.rows.slice(0, -1).filter(row => row.id !== movingId).at(-1);
  return [{ type: "setParent", rowId: movingId, parentId: target.parentId, after: previous?.id ?? null }];
}
