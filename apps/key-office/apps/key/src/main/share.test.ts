import { describe, expect, it } from "vitest";
import { shareFileName } from "./share";

describe("share file names and links", () => {
  it("makes names safe and adds the extension once", () => {
    expect(shareFileName("Notes: a/b", "md")).toBe("Notes  a b.md".replace("  ", " "));
    expect(shareFileName("Report.pdf", "pdf")).toBe("Report.pdf");
    expect(shareFileName("   ", ".txt")).toBe("Untitled.txt");
  });
});
