import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url), { JSDOM } = require("jsdom");
const K = require("../src/model.js"); require("../src/editor.js"); require("../src/adapters.js");
for (const [fixture, url] of [["overleaf", "https://www.overleaf.com/project/fixture"], ["google-docs", "https://docs.google.com/document/d/fixture/edit"]]) {
  test(`${fixture}: refuse unvalidated service edits, preserving document and bibliography`, () => {
    const dom = new JSDOM(readFileSync(new URL(`fixtures/${fixture}.html`, import.meta.url)), { url });
    const before = dom.window.document.documentElement.outerHTML;
    const field = dom.window.document.querySelector("[contenteditable]");
    assert.equal(K.editorFor(field), null);
    assert.throws(() => K.adapterOperation("save", {}, dom.window.document), /left unchanged/);
    assert.equal(dom.window.document.documentElement.outerHTML, before);
    dom.window.close();
  });
}
test("service guards do not match lookalike host names or unrelated pages", () => {
  assert.equal(K.unsupportedService("https://docs.google.com.evil.test/document/x"), "");
  assert.equal(K.unsupportedService("https://example.test/project/x"), "");
  assert.equal(K.unsupportedService("https://overleaf.com/learn"), "");
});
