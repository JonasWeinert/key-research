// Renders the app icon (apps/key/build/icon.png, 512 x 512, transparent margin) from the Graphite
// master in assets/logo. Uses headless Chrome through Playwright so the gradient, rim and shadow
// match the SVG exactly. Run from apps/key-office: `node scripts/build-app-icon.mjs`.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const source = resolve(root, process.argv[2] ?? "assets/logo/key-icon-graphite.svg");
const target = resolve(root, process.argv[3] ?? "apps/key-office/apps/key/build/icon.png");
const size = Number(process.argv[4] ?? 512);

const browser = await chromium.launch({ headless: true, channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  const data = readFileSync(source).toString("base64");
  await page.setContent(`<body style="margin:0;background:transparent"><img src="data:image/svg+xml;base64,${data}" style="display:block;width:${size}px;height:${size}px">`);
  await page.screenshot({ path: target, omitBackground: true });
} finally {
  await browser.close();
}
console.log(`${target} (${size} x ${size}) from ${source}`);
