import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
const shell = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const browser = await chromium.launch({ headless: true, executablePath: process.env.KEY_CHROMIUM_EXECUTABLE || shell, args: ["--single-process", "--no-zygote", "--disable-background-networking", "--no-proxy-server"] });
const citation = { text: "(Doe, 2024)", href: "https://cite.test/r/doi%3A10.1234%2Fexample?k=s&w=w&m=e30", keys: ["doe2024"], ids: ["s"] };
try {
  const context = await browser.newContext();
  await context.addInitScript(({ citation }) => {
    const listeners = [];
    globalThis.chrome = { runtime: { id: "fixture", getURL: file => `https://key-extension.test/${file}`, onMessage: { addListener: fn => listeners.push(fn), removeListener: fn => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); } },
      sendMessage: async msg => {
        if (msg.keyContent) return { settings: { theme: "light", floatingButton: true } };
        if (msg.keyUi === "state") return { paired: true, connected: true, canCite: true, settings: { theme: "light", plainFormat: "markdown" }, workspace: { id: "w", name: "Research" } };
        if (msg.keyUi === "search") return { workspace: { id: "w", name: "Research" }, items: [{ id: "s", title: "A scholarly article", creators: [{ family: "Doe" }], year: 2024 }] };
        if (msg.keyUi === "cite") return citation;
      } } };
    globalThis.keyFixtureCommand = command => listeners.forEach(fn => fn({ keyCommand: command }, { id: "fixture" }));
  }, { citation });
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.hostname === "key-extension.test") {
      const file = new URL(`../dist/chrome/${path.basename(url.pathname)}`, import.meta.url);
      const type = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript" }[path.extname(url.pathname)];
      return route.fulfill({ contentType: type, body: readFileSync(file) });
    }
    if (url.hostname === "editor.test") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html><head><title>Editor fixture</title></head><body style="font:14px system-ui;padding:40px"><h1>Writing fixture</h1><textarea aria-label="Draft" style="width:600px;height:160px"></textarea><div contenteditable=true aria-label="Rich draft">Before replace after</div><script src="https://key-extension.test/citation-links.js"></script><script src="https://key-extension.test/model.js"></script><script src="https://key-extension.test/editor.js"></script><script src="https://key-extension.test/trigger.js"></script><script src="https://key-extension.test/content.js"></script></body></html>' });
    return route.abort();
  });
  const page = await context.newPage();
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.goto("https://editor.test/");
  await page.getByRole("textbox", { name: "Draft", exact: true }).focus();
  await page.keyboard.type("Before @key/");
  const picker = page.frameLocator('iframe[data-key-browser="picker"]');
  await picker.getByRole("option").waitFor();
  assert.equal(await page.locator("textarea").inputValue(), "Before @key/", "opening the picker must not remove the trigger");
  // Even a page that knows the nonce cannot forge an iframe response.
  await page.evaluate(() => { const frame = document.querySelector("iframe"); const p = new URLSearchParams(new URL(frame.src).hash.slice(1)); window.postMessage({ keyPicker: true, nonce: p.get("nonce"), citation: { text: "forged", href: "https://evil.test/" } }, "*"); });
  assert.equal(await page.locator("textarea").inputValue(), "Before @key/");
  await picker.getByRole("combobox").press("Enter");
  await picker.getByRole("button", { name: "Insert citation" }).waitFor();
  await picker.getByRole("combobox").press("Meta+Enter");
  await page.locator("iframe").waitFor({ state: "detached" });
  assert.equal(await page.locator("textarea").inputValue(), `Before [${citation.text}](${citation.href})`);
  assert.equal(await page.locator("textarea").evaluate(el => document.activeElement === el), true);
  await page.evaluate(() => keyFixtureCommand("insert"));
  await picker.getByRole("combobox").waitFor();
  await picker.getByRole("combobox").press("Escape");
  await page.locator("iframe").waitFor({ state: "detached" });
  // A rebuilt content script replaces its listeners and affordances without a tab reload.
  await page.addScriptTag({ content: readFileSync(new URL("../src/content.js", import.meta.url), "utf8") });
  await page.evaluate(() => keyFixtureCommand("insert"));
  await picker.getByRole("combobox").waitFor();
  assert.equal(await page.locator("iframe").count(), 1);
  await picker.getByRole("combobox").press("Escape");
  await page.locator("iframe").waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
  console.log("Headless picker: inline trigger, multi-select keyboard, isolated frame response, spoof rejection, insertion, cancellation and focus passed");
} finally { await browser.close(); }
