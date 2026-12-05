import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { candidates, signInAddress } = createRequire(import.meta.url)("../src/find-pdf.js");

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

test("a refresh that sends the page on to a PDF is followed", () => {
  const found = candidates(page({ metas: [{ httpEquiv: "Refresh", content: "0;URL=https://files.example/1-s2.0-S1-main.pdf?X-Sig=abc" }] }));
  assert.equal(found[0].url, "https://files.example/1-s2.0-S1-main.pdf?X-Sig=abc");
  // A refresh to another page is not a PDF.
  assert.deepEqual(candidates(page({ metas: [{ httpEquiv: "refresh", content: "5; url=/login" }] })), []);
});
test("a PDF shown inside the page is taken", () => {
  assert.equal(candidates(page({ embeds: [{ type: "application/pdf", src: "/viewer/file?id=9" }] }))[0].url, "https://publisher.example/viewer/file?id=9");
  assert.equal(candidates(page({ embeds: [{ type: null, src: "/stamp/getPDF.jsp?arnumber=9" }] }))[0].url, "https://publisher.example/stamp/getPDF.jsp?arnumber=9");
  assert.deepEqual(candidates(page({ embeds: [{ type: "text/html", src: "/ads/frame.html" }] })), []);
});
test("a PDF control that keeps its address in a data attribute is taken", () => {
  const found = candidates(page({ data: [{ value: "/article-pdf/135/2/645/1.pdf", text: " PDF " }, { value: "/doi/suppl/x/s1.pdf", text: "Supporting PDF" }, { value: "/share", text: "Share" }] }));
  assert.deepEqual(found.map((f) => f.url), ["https://publisher.example/article-pdf/135/2/645/1.pdf"]);
});
test("a page that names another article gives nothing", () => {
  const other = { metas: [{ name: "citation_doi", content: "10.1/other" }, { name: "citation_pdf_url", content: "/other.pdf" }] };
  assert.deepEqual(candidates(page({ ...other, doi: "10.1/mine" })), []);
  // The same article (however its DOI is written), or no article named or asked for: taken.
  assert.equal(candidates(page({ ...other, doi: "https://doi.org/10.1/OTHER" })).length, 1);
  assert.equal(candidates(page(other)).length, 1);
  assert.equal(candidates(page({ metas: [{ name: "citation_pdf_url", content: "/mine.pdf" }], doi: "10.1/mine" })).length, 1);
});
test("viewer and direct forms of a PDF address count as PDFs", () => {
  const found = candidates(page({ anchors: [{ href: "/doi/epdf/10.1/x", text: "View PDF" }, { href: "/doi/pdfdirect/10.1/x", text: "Download PDF" }] }));
  assert.equal(found.length, 2);
});

test("sign-in pages are known by their address, articles and proxy hand-offs are not", () => {
  for (const url of [
    "https://login.microsoftonline.com/abc/saml2?SAMLRequest=x",
    "https://accounts.google.com/v3/signin/identifier",
    "https://my.openathens.net/?passiveLogin=false",
    "https://idp.lse.ac.uk/idp/profile/SAML2/Redirect/SSO",
    "https://www.tandfonline.com/action/ssostart?idp=x",
    "https://www.sciencedirect.com/user/login",
    "https://shibboleth.cambridge.org/Shibboleth.sso/discovery",
    "https://wayf.ukfederation.org.uk/DS",
  ])
    assert.equal(signInAddress(url), true, url);
  for (const url of [
    "https://lse.idm.oclc.org/login?qurl=https%3A%2F%2Fwww.nature.com%2Farticles%2Fx",
    "https://archpedi-jamanetwork-com.lse.idm.oclc.org/article.aspx?doi=10.1001/x",
    "https://www.nature.com/articles/s41586-020-1",
    "https://onlinelibrary.wiley.com/doi/epdf/10.1002/x",
    "https://www.authorea.com/users/1/articles/2",
    "https://casereports.bmj.com/content/1",
  ])
    assert.equal(signInAddress(url), false, url);
});
