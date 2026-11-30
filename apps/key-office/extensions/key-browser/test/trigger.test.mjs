import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { JSDOM } = require("jsdom");
const K = require("../src/model.js"); require("../src/editor.js"); require("../src/trigger.js");
test("@key and LaTeX triggers carry query, command and exact replacement length", () => {
  assert.deepEqual(K.citationTrigger("Before @key/doe"), { query: "doe", command: undefined, remove: 8 });
  for (const command of ["cite", "citep", "citet", "parencite", "textcite", "autocite"]) assert.equal(K.citationTrigger(`\\${command}{doe`).command, command);
  for (const text of ["@key", "ordinary text", "\\input{x", "\\cite{doe}"]) assert.equal(K.citationTrigger(text), null);
});
test("typing a trigger replaces only the trigger and consumes an auto-paired brace", () => {
  const dom = new JSDOM('<textarea>Before \\citep{doe} after</textarea>');
  const field = dom.window.document.querySelector("textarea"); field.setSelectionRange(17, 17);
  const saved = K.saveEditor(field), trigger = K.citationTrigger(K.editorPrefix(saved));
  K.insertCitation(K.removeTrigger(saved, trigger.remove, !!trigger.command), { text: "Doe", href: "https://cite.test/r/-?k=s&w=w&m=e30", keys: ["doe2024"] }, { plainFormat: "latex", citeCommand: trigger.command });
  assert.equal(field.value, "Before \\citep{doe2024} after"); dom.window.close();
});
test("an @key trigger preserves an unrelated closing brace", () => {
  const dom = new JSDOM('<textarea>Before @key/doe} after</textarea>');
  const field = dom.window.document.querySelector("textarea"); field.setSelectionRange(15, 15);
  const saved = K.saveEditor(field), trigger = K.citationTrigger(K.editorPrefix(saved));
  K.insertCitation(K.removeTrigger(saved, trigger.remove, !!trigger.command), { text: "Doe", href: "https://cite.test/r/-?k=s&w=w&m=e30", keys: ["doe2024"] }, { plainFormat: "pandoc" });
  assert.equal(field.value, "Before [@doe2024]} after"); dom.window.close();
});
