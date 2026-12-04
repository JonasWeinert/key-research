import { describe, expect, it } from "vitest";
import { ViewerResidencyReporter, type ViewerReport } from "./viewer-residency";

describe("viewer residency on the ledger", () => {
  it("reports PDF readers and document tabs shown, warm and put away, changes only", () => {
    const sent: ViewerReport[][] = [];
    const reporter = new ViewerResidencyReporter((r) => { sent.push(r); });
    const v = (id: string, lastUsed: number, plugin: string) => ({ id, lastUsed, plugin });
    const viewers = [v("pdf-a", 1, "org.key.pdf"), v("doc-b", 2, "org.key.office"), v("pdf-c", 3, "org.key.pdf"), v("pdf-d", 4, "org.key.pdf")];
    expect(reporter.update(viewers, new Set(["pdf-d"]))).toEqual([
      { kind: "residency", plugin: "org.key.pdf", target: "pdf-c", state: "warm" },
      { kind: "residency", plugin: "org.key.pdf", target: "pdf-d", state: "shown" },
    ]);
    expect(reporter.update(viewers, new Set(["pdf-d"]))).toEqual([]);
    // pdf-c closes; pdf-d is hidden, doc-b shown.
    const next = viewers.filter((x) => x.id !== "pdf-c");
    expect(reporter.update(next, new Set(["doc-b"]))).toEqual([
      { kind: "residency", plugin: "org.key.office", target: "doc-b", state: "shown" },
      { kind: "residency", plugin: "org.key.pdf", target: "pdf-d", state: "warm" },
      { kind: "residency", plugin: "org.key.pdf", target: "pdf-c", state: "putAway" },
    ]);
    expect(sent).toHaveLength(2);
  });
});
