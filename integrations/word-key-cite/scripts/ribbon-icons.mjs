// The Key tab's button icons on Word's ribbon, drawn from Key's icon set (office-kit's
// glyphs.ts, the editor's own: Insert Citation, Citations, Bibliography, Refresh, Check
// References, Convert): PNGs at the sizes Office asks for (16, 32, 80), ink plus the teal caret
// stroke, rendered in headless Chromium (Playwright). They are committed in src/ribbon/, so
// packaging needs no browser; run this again when those glyphs change.
//   node integrations/word-key-cite/scripts/ribbon-icons.mjs
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const keyRepo = resolve(root, "../..");
const out = join(root, "src", "ribbon");
const glyphSource = readFileSync(join(keyRepo, "plugins/org.key.office/ui/office-kit/src/icons/glyphs.ts"), "utf8");
const aliases = readFileSync(join(keyRepo, "plugins/org.key.office/ui/office-kit/src/icons/app.ts"), "utf8");
// The button → the editor's icon for that command (CitationsGroup, office-kit citations/ui/panels.tsx).
export const BUTTONS = { insert: "cite", citations: "citation", bibliography: "bibliography", refresh: "sync", check: "references", convert: "convert" };
export const SIZES = [16, 32, 80];
// Ink reads on Word's light and dark ribbons alike; the caret is Key Teal (--kx-accent).
const INK = "#5b5b60";
const CARET = "#177878";

function glyph(name) {
  const alias = new RegExp(`\\b${name}: "([A-Za-z]+)"`).exec(aliases)?.[1];
  const real = alias ?? name;
  const m = new RegExp(`\\n  ${real}: \\{ ink: "([^"]*)"(?:, caret: "([^"]*)")?`).exec(glyphSource);
  if (!m) throw new Error(`No glyph ${name}`);
  return { ink: m[1], caret: m[2] };
}
function svg(g, size) {
  // A 16 grid drawn at 1.5; a touch heavier at 16 px so it holds on the ribbon.
  const stroke = size <= 16 ? 1.6 : 1.5;
  const path = (d, color) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 16 16">${path(g.ink, INK)}${g.caret ? path(g.caret, CARET) : ""}</svg>`;
}

const workspace = createRequire(join(keyRepo, "apps/key-office/package.json"));
const { chromium } = workspace("playwright");
// Playwright's own headless shell, or (another Playwright version's download) one already there.
async function launch() {
  try {
    return await chromium.launch({ headless: true });
  } catch (error) {
    const cache = join(process.env.HOME ?? "", "Library/Caches/ms-playwright");
    const { readdirSync, existsSync } = await import("node:fs");
    for (const dir of readdirSync(cache).filter((d) => d.startsWith("chromium_headless_shell-")).sort().reverse()) {
      for (const arch of ["chrome-headless-shell-mac-arm64", "chrome-headless-shell-mac-x64", "chrome-headless-shell-linux64"]) {
        const exe = join(cache, dir, arch, "chrome-headless-shell");
        if (existsSync(exe)) return chromium.launch({ headless: true, executablePath: exe });
      }
    }
    throw error;
  }
}
const browser = await launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  mkdirSync(out, { recursive: true });
  for (const [button, name] of Object.entries(BUTTONS)) {
    const g = glyph(name);
    for (const size of SIZES) {
      await page.setViewportSize({ width: size, height: size });
      await page.setContent(`<html><body style="margin:0;background:transparent">${svg(g, size)}</body></html>`);
      const png = await page.locator("svg").screenshot({ omitBackground: true });
      writeFileSync(join(out, `${button}-${size}.png`), png);
    }
  }
} finally {
  await browser.close();
}
console.log(`Ribbon icons in ${out}`);
