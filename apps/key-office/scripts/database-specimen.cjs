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
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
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
        };
      });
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
      console.log(`${theme}: grouped and filtered table, missing relation, details, focus and scrolling verified`);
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
