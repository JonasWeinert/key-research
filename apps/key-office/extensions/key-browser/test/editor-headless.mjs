import { chromium } from "playwright-core";
import { readFileSync, existsSync } from "node:fs";
import assert from "node:assert/strict";
const shell = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const browser = await chromium.launch({ headless: true, executablePath: process.env.KEY_CHROMIUM_EXECUTABLE || (existsSync(shell) ? shell : undefined), args: ["--single-process", "--no-zygote", "--disable-background-networking", "--no-proxy-server"] });
try {
  const page = await browser.newPage();
  await page.setContent('<textarea aria-label="Draft">Before replace after</textarea><div contenteditable="true" aria-label="Rich draft"><b>Before </b>replace<i> after</i></div>');
  await page.addScriptTag({ content: readFileSync(new URL("../dist/chrome/citation-links.js", import.meta.url), "utf8") });
  for (const script of ["model.js", "editor.js"]) await page.addScriptTag({ content: readFileSync(new URL(`../src/${script}`, import.meta.url), "utf8") });
  await page.locator("textarea").focus();
  await page.evaluate(() => {
    const e = document.querySelector("textarea"); e.setSelectionRange(7, 14);
    globalThis.saved = KeyBrowser.saveEditor(e);
  });
  await page.evaluate(() => KeyBrowser.insertCitation(saved, { text: "(Doe, 2024)", href: "https://cite.test/r/-?k=s&w=w&m=e30", keys: ["doe2024"] }, { plainFormat: "latex" }));
  assert.equal(await page.locator("textarea").inputValue(), "Before \\cite{doe2024} after");
  await page.keyboard.press("Meta+z");
  assert.equal(await page.locator("textarea").inputValue(), "Before replace after", "citation must undo as a native edit");
  await page.evaluate(() => {
    const e = document.querySelector("[contenteditable]"); e.focus();
    const r = document.createRange(); r.selectNodeContents(e.childNodes[1]); getSelection().removeAllRanges(); getSelection().addRange(r);
    globalThis.saved = KeyBrowser.saveEditor(e);
  });
  await page.evaluate(() => KeyBrowser.insertCitation(saved, { text: "(Doe, 2024)", href: "https://cite.test/r/-?k=s&w=w&m=e30", ids: ["s"] }));
  assert.equal(await page.locator("[contenteditable] a").textContent(), "(Doe, 2024)");
  // Chromium preserves visible boundary spaces as NBSP during native insertHTML.
  assert.equal((await page.locator("[contenteditable] b").textContent()).replaceAll("\u00a0", " "), "Before ");
  assert.equal((await page.locator("[contenteditable] i").textContent()).replaceAll("\u00a0", " "), " after");
  await page.keyboard.press("Meta+z");
  assert.equal(await page.locator("[contenteditable]").textContent(), "Before replace after");
  console.log("Headless editor: saved selections, linked insertion, surrounding formatting and native undo passed");
} finally { await browser.close(); }
