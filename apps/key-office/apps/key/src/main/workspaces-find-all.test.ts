// S8: `library.find.all`'s fan-out. Every workspace runs its own search; hits come back tagged
// with their workspace, interleaved by each workspace's own rank (the asking one first), cut to
// the limit, and a workspace that fails or is slow is left out and reported, never waited on.
import { describe, expect, it } from "vitest";
import { findAll, type WorkspaceFind } from "./workspaces";

const hit = (id: string) => ({ kind: "note", id, title: id });
const answer = (titles: string[], text: string[] = [], extra: Partial<WorkspaceFind> = {}): WorkspaceFind => ({
  titles: titles.map(hit),
  text: text.map(hit),
  meaning: [],
  pending: false,
  semantic: false,
  counts: { note: titles.length + text.length },
  all: titles.length + text.length,
  ...extra,
});
const workspaces = [
  { id: "a", name: "Lab" },
  { id: "b", name: "Thesis" },
  { id: "c", name: "Teaching" },
];

describe("findAll", () => {
  it("tags each hit with its workspace and interleaves the workspaces by rank, the asking one first", async () => {
    const answers: Record<string, WorkspaceFind> = {
      a: answer(["a1", "a2", "a3"], ["at1"]),
      b: answer(["b1"], [], { pending: true, semantic: true }),
      c: answer(["c1", "c2"]),
    };
    const result = await findAll(workspaces, async (id) => answers[id], { first: "b" });
    expect(result.titles.map((h) => h.id)).toEqual(["b1", "a1", "c1", "a2", "c2", "a3"]);
    expect(result.titles[0]).toMatchObject({ workspaceId: "b", workspaceName: "Thesis", workspaceRank: 1 });
    expect(result.titles[3]).toMatchObject({ workspaceId: "a", workspaceName: "Lab", workspaceRank: 2 });
    expect(result.text).toEqual([{ ...hit("at1"), workspaceId: "a", workspaceName: "Lab", workspaceRank: 1 }]);
    expect(result).toMatchObject({ pending: true, semantic: true, all: 7, counts: { note: 7 } });
    expect(result.workspaces.map((w) => [w.workspaceId, w.ok, w.all])).toEqual([["b", true, 1], ["a", true, 4], ["c", true, 2]]);
  });

  it("keeps at most limit hits in each section", async () => {
    const result = await findAll(workspaces, async (id) => answer([1, 2, 3, 4].map((n) => `${id}${n}`)), { limit: 5 });
    expect(result.titles.map((h) => h.id)).toEqual(["a1", "b1", "c1", "a2", "b2"]);
  });

  it("leaves out a workspace that fails or takes too long, and says which", async () => {
    let aborted = false;
    const result = await findAll(
      workspaces,
      (id, signal) => {
        if (id === "a") return Promise.reject(Error("Search is turned off"));
        if (id === "b")
          return new Promise((resolve) => {
            signal.addEventListener("abort", () => (aborted = true));
            setTimeout(() => resolve(answer(["late"])), 500);
          });
        return Promise.resolve(answer(["c1"]));
      },
      { timeoutMs: 30 },
    );
    expect(result.titles.map((h) => h.id)).toEqual(["c1"]);
    expect(aborted).toBe(true);
    expect(result.workspaces).toEqual([
      { workspaceId: "a", workspaceName: "Lab", ok: false, error: "Search is turned off", all: 0 },
      { workspaceId: "b", workspaceName: "Thesis", ok: false, timedOut: true, all: 0 },
      { workspaceId: "c", workspaceName: "Teaching", ok: true, all: 1 },
    ]);
  });

  it("asks a few workspaces at a time", async () => {
    let running = 0;
    let most = 0;
    const many = Array.from({ length: 9 }, (_, i) => ({ id: `w${i}`, name: `W${i}` }));
    await findAll(
      many,
      async () => {
        most = Math.max(most, ++running);
        await new Promise((resolve) => setTimeout(resolve, 5));
        running--;
        return answer([]);
      },
      { parallel: 3 },
    );
    expect(most).toBe(3);
  });
});
