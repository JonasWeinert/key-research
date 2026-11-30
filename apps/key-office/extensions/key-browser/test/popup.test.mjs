import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { worker } from "./worker.mjs";
const K = createRequire(import.meta.url)("../src/model.js");
test("popup describes PDFs, ordinary pages and privileged browser pages", () => {
  assert.equal(K.pageCapabilities({ url: "https://example.org/p.pdf?token=secret" }).kind, "pdf");
  assert.equal(K.pageCapabilities({ url: "https://example.org/page" }).canClip, true);
  for (const url of ["chrome://extensions", "file:///etc/passwd", "javascript:alert(1)", "about:blank"]) assert.equal(K.pageCapabilities({ url }).canClip, false);
  assert.equal(K.connectionLabel({ paired: true, connected: false }), "Key is not running");
});
test("page scripts cannot ask for privileged UI state", () => {
  const w = worker();
  assert.equal(w.events.get("message")({ keyUi: "state" }, { id: "other", url: "https://hostile.test/" }, () => assert.fail()), undefined);
});
test("both packages contain the popup, scripts and generated native theme tokens", () => {
  execFileSync(process.execPath, [new URL("../build.mjs", import.meta.url).pathname]);
  for (const browser of ["chrome", "firefox"]) {
    const base = new URL(`../dist/${browser}/`, import.meta.url);
    const manifest = JSON.parse(readFileSync(new URL("manifest.json", base)));
    assert.equal((manifest.action ?? manifest.browser_action).default_popup, "popup.html");
    for (const file of ["popup.html", "popup.js", "model.js", "ui.css"]) assert.ok(existsSync(new URL(file, base)));
    const css = readFileSync(new URL("tokens.css", base), "utf8");
    assert.match(css, /--kx-bg:/);
    assert.match(css, /prefers-color-scheme: dark/);
    assert.match(css, /data-theme="dark"/);
  }
});
