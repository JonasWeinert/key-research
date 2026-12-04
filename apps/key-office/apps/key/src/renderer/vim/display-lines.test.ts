import { describe, expect, it } from "vitest";
import { applyOp, type Pos } from "./core";
import { displayLineTarget, type ColumnCoords } from "./display-lines";
import { LinesEditor } from "./testing";

/** Lines drawn `width` characters a row, 10 px a character, 20 px a row, a 10 px gap between
 *  paragraphs (the column at a wrap point is drawn at the start of the next row). */
function layout(lengths: number[], width: number): ColumnCoords {
  const firstRow: number[] = [];
  let row = 0;
  for (const len of lengths) { firstRow.push(row); row += Math.max(1, Math.ceil(len / width)) + 0.5; }
  return (line, ch) => {
    if (line < 0 || line >= lengths.length || ch < 0 || ch > lengths[line]) return null;
    const r = Math.min(Math.floor(ch / width), Math.max(0, Math.ceil(lengths[line] / width) - 1));
    const col = ch - r * width;
    const top = (firstRow[line] + r) * 20;
    return { top, bottom: top + 18, left: col * 10 };
  };
}

describe("j/k by drawn line", () => {
  // Paragraph 0: 25 characters wrapped at 10 (rows of 10, 10, 5); paragraph 1: 8.
  const lengths = [25, 8];
  const coords = layout(lengths, 10);
  const go = (from: Pos, down: boolean, count = 1, goal?: number) => displayLineTarget(lengths, coords, from, down, count, goal);

  it("moves through a wrapped paragraph's rows, keeping the column", () => {
    expect(go({ line: 0, ch: 3 }, true)?.to).toEqual({ line: 0, ch: 13 });
    expect(go({ line: 0, ch: 13 }, true)?.to).toEqual({ line: 0, ch: 23 });
    expect(go({ line: 0, ch: 23 }, true)?.to).toEqual({ line: 1, ch: 3 });
    expect(go({ line: 1, ch: 3 }, false)?.to).toEqual({ line: 0, ch: 23 });
    expect(go({ line: 0, ch: 13 }, false)?.to).toEqual({ line: 0, ch: 3 });
    expect(go({ line: 0, ch: 3 }, true, 3)?.to).toEqual({ line: 1, ch: 3 });
  });

  it("stays put at either end and keeps a remembered column through a short row", () => {
    expect(go({ line: 0, ch: 2 }, false)?.to).toEqual({ line: 0, ch: 2 });
    expect(go({ line: 1, ch: 2 }, true)?.to).toEqual({ line: 1, ch: 2 });
    // From column 8 of the first row through the third row (5 long) to the next paragraph.
    const short = go({ line: 0, ch: 18 }, true)!;
    expect(short.to).toEqual({ line: 0, ch: 25 });
    expect(go(short.to, true, 1, short.goal)?.to).toEqual({ line: 1, ch: 8 });
  });

  it("says nothing without a layout, so the core goes by paragraph", () => {
    expect(displayLineTarget(lengths, () => ({ top: 0, bottom: 0, left: 0 }), { line: 0, ch: 0 }, true, 1)).toBeUndefined();
    expect(displayLineTarget(lengths, () => null, { line: 0, ch: 0 }, true, 1)).toBeUndefined();
  });
});

/** A lines editor whose lines wrap at `width` characters, as an editor's layout would draw them. */
class WrappedEditor extends LinesEditor {
  constructor(text: string, private width: number) { super(text); }
  override run(job: Parameters<LinesEditor["run"]>[0]) {
    super.run(buffer => job({
      ...buffer,
      displayLine: (from, down, count) => displayLineTarget(this.lines.map(l => l.length), layout(this.lines.map(l => l.length), this.width), from, down, count)?.to,
    }));
  }
}

describe("the core with a drawn-line editor", () => {
  it("j and k go by drawn line, gj and gk by paragraph, dj still deletes paragraphs", () => {
    const e = new WrappedEditor("|aaaaaaaaaabbbbbbbbbb\ncc", 10);
    expect(e.type("j").head).toEqual({ line: 0, ch: 10 });
    expect(e.type("j").head).toEqual({ line: 1, ch: 0 });
    expect(e.type("k").head).toEqual({ line: 0, ch: 10 });
    expect(e.type("gk").head, "no paragraph above").toEqual({ line: 0, ch: 10 });
    expect(e.type("gj").head).toEqual({ line: 1, ch: 1 });
    e.type("gg");
    expect(e.type("vj").text).toBe("[aaaaaaaaaab]bbbbbbbbb\ncc");
    e.type("<Esc>gg").type("dj");
    expect(e.lines).toEqual([""]);
    expect(applyOp(["x"], { op: "insertText", at: { line: 0, ch: 1 }, text: "y" })).toEqual(["xy"]);
  });
});
