import type { DatabaseClient, DatabaseOp, DatabaseRef, DatabaseRow, DatabaseViewSpec, databaseCommands } from "./database-client";
import type { Invoke } from "./library-api";

type Commands = ReturnType<typeof databaseCommands>;
const manual: DatabaseViewSpec = {};
async function lastRank(commands: Commands, client: DatabaseClient): Promise<string | null> {
  let count = client.databaseRowCount ?? 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    const window = await commands.window(client.databaseId, manual, Math.max(0, count - 1), 1);
    if (window.total === 0) return null;
    if (window.total === count && window.rows.length) return window.rows[0].rank;
    count = window.total;
  }
  throw new Error("The row order is changing. Try again.");
}

/** Row selection keeps identities, not fetched windows. Modifier-click toggles membership. */
export function selectDatabaseRow(selected: Map<string, number>, id: string, index: number, toggle: boolean): Map<string, number> {
  const next = toggle ? new Map(selected) : new Map<string, number>();
  if (toggle && next.has(id)) next.delete(id); else next.set(id, index);
  return next;
}

/** Positions come from host windows; rank construction stays in the store. */
export async function insertDatabaseRow(commands: Commands, client: DatabaseClient, after?: { id: string; index: number }) {
  let left: string | null = null, right: string | null = null;
  if (after) {
    const window = await commands.window(client.databaseId, manual, after.index, 2);
    if (window.rows[0]?.id !== after.id) throw new Error("The row order changed. Select the row again.");
    left = window.rows[0].rank;
    right = window.rows[1]?.rank ?? null;
  } else {
    left = await lastRank(commands, client);
  }
  const rank = await commands.rankBetween(left, right);
  return client.apply([{ type: "addRow", rank }]);
}
export async function insertBoundDatabaseRows(commands: Commands, client: DatabaseClient, subjects: DatabaseRef[]) {
  if (!subjects.length) return;
  if (subjects.some(subject => subject.anchor)) throw new Error("Choose whole items for bound rows.");
  let rank = await lastRank(commands, client);
  const ops: DatabaseOp[] = [];
  for (const subject of subjects) {
    rank = await commands.rankBetween(rank, null);
    ops.push({ type: "addRow", rank, subject });
  }
  return client.apply(ops);
}

/** Move before a target in the current manual ordering, excluding the moved row. */
export async function moveDatabaseRow(commands: Commands, client: DatabaseClient, moving: { id: string; index: number }, target: { id: string; index: number }) {
  if (moving.id === target.id) return;
  const start = Math.max(0, target.index - 2);
  const window = await commands.window(client.databaseId, manual, start, target.index - start + 1);
  const targetRow = window.rows[target.index - start];
  if (targetRow?.id !== target.id) throw new Error("The row order changed. Try dragging again.");
  let previous: DatabaseRow | undefined = window.rows[target.index - start - 1];
  if (previous?.id === moving.id) previous = window.rows[target.index - start - 2];
  const rank = await commands.rankBetween(previous?.rank ?? null, targetRow.rank);
  return client.apply([{ type: "moveRow", rowId: moving.id, rank }]);
}
export function deleteDatabaseRows(client: DatabaseClient, selected: Map<string, number>) {
  const ops: DatabaseOp[] = [...selected.keys()].map(rowId => ({ type: "deleteRow", rowId }));
  return client.apply(ops);
}
/** This is the library's ordinary, most-recent-operation undo. */
export function undoDatabaseChange(invoke: Invoke, workspaceId: string) {
  return invoke<{ entry: { label: string } | null }>("store_undo", {}, workspaceId);
}
