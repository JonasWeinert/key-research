// node --test integrations/word-key-cite/test
// Key Cite's logic against a stand-in for Key's local API: pairing as an add-in, searching, and a
// citation built as Zotero's field (Key's office.citation.zoteroField) in the package Word inserts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { pairCode, pair, client, search, cite, fieldOoxml, describe, waiting, KeyCiteError } = require("../src/key-cite-core.js");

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

test("a citation is formatted by Key and comes back as Zotero's field", async () => {
  const csl = [{ id: "s1", type: "article-journal", title: "Sleep and memory" }];
  const { fetch, calls } = stub({
    "/v1/actions/library.cite.items": () => [200, { ok: true, result: csl }],
    "/v1/actions/library.cite.render": () => [200, { ok: true, result: { citations: [{ text: "(Doe, 2020, p. 12)" }] } }],
    "/v1/actions/office.citation.zoteroField": (b) => [200, { ok: true, result: { code: ` ADDIN ZOTERO_ITEM CSL_CITATION {"n":${b.items.length}} `, mark: "ZOTERO_ITEM CSL_CITATION {} RND1" } }],
  });
  const key = client(fetch, "http://127.0.0.1:1", "key_t", "w1");
  const cited = await cite(key, [{ id: "s1", locator: "12" }]);
  assert.deepEqual(cited, { text: "(Doe, 2020, p. 12)", code: ' ADDIN ZOTERO_ITEM CSL_CITATION {"n":1} ', mark: "ZOTERO_ITEM CSL_CITATION {} RND1" });
  assert.deepEqual(calls[1].body, { workspaceId: "w1", citations: [{ items: [{ id: "s1", locator: "12" }] }] });
  assert.deepEqual(calls[2].body, { items: [{ id: "s1", locator: "12" }], csl, text: "(Doe, 2020, p. 12)" });
  await assert.rejects(cite(key, []), (e) => e instanceof KeyCiteError && e.code === "nothing_picked");

  const ooxml = fieldOoxml(cited.code, "A & B");
  assert.match(ooxml, /<w:fldChar w:fldCharType="begin"\/><\/w:r><w:r><w:instrText xml:space="preserve"> ADDIN ZOTERO_ITEM CSL_CITATION \{&quot;n&quot;:1\} <\/w:instrText>/);
  assert.match(ooxml, /<w:t xml:space="preserve">A &amp; B<\/w:t><\/w:r><w:r><w:fldChar w:fldCharType="end"\/>/);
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
