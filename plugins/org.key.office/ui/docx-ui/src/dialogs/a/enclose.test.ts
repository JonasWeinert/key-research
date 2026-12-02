import { describe, expect, it } from "vitest";
import { encloseText } from "./enclose";

describe("Enclose Characters", () => {
  it("keeps what an enclosure holds of a longer selection", () => {
    expect(encloseText("Proposal")).toBe("Pr");
    expect(encloseText("7")).toBe("7");
    expect(encloseText("中文")).toBe("中");
    expect(encloseText("a中")).toBe("a");
    expect(encloseText("  ")).toBe("");
  });
});
