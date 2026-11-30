import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { worker } from "./worker.mjs";
const K = createRequire(import.meta.url)("../src/model.js");
const send = (w, message) => new Promise(resolve => w.events.get("message")(message, { id: "key-test", url: "chrome-extension://key-test/options.html" }, resolve));
test("settings validate all values and drop unexpected fields", () => {
  assert.deepEqual(K.settings({ theme: "bad", plainFormat: "html", citeCommand: "evil}\\input{x}", token: "secret" }), { theme: "system", plainFormat: "markdown", citeCommand: "cite", floatingButton: true, fullText: true, transcript: true, saveTo: "library", pill: { enabled: true, categories: { academic: true, preprint: true, book: true, video: true, news: false, editors: true }, allow: [], block: [] }, docsClientId: "" });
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

test("floating button rules: off, block list, allow list, then categories; editors is the quote button", () => {
  const s = K.settings({ pill: { categories: { video: false }, allow: ["HTTPS://Example.org/journals/", "bad host", "*.ac.uk"], block: ["nature.com", "nature.com"] } });
  assert.deepEqual(s.pill.allow, ["example.org/journals", "*.ac.uk"]); assert.deepEqual(s.pill.block, ["nature.com"]);
  assert.deepEqual(K.pillAllowed(s, "https://www.nature.com/articles/x", "academic"), { show: false, reason: "blocked" });
  assert.deepEqual(K.pillAllowed(s, "https://link.nature.com/x", "academic"), { show: false, reason: "blocked" });
  assert.equal(K.pillAllowed(s, "https://example.org/journals/a", "news").show, true, "allowed overrides a category that is off");
  assert.equal(K.pillAllowed(s, "https://example.org/blog/a", "news").show, false);
  assert.equal(K.pillAllowed(s, "https://www.ox.ac.uk/paper", "video").show, true);
  assert.equal(K.pillAllowed(s, "https://youtube.com/watch?v=1", "video").show, false);
  assert.equal(K.pillAllowed(s, "https://example.org/journals/a", undefined).show, false, "never where Key cannot help");
  assert.equal(K.pillAllowed({ ...s, pill: { ...s.pill, enabled: false } }, "https://example.org/journals/a", "academic").reason, "off");
  assert.equal(K.settings({ floatingButton: false }).pill.categories.editors, false);
  assert.equal(K.settings({ pill: { categories: { editors: false } } }).floatingButton, false);
  assert.deepEqual(K.settings({ defaultTarget: { workspaceId: "w", collectionId: "c", extra: 1 } }).defaultTarget, { workspaceId: "w", collectionId: "c" });
});
