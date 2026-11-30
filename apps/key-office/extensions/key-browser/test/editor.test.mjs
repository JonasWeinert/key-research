import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { JSDOM } = require("jsdom");
const K = require("../src/model.js"); require("../src/editor.js");
const citation = { text: "(Doe & Lee, 2024)", href: "https://cite.test/r/-?k=s&w=w&m=e30", ids: ["s"], keys: ["doe2024"] };
test("textarea inserts into the saved selection and supports all plain formats", () => {
  for (const [plainFormat, expected] of [["latex", "\\citep{doe2024}"], ["pandoc", "[@doe2024]"], ["markdown", `[${citation.text}](${citation.href})`]]) {
    const dom = new JSDOM('<textarea>Before replace after</textarea>');
    const editor = dom.window.document.querySelector("textarea");
    editor.setSelectionRange(7, 14);
    let inputs = 0; editor.addEventListener("input", () => inputs++);
    K.insertCitation(K.saveEditor(editor), citation, { plainFormat, citeCommand: "citep" });
    assert.equal(editor.value, `Before ${expected} after`);
    assert.equal(inputs, 1);
    assert.equal(editor.selectionStart, 7 + expected.length);
    dom.window.close();
  }
});
test("rich text inserts a safe linked citation and keeps surrounding markup", () => {
  const dom = new JSDOM('<div contenteditable="true"><b>Before </b>replace<i> after</i></div>');
  const doc = dom.window.document, editor = doc.querySelector("div");
  const range = doc.createRange(); range.selectNodeContents(editor.childNodes[1]);
  doc.getSelection().addRange(range);
  K.insertCitation(K.saveEditor(editor), { ...citation, text: '<img src=x onerror=alert(1)>' });
  assert.equal(editor.querySelector("a").textContent, '<img src=x onerror=alert(1)>');
  assert.equal(editor.querySelector("img"), null);
  assert.equal(editor.querySelector("b").textContent, "Before ");
  assert.equal(editor.querySelector("i").textContent, " after");
  dom.window.close();
});
test("stale selections, script URLs, unsafe keys and protected fields leave text alone", () => {
  const dom = new JSDOM('<textarea>original</textarea><input type=password value=private><div class=cm-editor><div contenteditable=true>x</div></div>');
  const field = dom.window.document.querySelector("textarea");
  const saved = K.saveEditor(field); field.value = "changed";
  assert.throws(() => K.insertCitation(saved, citation), /changed/);
  assert.equal(field.value, "changed");
  assert.equal(K.editorFor(dom.window.document.querySelector("input")), null);
  assert.equal(K.editorFor(dom.window.document.querySelector("[contenteditable]")), null);
  assert.throws(() => K.citationText({ ...citation, href: "javascript:alert(1)" }, {}), /invalid/);
  assert.throws(() => K.citationText({ ...citation, keys: ["x}\\input{secret}"] }, { plainFormat: "latex" }), /usable/);
  dom.window.close();
});
