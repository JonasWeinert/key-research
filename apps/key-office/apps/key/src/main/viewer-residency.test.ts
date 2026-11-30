import { describe, expect, it, vi } from "vitest";
import { coldViewers, databaseResidencies, databaseResidencyAction, DatabaseResidencyController } from "./viewer-residency";

describe("coldViewers", () => {
  const v = (id: string, lastUsed: number) => ({ id, lastUsed });
  it("keeps the two most recently used viewers warm, PDFs and documents alike", () => {
    const all = [v("pdf-a", 1), v("doc-b", 5), v("pdf-c", 3), v("doc-d", 4), v("doc-e", 9)];
    // doc-e is shown: one more warm slot (doc-b), the rest go.
    expect(coldViewers(all, new Set(["doc-e"])).map((x) => x.id)).toEqual(["doc-d", "pdf-c", "pdf-a"]);
  });
  it("puts every hidden viewer away when two are shown side by side", () => {
    const all = [v("a", 1), v("b", 2), v("c", 3)];
    expect(coldViewers(all, new Set(["b", "c"])).map((x) => x.id)).toEqual(["a"]);
    expect(coldViewers(all, new Set(["a", "b", "c"]))).toEqual([]);
  });
});

describe("database residency", () => {
  it("shares warm slots and keeps the strongest state across panes and workspaces", () => {
    const db = (id: string, lastUsed: number, workspaceId: string, databaseId: string) => ({ id, lastUsed, database: { workspaceId, id: databaseId } });
    const viewers = [db("cold", 1, "w", "a"), db("shown", 2, "w", "a"), db("other", 3, "other", "a"), { id: "pdf", lastUsed: 4 }];
    expect(databaseResidencies(viewers, new Set(["shown", "pdf"]))).toEqual([
      { workspaceId: "w", id: "a", state: "shown" }, { workspaceId: "other", id: "a", state: "putAway" },
    ]);
    expect(databaseResidencies(viewers, new Set()).find(v => v.workspaceId === "other")?.state).toBe("warm");
  });
  it("serializes in-flight changes and puts closed databases away", async () => {
    const calls: string[] = [];
    let complete!: () => void;
    const controller = new DatabaseResidencyController(async target => {
      calls.push(target.state);
      if (calls.length === 1) await new Promise<void>(resolve => { complete = resolve; });
    });
    const target = { workspaceId: "w", id: "db", state: "warm" as const };
    controller.update([target]);
    controller.update([{ ...target, state: "shown" }]);
    expect(calls).toEqual(["warm"]);
    complete();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(calls).toEqual(["warm", "shown"]);
    controller.update([]);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(calls).toEqual(["warm", "shown", "putAway"]);
  });
  it("does not repeat a cold state while its tab remains open", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const controller = new DatabaseResidencyController(send);
    const target = { workspaceId: "w", id: "db", state: "putAway" as const };
    controller.update([target]);
    await new Promise(resolve => setTimeout(resolve, 0));
    controller.update([target]);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("retries a failed update on a later layout", async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const controller = new DatabaseResidencyController(send);
    const target = { workspaceId: "w", id: "db", state: "shown" as const };
    controller.update([target]);
    await new Promise(resolve => setTimeout(resolve, 0));
    controller.update([target]);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(send).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });
  it("sends each residency change as the typed catalogue action for its workspace", async () => {
    const run = vi.fn().mockResolvedValue(null);
    const controller = new DatabaseResidencyController(databaseResidencyAction(run));
    controller.update([{ workspaceId: "w", id: "db", state: "shown" }, { workspaceId: "other", id: "db", state: "warm" }]);
    await new Promise(resolve => setTimeout(resolve, 0));
    controller.update([]);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(run.mock.calls).toEqual([
      ["library.database.residency", { workspaceId: "w", databaseId: "db", state: "shown" }],
      ["library.database.residency", { workspaceId: "other", databaseId: "db", state: "warm" }],
      ["library.database.residency", { workspaceId: "w", databaseId: "db", state: "putAway" }],
      ["library.database.residency", { workspaceId: "other", databaseId: "db", state: "putAway" }],
    ]);
  });
});
