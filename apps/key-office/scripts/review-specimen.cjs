// Headless captures of the review's panels (plugins/org.key.review/specimen): every stage and
// sheet and the entry points, in light and dark, in the Default and Dense modes, at 1440 and in
// the narrow side of a 33/67 split (396px of a 1440 window with a 240px sidebar). Asserts that no
// page scrolls sideways and that no text spills out of its box. Dense applies the Dense mode's
// tokens from main's key-modes.json (and F's from main's native.css) when this branch predates
// them, so the captures show the modes the panels will meet.
//
//   node scripts/review-specimen.cjs [--no-build] [--out DIR] [--only overview,tiab] [--quick]
//   node scripts/review-specimen.cjs --golden --out DIR   the golden set (tests/golden/specimens/review):
//     Default mode, 1440 wide, light and dark, at 1x, with the clock fixed at the fixture's time,
//     UTC and en-US, and no tokens from main, so two runs of one commit give the same pixels.
const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const option = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback; };
const app = path.join(__dirname, "../apps/key");
const repo = path.join(__dirname, "../../..");
const specimen = path.join(repo, "plugins/org.key.review/specimen");
const dist = option("--dist", path.join(app, "out/review-specimen"));
const out = option("--out", path.join(require("node:os").tmpdir(), "key-review-shots"));
const only = option("--only", "")?.split(",").filter(Boolean);
const HEIGHT = 900;
const golden = flag("--golden");
// The fixture's "now" (plugins/org.key.review/specimen/fixture.ts).
const GOLDEN_NOW = Date.UTC(2026, 10, 28, 15, 30);

const CASES = [
  { id: "overview", stage: "overview" },
  { id: "searches", stage: "searches" },
  { id: "records", stage: "records" },
  { id: "tiab", stage: "tiab" },
  { id: "tiab-reviewer", stage: "tiab", actor: "p_ben" },
  { id: "ft", stage: "ft" },
  { id: "extract", stage: "extract" },
  { id: "rob", stage: "rob" },
  { id: "analysis", stage: "analysis" },
  { id: "certainty", stage: "certainty" },
  // The full tool panels each stage keeps (ui/v2/classic.tsx), on the engine's recorded answers.
  { id: "view-checklist", stage: "overview", view: "checklist" },
  { id: "view-search-report", stage: "overview", view: "report" },
  { id: "view-conduct", stage: "overview", view: "conduct" },
  { id: "view-setup", stage: "overview", view: "setup" },
  { id: "view-chase", stage: "searches", view: "chase" },
  { id: "view-sources", stage: "records", view: "sources" },
  { id: "view-reader", stage: "tiab", view: "reader" },
  { id: "view-ft-reader", stage: "ft", view: "reader" },
  { id: "view-extract-tools", stage: "extract", view: "tools" },
  { id: "view-synthesis", stage: "analysis", view: "synthesis" },
  { id: "view-outcomes", stage: "certainty", view: "outcomes" },
  { id: "view-rob-assessors", stage: "rob", view: "assessors" },
  { id: "sheet-migrate", stage: "overview", sheet: "migrate" },
  { id: "sheet-protocol", stage: "overview", sheet: "protocol" },
  { id: "sheet-settings", stage: "overview", sheet: "settings" },
  { id: "sheet-import", stage: "records", sheet: "import" },
  { id: "sheet-outputs", stage: "overview", sheet: "outputs" },
  { id: "sheet-outputs-forest", stage: "analysis", sheet: "outputs", output: "forest" },
  { id: "sheet-record", stage: "records", sheet: "record" },
  { id: "sheet-conflicts", stage: "tiab", sheet: "conflicts" },
  { id: "sheet-delete", stage: "overview", sheet: "delete" },
  { id: "entry", entry: "links" },
  { id: "entry-new", entry: "new" },
  { id: "entry-send", entry: "send" },
];

/** Main's F and Dense tokens, when this branch does not have them yet. */
function modeStyles() {
  const show = (file) => spawnSync("git", ["-C", repo, "show", `main:${file}`], { encoding: "utf8" });
  const native = show("apps/key-office/apps/key/src/renderer/native.css");
  const modes = show("crates/key-plugin-api/src/key-modes.json");
  let css = "";
  // Only main's token blocks (custom properties), not its rules.
  if (native.status === 0) for (const m of native.stdout.matchAll(/(:root[^{]*)\{([^}]*)\}/g)) if (/--kx-/.test(m[2])) css += `${m[1]}{${m[2].split(";").filter((l) => /^\s*--kx-/.test(l)).join(";")}}\n`;
  if (modes.status === 0) {
    const dense = JSON.parse(modes.stdout).find((m) => m.id === "dense");
    const block = (vars) => Object.entries(vars ?? {}).map(([k, v]) => `--${k}: ${v};`).join(" ");
    css += `:root[data-kx-mode="dense"] { ${block(dense.light)} }\n:root[data-kx-mode="dense"][data-theme="dark"] { ${block(dense.dark)} }\n`;
  }
  return css;
}

function figures() {
  // The engine's figures (key-review `tests::specimens`); the capture works without them.
  const from = process.env.KEY_REVIEW_SPECIMENS;
  const to = path.join(specimen, "figures");
  if (!from || !fs.existsSync(from)) return;
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(from)) if (f.endsWith(".svg")) fs.copyFileSync(path.join(from, f), path.join(to, f));
}

function geometry() {
  const problems = [];
  const doc = document.scrollingElement;
  if (doc.scrollWidth > window.innerWidth + 1) problems.push(`page scrolls sideways (${doc.scrollWidth} > ${window.innerWidth})`);
  for (const el of document.querySelectorAll(".kx-review-page *, .kx-review-sheet *")) {
    const s = getComputedStyle(el);
    if (s.display === "none" || s.display === "inline" || s.visibility === "hidden" || el.children.length || !el.textContent.trim()) continue;
    if (s.overflowX === "visible" && el.scrollWidth > el.clientWidth + 2 && !["SVG", "svg", "PRE", "CODE"].includes(el.tagName) && !el.closest("svg, .kx-review-figure-art, .kx-review-html, pre, .kx-db-page, .kx-review-embedded-db, td")) problems.push(`text spills out of "${el.textContent.trim().slice(0, 40)}" (${el.className})`);
  }
  return problems;
}

async function main() {
  figures();
  if (!flag("--no-build")) execFileSync(path.join(__dirname, "../node_modules/.bin/vite"), ["build", "--config", "review-specimen.vite.config.ts", "--outDir", dist, "--emptyOutDir", "--logLevel", "error"], { cwd: app, stdio: "inherit" });
  fs.mkdirSync(out, { recursive: true });
  const extra = golden ? "" : modeStyles();
  const cachedShell = path.join(process.env.HOME, "Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell");
  const executablePath = process.env.KEY_CHROMIUM_EXECUTABLE || (fs.existsSync(cachedShell) ? cachedShell : undefined);
  const browser = await chromium.launch({ headless: true, executablePath, args: ["--single-process", "--no-zygote", "--disable-background-networking", "--no-proxy-server"] });
  const failures = [];
  const shots = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: HEIGHT }, deviceScaleFactor: golden ? 1 : 2, ...(golden ? { timezoneId: "UTC", locale: "en-US", reducedMotion: "reduce" } : {}) });
    if (golden) await page.clock.setFixedTime(GOLDEN_NOW);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.hostname !== "specimen.test") return route.abort();
      const file = path.join(dist, decodeURIComponent(url.pathname));
      if (!fs.existsSync(file)) return route.fulfill({ status: 404 });
      const type = file.endsWith(".js") ? "text/javascript" : file.endsWith(".css") ? "text/css" : file.endsWith(".html") ? "text/html" : "application/octet-stream";
      route.fulfill({ body: fs.readFileSync(file), contentType: type });
    });
    const cases = CASES.filter((c) => !only?.length || only.includes(c.id));
    const themes = ["light", "dark"];
    const modes = flag("--quick") || golden ? ["default"] : ["default", "dense"];
    const widths = golden ? [0] : [0, 396];
    for (const c of cases)
      for (const mode of modes)
        for (const theme of themes)
          for (const width of c.entry ? [0] : widths) {
            const qs = new URLSearchParams({ theme, mode, ...(width ? { width: String(width) } : {}), ...(c.stage ? { stage: c.stage } : {}), ...(c.sheet ? { sheet: c.sheet } : {}), ...(c.view ? { view: c.view } : {}), ...(c.output ? { output: c.output } : {}), ...(c.actor ? { actor: c.actor } : {}), ...(c.entry ? { entry: c.entry } : {}) });
            await page.setViewportSize({ width: width ? 1440 : 1440, height: HEIGHT });
            await page.goto(`https://specimen.test/index.html?${qs}`);
            if (extra) await page.addStyleTag({ content: extra });
            await page.waitForTimeout(c.sheet || c.entry === "new" || c.entry === "send" ? 900 : 600);
            const name = golden ? `review-${c.id}-${theme}.png` : `${c.id}-${mode}-${theme}-${width ? "split" : "1440"}.png`;
            const file = path.join(out, name);
            await page.screenshot({ path: file, ...(golden ? { animations: "disabled", caret: "hide" } : {}) });
            shots.push(file);
            const problems = await page.evaluate(geometry);
            for (const p of problems) failures.push(`${name}: ${p}`);
          }
    for (const e of new Set(errors)) failures.push(`page error: ${e}`);
  } finally {
    await browser.close();
  }
  console.log(`${shots.length} captures in ${out}`);
  if (failures.length) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
