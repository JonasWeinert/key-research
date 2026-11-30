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
    assert.equal(c.anchor.selectors[0].exact, "selected evidence");
    assert.match(c.anchor.selectors[0].prefix, /Before the $/);
    assert.match(c.anchor.selectors[0].suffix, /^ after/);
    assert.equal(c.anchor.selectors[1].end - c.anchor.selectors[1].start, 17);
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
test("web anchors ignore script and form text like the existing web reader", () => {
  const dom = new JSDOM('<body><script>not indexed</script><p>Before <b>evidence</b> after</p><textarea>not indexed</textarea></body>', { url: "https://publisher.test/" });
  const doc = dom.window.document, r = doc.createRange(); r.selectNodeContents(doc.querySelector("b")); doc.getSelection().addRange(r);
  const c = capture(doc, { kind: "selection" });
  assert.deepEqual(c.anchor, { version: 1, kind: "web", selectors: [{ type: "TextQuoteSelector", exact: "evidence", prefix: "Before ", suffix: " after" }, { type: "TextPositionSelector", start: 7, end: 15 }] });
  dom.window.close();
});
test("page capture lists the live icon candidates for Rust to rank", () => {
  const dom = new JSDOM(`<head><base href="https://cdn.test/a/"><link rel="apple-touch-icon-precomposed" sizes="180x180" href="touch.png"><link rel="SHORTCUT ICON" href="/favicon.ico" type="image/x-icon"><link rel="mask-icon" href="mask.svg"><link rel="manifest" href="/site.webmanifest"><link rel="icon" href="javascript:alert(1)"><link rel="stylesheet" href="s.css"><link rel="icon" href="data:image/png;base64,iVBORw0KGgo="></head><p>Body</p>`, { url: "https://publisher.test/article" });
  try {
    const result = capture(dom.window.document);
    assert.deepEqual(result.icons, [
      { url: "https://cdn.test/a/touch.png", rel: "apple-touch-icon", sizes: "180x180" },
      { url: "https://cdn.test/favicon.ico", rel: "icon", type: "image/x-icon" },
      { url: "https://cdn.test/a/mask.svg", rel: "mask-icon" },
      { url: "https://cdn.test/site.webmanifest", rel: "manifest" },
      { url: "data:image/png;base64,iVBORw0KGgo=", rel: "icon" },
    ]);
    assert.equal("icons" in capture(dom.window.document, { kind: "link", url: "https://other.test/" }), false);
  } finally { dom.window.close(); }
});
