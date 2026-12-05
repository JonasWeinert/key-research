import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { NeverShareStore, withholding, type NeverShare } from "../main/never-share";
import type { AgentCatalogueSource } from "../main/tools";

const sources: Record<string, { id: string; kind: string; title: string; tags: string[]; collections: string[] }> = {
  a: { id: "a", kind: "article", title: "Open", tags: ["methods"], collections: [] },
  b: { id: "b", kind: "article", title: "Private", tags: ["Private"], collections: [] },
  c: { id: "c", kind: "article", title: "In HR", tags: [], collections: ["col-hr"] },
};
const list: NeverShare = { tags: ["private"], collections: [{ id: "col-hr", name: "HR" }] };

function source(): AgentCatalogueSource & { run: ReturnType<typeof vi.fn> } {
  return {
    list: async () => ({ version: 1, actions: [] }),
    run: vi.fn(async (_client: string, _ws: string, name: string, input: unknown) => {
      const id = (input as { id?: string }).id;
      if (name === "library.source.get") return { ok: true as const, result: (id && sources[id]) ?? null };
      if (name === "library.source.list") return { ok: true as const, result: { items: Object.values(sources), total: 3, nextOffset: null } };
      if (name === "library.source.search") return { ok: true as const, result: { hits: [{ sourceId: "a", source: sources.a }, { sourceId: "b", source: null }, { sourceId: "c", source: sources.c }], notes: [] } };
      return { ok: true as const, result: { changed: true } };
    }),
  };
}

describe("never-share on the agent's Key tools", () => {
  it("drops withheld items from library reads and says how many", async () => {
    const inner = source();
    const tools = withholding(inner, inner, () => list);
    const listed = await tools.run("c1", "w", "library.source.list", { workspaceId: "w" });
    expect(listed).toMatchObject({ ok: true, result: { items: [{ id: "a" }], total: 1, withheld: 2, keyNote: "2 items withheld by your settings" } });
    const found = await tools.run("c1", "w", "library.source.search", { workspaceId: "w", query: "x" });
    expect(found.ok && (found.result as { hits: unknown[] }).hits).toEqual([{ sourceId: "a", source: sources.a }]);
  });

  it("refuses a get or an edit naming a withheld item, before it runs", async () => {
    const inner = source();
    const tools = withholding(inner, inner, () => list);
    expect(await tools.run("c1", "w", "library.source.get", { workspaceId: "w", id: "b" })).toMatchObject({ ok: false, error: { message: expect.stringContaining("1 item withheld by your settings") } });
    expect(await tools.run("c1", "w", "library.source.tag", { workspaceId: "w", ids: ["a", "c"], tag: "x" })).toMatchObject({ ok: false });
    expect(inner.run).not.toHaveBeenCalledWith("c1", "w", "library.source.tag", expect.anything(), undefined);
    expect(await tools.run("c1", "w", "library.source.get", { workspaceId: "w", id: "a" })).toMatchObject({ ok: true, result: { id: "a" } });
  });

  it("passes everything through with an empty list", async () => {
    const inner = source();
    const tools = withholding(inner, inner, () => ({ tags: [], collections: [] }));
    expect(await tools.run("c1", "w", "library.source.get", { workspaceId: "w", id: "b" })).toMatchObject({ ok: true, result: { id: "b" } });
  });

  it("keeps the list in the plugin's data folder", () => {
    const dir = mkdtempSync(join(tmpdir(), "never-share-"));
    NeverShareStore.at(dir).set({ tags: ["#secret", 4], collections: [{ id: "c1", name: "One" }, { nope: true }] });
    expect(JSON.parse(readFileSync(join(dir, "never-share.json"), "utf8"))).toEqual({ tags: ["secret"], collections: [{ id: "c1", name: "One" }] });
    expect(NeverShareStore.at(dir).get().tags).toEqual(["secret"]);
  });
});
