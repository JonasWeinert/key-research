import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { worker } from "./worker.mjs";
test("PDF clipping fetches signed-in bytes without injecting into the browser PDF viewer", async () => {
  const requests = [];
  const w = worker({ fetch: async (url, init) => {
    requests.push([String(url), init]);
    if (String(url).startsWith("https://publisher.test/")) return { ok: true, headers: new Headers(), blob: async () => new Blob(["%PDF-1.7 fixture"]) };
    return { ok: true, json: async () => ({ id: "pdf", title: "Article" }) };
  } });
  await new Promise(resolve => setImmediate(resolve));
  w.local.token = "fixture-secret";
  w.chrome.tabs.get = async () => ({ id: 1, url: "https://publisher.test/a.pdf?signature=fixture", title: "Article" });
  const result = await vm.runInContext('clipTab(1, { workspaceId: "w" })', w.context);
  assert.equal(result.id, "pdf");
  assert.equal(requests[0][1].credentials, "include");
  assert.match(requests[1][0], /^http:\/\/127\.0\.0\.1:47615\/clip-pdf\?/);
  assert.equal(requests[1][1].headers.authorization, "Bearer fixture-secret");
  assert.equal(requests[0][1].headers, undefined, "never send the bridge token to a publisher");
  assert.equal(w.local.recent[0].id, "pdf");
  assert.equal("url" in w.local.recent[0], false);
});
