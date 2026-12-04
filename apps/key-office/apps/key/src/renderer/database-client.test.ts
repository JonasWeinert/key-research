import { describe, expect, it, vi } from "vitest";
import { DatabaseClient, databaseCommands, applySchemaOps, type DatabaseApply, type DatabaseOp, type DatabaseActionRun } from "./database-client";
import type { Invoke } from "./library-api";
import { databaseActionRunner } from "./database-specimen-actions";

const schema = { columns: [{ id: "title", name: "Title", type: "title", config: {} }], titleColumn: "title", views: [] };
const row = (n: number) => ({ id: `r${n}`, rank: `${n}`, subject: null, cells: { title: `Row ${n}` }, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false });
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
  const commands = databaseCommands("w", databaseActionRunner(invoke) as DatabaseActionRun);
  const client = new DatabaseClient(commands, "w", "db", on);
  return { client, commands, calls, listeners, setRevision: (value: number) => { revision = value; } };
}
async function settled() { await new Promise(resolve => setTimeout(resolve, 0)); }

describe("database client", () => {
  it("does not redraw views for a scroll inside the windows it holds", async () => {
    const { client } = fixture();
    client.setViewport({}, 0, 40);
    await client.open();
    await settled();
    const redraws = vi.fn();
    client.subscribe(redraws);
    for (let offset = 1; offset < 120; offset += 7) client.setViewport({}, offset, 40);
    expect(redraws).not.toHaveBeenCalled();
    // Another view is something to show.
    client.setViewport({ sorts: [{ column: "title", descending: true }] }, 0, 40);
    expect(redraws).toHaveBeenCalled();
  });
  it("holds library-wide refreshes while the rows scroll and makes them one once scrolling pauses", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
    try {
      const { client, calls, listeners } = fixture();
      client.setViewport({}, 0, 40);
      await client.open();
      await vi.advanceTimersByTimeAsync(0);
      const opens = () => calls.filter(c => c.command === "store_database_open").length;
      const before = opens();
      // Scrolling: indexing's library changes arrive between frames.
      for (let offset = 1; offset < 60; offset += 3) {
        client.setViewport({}, offset, 40);
        listeners.get("library-sources-changed")?.({ workspaceId: "w" });
        listeners.get("library-changed")?.(undefined);
        await vi.advanceTimersByTimeAsync(16);
      }
      expect(opens()).toBe(before);
      await vi.advanceTimersByTimeAsync(500);
      expect(opens()).toBe(before + 1);
      // Still rows: a change refreshes at once.
      listeners.get("library-changed")?.(undefined);
      await vi.advanceTimersByTimeAsync(0);
      expect(opens()).toBe(before + 2);
      client.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
  it("passes each typed command and its workspace to the host", async () => {
    const calls: unknown[][] = [];
    const invoke: Invoke = async <T>(command: string, args?: Record<string, unknown>, workspaceId?: string) => {
      calls.push([command, args, workspaceId]);
      return null as T;
    };
    const commands = databaseCommands("workspace", databaseActionRunner(invoke) as DatabaseActionRun);
    await commands.create("Table");
    await commands.open("db");
    await commands.window("db", {}, 200, 100, "visible");
    await commands.window("db", { group: "status" }, 0, 30, "visible", "ready");
    await commands.suggestions("db", "task");
    await commands.apply("db", 4, [{ type: "setCell", rowId: "row", columnId: "title", value: "New" }]);
    await commands.rowIds("db", {}, 10, 20);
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
      ["store_database_window", { databaseId: "db", view: { group: "status" }, offset: 0, limit: 30, $priority: "visible", group: "ready" }, "workspace"],
      ["store_database_suggestions", { databaseId: "db", search: "task" }, "workspace"],
      ["store_database_apply", { databaseId: "db", baseRevision: 4, ops: [{ type: "setCell", rowId: "row", columnId: "title", value: "New" }] }, "workspace"],
      ["store_database_row_ids", { databaseId: "db", view: {}, offset: 10, limit: 20 }, "workspace"],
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
      expect(client.rowAt(offset)?.row.id).toBe(`r${offset}`);
    }
    expect(client.getWindow(0)).toBeUndefined();
    expect(calls.find(call => call.command === "store_database_window" && call.args.offset === 200)?.args.$priority).toBe("foreground");
    expect(calls.some(call => call.args.$priority === "visible")).toBe(true);
    client.dispose();
  });

  it("keeps group reference labels available from the current bounded window", async () => {
    const { client, commands } = fixture();
    const ref = { kind: "record", id: "db", anchor: "row:a", title: "Tasks", anchorLabel: "A", exists: true };
    vi.spyOn(commands, "window").mockImplementation(async (_id, _view, offset) => ({ revision: 1, total: 50_000, rows: [row(offset)], groups: [{ key: "record:db#row:a", value: { kind: "record", id: "db", anchor: "row:a" }, count: 50_000, offset: 0 }], resolvedRefs: [ref] }));
    client.setViewport({ group: "relation" }, 0, 1);
    await client.open(); await settled();
    expect(client.groupRefs).toEqual([ref]);
    client.setViewport({ group: "relation" }, 45_000, 1);
    await settled();
    expect(client.getWindow(0)).toBeUndefined();
    expect(client.groupRefs).toEqual([ref]);
    client.dispose();
  });

  it("resolves adjacent rows across a client window boundary", async () => {
    const { client } = fixture();
    client.setViewport({}, 199, 3);
    await client.open();
    await settled();
    expect([199, 200, 201].map(index => client.rowAt(index)?.row.id)).toEqual(["r199", "r200", "r201"]);
    client.setViewport({}, 10_000, 1);
    await settled();
    expect(client.rowAt(199)).toBeUndefined();
    expect(client.rowAt(200)).toBeUndefined();
    expect(client.rowAt(10_000)?.row.id).toBe("r10000");
    client.dispose();
  });

  it("requests disjoint visible groups without fetching the hidden span", async () => {
    const { client, calls } = fixture();
    await client.open();
    client.setViewportRanges({ group: "status" }, [{ offset: 0, count: 2 }, { offset: 49_998, count: 2 }]);
    await settled();
    const offsets = calls.filter(call => call.command === "store_database_window").map(call => call.args.offset);
    expect(offsets.sort((a, b) => Number(a) - Number(b))).toEqual([0, 200, 49_600, 49_800]);
    expect(client.rowAt(0)?.row.id).toBe("r0");
    expect(client.rowAt(49_999)?.row.id).toBe("r49999");
    client.setViewportRanges({ group: "status" }, []);
    expect(client.cachedWindowCount).toBe(0);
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
    listeners.get("library-sources-changed")?.({ workspaceId: "other" });
    await settled();
    expect(calls.filter(call => call.command === "store_database_window").length).toBe(before + 6);
    listeners.get("library-sources-changed")?.({ workspaceId: "w" });
    await settled();
    expect(calls.filter(call => call.command === "store_database_window").length).toBe(before + 9);
    client.dispose();
    expect(listeners.size).toBe(0);
  });

  it("releases windows while hidden, finishes writes, and reloads on return", async () => {
    const { client, commands, calls, listeners, setRevision } = fixture();
    client.setViewport({}, 0, 20);
    await client.open(); await settled();
    expect(client.rowAt(0)?.row.id).toBe("r0");
    const write = deferred<DatabaseApply>();
    vi.spyOn(commands, "apply").mockReturnValueOnce(write.promise);
    const pending = client.apply([{ type: "setCell", rowId: "r0", columnId: "title", value: "Edited" }]);
    client.setSuspended(true);
    expect(client.cachedWindowCount).toBe(0);
    expect(client.rowAt(0)).toBeUndefined();
    const before = calls.length;
    listeners.get("library-changed")?.(null);
    listeners.get("library-sources-changed")?.({ workspaceId: "w" });
    listeners.get("database-changed")?.({ workspaceId: "w", databaseId: "db", revision: 2 });
    setRevision(2);
    write.resolve({ revision: 2, rows: [], deletedRowIds: [], entry: null });
    await pending; await settled();
    expect(calls).toHaveLength(before);
    expect(client.cachedWindowCount).toBe(0);
    client.setSuspended(false);
    await settled();
    expect(client.rowAt(0)?.row.id).toBe("r0");
    expect(calls.slice(before).some(call => call.command === "store_database_open")).toBe(true);
    expect(calls.slice(before).some(call => call.command === "store_database_window")).toBe(true);
    client.dispose();
  });

  it("discards a window that completes after the pane is hidden", async () => {
    const { client, commands } = fixture();
    const response = deferred<Awaited<ReturnType<typeof commands.window>>>();
    vi.spyOn(commands, "window").mockReturnValueOnce(response.promise);
    client.setViewport({}, 0, 1);
    await client.open();
    client.setSuspended(true);
    response.resolve({ revision: 1, total: 1, groups: [], resolvedRefs: [{ kind: "source", id: "s", title: "Source", exists: true }], rows: [row(0)] });
    await settled();
    expect(client.cachedWindowCount).toBe(0);
    expect(client.groupRefs).toEqual([]);
    client.dispose();
  });

  it("ignores a refresh failure after the pane is hidden", async () => {
    const { client, commands } = fixture();
    await client.open();
    const response = deferred<Awaited<ReturnType<typeof commands.open>>>();
    vi.spyOn(commands, "open").mockReturnValueOnce(response.promise);
    client.refresh();
    client.setSuspended(true);
    response.reject(new Error("Database was put away"));
    await settled();
    expect(client.error).toBeNull();
    client.dispose();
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
    vi.spyOn(commands, "window").mockResolvedValue({ revision: 1, rows: [row(0)], total: 1, groups: [{ key: "Ready", value: "Ready", offset: 0, count: 1 }], resolvedRefs: [] });
    await client.open();
    client.setViewport({ group: "status", search: "Ready" }, 0, 1);
    await settled();
    expect(client.rowCount).toBe(1);
    expect(client.databaseRowCount).toBe(50_000);
    expect(client.groups).toEqual([{ key: "Ready", value: "Ready", offset: 0, count: 1 }]);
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
  it("projects structural edits at once and replays later identities after a failure", async () => {
    const { client, commands } = fixture();
    client.setViewport({}, 0, 5);
    await client.open(); await settled();
    const first = deferred<DatabaseApply>(), second = deferred<DatabaseApply>();
    vi.spyOn(commands, "apply").mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const a = client.stageRow({ kind: "delete", rows: [client.tokenAt(0)!] }, async () => [{ type: "deleteRow", rowId: "r0" }]);
    const rejected = expect(a).rejects.toThrow("rejected");
    const b = client.stageRow({ kind: "delete", rows: [client.tokenAt(0)!] }, async () => [{ type: "deleteRow", rowId: "r1" }]);
    expect(client.rowCount).toBe(49_998);
    expect(client.rowAt(0)?.row.id).toBe("r2");
    first.reject(new Error("rejected"));
    await rejected; await settled();
    expect(client.rowCount).toBe(49_999);
    expect(client.rowAt(0)?.row.id).toBe("r0");
    expect(client.rowAt(1)?.row.id).toBe("r2");
    second.reject(new Error("rejected too"));
    await expect(b).rejects.toThrow("rejected too");
    expect(client.rowAt(1)?.row.id).toBe("r1");
    client.dispose();
  });
  it("keeps an inserted row visible while its host window is refreshed", async () => {
    const { client, commands, setRevision } = fixture();
    client.setViewport({}, 0, 5); await client.open(); await settled();
    const write = deferred<DatabaseApply>();
    const refresh = deferred<Awaited<ReturnType<typeof commands.window>>>();
    vi.spyOn(commands, "apply").mockReturnValueOnce(write.promise);
    vi.spyOn(commands, "window").mockReturnValue(refresh.promise);
    const pending = client.stageRow({ kind: "insert", before: client.tokenAt(1)!, row: row(60_000) }, async () => [{ type: "addRow", rowId: "r60000", rank: "x" }]);
    expect(client.rowAt(1)?.row.id).toBe("r60000");
    expect(client.rowAt(2)?.row.id).toBe("r1");
    setRevision(2);
    write.resolve({ revision: 2, rows: [], deletedRowIds: [], entry: null });
    await pending;
    expect(client.rowAt(1)?.row.id).toBe("r60000");
    expect(client.rowAt(2)?.row.id).toBe("r1");
    refresh.resolve({ revision: 2, total: 50_001, rows: [row(0), row(60_000), row(1)], groups: [], resolvedRefs: [] });
    await settled();
    expect(client.rowAt(1)?.row.id).toBe("r60000");
    client.dispose();
  });

  it("keeps an acknowledged cell edit visible until the new window arrives", async () => {
    const { client, commands, setRevision } = fixture();
    client.setViewport({}, 0, 5); await client.open(); await settled();
    const write = deferred<DatabaseApply>();
    const refresh = deferred<Awaited<ReturnType<typeof commands.window>>>();
    vi.spyOn(commands, "apply").mockReturnValueOnce(write.promise);
    vi.spyOn(commands, "window").mockReturnValue(refresh.promise);
    const pending = client.apply([{ type: "setCell", rowId: "r0", columnId: "title", value: "Changed" }]);
    expect(client.rowAt(0)?.row.cells.title).toBe("Changed");
    setRevision(2);
    write.resolve({ revision: 2, rows: [], deletedRowIds: [], entry: null });
    await pending;
    expect(client.rowAt(0)?.row.cells.title).toBe("Changed");
    refresh.resolve({ revision: 2, rows: [{ ...row(0), cells: { title: "Changed" } }], groups: [], total: 50_000, resolvedRefs: [] });
    await settled();
    expect(client.rowAt(0)?.row.cells.title).toBe("Changed");
    client.dispose();
  });

  it("adjusts group counts while a deletion is pending and restores them on failure", async () => {
    const { client, commands } = fixture();
    vi.spyOn(commands, "window").mockResolvedValue({ revision: 1, rows: [row(0), row(1), row(2)], total: 3, groups: [{ key: "A", value: "A", offset: 0, count: 2 }, { key: "B", value: "B", offset: 2, count: 1 }], resolvedRefs: [] });
    client.setViewport({ group: "status" }, 0, 3); await client.open(); await settled();
    const write = deferred<DatabaseApply>();
    vi.spyOn(commands, "apply").mockReturnValue(write.promise);
    const pending = client.stageRow({ kind: "delete", rows: [client.tokenAt(0)!, client.tokenAt(2)!] }, async () => [{ type: "deleteRow", rowId: "r0" }, { type: "deleteRow", rowId: "r2" }]);
    expect(client.rowCount).toBe(1);
    expect(client.groups).toEqual([{ key: "A", value: "A", offset: 0, count: 1 }]);
    const rejected = expect(pending).rejects.toThrow("failed");
    write.reject(new Error("failed"));
    await rejected;
    expect(client.groups).toEqual([{ key: "A", value: "A", offset: 0, count: 2 }, { key: "B", value: "B", offset: 2, count: 1 }]);
    client.dispose();
  });

  it("does not combine windows from different host revisions", async () => {
    const { client, commands, listeners, setRevision } = fixture();
    client.setViewport({}, 0, 40); await client.open(); await settled();
    expect(client.rowAt(200)?.row.id).toBe("r200");
    const page0 = deferred<Awaited<ReturnType<typeof commands.window>>>();
    const page200 = deferred<Awaited<ReturnType<typeof commands.window>>>();
    vi.spyOn(commands, "window").mockImplementation((_id, _view, offset) => offset === 0 ? page0.promise : page200.promise);
    setRevision(2); listeners.get("library-changed")?.(undefined); await settled();
    page0.resolve({ revision: 2, rows: [row(10)], total: 50_000, groups: [], resolvedRefs: [] });
    await settled();
    expect(client.rowAt(0)?.row.id).toBe("r10");
    expect(client.rowAt(200)).toBeUndefined();
    page200.resolve({ revision: 2, rows: [row(210)], total: 50_000, groups: [], resolvedRefs: [] });
    await settled();
    expect(client.rowAt(200)?.row.id).toBe("r210");
    client.dispose();
  });

  it("rebases selected row identities while another row is committed", async () => {
    const { client, commands, listeners, setRevision } = fixture();
    client.setViewport({}, 0, 5); await client.open(); await settled();
    const selected = client.watchToken(2);
    const write = deferred<DatabaseApply>();
    const refresh = deferred<Awaited<ReturnType<typeof commands.window>>>();
    vi.spyOn(commands, "apply").mockReturnValueOnce(write.promise);
    vi.spyOn(commands, "window").mockReturnValue(refresh.promise);
    const pending = client.stageRow({ kind: "delete", rows: [client.tokenAt(0)!] }, async () => [{ type: "deleteRow", rowId: "r0" }]);
    expect(client.indexOfToken(selected.token!)).toBe(1);
    listeners.get("database-changed")?.({ workspaceId: "w", databaseId: "db", revision: 2 });
    setRevision(2); write.resolve({ revision: 2, rows: [], deletedRowIds: ["r0"], entry: null });
    await pending;
    expect(selected.token).toEqual({ base: 1 });
    expect(client.rowAt(client.indexOfToken(selected.token!)!)?.row.id).toBe("r2");
    client.unwatchToken(selected); client.dispose();
  });

  it("restores a distant viewport immediately after a large failed deletion", async () => {
    const { client, commands } = fixture();
    client.setViewport({}, 45_000, 40); await client.open(); await settled();
    const write = deferred<DatabaseApply>();
    vi.spyOn(commands, "apply").mockReturnValueOnce(write.promise);
    const tokens = Array.from({ length: 50_000 }, (_, base) => ({ base }));
    const pending = client.stageRow({ kind: "delete", rows: tokens }, async () => [{ type: "deleteRow", rowId: "r0" }]);
    const rejected = expect(pending).rejects.toThrow("failed");
    expect(client.rowCount).toBe(0);
    write.reject(new Error("failed")); await rejected;
    expect(client.rowAt(45_000)?.row.id).toBe("r45000");
    client.dispose();
  });

  it("aligns an insertion to the host's manual position after leaving a sorted view", async () => {
    const { client } = fixture();
    client.setViewport({}, 0, 5); await client.open(); await settled();
    const preparation = deferred<DatabaseOp[]>();
    const pending = client.stageRow({ kind: "insert", before: null, row: row(60_000) }, () => preparation.promise);
    const rejected = expect(pending).rejects.toThrow("failed");
    expect(client.rowAt(1)?.row.id).toBe("r1");
    expect(client.alignStagedInsertion("r60000", 1)).toBe(1);
    expect(client.rowAt(1)?.row.id).toBe("r60000");
    expect(client.rowAt(2)?.row.id).toBe("r1");
    preparation.reject(new Error("failed")); await rejected;
    expect(client.rowAt(1)?.row.id).toBe("r1");
    client.dispose();
  });

  it("moves a row immediately and returns it to its original place on failure", async () => {
    const { client, commands } = fixture();
    client.setViewport({}, 0, 5); await client.open(); await settled();
    const write = deferred<DatabaseApply>();
    vi.spyOn(commands, "apply").mockReturnValueOnce(write.promise);
    const pending = client.stageRow({ kind: "move", row: client.tokenAt(0)!, before: client.tokenAt(3)! }, async () => [{ type: "moveRow", rowId: "r0", rank: "x" }]);
    const rejected = expect(pending).rejects.toThrow("failed");
    expect([0, 1, 2, 3].map(index => client.rowAt(index)?.row.id)).toEqual(["r1", "r2", "r0", "r3"]);
    write.reject(new Error("failed")); await rejected;
    expect([0, 1, 2, 3].map(index => client.rowAt(index)?.row.id)).toEqual(["r0", "r1", "r2", "r3"]);
    client.dispose();
  });

  it("keeps windows bounded while scrolling a projected sparse deletion", async () => {
    const { client } = fixture();
    client.setViewport({}, 0, 40); await client.open(); await settled();
    const preparation = deferred<DatabaseOp[]>();
    const pending = client.stageRow({ kind: "delete", rows: Array.from({ length: 25_000 }, (_, i) => ({ base: i * 2 })) }, () => preparation.promise);
    const rejected = expect(pending).rejects.toThrow("cancelled");
    for (let offset = 0; offset < 25_000; offset += 200) {
      client.setViewport({}, offset, 40); await settled();
      expect(client.rowAt(offset)?.row.id).toBe(`r${offset * 2 + 1}`);
      expect(client.cachedWindowCount).toBeLessThanOrEqual(10);
    }
    preparation.reject(new Error("cancelled")); await rejected;
    client.dispose();
  });

  it("keeps a dragged row visible after its original window was evicted", async () => {
    const { client, commands } = fixture();
    client.setViewport({}, 0, 40); await client.open(); await settled();
    const source = client.rowAt(0)!;
    const token = client.watchToken(0);
    client.setViewport({}, 45_000, 40); await settled();
    const write = deferred<DatabaseApply>();
    vi.spyOn(commands, "apply").mockReturnValueOnce(write.promise);
    const pending = client.stageRow({ kind: "move", row: token.token!, before: client.tokenAt(45_000)!, fallback: source }, async () => [{ type: "moveRow", rowId: "r0", rank: "x" }]);
    const rejected = expect(pending).rejects.toThrow("failed");
    expect(client.rowAt(44_999)?.row.id).toBe("r0");
    write.reject(new Error("failed")); await rejected;
    client.unwatchToken(token); client.dispose();
  });

  it("invalidates selections and old windows when linked data changes without a database revision", async () => {
    const { client, commands, listeners } = fixture();
    client.setViewport({}, 0, 40); await client.open(); await settled();
    const selected = client.watchToken(0);
    const page0 = deferred<Awaited<ReturnType<typeof commands.window>>>();
    const page200 = deferred<Awaited<ReturnType<typeof commands.window>>>();
    vi.spyOn(commands, "window").mockImplementation((_id, _view, offset) => offset === 0 ? page0.promise : page200.promise);
    listeners.get("library-changed")?.(undefined); await settled();
    expect(selected.token).toBeUndefined();
    page0.resolve({ revision: 1, rows: [row(10)], total: 50_000, groups: [], resolvedRefs: [] }); await settled();
    expect(client.rowAt(0)?.row.id).toBe("r10");
    expect(client.rowAt(200)).toBeUndefined();
    page200.resolve({ revision: 1, rows: [row(210)], total: 50_000, groups: [], resolvedRefs: [] }); await settled();
    expect(client.rowAt(200)?.row.id).toBe("r210");
    client.unwatchToken(selected); client.dispose();
  });

  it("orders undo after pending writes and does not undo an older action if the write fails", async () => {
    const { client, commands } = fixture();
    client.setViewport({}, 0, 1); await client.open(); await settled();
    const write = deferred<DatabaseApply>();
    vi.spyOn(commands, "apply").mockReturnValueOnce(write.promise);
    const pending = client.stageRow({ kind: "delete", rows: [client.tokenAt(0)!] }, async () => [{ type: "deleteRow", rowId: "r0" }]);
    const failed = expect(pending).rejects.toThrow("failed");
    const undo = vi.fn(async () => {});
    const history = client.afterPending(undo);
    const blocked = expect(history).rejects.toThrow("preceding change failed");
    expect(undo).not.toHaveBeenCalled();
    write.reject(new Error("failed")); await failed; await blocked;
    expect(undo).not.toHaveBeenCalled();
    client.dispose();
  });
  it("runs a queued undo before writes requested after it", async () => {
    const { client, commands, setRevision } = fixture();
    client.setViewport({}, 0, 1); await client.open(); await settled();
    const first = deferred<DatabaseApply>(), second = deferred<DatabaseApply>();
    const order: string[] = [];
    vi.spyOn(commands, "apply").mockImplementationOnce(() => { order.push("first"); return first.promise; }).mockImplementationOnce(() => { order.push("second"); return second.promise; });
    const a = client.apply([{ type: "setCell", rowId: "r0", columnId: "title", value: "First" }]);
    const undo = client.afterPending(async () => { order.push("undo"); });
    const b = client.apply([{ type: "setCell", rowId: "r1", columnId: "title", value: "Second" }]);
    setRevision(2); first.resolve({ revision: 2, rows: [], deletedRowIds: [], entry: null });
    await a; await undo;
    expect(order).toEqual(["first", "undo", "second"]);
    setRevision(3); second.resolve({ revision: 3, rows: [], deletedRowIds: [], entry: null });
    await b; client.dispose();
  });

  it("rebases successive successful deletions onto the host's new baseline", async () => {
    let current = [row(0), row(1), row(2), row(3)]; let revision = 1;
    const first = deferred<DatabaseApply>(), second = deferred<DatabaseApply>();
    let writes = 0;
    const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
      if (command === "store_database_open") return { schema, revision, rowCount: current.length } as T;
      if (command === "store_database_window") return { revision, rows: current.slice(args?.offset as number, (args?.offset as number) + (args?.limit as number)), total: current.length, groups: [], resolvedRefs: [] } as T;
      if (command === "store_database_apply") return (++writes === 1 ? first.promise : second.promise) as T;
      throw new Error(command);
    };
    const client = new DatabaseClient(databaseCommands("w", databaseActionRunner(invoke) as DatabaseActionRun), "w", "db", () => () => {});
    client.setViewport({}, 0, 4); await client.open(); await settled();
    const a = client.stageRow({ kind: "delete", rows: [client.tokenAt(0)!] }, async () => [{ type: "deleteRow", rowId: "r0" }]);
    const b = client.stageRow({ kind: "delete", rows: [client.tokenAt(0)!] }, async () => [{ type: "deleteRow", rowId: "r1" }]);
    expect(client.rowAt(0)?.row.id).toBe("r2");
    current = current.filter(item => item.id !== "r0"); revision = 2;
    first.resolve({ revision, rows: [], deletedRowIds: ["r0"], entry: null }); await a;
    expect(client.rowAt(0)?.row.id).toBe("r2");
    current = current.filter(item => item.id !== "r1"); revision = 3;
    second.resolve({ revision, rows: [], deletedRowIds: ["r1"], entry: null }); await b; await settled();
    expect(client.rowCount).toBe(2);
    expect([client.rowAt(0)?.row.id, client.rowAt(1)?.row.id]).toEqual(["r2", "r3"]);
    client.dispose();
  });

  it("shows schema edits immediately, keeps successful edits visible and rolls back failures", async () => {
    const { client, commands, setRevision } = fixture();
    client.setViewport({}, 0, 1); await client.open(); await settled();
    const first = deferred<DatabaseApply>(), second = deferred<DatabaseApply>();
    const refresh = deferred<Awaited<ReturnType<typeof commands.window>>>();
    vi.spyOn(commands, "apply").mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    vi.spyOn(commands, "window").mockReturnValue(refresh.promise);
    const column = { id: "c", name: "Priority", type: "number", config: {} };
    vi.spyOn(commands, "open").mockResolvedValue({ revision: 2, rowCount: 50_000, schema: { ...schema, columns: [...schema.columns, column] } });
    const add = client.apply([{ type: "addColumn", column }]);
    expect(client.schema?.columns.map(item => item.name)).toEqual(["Title", "Priority"]);
    setRevision(2); first.resolve({ revision: 2, rows: [], deletedRowIds: [], entry: null }); await add;
    expect(client.schema?.columns.map(item => item.name)).toEqual(["Title", "Priority"]);
    const rename = client.apply([{ type: "updateColumn", column: { ...column, name: "Rank" } }]);
    const failed = expect(rename).rejects.toThrow("failed");
    expect(client.schema?.columns[1].name).toBe("Rank");
    second.reject(new Error("failed")); await failed;
    expect(client.schema?.columns[1].name).toBe("Priority");
    client.dispose();
  });

});


it("projects the host completion-column rules", () => {
  const first = { id: "first", name: "First", type: "checkbox", config: {} };
  const second = { id: "second", name: "Second", type: "checkbox", config: {} };
  const added = applySchemaOps(schema, [{ type: "addColumn", column: first }, { type: "addColumn", column: second }]);
  expect(added.doneColumn).toBe("first");
  const selected = applySchemaOps(added, [{ type: "setDoneColumn", columnId: "second" }]);
  expect(selected.doneColumn).toBe("second");
  expect(applySchemaOps(selected, [{ type: "updateColumn", column: { ...second, type: "text" } }]).doneColumn).toBeNull();
  expect(applySchemaOps(selected, [{ type: "deleteColumn", columnId: "second" }]).doneColumn).toBeNull();
  expect(applySchemaOps(selected, [{ type: "setDoneColumn", columnId: null }]).doneColumn).toBeNull();
});
