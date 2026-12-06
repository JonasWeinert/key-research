// Renders the browser extension's icons (extensions/key-browser/src/icons/key-<size>.png) from
// the Graphite tile in assets/logo: the same drawing as the app icon, without the macOS margin
// and shadow, so the tile fills a toolbar button. At 16 and 32 the rim is left out and the mark
// is a little larger, to stay clear at that size. Run from apps/key-office:
// `node scripts/build-extension-icons.mjs`.
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const office = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(office, "extensions/key-browser/src/icons");
mkdirSync(out, { recursive: true });

// The 120-grid tile of assets/logo/README.md (x6 y6 108x108 rx25), scaled to fill the canvas.
const tile = (small) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="4 4 112 112">
  <defs><linearGradient id="t" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3b3b40"/><stop offset="1" stop-color="#151517"/></linearGradient></defs>
  <rect x="6" y="6" width="108" height="108" rx="25" fill="url(#t)"/>
  ${small ? "" : '<rect x="6.5" y="6.5" width="107" height="107" rx="24.5" fill="none" stroke="#ffffff" stroke-opacity="0.14" opacity="0.6"/>'}
  <g transform="translate(60 60) scale(${small ? 0.8 : 0.7}) translate(-60 -60)">
    <rect x="30" y="22" width="11" height="76" rx="5.5" fill="#5cc4c0"/>
    <path d="M84 28 52 60 84 92" fill="none" stroke="#f5f5f7" stroke-width="${small ? 13 : 12}" stroke-linecap="round" stroke-linejoin="round"/>
  </g>
</svg>`;

const browser = await chromium.launch({ headless: true, channel: "chrome" });
try {
  for (const size of [16, 32, 48, 128]) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    const data = Buffer.from(tile(size <= 32)).toString("base64");
    await page.setContent(`<body style="margin:0;background:transparent"><img src="data:image/svg+xml;base64,${data}" style="display:block;width:${size}px;height:${size}px">`);
    await page.screenshot({ path: resolve(out, `key-${size}.png`), omitBackground: true });
    await page.close();
  }
} finally {
  await browser.close();
}
console.log(`${out}: key-16.png, key-32.png, key-48.png, key-128.png`);
