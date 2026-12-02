import { describe, expect, it } from "vitest";
import { defaultLevel, formatNumber, levelParams, readLevel, sample } from "./list-util";

describe("list levels", () => {
  const levels = Array.from({ length: 9 }, (_, i) => readLevel(i, defaultLevel(i)));
  it("samples numbers with level placeholders", () => {
    expect(sample(levels, 0)).toBe("1.");
    expect(sample(levels, 1)).toBe("a.");
    expect(sample([{ ...levels[0], start: 4, format: "upperRoman" }, { ...levels[1], text: "%1.%2" }], 1)).toBe("IV.a");
    expect(sample([levels[0], { ...levels[1], text: "%1.%2", legal: true, format: "lowerRoman" }], 1)).toBe("1.i");
    expect(formatNumber("cardinalText", 21)).toBe("Twenty-one");
    expect(formatNumber("ordinal", 12)).toBe("12th");
    expect(formatNumber("lowerLetter", 28)).toBe("bb");
  });
  it("round-trips restart and tab stops as egui does", () => {
    const l = readLevel(2, { restartAfter: 0, tabAt: 54, follow: "tab" });
    expect(l.restart).toBe(false);
    expect(levelParams(l, 2)).toMatchObject({ restartAfter: 0, tabAt: 54 });
    expect(levelParams(readLevel(2, { restartAfter: 1, follow: "space", tabAt: 54 }), 2)).toMatchObject({ restartAfter: 1, tabAt: null });
    expect(levelParams(readLevel(2, {}), 2).restartAfter).toBeNull();
  });
});
