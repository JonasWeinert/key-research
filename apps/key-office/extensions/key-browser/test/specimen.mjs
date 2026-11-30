import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
const executablePath = process.env.KEY_CHROMIUM_EXECUTABLE || `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
let browser;
try {
  for (const theme of ["light", "dark"]) {
    browser = await chromium.launch({ headless: true, executablePath, args: ["--single-process", "--no-zygote", "--disable-background-networking", "--no-proxy-server"] });
    const context = await browser.newContext({ colorScheme: theme, viewport: { width: 800, height: 720 }, deviceScaleFactor: 1 });
    await context.addInitScript(({ theme }) => {
      const listeners = [];
      globalThis.chrome = { runtime: { id: "fixture", getURL: file => `https://key-extension.test/${file}`, onMessage: { addListener: fn => listeners.push(fn) }, openOptionsPage: () => globalThis.optionsOpened = true,
        sendMessage: async msg => {
          if (msg.keyContent) return { settings: { theme, floatingButton: true } };
          if (msg.keyUi === "state") return { paired: true, connected: true, canCite: true, canClip: true, settings: { theme, plainFormat: "markdown", citeCommand: "cite", floatingButton: true }, workspace: { id: "w", name: "Research" }, recent: [{ id: "1", title: "Understanding collective behaviour" }, { id: "2", title: "A practical guide to open research" }] };
          if (msg.keyUi === "search") return { workspace: { id: "w", name: "Research" }, items: [{ id: "s", title: "Understanding collective behaviour", creators: [{ family: "Doe" }, { family: "Lee" }], year: 2024, containerTitle: "Journal of Open Research" }, { id: "s2", title: "A practical guide to open research", creators: [{ family: "Smith" }], year: 2023 }] };
          if (["settings", "clearRecent", "disconnect", "clip"].includes(msg.keyUi)) return { ok: true };
        } }, tabs: { query: async () => [{ id: 1, title: "Understanding collective behaviour", url: "https://publisher.test/article" }] } };
    }, { theme });
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.hostname === "key-extension.test") return route.fulfill({ contentType: { ".html": "text/html", ".css": "text/css", ".js": "text/javascript" }[path.extname(url.pathname)], body: readFileSync(new URL(`../dist/chrome/${path.basename(url.pathname)}`, import.meta.url)) });
      if (url.hostname === "editor.test") return route.fulfill({ contentType: "text/html", body: `<!doctype html><title>Editor specimen</title><style>:root{color-scheme:${theme}}body{margin:48px;font:14px/1.5 system-ui;background:Canvas;color:CanvasText}textarea{width:600px;height:140px;display:block;margin-top:20px;font:14px/1.5 system-ui;background:Field;color:FieldText;border:1px solid GrayText;border-radius:8px;padding:14px}</style><h1>Research notes</h1><p>Choose a library source without leaving your writing.</p><textarea aria-label="Draft"></textarea><script src="https://key-extension.test/citation-links.js"></script><script src="https://key-extension.test/model.js"></script><script src="https://key-extension.test/editor.js"></script><script src="https://key-extension.test/trigger.js"></script><script src="https://key-extension.test/content.js"></script>` });
      return route.abort();
    });
    const page = await context.newPage();
    const errors = []; page.on("pageerror", error => errors.push(error.message));
    await page.setViewportSize({ width: 348, height: 480 });
    await page.goto("https://key-extension.test/popup.html");
    await page.getByText("Connected to Key", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Save page", exact: true }).isEnabled(), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 348);
    await page.screenshot({ path: `/tmp/key-browser-popup-${theme}.png`, fullPage: true });
    await page.getByRole("button", { name: "Open Key extension settings" }).click();
    assert.equal(await page.evaluate(() => optionsOpened), true);
    await page.setViewportSize({ width: 800, height: 720 });
    await page.goto("https://key-extension.test/options.html");
    await page.getByText("Connected to Key", { exact: true }).waitFor();
    await page.getByLabel("Plain text format").selectOption("latex");
    await page.getByText("Settings saved", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 800);
    await page.screenshot({ path: `/tmp/key-browser-options-${theme}.png`, fullPage: true });
    await page.goto("https://editor.test/");
    await page.locator("textarea").focus(); await page.keyboard.type("Evidence for this claim @key/");
    const picker = page.frameLocator("iframe");
    await picker.getByRole("option").first().waitFor();
    await picker.getByRole("combobox").press("Enter");
    assert.equal(await picker.getByRole("option").first().getAttribute("aria-selected"), "true");
    await page.screenshot({ path: `/tmp/key-browser-editor-${theme}.png`, fullPage: true });
    assert.deepEqual(errors, []);
    await browser.close();
    console.log(`${theme}: popup, options and focused editor/picker captured; settings, selection and overflow checks passed`);
  }
} finally { await browser?.close(); }
