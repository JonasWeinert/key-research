import { describe, expect, it } from "vitest";
import { coldViewers } from "./viewer-residency";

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
