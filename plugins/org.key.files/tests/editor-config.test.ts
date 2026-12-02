import { applyTextChanges } from "../ui/line-endings";
import { describe, expect, it } from "vitest";
import { EditorSelection, EditorState } from "@codemirror/state";
import { syntaxTree, ensureSyntaxTree, foldable, indentUnit } from "@codemirror/language";
import { editorExtensions, indentationFor, lineSeparatorFor } from "../ui/editor-config";

describe("connected file editor", () => {
  it("parses TypeScript and supplies folding, multiple cursors and file indentation", () => {
    const created = EditorState.create({ doc: 'function run() {\n  return "value";\n}\n', extensions: editorExtensions("script.ts", "", true, false) });
    // A state's syntax tree is the one its creation parsed in 20 ms (`LanguageState.init`);
    // under load that is partial. `ensureSyntaxTree` finishes the parse in the shared parse
    // context, but `syntaxTree` and `foldable` read only the next state's tree: take it.
    expect(ensureSyntaxTree(created, created.doc.length, 30_000)).not.toBeNull();
    const state = created.update({}).state;
    expect(syntaxTree(state).length).toBe(state.doc.length);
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

it.each([
  ["data.json", '{"value":42}'], ["config.yaml", "enabled: true\n"], ["config.toml", '[project]\nname = "Key"\n'],
  ["note.md", "# Heading\n\n**Emphasis**\n"], ["report.Rmd", '---\ntitle: Report\n---\n\n```{r}\nx <- 42\n```\n'], ["report.qmd", '# Report\n\n```{python}\nx = 42\n```\n'],
  ["analysis.py", 'def mean(values):\n    return sum(values) / len(values)\n'], ["analysis.R", "mean <- function(x) sum(x) / length(x)\n"], ["analysis.jl", "function mean(x)\n  sum(x) / length(x)\nend\n"],
  ["run.sh", '#!/bin/sh\nprintf "%s" "$HOME"\n'], ["query.sql", "SELECT title FROM sources WHERE year > 2020;"], ["paper.tex", "\\section{Methods}\n\\textbf{Evidence}"],
  ["references.bib", '@article{doe2024,\n title = "Evidence",\n year = 2024\n}\n'], ["index.html", "<h1>Title</h1>"], ["style.css", "body { color: var(--text); }"],
  ["feed.xml", '<feed><title>Key</title></feed>'], ["table.csv", 'name,value\n"Quoted, name",42\n'], ["table.tsv", "name\tvalue\nKey\t42\n"],
  ["script", "#!/usr/bin/env python3\nprint(42)\n"], ["script", "#!/bin/bash\nprintf 'hello'\n"], ["app.tsx", "const view = <h1>Title</h1>;"],
])("parses %s with an installed grammar or a bounded format tokenizer", (name, text) => {
  const created = EditorState.create({ doc: text, extensions: editorExtensions(name, text, false, false) });
  expect(ensureSyntaxTree(created, created.doc.length, 30_000)).not.toBeNull();
  // The finished parse is the next state's (see the TypeScript case above).
  const state = created.update({}).state;
  const tree = syntaxTree(state); expect(tree.length).toBe(state.doc.length); expect(tree.topNode.firstChild, tree.toString()).not.toBeNull();
});
