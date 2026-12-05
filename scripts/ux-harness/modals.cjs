// Window-level surfaces: Settings (every page), the palette, sheets and full-window modals, the
// tag manager and the agent. Each is opened through the real UI (the palette, a toolbar
// button, the Settings event the menu sends), measured as a dialog: its size and centring, what
// it dims, its own layout and inputs, at 1440 and 900 px, light and dark.
const path = require("node:path");
const { wait, until } = require("./lib.cjs");
const { open } = require("./surfaces.cjs");

/** The topmost new dialog-like element since `mark`, tagged so probes can root at it. */
async function tagDialog(ctx, probe) {
  const found = await probe(ctx.shell, "measureOverlay", null, null);
  if (!found.length) return null;
  const big = found.sort((a, b) => b.rect.w * b.rect.h - a.rect.w * a.rect.h);
  // The dialog itself is the largest that is not a full-window backdrop.
  const backdrop = big.find((f) => f.rect.w >= f.window.w - 2 && f.rect.h >= f.window.h - 60) || null;
  const dialog = big.find((f) => f !== backdrop) || big[0];
  await ctx.shell.evaluate(({ x, y, w, h }) => {
    document.querySelectorAll("[data-ux-dialog]").forEach((e) => e.removeAttribute("data-ux-dialog"));
    const el = [...document.querySelectorAll("body *")].find((e) => {
      const r = e.getBoundingClientRect();
      return Math.round(r.left) === x && Math.round(r.top) === y && Math.round(r.width) === w && Math.round(r.height) === h;
    });
    el?.setAttribute("data-ux-dialog", "");
  }, dialog.rect);
  // What the window looks like around it: is the sidebar and tab strip dimmed or inert?
  const dims = await ctx.shell.evaluate(() => {
    const probeAt = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + Math.min(20, r.width / 2), r.top + Math.min(12, r.height / 2));
      return { covered: !!top && !el.contains(top), inert: !!el.closest("[inert]") };
    };
    return { sidebar: probeAt(".key-sidebar"), tabStrip: probeAt(".key-group-strips"), statusBar: probeAt("[aria-label=Status]") };
  });
  return { dialog, backdrop, dims };
}

async function measureDialog(ctx, id, h, config) {
  const tagged = await tagDialog(ctx, h.probe);
  if (!tagged) return { surface: id, config, error: "nothing opened" };
  const { dialog, backdrop, dims } = tagged;
  const layout = await h.probe(ctx.shell, "layout", "[data-ux-dialog]");
  const inputs = await h.probe(ctx.shell, "inputs", "[data-ux-dialog]");
  const r = dialog.rect;
  return {
    surface: id,
    config,
    dialog: { ...r, role: dialog.role, path: dialog.path, centreOffsetX: Math.round(r.x + r.w / 2 - dialog.window.w / 2), centreOffsetY: Math.round(r.y + r.h / 2 - dialog.window.h / 2), insideWindow: dialog.insideWindow },
    backdrop: backdrop ? backdrop.rect : null,
    dims,
    layout,
    inputs,
  };
}

async function shoot(ctx, h, id, config, scheme) {
  const file = path.join(h.OUT, "modals", `${id}--${config}--${scheme}.png`);
  await h.capture(ctx, file, scheme);
  h.shots.push({ surface: id, file, label: `${config} · ${scheme}`, scheme });
  return file;
}

/** Opens, measures at 1440 light and dark and at 900, closes. */
function modal(id, openIt, { close = "Escape", widths = [1440, 900] } = {}) {
  return {
    id,
    run: async (ctx, ids, h) => {
      const out = [];
      for (const width of widths) {
        await h.setSize(ctx, width);
        await h.closeAll(ctx);
        await ctx.action("ui.home.open", { windowId: ctx.windowId }).catch(() => {});
        await wait(500);
        await h.probe(ctx.shell, "markOverlays");
        const ok = await openIt(ctx, ids);
        if (ok === false) return [{ surface: id, error: "could not open" }];
        await wait(900);
        for (const scheme of width === 1440 ? ["light", "dark"] : ["light"]) {
          await h.theme(ctx, scheme);
          const m = await measureDialog(ctx, id, h, `w${width}`);
          m.scheme = scheme;
          m.screenshot = await shoot(ctx, h, id, `w${width}`, scheme);
          out.push(m);
        }
        await h.theme(ctx, "light");
        if (close === "Escape") {
          await ctx.shell.keyboard.press("Escape");
          await wait(300);
          await ctx.shell.keyboard.press("Escape");
        } else await close(ctx);
        await wait(400);
      }
      return out;
    },
  };
}

const palette = (text) => async (ctx) => {
  await ctx.shell.keyboard.press("Meta+k");
  await wait(500);
  if (text) {
    await ctx.shell.keyboard.type(text, { delay: 10 });
    await wait(400);
    await ctx.shell.keyboard.press("Enter");
  }
};

const settingsPages = {
  id: "settings",
  run: async (ctx, ids, h) => {
    const out = [];
    for (const [win, list] of [["app", null], ["workspace", null]]) {
      await h.setSize(ctx, 1440);
      await h.closeAll(ctx);
      await ctx.action("ui.home.open", { windowId: ctx.windowId }).catch(() => {});
      await h.probe(ctx.shell, "markOverlays");
      await ctx.shell.evaluate(({ win, ws }) => window.dispatchEvent(new CustomEvent("key:open-settings-section", { detail: win === "app" ? "general" : { window: "workspace", section: "workspace", workspaceId: ws } })), { win, ws: ctx.ws.id });
      await wait(900);
      const pages = await ctx.shell.evaluate(() => [...document.querySelectorAll(".kx-settings-nav button, .kx-settings-nav [role=tab], .kx-settings-nav a")].map((b) => (b.getAttribute("aria-label") || b.innerText || "").trim()).filter(Boolean));
      for (const page of pages) {
        await ctx.shell.locator(".kx-settings-nav").getByText(page, { exact: true }).first().click({ timeout: 3000 }).catch(() => {});
        await wait(700);
        for (const width of [1440, 900]) {
          await h.setSize(ctx, width);
          for (const scheme of width === 1440 ? ["light", "dark"] : ["light"]) {
            await h.theme(ctx, scheme);
            const m = await measureDialog(ctx, `settings-${win}-${page.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, h, `w${width}`);
            m.scheme = scheme;
            const file = path.join(h.OUT, "modals", `${m.surface}--w${width}--${scheme}.png`);
            await h.capture(ctx, file, scheme);
            h.shots.push({ surface: `settings-${win}`, file, label: `${page} · ${width} · ${scheme}`, scheme });
            m.screenshot = file;
            out.push(m);
          }
          await h.theme(ctx, "light");
        }
        await h.setSize(ctx, 1440);
      }
      await ctx.shell.keyboard.press("Escape");
      await wait(400);
    }
    return out;
  },
};

const MODALS = [
  modal("palette", palette(null)),
  modal("palette-typed", async (ctx) => { await palette(null)(ctx); await ctx.shell.keyboard.type("replic", { delay: 10 }); await wait(800); }),
  modal("quick-open", async (ctx) => { await ctx.shell.keyboard.press("Meta+p"); await wait(400); await ctx.shell.keyboard.type("pre", { delay: 10 }); }),
  modal("shortcuts", async (ctx) => { await ctx.shell.keyboard.press("Meta+/"); }),
  modal("tag-manager", palette("Tags")),
  modal("add-sheet", async (ctx) => {
    await open({ section: "sources" })(ctx);
    await wait(1200);
    await ctx.shell.locator(".kx-button-primary", { hasText: "Add" }).first().click({ timeout: 4000 });
  }),
  modal("add-web-media", async (ctx) => {
    await open({ section: "sources" })(ctx);
    await wait(1200);
    await ctx.shell.getByRole("button", { name: /Add web or media/ }).first().click({ timeout: 4000 });
  }),
  modal("zotero-import", async (ctx) => {
    await open({ section: "sources" })(ctx);
    await wait(1200);
    await ctx.shell.locator(".kx-button-primary", { hasText: "Add" }).first().click({ timeout: 4000 });
    await wait(700);
    await ctx.shell.locator(".key-modal").getByText("Zotero", { exact: true }).first().click({ timeout: 4000 });
  }),
  modal("endnote-import", async (ctx) => {
    await open({ section: "sources" })(ctx);
    await wait(1200);
    await ctx.shell.locator(".kx-button-primary", { hasText: "Add" }).first().click({ timeout: 4000 });
    await wait(700);
    await ctx.shell.locator(".key-modal").getByText("EndNote", { exact: true }).first().click({ timeout: 4000 });
  }),
  modal("agent-sidebar", palette("Show agent"), { close: async (ctx) => { await palette("Hide agent")(ctx); } }),
  modal("quick-capture", async (ctx) => { await ctx.shell.keyboard.press("Control+Alt+Space"); }),
  modal("citation-finder", async (ctx, ids) => {
    await open({ section: "note", noteId: ids.notes[2] })(ctx);
    await wait(1500);
    const ed = ctx.shell.locator(".ProseMirror, [contenteditable=true]").first();
    await ed.click({ timeout: 4000 });
    await ctx.shell.keyboard.press("Meta+ArrowDown");
    await ctx.shell.keyboard.press("Enter");
    await ctx.shell.keyboard.type("@prereg", { delay: 20 });
  }, { close: async (ctx) => { await ctx.shell.keyboard.press("Escape"); await ctx.shell.keyboard.press("Meta+z"); } }),
  modal("slash-menu", async (ctx, ids) => {
    await open({ section: "note", noteId: ids.notes[1] })(ctx);
    await wait(1500);
    const ed = ctx.shell.locator(".ProseMirror, [contenteditable=true]").first();
    await ed.click({ timeout: 4000 });
    await ctx.shell.keyboard.press("Meta+ArrowDown");
    await ctx.shell.keyboard.press("Enter");
    await ctx.shell.keyboard.type("/", { delay: 20 });
  }, { close: async (ctx) => { await ctx.shell.keyboard.press("Escape"); await ctx.shell.keyboard.press("Meta+z"); } }),
  modal("context-menu-library-row", async (ctx) => {
    await open({ section: "sources" })(ctx);
    await wait(1500);
    await ctx.shell.locator(".kx-row .kui-row-text, .kx-cell-title, .kx-card-title").nth(3).click({ button: "right", timeout: 4000 });
  }),
  modal("workspace-switcher", async (ctx) => { await ctx.shell.locator(".key-workspace-home, [aria-label*=workspace i]").first().click({ timeout: 4000 }); }),
  modal("onboarding", async (ctx) => {
    await ctx.shell.evaluate(() => window.key.setAppSettings({ onboarded: false }));
    await ctx.shell.reload();
    await ctx.shell.waitForFunction(() => window.key);
    await wait(2500);
  }, { close: async (ctx) => { await ctx.shell.evaluate(() => window.key.setAppSettings({ onboarded: true })); await ctx.shell.reload(); await ctx.shell.waitForFunction(() => window.key); await wait(2000); }, widths: [1440, 900] }),
  settingsPages,
];

module.exports = { MODALS, measureDialog };
