import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { worker } from "./worker.mjs";
const K = createRequire(import.meta.url)("../src/model.js");
const send = (w, message) => new Promise(resolve => w.events.get("message")(message, { id: "key-test", url: "chrome-extension://key-test/options.html" }, resolve));
test("settings validate all values and drop unexpected fields", () => {
  assert.deepEqual(K.settings({ theme: "bad", plainFormat: "html", citeCommand: "evil}\\input{x}", token: "secret" }), { theme: "system", plainFormat: "markdown", citeCommand: "cite", floatingButton: true, fullText: true, transcript: true, saveTo: "library", docsClientId: "" });
  assert.equal(K.settings({ theme: "dark", floatingButton: false }).floatingButton, false);
});
test("recent clips are bounded and cannot retain captured HTML or credentials", () => {
  const clips = Array.from({ length: 30 }, (_, i) => ({ id: String(i), title: "x".repeat(400), html: "private", token: "secret", url: "private", savedAt: 12 }));
  const result = K.recentClips(clips);
  assert.equal(result.length, 20);
  assert.equal(result[0].title.length, 300);
  assert.deepEqual(Object.keys(result[0]), ["id", "title", "savedAt"]);
  assert.deepEqual(K.recentClips({}), []);
});
test("options persist normalized settings and clear recent history without exposing the pairing token", async () => {
  const w = worker();
  assert.equal((await send(w, { keyUi: "settings", settings: { theme: "dark", token: "injected" } })).ok, true);
  const state = await send(w, { keyUi: "state" });
  assert.equal(state.settings.theme, "dark");
  assert.equal("token" in state, false);
  assert.equal("token" in state.settings, false);
  w.local.recent = [{ id: "1", title: "old" }];
  await send(w, { keyUi: "clearRecent" });
  assert.equal(w.local.recent, undefined);
  w.local.token = "secret";
  await send(w, { keyUi: "disconnect" });
  assert.equal(w.local.token, undefined);
});
