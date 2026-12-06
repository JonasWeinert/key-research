// node --test integrations/word-key-cite/test
// Key Cite's logic against a stand-in for Key's local API: pairing as an add-in, searching, a
// citation in the document's format (Key's office.citation.field: Key's links, Zotero's or
// EndNote's field) in the package Word inserts, and the document's citations gathered for Key to read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { pairCode, pair, client, search, cite, gather, read, fieldOoxml, linksOoxml, citationOoxml, describe, waiting, KeyCiteError, htmlRuns, bibliographyOoxml, escapeXml, unescapeXml } = require("../src/key-cite-core.js");

function stub(routes) {
  const calls = [];
  const fetch = async (url, init) => {
    const u = new URL(url);
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ path: u.pathname, query: Object.fromEntries(u.searchParams), auth: init.headers.Authorization, body });
    const [status, value] = routes[u.pathname](body);
    return { ok: status < 400, status, json: async () => value };
  };
  return { fetch, calls };
}

test("pairs as an add-in and runs actions in the paired workspace", async () => {
  assert.match(pairCode(() => 0.0123), /^012-300$/);
  const { fetch, calls } = stub({
    "/v1/pair": () => [200, { token: "key_t", workspaceId: "w1", workspaces: [{ id: "w1", name: "Thesis" }] }],
    "/v1/actions/library.source.search": () => [200, { ok: true, result: { hits: [{ sourceId: "s1", title: "Sleep", source: { title: "Sleep and memory", year: 2020, creators: [{ family: "Doe" }, { family: "Roe" }, { family: "Poe" }] } }] } }],
  });
  const paired = await pair(fetch, "http://127.0.0.1:47616", "Key Cite for Word", "123-456");
  assert.deepEqual(calls[0].body, { name: "Key Cite for Word", code: "123-456", addin: true });
  const key = client(fetch, "http://127.0.0.1:47616", paired.token, paired.workspaceId);
  assert.deepEqual(await search(key, "sleep"), [{ id: "s1", label: "Doe et al. · 2020 · Sleep and memory" }]);
  assert.deepEqual(calls[1], { path: "/v1/actions/library.source.search", query: { workspaceId: "w1" }, auth: "Bearer key_t", body: { workspaceId: "w1", text: "sleep", limit: 20 } });
  assert.equal(describe({ title: "Untitled" }), "Untitled");
});

test("a citation is formatted by Key and comes back in the document's format", async () => {
  const csl = [{ id: "s1", type: "article-journal", title: "Sleep and memory" }];
  const pieces = [{ text: "(Doe, 2020, p. 12)", href: "https://cite.example/r/p1?k=s1&g=g1&n=0", works: [0] }];
  const { fetch, calls } = stub({
    "/v1/actions/library.cite.items": () => [200, { ok: true, result: csl }],
    "/v1/actions/library.cite.render": () => [200, { ok: true, result: { citations: [{ text: "(Doe, 2020, p. 12)", pieces, group: "g1" }] } }],
    "/v1/actions/office.citation.field": (b) =>
      b.format === "key"
        ? [200, { ok: true, result: { format: "key", text: "(Doe, 2020, p. 12)", pieces: b.pieces, group: b.group } }]
        : b.format === "endnote"
          ? [200, { ok: true, result: { format: "endnote", code: " ADDIN EN.CITE <EndNote/> ", notice: "No record numbers." } }]
          : [200, { ok: true, result: { format: "zotero", code: ` ADDIN ZOTERO_ITEM CSL_CITATION {"n":${b.items.length}} `, mark: "ZOTERO_ITEM CSL_CITATION {} RND1" } }],
  });
  const key = client(fetch, "http://127.0.0.1:1", "key_t", "w1");

  // Key's format (the default): one link per work, from the render's pieces.
  const keyed = await cite(key, [{ id: "s1", locator: "12" }]);
  assert.deepEqual(keyed, { format: "key", text: "(Doe, 2020, p. 12)", pieces, group: "g1" });
  assert.deepEqual(calls[1].body, { workspaceId: "w1", links: true, citations: [{ items: [{ id: "s1", locator: "12" }] }] });
  assert.deepEqual(calls[2].body, { items: [{ id: "s1", locator: "12" }], csl, text: "(Doe, 2020, p. 12)", format: "key", target: "word", pieces, group: "g1" });
  const links = citationOoxml(keyed);
  assert.match(links, /<Relationship Id="rIdKey1" Type="[^"]*\/hyperlink" Target="https:\/\/cite.example\/r\/p1\?k=s1&amp;g=g1&amp;n=0" TargetMode="External"\/>/);
  assert.match(links, /<w:hyperlink r:id="rIdKey1"><w:r><w:t xml:space="preserve">\(Doe, 2020, p. 12\)<\/w:t><\/w:r><\/w:hyperlink>/);
  assert.equal(linksOoxml([{ text: "A & B" }]).includes("<w:hyperlink"), false);

  const cited = await cite(key, [{ id: "s1", locator: "12" }], { format: "zotero" });
  assert.deepEqual(cited, { format: "zotero", text: "(Doe, 2020, p. 12)", code: ' ADDIN ZOTERO_ITEM CSL_CITATION {"n":1} ', mark: "ZOTERO_ITEM CSL_CITATION {} RND1" });
  assert.deepEqual(calls[5].body, { items: [{ id: "s1", locator: "12" }], csl, text: "(Doe, 2020, p. 12)", format: "zotero", target: "word" });
  const noted = await cite(key, [{ id: "s1" }], { format: "endnote" });
  assert.equal(noted.notice, "No record numbers.");
  await assert.rejects(cite(key, []), (e) => e instanceof KeyCiteError && e.code === "nothing_picked");
  await assert.rejects(cite(key, [{ id: "s1" }], { format: "bibtex" }), (e) => e.code === "bad_format");

  const ooxml = fieldOoxml(cited.code, "A & B");
  assert.match(ooxml, /<w:fldChar w:fldCharType="begin"\/><\/w:r><w:r><w:instrText xml:space="preserve"> ADDIN ZOTERO_ITEM CSL_CITATION \{&quot;n&quot;:1\} <\/w:instrText>/);
  assert.match(ooxml, /<w:t xml:space="preserve">A &amp; B<\/w:t><\/w:r><w:r><w:fldChar w:fldCharType="end"\/>/);
  assert.equal(citationOoxml(cited), fieldOoxml(cited.code, cited.text));
});

test("the document's links and fields are gathered for Key to read its citations", async () => {
  const rels = '<Relationships><Relationship Id="rId7" Type="hyperlink" Target="key://source/a?cite=x&amp;g=g1&amp;n=0" TargetMode="External"/><Relationship Id="rId8" Type="hyperlink" Target="key://source/b?g=g1&amp;n=1"/><Relationship Id="rId9" Type="hyperlink" Target="mailto:x@y"/></Relationships>';
  const doc =
    '<w:body><w:p><w:r><w:t>See </w:t></w:r><w:hyperlink r:id="rId7"><w:r><w:t>(A; </w:t></w:r></w:hyperlink><w:hyperlink r:id="rId8"><w:r><w:t>B)</w:t></w:r></w:hyperlink><w:r><w:t>.</w:t></w:r></w:p>' +
    '<w:p><w:hyperlink r:id="rId9"><w:r><w:t>mail</w:t></w:r></w:hyperlink><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> ADDIN ZOTERO_ITEM </w:instrText></w:r><w:r><w:instrText>CSL_CITATION {} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>(C)</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:body>';
  const gathered = gather(rels + doc);
  assert.deepEqual(gathered, {
    links: [
      { href: "key://source/a?cite=x&g=g1&n=0", text: "(A; " },
      { href: "key://source/b?g=g1&n=1", text: "B)", between: "" },
    ],
    fields: [" ADDIN ZOTERO_ITEM CSL_CITATION {} "],
  });
  const { fetch, calls } = stub({ "/v1/actions/office.citation.read": () => [200, { ok: true, result: { format: "zotero", citations: [] } }] });
  assert.equal((await read(client(fetch, "http://127.0.0.1:1", "key_t", "w1"), rels + doc)).format, "zotero");
  assert.deepEqual(calls[0].body, gathered);
});

test("Key's refusals come back as errors with their code and status", async () => {
  const { fetch } = stub({ "/v1/actions/library.source.search": () => [401, { ok: false, error: { code: "unauthorized", message: "Invalid or revoked API token" } }] });
  await assert.rejects(search(client(fetch, "http://x", "key_t", "w1"), "x"), (e) => e.status === 401 && e.code === "unauthorized");
});

test("review outputs Key sent to Word wait until placed", async () => {
  const item = (outputId, at, html) => ({ reviewId: "r1", review: "Sleep review", outputId, kind: outputId, label: outputId === "prisma" ? "PRISMA flow diagram" : "", at, payload: { marker: `key-review:r1/${outputId}`, html } });
  const { fetch, calls } = stub({ "/v1/actions/review.output.outbox": () => [200, { ok: true, result: { items: [item("prisma", 2, "<figure/>"), item("forest", 1, "<img/>"), item("empty", 0, "")], now: 3 } }] });
  const key = client(fetch, "http://127.0.0.1:1", "key_t", "w1");
  const found = await waiting(key, "wordDesktop", ["r1/forest@1"]);
  assert.deepEqual(calls[0].body, { workspaceId: "w1", target: "wordDesktop" });
  assert.deepEqual(found, [{ id: "r1/prisma@2", label: "Sleep review · PRISMA flow diagram", marker: "key-review:r1/prisma", html: "<figure/>", text: "", at: 2 }]);
});

test("writes the bibliography as Key's documents keep it: styled runs in its hidden bookmark", () => {
  const runs = htmlRuns('<div class="csl-left-margin">[1]</div><div class="csl-right-inline">Doe, J. <i>Sleep &amp; memory</i>. <span style="font-variant:small-caps;">Nat</span> 2<sup>nd</sup></div>');
  assert.deepEqual(runs, [
    { text: "[1]" },
    { text: "\t" },
    { text: "Doe, J. " },
    { text: "Sleep & memory", i: true },
    { text: ". " },
    { text: "Nat", sc: true },
    { text: " 2" },
    { text: "nd", sup: true },
  ]);
  const xml = bibliographyOoxml([{ id: "a", html: "Doe <i>A</i>" }, { id: "b", text: "Roe <B>" }], true, "_Key_Bibliography");
  assert.match(xml, /<w:bookmarkStart w:id="0" w:name="_Key_Bibliography"\/><w:r><w:t xml:space="preserve">Doe <\/w:t><\/w:r><w:r><w:rPr><w:i\/><\/w:rPr>/);
  assert.match(xml, /Roe &lt;B&gt;<\/w:t><\/w:r><w:bookmarkEnd w:id="0"\/><\/w:p>/);
  assert.equal((xml.match(/<w:pStyle w:val="Bibliography"\/><w:ind w:left="720" w:hanging="720"\/>/g) || []).length, 2);
  assert.match(xml, /w:styleId="Bibliography"/);
  // No entries yet: an empty paragraph keeps the bookmark, so the next update finds it.
  assert.match(bibliographyOoxml([], false, "_Key_Bibliography"), /<w:bookmarkStart[^>]*\/><w:r><\/w:r><w:bookmarkEnd/);
  assert.equal(unescapeXml(escapeXml('{"a":"<&>"}')), '{"a":"<&>"}');
});
