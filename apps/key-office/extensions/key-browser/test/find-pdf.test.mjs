import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { candidates } = createRequire(import.meta.url)("../src/find-pdf.js");

const page = (extra) => ({ url: "https://publisher.example/article/123", metas: [], links: [], anchors: [], ...extra });

test("the scholarly meta tag wins", () => {
  const found = candidates(page({ metas: [{ name: "citation_pdf_url", content: "/article/123/pdfft?token=1" }], anchors: [{ href: "/files/other.pdf", text: "Download PDF" }] }));
  assert.equal(found[0].url, "https://publisher.example/article/123/pdfft?token=1");
});
test("an alternate link of type PDF is taken", () => {
  assert.equal(candidates(page({ links: [{ rel: "alternate", type: "application/pdf", href: "https://cdn.example/a.pdf" }] }))[0].url, "https://cdn.example/a.pdf");
});
test("a plain PDF link is taken, a supplement or citation export is not", () => {
  const found = candidates(page({ anchors: [{ href: "/doi/suppl/10.1/x/suppl_file/s1.pdf", text: "Supporting information PDF" }, { href: "/action/showCitFormats?doi=10.1", text: "Download citation" }, { href: "/doi/pdf/10.1/x", text: "PDF" }] }));
  assert.deepEqual(found.map((f) => f.url), ["https://publisher.example/doi/pdf/10.1/x"]);
});
test("links that are not web addresses, or the page itself, are ignored", () => {
  assert.deepEqual(candidates(page({ anchors: [{ href: "javascript:void(0)", text: "PDF" }, { href: "#pdf", text: "PDF" }, { href: "ftp://x.example/a.pdf", text: "Download PDF" }, { href: "/article/123#", text: "View PDF" }] })), []);
});
test("a page with nothing that says PDF gives nothing", () => {
  assert.deepEqual(candidates(page({ anchors: [{ href: "/about", text: "About" }, { href: "/issue/4", text: "Full issue" }] })), []);
});
test("a relative meta address resolves against the page", () => {
  assert.equal(candidates({ url: "https://a.example/x/y", metas: [{ name: "Citation_PDF_URL", content: "../z.pdf" }] })[0].url, "https://a.example/z.pdf");
});
