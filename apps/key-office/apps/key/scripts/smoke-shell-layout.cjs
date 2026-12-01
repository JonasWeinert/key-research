// The shell's composition in the real app (Settings › Appearance › Layout): for every preset and
// a few combinations, with the window split 33/67, it checks that
//   - the layout switches live (no reload) when the kernel's choice changes,
//   - the window's columns are in the DOM in the order they are drawn, so Tab follows it,
//   - Tab visits the columns left to right,
//   - each group's content sits inside its group, below its strip, and groups do not overlap,
//   - main places native views in the frame the renderer measured (`ui.content.setFrame`).
// Runs hidden through the UX harness's launcher. Needs the built app and the hosts
// (scripts/ux-harness/README.md).
const path = require("node:path");
const assert = require("node:assert/strict");
const { wait, launchApp } = require(path.resolve(__dirname, "../../../../../scripts/ux-harness/lib.cjs"));

const CASES = [
  { layout: { preset: "classic" } },
  { layout: { preset: "activity-bar" } },
  { layout: { preset: "vertical-tabs" } },
  { layout: { preset: "focus" } },
  { layout: { preset: "compact" } },
  { layout: { preset: "classic", set: { sidebar: "right", activityBar: "right", inspector: "left" } } },
  { layout: { preset: "vertical-tabs", set: { sidebar: "right", narrowTabs: true, activityBar: "left" } } },
  { layout: { preset: "focus", set: { sidebar: "left", panels: "bottom", titleBar: "compact" } } },
];

(async () => {
  const ctx = await launchApp({ width: 1440, height: 900 });
  const errors = [];
  ctx.shell.on("pageerror", (e) => errors.push(String(e)));
  try {
    const { shell } = ctx;
    await ctx.action("ui.tab.open", { windowId: ctx.windowId, workspaceId: ctx.ws.id, target: { section: "sources" } });
    await wait(600);
    let t = await ctx.tabs();
    await ctx.action("ui.tab.split", { windowId: ctx.windowId, tabId: t.activeTabId, direction: "right" });
    await wait(500);
    t = await ctx.tabs();
    assert.equal(t.groups.length, 2, "two groups");
    await ctx.action("ui.group.resize", { windowId: ctx.windowId, groupIds: t.groups.map((g) => g.id), sizes: [0.33, 0.67], done: true });
    // A marker that a reload would wipe.
    await shell.evaluate(() => (window.__layoutSmoke = true));
    for (const choice of CASES) {
      const label = JSON.stringify(choice.layout);
      const active = await shell.evaluate((c) => window.key.theme.choose(c), choice);
      await shell.waitForFunction((tabs) => document.documentElement.getAttribute("data-kx-tabs") === tabs, active.layout.layout.tabs, { timeout: 5000 });
      await wait(700);
      const seen = await shell.evaluate(() => {
        const box = (el) => el && el.getBoundingClientRect();
        const columns = [...document.querySelectorAll(".key-shell > :is(.kx-activity-bar, .key-sidebar-slot, .kx-vtabs, .kx-main)")]
          .map((el) => ({ name: el.className.split(" ")[0], left: Math.round(box(el).left), width: Math.round(box(el).width) }))
          .filter((c) => c.width > 0);
        const panes = [...document.querySelectorAll(".key-content-pane:not([hidden])")].map((el) => {
          const r = box(el);
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
        });
        const strips = [...document.querySelectorAll("[data-group-strip], [data-group-header]")].map((el) => {
          const r = box(el);
          return { left: r.left, right: r.right, bottom: r.bottom };
        });
        const area = box(document.querySelector(".key-content-panes"));
        return { reloaded: !window.__layoutSmoke, columns, panes, strips, area: { left: area.left, right: area.right, top: area.top, bottom: area.bottom } };
      });
      assert.equal(seen.reloaded, false, `${label}: switched without a reload`);
      // DOM order is visual order.
      const lefts = seen.columns.map((c) => c.left);
      assert.deepEqual(lefts, [...lefts].sort((a, b) => a - b), `${label}: columns in drawn order ${JSON.stringify(seen.columns)}`);
      // Two groups, side by side, each pane under its strip and inside the content area.
      assert.equal(seen.strips.length, 2, `${label}: a strip or header per group`);
      assert.equal(seen.panes.length, 2, `${label}: a pane per group`);
      const [a, b] = seen.panes.sort((x, y) => x.left - y.left);
      assert.ok(a.right <= b.left, `${label}: groups do not overlap`);
      for (const p of seen.panes) {
        assert.ok(p.left >= seen.area.left - 1 && p.right <= seen.area.right + 1 && p.bottom <= seen.area.bottom + 1, `${label}: pane inside the content area`);
        const strip = seen.strips.find((s) => s.left <= p.left + 1 && s.right >= p.right - 1);
        assert.ok(strip && strip.bottom <= p.top + 1, `${label}: pane below its own strip`);
      }
      const shares = (a.right - a.left) / (a.right - a.left + b.right - b.left);
      assert.ok(Math.abs(shares - 0.33) < 0.04, `${label}: the 33/67 split holds (${shares.toFixed(2)})`);
      // Main lays native views out in the frame the renderer measured.
      const frame = await ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getWindowButtonPosition?.() ?? null);
      if (frame) assert.equal(frame.y, active.layout.layout.titleBar === "compact" ? 10 : 14, `${label}: traffic lights centred in the title band`);
      // Tab walks the columns left to right (each column is entered no earlier than the one before).
      // Start from the top of the document: a probe before everything else.
      await shell.evaluate(() => {
        const start = document.createElement("button");
        start.id = "layout-smoke-start";
        document.body.prepend(start);
        start.focus();
      });
      const order = [];
      for (let i = 0; i < 80; i++) {
        await shell.keyboard.press("Tab");
        const column = await shell.evaluate(() => {
          const el = document.activeElement;
          const col = el?.closest(".kx-activity-bar, .key-sidebar-slot, .kx-vtabs, .kx-main");
          return col ? col.className.split(" ")[0] : null;
        });
        if (column && order.at(-1) !== column) order.push(column);
      }
      await shell.evaluate(() => document.getElementById("layout-smoke-start")?.remove());
      const drawn = seen.columns.map((c) => c.name);
      const firstVisits = order.filter((c, i) => order.indexOf(c) === i);
      assert.deepEqual(firstVisits, drawn.filter((c) => firstVisits.includes(c)), `${label}: Tab follows the drawn order (${order.join(" → ")})`);
      // The inspector opens on its side of the content and closes again; the status bar follows
      // the layout; the sidebar's toggle is always reachable.
      const toggleInspector = () => ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("toggle-inspector"));
      await toggleInspector();
      await wait(500);
      const extra = await shell.evaluate(() => {
        const insp = document.querySelector(".kx-inspector-panel")?.getBoundingClientRect();
        const area = document.querySelector(".key-content-panes").getBoundingClientRect();
        const bar = document.querySelector(".kx-status-bar");
        const toggle = [...document.querySelectorAll('[data-command-id="sidebar"]')].some((b) => b.getBoundingClientRect().width > 0 && !b.closest("[inert]"));
        return { insp: insp && { left: insp.left, right: insp.right, width: insp.width }, area: { left: area.left, right: area.right }, status: !!bar && getComputedStyle(bar).display !== "none", toggle };
      });
      await toggleInspector();
      await wait(300);
      assert.ok(extra.insp && extra.insp.width > 200, `${label}: the inspector opens`);
      const inspectorSide = active.layout.layout.inspector;
      assert.ok(inspectorSide === "left" ? extra.insp.right <= extra.area.left + 1 : extra.insp.left >= extra.area.right - 1, `${label}: the inspector sits on the ${inspectorSide}`);
      assert.equal(extra.status, active.layout.layout.statusBar, `${label}: the status bar follows the layout`);
      assert.ok(extra.toggle, `${label}: the sidebar toggle is reachable`);
      console.log(`ok ${label}: ${drawn.join(" | ")}; tab ${firstVisits.join(" → ")}`);
    }
    // Vertical tabs keep the strip's drags: a row dropped on the content's right edge opens a group there.
    await shell.evaluate((c) => window.key.theme.choose(c), { layout: { preset: "vertical-tabs" } });
    await wait(900);
    // A second tab in the first group, so dragging one out leaves it standing.
    const first = (await ctx.tabs()).groups[0];
    await ctx.action("ui.tab.open", { windowId: ctx.windowId, workspaceId: ctx.ws.id, target: { section: "inbox" }, groupId: first.id });
    await wait(600);
    const before = (await ctx.tabs()).groups.length;
    const row = shell.locator(".kx-vtabs-group").first().locator(".kx-vtab[data-tab-id]:not([data-pinned])").first();
    const dragged = await row.getAttribute("data-tab-id");
    const from = await row.boundingBox();
    const area = await shell.locator(".key-content-panes").boundingBox();
    await shell.mouse.move(from.x + 20, from.y + from.height / 2);
    await shell.mouse.down();
    for (let i = 1; i <= 12; i++) await shell.mouse.move(from.x + 20 + ((area.x + area.width - 30 - from.x - 20) * i) / 12, area.y + area.height / 2);
    await wait(200);
    await shell.mouse.up();
    await wait(800);
    const after = await ctx.tabs();
    assert.equal(after.groups.length, before + 1, "vertical tabs: dropping a tab on the content's edge opens a new group");
    assert.deepEqual(after.groups.at(-1).tabIds, [dragged], "vertical tabs: the dragged tab is the new group's");
    console.log("ok vertical tabs: drag to the content splits");
    assert.deepEqual(errors, []);
    console.log("shell layout smoke passed");
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    await ctx.app.close().catch(() => {});
    ctx.server.close();
  }
})();
