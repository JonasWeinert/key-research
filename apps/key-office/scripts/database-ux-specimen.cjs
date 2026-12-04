// Headless resize and geometry checks for user databases (docs/program/db-ux.md).
// Builds the database specimen into its own directory, then for each layout (table, list,
// gallery, board, calendar, timeline) and the item view captures light and dark screenshots
// at five widths, resizing one page between them (as a window is resized), and asserts
// through DOM geometry that nothing overlaps, nothing spills sideways out of the page, the
// header stays aligned with the body and column widths do not jump while resizing.
//
//   node scripts/database-ux-specimen.cjs [--no-build] [--out DIR] [--only table,item]
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const option = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback; };
const app = path.join(__dirname, "../apps/key");
const dist = option("--dist", path.join(app, "out/database-ux-specimen"));
const out = option("--out", path.join(require("node:os").tmpdir(), "key-db-ux-shots"));
const only = option("--only", "")?.split(",").filter(Boolean);
const WIDTHS = [560, 760, 1024, 1280, 1680];
const HEIGHT = 820;

function build() {
  execFileSync(path.join(__dirname, "../node_modules/.bin/vite"), ["build", "--config", "database-specimen.vite.config.ts", "--outDir", dist, "--emptyOutDir", "--logLevel", "error"], { cwd: app, stdio: "inherit" });
}

/** Every check runs in the page: rectangles of siblings that must not overlap. */
function geometry(selectors) {
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0.5 && r.height > 0.5 && s.visibility !== "hidden" && s.display !== "none" && parseFloat(s.opacity) > 0.05; };
  // The part of an element its scrolling ancestors actually show.
  const clip = (el) => {
    let r = el.getBoundingClientRect(); let box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    for (let p = el.parentElement; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (/(auto|scroll|hidden|clip)/.test(s.overflowX + s.overflowY)) {
        const c = p.getBoundingClientRect();
        box = { left: Math.max(box.left, c.left), top: Math.max(box.top, c.top), right: Math.min(box.right, c.right), bottom: Math.min(box.bottom, c.bottom) };
      }
    }
    return box;
  };
  const area = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  const problems = [];
  for (const selector of selectors) {
    const groups = new Map();
    for (const el of document.querySelectorAll(selector)) {
      if (!visible(el)) continue;
      const box = clip(el);
      if (box.right - box.left < 1 || box.bottom - box.top < 1) continue;
      const key = el.parentElement;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ el, box });
    }
    for (const items of groups.values()) {
      for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
        const a = items[i], b = items[j];
        if (getComputedStyle(a.el).position === "sticky" || getComputedStyle(b.el).position === "sticky") continue;
        if (area(a.box, b.box) > 2) problems.push(`${selector}: "${(a.el.textContent || a.el.className).toString().trim().slice(0, 30)}" overlaps "${(b.el.textContent || b.el.className).toString().trim().slice(0, 30)}"`);
      }
    }
    // Text must not spill out of its own box (a clipped ellipsis is fine).
    for (const el of document.querySelectorAll(selector)) {
      if (!visible(el)) continue;
      const s = getComputedStyle(el);
      if (s.overflowX === "visible" && el.scrollWidth > el.clientWidth + 2 && el.children.length === 0) problems.push(`${selector}: text spills out of "${el.textContent.trim().slice(0, 30)}"`);
    }
  }
  const doc = document.scrollingElement;
  if (doc.scrollWidth > window.innerWidth + 1) problems.push(`page scrolls sideways (${doc.scrollWidth} > ${window.innerWidth})`);
  return problems;
}

const LAYOUTS = [
  { id: "table", tab: "Research", ready: ".kx-table-row", parts: [".kx-db-head-cell", ".kx-table-row > *", ".key-db-toolbar > *", ".key-db-view-tabs > *", ".key-db-filter-chips > *"] },
  { id: "list", tab: "Tasks", ready: ".key-db-list-row", parts: [".key-db-list-row > *", ".key-db-list-property", ".key-db-toolbar > *"] },
  { id: "gallery", tab: "Gallery", ready: ".key-db-gallery-content", parts: [".key-db-gallery > *", ".key-db-gallery-card > *", ".key-db-toolbar > *"] },
  { id: "board", tab: "Board", ready: ".key-db-board-card", parts: [".key-db-board-column", ".key-db-board-card", ".key-db-board-card > *", ".key-db-toolbar > *"] },
  { id: "calendar", tab: "Calendar", ready: ".key-db-calendar-day", parts: [".key-db-calendar-day", ".key-db-calendar-head > *", ".key-db-toolbar > *"] },
  { id: "timeline", tab: "Timeline", ready: ".key-db-timeline-bar", parts: [".key-db-timeline-ticks > *", ".key-db-timeline-row > *", ".key-db-toolbar > *"] },
];

async function main() {
  if (!flag("--no-build")) build();
  fs.mkdirSync(out, { recursive: true });
  const cachedShell = path.join(process.env.HOME, "Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell");
  const executablePath = process.env.KEY_CHROMIUM_EXECUTABLE || (fs.existsSync(cachedShell) ? cachedShell : undefined);
  const browser = await chromium.launch({ headless: true, executablePath, args: ["--single-process", "--no-zygote", "--disable-background-networking", "--no-proxy-server"] });
  const failures = [];
  const shots = [];
  try {
    // One page for everything: a single-process headless shell cannot open a second one.
    const page = await browser.newPage({ viewport: { width: WIDTHS[WIDTHS.length - 1], height: HEIGHT }, deviceScaleFactor: 2 });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.hostname !== "specimen.test") return route.abort();
      const file = path.join(dist, decodeURIComponent(url.pathname));
      if (!file.startsWith(dist) || !fs.existsSync(file)) return route.abort();
      const type = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".svg": "image/svg+xml" }[path.extname(file)] || "application/octet-stream";
      return route.fulfill({ status: 200, contentType: type, body: fs.readFileSync(file) });
    });
    try {
    for (const theme of ["light", "dark"]) {
      await page.setViewportSize({ width: 1280, height: HEIGHT });
      await page.goto(`https://specimen.test/database-specimen.html?theme=${theme}`);
      await page.locator('[aria-label="Database rows"] [role="option"]').first().waitFor();
      await page.evaluate(() => document.fonts.ready);
      const shoot = async (name) => { const file = path.join(out, `${name}-${theme}.png`); await page.screenshot({ path: file }); shots.push(file); };
      for (const layout of LAYOUTS) {
        if (only?.length && !only.includes(layout.id)) continue;
        await page.getByRole("tab", { name: layout.tab, exact: true }).click();
        await page.locator(layout.ready).first().waitFor();
        let widths;
        for (const width of [...WIDTHS].reverse()) {
          await page.setViewportSize({ width, height: HEIGHT });
          await page.waitForTimeout(120);
          const problems = await page.evaluate(geometry, layout.parts);
          if (layout.id === "table") {
            const table = await page.evaluate(() => {
              const heads = [...document.querySelectorAll(".kx-db-head-cell")].map(el => el.getBoundingClientRect());
              const cells = [...(document.querySelector(".kx-table-row")?.querySelectorAll(".kx-db-cell") ?? [])].map(el => el.getBoundingClientRect());
              return { aligned: heads.length === cells.length && heads.every((h, i) => Math.abs(h.left - cells[i].left) < 1 && Math.abs(h.width - cells[i].width) < 1), widths: heads.map(h => Math.round(h.width)) };
            });
            if (!table.aligned) problems.push("header and body columns are not aligned");
            if (widths && JSON.stringify(widths) !== JSON.stringify(table.widths)) problems.push(`column widths jumped while resizing: ${widths} → ${table.widths}`);
            widths = table.widths;
          }
          for (const p of problems) failures.push(`${layout.id} ${theme} ${width}px: ${p}`);
          if (width === WIDTHS[0] || width === 1024 || width === WIDTHS[WIDTHS.length - 1]) await shoot(`${layout.id}-${width}`);
        }
        await page.setViewportSize({ width: 1280, height: HEIGHT });
      }
      if (!only?.length || only.includes("item")) {
        await page.getByRole("tab", { name: "Research", exact: true }).click();
        const linked = page.locator(".kx-table-row", { has: page.locator('.key-link-chip[data-kind="source"]') }).first();
        await linked.locator('[data-column="title"]').hover();
        await linked.getByRole("button", { name: "Open row" }).click();
        await page.locator(".key-db-row-peek .key-db-row-properties").first().waitFor();
        await page.waitForTimeout(450);
        for (const width of [1280, WIDTHS[0]]) {
          await page.setViewportSize({ width, height: HEIGHT });
          await page.waitForTimeout(150);
          for (const p of await page.evaluate(geometry, [".key-db-row-properties > *", ".key-db-row-peek > header > *", ".key-item-view-links li", ".key-db-link-chips > *"])) failures.push(`row ${theme} ${width}px: ${p}`);
          await shoot(`row-${width}`);
        }
        await page.setViewportSize({ width: 1280, height: HEIGHT });
        await page.locator('.key-db-row-peek .key-link-chip[data-kind="source"]').first().click();
        await page.locator(".key-item-view-facts").first().waitFor();
        await page.waitForTimeout(150);
        for (const width of [...WIDTHS].reverse()) {
          await page.setViewportSize({ width, height: HEIGHT });
          await page.waitForTimeout(120);
          for (const p of await page.evaluate(geometry, [".key-item-view-facts > *", ".key-item-view-header > *", ".key-item-view-links li", ".key-db-link-chips > *", ".key-item-view-trail li"])) failures.push(`item ${theme} ${width}px: ${p}`);
          if (width === WIDTHS[0] || width === 1280) await shoot(`item-${width}`);
        }
        await page.keyboard.press("Escape");
        await page.setViewportSize({ width: 1280, height: HEIGHT });
      }
      if (!only?.length || only.includes("picker")) {
        await page.getByRole("tab", { name: "Research", exact: true }).click();
        const cell = page.locator('.kx-table-row [data-column="relation"]').nth(1);
        await cell.hover();
        await cell.getByRole("button", { name: /Edit Related/ }).click();
        await page.locator(".key-link-picker").waitFor();
        await page.keyboard.type("mal");
        await page.locator(".key-link-picker-row").first().waitFor();
        await page.waitForTimeout(150);
        for (const p of await page.evaluate(geometry, [".key-link-picker-row", ".key-link-picker-row > *", ".key-link-picker-tray > *"])) failures.push(`picker ${theme}: ${p}`);
        // The kinds row: every tab drawn lies wholly inside the picker (none cut at its edge),
        // and the ones that do not fit are in its "N more" pop-up.
        const kinds = await page.evaluate(() => {
          const row = document.querySelector(".key-link-picker-kinds");
          if (!row) return { tabs: 0, cut: [], hidden: 0, more: false };
          const edge = document.querySelector(".key-link-picker").getBoundingClientRect();
          const tabs = [...row.querySelectorAll("[role=tab]")];
          const shown = tabs.filter((tab) => getComputedStyle(tab).display !== "none");
          const cut = shown.filter((tab) => { const r = tab.getBoundingClientRect(); return r.left < edge.left - 0.5 || r.right > edge.right + 0.5; }).map((tab) => tab.textContent);
          const more = row.querySelector(".kui-otabs-more");
          return { tabs: tabs.length, cut, hidden: tabs.length - shown.length, more: !!more && getComputedStyle(more).display !== "none" && more.getBoundingClientRect().right <= edge.right + 0.5 };
        });
        if (kinds.cut.length) failures.push(`picker ${theme}: kinds cut at the edge: ${kinds.cut.join(", ")}`);
        if (kinds.hidden && !kinds.more) failures.push(`picker ${theme}: ${kinds.hidden} kinds hidden without a "more" pop-up`);
        console.log(`picker ${theme}: ${kinds.tabs} kinds, ${kinds.hidden} in "more"`);
        const box = await page.locator(".key-link-picker").boundingBox();
        if (!box || box.x < 0 || box.y < 0 || box.x + box.width > 1280 || box.y + box.height > HEIGHT) failures.push(`picker ${theme}: leaves the window (${JSON.stringify(box)})`);
        await shoot("picker-1280");
        await page.keyboard.press("Escape");
      }
      if (!only?.length || only.includes("off")) {
        // A database tab while Databases is turned off (plugin-packages.md §31).
        await page.goto(`https://specimen.test/database-specimen.html?theme=${theme}&off`);
        await page.locator('[data-plugin-off="org.key.databases"]').waitFor();
        await page.evaluate(() => document.fonts.ready);
        if (!(await page.getByRole("button", { name: "Turn on Databases" }).isVisible())) failures.push(`off ${theme}: no Turn on Databases`);
        await shoot("off-1280");
        await page.goto(`https://specimen.test/database-specimen.html?theme=${theme}`);
        await page.locator('[aria-label="Database rows"] [role="option"]').first().waitFor();
      }
      if (!only?.length || only.includes("add")) {
        await page.getByRole("tab", { name: "Research", exact: true }).click();
        await page.getByRole("button", { name: "Add from library" }).click();
        await page.locator(".key-link-picker").waitFor();
        // The sheet opens with its search field focused: typing goes there.
        await page.locator(".key-link-picker input:focus").waitFor();
        await page.keyboard.type("mal");
        await page.locator(".key-link-picker-row").first().waitFor();
        await page.waitForTimeout(400);
        await shoot("add-picker-1280");
        await page.keyboard.press("Enter");
        // The sheet's footer holds Cancel and Add (the picker draws none of its own in a sheet).
        await page.locator(".key-db-add-sheet footer").getByRole("button", { name: "Add", exact: true }).click();
        await page.locator(".key-db-add-choice").first().waitFor();
        await page.waitForTimeout(400);
        for (const p of await page.evaluate(geometry, [".key-db-add-choice", ".key-db-add-choice > *", ".key-db-add-sheet footer > *"])) failures.push(`add ${theme}: ${p}`);
        await shoot("add-choices-1280");
        await page.locator(".key-db-add-choice", { hasText: "Choose with filters" }).click();
        await page.locator(".key-db-add-filter").waitFor();
        await page.getByRole("checkbox").last().check();
        await page.waitForTimeout(300);
        await shoot("add-filter-1280");
        await page.keyboard.press("Escape");
        await page.waitForTimeout(400);
        await page.getByRole("button", { name: "Database options" }).click();
        await page.getByRole("menuitem", { name: "Auto-add rules…" }).click();
        await page.locator(".key-db-rules li").first().waitFor();
        await page.waitForTimeout(400);
        for (const p of await page.evaluate(geometry, [".key-db-rules li > *"])) failures.push(`rules ${theme}: ${p}`);
        await shoot("rules-1280");
        await page.keyboard.press("Escape");
        await page.waitForTimeout(400);
      }
    }
    if (errors.length) failures.push(...errors.map(e => `page error: ${e}`));
    } catch (error) {
      await page.screenshot({ path: path.join(out, "failure.png") }).catch(() => {});
      console.error(`page errors: ${errors.join("\n")}`);
      throw error;
    }
  } finally {
    await browser.close();
  }
  console.log(shots.join("\n"));
  if (failures.length) {
    console.error(`\n${failures.length} geometry problem(s):\n${failures.join("\n")}`);
    process.exitCode = 1;
  } else console.log(`\nNo overlaps at ${WIDTHS.join(", ")}px in light and dark.`);
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
