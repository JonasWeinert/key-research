import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const K = createRequire(import.meta.url)("../src/commands.js");
test("manifests use the same named commands, titles and bindings as the shared registry", () => {
  for (const browser of ["chrome", "firefox"]) {
    const m = JSON.parse(readFileSync(new URL(`../manifest.${browser}.json`, import.meta.url)));
    assert.deepEqual(Object.keys(m.commands), K.commandMetadata.map(s => s.id));
    for (const spec of K.commandMetadata) {
      assert.deepEqual(m.commands[spec.id].suggested_key, spec.suggested);
      assert.equal(m.commands[spec.id].description, spec.title);
      assert.equal(spec.category, "Browser"); assert.ok(spec.keys.mac.length);
    }
  }
});
test("context menus and shortcuts dispatch one action; restricted tabs never execute", async () => {
  const calls = [], listeners = {};
  const api = { tabs: { sendMessage: async (...a) => calls.push(a), query: async () => [{ id: 4, url: "https://editor.test/" }] }, commands: { onCommand: { addListener: fn => listeners.command = fn } }, runtime: { onInstalled: { addListener: fn => listeners.install = fn } }, contextMenus: { removeAll: async () => {}, create: spec => calls.push(spec), onClicked: { addListener: fn => listeners.context = fn } } };
  const { execute } = K.installCommands(api, async (...args) => calls.push(args));
  assert.equal(await execute("browser.insertCitation", { id: 1, url: "https://editor.test/" }), true);
  assert.deepEqual(calls.pop(), [1, { keyCommand: "insert" }]);
  assert.equal(await execute("browser.clip", { id: 2, url: "chrome://extensions" }), false);
  assert.equal(calls.length, 0);
  assert.equal(await execute("unknown", { id: 1, url: "https://editor.test/" }), false);
  listeners.context({ menuItemId: "browser.clip", mediaType: "image", srcUrl: "https://image.test/figure.png" }, { id: 3, url: "https://editor.test/" });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.pop(), [3, { kind: "image", url: "https://image.test/figure.png" }]);
  listeners.command("browser.insertCitation");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.pop(), [4, { keyCommand: "insert" }]);
});
