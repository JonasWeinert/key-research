import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const K = createRequire(import.meta.url)("../src/outbox.js");

const tabs = [
  { id: 1, url: "https://www.overleaf.com/project/abc#x", active: false, lastAccessed: 5 },
  { id: 2, url: "https://docs.google.com/document/d/xyz/edit", active: true, lastAccessed: 9 },
  { id: 3, url: "https://www.overleaf.com/project/def", active: false, lastAccessed: 7 },
  { id: 4, url: "chrome://extensions", active: false },
];

test("an output goes to the address it names, the active editor, or the editor's latest tab", () => {
  assert.equal(K.pickTab(tabs, { url: "https://www.overleaf.com/project/abc" }).id, 1);
  assert.equal(K.pickTab(tabs, { editor: "googleDocs" }).id, 2);
  assert.equal(K.pickTab(tabs, { editor: "overleaf" }).id, 3);
  assert.equal(K.pickTab(tabs, {}).id, 2);
  assert.equal(K.pickTab([tabs[3]], {}), undefined);
  assert.equal(K.pickTab(tabs, { url: "https://example.org/none" }), undefined);
});

test("each output is inserted with the block operation and acknowledged", async () => {
  const sent = [];
  const items = [{ id: "o1", block: { latex: "x", marker: "m" }, target: { editor: "overleaf" } }, { id: "o2", block: { html: "<p>x</p>" }, target: { url: "https://nowhere.example/doc" } }];
  const key = async (path, init) => { sent.push([path, init?.body ? JSON.parse(init.body) : undefined]); return path === "/outbox" ? { ok: true, json: async () => ({ items }) } : { ok: true }; };
  const asked = [];
  const n = await K.deliverOutbox({ key, tabs: async () => tabs, ask: async (tab, op, args) => { asked.push([tab.id, op, args]); return { ok: true, notice: "Inserted" }; } });
  assert.equal(n, 2);
  assert.deepEqual(asked, [[3, "block", { block: items[0].block }]]);
  assert.deepEqual(sent.slice(1), [["/outbox/o1", { ok: true, detail: "Inserted" }], ["/outbox/o2", { ok: false, detail: "Open the document in the browser, then send the output again" }]]);
});
