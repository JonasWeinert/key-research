import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const K = createRequire(import.meta.url)("../src/model.js");
test("service routing rejects lookalike hosts and unrelated pages", () => {
  assert.equal(K.docsDocument("https://docs.google.com.evil.test/document/x"), false);
  assert.equal(K.docsDocument("https://docs.google.com/spreadsheets/x"), false);
  assert.equal(K.overleafProject("https://overleaf.com.evil.test/project/x"), "");
  assert.equal(K.overleafProject("https://overleaf.com/learn"), "");
});
