// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { EditorController } from "./editor";

const editor = () =>
  new EditorController({ run: async () => ({}), call: async () => ({ result: {} }), onEvent: () => () => {} } as never, {} as never, {
    doc: 1,
    title: "Deck",
    pages: [{ w: 960, h: 540 }],
    patch: { doc: 1, rev: 1, dirty: false, selection: { collapsed: true, rects: [], caret: null } } as never,
  });

describe("the story seam", () => {
  it("gives the keyboard and the caret to a second story while it is edited, and back after", () => {
    const ed = editor();
    const log: string[] = [];
    ed.setFocusHandler(() => log.push("pages"));
    let editing = true;
    const rect = new DOMRect(10, 20, 1, 12);
    const off = ed.setStory({ active: () => editing, focus: () => log.push("notes"), caretRect: () => rect });
    ed.focus();
    expect(ed.caretRect()).toBe(rect);
    editing = false;
    ed.focus();
    expect(ed.caretRect()).toBeNull();
    editing = true;
    off();
    ed.focus();
    expect(log).toEqual(["notes", "pages", "pages"]);
  });
});
