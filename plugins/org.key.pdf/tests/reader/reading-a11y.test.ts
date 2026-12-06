import { describe, expect, it } from "vitest";
import { annotationPhrase, annotationsLabel, partText, spokenColor } from "../../ui/reading-a11y";

const item = {
  text: "Sleep helps memory consolidation in adults. It also helps mood.",
  caption: { text: "Table 2: Sleep hours by group" },
  table: { rows: [[{ text: "Group" }, { text: "Hours" }], [{ text: "Control" }, { text: "7.1" }]] },
};
const names: Record<string, { name: string; meaning?: string }> = { green: { name: "Green", meaning: "Method" }, orange: { name: "Orange" } };
const colorName = (color: string) => spokenColor(names[color], color);

describe("reading mode's annotations in words (X1)", () => {
  it("says the colour by name and meaning, the kind, the words marked and the comment", () => {
    const phrase = annotationPhrase({ start: 0, end: 18, color: "green", kind: "underline", comment: "**check** the n" }, item, colorName);
    expect(phrase).toContain("Green (Method)");
    expect(phrase).toContain("underline");
    expect(phrase).toContain("“Sleep helps memory”");
    expect(phrase).toContain("comment: check the n");
    expect(phrase).not.toContain("**");
  });

  it("reads a caption's or a table cell's words, and shortens a long passage", () => {
    expect(partText(item, "caption")).toBe(item.caption.text);
    expect(partText(item, "cell:1:1")).toBe("7.1");
    const long = annotationPhrase({ start: 0, end: 400, color: "orange" }, { text: "word ".repeat(80) }, colorName);
    expect(long.length).toBeLessThan(120);
    expect(long).toContain("…");
  });

  it("names a block's annotations in reading order, with how many there are", () => {
    const label = annotationsLabel(
      [
        { start: 44, end: 63, color: "orange", kind: "strike" },
        { start: 0, end: 5, color: "green" },
      ],
      item,
      colorName,
    );
    expect(label.startsWith("2 annotations: ")).toBe(true);
    expect(label.indexOf("Sleep")).toBeLessThan(label.indexOf("It also helps mood"));
    expect(label).toContain("Orange strikethrough");
    expect(annotationsLabel([{ start: 0, end: 5, color: "blue" }], item, colorName)).toBe("Blue highlight: “Sleep”");
  });
});
