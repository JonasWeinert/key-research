import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { JSDOM } = require("jsdom");
const K = require("../src/model.js"); require("../src/editor.js"); require("../src/adapters.js");
const citation = { text: "(Doe, 2024)", href: "https://cite.test/r/-?k=s&w=w&m=e30", keys: ["doe2024"] };
test("CodeMirror transactions use saved positions, preserve text and reject stale handles", () => {
  const dom = new JSDOM('<div class=cm-editor><div class=cm-content contenteditable=true></div></div>');
  const doc = dom.window.document, content = doc.querySelector(".cm-content"); content.focus();
  let value = "Before replace after", focus = 0;
  const view = { state: { doc: { toString: () => value }, selection: { main: { from: 7, to: 14 } } }, dispatch(tr) { value = value.slice(0, tr.changes.from) + tr.changes.insert + value.slice(tr.changes.to); }, focus() { focus++; } };
  content.cmView = { view };
  const saved = K.adapterOperation("save", {}, doc);
  assert.equal(saved.kind, "cm6");
  K.adapterOperation("insert", { handle: saved.handle, citation, settings: { plainFormat: "latex" } }, doc);
  assert.equal(value, "Before \\cite{doe2024} after"); assert.equal(focus, 1);
  assert.throws(() => K.adapterOperation("insert", { handle: saved.handle, citation }, doc), /expired/);
  const next = K.adapterOperation("save", {}, doc); value += " edit";
  assert.throws(() => K.adapterOperation("insert", { handle: next.handle, citation }, doc), /changed/);
  dom.window.close();
});
test("Monaco uses its model and executeEdits with undo boundaries", () => {
  const dom = new JSDOM('<div class=monaco-editor></div>');
  let value = "Before replace after", undos = 0;
  const model = { getValue: () => value, getOffsetAt: p => p.column - 1, getPositionAt: n => ({ lineNumber: 1, column: n + 1 }) };
  const editor = { hasTextFocus: () => true, getModel: () => model, getDomNode: () => dom.window.document.querySelector("div"), getSelection: () => ({ getStartPosition: () => ({ lineNumber: 1, column: 8 }), endLineNumber: 1, endColumn: 15 }), pushUndoStop() { undos++; }, executeEdits(_source, [{ range, text }]) { value = value.slice(0, range.startColumn - 1) + text + value.slice(range.endColumn - 1); return true; }, focus() {} };
  globalThis.monaco = { editor: { getEditors: () => [editor] } };
  try {
    const saved = K.adapterOperation("save", {}, dom.window.document);
    K.adapterOperation("insert", { handle: saved.handle, citation, settings: { plainFormat: "pandoc" } }, dom.window.document);
    assert.equal(value, "Before [@doe2024] after"); assert.equal(undos, 2);
  } finally { delete globalThis.monaco; dom.window.close(); }
});
test("a ProseMirror wrapper without a transaction API is left untouched", () => {
  const dom = new JSDOM('<div class=ProseMirror contenteditable=true>original</div>');
  const editor = dom.window.document.querySelector("div"); editor.focus();
  assert.throws(() => K.adapterOperation("save", {}, dom.window.document), /left unchanged/);
  assert.equal(editor.textContent, "original"); dom.window.close();
});
test("ProseMirror inserts a link through a real EditorView transaction", async () => {
  const dom = new JSDOM('<div id=mount></div>', { pretendToBeVisual: true });
  const previous = { window: globalThis.window, document: globalThis.document };
  globalThis.window = dom.window; globalThis.document = dom.window.document;
  const { Schema } = require("prosemirror-model");
  const { EditorState, TextSelection } = require("prosemirror-state");
  const { EditorView } = require("prosemirror-view");
  const schema = new Schema({ nodes: { doc: { content: "paragraph+" }, paragraph: { content: "text*", toDOM: () => ["p", 0] }, text: {} }, marks: { link: { attrs: { href: {} }, inclusive: false, toDOM: mark => ["a", { href: mark.attrs.href }, 0] } } });
  const initial = schema.node("doc", null, [schema.node("paragraph", null, [schema.text("Before replace after")])]);
  const view = new EditorView(document.querySelector("#mount"), { state: EditorState.create({ schema, doc: initial, selection: TextSelection.create(initial, 8, 15) }), handleScrollToSelection: () => true });
  view.dom.editor = { view }; view.focus();
  try {
    const saved = K.adapterOperation("save", {}, document);
    K.adapterOperation("insert", { handle: saved.handle, citation }, document);
    assert.equal(view.state.doc.textContent, "Before (Doe, 2024) after");
    const linked = view.dom.querySelector("a");
    assert.equal(linked.href, citation.href);
    assert.equal(linked.textContent, citation.text);
  } finally { view.destroy(); dom.window.close(); Object.assign(globalThis, previous); }
});
