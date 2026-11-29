import { describe, expect, it } from "vitest";
import { tooltipLines } from "./view";

const rect = { page: 0, x: 0, y: 0, w: 10, h: 10 };

describe("tooltipLines", () => {
  it("words tracked changes, comments, notes and fields as Word's ScreenTips", () => {
    const rev = tooltipLines({ kind: "revision", rect, author: "Ada", action: "Inserted", text: "Ash glaze", date: "not a date" }, true);
    expect(rev).toEqual({ title: "Ada, not a date", body: "Inserted: Ash glaze" });
    expect(tooltipLines({ kind: "comment", rect, author: "Ada", text: "Which glazes?" }, true)).toEqual({ title: "Ada", body: "Which glazes?" });
    expect(tooltipLines({ kind: "footnote", rect, note: "endnote", text: "Fired at 1200 °C." }, true)?.title).toBe("Endnote");
    expect(tooltipLines({ kind: "field", rect, field: "PAGE", text: "PAGE" }, false)?.title).toBe("Field: PAGE");
    expect(tooltipLines({ kind: "link", rect, href: "https://example.com" }, true)?.hint).toBe("⌘-click to follow link");
    expect(tooltipLines({ kind: "comment", rect }, true)).toBeNull();
  });
});
