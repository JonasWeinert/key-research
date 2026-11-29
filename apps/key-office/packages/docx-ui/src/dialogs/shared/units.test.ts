import { describe, expect, it } from "vitest";
import { formatLength, parseLength, parseNumber } from "./units";

describe("lengths", () => {
  it("parses typed units and the field's own", () => {
    expect(parseLength("1 in", "cm")).toBe(72);
    expect(parseLength("2,54cm", "in")).toBeCloseTo(72);
    expect(parseLength("1\"", "cm")).toBe(72);
    expect(parseLength("12", "pt")).toBe(12);
    expect(parseLength("3 pi", "in")).toBe(36);
    expect(parseLength("-0.5", "in")).toBe(-36);
    expect(parseLength("abc", "in")).toBeNull();
    expect(parseLength("2 furlongs", "in")).toBeNull();
  });
  it("formats in a unit", () => {
    expect(formatLength(72, "in")).toBe('1"');
    expect(formatLength(72, "cm")).toBe("2.54 cm");
    expect(formatLength(12.25, "pt")).toBe("12.3 pt");
    expect(parseNumber("1,5")).toBe(1.5);
    expect(parseNumber("")).toBeNull();
  });
});
