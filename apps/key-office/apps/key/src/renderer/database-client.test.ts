import { describe, expect, it, vi } from "vitest";
import { DatabaseClient, databaseCommands, type DatabaseApply, type DatabaseOp } from "./database-client";
import type { Invoke } from "./library-api";

const schema = { columns: [{ id: "title", name: "Title", type: "title", config: {} }], titleColumn: "title", views: [] };
const row = (n: number) => ({ id: `r${n}`, rank: `${n}`, subject: null, cells: { title: `Row ${n}` }, revision: 1, createdAt: 0, updatedAt: 0 });
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function fixture() {
  const listeners = new Map<string, (value: unknown) => void>();
  let revision = 1;
  const calls: { command: string; args: Record<string, unknown>; workspaceId?: string }[] = [];
  const invoke: Invoke = async <T>(command: string, args: Record<string, unknown> = {}, workspaceId?: string) => {
    calls.push({ command, args, workspaceId });
    if (command === "store_database_open") return { schema, revision, rowCount: 50_000 } as T;
    if (command === "store_database_window") {
      const offset = args.offset as number;
      return { revision, total: 50_000, groups: [], resolvedRefs: [], rows: Array.from({ length: Math.max(0, Math.min(200, 50_000 - offset)) }, (_, i) => row(offset + i)) } as T;
    }
    throw new Error(command);
  };
  const on = (event: string, fn: (value: unknown) => void) => { listeners.set(event, fn); return () => { listeners.delete(event); }; };
  const commands = databaseCommands(invoke, "w");
  const client = new DatabaseClient(commands, "w", "db", on);
  return { client, commands, calls, listeners, setRevision: (value: number) => { revision = value; } };
}
async function settled() { await new Promise(resolve => setTimeout(resolve, 0)); }

describe("database client", () => {
  it("passes each typed command and its workspace to the host", async () => {
    const calls: unknown[][] = [];
    const invoke: Invoke = async <T>(command: string, args?: Record<string, unknown>, workspaceId?: string) => {
      calls.push([command, args, workspaceId]);
      return null as T;
    };
    const commands = databaseCommands(invoke, "workspace");
    await commands.create("Table");
    await commands.open("db");
    await commands.window("db", {}, 200, 100, "visible");
    await commands.apply("db", 4, [{ type: "setCell", rowId: "row", columnId: "title", value: "New" }]);
    await commands.row("db", "row");
    await commands.resolve([{ kind: "record", id: "db", anchor: "row:row" }]);
    await commands.rankBetween("A", "C");
    await commands.operators(["number"]);
    await commands.residency("db", "putAway");
    await commands.delete("db");
    expect(calls).toEqual([
      ["store_database_create", { title: "Table" }, "workspace"],
      ["store_database_open", { databaseId: "db" }, "workspace"],
      ["store_database_window", { databaseId: "db", view: {}, offset: 200, limit: 100, $priority: "visible" }, "workspace"],
      ["store_database_apply", { databaseId: "db", baseRevision: 4, ops: [{ type: "setCell", rowId: "row", columnId: "title", value: "New" }] }, "workspace"],
      ["store_database_row", { databaseId: "db", rowId: "row" }, "workspace"],
      ["store_database_resolve", { refs: [{ kind: "record", id: "db", anchor: "row:row" }] }, "workspace"],
      ["store_database_rank_between", { left: "A", right: "C" }, "workspace"],
      ["store_database_operators", { types: ["number"] }, "workspace"],
      ["store_database_residency", { databaseId: "db", state: "putAway" }, "workspace"],
      ["store_database_delete", { databaseId: "db" }, "workspace"],
    ]);
  });
  it("requests only nearby windows and bounds its cache while scrolling 50,000 rows", async () => {
    const { client, calls } = fixture();
    client.setViewport({}, 0, 40);
    await client.open();
    await settled();
    expect(client.getWindow(0)?.rows[0].id).toBe("r0");
    for (let offset = 0; offset < 50_000; offset += 200) {
      client.setViewport({}, offset, 40, "visible");
      await settled();
      expect(client.cachedWindowCount).toBeLessThanOrEqual(3);
      expect(client.getWindow(offset)?.rows[0].id).toBe(`r${offset}`);
    }
    expect(client.getWindow(0)).toBeUndefined();
    expect(calls.find(call => call.command === "store_database_window" && call.args.offset === 200)?.args.$priority).toBe("foreground");
    expect(calls.some(call => call.args.$priority === "visible")).toBe(true);
    client.dispose();
  });

  it("refreshes visible ranges on matching database and library events", async () => {
    const { client, calls, listeners, setRevision } = fixture();
    await client.open();
    client.setViewport({}, 600, 30);
    await settled();
    const before = calls.filter(call => call.command === "store_database_window").length;
    listeners.get("database-changed")?.({ workspaceId: "other", databaseId: "db", revision: 2 });
    await settled();
    expect(calls.filter(call => call.command === "store_database_window")).toHaveLength(before);
    setRevision(2);
    listeners.get("database-changed")?.({ workspaceId: "w", databaseId: "db", revision: 2 });
    await settled();
    expect(client.getWindow(600)?.revision).toBe(2);
    expect(calls.filter(call => call.command === "store_database_window").length).toBe(before + 3);
    listeners.get("library-changed")?.(undefined);
    await settled();
    expect(calls.filter(call => call.command === "store_database_window").length).toBe(before + 6);
    client.dispose();
    expect(listeners.size).toBe(0);
  });

  it("shows queued edits immediately and sends each batch at the returned revision", async () => {
    const { client, commands } = fixture();
    await client.open();
    client.setViewport({}, 0, 1);
    await settled();
    const first = deferred<DatabaseApply>();
    const second = deferred<DatabaseApply>();
    const apply = vi.spyOn(commands, "apply").mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const edit = (value: string): DatabaseOp[] => [{ type: "setCell", rowId: "r0", columnId: "title", value }];
    const a = client.apply(edit("First"));
    const b = client.apply(edit("Second"));
    expect(client.getWindow(0)?.rows[0].cells.title).toBe("Second");
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply.mock.calls[0][1]).toBe(1);
    first.resolve({ revision: 2, rows: [], deletedRowIds: [], entry: null });
    await a;
    expect(apply.mock.calls[1][1]).toBe(2);
    second.resolve({ revision: 3, rows: [], deletedRowIds: [], entry: null });
    await b;
    client.dispose();
  });

  it("discards a late response after the viewport moves", async () => {
    const { client, commands } = fixture();
    const slow = deferred<Awaited<ReturnType<typeof commands.window>>>();
    const normal = commands.window;
    vi.spyOn(commands, "window").mockImplementation((id, view, offset, limit, priority) => offset === 0 ? slow.promise : normal(id, view, offset, limit, priority));
    await client.open();
    client.setViewport({}, 0, 1);
    client.setViewport({}, 10_000, 1);
    await settled();
    slow.resolve({ revision: 1, rows: [row(0)], total: 50_000, groups: [], resolvedRefs: [] });
    await settled();
    expect(client.getWindow(0)).toBeUndefined();
    expect(client.cachedWindowCount).toBe(3);
    client.dispose();
  });

  it("exposes the host's filtered total and group metadata for the current view", async () => {
    const { client, commands } = fixture();
    vi.spyOn(commands, "window").mockResolvedValue({ revision: 1, rows: [row(0)], total: 1, groups: [{ value: "Ready", offset: 0, count: 1 }], resolvedRefs: [] });
    await client.open();
    client.setViewport({ group: "status", search: "Ready" }, 0, 1);
    await settled();
    expect(client.rowCount).toBe(1);
    expect(client.databaseRowCount).toBe(50_000);
    expect(client.groups).toEqual([{ value: "Ready", offset: 0, count: 1 }]);
    client.dispose();
  });

  it("rolls back a failed optimistic edit and continues the queue", async () => {
    const { client, commands } = fixture();
    await client.open();
    client.setViewport({}, 0, 1);
    await settled();
    const first = deferred<DatabaseApply>();
    const second = deferred<DatabaseApply>();
    const apply = vi.spyOn(commands, "apply").mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const a = client.apply([{ type: "setCell", rowId: "r0", columnId: "title", value: "Rejected" }]);
    const rejected = expect(a).rejects.toThrow("rejected");
    const b = client.apply([{ type: "setCell", rowId: "r1", columnId: "title", value: "Accepted" }]);
    first.reject(new Error("rejected"));
    await rejected;
    expect(apply.mock.calls[1][1]).toBe(1);
    await settled();
    expect(client.getWindow(0)?.rows[0].cells.title).toBe("Row 0");
    expect(client.getWindow(0)?.rows[1].cells.title).toBe("Accepted");
    second.resolve({ revision: 2, rows: [], deletedRowIds: [], entry: null });
    await b;
    client.dispose();
  });
});
