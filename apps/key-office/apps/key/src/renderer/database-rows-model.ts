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
export async function prepareInsertDatabaseRow(commands: Commands, client: DatabaseClient, after?: { id: string; index: number }, rowId?: string): Promise<DatabaseOp[]> {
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
  return [{ type: "addRow", rank, ...(rowId ? { rowId } : {}) }];
}
export async function insertDatabaseRow(commands: Commands, client: DatabaseClient, after?: { id: string; index: number }, rowId?: string) {
  return client.apply(await prepareInsertDatabaseRow(commands, client, after, rowId));
}
/** Insert adjacent to an identity in manual order, even when the displayed view is sorted. */
export async function prepareAdjacentDatabaseRow(commands: Commands, client: DatabaseClient, rowId: string, below: boolean, newId: string, copy?: { cells: Record<string, unknown>; body: string }, onPosition?: (index: number) => void): Promise<DatabaseOp[]> {
  const position = await commands.rowPosition(client.databaseId, rowId, manual);
  if (position === null) throw new Error("The row no longer exists.");
  onPosition?.(position + (below ? 1 : 0));
  const start = Math.max(0, position - 1);
  const window = await commands.window(client.databaseId, manual, start, 3);
  const index = position - start;
  if (window.rows[index]?.id !== rowId) throw new Error("The row order changed. Try again.");
  const left = below ? window.rows[index].rank : window.rows[index - 1]?.rank ?? null;
  const right = below ? window.rows[index + 1]?.rank ?? null : window.rows[index].rank;
  const rank = await commands.rankBetween(left, right);
  return [{ type: "addRow", rowId: newId, rank, ...(copy ?? {}) }];
}
export async function insertAdjacentDatabaseRow(commands: Commands, client: DatabaseClient, rowId: string, below: boolean, newId: string, copy?: { cells: Record<string, unknown>; body: string }) {
  return client.apply(await prepareAdjacentDatabaseRow(commands, client, rowId, below, newId, copy));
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
export async function prepareMoveDatabaseRow(commands: Commands, client: DatabaseClient, moving: { id: string; index: number }, target: { id: string; index: number }): Promise<DatabaseOp[]> {
  if (moving.id === target.id) return [];
  const start = Math.max(0, target.index - 2);
  const window = await commands.window(client.databaseId, manual, start, target.index - start + 1);
  const targetRow = window.rows[target.index - start];
  if (targetRow?.id !== target.id) throw new Error("The row order changed. Try dragging again.");
  let previous: DatabaseRow | undefined = window.rows[target.index - start - 1];
  if (previous?.id === moving.id) previous = window.rows[target.index - start - 2];
  const rank = await commands.rankBetween(previous?.rank ?? null, targetRow.rank);
  return [{ type: "moveRow", rowId: moving.id, rank }];
}
export async function moveDatabaseRow(commands: Commands, client: DatabaseClient, moving: { id: string; index: number }, target: { id: string; index: number }) {
  const ops = await prepareMoveDatabaseRow(commands, client, moving, target);
  return ops.length ? client.apply(ops) : undefined;
}
export function deleteDatabaseRows(client: DatabaseClient, selected: Map<string, number>) {
  const ops: DatabaseOp[] = [...selected.keys()].map(rowId => ({ type: "deleteRow", rowId }));
  return client.apply(ops);
}
/** This is the library's ordinary, most-recent-operation undo. */
export function undoDatabaseChange(invoke: Invoke, workspaceId: string) {
  return invoke<{ entry: { label: string } | null }>("store_undo", {}, workspaceId);
}
