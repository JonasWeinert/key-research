import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url);
const { JSDOM } = require("jsdom");
const { capture } = require("../src/capture.js");
const fixture = () => new JSDOM(readFileSync(new URL("fixtures/academic.html", import.meta.url), "utf8"), { url: "https://publisher.test/article" });
test("academic capture preserves raw embedded evidence for Rust and removes form values", () => {
  const dom = fixture();
  try {
    const result = capture(dom.window.document);
    assert.equal(result.kind, "page");
    assert.match(result.html, /citation_doi/);
    assert.match(result.html, /application\/ld\+json/);
    assert.doesNotMatch(result.html, /private/);
    assert.equal("doi" in result, false);
  } finally { dom.window.close(); }
});
test("selection capture retains quote, context and text offsets", () => {
  const dom = fixture();
  try {
    const doc = dom.window.document;
    const range = doc.createRange();
    range.setStart(doc.querySelector("p").firstChild, 11);
    range.setEnd(doc.querySelector("p").firstChild, 28);
    doc.getSelection().addRange(range);
    const c = capture(doc, { kind: "selection" });
    assert.equal(c.anchor.quote.exact, "selected evidence");
    assert.match(c.anchor.quote.prefix, /Before the $/);
    assert.match(c.anchor.quote.suffix, /^ after/);
    assert.equal(c.anchor.position.end - c.anchor.position.start, 17);
    doc.getSelection().removeAllRanges();
    assert.throws(() => capture(doc, { kind: "selection" }), /Select/);
  } finally { dom.window.close(); }
});
test("media, PDFs and links send ordinary source intents, refusing non-web targets", () => {
  const dom = fixture();
  try {
    for (const kind of ["image", "video", "link"]) {
      assert.equal(capture(dom.window.document, { kind, url: "https://cdn.test/item" }).url, "https://cdn.test/item");
      assert.throws(() => capture(dom.window.document, { kind, url: "javascript:alert(1)" }), /HTTP/);
    }
    assert.equal(capture(new JSDOM("", { url: "https://cdn.test/file.pdf?q=1" }).window.document).kind, "pdf");
    assert.throws(() => capture(dom.window.document, { kind: "unknown" }), /Unknown/);
    dom.window.document.body.textContent = "x".repeat(8 * 1024 * 1024);
    assert.throws(() => capture(dom.window.document), /too large/);
  } finally { dom.window.close(); }
});
