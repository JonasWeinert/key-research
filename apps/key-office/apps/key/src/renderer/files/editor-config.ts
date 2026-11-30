import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, rectangularSelection } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit, syntaxHighlighting, HighlightStyle } from "@codemirror/language";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { javascript } from "@codemirror/lang-javascript";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { tags } from "@lezer/highlight";

export function languageFor(name: string): Extension {
  const ext = name.split(".").pop()?.toLowerCase();
  if (["js", "mjs", "cjs", "jsx", "ts", "tsx"].includes(ext ?? "")) return javascript({ typescript: ext === "ts" || ext === "tsx", jsx: ext === "jsx" || ext === "tsx" });
  if (ext === "html" || ext === "htm") return html();
  if (ext === "css") return css();
  return [];
}
export const indentationFor = (name: string) => /\.(py|r|rmd|qmd|jl)$/i.test(name) ? "    " : /\.(go|make)$/i.test(name) || name === "Makefile" ? "\t" : "  ";
export const lineSeparatorFor = (text: string) => text.match(/\r\n|\r|\n/)?.[0] ?? "\n";

const colors = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword], color: "var(--kx-accent-text)" },
  { tag: [tags.string, tags.regexp], color: "var(--kx-code-ink)" },
  { tag: [tags.number, tags.bool, tags.null], color: "var(--kx-accent-text)" },
  { tag: tags.comment, color: "var(--kx-text-2)", fontStyle: "italic" },
  { tag: [tags.typeName, tags.tagName, tags.attributeName], color: "var(--kx-accent-text)" },
]);
const theme = EditorView.theme({
  "&": { height: "100%", color: "var(--kx-text)", backgroundColor: "var(--kx-surface)" },
  ".cm-scroller": { overflow: "auto", fontFamily: 'ui-monospace, "SFMono-Regular", Menlo, monospace', fontSize: "13px", lineHeight: "1.65" },
  ".cm-content": { padding: "16px 0", caretColor: "var(--kx-accent)" },
  ".cm-gutters": { backgroundColor: "var(--kx-surface)", color: "var(--kx-text-3)", border: "none" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "var(--kx-accent-soft)" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": { backgroundColor: "var(--kx-accent-soft)" },
  ".cm-panels, .cm-tooltip": { backgroundColor: "var(--kx-surface)", color: "var(--kx-text)", borderColor: "var(--kx-border)" },
  ".cm-searchMatch": { backgroundColor: "var(--kx-accent-soft)", outline: "1px solid var(--kx-accent)" },
  ".cm-matchingBracket": { backgroundColor: "var(--kx-accent-soft)" },
  "&.cm-focused": { outline: "none" },
});

export function editorExtensions(name: string, text: string, wrap: boolean, readOnly: boolean): Extension[] {
  return [lineNumbers(), history(), drawSelection(), rectangularSelection(), EditorState.allowMultipleSelections.of(true),
    highlightActiveLine(), highlightActiveLineGutter(), foldGutter(), bracketMatching(), closeBrackets(), indentOnInput(),
    highlightSelectionMatches(), keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...searchKeymap, ...foldKeymap, indentWithTab]),
    languageFor(name), syntaxHighlighting(colors), indentUnit.of(indentationFor(name)),
    EditorState.lineSeparator.of(lineSeparatorFor(text)), theme, ...(wrap ? [EditorView.lineWrapping] : []),
    EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly),
  ];
}
