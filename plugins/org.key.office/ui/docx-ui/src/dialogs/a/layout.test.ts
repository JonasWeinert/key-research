import { describe, expect, it } from "vitest";
import { pageLayoutCommands, paperNamed } from "./page-setup";
import { splitError, splitForm, textTableCells } from "./table-tools";

const m1 = { top: 72, bottom: 72, left: 72, right: 72 };
describe("page setup", () => {
  it("orders size, orientation and margins so none is refused", () => {
    const cur = { size: [612, 792] as [number, number], landscape: false, margins: m1, gutter: 0 };
    expect(pageLayoutCommands(cur, [612, 792], [612, 792], false, m1).map(([id]) => id)).toEqual(["layout.orientation", "layout.margins"]);
    expect(pageLayoutCommands(cur, [595.28, 841.89], [612, 792], false, m1).map(([id]) => id)).toEqual(["layout.size", "layout.orientation", "layout.margins"]);
    const big = { top: 300, bottom: 300, left: 72, right: 72 };
    expect(() => pageLayoutCommands(cur, [144, 252], [612, 792], false, big)).toThrow();
    expect(paperNamed(792, 612)).toBe(0);
  });
});
describe("table tools", () => {
  it("counts rows and checks split rows", () => {
    expect(textTableCells(["a,b,c", "d"], ",", null)).toEqual({ rows: 2, cols: 3 });
    expect(textTableCells(["a", "b", "c"], null, 2)).toEqual({ rows: 2, cols: 2 });
    const one = { ...splitForm(null), height: 4, rows: 3 };
    expect(splitError(one)).toMatch(/divisor of 4/);
  });
});
