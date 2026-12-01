import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, rectangularSelection } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit, syntaxHighlighting, HighlightStyle, StreamLanguage, type StreamParser } from "@codemirror/language";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { javascript } from "@codemirror/lang-javascript";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { python } from "@codemirror/lang-python";
import { markdown } from "@codemirror/lang-markdown";
import { yaml } from "@codemirror/lang-yaml";
import { json } from "@codemirror/lang-json";
import { sql } from "@codemirror/lang-sql";
import { xml } from "@codemirror/lang-xml";
import { r } from "@codemirror/legacy-modes/mode/r";
import { julia } from "@codemirror/legacy-modes/mode/julia";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { stex } from "@codemirror/legacy-modes/mode/stex";
import { tags } from "@lezer/highlight";

// Small file formats with no installed grammar: tokenize their delimiters and strings.
const bibtex: StreamParser<{ quoted: boolean }> = {
  startState: () => ({ quoted: false }),
  token(stream, state) {
    if (state.quoted) { while (!stream.eol()) { const ch = stream.next(); if (ch === "\\") stream.next(); else if (ch === '"') { state.quoted = false; break; } } return "string"; }
    if (stream.eatSpace()) return null;
    if (stream.match(/^@[a-z]+/i)) return "keyword";
    if (stream.match(/^[\w:-]+(?=\s*=)/)) return "propertyName";
    if (stream.eat('"')) { state.quoted = true; return "string"; }
    if (stream.match(/^\d+/)) return "number";
    if (stream.match(/^[{},=]/)) return "punctuation";
    stream.next(); return "variableName";
  },
};
function delimited(separator: string): StreamParser<{ quoted: boolean }> {
  return { startState: () => ({ quoted: false }), token(stream, state) {
    if (stream.peek() === separator && !state.quoted) { stream.next(); return "punctuation"; }
    if (stream.peek() === '"') { stream.next(); if (state.quoted && stream.eat('"')) return "string"; state.quoted = !state.quoted; return "string"; }
    while (!stream.eol() && stream.peek() !== '"' && (state.quoted || stream.peek() !== separator)) stream.next();
    return state.quoted ? "string" : /^-?\d+(?:\.\d+)?$/.test(stream.current()) ? "number" : "variableName";
  } };
}
// The installed legacy modes use the older nominal StringStream type. Its public
// protocol is unchanged; parser fixtures above/below exercise every bridged mode.
const legacyLanguage = (parser: typeof r) => StreamLanguage.define(parser as unknown as StreamParser<unknown>);
const legacy = { r: legacyLanguage(r), julia: legacyLanguage(julia), toml: legacyLanguage(toml), shell: legacyLanguage(shell), tex: legacyLanguage(stex), bib: StreamLanguage.define(bibtex), csv: StreamLanguage.define(delimited(",")), tsv: StreamLanguage.define(delimited("\t")) };
const fencedLanguage = (info: string) => {
  const name = info.replace(/^[{]*/, "").split(/[},\s]/)[0].toLowerCase();
  return name === "python" || name === "py" ? python().language : name === "r" ? legacy.r : name === "julia" || name === "jl" ? legacy.julia : ["js", "javascript", "ts", "typescript"].includes(name) ? javascript({ typescript: name === "ts" || name === "typescript" }).language : name === "sql" ? sql().language : name === "json" ? json().language : name === "bash" || name === "sh" ? legacy.shell : null;
};
export function languageFor(name: string, text = ""): Extension {
  const ext = name.split(".").pop()?.toLowerCase();
  if (["js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx"].includes(ext ?? "")) return javascript({ typescript: ["ts", "mts", "cts", "tsx"].includes(ext!), jsx: ext === "jsx" || ext === "tsx" });
  if (["html", "htm"].includes(ext ?? "")) return html();
  if (ext === "css") return css();
  if (ext === "json" || ext === "jsonl" || ext === "ipynb") return json();
  if (ext === "yaml" || ext === "yml") return yaml();
  if (ext === "toml") return legacy.toml;
  if (["md", "markdown", "mdown", "rmd", "qmd"].includes(ext ?? "")) return markdown({ codeLanguages: fencedLanguage });
  if (ext === "py" || ext === "pyw" || /^#![^\n]*\bpython[\d.]*\b/.test(text)) return python();
  if (ext === "r") return legacy.r;
  if (ext === "jl") return legacy.julia;
  if (["sh", "bash", "zsh", "fish"].includes(ext ?? "") || /^#![^\n]*\b(?:ba|z|fi)?sh\b/.test(text)) return legacy.shell;
  if (ext === "sql") return sql();
  if (ext === "tex" || ext === "latex" || ext === "sty" || ext === "cls") return legacy.tex;
  if (ext === "bib") return legacy.bib;
  if (ext === "xml" || ext === "svg") return xml();
  if (ext === "csv") return legacy.csv;
  if (ext === "tsv") return legacy.tsv;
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
  "&": { height: "100%", color: "var(--kx-text)", backgroundColor: "var(--kx-bg)" },
  ".cm-scroller": { overflow: "auto", fontFamily: 'ui-monospace, "SFMono-Regular", Menlo, monospace', fontSize: "13px", lineHeight: "1.65" },
  ".cm-content": { padding: "16px 0", caretColor: "var(--kx-accent)" },
  ".cm-gutters": { backgroundColor: "var(--kx-bg)", color: "var(--kx-text-3)", border: "none" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "var(--kx-accent-soft)" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": { backgroundColor: "var(--kx-accent-soft)" },
  ".cm-panels, .cm-tooltip": { backgroundColor: "var(--kx-bg)", color: "var(--kx-text)", borderColor: "var(--kx-line-strong)" },
  ".cm-panels-bottom": { borderTop: "1px solid var(--kx-line-strong)" },
  ".cm-panel.cm-search": { padding: "6px 32px 6px 10px", font: "12px var(--kx-font)", color: "var(--kx-text-2)", lineHeight: "30px" },
  ".cm-panel.cm-search .cm-textfield": { font: "12px var(--kx-font)", color: "var(--kx-text)", backgroundColor: "var(--kx-bg)", border: "1px solid var(--kx-line-strong)", borderRadius: "5px", padding: "4px 7px", margin: "0 6px 0 0", minWidth: "180px", verticalAlign: "middle" },
  ".cm-panel.cm-search .cm-textfield:focus": { outline: "2px solid var(--kx-accent)", outlineOffset: "-1px" },
  ".cm-panel.cm-search .cm-button": { font: "12px var(--kx-font)", color: "var(--kx-text)", backgroundImage: "none", backgroundColor: "var(--kx-fill)", border: "0", borderRadius: "5px", padding: "4px 8px", margin: "0 4px 0 0", verticalAlign: "middle", textTransform: "capitalize", cursor: "pointer" },
  ".cm-panel.cm-search .cm-button:hover": { backgroundColor: "var(--kx-fill-2)" },
  ".cm-panel.cm-search label": { display: "inline-flex", alignItems: "center", gap: "4px", margin: "0 10px 0 4px", fontSize: "12px", verticalAlign: "middle" },
  ".cm-panel.cm-search input[type=checkbox]": { accentColor: "var(--kx-accent)", margin: "0" },
  ".cm-panel.cm-search button[name=close]": { top: "8px", right: "10px", color: "var(--kx-text-2)", fontSize: "16px", lineHeight: "1" },
  ".cm-searchMatch": { backgroundColor: "var(--kx-accent-soft)", outline: "1px solid var(--kx-accent)" },
  ".cm-matchingBracket": { backgroundColor: "var(--kx-accent-soft)" },
  "&.cm-focused": { outline: "none" },
});

export function editorExtensions(name: string, text: string, wrap: boolean, readOnly: boolean): Extension[] {
  return [lineNumbers(), history(), drawSelection(), rectangularSelection(), EditorState.allowMultipleSelections.of(true),
    highlightActiveLine(), highlightActiveLineGutter(), foldGutter(), bracketMatching(), closeBrackets(), indentOnInput(),
    highlightSelectionMatches(), keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...searchKeymap, ...foldKeymap, indentWithTab]),
    languageFor(name, text), syntaxHighlighting(colors), indentUnit.of(indentationFor(name)),
    theme, ...(wrap ? [EditorView.lineWrapping] : []),
    EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly),
  ];
}
