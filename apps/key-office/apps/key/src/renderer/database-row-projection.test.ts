import { expect, it } from "vitest";
import { RowProjection, rebaseIntent, type RowIntent } from "./database-row-projection";
import type { DatabaseRow } from "./database-client";
const row = (id: string): DatabaseRow => ({ id, rank: "", subject: null, cells: {}, revision: 0, createdAt: 0, updatedAt: 0 });

it("projects inserts, deletes and moves without copying a 50,000-row baseline", () => {
  const actions: RowIntent[] = [
    { kind: "insert", before: { base: 2 }, row: row("new") },
    { kind: "delete", rows: [{ base: 0 }, { base: 3 }] },
    { kind: "move", row: { base: 4 }, before: { added: "new" } },
  ];
  const view = new RowProjection(50_000, actions);
  expect(view.length).toBe(49_999);
  expect(Array.from({ length: 5 }, (_, i) => view.tokenAt(i))).toEqual([{ base: 1 }, { base: 4 }, { added: "new" }, { base: 2 }, { base: 5 }]);
  expect(view.indexOf({ base: 49_999 })).toBe(49_998);
  expect(view.row({ added: "new" })?.id).toBe("new");
});

it("replays later identities correctly when an earlier operation rolls back", () => {
  const first: RowIntent = { kind: "delete", rows: [{ base: 0 }] };
  const second: RowIntent = { kind: "delete", rows: [{ base: 1 }] };
  expect(new RowProjection(4, [first, second]).tokenAt(0)).toEqual({ base: 2 });
  const rollback = new RowProjection(4, [second]);
  expect(Array.from({ length: rollback.length }, (_, i) => rollback.tokenAt(i))).toEqual([{ base: 0 }, { base: 2 }, { base: 3 }]);
});

it("handles a large sparse selection and preserves unselected positions", () => {
  const rows = Array.from({ length: 25_000 }, (_, i) => ({ base: i * 2 }));
  const view = new RowProjection(50_000, [{ kind: "delete", rows }]);
  expect(view.length).toBe(25_000);
  expect(view.tokenAt(0)).toEqual({ base: 1 });
  expect(view.tokenAt(24_999)).toEqual({ base: 49_999 });
});

it("rebases queued row identities after an acknowledged insertion or deletion", () => {
  const inserted: RowIntent = { kind: "insert", before: { base: 2 }, row: row("new") };
  const baseline = new RowProjection(4, [inserted]);
  expect(rebaseIntent({ kind: "move", row: { base: 3 }, before: { added: "new" } }, baseline)).toEqual({ kind: "move", row: { base: 4 }, before: { base: 2 } });
  expect(rebaseIntent({ kind: "delete", rows: [{ base: 0 }, { added: "new" }, { added: "later" }] }, baseline)).toEqual({ kind: "delete", rows: [{ base: 0 }, { base: 2 }, { added: "later" }] });
  const deleted = new RowProjection(4, [{ kind: "delete", rows: [{ base: 0 }, { base: 2 }] }]);
  expect(rebaseIntent({ kind: "delete", rows: [{ base: 1 }, { base: 2 }, { base: 3 }] }, deleted)).toEqual({ kind: "delete", rows: [{ base: 0 }, { base: 1 }] });
});
