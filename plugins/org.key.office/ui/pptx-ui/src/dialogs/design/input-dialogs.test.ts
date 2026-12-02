import { describe, expect, it } from "vitest";
import { designInputDialog } from "./input-dialogs";
import { transitionRows } from "./effect-menus";
import { prefsParams } from "./grid-options";
import { isMarkdownName } from "./outline";
import { reuseParams } from "./reuse-slides";

describe("commands without their input open the dialogs", () => {
  it("maps bare commands", () => {
    const cases: [string, unknown, string | null][] = [
      ["design.slideSize", {}, "slideSize"],
      ["design.slideSize", { preset: "standard" }, null],
      ["design.slideSize", { w: 720, h: 540 }, null],
      ["design.headerFooter", undefined, "headerFooter"],
      ["design.headerFooter", { slideNumber: true }, null],
      ["insert.table", {}, "table"],
      ["insert.table", { rect: [0, 0, 10, 10] }, "table"],
      ["insert.table", { rows: 2, cols: 3 }, null],
      ["insert.zoom", {}, "zoomInsert"],
      ["insert.zoom", { kind: "summary" }, null],
      ["insert.zoom", { kind: "slide", slides: [1] }, null],
      ["show.setup", {}, "setupShow"],
      ["show.setup", { loop: true }, null],
      ["show.customShow", {}, "customShow"],
      ["show.customShow", { name: "A", slides: [0] }, null],
      ["slide.fromOutline", {}, "outline"],
      ["slide.fromOutline", { text: "T" }, null],
      ["slide.reuse", {}, "reuseSlides"],
      ["slide.reuse", { path: "/a.pptx" }, null],
      ["media.options", {}, null],
      ["media.options", { autoplay: true }, null],
      ["transition.options", {}, "transitionOptions"],
      ["transition.options", { option: "l" }, null],
      ["animation.options", { index: 2 }, "animationOptions"],
      ["animation.options", { textBuild: "asOne" }, null],
      ["animation.timing", {}, "animationOptions"],
      ["animation.timing", { start: "onClick" }, null],
      ["design.colors", {}, null],
    ];
    for (const [id, params, dialog] of cases) expect(designInputDialog(id, params), `${id} ${JSON.stringify(params)}`).toBe(dialog);
  });
});

describe("dialog params", () => {
  it("lists a transition's options with the current one checked", () => {
    const rows = transitionRows("push", ["d", "l"], "l");
    expect(rows.map((r) => ("label" in r ? r.label : null))).toEqual(["From Top", "From Right"]);
    expect(rows.map((r) => ("params" in r ? r.params : null))).toEqual([{ option: "d" }, { option: "l" }]);
  });
  it("sends only changed snapping prefs", () => {
    const start = { snapToGrid: true, gridSpacing: 7.2, smartGuides: true, gridlines: false, guides: false };
    expect(prefsParams(start, { ...start, gridlines: true })).toBeNull();
    expect(prefsParams(start, { ...start, snapToGrid: false, gridSpacing: 500 })).toEqual({ snapToGrid: false, gridSpacing: 288 });
  });
  it("reuses the slides ticked", () => {
    expect(reuseParams({ data: "QQ==", name: "a.pptx" }, [3, 0], true)).toEqual({ data: "QQ==", name: "a.pptx", slides: [0, 3], keepFormatting: true });
    expect(isMarkdownName("notes.MD")).toBe(true);
    expect(isMarkdownName("notes.txt")).toBe(false);
  });
});

describe("Insert › Icons", () => {
  it("opens the icon picker without a name", async () => {
    const { designInputDialog } = await import("./input-dialogs");
    expect(designInputDialog("insert.icon", {})).toBe("icons");
    expect(designInputDialog("insert.icon", { name: "star" })).toBeNull();
  });
  it("filters the library by category and text", async () => {
    const { filterIcons, iconsOf } = await import("./icons");
    const list = iconsOf([{ name: "arrow-up", label: "Arrow up", category: "Arrows" }, { name: "star", label: "Star", category: "Marks" }, { label: "nameless" }]);
    expect(list).toHaveLength(2);
    expect(filterIcons(list, "Arrows", "").map((i) => i.name)).toEqual(["arrow-up"]);
    expect(filterIcons(list, "", "sta").map((i) => i.name)).toEqual(["star"]);
  });
});
