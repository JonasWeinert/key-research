import { applyTextChanges } from "./line-endings";
import { describe, expect, it } from "vitest";
import { EditorSelection, EditorState } from "@codemirror/state";
import { syntaxTree, ensureSyntaxTree, foldable, indentUnit } from "@codemirror/language";
import { editorExtensions, indentationFor, lineSeparatorFor } from "./editor-config";

describe("connected file editor", () => {
  it("parses TypeScript and supplies folding, multiple cursors and file indentation", () => {
    const state = EditorState.create({ doc: 'function run() {\n  return "value";\n}\n', extensions: editorExtensions("script.ts", "", true, false) });
    ensureSyntaxTree(state, state.doc.length, 1000);
    expect(syntaxTree(state).toString()).toContain("FunctionDeclaration");
    expect(foldable(state, 0, state.doc.line(1).to)).not.toBeNull();
    const next = state.update({ selection: EditorSelection.create([EditorSelection.cursor(0), EditorSelection.cursor(17)]) }).state;
    expect(next.selection.ranges).toHaveLength(2);
    expect(state.facet(indentUnit)).toBe("  ");
    expect(indentationFor("analysis.py")).toBe("    ");
    expect(indentationFor("Makefile")).toBe("\t");
  });
  it("keeps CRLF and read-only configuration", () => {
    const text = "first\r\nsecond\r\n";
    const state = EditorState.create({ doc: text, extensions: editorExtensions("log", text, false, true) });
    expect(state.doc.toString()).toBe("first\nsecond\n");
    expect(state.sliceDoc()).toBe("first\nsecond\n");
    expect(state.facet(EditorState.readOnly)).toBe(true);
    expect(lineSeparatorFor(text)).toBe("\r\n");
  });
});

it("preserves mixed line endings through multiple edits and inserted lines", () => {
  const raw = "one\r\ntwo\nthree\rfour";
  const state = EditorState.create({ doc: raw });
  const update = state.update({ changes: [{ from: 0, to: 3, insert: "ONE" }, { from: 14, insert: "new\n" }] });
  expect(applyTextChanges(raw, update.changes)).toBe("ONE\r\ntwo\nthree\rnew\r\nfour");
});
