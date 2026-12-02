// Latency benchmark in headless Chromium (rAF runs unthrottled there): opens the harness, makes
// a long document, types into its middle with real key events and prints window.__kdxPerf.
// Usage: npm run dev (in another shell), then `node dev/bench.mjs [url]`.
import { createRequire } from "node:module";
// Playwright from the apps/key-office workspace this package is in.
const require = createRequire(new URL("../../../../../apps/key-office/package.json", import.meta.url));
const { chromium } = require("playwright");

const url = process.argv[2] ?? "http://localhost:5199/?new=1";
const browser = await chromium.launch({ channel: process.env.BENCH_CHANNEL ?? "chrome" });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
page.on("console", (m) => m.type() === "error" && console.error("[page]", m.text()));
await page.goto(url);
await page.waitForSelector(".kdx-page");
const click = (label) => page.evaluate((l) => [...document.querySelectorAll("button")].find((b) => b.textContent.includes(l))?.click(), label);
const idle = (label) => page.waitForFunction((l) => ![...document.querySelectorAll("button")].find((b) => b.textContent.includes(l))?.disabled, label, { timeout: 120000 });
if (!url.includes("path=")) {
  const t0 = Date.now();
  await click("400");
  await page.waitForTimeout(100);
  await idle("400");
  console.log(`long document: ${Date.now() - t0} ms, content height ${await page.evaluate(() => document.querySelector(".kdx-content").style.height)}`);
}
// Into the middle: scroll halfway, click a page.
await page.evaluate(() => {
  const s = document.querySelector(".kdx-scroll");
  s.scrollTop = s.scrollHeight / 2;
});
await page.waitForTimeout(500);
const box = await page.locator(".kdx-scroll").boundingBox();
await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
await page.waitForTimeout(300);
await page.evaluate(() => window.__kdxPerf.reset());
await page.keyboard.type("The quick brown fox jumps over the lazy dog. ".repeat(4), { delay: 40 });
await page.waitForTimeout(800);
const typing = await page.evaluate(() => window.__kdxPerf.summary()); console.log("tilestats", await page.evaluate(() => JSON.stringify(window.__kdxTileStats)));
await page.evaluate(() => window.__kdxPerf.reset());
for (let i = 0; i < 60; i++) {
  await page.keyboard.press(i % 20 < 10 ? "ArrowDown" : "ArrowUp");
  await page.waitForTimeout(40);
}
await page.waitForTimeout(500);
const arrows = await page.evaluate(() => window.__kdxPerf.summary());
const fmt = (s) => `p50 ${s.p50.toFixed(1)} ms, p95 ${s.p95.toFixed(1)} ms, max ${s.max.toFixed(1)} ms (n=${s.count})`;
console.log("typing:");
for (const k of ["roundTrip", "caret", "caretTile", "tiles", "frame"]) console.log(`  ${k.padEnd(9)} ${fmt(typing[k])}`);
console.log("arrow keys:");
for (const k of ["roundTrip", "caret", "frame"]) console.log(`  ${k.padEnd(9)} ${fmt(arrows[k])}`);
await page.screenshot({ path: process.env.BENCH_SHOT ?? "/tmp/kdx-bench.png" });
await browser.close();
