#!/usr/bin/env node
// The UX harness: seeds a realistic library into a hidden, real Key, then measures every
// surface in split panes and at window widths, opens its overlays and measures where they land,
// and checks every input's contrast and focus. Writes findings.json, screenshots and contact
// sheets to target/ux-review/ (or --out). See README.md.
//
//   node scripts/ux-harness/run.cjs [--only=library-list,note] [--phases=panes,overlays,inputs,modals]
//                                   [--quick] [--sources=320] [--out=dir] [--baseline=findings.json]
//                                   [--preset=classic|vertical-tabs|activity-bar|…] [--mode=default|dense]
//                                   [--arrangements=split-1280-20,split-1280-33,split-1280-50,w1440]
const path = require("node:path");
const { writeFile, mkdir, readFile } = require("node:fs/promises");
const { REPO, wait, until, launchApp, setSize, theme, probe, capture, nativePages } = require("./lib.cjs");
const { seed } = require("./seed.cjs");
const { SURFACES } = require("./surfaces.cjs");
const { MODALS } = require("./modals.cjs");
const { contactSheets } = require("./sheets.cjs");
const { summarise, compare } = require("./report.cjs");

const arg = (name, dflt) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=") ?? dflt;
const flag = (name) => process.argv.includes(`--${name}`);
const OUT = path.resolve(arg("out", path.join(REPO, "target/ux-review")));
const ONLY = (arg("only", "") || "").split(",").filter(Boolean);
const PHASES = (arg("phases", "panes,overlays,inputs,modals") || "").split(",");
const QUICK = flag("quick");
const PRESET = arg("preset", "");
const MODE = arg("mode", "");
const PICK = (arg("arrangements", "") || "").split(",").filter(Boolean);

// Pane arrangements: [window width, [group shares], index of the surface's group].
const ALL_ARRANGEMENTS = QUICK
  ? [["w1440", 1440, [1], 0], ["split-1280-33", 1280, [0.33, 0.67], 0], ["split-1680-20", 1680, [0.2, 0.8], 0]]
  : [
      ["w900", 900, [1], 0],
      ["w1024", 1024, [1], 0],
      ["w1440", 1440, [1], 0],
      ["w2560", 2560, [1], 0],
      ...[1280, 1680].flatMap((w) => [0.2, 0.33, 0.5, 0.67].map((r) => [`split-${w}-${Math.round(r * 100)}`, w, [r, 1 - r], 0])),
      ["split3-1680-20", 1680, [0.2, 0.4, 0.4], 0],
      ["split3-1680-33", 1680, [0.34, 0.33, 0.33], 0],
      ["split3-1280-33", 1280, [0.34, 0.33, 0.33], 0],
    ];
const ARRANGEMENTS = PICK.length
  ? PICK.map((id) => {
      const m = /^(?:w(\d+)|split-(\d+)-(\d+))$/.exec(id);
      if (!m) throw Error(`unknown arrangement ${id}`);
      if (m[1]) return [id, Number(m[1]), [1], 0];
      const r = Number(m[3]) / 100;
      return [id, Number(m[2]), [r, 1 - r], 0];
    })
  : ALL_ARRANGEMENTS;
const DARK = new Set(PICK.length ? PICK : ["w1440", "split-1280-50"]);

async function closeAll(ctx) {
  for (let i = 0; i < 3; i++) {
    const t = await ctx.tabs();
    for (const tab of t.tabs) await ctx.action("ui.tab.close", { windowId: ctx.windowId, tabId: tab.id }).catch(() => {});
    await wait(200);
  }
  await ctx.shell.keyboard.press("Escape").catch(() => {});
}

/** Puts the surface's tab alone in its group, then splits until there are `n` groups, with the
 *  surface first, and sets the shares. */
async function arrange(ctx, surfaceTab, shares) {
  let t = await ctx.tabs();
  // The surface alone in its group: other tabs in that group close.
  const g = t.tabs.find((x) => x.id === surfaceTab)?.groupId;
  for (const tab of t.tabs) if (tab.id !== surfaceTab && tab.groupId === g) await ctx.action("ui.tab.close", { windowId: ctx.windowId, tabId: tab.id }).catch(() => {});
  t = await ctx.tabs();
  // Close other groups.
  for (const tab of t.tabs) if (tab.groupId !== g) await ctx.action("ui.tab.close", { windowId: ctx.windowId, tabId: tab.id }).catch(() => {});
  for (let i = 1; i < shares.length; i++) {
    t = await ctx.tabs();
    const last = t.groups.at(-1);
    await ctx.action("ui.tab.split", { windowId: ctx.windowId, tabId: last.activeTabId, direction: "right" }).catch((e) => console.warn("split:", e.message));
    await wait(500);
  }
  t = await ctx.tabs();
  if (t.groups.length !== shares.length) return { ok: false, groups: t.groups.length };
  // The surface's group first.
  const order = t.groups.map((x) => x.id);
  await ctx.action("ui.group.resize", { windowId: ctx.windowId, groupIds: order, sizes: shares, done: true }).catch((e) => console.warn("resize:", e.message));
  await ctx.action("ui.tab.activate", { windowId: ctx.windowId, tabId: surfaceTab }).catch(() => {});
  await wait(700);
  return { ok: true, groups: order };
}

/** Pane geometry for the measurements: the pane's own width in px. */
async function paneInfo(ctx, viewId) {
  return ctx.shell.evaluate((id) => {
    const el = document.querySelector(`[data-content-view="${id}"]`);
    const sb = document.querySelector(".key-sidebar-slot")?.getBoundingClientRect();
    const r = el?.getBoundingClientRect();
    return r ? { paneWidth: Math.round(r.width), paneHeight: Math.round(r.height), sidebar: sb ? Math.round(sb.width) : 0, window: innerWidth } : null;
  }, viewId);
}

async function measurePane(ctx, s, view, config) {
  const root = `[data-content-view="${view.viewId}"]`;
  const info = await paneInfo(ctx, view.viewId);
  // A native view (the PDF reader) has no DOM pane in the shell: its page is the pane.
  const shellLayout = (await ctx.shell.locator(root).count()) ? await probe(ctx.shell, "layout", root) : null;
  const result = { surface: s.id, config, ...info, layout: shellLayout };
  if (s.native) {
    const page = nativePages(ctx, s.native).at(-1);
    if (page) result.nativeLayout = await probe(page, "layout", null).catch((e) => ({ error: e.message }));
  }
  return result;
}

// ── Overlays ──
/** Triggers in a pane that open something: declared popups, expanders, selects and the
 *  surface's own extra triggers. Destructive or creating controls are skipped. */
async function overlayTriggers(page, root) {
  return page.evaluate((root) => {
    const pane = root ? document.querySelector(root) : document.body;
    if (!pane) return [];
    // Marks from an earlier pass (another arrangement) would make two elements answer to one
    // trigger number; controls that stay mounted while out of sight keep theirs.
    for (const old of document.querySelectorAll("[data-ux-trigger]")) old.removeAttribute("data-ux-trigger");
    const deny = /delete|remove|trash|close|discard|sign out|quit|reset|clear|empty|new note|create|pause|stop|run|split|share|import|export|open in|print/i;
    const els = [...pane.querySelectorAll("[aria-haspopup]:not([aria-haspopup=false]), [aria-expanded=false], button[title*='options' i], button[aria-label*='options' i], button[aria-label*='more' i], button[aria-label^='Sort' i], button[aria-label^='Group' i], button[aria-label*='filter' i], button[aria-label*='view' i], select")];
    const out = [];
    const seen = new Set();
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.top > innerHeight) continue;
      // A control parked out of sight (an overflow menu's item) is reached through its menu.
      if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true, opacityProperty: false })) continue;
      const label = el.getAttribute("aria-label") || el.getAttribute("title") || (el.innerText || "").trim().slice(0, 40) || el.tagName;
      if (deny.test(label)) continue;
      const key = `${label}@${Math.round(r.x)},${Math.round(r.y)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      el.setAttribute("data-ux-trigger", String(out.length));
      out.push({ i: out.length, label, tag: el.tagName.toLowerCase(), haspopup: el.getAttribute("aria-haspopup"), rect: r.toJSON() });
      if (out.length >= 14) break;
    }
    return out;
  }, root);
}

async function overlayPass(ctx, s, view, config, shots) {
  const results = [];
  const root = `[data-content-view="${view.viewId}"]`;
  const pages = [[ctx.shell, root]];
  if (s.native) for (const p of nativePages(ctx, s.native)) pages.push([p, null]);
  for (const [page, r] of pages) {
    const triggers = await overlayTriggers(page, r).catch(() => []);
    for (const t of triggers) {
      await probe(page, "markOverlays");
      if (page !== ctx.shell) await probe(ctx.shell, "markOverlays");
      const el = page.locator(`[data-ux-trigger="${t.i}"]`);
      if (!(await el.count())) continue;
      if (t.tag === "select") {
        // A <select> is a native pop-up menu: it is placed by the OS, not by Key.
        results.push({ surface: s.id, config, trigger: t.label, native: "select" });
        continue;
      }
      const anchor = await el.evaluate((e) => e.getBoundingClientRect().toJSON()).catch(() => null);
      const menusBefore = await ctx.app.evaluate(() => globalThis.__keyTest?.menus?.length ?? 0).catch(() => 0);
      // A hover card left by the last click's pointer (it previews the row under it) can sit
      // over this trigger: rest the pointer off the content first so it goes, as it does for a
      // person moving to the next control.
      await page.mouse.move(2, 2).catch(() => {});
      await wait(300);
      await el.scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => {});
      // Click where the trigger is drawn: a link cut by its row's ellipsis is pressed on its
      // visible part, as a person would (its box centre can lie past the ellipsis, on the row).
      // A control under a sticky bar (a page's pinned title) is not where a person can press
      // it: they scroll it out from under first. So does the harness, to the pane's middle.
      await el.evaluate((e) => {
        const r = e.getBoundingClientRect();
        const at = document.elementFromPoint(r.left + Math.min(r.width, 40) / 2, r.top + r.height / 2);
        if (at && !e.contains(at) && !at.contains(e)) e.scrollIntoView({ block: "center", inline: "nearest" });
      }).catch(() => {});
      const hit = await el.evaluate((e) => {
        const r = e.getBoundingClientRect();
        let { left, top, right, bottom } = r;
        for (let n = e.parentElement; n && n !== document.body; n = n.parentElement) {
          const s = getComputedStyle(n);
          const c = n.getBoundingClientRect();
          if (s.overflowX !== "visible") (left = Math.max(left, c.left)), (right = Math.min(right, c.right));
          if (s.overflowY !== "visible") (top = Math.max(top, c.top)), (bottom = Math.min(bottom, c.bottom));
        }
        if (right - left < 4 || bottom - top < 4) return null;
        const x = (left + Math.min(right, left + 40)) / 2, y = (top + bottom) / 2;
        return { x, y, offset: { x: x - r.left, y: y - r.top } };
      }).catch(() => null);
      if (!hit) continue;
      await page.mouse.click(hit.x, hit.y).catch(() => {});
      await wait(450);
      const menusAfter = await ctx.app.evaluate(() => globalThis.__keyTest?.menus?.length ?? 0).catch(() => 0);
      // The click may scroll the trigger into view (a column header in a sideways table): measure
      // against where the trigger is now.
      const anchorNow = (await el.evaluate((e) => e.getBoundingClientRect().toJSON()).catch(() => null)) ?? anchor;
      let found = await probe(page, "measureOverlay", null, anchorNow, { x: hit.x, y: hit.y }).catch(() => []);
      // Overlays of a native view are often drawn by the shell (over the view's frozen frame).
      if (!found.length && page !== ctx.shell) found = (await probe(ctx.shell, "measureOverlay", null, null).catch(() => [])).map((f) => ({ ...f, inShellFromNative: true }));
      const rec = { surface: s.id, config, trigger: t.label, haspopup: t.haspopup, anchor, nativeMenu: menusAfter > menusBefore ? await ctx.app.evaluate(() => globalThis.__keyTest.menus.at(-1).labels.slice(0, 12)) : null, overlays: found };
      // When nothing opened: what the click landed on and whether the trigger says it is open.
      if (!found.length) rec.missed = await el.evaluate((e, p) => { const at = document.elementFromPoint(p.x, p.y); return { expanded: e.getAttribute("aria-expanded"), at: at ? `${at.tagName.toLowerCase()}.${at.className}` : null, atPath: at && window.__ux ? window.__ux.describe(at).path : null, atLabel: at?.closest("button, [role=button]")?.getAttribute("aria-label") ?? null, onTrigger: !!at && e.contains(at), connected: e.isConnected }; }, hit).catch(() => null);
      if (found.length) {
        const shot = path.join(OUT, "overlays", `${s.id}--${config}--${t.label.replace(/[^a-z0-9]+/gi, "-").slice(0, 40)}.png`);
        await capture(ctx, shot).catch(() => {});
        rec.screenshot = path.relative(REPO, shot);
        shots.push({ surface: s.id, file: shot, label: `${config} · ${t.label}` });
        // Follows its anchor on scroll? Scroll the nearest scroll container of the anchor.
        const scrolled = await el.evaluate((e) => {
          for (let n = e.parentElement; n; n = n.parentElement) {
            const s = getComputedStyle(n);
            if ((s.overflowY === "auto" || s.overflowY === "scroll") && n.scrollHeight > n.clientHeight + 40) {
              n.scrollBy({ top: 40, behavior: "instant" });
              return true;
            }
          }
          return false;
        }).catch(() => false);
        if (scrolled) {
          await wait(250);
          const a2 = await el.evaluate((e) => e.getBoundingClientRect().toJSON()).catch(() => null);
          const f2 = await probe(page, "floating").catch(() => []);
          const o = found[0];
          const same = f2.find((x) => x.path === o.path);
          // Moving with the anchor follows; so does flipping to its other side when the scroll made
          // room there (the overlay still hangs from the anchor's new edge).
          const hangs = (r, a) => Math.abs(r.y - (a.y + a.height)) <= 16 || Math.abs(r.y + r.h - a.y) <= 16;
          const follows = same && a2 && (Math.abs(same.rect.y - o.rect.y - (a2.y - anchorNow.y)) <= 2 || (hangs(o.rect, anchorNow) && hangs(same.rect, a2)));
          rec.onScroll = !same ? "closed" : follows ? "follows" : `stays (anchor moved ${Math.round(a2.y - anchorNow.y)}px, overlay moved ${same.rect.y - o.rect.y}px)`;
          await el.evaluate((e) => {
            for (let n = e.parentElement; n; n = n.parentElement) {
              const s = getComputedStyle(n);
              if ((s.overflowY === "auto" || s.overflowY === "scroll") && n.scrollHeight > n.clientHeight + 40) return n.scrollBy({ top: -40, behavior: "instant" });
            }
          }).catch(() => {});
        }
      }
      results.push(rec);
      await page.keyboard.press("Escape").catch(() => {});
      await ctx.shell.keyboard.press("Escape").catch(() => {});
      await wait(250);
      // A click that navigated away: reopen the surface.
      const still = await ctx.shell.locator(root).count();
      if (!still) return results;
    }
  }
  return results;
}

(async () => {
  await mkdir(OUT, { recursive: true });
  const started = Date.now();
  const ctx = await launchApp({ width: 1440, height: 900 });
  const findings = { started: new Date().toISOString(), panes: [], overlays: [], inputs: [], focus: [], modals: [], errors: [] };
  const shots = [];
  const errors = [];
  ctx.shell.on("pageerror", (e) => errors.push(String(e).slice(0, 300)));
  try {
    if (PRESET || MODE) {
      await ctx.shell.evaluate((c) => window.key.theme.choose(c), { ...(MODE ? { mode: MODE } : {}), ...(PRESET ? { layout: { preset: PRESET } } : {}) });
      await wait(900);
    }
    findings.preset = PRESET || "classic";
    findings.mode = MODE || "default";
    const ids = await seed(ctx, { sources: Number(arg("sources", QUICK ? 120 : 320)) });
    await wait(1500);
    const surfaces = SURFACES.filter((s) => !ONLY.length || ONLY.includes(s.id));
    for (const s of surfaces) {
      const t0 = Date.now();
      try {
        await setSize(ctx, 1440);
        await closeAll(ctx);
        const view = await s.open(ctx, ids);
        if (!view) {
          findings.errors.push({ surface: s.id, error: "not seeded or not openable" });
          continue;
        }
        await wait(1200);
        if (PHASES.includes("panes")) {
          for (const [config, width, shares] of ARRANGEMENTS) {
            await setSize(ctx, width);
            const arranged = await arrange(ctx, view.tabId, shares);
            if (!arranged.ok) {
              findings.errors.push({ surface: s.id, config, error: `could not arrange ${shares.length} groups (${arranged.groups})` });
              continue;
            }
            for (const scheme of DARK.has(config) ? ["light", "dark"] : ["light"]) {
              if (scheme === "dark") await theme(ctx, "dark");
              const m = await measurePane(ctx, s, view, config);
              m.scheme = scheme;
              const shot = path.join(OUT, "panes", `${s.id}--${config}--${scheme}.png`);
              await capture(ctx, shot, scheme);
              m.screenshot = path.relative(REPO, shot);
              shots.push({ surface: s.id, file: shot, label: `${config} · ${m.paneWidth}px · ${scheme}`, scheme });
              if (scheme === "light" || config === "w1440") findings.panes.push(m);
              if (scheme === "dark") await theme(ctx, "light");
            }
          }
        }
        if (PHASES.includes("inputs")) {
          await setSize(ctx, 1440);
          await arrange(ctx, view.tabId, [1]);
          for (const scheme of ["light", "dark"]) {
            await theme(ctx, scheme);
            const list = await probe(ctx.shell, "inputs", `[data-content-view="${view.viewId}"]`);
            findings.inputs.push(...list.map((x) => ({ surface: s.id, scheme, ...x })));
          }
          await theme(ctx, "light");
          findings.focus.push(...(await probe(ctx.shell, "focusCheck", `[data-content-view="${view.viewId}"]`, 40)).map((x) => ({ surface: s.id, ...x })));
        }
        if (PHASES.includes("overlays")) {
          await setSize(ctx, 1440);
          await arrange(ctx, view.tabId, [1]);
          findings.overlays.push(...(await overlayPass(ctx, s, view, "w1440", shots)));
          // The surface in a narrow right-hand pane: overlays near the window's edge.
          await setSize(ctx, 1280);
          if ((await ctx.shell.locator(`[data-content-view="${view.viewId}"]`).count()) && (await arrange(ctx, view.tabId, [1])).ok) {
            // Another tab in the same group, then the drag split moves the surface to a new
            // group on the right.
            const g = (await ctx.tabs()).groups[0];
            await ctx.action("ui.tab.open", { windowId: ctx.windowId, workspaceId: ctx.ws.id, target: { section: "inbox" }, groupId: g.id }).catch((e) => console.warn("open:", e.message));
            await wait(400);
            await ctx.action("ui.tab.split", { windowId: ctx.windowId, tabId: view.tabId, groupId: g.id, direction: "right" }).catch((e) => console.warn("split:", e.message));
            await wait(500);
            const g2 = (await ctx.tabs()).groups;
            if (g2.length === 2) await ctx.action("ui.group.resize", { windowId: ctx.windowId, groupIds: g2.map((x) => x.id), sizes: [0.67, 0.33], done: true }).catch(() => {});
            await ctx.action("ui.tab.activate", { windowId: ctx.windowId, tabId: view.tabId }).catch(() => {});
            await wait(700);
            findings.overlays.push(...(await overlayPass(ctx, s, view, "right-1280-33", shots)));
          }
        }
      } catch (e) {
        findings.errors.push({ surface: s.id, error: String(e.message || e).slice(0, 400) });
        console.warn(`[${s.id}]`, e.message);
      }
      console.log(`[${s.id}] ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    }
    if (PHASES.includes("modals")) {
      for (const m of MODALS.filter((x) => !ONLY.length || ONLY.includes(x.id) || ONLY.includes("modals"))) {
        const t0 = Date.now();
        try {
          findings.modals.push(...(await m.run(ctx, ids, { OUT, shots, probe, capture, setSize, theme, closeAll })));
        } catch (e) {
          findings.errors.push({ surface: m.id, error: String(e.message || e).slice(0, 400) });
          console.warn(`[${m.id}]`, e.message);
        }
        console.log(`[${m.id}] ${((Date.now() - t0) / 1000).toFixed(0)}s`);
      }
    }
  } finally {
    findings.pageErrors = errors.slice(0, 50);
    findings.seconds = Math.round((Date.now() - started) / 1000);
    await writeFile(path.join(OUT, "findings.json"), JSON.stringify(findings, null, 1));
    await ctx.app.close().catch(() => {});
    ctx.server.close();
  }
  const summary = summarise(findings);
  await writeFile(path.join(OUT, "summary.json"), JSON.stringify(summary, null, 1));
  await writeFile(path.join(OUT, "summary.md"), summary.markdown);
  const sheets = await contactSheets(shots, path.join(OUT, "sheets"));
  console.log(summary.markdown.split("\n").slice(0, 40).join("\n"));
  console.log(`\nfindings: ${path.join(OUT, "findings.json")}\nsheets: ${sheets.length} in ${path.join(OUT, "sheets")}`);
  const baseline = arg("baseline");
  if (baseline) {
    const diff = compare(JSON.parse(await readFile(baseline, "utf8")), findings);
    console.log(diff.text);
    if (diff.worse) process.exitCode = 1;
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
