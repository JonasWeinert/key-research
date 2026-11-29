// Repeatable benchmark of the DOCX editor in Key (hidden, test mode): opens long real documents in
// document tabs and measures, per stage, the time until every visible tile is drawn
// (`__kdxPerf.settled`), tile requests, keystroke → caret / tile latency, frame times while
// scrolling and while a side pane is dragged wider, and RSS (and macOS footprint) of the shell
// renderer, key-office-host, key-desktop-host and the GPU process, also over an idle stretch.
//
//   node scripts/bench-docx.cjs [--docs a.docx,b.docx] [--deck talk.pptx] [--idle-seconds 30] [--out file.json] [--label text]
//
// The documents default to KEY_DOCX_BENCH_DOCS (comma-separated), the deck to KEY_DOCX_BENCH_DECK.
// With a deck, a stage after the documents opens it in a tab beside them (time to its slide and
// rail drawn, memory with both engines busy) and types in its first slide's text. They are copied
// to a temp folder first, so the originals are never written. KEY_OFFICE_HOST_EXECUTABLE picks the host
// (default: the release build beside the debug one, else debug).
const { copyFileSync, existsSync, mkdtempSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { launch, close, processes, delay } = require("./perf-lib.cjs");

const argv = process.argv.slice(2);
const opt = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const docs = String(opt("--docs", process.env.KEY_DOCX_BENCH_DOCS ?? ""))
  .split(",")
  .filter(Boolean);
if (docs.length < 2) throw Error("Give two or more documents: --docs long.docx,other.docx (or KEY_DOCX_BENCH_DOCS)");
const IDLE_S = Number(opt("--idle-seconds", 30));
const DECK = opt("--deck", process.env.KEY_DOCX_BENCH_DECK ?? "");
/** --only scroll,typing,zoom,resize,tabs,deck,idle: just those stages (after opening the first document). */
const ONLY = opt("--only", "");
const want = (stage) => !ONLY || ONLY.split(",").includes(stage);
const root = path.resolve(__dirname, "../../../../..");
const target = path.join(root, "apps/key/src-tauri/target");
const host = process.env.KEY_OFFICE_HOST_EXECUTABLE ?? [path.join(target, "release/key-office-host"), path.join(target, "debug/key-office-host")].find(existsSync);
if (!host) throw Error("key-office-host is not built (npm run build:backend)");

const result = { label: opt("--label", ""), host, startedAt: new Date().toISOString(), docs: docs.map((d) => path.basename(d)), stages: {}, memory: [], idle: [] };

const ROLE = (r) => (r.startsWith("renderer:shell") ? "renderer" : r.includes("key-office-host") || r.includes("key-docx-host") ? "officeHost" : r.includes("key-desktop-host") ? "desktopHost" : r === "gpu" ? "gpu" : r === "main" ? "main" : null);
async function memory(app, mainPid, stage) {
  const { processes: list } = await processes(app, mainPid);
  const row = { stage };
  for (const p of list) {
    const role = ROLE(p.role);
    if (!role) continue;
    row[role] = Math.round(((row[role] ?? 0) + p.rssMiB) * 10) / 10;
    if (p.footprintMiB != null) row[`${role}Fp`] = Math.round(((row[`${role}Fp`] ?? 0) + p.footprintMiB) * 10) / 10;
  }
  result.memory.push(row);
  return row;
}

(async () => {
  const temp = mkdtempSync(path.join(tmpdir(), "key-docx-bench-"));
  const files = docs.map((d, i) => {
    const to = path.join(temp, `${i}-${path.basename(d)}`);
    copyFileSync(d, to);
    return to;
  });
  const deckFile = DECK ? path.join(temp, `deck-${path.basename(DECK)}`) : null;
  if (deckFile) copyFileSync(DECK, deckFile);
  const { app, shell, mainPid } = await launch({ profile: path.join(temp, "profile"), workspaces: path.join(temp, "workspaces"), env: { KEY_OFFICE_HOST_EXECUTABLE: host, KEY_OPENALEX_ENABLED: "0" }, size: [1440, 920] });
  try {
    const page = shell;
    page.setDefaultTimeout(120000);
    const [ws] = await page.evaluate(() => window.key.workspaces());
    await memory(app, mainPid, "home");

    const settled = async (viewId, timeout = 60000) => {
      const t0 = Date.now();
      await page.waitForFunction(
        (id) => {
          const e = window.__keyDocx?.[id];
          return !!e && window.__kdxPerf?.settled(e.state.doc);
        },
        viewId,
        { polling: "raf", timeout },
      ).catch(async (error) => {
        console.error("not settled:", JSON.stringify(await page.evaluate(() => window.__kdxPerf?.views())));
        throw error;
      });
      return Date.now() - t0;
    };
    const counters = () => page.evaluate(() => ({ ...(window.__kdxPerf?.counters ?? {}) }));
    const delta = (a, b) => Object.fromEntries(Object.keys(b).map((k) => [k, (b[k] ?? 0) - (a[k] ?? 0)]).filter(([, v]) => v));
    const views = () => page.evaluate(() => window.__kdxPerf.views());
    const scroller = (viewId) => `[data-content-view="${viewId}"] .kdx-scroll`;

    async function open(file) {
      const t0 = Date.now();
      await page.evaluate(({ path, id }) => window.key.tabAction("open-document", { path, workspaceId: id }), { path: file, id: ws.id });
      const tabs = await page.evaluate(() => window.key.tabs());
      const tab = tabs.tabs.find((t) => t.views[0]?.kind === "document" && t.views[0]?.content?.path === file) ?? tabs.tabs.filter((t) => t.views[0]?.kind === "document").at(-1);
      const viewId = tab.views[0].id;
      await page.waitForFunction((id) => !!window.__keyDocx?.[id], viewId, { timeout: 120000 });
      const editorMs = Date.now() - t0;
      const settleMs = await settled(viewId);
      const pages = await page.evaluate((id) => window.__keyDocx[id].state.pages.length, viewId);
      return { viewId, tabId: tab.id, editorMs, firstTilesMs: editorMs + settleMs, pages };
    }

    // ── open ─────────────────────────────────────────────────────────
    let c0 = await counters();
    const a = await open(files[0]);
    result.stages.openA = { ...a, counters: delta(c0, await counters()) };
    await memory(app, mainPid, "openA");

    if (want("scroll")) {
    // ── scroll: jumps (time to every visible tile), then a continuous fling ─────
    c0 = await counters();
    const jumps = [];
    for (const frac of [0.5, 0.1, 0.9, 0.3, 0.7, 0.2, 0.8, 0.4, 0.6, 0]) {
      await page.evaluate(({ sel, frac }) => {
        const s = document.querySelector(sel);
        s.scrollTop = (s.scrollHeight - s.clientHeight) * frac;
      }, { sel: scroller(a.viewId), frac });
      jumps.push(await settled(a.viewId));
    }
    const fling = await page.evaluate(async (sel) => {
      const el = document.querySelector(sel);
      const frames = [];
      let last = performance.now();
      for (let i = 0; i < 180; i++) {
        el.scrollTop += 160;
        await new Promise(requestAnimationFrame);
        const now = performance.now();
        frames.push(now - last);
        last = now;
      }
      frames.sort((x, y) => x - y);
      return { p50FrameMs: +frames[90].toFixed(1), p95FrameMs: +frames[171].toFixed(1), maxFrameMs: +frames[179].toFixed(1), over33: frames.filter((f) => f > 33).length };
    }, scroller(a.viewId));
    const flingSettleMs = await settled(a.viewId);
    const sorted = [...jumps].sort((x, y) => x - y);
    result.stages.scroll = { jumpMs: { p50: sorted[5], max: sorted[9], all: jumps }, fling: { ...fling, settleMs: flingSettleMs }, counters: delta(c0, await counters()) };
    await memory(app, mainPid, "scrolled");

    }
    if (want("typing")) {
    // ── typing in the middle of the long document ──────────────────────
    await page.evaluate((sel) => {
      const s = document.querySelector(sel);
      s.scrollTop = (s.scrollHeight - s.clientHeight) * 0.5;
    }, scroller(a.viewId));
    await settled(a.viewId);
    const box = await page.locator(scroller(a.viewId)).boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.45);
    await delay(300);
    await page.evaluate(() => window.__kdxPerf.reset());
    c0 = await counters();
    await page.keyboard.type("The quick brown fox jumps over the lazy dog. ".repeat(3), { delay: 35 });
    await delay(800);
    const typing = await page.evaluate(() => window.__kdxPerf.summary());
    await page.evaluate(() => window.__kdxPerf.reset());
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press(i % 20 < 10 ? "ArrowDown" : "ArrowUp");
      await delay(35);
    }
    await delay(400);
    const arrows = await page.evaluate(() => window.__kdxPerf.summary());
    const pick = (s) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, { p50: +v.p50.toFixed(1), p95: +v.p95.toFixed(1), max: +v.max.toFixed(1), n: v.count }]));
    result.stages.typing = { typing: pick(typing), arrows: pick(arrows), counters: delta(c0, await counters()) };
    await memory(app, mainPid, "typed");

    }
    if (want("zoom")) {
    // ── zoom: ribbon/status bar zoom and a ⌘-scroll gesture ───────────────
    c0 = await counters();
    const zoom = {};
    for (const value of [150, 75, 100]) {
      await page.evaluate(({ id, value }) => window.__keyDocx[id].run("view.zoom", { value }), { id: a.viewId, value });
      await delay(50);
      zoom[`to${value}`] = 50 + (await settled(a.viewId));
    }
    const zb = await page.locator(scroller(a.viewId)).boundingBox();
    await page.mouse.move(zb.x + zb.width / 2, zb.y + zb.height / 2);
    await page.keyboard.down("Meta");
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, -40);
      await delay(16);
    }
    await page.keyboard.up("Meta");
    const tw = Date.now();
    await delay(200);
    zoom.gestureSettleMs = Date.now() - tw + (await settled(a.viewId));
    result.stages.zoom = { ...zoom, counters: delta(c0, await counters()) };
    await memory(app, mainPid, "zoomed");

    }
    if (want("resize")) {
    // ── pane resize: the Citations pane's edge dragged 300 px and back ─────
    await page.evaluate((id) => window.__keyDocx[id].run("view.zoom", { value: 100 }).then(() => window.__keyDocx[id].run("view.fitPageWidth").catch(() => {})), a.viewId).catch(() => {});
    await page.evaluate((id) => window.__keyDocx[id].togglePane("key-citations.pane", true), a.viewId);
    const handle = page.locator(`[data-content-view="${a.viewId}"] .kdxp-column[data-side="right"] .kdxp-resize`);
    await handle.waitFor();
    await delay(500);
    await settled(a.viewId);
    if (process.env.KEY_DOCX_BENCH_TRACE)
      console.log(
        "elements:",
        JSON.stringify(
          await page.evaluate(() => {
            const out = { all: document.querySelectorAll("*").length };
            for (const sel of [".kdx-editor-ribbon", ".kdxp-column", ".kdx-docview", ".kdx-decorations", ".kdx-pages", ".kdx-editor-status", ".key-sidebar", ".kr-ribbon-overlays", "[data-content-view]"]) {
              out[sel] = [...document.querySelectorAll(sel)].map((e) => `${e.querySelectorAll("*").length}${e.closest("[hidden]") ? "h" : ""}`).join(",");
            }
            return out;
          }),
        ),
      );
    if (process.env.KEY_DOCX_BENCH_CSS) await page.addStyleTag({ content: process.env.KEY_DOCX_BENCH_CSS });
    const hb = await handle.boundingBox();
    c0 = await counters();
    await page.evaluate(() => {
      const frames = [];
      let last = performance.now();
      window.__benchFrames = frames;
      const tick = () => {
        const now = performance.now();
        frames.push(now - last);
        last = now;
        if (window.__benchFrames === frames) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    // KEY_DOCX_BENCH_TRACE=1: where the drag's main-thread time goes (trace event totals).
    const cdp = process.env.KEY_DOCX_BENCH_TRACE ? await page.context().newCDPSession(page) : null;
    const traceEvents = [];
    if (cdp) {
      cdp.on("Tracing.dataCollected", (e) => traceEvents.push(...e.value));
      await cdp.send("Tracing.start", { categories: "devtools.timeline,v8.execute,blink,disabled-by-default-devtools.timeline.stack", transferMode: "ReportEvents" });
    }
    const x0 = hb.x + hb.width / 2;
    const y0 = hb.y + hb.height / 2;
    await page.mouse.move(x0, y0);
    await page.mouse.down();
    for (let i = 1; i <= 60; i++) {
      await page.mouse.move(x0 - (i <= 30 ? i : 60 - i) * 10, y0);
      await delay(16);
    }
    await page.mouse.up();
    const dragFrames = await page.evaluate(() => {
      const f = window.__benchFrames.slice(1);
      window.__benchFrames = null;
      const s = [...f].sort((x, y) => x - y);
      return { frames: f.length, p50FrameMs: +s[Math.floor(s.length / 2)].toFixed(1), p95FrameMs: +s[Math.floor(s.length * 0.95)].toFixed(1), maxFrameMs: +s.at(-1).toFixed(1), over33: f.filter((x) => x > 33).length };
    });
    const during = delta(c0, await counters());
    if (cdp) {
      const done = new Promise((r) => cdp.once("Tracing.tracingComplete", r));
      await cdp.send("Tracing.end");
      await done;
      const totals = {};
      for (const e of traceEvents) if (e.ph === "X" && e.dur) totals[e.name] = (totals[e.name] ?? 0) + e.dur / 1000;
      const top = Object.entries(totals).sort((x, y) => y[1] - x[1]).slice(0, 25);
      console.log("drag trace (ms):", top.map(([k, v]) => `${k} ${v.toFixed(0)}`).join(", "));
      const fns = {};
      for (const e of traceEvents) if (e.ph === "X" && e.name === "FunctionCall" && e.dur > 2000) { const d = e.args?.data; const k = `${d?.functionName || "?"}@${(d?.url || "").split("/").pop()}:${d?.lineNumber}`; fns[k] = (fns[k] ?? 0) + e.dur / 1000; }
      const forced = {};
      for (const e of traceEvents) {
        if (e.name !== "Layout" || !e.dur) continue;
        const st = e.args?.beginData?.stackTrace;
        const k = st?.length ? st.slice(0, 3).map((f) => `${f.functionName || "?"}:${f.lineNumber}`).join("<") : "frame";
        forced[k] = forced[k] ?? { ms: 0, n: 0 };
        forced[k].ms += e.dur / 1000;
        forced[k].n++;
      }
      const lay = traceEvents.filter((e) => e.name === "Layout" && e.dur > 3000 && e.args?.beginData);
      console.log("big layouts:", lay.slice(0, 6).map((e) => `${(e.dur / 1000).toFixed(1)}ms dirty ${e.args.beginData.dirtyObjects}/${e.args.beginData.totalObjects} partial ${e.args.beginData.partialLayout}`).join(" | "));
      console.log("layouts:", Object.entries(forced).sort((x, y) => y[1].ms - x[1].ms).slice(0, 10).map(([k, v]) => `${k} ${v.ms.toFixed(0)}ms/${v.n}`).join(" | "));
      console.log("long calls:", Object.entries(fns).sort((x, y) => y[1] - x[1]).slice(0, 12).map(([k, v]) => `${k} ${v.toFixed(0)}`).join(", "));
    }
    const resizeSettleMs = await settled(a.viewId);
    result.stages.resize = { ...dragFrames, duringDrag: during, settleMs: resizeSettleMs, counters: delta(c0, await counters()) };
    await memory(app, mainPid, "resized");

    }
    if (want("tabs")) {
    // ── a second document, then switching between the tabs ─────────────
    c0 = await counters();
    const b = await open(files[1]);
    result.stages.openB = { ...b, counters: delta(c0, await counters()) };
    await memory(app, mainPid, "openB");
    const switches = [];
    for (const [i, v] of [a, b, a, b].entries()) {
      const trace = process.env.KEY_DOCX_BENCH_TRACE && i === 2 ? await page.context().newCDPSession(page) : null;
      const events = [];
      if (trace) {
        trace.on("Tracing.dataCollected", (e) => events.push(...e.value));
        await trace.send("Tracing.start", { categories: "devtools.timeline,v8.execute,blink", transferMode: "ReportEvents" });
      }
      const t0 = Date.now();
      const marks = await page.evaluate(async (viewId) => {
        const t = performance.now();
        await window.key.tabAction("focus", { viewId });
        return performance.now() - t;
      }, v.viewId);
      const actionMs = Date.now() - t0;
      await settled(v.viewId);
      switches.push(Date.now() - t0);
      if (trace) {
        const done = new Promise((r) => trace.once("Tracing.tracingComplete", r));
        await trace.send("Tracing.end");
        await done;
        const totals = {};
        for (const e of events) if (e.ph === "X" && e.dur) totals[e.name] = (totals[e.name] ?? 0) + e.dur / 1000;
        console.log(`switch: tabAction ${marks.toFixed(0)} ms (driver ${actionMs}); trace:`, Object.entries(totals).sort((x, y) => y[1] - x[1]).slice(0, 14).map(([k, v]) => `${k} ${v.toFixed(0)}`).join(", "));
        const fns = {};
        for (const e of events) if (e.ph === "X" && e.name === "FunctionCall" && e.dur > 3000) { const d = e.args?.data; const k = `${d?.functionName || "?"}@${(d?.url || "").split("/").pop()}:${d?.lineNumber}`; fns[k] = (fns[k] ?? 0) + e.dur / 1000; }
        console.log("switch long calls:", Object.entries(fns).sort((x, y) => y[1] - x[1]).slice(0, 8).map(([k, v]) => `${k} ${v.toFixed(0)}`).join(", "));
      }
    }
    result.stages.switch = { ms: switches, views: await views() };
    await memory(app, mainPid, "switched");
    // A third document: three documents open, one shown.
    if (files[2]) {
      const c = await open(files[2]);
      result.stages.openC = c;
      await memory(app, mainPid, "openC");
      // Back to the first document, now the least recently used of three (put away when the
      // app keeps two viewers warm), and to the third again.
      await delay(500);
      const back = [];
      for (const v of [a, c]) {
        const t0 = Date.now();
        await page.evaluate((viewId) => window.key.tabAction("focus", { viewId }), v.viewId);
        await settled(v.viewId);
        back.push(Date.now() - t0);
      }
      result.stages.switchCold = { ms: back, views: await views() };
      await memory(app, mainPid, "switchedBack");
    }

    }
    if (deckFile && want("deck")) {
    // ── a deck beside the documents: open, draw, type on a slide ────────
    c0 = await counters();
    const t0 = Date.now();
    await page.evaluate(({ path, id }) => window.key.tabAction("open-document", { path, workspaceId: id }), { path: deckFile, id: ws.id });
    const deckTab = (await page.evaluate(() => window.key.tabs())).tabs.find((t) => t.views[0]?.kind === "presentation");
    const viewId = deckTab.views[0].id;
    await page.waitForFunction((id) => !!window.__keyDeck?.[id], viewId, { timeout: 120000 });
    const editorMs = Date.now() - t0;
    const deckSettled = (timeout = 60000) =>
      page.waitForFunction((id) => window.__kdxPerf?.settled(window.__keyDeck[id].state.doc), viewId, { polling: "raf", timeout });
    await deckSettled();
    const firstSlideMs = Date.now() - t0;
    await page.locator(".kpx-rail:visible .kpx-thumb-img").first().waitFor({ timeout: 60000 }).catch(() => {});
    const railMs = Date.now() - t0;
    const slides = await page.evaluate((id) => window.__keyDeck[id].deck.slides.length, viewId);
    result.stages.openDeck = { editorMs, firstSlideMs, railMs, slides, counters: delta(c0, await counters()) };
    await memory(app, mainPid, "openDeck");
    // The insertion point at the end of the first slide's title (else its first text).
    const editing = await page.evaluate(async (id) => {
      const e = window.__keyDeck[id];
      await e.revealSlide?.(0);
      const r = await e.client.run("query", { doc: e.state.doc, name: "slide.inspect", params: { index: 0 } });
      const text = (r.shapes ?? []).filter((sh) => sh.text !== undefined || sh.placeholder);
      const sh = text.find((x) => /title/i.test(String(x.placeholder ?? ""))) ?? text[0];
      if (!sh) return false;
      await e.run("text.edit", { id: sh.id, end: true });
      e.focus();
      return true;
    }, viewId).catch(() => false);
    if (editing) {
      await delay(300);
      await page.evaluate(() => window.__kdxPerf.reset());
      c0 = await counters();
      await page.keyboard.type(" and the quick brown fox".repeat(2), { delay: 35 });
      await delay(800);
      const typing = await page.evaluate(() => window.__kdxPerf.summary());
      const pick = (s) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, { p50: +v.p50.toFixed(1), p95: +v.p95.toFixed(1), max: +v.max.toFixed(1), n: v.count }]));
      result.stages.deckTyping = { typing: pick(typing), counters: delta(c0, await counters()) };
      await memory(app, mainPid, "deckTyped");
    }
    }
    if (want("idle")) {
    // ── idle ─────────────────────────────────────────────────────────
    const t0 = Date.now();
    while (Date.now() - t0 < IDLE_S * 1000) {
      await delay(Math.min(5000, IDLE_S * 200));
      const row = await memory(app, mainPid, `idle+${Math.round((Date.now() - t0) / 1000)}s`);
      result.idle.push(row);
    }
    result.stages.idleViews = await views();
    }
  } finally {
    await close(app);
  }

  const out = opt("--out", path.join(temp, "bench-docx.json"));
  writeFileSync(out, JSON.stringify(result, null, 2));
  const s = result.stages;
  const safe = (f) => {
    try {
      f();
    } catch {}
  };
  const line = (k, v) => console.log(`${k.padEnd(34)} ${v}`);
  console.log(`\nDOCX benchmark ${result.label} (${result.docs.join(", ")})`);
  try {
  safe(() => line("open A: editor / first tiles", `${s.openA.editorMs} / ${s.openA.firstTilesMs} ms (${s.openA.pages} pages)`));
  safe(() => line("scroll jump to tiles p50 / max", `${s.scroll.jumpMs.p50} / ${s.scroll.jumpMs.max} ms`));
  safe(() => line("fling frames p50 / p95 / >33ms", `${s.scroll.fling.p50FrameMs} / ${s.scroll.fling.p95FrameMs} ms / ${s.scroll.fling.over33}; settle ${s.scroll.fling.settleMs} ms`));
  safe(() => line("scroll tile requests", JSON.stringify(s.scroll.counters)));
  const t = s.typing?.typing ?? {};
  safe(() => line("typing caret p50 / p95", `${t.caret.p50} / ${t.caret.p95} ms`));
  safe(() => line("typing caret tile p50 / p95", `${t.caretTile.p50} / ${t.caretTile.p95} ms`));
  safe(() => line("typing all tiles p50 / p95", `${t.tiles.p50} / ${t.tiles.p95} ms`));
  safe(() => line("typing round trip p50 / p95", `${t.roundTrip.p50} / ${t.roundTrip.p95} ms`));
  safe(() => line("arrows caret p50 / p95", `${s.typing.arrows.caret.p50} / ${s.typing.arrows.caret.p95} ms`));
  safe(() => line("zoom 150 / 75 / 100 / gesture", `${s.zoom.to150} / ${s.zoom.to75} / ${s.zoom.to100} / ${s.zoom.gestureSettleMs} ms`));
  safe(() => line("resize drag frames p50 / p95 / max", `${s.resize.p50FrameMs} / ${s.resize.p95FrameMs} / ${s.resize.maxFrameMs} ms (${s.resize.frames} frames, ${s.resize.over33} >33ms)`));
  safe(() => line("resize work during drag", JSON.stringify(s.resize.duringDrag)));
  safe(() => line("resize settle after release", `${s.resize.settleMs} ms`));
  safe(() => line("open B first tiles", `${s.openB.firstTilesMs} ms`));
  safe(() => line("tab switches to tiles", s.switch.ms.join(" / ") + " ms"));
  if (s.switchCold) safe(() => line("to the oldest of 3 tabs / back", s.switchCold.ms.join(" / ") + " ms"));
  if (s.openDeck) safe(() => line("deck: editor / slide / rail", `${s.openDeck.editorMs} / ${s.openDeck.firstSlideMs} / ${s.openDeck.railMs} ms (${s.openDeck.slides} slides)`));
  if (s.deckTyping) safe(() => line("deck typing round trip / caret p50", `${s.deckTyping.typing.roundTrip.p50} / ${s.deckTyping.typing.caret.p50} ms (p95 ${s.deckTyping.typing.roundTrip.p95} / ${s.deckTyping.typing.caret.p95})`));
  } catch {}
  console.log("\nRSS MiB (footprint)    renderer        docx-host       desktop-host    gpu");
  for (const m of result.memory) console.log(`${m.stage.padEnd(22)} ${`${m.renderer} (${m.rendererFp})`.padEnd(15)} ${`${m.officeHost} (${m.officeHostFp})`.padEnd(15)} ${`${m.desktopHost} (${m.desktopHostFp})`.padEnd(15)} ${m.gpu} (${m.gpuFp})`);
  console.log(`\n${out}`);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
