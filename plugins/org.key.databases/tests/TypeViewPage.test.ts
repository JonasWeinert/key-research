import { describe, expect, it } from "vitest";
import { cellText, typedValue } from "../ui/TypeViewPage";

describe("a view of a shared type", () => {
  it("shows cells as text: lists joined, items by title", () => {
    expect(cellText(null)).toBe("");
    expect(cellText(["a", { title: "Heron" }, { id: "x" }])).toBe("a, Heron, x");
    expect(cellText(2021)).toBe("2021");
  });
  it("writes typed text as the field's value: numbers for number fields, null when cleared", () => {
    expect(typedValue({ type: "number" }, " 12.5 ")).toBe(12.5);
    expect(typedValue({ type: "number" }, "twelve")).toBeUndefined();
    expect(typedValue({ type: "text" }, "  Ibis ")).toBe("Ibis");
    expect(typedValue({ type: "date" }, "")).toBeNull();
  });
});
