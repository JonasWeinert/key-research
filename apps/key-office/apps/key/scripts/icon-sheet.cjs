// Contact sheet for Key's icon set (Caret K, plugins/org.key.pdf/ui/reader/ui/glyphs.ts, generated
// from assets/icons/key-icons.json): every glyph at 12/14/16/20 and 48, outline and filled, light and dark.
// node scripts/icon-sheet.cjs [out.png]  (default: <tmp>/key-icon-sheet.png)
const { electron } = require("./lib/launch.cjs");
const { buildSync } = require("esbuild");
const { mkdtempSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const { tmpdir } = require("node:os");

const temp = mkdtempSync(path.join(tmpdir(), "key-icon-sheet-"));
const out = path.resolve(process.argv[2] || path.join(temp, "key-icon-sheet.png"));
const bundle = path.join(temp, "glyphs.cjs");
buildSync({ entryPoints: [path.resolve(__dirname, "../../../../../plugins/org.key.pdf/ui/reader/ui/glyphs.ts")], bundle: true, format: "cjs", platform: "node", outfile: bundle, logLevel: "silent" });
const { glyphs } = require(bundle);
// The drawing follows the reader's Glyph.tsx: `ink` in the text colour, `caret` in the accent,
// `fill` and `magic` solid; the filled version fills `body` and cuts `knock` (and the caret when
// `caretIn`) out of it, with a halo round a caret that crosses the body's edge. Icons without a
// `body` have no filled version: the stroke gets heavier instead (shown dimmed here).
const stroke = (size) => 1.5 * Math.min(1.22, Math.max(0.8, Math.sqrt(16 / size)));
const CARET = "var(--kx-accent)";
let masks = 0;
const svg = (g, size, filled) => {
  const sw = stroke(size);
  const p = (d, attrs = "") => (d ? `<path d="${d}"${attrs}/>` : "");
  let body;
  if (!filled) body = p(g.ink) + p(g.caret, ` stroke="${CARET}"`);
  else if (!g.body) body = p((g.ink ?? "") + (g.caret ?? ""), ` stroke-width="${sw + 0.45}"`);
  else {
    const id = `m${masks++}`;
    const cut = (g.knock ?? "") + (g.caretIn ? (g.caret ?? "") : "");
    body =
      `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="16" height="16"><rect width="16" height="16" fill="#fff" stroke="none"/>` +
      p(cut, ` stroke="#000" stroke-width="${sw * 0.95}"`) +
      (g.halo ? p(g.caret, ` stroke="#000" stroke-width="${sw + 2}"`) : "") +
      p(g.magicCut, ` fill="#000" stroke="none"`) +
      `</mask><g mask="url(#${id})">${p(g.body, ` fill="currentColor"`)}${p(g.ink)}</g>` +
      (g.caretIn ? "" : p(g.caret));
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${body}${p(g.fill, ` fill="currentColor" fill-rule="evenodd" stroke="none"`)}${p(g.magic, ` fill="var(--kx-magic)" stroke="none"`)}</svg>`;
};
const sizes = [12, 14, 16, 20];
const cells = (filled) =>
  Object.entries(glyphs)
    .map(([name, g]) => `<div class="c${filled && !g.body ? " dim" : ""}"><div class="row">${sizes.map((s) => svg(g, s, filled)).join("")}</div><div class="big">${svg(g, 48, filled)}</div><span>${name}</span></div>`)
    .join("");
const panel = (theme, filled) => `<section class="${theme}"><h2>${theme} · ${filled ? "filled" : "outline"} · ${Object.keys(glyphs).length} icons</h2><div class="g">${cells(filled)}</div></section>`;
const html = `<!doctype html><meta charset="utf-8"><style>
body{margin:0;font:11px -apple-system,system-ui;width:1100px}
section{padding:12px}.light{background:#f6f6f6;color:#1d1d1f;--kx-accent:#177878;--kx-magic:#c81e9e}.dark{background:#232326;color:#ececee;--kx-accent:#5cc4c0;--kx-magic:#ff74d4}
h2{font-size:12px;font-weight:600;margin:0 0 8px}.g{display:grid;grid-template-columns:repeat(9,1fr);gap:6px}
.c{display:flex;flex-direction:column;align-items:center;gap:4px;padding:6px 2px;border-radius:6px;background:rgba(127,127,127,.08)}
.c.dim{opacity:.35}.row{display:flex;gap:6px;align-items:center;height:20px}.big svg{background:rgba(127,127,127,.12);background-image:linear-gradient(rgba(127,127,127,.18) 1px,transparent 1px),linear-gradient(90deg,rgba(127,127,127,.18) 1px,transparent 1px);background-size:3px 3px}
span{opacity:.7;font-size:10px}</style>${panel("light", false)}${panel("dark", false)}${panel("light", true)}${panel("dark", true)}`;
const page = path.join(temp, "sheet.html");
writeFileSync(page, html);
const main = path.join(temp, "main.cjs");
writeFileSync(main, `const { app, BrowserWindow } = require("electron"); app.whenReady().then(() => { const w = new BrowserWindow({ width: 1100, height: 900, show: false }); w.loadFile(${JSON.stringify(page)}); });`);
(async () => {
  const app = await electron.launch({ executablePath: require("electron"), args: [main] });
  try {
    const win = await app.firstWindow();
    await win.waitForLoadState("load");
    const sections = win.locator("section");
    for (let i = 0; i < 4; i++) {
      const file = out.replace(/\.png$/, `-${["light", "dark", "light-filled", "dark-filled"][i]}.png`);
      await sections.nth(i).screenshot({ path: file });
      console.log(file);
    }
  } finally {
    await app.close();
  }
})();
