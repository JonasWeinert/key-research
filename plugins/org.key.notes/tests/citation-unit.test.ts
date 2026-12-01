// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { buildSchemaExtensions, serializeNote } from "../ui/note-editor/schema";
import { citeHref, noteCitations } from "../ui/note-editor/citations";
import { citationMarks, citationMarksKey, citationNext, setCitationMarks, typeOutside, unitRange, wholeSelection } from "../ui/note-editor/citation-unit";

const href = citeHref([{ id: "s1", locator: "4" }]);
let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
});

/** "See (Doe, 2020, p. 4) here." with the citation a link. */
function make() {
  editor = new Editor({ extensions: buildSchemaExtensions(), content: `See [(Doe, 2020, p. 4)](${href}) here.`, contentType: "markdown" });
  return editor;
}

describe("a citation is one unit", () => {
  const c = { from: 5, to: 20 };
  it("sends text typed inside a citation after it", () => {
    expect(unitRange([c], { from: 10, to: 10 })).toEqual({ from: 20, to: 20 });
    expect(unitRange([c], { from: 8, to: 12 })).toEqual({ from: 20, to: 20 });
    // At its edges, and outside, nothing moves.
    expect(unitRange([c], { from: 5, to: 5 })).toEqual({ from: 5, to: 5 });
    expect(unitRange([c], { from: 20, to: 20 })).toEqual({ from: 20, to: 20 });
    expect(unitRange([c], { from: 2, to: 3 })).toEqual({ from: 2, to: 3 });
  });
  it("takes in a citation a selection reaches into from outside", () => {
    expect(unitRange([c], { from: 2, to: 10 })).toEqual({ from: 2, to: 20 });
    expect(unitRange([c], { from: 10, to: 25 })).toEqual({ from: 5, to: 25 });
    expect(wholeSelection([c], { from: 8, to: 12 })).toEqual(c);
    expect(wholeSelection([c], { from: 2, to: 12 })).toEqual({ from: 2, to: 20 });
  });
  it("finds the citation Backspace or Delete would edit into", () => {
    expect(citationNext([c], 20, "before")).toBe(c);
    expect(citationNext([c], 5, "after")).toBe(c);
    expect(citationNext([c], 12, "after")).toBe(c);
    expect(citationNext([c], 5, "before")).toBeUndefined();
    expect(citationNext([c], 21, "before")).toBeUndefined();
  });

  it("never splits a citation when text is typed in its middle", () => {
    const e = make();
    const [cite] = noteCitations(e.state.doc);
    expect(cite.text).toBe("(Doe, 2020, p. 4)");
    const placed = typeOutside(e.state, { from: cite.from + 3, to: cite.from + 3 }, "x", (tr) => e.view.dispatch(tr));
    expect(placed).toBe(true);
    const after = noteCitations(e.state.doc);
    expect(after).toHaveLength(1);
    expect(after[0].text).toBe("(Doe, 2020, p. 4)");
    expect(serializeNote(e)).toContain(`[(Doe, 2020, p. 4)](${href})x here.`);
  });

  it("keeps typed text out of the link at a citation's end", () => {
    const e = make();
    const [cite] = noteCitations(e.state.doc);
    e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, cite.to)));
    expect(typeOutside(e.state, { from: cite.to, to: cite.to }, ";", (tr) => e.view.dispatch(tr))).toBe(true);
    expect(noteCitations(e.state.doc)[0].text).toBe("(Doe, 2020, p. 4)");
    expect(e.state.storedMarks?.some((m) => m.type.name === "link") ?? false).toBe(false);
  });

  it("leaves typing elsewhere to the editor", () => {
    const e = make();
    expect(typeOutside(e.state, { from: 2, to: 2 }, "x", (tr) => e.view.dispatch(tr))).toBe(false);
  });
});

describe("the citations the pane marks", () => {
  it("lights citations up and maps them through edits", () => {
    editor = new Editor({ extensions: buildSchemaExtensions(), content: `A [(Doe, 2020)](${href}) b.`, contentType: "markdown" });
    const e = editor;
    e.registerPlugin(citationMarks());
    const [cite] = noteCitations(e.state.doc);
    setCitationMarks(e.view, [{ from: cite.from, to: cite.to, current: true }]);
    const marks = citationMarksKey.getState(e.state)!.find();
    expect(marks).toHaveLength(1);
    expect(marks[0].from).toBe(cite.from);
    e.view.dispatch(e.state.tr.insertText("zz", 1));
    expect(citationMarksKey.getState(e.state)!.find()[0].from).toBe(cite.from + 2);
    setCitationMarks(e.view, []);
    expect(citationMarksKey.getState(e.state)!.find()).toHaveLength(0);
  });
});
