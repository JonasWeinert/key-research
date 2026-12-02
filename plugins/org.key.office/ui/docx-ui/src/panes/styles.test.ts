import { describe, expect, it } from "vitest";
import { describeProps } from "./styles";

describe("Style Inspector wording", () => {
  it("describes direct formatting as egui does", () => {
    expect(
      describeProps([
        { prop: "bold", value: true },
        { prop: "italic", value: false },
        { prop: "size", value: 13.5 },
        { prop: "align", value: "center" },
        { prop: "outlineLevel", value: 0 },
        { prop: "lineSpacing", value: { rule: "exactly", value: 12 } },
        { prop: "color", value: { Rgb: [255, 0, 16] } },
      ]),
    ).toEqual(["Bold", "Not Italic", "Size: 13.5 pt", "Alignment: Centered", "Outline level: Level 1", "Line spacing: Exactly 12 pt", "Font color: #FF0010"]);
  });
});
