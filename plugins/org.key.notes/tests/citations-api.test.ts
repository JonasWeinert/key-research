// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { buildSchemaExtensions, serializeNote } from "../ui/note-editor/schema";
import { CitationRefresh, citeHref, noteCitations } from "../ui/note-editor/citations";
import { citeStatusOf, noteCitationsApi, noteSnapshot } from "../ui/note-editor/citations-api";
import { citationMarksKey } from "../ui/note-editor/citation-unit";

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
});

const a = citeHref([{ id: "s1", locator: "4" }]);
const ab = citeHref([{ id: "s1" }, { id: "s2", prefix: "see" }]);
const body = `First [(Doe, 2020, p. 4)](${a}) and [(Doe, 2020; Lee, 2021)](${ab}).\n\nThen [(Doe, 2020, p. 4)](${a}) again.`;

describe("a note's citations as a writing surface's", () => {
  it("lists every citation in order and every work once", () => {
    editor = new Editor({ extensions: buildSchemaExtensions(), content: body, contentType: "markdown" });
    const links = noteCitations(editor.state.doc);
    const works = new Map([
      ["s1", { id: "s1", title: "Measuring attention", authors: "Doe", year: "2020" }],
      ["s2", null],
    ]);
    const snap = noteSnapshot({
      links,
      context: () => ({ before: "", after: "" }),
      works,
      issues: [{ severity: "warning", message: "Retracted", sourceId: "s1", citations: [0] }],
      style: "",
      styles: [],
      rendering: false,
      failed: false,
      canCheck: true,
      selected: null,
      focus: { work: "s1", index: 1 },
    });
    expect(snap.citations.map((c) => [c.id, c.text, c.works])).toEqual([
      ["c0", "(Doe, 2020, p. 4)", ["s1"]],
      ["c1", "(Doe, 2020; Lee, 2021)", ["s1", "s2"]],
      ["c2", "(Doe, 2020, p. 4)", ["s1"]],
    ]);
    expect(snap.citations[0].status).toBe("in");
    expect(snap.citations[1].status).toBe("partly");
    expect(snap.citations[0].flag).toBe("Retracted");
    expect(snap.works.map((w) => [w.key, w.number, w.count, w.status, w.title])).toEqual([
      ["s1", 1, 3, "certain", "Measuring attention"],
      ["s2", 2, 1, "none", ""],
    ]);
    expect(snap.works[0].inText).toEqual(["(Doe, 2020, p. 4)", "(Doe, 2020; Lee, 2021)"]);
    expect(snap.works[0].flag).toBe("Retracted");
    expect(snap.origins).toEqual([{ origin: "key", label: "Key", count: 3 }]);
    expect(snap.focus).toEqual({ work: "s1", index: 1, total: 3 });
    expect(snap.problems).toBe(1);
  });

  it("tells a citation's works together", () => {
    expect(citeStatusOf(["certain", "certain"]).status).toBe("in");
    expect(citeStatusOf(["certain", "none"]).status).toBe("partly");
    expect(citeStatusOf(["none"]).status).toBe("none");
    expect(citeStatusOf(["certain", "unknown"]).status).toBe("unknown");
  });

  it("steps through a work's citations, removes and finds them", async () => {
    editor = new Editor({ extensions: [...buildSchemaExtensions(), CitationRefresh], content: body, contentType: "markdown" });
    const api = noteCitationsApi(editor);
    expect(noteCitationsApi(editor)).toBe(api);
    let calls = 0;
    const off = api.subscribe(() => calls++);
    expect(api.snapshot().citations).toHaveLength(3);
    expect(api.snapshot()).toBe(api.snapshot());

    api.focusWork("s1");
    api.focusWork("s1");
    expect(api.snapshot().focus).toEqual({ work: "s1", index: 1, total: 3 });
    const lit = citationMarksKey.getState(editor.state)!.find();
    expect(lit).toHaveLength(3);
    const second = noteCitations(editor.state.doc)[1];
    expect(editor.state.selection.from).toBe(second.from);
    api.clearFocus();
    expect(citationMarksKey.getState(editor.state)!.find()).toHaveLength(0);

    await api.showCitation("c2", { focus: false });
    expect(api.snapshot().selected).toBe("c2");

    await api.removeWork("s2");
    expect(serializeNote(editor)).not.toContain("s2");
    expect(noteCitations(editor.state.doc).map((l) => l.items.map((i) => i.id))).toEqual([["s1"], ["s1"], ["s1"]]);
    expect(calls).toBeGreaterThan(0);
    off();
  });
});
