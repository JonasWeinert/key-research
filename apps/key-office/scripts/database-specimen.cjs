// Build with `npx vite build --config database-specimen.vite.config.ts --outDir /tmp/database-specimen-dist --emptyOutDir`,
// then run from apps/key-office: `node scripts/database-specimen.cjs`.
// A single-process headless shell works in sandboxes that deny Mach port registration.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function main() {
  const cachedShell = path.join(
    process.env.HOME,
    "Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell",
  );
  const executablePath = process.env.KEY_CHROMIUM_EXECUTABLE || (fs.existsSync(cachedShell) ? cachedShell : undefined);
  const browser = await chromium.launch({
    headless: true,
    executablePath,
    args: ["--single-process", "--no-zygote", "--disable-background-networking", "--no-proxy-server"],
  });
  try {
    require('./specimen-environment.cjs').recordEnvironment(browser, executablePath || chromium.executablePath(), ['--single-process', '--no-zygote', '--disable-background-networking', '--no-proxy-server']);
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    // The fixture's dates are in December 2026 and the calendar opens on this month: pin "today"
    // to the month before so "Next period" lands on them whatever the real date is.
    await page.clock.setFixedTime(new Date(2026, 10, 25, 10));
    // Capture settled states: a tab just left would otherwise still be fading its colour.
    await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.head.append(Object.assign(document.createElement("style"), { textContent: "*,*::before,*::after{transition:none!important}" }))));
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.hostname !== "specimen.test") return route.abort();
      const file = path.join("/tmp/database-specimen-dist", decodeURIComponent(url.pathname));
      if (!file.startsWith("/tmp/database-specimen-dist/") || !fs.existsSync(file)) return route.abort();
      const contentType = {
        ".html": "text/html",
        ".js": "text/javascript",
        ".css": "text/css",
        ".woff2": "font/woff2",
      }[path.extname(file)] || "application/octet-stream";
      return route.fulfill({ status: 200, contentType, body: fs.readFileSync(file) });
    });
    for (const theme of ["light", "dark"]) {
      await page.goto(`http://specimen.test/database-specimen.html?theme=${theme}`);
      await page.locator('[aria-label="Database rows"] [role="option"]').first().waitFor();
      await page.evaluate(() => document.fonts.ready);
      const geometry = await page.evaluate(() => {
        const tabs = document.querySelector(".key-db-view-tabs");
        const table = document.querySelector(".key-user-database > .kx-list");
        const cell = document.querySelector('.kx-table-row [data-column="title"]');
        const title = cell?.querySelector(".key-db-cell-button");
        const pill = document.querySelector(".key-db-option-pill");
        const plus = document.querySelector(".key-db-add-column svg");
        return {
          tabs: tabs?.getBoundingClientRect().height,
          tableHeight: table?.getBoundingClientRect().height,
          scrollHeight: table?.scrollHeight,
          rows: document.querySelectorAll(".kx-table-row").length,
          cell: cell?.getBoundingClientRect().toJSON(),
          title: title?.getBoundingClientRect().toJSON(),
          pill: pill?.getBoundingClientRect().toJSON(),
          plus: plus?.getBoundingClientRect().width,
          heads: [...document.querySelectorAll('.kx-db-head-cell')].map(el => el.getBoundingClientRect().toJSON()),
          cells: [...(document.querySelector('.kx-table-row')?.querySelectorAll('.kx-db-cell') ?? [])].map(el => el.getBoundingClientRect().toJSON()),
          buttonStyle: (() => { const s = getComputedStyle(title); return { border: s.border, shadow: s.boxShadow, outline: s.outline }; })(),
          leftEdges: ['.key-record-title', '.key-db-view-tabs > *', '.key-db-toolbar > div', '.key-db-filter-chip', '.kx-table-head'].map(selector => document.querySelector(selector)?.getBoundingClientRect().left),
        };
      });
      assert.equal(geometry.heads.length, geometry.cells.length);
      geometry.heads.forEach((head, index) => {
        assert.equal(head.left, geometry.cells[index].left, "header and body columns must align");
        assert.equal(head.right, geometry.cells[index].right, "header and body columns must align");
      });
      assert.equal(geometry.buttonStyle.shadow, "none", "cell controls must not draw false dividers");
      assert.ok(geometry.leftEdges.every(left => left === geometry.leftEdges[0]), "page sections must share a left edge");
      assert.ok(geometry.tabs >= 28, "view tabs must not be clipped");
      assert.ok(
        geometry.scrollHeight > geometry.tableHeight && geometry.rows < 60,
        "rows must be virtualized in the table scroller",
      );
      assert.ok(
        geometry.title.top >= geometry.cell.top && geometry.title.bottom <= geometry.cell.bottom,
        "title must fit within its row",
      );
      assert.ok(
        geometry.pill.top >= geometry.cell.top && geometry.pill.bottom <= geometry.cell.bottom,
        "select pill must fit within its row",
      );
      assert.ok(geometry.plus >= 12, "add-column icon must not be squeezed");
      assert.equal(await page.locator('[data-broken="true"]').count(), 1);
      assert.equal(await page.locator(".key-db-filter-chips").count(), 1);
      assert.equal(await page.locator(".key-db-add-column").evaluate(el => getComputedStyle(el).boxShadow), "none");
      assert.equal(await page.locator('[aria-label^="Remove filter"]').evaluate(el => getComputedStyle(el).boxShadow), "none");
      await page.screenshot({ path: `/tmp/database-specimen-${theme}.png` });
      await page.getByRole("tab", { name: "Details" }).click();
      await page.locator('[data-column="url"] a').first().waitFor();
      await page.screenshot({ path: `/tmp/database-specimen-${theme}-details.png` });
      await page.getByRole("tab", { name: "Research" }).click();
      const group = page.getByRole("button", { name: /Ready/ }).first();
      await group.click();
      assert.equal(await group.getAttribute("aria-expanded"), "false");
      await group.click();
      assert.equal(await group.getAttribute("aria-expanded"), "true");
      await page.locator('[data-column="title"] .key-db-cell-button').first().focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      const focus = await page.evaluate(() => {
        const style = getComputedStyle(document.activeElement);
        return { outline: style.outlineStyle, width: style.outlineWidth };
      });
      assert.notEqual(focus.outline, "none", "focused cell must have a visible outline");
      await page.screenshot({ path: `/tmp/database-specimen-${theme}-focus.png` });
      await page.getByRole("tab", { name: "Manual" }).click();
      const row = page.locator('.kx-table-row').first();
      await row.locator('[data-column="title"]').hover();
      await page.getByRole("button", { name: "Drag row" }).first().waitFor();
      assert.equal(await row.locator('.key-db-row-affordances').evaluate(el => getComputedStyle(el).opacity), "1");
      assert.equal(await row.getByRole("button", { name: "Open row" }).count(), 1);
      await page.screenshot({ path: `/tmp/database-specimen-${theme}-hover.png` });
      await page.getByRole("tab", { name: "Tasks" }).click();
      const disclosure = page.locator(".key-db-row-disclosure").first();
      await disclosure.waitFor();
      assert.equal(await page.getByRole("button", { name: /Columns/ }).count(), 0);
      assert.equal(await disclosure.getAttribute("aria-expanded"), "true");
      await page.screenshot({ path: `/tmp/database-specimen-${theme}-tasks.png` });
      const listEdges = await page.locator('.key-db-list-row').evaluateAll(rows => rows.slice(0, 4).map(row => [...row.querySelectorAll('.key-db-list-property')].map(cell => cell.getBoundingClientRect().left)));
      assert.ok(listEdges.length > 1 && listEdges.every(edges => JSON.stringify(edges) === JSON.stringify(listEdges[0])), "nested list properties must align");
      await disclosure.click();
      assert.equal(await disclosure.getAttribute("aria-expanded"), "false");
      await page.getByRole("tab", { name: "Gallery" }).click();
      await page.locator(".key-db-gallery-content").first().waitFor();
      assert.equal(await page.getByRole("button", { name: /Columns/ }).count(), 0);
      assert.equal(await page.getByRole("button", { name: /Group/ }).count(), 0);
      await page.screenshot({ path: `/tmp/database-specimen-${theme}-gallery.png` });
      await page.getByRole("tab", { name: "Board" }).click();
      await page.locator(".key-db-board-card").first().waitFor();
      assert.equal(await page.locator('.key-db-board').evaluate(el => el.getBoundingClientRect().left), await page.locator('.key-record-title').evaluate(el => el.getBoundingClientRect().left));
      await page.screenshot({ path: `/tmp/database-specimen-${theme}-board.png` });
      await page.getByRole("tab", { name: "Calendar" }).click();
      await page.locator(".key-db-calendar-day").first().waitFor();
      assert.equal(await page.locator('.key-db-calendar').evaluate(el => el.getBoundingClientRect().left), await page.locator('.key-record-title').evaluate(el => el.getBoundingClientRect().left));
      await page.getByRole("button", { name: "Next period" }).click();
      await page.locator(".key-db-calendar-card").first().waitFor();
      assert.ok(await page.locator('.key-db-calendar-more').count(), "crowded days must expose overflow");
      const todayVisible = await page.locator('.key-db-calendar-day').evaluateAll(days => { const now = new Date(); const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; return days.some(day => day.getAttribute('data-date') === today); });
      assert.equal(await page.locator('.key-db-calendar-day time[aria-current="date"]').count(), todayVisible ? 1 : 0);
      assert.ok(await page.locator('.key-db-calendar-segment').evaluateAll(items => items.some(item => { const [first, last] = item.style.gridColumn.split('/').map(Number); return last - first > 1; })), "multi-day rows must span their days");
      await page.screenshot({ path: `/tmp/database-specimen-${theme}-calendar.png` });
      await page.locator('[aria-label="No date"]').scrollIntoViewIfNeeded();
      assert.ok(await page.locator('[aria-label="No date"] .key-db-calendar-card').count());
      await page.screenshot({ path: `/tmp/database-specimen-${theme}-calendar-tray.png` });
      await page.getByRole("tab", { name: "Timeline" }).click();
      await page.locator(".key-db-timeline-bar").first().waitFor();
      assert.equal(await page.locator('.key-db-timeline').evaluate(el => el.getBoundingClientRect().left), await page.locator('.key-record-title').evaluate(el => el.getBoundingClientRect().left));
      assert.ok(await page.locator('.key-db-timeline-bar.has-outside-title').count(), "short bars must put titles outside");
      assert.equal(await page.locator('.key-db-timeline-ticks span').first().evaluate(el => /^\d{4}-\d\d-\d\d$/.test(el.textContent)), false);
      await page.screenshot({ path: `/tmp/database-specimen-${theme}-timeline.png` });
      const timelineScroll = await page.evaluate(() => {
        const body = document.querySelector('.key-db-timeline-body');
        const title = document.querySelector('.key-db-timeline-title');
        const bar = document.querySelector('.key-db-timeline-bar');
        const before = [title.getBoundingClientRect().top, bar.getBoundingClientRect().top];
        body.scrollTop = 200;
        return { scroll: body.scrollTop, title: title.getBoundingClientRect().top - before[0], bar: bar.getBoundingClientRect().top - before[1] };
      });
      assert.ok(timelineScroll.scroll > 0, "timeline rows must scroll vertically");
      assert.equal(timelineScroll.title, timelineScroll.bar, "timeline titles and bars must scroll together");
      console.log(`${theme}: table, nested list, gallery, board, calendar and timeline captured`);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
