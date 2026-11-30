import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { JSDOM } = require("jsdom");
const K = require("../src/model.js"); require("../src/editor.js"); require("../src/adapters.js");
const citation = { text: "(Doe, 2024)", href: "https://cite.test/r/-?k=s&w=w&m=e30", keys: ["doe2024"] };
// Every other adapter is tested against its real editor in real-editors.test.mjs.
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
