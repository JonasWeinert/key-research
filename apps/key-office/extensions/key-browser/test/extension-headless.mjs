// New-headless Chromium, disposable profile only. No local server or user's browser profile.
import { chromium } from "playwright-core";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import assert from "node:assert/strict";
const executablePath = process.env.KEY_EXTENSION_CHROMIUM_EXECUTABLE || `${process.env.HOME}/Library/Caches/ms-playwright/chromium-1228/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;
const profile = await mkdtemp(join(tmpdir(), "key-extension-headless-"));
const extension = fileURLToPath(new URL("../dist/chrome", import.meta.url));
let context;
try {
  context = await chromium.launchPersistentContext(profile, { executablePath, headless: true, ignoreDefaultArgs: ["--disable-extensions"], args: ["--headless=new", "--single-process", "--no-zygote", "--disable-background-networking", `--disable-extensions-except=${extension}`, `--load-extension=${extension}`] });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker", { timeout: 10000 });
  const id = new URL(worker.url()).hostname;
  assert.ok(id);
  const manifest = JSON.parse(await readFile(join(extension, "manifest.json"), "utf8"));
  assert.equal(await worker.evaluate(() => chrome.runtime.getManifest().version), manifest.version);
  // The built extension's real runtime messaging, storage, content scripts and picker.
  await worker.evaluate(async () => {
    globalThis.fetch = async input => {
      const path = new URL(String(input)).pathname;
      if (path === "/info") return Response.json({ canClip: true, canCite: true, workspace: { id: "w", name: "Research" } });
      if (path === "/search") return Response.json({ workspace: { id: "w", name: "Research" }, items: [{ id: "s", title: "A scholarly article", creators: [{ family: "Doe" }], year: 2024 }] });
      if (path === "/cite") return Response.json({ text: "(Doe, 2024)", href: "https://cite.test/r/-?k=s&w=w&m=e30", ids: ["s"], keys: ["doe2024"] });
      throw Error("Unexpected fixture request " + path);
    };
    await chrome.storage.local.set({ token: "fixture-token", settings: { theme: "light", plainFormat: "markdown" } });
  });
  const page = await context.newPage();
  await page.goto(`chrome-extension://${id}/popup.html`);
  await page.getByText("Connected to Key", { exact: true }).waitFor();
  await context.route("https://editor.test/**", route => route.fulfill({ contentType: "text/html", body: '<!doctype html><title>Extension editor fixture</title><textarea aria-label="Draft" style="width:600px;height:160px"></textarea>' }));
  await page.goto("https://editor.test/");
  await page.getByRole("textbox", { name: "Draft" }).focus();
  await page.keyboard.type("Before @key/");
  const frame = page.frameLocator('iframe[data-key-browser="picker"]');
  await frame.getByRole("option").waitFor();
  await frame.getByRole("combobox").press("Enter");
  await frame.getByRole("combobox").press("Meta+Enter");
  await page.locator("iframe").waitFor({ state: "detached" });
  assert.equal(await page.locator("textarea").inputValue(), "Before [(Doe, 2024)](https://cite.test/r/-?k=s&w=w&m=e30)");
  console.log(`New-headless extension: MV3 worker ${id}, popup, real content-script/frame messaging and citation insertion passed`);
} finally {
  await context?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
