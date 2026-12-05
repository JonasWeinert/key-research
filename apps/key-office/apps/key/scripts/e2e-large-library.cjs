// End-to-end performance suite on a LARGE library of every source kind (10k / 25k / 50k sources):
// cold and warm start, seeding through Key's own import paths, full-text indexing (throughput,
// CPU share, RSS ceiling, UI latency while it runs), sync (mock Zotero through the Key Sync
// plugin route and through the Web API route, the .bib two-way sync, a linked folder with thousands of files changing),
// opening each kind of source, the PDF reader (500-page scroll, zoom bursts, switching between
// open PDFs, memory returning after closing), the library list (scroll, sort, filter at size),
// keyword and hybrid search, the database view with many rows and relations, bulk metadata
// lookup against OpenAlex fixtures, idle afterwards (CPU and memory settle, no leak), and the
// layout model's idle refinement on its own (its helper's peak, CPU, and memory back once it stops).
// Every flow has a time budget (2–3× what an Apple-silicon Mac measures, as perf-budget.cjs)
// and RSS / physical footprint per process (main, renderers, hosts, kernel, index workers).
//
//   node scripts/e2e-large-library.cjs [--size 10k|25k|50k] [--quick] [--out file.json] [--hosts dir] [--keep] [--only a,b]
//
// --quick: fewer files (PDFs, linked files, .bib and Zotero items), shorter idle, fewer
//   repeats; the library keeps its full source count.
// --only a,b: run only these flows (the cold start, seeding and the warm start always run; skipped flows are
//   left out of the budgets). Without the indexing flow, the warm start still resumes indexing.
// --hosts dir: a folder with key-desktop-host, key-kernel-host, key-plugin-host (and
//   key-office-host) to run, e.g. target/backend/release. Default: target/backend/release when
//   it has them, else what the app finds itself (debug). KEY_*_EXECUTABLE still win.
// --heap: the shell renderer's heap, DOM and listeners before the flows and after the idle
//   (--heap-dir keeps the snapshots; --memdump adds Chromium's per-process allocators).
//   E2E_HOLD_MS keeps the app open that long after the idle, for a look with heap or vmmap.
// The person counts as at the Mac from the warm start on (KEY_SCHEDULER_SIGNALS=off: the hidden
// test windows get no keyboard or mouse input, so the Mac would otherwise look idle and lend the
// layout model's refinement its capacity during the flows and the idle stage). The `refine` flow
// relaunches with the refinement on (KEY_LAYOUT_REFINE=always) and measures it alone.
// Fixtures are generated once and cached (large-library-fixtures.cjs). Profiles, workspaces and
// the working copies of the linked folder and .bib are temp folders; the user's library and
// Zotero are never touched, and windows stay hidden (lib/launch.cjs test mode).
// Writes JSON (measurements, budgets, pass/fail) and prints a table. Exit code 0 even when a
// budget fails (it is a measurement run); --strict exits 1 on any failed budget.
const { mkdtemp, mkdir, writeFile, readFile, cp, rm, appendFile, unlink } = require("node:fs/promises");
const { existsSync, readFileSync } = require("node:fs");
const path = require("node:path");
const { tmpdir } = require("node:os");
const { launch, close, processes, until, scrollProbe, delay, psTable, descendants, pdfReady, cpuOver } = require("./perf-lib.cjs");
const { startMockZotero } = require("./mock-zotero-plugin.cjs");
const { startMockZoteroWeb } = require("./mock-zotero-web.cjs");
const { generate, seedLibrary, SIZES } = require("./large-library-fixtures.cjs");

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const opt = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const SIZE = opt("--size", "10k");
const QUICK = flag("--quick");
const ONLY = opt("--only", "") ? new Set(opt("--only", "").split(",").map((x) => x.trim()).concat(["coldStart", "seed", "warmStart"])) : null;
const N = SIZES[SIZE];
if (!N) throw Error(`--size must be one of ${Object.keys(SIZES).join(", ")}`);
const K = N / 10000; // 1, 2.5, 5
const RUNS = QUICK ? 1 : 3;
const IDLE_MS = (QUICK ? 0.5 : 5) * 60_000;
const REFINE_MS = (QUICK ? 1 : 3) * 60_000;
const INDEX_TIMEOUT_MS = (QUICK ? 20 : 90) * 60_000;
const REPO = path.resolve(__dirname, "../../../../..");
const SLACK = Number(process.env.KEY_PERF_SLACK) || 1;

// ── Hosts: the release build when there is one ──────────────────────────────────────────────
function pickHosts() {
  const dir = opt("--hosts", path.join(REPO, "target/backend/release"));
  const used = {};
  const set = (env, name) => {
    const file = path.join(dir, name);
    if (!process.env[env] && existsSync(file)) process.env[env] = file;
    used[name] = process.env[env] ?? "default (debug)";
  };
  set("KEY_HOST_EXECUTABLE", "key-desktop-host");
  set("KEY_KERNEL_EXECUTABLE", "key-kernel-host");
  set("KEY_PLUGIN_HOST_EXECUTABLE", "key-plugin-host");
  set("KEY_OFFICE_HOST_EXECUTABLE", "key-office-host");
  return used;
}

// ── Budgets (2–3× an Apple-silicon Mac; time budgets × KEY_PERF_SLACK) ─────────────────────────
// [metric, limit, "max" | "min", what]. Size-dependent ones scale with K (10k = 1).
const t = (ms) => Math.round(ms * SLACK);
const BUDGETS = [
  ["start.cold.interactiveMs", t(3000), "max", "fresh profile to Home interactive"],
  ["start.warm.interactiveMs", t(3000 + 400 * K), "max", "launch on the large library to Home interactive"],
  ["start.warm.footprintMiB", 900 + 150 * K, "max", "total footprint at idle Home after a warm start"],
  ["seed.recordsPerSec", 250 / SLACK, "min", "metadata sources created per second (store_create)"],
  ["seed.pdfImportPerSec", 10 / SLACK, "min", "PDFs imported per second (store_import_files)"],
  ["index.pagesPerSec", 15 / SLACK, "min", "PDF pages indexed per second (text in, keyword-searchable)"],
  ["index.vectorsPerSec", 40 / SLACK, "min", "passage vectors built per second on the vector lane, once it runs"],
  ["index.vectorsDoneMs", t(600_000 * K), "max", "from resuming indexing until no passage waits for its vector"],
  ["index.peakFootprintMiB", 2600 + 200 * K, "max", "peak total footprint while indexing"],
  ["index.peakHostRssMiB", 1600, "max", "peak RSS of any one host process while indexing"],
  ["index.avgCpuPct", 400, "max", "average CPU while indexing (% of one core, all processes)"],
  ["index.ui.maxFrameGapMs", 120, "max", "longest frame in the shell while indexing (p95 of probes)"],
  ["index.ui.listP95Ms", t(400), "max", "library page (store_sources) latency while indexing, p95"],
  ["index.ui.searchP95Ms", t(800), "max", "keyword search latency while indexing, p95"],
  ["library.openMs", t(1500 + 500 * K), "max", "open the library to first rows"],
  ["library.scroll.p95FrameMs", 50, "max", "library scroll p95 frame"],
  ["library.scroll.longTaskMs", 800, "max", "library scroll long tasks total"],
  ["library.sortMs", t(1200 + 400 * K), "max", "sort by year (column header)"],
  ["library.filterMs", t(1200 + 400 * K), "max", "kind filter chip"],
  ["library.searchAfterLastKeyMs", t(1000 + 300 * K), "max", "type-to-search, first hits after the last key"],
  ["library.store.sortP50Ms", t(250 * K + 150), "max", "store_sources sorted page, p50"],
  ["library.store.filterP50Ms", t(250 * K + 150), "max", "store_sources filtered (tag / kind / collection), p50"],
  ["search.keywordP50Ms", t(300 + 100 * K), "max", "store_search keyword, p50"],
  ["search.hybridP50Ms", t(900 + 200 * K), "max", "store_search hybrid, p50"],
  ["database.openMs", t(2000), "max", "open the database view to rows"],
  ["database.scroll.p95FrameMs", 50, "max", "database view scroll p95 frame"],
  ["database.windowP50Ms", t(200), "max", "store_database_window (100 rows) p50"],
  ["open.maxMs", t(2500), "max", "slowest open among source kinds"],
  ["pdf.openBigMs", t(3000), "max", "500-page PDF to first page"],
  ["pdf.scroll.p95FrameMs", 50, "max", "500-page PDF fast scroll p95 frame"],
  ["pdf.scroll.longTaskMs", 1500, "max", "500-page PDF fast scroll long tasks total"],
  ["pdf.zoom.settleMs", t(2000), "max", "zoom burst (5 in, 5 out) until canvases settle"],
  ["pdf.switchP50Ms", t(800), "max", "switching between open PDFs, p50"],
  ["pdf.memoryAfterCloseRatio", 1.15, "max", "footprint after a second open-and-close of the PDFs / after the first (warm-up: code and caches loaded on first use)"],
  ["sync.zotero.firstItemsPerSec", 40 / SLACK, "min", "first Zotero sync (plugin route), items per second"],
  ["sync.zotero.deltaMs", t(5000), "max", "Zotero sync of a 5 % change"],
  ["sync.zoteroWeb.firstItemsPerSec", 40 / SLACK, "min", "first Zotero sync (Web API route), items per second"],
  ["sync.zoteroWeb.deltaMs", t(5000), "max", "Zotero Web API sync of a 5 % change"],
  ["sync.zoteroWeb.noChangeMs", t(300), "max", "Zotero Web API sync with nothing changed (the timer's: one 304)"],
  ["sync.zoteroWeb.noChangeRequests", 1, "max", "requests of a Web API sync with nothing changed"],
  ["sync.zoteroWeb.writeBackMs", t(5000), "max", "Zotero Web API sync writing Key's edits back"],
  ["sync.bib.linkEntriesPerSec", 80 / SLACK, "min", ".bib link: entries per second"],
  ["sync.bib.fileChangeMs", t(4000), "max", ".bib sync after the file changed"],
  ["sync.bib.writeBackMs", t(4000), "max", ".bib sync writing Key's edits back"],
  ["sync.folder.linkFilesPerSec", 100 / SLACK, "min", "linked folder: files per second on link"],
  ["sync.folder.watchMs", t(5000), "max", "linked folder: a new file seen without a manual sync"],
  ["sync.folder.rescanMs", t(5000 * K), "max", "linked folder: full rescan after bulk changes"],
  ["lookup.perItemMs", t(150), "max", "bulk identify / lookup (OpenAlex fixtures), per item"],
  ["idle.cpuPct", 3, "max", "CPU at idle after everything (all processes)"],
  ["idle.rssGrowthPct", 15, "max", "footprint growth while idle: after the idle period vs the first settle after the flows"],
  ["idle.modelServersGoneMs", 240000, "max", "from the end of the flows' work until no search-model server is left (a minute unused for the bulk one, three for the shared one)"],
  ["refine.peakHelperFootprintMiB", 1300, "max", "the layout model's refinement helper, peak footprint"],
  ["refine.helperCpuPct", 450, "max", "the refinement helper's average CPU (% of one core; half the performance cores at most)"],
  ["refine.releaseMs", 60000, "max", "from stopping the refinement until no layout helper is left"],
  ["refine.memoryAfterStopRatio", 1.15, "max", "footprint after the refinement stopped / before it started"],
];

// ── Measuring helpers ────────────────────────────────────────────────────────────────────────
const pct = (xs, p) => {
  const v = xs.filter((x) => x != null).sort((a, b) => a - b);
  return v.length ? v[Math.min(v.length - 1, Math.floor(v.length * p))] : null;
};
const ms = async (f) => {
  const t0 = performance.now();
  const value = await f();
  return [Math.round(performance.now() - t0), value];
};

/** Resource sampler: footprint/RSS per process role and CPU per role, every `every` ms. */
function monitor(app, mainPid, every = 3000) {
  const samples = [];
  let running = true;
  let lastCpu = new Map(descendants(psTable(), mainPid).map((p) => [p.pid, p.cpuSec]));
  let lastAt = Date.now();
  const loop = (async () => {
    while (running) {
      await delay(every);
      try {
        const now = Date.now();
        const tree = descendants(psTable(), mainPid);
        const snap = await processes(app, mainPid);
        const wall = (now - lastAt) / 1000;
        const cpu = {};
        for (const p of tree) {
          const role = snap.processes.find((x) => x.pid === p.pid)?.role ?? "new";
          cpu[role] = (cpu[role] ?? 0) + ((p.cpuSec - (lastCpu.get(p.pid) ?? p.cpuSec)) / wall) * 100;
        }
        lastCpu = new Map(tree.map((p) => [p.pid, p.cpuSec]));
        lastAt = now;
        samples.push({ at: now, totalFootprintMiB: snap.totalFootprintMiB, totalRssMiB: snap.totalRssMiB, cpu, processes: snap.processes.map(({ role, rssMiB, footprintMiB }) => ({ role, rssMiB, footprintMiB })) });
      } catch {}
    }
  })();
  return async () => {
    running = false;
    await loop;
    const peak = {};
    const cpuSum = {};
    for (const s of samples) {
      for (const p of s.processes) {
        const e = (peak[p.role] ??= { rssMiB: 0, footprintMiB: 0 });
        e.rssMiB = Math.max(e.rssMiB, p.rssMiB);
        e.footprintMiB = Math.max(e.footprintMiB, p.footprintMiB ?? 0);
      }
      for (const [role, v] of Object.entries(s.cpu)) cpuSum[role] = (cpuSum[role] ?? 0) + v;
    }
    const avgCpu = Object.fromEntries(Object.entries(cpuSum).map(([k, v]) => [k, Math.round((v / Math.max(1, samples.length)) * 10) / 10]));
    return {
      samples: samples.length,
      peakTotalFootprintMiB: Math.max(0, ...samples.map((s) => s.totalFootprintMiB)),
      peakTotalRssMiB: Math.max(0, ...samples.map((s) => s.totalRssMiB)),
      avgCpuPct: Math.round(Object.values(avgCpu).reduce((a, b) => a + b, 0) * 10) / 10,
      avgCpuByRole: avgCpu,
      peakByRole: peak,
      timeline: samples.map((s) => ({ t: s.at - samples[0].at, footprintMiB: s.totalFootprintMiB, cpuPct: Math.round(Object.values(s.cpu).reduce((a, b) => a + b, 0)) })),
    };
  };
}

/** One UI latency probe in the shell: longest frame over 1 s, a library page, a keyword search. */
// store_sources answers at most this many sources per call (key-store's query cap).
const SOURCES_PAGE = 2000;

/** The sources with these ids, in pages store_sources answers in full. */
async function sourcesByIds(call, ids, extra = {}) {
  const items = [];
  for (let i = 0; i < ids.length; i += SOURCES_PAGE) {
    const chunk = ids.slice(i, i + SOURCES_PAGE);
    items.push(...((await call("store_sources", { ...extra, ids: chunk, limit: chunk.length }))?.items ?? []));
  }
  return { items };
}

async function uiProbe(shell, wsId) {
  return shell.evaluate(async (id) => {
    const frames = [];
    let last = performance.now();
    const end = last + 1000;
    while (performance.now() < end) {
      await new Promise(requestAnimationFrame);
      const now = performance.now();
      frames.push(now - last);
      last = now;
    }
    let t = performance.now();
    await window.key.invoke("store_sources", { offset: 0, limit: 100, sort: "title" }, id);
    const listMs = performance.now() - t;
    t = performance.now();
    await window.key.invoke("store_search", { text: "income policy", mode: "keyword", limit: 30, passagesPerSource: 1, scope: "all", filters: [] }, id);
    const searchMs = performance.now() - t;
    return { maxFrameMs: Math.round(Math.max(...frames)), listMs: Math.round(listMs), searchMs: Math.round(searchMs) };
  }, wsId);
}

/** Marks the largest scrollable element under `root` so scrollProbe can find it. */
async function markScroller(page, root) {
  return page.evaluate((root) => {
    document.querySelectorAll("[data-e2e-scroller]").forEach((e) => e.removeAttribute("data-e2e-scroller"));
    const scope = document.querySelector(root);
    if (!scope) return null;
    const all = [scope, ...scope.querySelectorAll("*")].filter((e) => e.scrollHeight > e.clientHeight + 200 && /(auto|scroll)/.test(getComputedStyle(e).overflowY) && e.checkVisibility?.() !== false);
    all.sort((a, b) => b.scrollHeight - a.scrollHeight);
    if (!all[0]) return null;
    all[0].setAttribute("data-e2e-scroller", "");
    return { scrollHeight: all[0].scrollHeight, className: String(all[0].className).slice(0, 80) };
  }, root);
}

/** --heap: the shell renderer's JS heap after a GC, its DOM and listener counts, the listeners on
 *  window and document, detached DOM nodes (a closed view something still holds) and its
 *  heaviest kinds of object (a heap snapshot summed by constructor). --heap-dir saves the
 *  snapshots for a closer look in DevTools. */
/** --memdump: Chromium's own memory dump (memory-infra), each process's allocators in MiB
 *  (v8, blink_gc, partition_alloc, malloc, skia, font_caches, …): where a renderer's footprint
 *  lives beyond its JS heap. */
async function memoryDump(cdp) {
  const events = [];
  const collect = (e) => events.push(...e.value);
  cdp.on("Tracing.dataCollected", collect);
  const done = new Promise((r) => cdp.once("Tracing.tracingComplete", r));
  try {
    await cdp.send("Tracing.start", { traceConfig: { includedCategories: ["disabled-by-default-memory-infra"], memoryDumpConfig: { triggers: [] } }, transferMode: "ReportEvents" });
    await cdp.send("Tracing.requestMemoryDump", { deterministic: true, levelOfDetail: "detailed" });
    await cdp.send("Tracing.end");
    await done;
  } finally {
    cdp.off("Tracing.dataCollected", collect);
  }
  const out = {};
  for (const e of events) {
    const dumps = e.ph === "v" && e.args?.dumps?.allocators;
    if (!dumps) continue;
    const size = (d) => parseInt(d?.attrs?.effective_size?.value ?? d?.attrs?.size?.value ?? "0", 16) / 1048576;
    const top = {};
    for (const [name, d] of Object.entries(dumps)) {
      const depth = name.split("/").length;
      if (depth > 2) continue;
      const mib = size(d);
      if (mib >= 0.5) top[name] = Math.round(mib * 10) / 10;
    }
    out[`pid ${e.pid}`] = top;
  }
  return out;
}

async function heapSummary(app, shell) {
  const cdp = await app.context().newCDPSession(shell);
  try {
    await cdp.send("HeapProfiler.enable");
    await cdp.send("HeapProfiler.collectGarbage");
    const usage = await cdp.send("Runtime.getHeapUsage");
    const counters = await cdp.send("Memory.getDOMCounters").catch(() => null);
    // Listeners on window and document by type (listeners that outlive their view pile up here).
    const globalListeners = {};
    for (const expr of ["window", "document", "document.body", "document.documentElement"]) {
      const { result: obj } = await cdp.send("Runtime.evaluate", { expression: expr });
      const { listeners } = await cdp.send("DOMDebugger.getEventListeners", { objectId: obj.objectId }).catch(() => ({ listeners: [] }));
      const by = {};
      for (const l of listeners) by[l.type] = (by[l.type] ?? 0) + 1;
      globalListeners[expr] = by;
    }
    const workers = await cdp.send("Target.getTargets").then((t) => t.targetInfos.filter((x) => /worker/.test(x.type)).map((x) => `${x.type}:${x.url.split("/").pop()}`)).catch(() => null);
    const dom = await shell.evaluate(() => ({ nodes: document.getElementsByTagName("*").length, listeners: null }));
    let chunks = "";
    const onChunk = (e) => (chunks += e.chunk);
    cdp.on("HeapProfiler.addHeapSnapshotChunk", onChunk);
    await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
    cdp.off("HeapProfiler.addHeapSnapshotChunk", onChunk);
    if (opt("--heap-dir", "")) await writeFile(path.join(opt("--heap-dir", ""), `shell-${Date.now()}.heapsnapshot`), chunks);
    const snap = JSON.parse(chunks);
    chunks = "";
    const f = snap.snapshot.meta.node_fields;
    const types = snap.snapshot.meta.node_types[0];
    const [iType, iName, iSize, iDetached] = [f.indexOf("type"), f.indexOf("name"), f.indexOf("self_size"), f.indexOf("detachedness")];
    const by = new Map();
    let detached = 0;
    for (let i = 0; i < snap.nodes.length; i += f.length) {
      const type = types[snap.nodes[i + iType]];
      if (type === "hidden" || type === "synthetic") continue;
      const name = type === "object" || type === "native" || type === "closure" ? snap.strings[snap.nodes[i + iName]] : `(${type})`;
      // DOM nodes no page shows that something still holds (a closed view's).
      if (type === "native" && (iDetached >= 0 ? snap.nodes[i + iDetached] === 2 : name.startsWith("Detached "))) detached++;
      const key = name.length > 60 ? name.slice(0, 60) : name;
      const e = by.get(key) ?? { count: 0, bytes: 0 };
      e.count++;
      e.bytes += snap.nodes[i + iSize];
      by.set(key, e);
    }
    const top = [...by.entries()].sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 25).map(([name, e]) => ({ name, count: e.count, kib: Math.round(e.bytes / 1024) }));
    const allocators = argv.includes("--memdump") ? await memoryDump(cdp) : undefined;
    return { counters, workers, globalListeners, allocators, usedMiB: Math.round((usage.usedSize / 1048576) * 10) / 10, totalMiB: Math.round((usage.totalSize / 1048576) * 10) / 10, domNodes: dom.nodes, detachedNodes: detached, top };
  } catch (e) {
    return { error: String(e?.message ?? e) };
  } finally {
    await cdp.detach().catch(() => {});
  }
}

async function closeAllTabs(shell) {
  const state = await shell.evaluate(() => window.key.tabs());
  for (const tab of state.tabs) await shell.evaluate((id) => window.key.tabAction("close", { tabId: id }), tab.id).catch(() => {});
  await shell.evaluate(() => window.key.tabAction("open-home")).catch(() => {});
  await delay(500);
}

// ── The run ─────────────────────────────────────────────────────────────────────────────────
(async () => {
  const hosts = pickHosts();
  const temp = await mkdtemp(path.join(tmpdir(), "key-e2e-large-"));
  const out = opt("--out", path.join(temp, "e2e-large-library.json"));
  const log = (s) => console.error(`[e2e ${((Date.now() - started) / 1000).toFixed(0)}s] ${s}`);
  const started = Date.now();
  const result = { suite: "e2e-large-library", date: new Date().toISOString(), size: SIZE, sources: N, quick: QUICK, only: ONLY, hosts, temp, flows: {}, stages: {}, errors: {}, notes: [] };
  const m = generate({ size: SIZE, quick: QUICK, log });
  result.fixtures = { key: m.key, dir: m.dir, plan: m.plan, generateMs: m.generateMs };
  log(`fixtures ready: ${m.dir}`);

  // Working copies the run changes; the OpenAlex fixture folder starts empty (seeded sources
  // never reach OpenAlex; the lookup flow fills it).
  const work = path.join(temp, "files");
  await mkdir(work, { recursive: true });
  const openalex = path.join(temp, "openalex");
  await mkdir(openalex);
  const zoteroLibrary = JSON.parse(readFileSync(path.join(m.dir, m.zotero.file), "utf8"));
  const zotero = await startMockZotero({ library: zoteroLibrary });
  const web = await startMockZoteroWeb({ library: zoteroLibrary });
  const env = { KEY_OPENALEX_FIXTURES: openalex, KEY_ZOTERO_PORT: String(zotero.port) };
  const flow = async (name, f) => {
    if (ONLY && !ONLY.has(name)) return log(`– ${name} (skipped)`);
    log(`▶ ${name}`);
    const t0 = Date.now();
    try {
      result.flows[name] = { ...(await f()), wallMs: Date.now() - t0 };
    } catch (e) {
      result.errors[name] = String(e?.stack ?? e).split("\n").slice(0, 4).join(" | ");
      result.flows[name] = { ...(result.flows[name] ?? {}), error: String(e?.message ?? e), wallMs: Date.now() - t0 };
      log(`✗ ${name}: ${e?.message ?? e}`);
    }
  };
  let app;
  try {
    // 1. Cold start on an empty profile.
    await flow("coldStart", async () => {
      const runs = [];
      for (let i = 0; i < RUNS; i++) {
        const dir = path.join(temp, `cold-${i}`);
        const launched = await launch({ profile: path.join(dir, "profile"), workspaces: path.join(dir, "ws"), env });
        // The first window shows the fresh profile's first workspace (created while it loaded).
        const tabs = await launched.shell.evaluate(() => window.key.tabs()).catch(() => null);
        if (!tabs?.workspaceId) result.notes.push("coldStart: the first window has no workspace");
        runs.push(launched.timings);
        await close(launched.app);
      }
      return { interactiveMs: pct(runs.map((r) => r.interactiveMs), 0.5), firstPaintMs: pct(runs.map((r) => r.firstPaintMs), 0.5), runs: runs.map(({ rendererScripts, ...r }) => r) };
    });

    // 2. The large library, seeded through Key's own commands.
    const main = { profile: path.join(temp, "main/profile"), workspaces: path.join(temp, "main/ws"), env };
    let launched = await launch(main);
    app = launched.app;
    let { shell, mainPid } = launched;
    const [ws] = await shell.evaluate(() => window.key.workspaces());
    const call = (command, args = {}) => shell.evaluate(({ command, args, id }) => window.key.invoke(command, args, id), { command, args, id: ws.id });
    let seeded;
    await flow("seed", async () => {
      const stop = monitor(app, mainPid, 5000);
      seeded = await seedLibrary(shell, ws.id, m, { log });
      const resources = await stop();
      const tm = seeded.timings;
      const pdfCount = m.pdfs.length + m.bigPdfs.length + m.scans.length;
      return {
        timings: tm,
        errors: seeded.errors,
        recordsPerSec: Math.round((m.records.length / Math.max(1, tm.records)) * 1000),
        pdfImportPerSec: Math.round((pdfCount / Math.max(1, tm.pdfImport)) * 1000 * 10) / 10,
        counts: { records: m.records.length, duplicates: m.duplicates.length, lookupTargets: m.lookupTargets.length, snapshots: m.snapshots.length, videos: m.videos.length, notes: m.notes.length, canvases: m.canvases.length, pdfs: pdfCount, collections: m.collections, tags: m.tags, dbRows: m.dbRows },
        resources: { peakTotalFootprintMiB: resources.peakTotalFootprintMiB, avgCpuPct: resources.avgCpuPct, peakByRole: resources.peakByRole },
      };
    });
    const status = await call("store_status");
    result.flows.seed.libraryCounts = status.counts;

    // 3. Full-text indexing: resume and measure until the queue is empty.
    await flow("indexing", async () => {
      const pages = [...m.pdfs, ...m.bigPdfs, ...m.scans].reduce((s, x) => s + x.pages, 0);
      const before = await processes(app, mainPid);
      const stop = monitor(app, mainPid, 3000);
      const t0 = Date.now();
      const vectorsBefore = (await call("store_status"))?.vectors ?? 0;
      await call("store_index_control", { action: "resume" });
      const probes = [];
      const pdfIds = (seeded?.pdfSources ?? []).map((x) => x?.id).filter(Boolean);
      // Pages per imported PDF (the import keeps the fixture order: articles, big ones, scans).
      const pagesOf = new Map((seeded?.pdfSources ?? []).map((x, i) => [x?.id, [...m.pdfs, ...m.bigPdfs, ...m.scans][i]?.pages ?? 0]));
      const finished = (items) => items.filter((x) => /^(ready|no_text|failed|missing)$/.test(String(x.indexStatus)));
      let s;
      let left = null;
      let quietSince = null;
      for (;;) {
        probes.push(await uiProbe(shell, ws.id).catch(() => null));
        const samples = s?.vectorSamples ?? [];
        s = await call("store_status");
        s.vectorSamples = [...samples, { t: Date.now() - t0, vectors: s?.vectors ?? 0, pending: s?.activity?.vectorsPending ?? null }];
        // The imported PDFs themselves: done once none is waiting or being read.
        const items = (await sourcesByIds(call, pdfIds, { scope: "all" }))?.items ?? [];
        left = items.filter((x) => /index|pend|queue|process/i.test(String(x.indexStatus ?? ""))).length;
        const pending = left;
        if (!pending) quietSince ??= Date.now();
        else quietSince = null;
        if (quietSince && Date.now() - quietSince > 4000) break;
        if (Date.now() - t0 > INDEX_TIMEOUT_MS) {
          result.notes.push(`indexing did not finish within ${INDEX_TIMEOUT_MS / 60000} min`);
          break;
        }
        await delay(2000);
      }
      const indexMs = (quietSince ?? Date.now()) - t0;
      const finalItems = (await sourcesByIds(call, pdfIds, { scope: "all" }))?.items ?? [];
      // The vector lane after the text: until no passage waits for its vector (the search
      // model on this profile; without it nothing is built and the rate stays unmeasured).
      const vectorsAtText = s?.vectors ?? 0;
      let vectorsStartedAt = null;
      let vectorsDoneAt = null;
      let vectorsPending = s?.activity?.vectorsPending ?? null;
      let vectorsNow = vectorsAtText;
      const vectorTimeline = [];
      for (;;) {
        probes.push(await uiProbe(shell, ws.id).catch(() => null));
        const st = await call("store_status").catch(() => null);
        vectorsNow = st?.vectors ?? vectorsNow;
        vectorsPending = st?.activity?.vectorsPending ?? vectorsPending;
        vectorTimeline.push({ t: Date.now() - t0, vectors: vectorsNow, pending: vectorsPending });
        if (!vectorsPending) { vectorsDoneAt = Date.now(); break; }
        if (st?.model?.state && st.model.state !== "ready" && st.model.state !== "loading") { result.notes.push(`indexing: search model ${st.model.state}; ${vectorsPending} passages without vectors`); break; }
        if (Date.now() - t0 > INDEX_TIMEOUT_MS) { result.notes.push(`indexing: ${vectorsPending} passages still waited for vectors after ${INDEX_TIMEOUT_MS / 60000} min`); break; }
        await delay(2000);
      }
      // When vectors started to grow (from the samples during the text phase too).
      const grew = [...(s?.vectorSamples ?? []), ...vectorTimeline].find((x) => x.vectors > vectorsBefore);
      vectorsStartedAt = grew ? t0 + grew.t : null;
      const vectorsBuilt = vectorsNow - vectorsBefore;
      const done = finished(finalItems);
      const pagesDone = done.reduce((sum, x) => sum + (pagesOf.get(x.id) ?? 0), 0);
      const resources = await stop();
      const p = probes.filter(Boolean);
      const hostPeak = Math.max(0, ...Object.entries(resources.peakByRole).filter(([r]) => r.startsWith("native:")).map(([, v]) => v.rssMiB));
      return {
        indexMs,
        pages,
        pdfs: pdfIds.length,
        pdfsDone: done.length,
        pagesDone,
        finished: !left,
        // Pages of the PDFs that finished, per second of the phase.
        pagesPerSec: Math.round((pagesDone / Math.max(1, indexMs)) * 1000 * 10) / 10,
        finalCounts: s?.counts,
        pdfsLeft: left,
        pdfStatuses: finalItems.reduce((o, x) => ((o[x.indexStatus ?? "none"] = (o[x.indexStatus ?? "none"] ?? 0) + 1), o), {}),
        // Which PDFs finished first: the order the indexer took them in.
        doneTitles: done.slice(0, 12).map((x) => x.title),
        vectors: vectorsNow,
        vectorsAtText,
        vectorsBuilt,
        vectorsPending,
        // Vectors per second while the lane ran (first new vector until none waits), and the
        // time from resuming until no passage waits.
        vectorsPerSec: vectorsBuilt > 0 && vectorsDoneAt && vectorsStartedAt ? Math.round((vectorsBuilt / Math.max(1, vectorsDoneAt - vectorsStartedAt)) * 1000 * 10) / 10 : null,
        vectorsDoneMs: vectorsDoneAt && vectorsBuilt > 0 ? vectorsDoneAt - t0 : null,
        vectorTimeline: vectorTimeline.filter((_, i) => i % 5 === 0),
        model: s?.model ?? null,
        peakFootprintMiB: resources.peakTotalFootprintMiB,
        peakHostRssMiB: hostPeak,
        avgCpuPct: resources.avgCpuPct,
        avgCpuByRole: resources.avgCpuByRole,
        peakByRole: resources.peakByRole,
        footprintBeforeMiB: before.totalFootprintMiB,
        timeline: resources.timeline,
        ui: { probes: p.length, maxFrameGapMs: pct(p.map((x) => x.maxFrameMs), 0.95), listP95Ms: pct(p.map((x) => x.listMs), 0.95), searchP95Ms: pct(p.map((x) => x.searchMs), 0.95), listP50Ms: pct(p.map((x) => x.listMs), 0.5), searchP50Ms: pct(p.map((x) => x.searchMs), 0.5) },
      };
    });
    await close(app);

    // 4. Warm start on the large library, the person at the Mac from here on (see the header).
    const present = { ...main, env: { ...main.env, KEY_SCHEDULER_SIGNALS: "off" } };
    await flow("warmStart", async () => {
      const runs = [];
      for (let i = 0; i < RUNS; i++) {
        launched = await launch(present);
        runs.push(launched.timings);
        if (i < RUNS - 1) await close(launched.app);
      }
      ({ app, shell, mainPid } = launched);
      await delay(8000);
      const idle = await processes(app, mainPid);
      result.stages.warmIdleHome = idle;
      return { interactiveMs: pct(runs.map((r) => r.interactiveMs), 0.5), firstPaintMs: pct(runs.map((r) => r.firstPaintMs), 0.5), mainMarks: runs[0].mainMarks, footprintMiB: idle.totalFootprintMiB, rssMiB: idle.totalRssMiB };
    });
    const baseline = await processes(app, mainPid);
    result.stages.beforeFlows = baseline;
    if (flag("--heap")) result.heapBefore = await heapSummary(app, shell);

    // 5. Library list at size: open, scroll, sort, filter, type-to-search; the store calls behind them.
    await flow("library", async () => {
      const r = {};
      await shell.evaluate(() => window.key.tabAction("open-home"));
      let t0 = Date.now();
      await shell.evaluate((id) => window.key.tabAction("open-content", { section: "sources", workspaceId: id }), ws.id);
      r.openMs = await until(shell, () => document.querySelectorAll(".kx-row").length > 5, null, t0);
      await delay(1000);
      r.scroll = await scrollProbe(shell, ".kx-list", { steps: 240, stepPx: 600 });
      await shell.evaluate(() => (document.querySelector(".kx-list").scrollTop = 0));
      const firstRow = () => shell.evaluate(() => `${document.querySelectorAll(".kx-row").length}|${document.querySelector(".kx-row")?.textContent ?? ""}`);
      // UI steps: one failing (a control renamed or covered) is noted, the rest still run.
      const step = async (name, f) => {
        try {
          await f();
        } catch (e) {
          result.notes.push(`library ${name}: ${String(e.message ?? e).split("\n")[0].slice(0, 160)}`);
        }
      };
      // Sort by year: the table's Year header.
      await step("sort", async () => {
      const before = await firstRow();
      // The toolbar's Sort menu (the default List layout has no column headers).
      await shell.locator('.kx-library-main button[aria-label="Sort"]').first().click({ timeout: 5000 });
      const field = shell.locator('.kx-sort-popover select[aria-label="Sort field 1"]').first();
      await field.waitFor({ timeout: 5000 });
      t0 = Date.now();
      await field.selectOption("year", { timeout: 5000 });
      r.sortMs = await until(shell, (b) => `${document.querySelectorAll(".kx-row").length}|${document.querySelector(".kx-row")?.textContent ?? ""}` !== b, before, t0, 30000).catch(() => null);
      await shell.keyboard.press("Escape");
      });
      await step("filter", async () => {
      // Filter: the Video kind chip, then off again.
      const chip = shell.locator(".kx-library-main button.kui-chip", { hasText: /^Video/ }).first();
      if (await chip.count()) {
        const b2 = await firstRow();
        t0 = Date.now();
        await chip.click({ timeout: 5000 });
        r.filterMs = await until(shell, (b) => `${document.querySelectorAll(".kx-row").length}|${document.querySelector(".kx-row")?.textContent ?? ""}` !== b, b2, t0, 30000).catch(() => null);
        await chip.click({ timeout: 5000 });
        await delay(800);
      } else result.notes.push("library: no Video kind chip to filter with");
      });
      await step("type-to-search", async () => {
      // Type to search, as bench-electron does.
      const input = shell.locator(".kx-library-main .kx-search-input").first();
      await input.click({ timeout: 5000 });
      await input.fill("");
      t0 = Date.now();
      await shell.keyboard.type("moraine", { delay: 30 });
      r.typeToSearchMs = await until(shell, () => document.querySelectorAll("[data-hit]").length > 0, null, t0, 30000).catch(() => null);
      r.searchAfterLastKeyMs = r.typeToSearchMs == null ? null : r.typeToSearchMs - 6 * 30;
      await input.fill("");
      await shell.keyboard.press("Escape");
      });
      // The store behind it, five runs each.
      const runs = async (args, n = 5) => {
        const xs = [];
        for (let i = 0; i < n; i++) xs.push((await ms(() => call("store_sources", args)))[0]);
        return pct(xs, 0.5);
      };
      const tag = "income 2";
      const sorts = [await runs({ sort: "year", descending: true, limit: 100 }), await runs({ sort: "creator", limit: 100 }), await runs({ sorts: [{ field: "container" }, { field: "year", descending: true }], limit: 100 })];
      const filters = [await runs({ tag, limit: 100 }), await runs({ kind: "video", limit: 100 }), await runs({ collectionId: seeded?.collectionIds?.[0], limit: 100 }), await runs({ yearFrom: 2000, yearTo: 2010, limit: 100 })];
      r.store = { sortP50Ms: Math.max(...sorts), filterP50Ms: Math.max(...filters), sorts, filters, pageDeepMs: await runs({ offset: Math.floor(N * 0.9), limit: 100 }), facetsMs: (await ms(() => call("store_facets", {})))[0], tagIndexMs: (await ms(() => call("store_tag_index", {})))[0] };
      return r;
    });

    // 6. Search: keyword and hybrid.
    await flow("search", async () => {
      const queries = ["income inequality", "moraine glacier", "klbdoc5p1", "randomised trial outcome", "coastal fisheries policy"];
      const run = async (mode) => {
        const xs = [];
        const hits = [];
        for (const q of queries) {
          const [took, res] = await ms(() => call("store_search", { text: q, mode, limit: 60, passagesPerSource: 3, scope: "all", filters: [] }));
          xs.push(took);
          hits.push(Array.isArray(res) ? res.length : (res?.hits?.length ?? res?.results?.length ?? null));
        }
        return { p50: pct(xs, 0.5), max: Math.max(...xs), all: xs, hits };
      };
      const keyword = await run("keyword");
      const hybrid = await run("hybrid").catch((e) => ({ error: String(e) }));
      const s = await call("store_status");
      if (!s.vectors) result.notes.push("search: no vectors (the embedding model is not on this profile), so hybrid ran without its semantic half");
      return { keywordP50Ms: keyword.p50, hybridP50Ms: hybrid.p50 ?? null, keyword, hybrid, vectors: s.vectors ?? 0 };
    });

    // 7. The database view at many rows.
    await flow("database", async () => {
      const db = seeded?.databases?.papers;
      if (!db) throw Error("no database was seeded");
      const t0 = Date.now();
      await shell.evaluate(({ id, db }) => window.key.tabAction("open-content", { section: "record", workspaceId: id, record: { id: db } }), { id: ws.id, db });
      const openMs = await until(shell, () => document.querySelectorAll("section.key-user-database .kx-db-cell, section.key-user-database .key-db-row-open").length > 10, null, t0, 60000);
      await delay(800);
      const scroller = await markScroller(shell, "section.key-user-database");
      // Whether indexing was running while the view scrolled (imported PDFs still waiting).
      const pdfIds = (seeded?.pdfSources ?? []).map((x) => x?.id).filter(Boolean);
      const indexing = async () => ((await sourcesByIds(call, pdfIds, { scope: "all" }).catch(() => null))?.items ?? []).filter((x) => /index|pend|queue|process/i.test(String(x.indexStatus ?? ""))).length;
      const pdfsIndexingBefore = await indexing();
      // The library-wide changes the page heard while it scrolled (indexing's, lookups').
      await shell.evaluate(() => {
        window.__e2eHeard = {};
        window.__e2eOffs = ["library-changed", "library-sources-changed", "database-changed"].map((name) => window.key.on(name, () => { window.__e2eHeard[name] = (window.__e2eHeard[name] ?? 0) + 1; }));
      });
      const scroll = scroller ? await scrollProbe(shell, "[data-e2e-scroller]", { steps: 200, stepPx: 500 }) : { error: "no scroller" };
      scroll.eventsHeard = await shell.evaluate(() => { for (const off of window.__e2eOffs ?? []) off?.(); return window.__e2eHeard; });
      const pdfsIndexingAfter = await indexing();
      const xs = [];
      for (const offset of [0, Math.floor(m.dbRows.papers / 2), m.dbRows.papers - 100]) xs.push((await ms(() => call("store_database_window", { databaseId: db, view: {}, offset, limit: 100 })))[0]);
      const sorted = (await ms(() => call("store_database_window", { databaseId: db, view: { sorts: [{ column: "year", descending: true }] }, offset: 0, limit: 100 }).catch((e) => ({ error: String(e) }))))[0];
      await closeAllTabs(shell);
      return { openMs, scroller, scroll, pdfsIndexing: { before: pdfsIndexingBefore, after: pdfsIndexingAfter, load: require("node:os").loadavg()[0] }, windowP50Ms: pct(xs, 0.5), windowMs: xs, sortedWindowMs: sorted, rows: m.dbRows };
    });

    // 8. Opening a source of each kind.
    await flow("openKinds", async () => {
      const page = async (args) => (await call("store_sources", { limit: 1, ...args }))?.items?.[0];
      const sourcePage = async (s) => {
        const t0 = Date.now();
        await shell.evaluate(({ id, s }) => window.key.tabAction("open-source-page", { workspaceId: id, sourceId: s.id, title: s.title, read: false }), { id: ws.id, s });
        return until(shell, () => [...document.querySelectorAll(".kx-source-page .kx-source-page-title")].some((e) => e.checkVisibility()), null, t0, 30000);
      };
      const opened = {};
      const tryOpen = async (name, f) => {
        try {
          opened[name] = await f();
        } catch (e) {
          opened[name] = null;
          result.notes.push(`open ${name}: ${String(e.message ?? e).slice(0, 160)}`);
        }
        await closeAllTabs(shell);
      };
      for (const [name, args] of [
        ["article", { kind: "reference", itemType: "article" }],
        ["book", { kind: "reference", itemType: "book" }],
        ["chapter", { kind: "reference", itemType: "chapter" }],
        ["dataset", { kind: "reference", itemType: "dataset" }],
        ["software", { kind: "reference", itemType: "software" }],
        ["video", { kind: "video" }],
      ])
        await tryOpen(name, async () => {
          const s = await page(args);
          if (!s) throw Error(`no ${name} source`);
          return sourcePage(s);
        });
      await tryOpen("webSnapshot", async () => {
        const id = (seeded?.snapshotIds ?? []).find((x) => typeof x === "string");
        const s = id && (await call("store_source", { id }));
        if (!s) throw Error("no saved web page");
        return sourcePage(s);
      });
      await tryOpen("note", async () => {
        const id = seeded.noteIds.find((x) => typeof x === "string");
        const t0 = Date.now();
        await shell.evaluate(({ w, id }) => window.key.tabAction("open-content", { section: "note", workspaceId: w, noteId: id, title: "Note" }), { w: ws.id, id });
        return until(shell, () => [...document.querySelectorAll(".ProseMirror")].some((e) => e.checkVisibility()), null, t0, 30000);
      });
      await tryOpen("canvas", async () => {
        const id = seeded.canvasIds.find((x) => typeof x === "string");
        const t0 = Date.now();
        await shell.evaluate(({ w, id }) => window.key.tabAction("open-content", { section: "canvas", workspaceId: w, canvasId: id, title: "Canvas" }), { w: ws.id, id });
        return until(shell, () => [...document.querySelectorAll(".kx-canvas")].some((e) => e.checkVisibility()), null, t0, 30000);
      });
      // Word and PowerPoint files from the linked folder (linked in the sync flow; here from the cache copy).
      const docx = m.linked.files.find((f) => f.endsWith(".docx"));
      const pptx = m.linked.files.find((f) => f.endsWith(".pptx"));
      for (const [name, file, probe] of [["docx", docx, "__keyDocx"], ["pptx", pptx, "__keyDeck"]])
        if (file)
          await tryOpen(name, async () => {
            const target = path.join(work, "open", path.basename(file));
            await mkdir(path.dirname(target), { recursive: true });
            await cp(path.join(m.dir, m.linked.dir, file), target);
            const before = await shell.evaluate((k) => Object.keys(window[k] ?? {}).length, probe);
            const t0 = Date.now();
            await shell.evaluate(({ p, w }) => window.key.tabAction("open-document", { path: p, workspaceId: w }), { p: target, w: ws.id });
            return until(shell, ({ k, n }) => Object.keys(window[k] ?? {}).length > n, { k: probe, n: before }, t0, 45000);
          });
      const times = Object.values(opened).filter((x) => x != null);
      return { maxMs: times.length ? Math.max(...times) : null, ...opened };
    });

    // 9. The PDF reader: a 500-page PDF, zoom bursts, switching between open PDFs, memory back after closing.
    await flow("pdf", async () => {
      const r = {};
      // store_import_files answers {id, hash, title}, the title from the file name.
      const pdfSources = (seeded?.pdfSources ?? []).filter((s) => s && s.id && (s.fileHash ?? s.hash)).map((s) => ({ ...s, fileHash: s.fileHash ?? s.hash }));
      const big = pdfSources.find((s) => /book[ -]500p|monograph of 500/.test(s.title ?? ""));
      const bySource = async (s) => {
        const t0 = Date.now();
        await shell.evaluate(({ w, s }) => window.key.tabAction("open-source-page", { workspaceId: w, sourceId: s.id, title: s.title, read: true, pdf: { documentHash: s.fileHash, documentId: s.fileHash, title: s.title, workspaceId: w } }), { w: ws.id, s });
        return pdfReady(app, s.fileHash, t0);
      };
      await closeAllTabs(shell);
      await delay(3000);
      const before = await processes(app, mainPid);
      r.footprintBeforeMiB = before.totalFootprintMiB;
      if (!big) throw Error(`the 500-page PDF was not imported (${pdfSources.length} PDF sources)`);
      const reader = await bySource(big);
      r.openBigMs = reader.ms;
      await delay(1500);
      r.scroll = await scrollProbe(reader.page, ".pdfjs-scroll", { steps: 300, stepPx: 1500 });
      // Zoom bursts: five in, five out, as fast as clicks go; then until every visible canvas has drawn.
      // The reader's chrome hides while scrolling, so the buttons are pressed from the page.
      // Five zoom-ins and five zoom-outs 50 ms apart; settled once no long task or frame over
      // 50 ms has come for 500 ms (pages re-rendered at each scale).
      if (await reader.page.locator('button[aria-label="Zoom in"]').count()) {
        r.zoom = await reader.page.evaluate(async () => {
          const long = [];
          const obs = new PerformanceObserver((list) => long.push(...list.getEntries().map((e) => e.duration)));
          try {
            obs.observe({ type: "longtask", buffered: false });
          } catch {}
          const t0 = performance.now();
          for (const label of [...Array(5).fill("Zoom in"), ...Array(5).fill("Zoom out")]) {
            document.querySelector(`button[aria-label="${label}"]`)?.click();
            await new Promise((r) => setTimeout(r, 50));
          }
          let quietSince = performance.now();
          let last = performance.now();
          let maxFrame = 0;
          const seen = () => long.length;
          let n = seen();
          while (performance.now() - quietSince < 500 && performance.now() - t0 < 20000) {
            await new Promise(requestAnimationFrame);
            const now = performance.now();
            maxFrame = Math.max(maxFrame, now - last);
            if (now - last > 50 || seen() !== n) quietSince = now;
            n = seen();
            last = now;
          }
          obs.disconnect();
          return { settleMs: Math.round(quietSince - t0), maxFrameMs: Math.round(maxFrame), longTasks: long.length, longTaskMs: Math.round(long.reduce((a, b) => a + b, 0)) };
        });
        r.zoom.after = await scrollProbe(reader.page, ".pdfjs-scroll", { steps: 60, stepPx: 600 });
      } else result.notes.push("pdf: no Zoom in button in the reader");
      // Switch between 8 open PDFs.
      const others = pdfSources.filter((s) => s !== big && !/^scan/.test(s.title ?? "")).slice(0, 7);
      for (const s of others) await bySource(s).catch(() => null);
      r.footprintOpenMiB = (await processes(app, mainPid)).totalFootprintMiB;
      const state = await shell.evaluate(() => window.key.tabs());
      const switches = [];
      for (let round = 0; round < 3; round++)
        for (const tab of state.tabs) {
          if (tab.id === (await shell.evaluate(() => window.key.tabs())).activeTabId) continue;
          const t0 = Date.now();
          await shell.evaluate((id) => window.key.tabAction("activate", { tabId: id }), tab.id);
          switches.push(await until(shell, (id) => document.querySelector(`[data-tab-id="${id}"][aria-selected="true"]`), tab.id, t0, 5000).catch(() => null));
        }
      r.switchP50Ms = pct(switches, 0.5);
      r.switchP95Ms = pct(switches, 0.95);
      r.stageOpen = await processes(app, mainPid);
      await closeAllTabs(shell);
      await delay(8000);
      // The warm-up's basis without a layout helper still finishing (closed PDFs' runs of the
      // model are put off, so this is short): what stays is what the cycle loaded for good.
      const settleStart = Date.now();
      while (Date.now() - settleStart < 60_000 && (await processes(app, mainPid, { footprint: false })).processes.some((p) => /layout-helper/.test(p.role))) await delay(1000);
      r.helpersGoneAfterCloseMs = Date.now() - settleStart;
      const after = await processes(app, mainPid);
      r.footprintAfterFirstMiB = after.totalFootprintMiB;
      r.memoryAfterFirstCloseRatio = Math.round((after.totalFootprintMiB / before.totalFootprintMiB) * 100) / 100;
      result.stages.pdfsOpen = r.stageOpen;
      delete r.stageOpen;
      result.stages.afterPdfClose = after;
      // The same again: the first cycle loads the reader's code and caches for good (the shell
      // renderer's malloc, V8 and Blink heaps grow once), so the budget compares the second
      // close with the first. Memory that keeps growing per cycle is what it catches.
      const again = await bySource(big);
      await delay(1000);
      await scrollProbe(again.page, ".pdfjs-scroll", { steps: 60, stepPx: 1500 });
      for (const s of others) await bySource(s).catch(() => null);
      for (const tab of (await shell.evaluate(() => window.key.tabs())).tabs) await shell.evaluate((id) => window.key.tabAction("activate", { tabId: id }), tab.id);
      await closeAllTabs(shell);
      await delay(8000);
      // Main and the shell let go of the cycle's garbage at their own pace: the lowest of a
      // few readings, so a collection that has not run yet is not counted as kept.
      let second = await processes(app, mainPid);
      for (let i = 0; i < 4; i++) {
        await delay(3000);
        const again = await processes(app, mainPid);
        if (again.totalFootprintMiB < second.totalFootprintMiB) second = again;
      }
      result.stages.afterPdfClose2 = second;
      r.footprintAfterMiB = second.totalFootprintMiB;
      r.memoryAfterCloseRatio = Math.round((second.totalFootprintMiB / after.totalFootprintMiB) * 100) / 100;
      r.memoryAfterCloseVsStartRatio = Math.round((second.totalFootprintMiB / before.totalFootprintMiB) * 100) / 100;
      return r;
    });

    // 10. Sync: Zotero (plugin route), the .bib file both ways, a linked folder changing.
    await flow("syncZotero", async () => {
      const r = {};
      await call("store_zotero_plugin_configure", { token: zotero.token, port: zotero.port, libraryID: 1, options: {} });
      const before = (await call("store_sources", { limit: 0 })).total;
      let [took, outcome] = await ms(() => call("store_zotero_plugin_sync", { force: true }));
      r.firstMs = took;
      r.first = outcome?.report ?? outcome;
      const added = (await call("store_sources", { limit: 0 })).total - before;
      r.added = added;
      r.firstItemsPerSec = Math.round((m.zotero.items / Math.max(1, took)) * 1000);
      // A 5 % change: edits, new items, deletions.
      const items = zoteroLibrary.items;
      const n = Math.max(5, Math.round(items.length * 0.05));
      for (let i = 0; i < n; i++) zotero.edit(items[(i * 17) % items.length].key, (x) => (x.fields.title = `${x.fields.title} (edited)`));
      for (let i = 0; i < Math.ceil(n / 3); i++) zotero.put({ key: `ZNEW${String(i).padStart(4, "0")}`, itemType: "journalArticle", fields: { title: `New Zotero paper ${i}` }, collections: [] });
      for (let i = 0; i < Math.ceil(n / 5); i++) zotero.erase(items[items.length - 1 - i].key);
      [took, outcome] = await ms(() => call("store_zotero_plugin_sync", { force: true }));
      r.deltaMs = took;
      r.delta = outcome?.report ?? outcome;
      [took] = await ms(() => call("store_zotero_plugin_sync", { force: true }));
      r.noChangeMs = took;
      return r;
    });

    // The Zotero Web API route (zotero.org, mock-zotero-web.cjs) in a workspace of its own, so
    // its first sync is a real first import: the whole library, a 5 % change, a sync with
    // nothing changed (one request answered 304) and Key's edits written back.
    await flow("syncZoteroWeb", async () => {
      const r = {};
      const folder = path.join(temp, "zotero-web-ws");
      await mkdir(folder, { recursive: true });
      const opening = app.waitForEvent("window", (w) => w.url().includes("launcher.html"));
      await shell.evaluate(() => window.key.launcher("show"));
      const launcher = await opening;
      const added = await launcher.evaluate((p) => window.key.launcher("add-folder", { path: p, open: false }), folder);
      await launcher.close().catch(() => {});
      const target = (await shell.evaluate(() => window.key.workspaces())).find((w) => w.id === added?.id || w.name === "zotero-web-ws");
      if (!target) throw Error("the Web API workspace was not added");
      const wcall = (command, args = {}) => shell.evaluate(({ command, args, id }) => window.key.invoke(command, args, id), { command, args, id: target.id });
      // Main tells hosts the key from Key's secret store; the test tells this host directly
      // (again before each sync, in case main told it the profile's empty key meanwhile).
      const key = () => wcall("store_zotero_web_key", { apiKey: web.apiKey });
      await key();
      const probe = await wcall("store_zotero_web_probe", { baseUrl: web.base });
      if (probe?.connection !== "ok") throw Error(`probe: ${JSON.stringify(probe)}`);
      await wcall("store_zotero_web_configure", { baseUrl: web.base, userID: probe.userID, username: probe.username, library: probe.libraries[0], writeBack: true });
      const sync = async (force) => {
        await key();
        const at = web.mark();
        const [took, outcome] = await ms(() => wcall("store_zotero_plugin_sync", { force }));
        if (outcome?.connection && outcome.connection !== "ok") throw Error(`sync: ${outcome.connection} ${outcome.message ?? ""}`);
        return { took, report: outcome?.report ?? null, ran: !!outcome?.ran, requests: web.since(at) };
      };
      const count = async () => (await wcall("store_sources", { limit: 0 })).total;
      let s = await sync(true);
      r.firstMs = s.took;
      r.first = s.report;
      r.firstRequests = s.requests;
      r.added = await count();
      r.firstItemsPerSec = Math.round((m.zotero.items / Math.max(1, s.took)) * 1000);
      // A 5 % change in Zotero: edits, new items, deletions.
      const items = zoteroLibrary.items;
      const n = Math.max(5, Math.round(items.length * 0.05));
      for (let i = 0; i < n; i++) web.edit(items[(i * 17) % items.length].key, (x) => (x.title = `${x.title} (edited on zotero.org)`));
      for (let i = 0; i < Math.ceil(n / 3); i++) web.put({ key: `ZWNEW${String(i).padStart(3, "0")}`, itemType: "journalArticle", fields: { title: `New Zotero Web paper ${i}` }, collections: [] });
      for (let i = 0; i < Math.ceil(n / 5); i++) web.erase(items[items.length - 1 - i].key);
      r.change = { edited: n, added: Math.ceil(n / 3), deleted: Math.ceil(n / 5) };
      s = await sync(true);
      r.deltaMs = s.took;
      r.delta = s.report;
      r.deltaRequests = s.requests;
      r.afterDelta = await count();
      // Nothing changed: the app's timer asks (not forced) and gets one 304.
      s = await sync(false);
      r.noChangeMs = s.took;
      r.noChangeRequests = Object.values(s.requests).reduce((a, b) => a + b, 0);
      r.noChangeRequestKinds = s.requests;
      if (s.requests["items.304"] !== 1 || r.noChangeRequests !== 1) result.notes.push(`syncZoteroWeb: the no-change sync made ${JSON.stringify(s.requests)}, not one 304`);
      // Forced ("Sync now"): one 304 too, then the merge over the mirror.
      s = await sync(true);
      r.noChangeForcedMs = s.took;
      r.noChangeForcedRequests = s.requests;
      // Key's edits go back: titles of a few synced items, written with If-Unmodified-Since-Version.
      const picked = ((await wcall("store_sources", { sort: "title", limit: 200 })).items ?? []).filter((x) => x.originKey && !x.trashedAt).slice(0, 10);
      for (const x of picked) await wcall("store_update", { id: x.id, patch: { title: `${x.title} (edited in Key)` }, byHand: true });
      s = await sync(true);
      r.writeBackMs = s.took;
      r.writeBack = s.report;
      r.writeBackRequests = s.requests;
      r.writeBackEdited = picked.length;
      r.writtenToZotero = picked.filter((x) => String(web.item(x.originKey)?.data.title ?? "").endsWith("(edited in Key)")).length;
      // Zotero now holds Key's writes as newer versions: the next sync reads them back once.
      s = await sync(true);
      r.afterWriteBackMs = s.took;
      r.afterWriteBackRequests = s.requests;
      r.rejectedWrites = Object.fromEntries(Object.entries(web.counts).filter(([k]) => /^write\.[45]/.test(k)));
      // Ten more timer syncs with nothing changed: their time, and the hosts' memory after.
      const hostsMiB = async () => (await processes(app, mainPid)).processes.filter((p) => /host/.test(p.role)).reduce((a, p) => a + (p.footprintMiB ?? p.rssMiB), 0);
      const hostsBefore = await hostsMiB();
      const quiet = [];
      for (let i = 0; i < 10; i++) quiet.push((await sync(false)).took);
      r.noChangeP50Ms = pct(quiet, 0.5);
      r.hostsFootprintMiB = { before: Math.round(hostsBefore), after: Math.round(await hostsMiB()) };
      return r;
    });

    await flow("syncBib", async () => {
      const r = {};
      const file = path.join(work, "library.bib");
      await cp(path.join(m.dir, m.bib.file), file);
      let [took, link] = await ms(() => call("store_bib_link", { path: file, collectionId: null }));
      r.linkMs = took;
      r.linkReport = link?.report ?? null;
      r.linkEntriesPerSec = Math.round((m.bib.keys.length / Math.max(1, took)) * 1000);
      const id = link?.id;
      // The file changes elsewhere: 5 % of titles edited, 100 entries appended.
      let text = await readFile(file, "utf8");
      let edited = 0;
      text = text.replace(/title = \{([^}]*)\}/g, (all, title) => (edited++ % 20 === 0 ? `title = {${title} revised}` : all));
      for (let i = 0; i < 100; i++) text += `@article{klbnew${i},\n  title = {Appended entry ${i}},\n  author = {Appended, A.},\n  year = {2026}\n}\n\n`;
      await writeFile(file, text);
      [took, link] = await ms(() => call("store_bib_sync", { id, force: true }));
      r.fileChangeMs = took;
      r.fileChangeReport = link?.links?.[0]?.report ?? null;
      // Key's edits go back to the file.
      const latest = (await call("store_sources", { sort: "added", descending: true, limit: 50 })).items ?? [];
      for (const s of latest) await call("store_update", { id: s.id, patch: { title: `${s.title} (edited in Key)` }, byHand: true });
      [took, link] = await ms(() => call("store_bib_sync", { id, force: true }));
      r.writeBackMs = took;
      r.writeBackReport = link?.links?.[0]?.report ?? null;
      r.writtenToFile = (await readFile(file, "utf8")).split("(edited in Key)").length - 1;
      return r;
    });

    await flow("syncFolder", async () => {
      const r = {};
      const dir = path.join(work, "linked");
      await cp(path.join(m.dir, m.linked.dir), dir, { recursive: true });
      let [took, folder] = await ms(() => call("store_linked_link", { path: dir }));
      r.linkMs = took;
      r.files = m.linked.files.length;
      r.linkFilesPerSec = Math.round((m.linked.files.length / Math.max(1, took)) * 1000);
      // A new file, found by the folder watcher with no manual sync.
      const probe = "projects/watch-probe.md";
      let t0 = Date.now();
      await writeFile(path.join(dir, probe), "# Watch probe\n\nklbwatch\n");
      r.watchMs = await (async () => {
        for (;;) {
          const found = await call("store_linked_file_at", { folderId: folder.id, path: probe }).catch(() => null);
          if (found) return Date.now() - t0;
          if (Date.now() - t0 > 30000) return null;
          await delay(100);
        }
      })();
      if (r.watchMs == null) result.notes.push("folder: the watcher did not report a new file within 30 s");
      // Bulk changes: 10 % edited, 5 % added, 2 % deleted; then a full rescan.
      const files = m.linked.files.filter((f) => /\.(md|txt)$/.test(f));
      const nEdit = Math.round(files.length * 0.1);
      for (let i = 0; i < nEdit; i++) await appendFile(path.join(dir, files[(i * 13) % files.length]), `\nEdited klbedit${i}\n`);
      for (let i = 0; i < Math.round(files.length * 0.05); i++) await writeFile(path.join(dir, `projects/added-${i}.md`), `# Added ${i}\n\nklbadded${i}\n`);
      for (let i = 0; i < Math.round(files.length * 0.02); i++) await unlink(path.join(dir, files[files.length - 1 - i])).catch(() => {});
      t0 = Date.now();
      // Watcher catching up with the bulk change (last added file seen), then the full rescan.
      const last = `projects/added-${Math.round(files.length * 0.05) - 1}.md`;
      for (;;) {
        if (await call("store_linked_file_at", { folderId: folder.id, path: last }).catch(() => null)) break;
        if (Date.now() - t0 > 60000) break;
        await delay(200);
      }
      r.watchBulkMs = Date.now() - t0;
      [took, folder] = await ms(() => call("store_linked_sync", { id: folder.id }));
      r.rescanMs = took;
      r.rescanReport = folder;
      return r;
    });

    // 11. Bulk identify / lookup against OpenAlex fixtures.
    await flow("lookup", async () => {
      await cp(path.join(m.dir, m.openalex.file), path.join(openalex, "works-batch.json"));
      const ids = (seeded?.lookupIds ?? []).filter((x) => typeof x === "string");
      const stop = monitor(app, mainPid, 3000);
      const t0 = Date.now();
      for (let i = 0; i < ids.length; i += 50) await call("store_enrich", { ids: ids.slice(i, i + 50) }).catch((e) => result.notes.push(`lookup: ${String(e).slice(0, 120)}`));
      const callMs = Date.now() - t0;
      // Until every target is looked up (or 5 min).
      let done = 0;
      for (;;) {
        const page = await sourcesByIds(call, ids);
        done = (page.items ?? []).filter((s) => /^(done|not_found|failed|error)$/.test(String(s.enrichStatus))).length;
        if (done >= ids.length || Date.now() - t0 > (QUICK ? 180000 : 600000)) break;
        await delay(1000);
      }
      const totalMs = Date.now() - t0;
      const sample = (await call("store_sources", { ids: ids.slice(0, 3), limit: 3 })).items?.map((s) => ({ title: s.title, enrichStatus: s.enrichStatus, year: s.year }));
      const resources = await stop();
      if (done < ids.length) result.notes.push(`lookup: ${done} of ${ids.length} looked up when the wait ended`);
      return { items: ids.length, callMs, totalMs, done, perItemMs: done ? Math.round(totalMs / done) : null, sample, avgCpuPct: resources.avgCpuPct, peakTotalFootprintMiB: resources.peakTotalFootprintMiB };
    });

    // 12. Idle afterwards: everything closed, CPU and memory settle.
    await flow("idle", async () => {
      await closeAllTabs(shell);
      // Indexing left from the flows is not idle: wait until no imported PDF waits for its
      // first (fast) reading. The layout model's refinement is held (the person is at the Mac).
      const pdfIds = (seeded?.pdfSources ?? []).map((x) => x?.id).filter(Boolean);
      const waitStart = Date.now();
      let pdfsLeft = null;
      // Background metadata lookups of the seeded sources are work too, not idle: wait until
      // their queue is empty as well (in the same time limit).
      let lookupsLeft = null;
      // And the vector lane: passages waiting for vectors are work too.
      let vectorsLeft = null;
      // And the background identification of older PDFs (`backfill.identify`). The lookups it
      // queues (`backfill.lookup`) go behind every other one at a polite pace (one every 4 s, so
      // for hours at 50k): they are noted, not waited for.
      let backfillLeft = null;
      let backfillLookupsLeft = null;
      for (;;) {
        const items = (await sourcesByIds(call, pdfIds, { scope: "all" }).catch(() => null))?.items ?? [];
        pdfsLeft = items.filter((x) => /index|pend|queue|process/i.test(String(x.indexStatus ?? ""))).length;
        const status = await call("store_status").catch(() => null);
        lookupsLeft = typeof status?.enrichment === "number" ? status.enrichment : null;
        vectorsLeft = status?.model?.state === "ready" ? status?.activity?.vectorsPending ?? 0 : 0;
        backfillLeft = status?.backfill?.identify ?? 0;
        backfillLookupsLeft = status?.backfill?.lookup ?? 0;
        if ((!pdfsLeft && !lookupsLeft && !vectorsLeft && !backfillLeft) || Date.now() - waitStart > (QUICK ? 3 : 15) * 60_000) break;
        await delay(2000);
      }
      const waitedForIndexMs = Date.now() - waitStart;
      if (pdfsLeft) result.notes.push(`idle: ${pdfsLeft} PDFs still waited for indexing when the idle stage began`);
      if (lookupsLeft) result.notes.push(`idle: ${lookupsLeft} sources still waited for a metadata lookup when the idle stage began`);
      if (vectorsLeft) result.notes.push(`idle: ${vectorsLeft} passages still waited for vectors when the idle stage began`);
      if (backfillLeft) result.notes.push(`idle: ${backfillLeft} older PDFs still waited for background identification when the idle stage began`);
      if (backfillLookupsLeft) result.notes.push(`idle: ${backfillLookupsLeft} background lookups (one every 4 s) still waited when the idle stage began`);
      // The search model's servers stop on their own once unused (key-embed: the bulk server a
      // minute after its last batch, the shared search server three minutes after the last query
      // or batch from any host). Idle means after that: wait for them, and measure how long.
      const modelStart = Date.now();
      let modelServers = [];
      for (;;) {
        modelServers = (await processes(app, mainPid)).processes.filter((p) => /llama-server/.test(p.role));
        if (!modelServers.length || Date.now() - modelStart > 300_000) break;
        await delay(3000);
      }
      const modelServersGoneMs = modelServers.length ? null : Date.now() - modelStart;
      if (modelServers.length) result.notes.push(`idle: ${modelServers.length} search-model servers still ran 5 min into the idle stage`);
      // Growth while idle is measured from here, the first settle after the flows: closing the
      // flows' views does not give back code and caches loaded on their first use (the shell
      // renderer levels off at about 176–186 MiB after its first open and close, the GPU process at
      // about 97 MiB: a second open-and-close cycle of the PDFs adds nothing, see
      // pdf.memoryAfterCloseRatio). The comparison with the start of the flows is kept beside it
      // (footprintVsBeforeFlowsPct, per role) for a look, without a budget.
      const settled = await processes(app, mainPid);
      result.stages.idleSettled = settled;
      log(`idling ${IDLE_MS / 1000}s`);
      await delay(IDLE_MS);
      const cpu = await cpuOver(app, mainPid, QUICK ? 15000 : 30000);
      if (flag("--heap")) result.heapAfter = await heapSummary(app, shell);
      if (process.env.E2E_HOLD_MS) { log("holding for a look"); await delay(Number(process.env.E2E_HOLD_MS)); }
      const after = await processes(app, mainPid);
      result.stages.afterIdle = after;
      const growth = Math.round(((after.totalFootprintMiB - settled.totalFootprintMiB) / settled.totalFootprintMiB) * 1000) / 10;
      const vsBeforeFlows = Math.round(((after.totalFootprintMiB - baseline.totalFootprintMiB) / baseline.totalFootprintMiB) * 1000) / 10;
      const perRole = after.processes.map((p) => {
        const b = baseline.processes.find((x) => x.role === p.role);
        const s = settled.processes.find((x) => x.role === p.role);
        return { role: p.role, beforeFlowsMiB: b?.footprintMiB ?? null, settledMiB: s?.footprintMiB ?? null, afterMiB: p.footprintMiB };
      });
      let afterPressure;
      if (flag("--pressure-probe")) {
        // Experiment: what a critical memory-pressure signal would give back in the shell.
        const cdp = await app.context().newCDPSession(shell);
        await cdp.send("Memory.simulatePressureNotification", { level: "critical" }).catch((e) => result.notes.push(`pressure: ${e.message}`));
        await cdp.detach().catch(() => {});
        await delay(5000);
        afterPressure = (await processes(app, mainPid)).processes.map((p) => ({ role: p.role, footprintMiB: p.footprintMiB }));
      }
      return { waitedForIndexMs, pdfsLeft, lookupsLeft, vectorsLeft, backfillLeft, backfillLookupsLeft, modelServersGoneMs, afterPressure, cpuPct: cpu.totalPct, cpuBy: cpu.processes, footprintBeforeFlowsMiB: baseline.totalFootprintMiB, footprintSettledMiB: settled.totalFootprintMiB, footprintAfterMiB: after.totalFootprintMiB, rssGrowthPct: growth, footprintVsBeforeFlowsPct: vsBeforeFlows, perRole };
    });
    await close(app);
    app = null;

    // 13. The layout model's idle refinement on its own: relaunched with it on after 20 s (the
    // person still at the Mac, so the ledger does not widen anything else), measured for a
    // while, then stopped (pausing indexing ends its helper at once, as the person coming back
    // does); its memory must be back within a minute.
    await flow("refine", async () => {
      ({ app, shell, mainPid } = await launch({ ...present, env: { ...present.env, KEY_LAYOUT_REFINE: "always", KEY_LAYOUT_REFINE_AFTER_MS: "20000" } }));
      const [rws] = await shell.evaluate(() => window.key.workspaces());
      const rcall = (command, args = {}) => shell.evaluate(({ command, args, id }) => window.key.invoke(command, args, id), { command, args, id: rws.id });
      // Settled before the lane may start (20 s after launch), so `before` has no helper.
      await delay(12000);
      const before = await processes(app, mainPid);
      const helpers = (snap) => snap.processes.filter((p) => /layout-helper/.test(p.role));
      const stop = monitor(app, mainPid, 2000);
      const t0 = Date.now();
      let firstHelperMs = null;
      while (Date.now() - t0 < REFINE_MS) {
        await delay(2000);
        if (firstHelperMs == null && helpers(await processes(app, mainPid, { footprint: false })).length) firstHelperMs = Date.now() - t0;
      }
      const resources = await stop();
      const helperRoles = Object.keys(resources.peakByRole).filter((role) => /layout-helper/.test(role));
      const peakHelperFootprintMiB = Math.max(0, ...helperRoles.map((role) => resources.peakByRole[role].footprintMiB));
      const helperCpuPct = Math.round(helperRoles.reduce((sum, role) => sum + (resources.avgCpuByRole[role] ?? 0), 0) * 10) / 10;
      const cores = require("node:os").cpus().length;
      // Stop it and wait for every layout helper to end.
      const stopped = Date.now();
      await rcall("store_index_control", { action: "pause" });
      let releaseMs = null;
      while (Date.now() - stopped < 90_000) {
        if (!helpers(await processes(app, mainPid, { footprint: false })).length) {
          releaseMs = Date.now() - stopped;
          break;
        }
        await delay(500);
      }
      await delay(3000);
      const after = await processes(app, mainPid);
      result.stages.refineBefore = before;
      result.stages.afterRefineStop = after;
      await rcall("store_index_control", { action: "resume" }).catch(() => {});
      if (firstHelperMs == null) result.notes.push("refine: no layout helper started (the model not downloaded, or nothing left to refine)");
      return {
        firstHelperMs,
        peakHelperFootprintMiB: firstHelperMs == null ? null : peakHelperFootprintMiB,
        helperCpuPct: firstHelperMs == null ? null : helperCpuPct,
        helperCpuShareOfMacPct: firstHelperMs == null ? null : Math.round((helperCpuPct / cores) * 10) / 10,
        avgCpuPct: resources.avgCpuPct,
        releaseMs,
        footprintBeforeMiB: before.totalFootprintMiB,
        footprintAfterMiB: after.totalFootprintMiB,
        memoryAfterStopRatio: Math.round((after.totalFootprintMiB / before.totalFootprintMiB) * 100) / 100,
        timeline: resources.timeline,
      };
    });
    if (app) await close(app);
    app = null;
  } finally {
    if (app) await close(app);
    await zotero.close().catch(() => {});
    await web.close().catch(() => {});
  }

  // Budgets.
  const get = (key) => key.split(".").reduce((o, k) => (o == null ? o : o[k]), {
    start: { cold: result.flows.coldStart, warm: result.flows.warmStart },
    seed: result.flows.seed,
    index: result.flows.indexing,
    library: result.flows.library,
    search: result.flows.search,
    database: result.flows.database,
    open: result.flows.openKinds,
    pdf: result.flows.pdf,
    sync: { zotero: result.flows.syncZotero, zoteroWeb: result.flows.syncZoteroWeb, bib: result.flows.syncBib, folder: result.flows.syncFolder },
    lookup: result.flows.lookup,
    idle: result.flows.idle,
    refine: result.flows.refine,
  });
  result.budgets = BUDGETS.map(([metric, limit, kind, what]) => {
    const value = get(metric);
    const pass = value == null ? null : kind === "max" ? value <= limit : value >= limit;
    return { metric, value: value ?? null, limit, kind, pass, what };
  });
  result.summary = { pass: result.budgets.filter((b) => b.pass === true).length, fail: result.budgets.filter((b) => b.pass === false).length, missing: result.budgets.filter((b) => b.pass === null).length, wallMs: Date.now() - started };
  await mkdir(path.dirname(path.resolve(out)), { recursive: true });
  await writeFile(out, JSON.stringify(result, null, 2));
  console.log(table(result));
  console.log(`\nJSON: ${path.resolve(out)}`);
  if (!flag("--keep")) await rm(path.join(temp, "main"), { recursive: true, force: true }).catch(() => {});
  if (flag("--strict") && result.summary.fail) process.exit(1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

function table(r) {
  const lines = [];
  const row = (k, v) => lines.push(`${String(k).padEnd(34)} ${v}`);
  lines.push(`Key large-library e2e — ${r.sources.toLocaleString()} sources (${r.size}${r.quick ? ", quick" : ""}) ${r.date}`);
  lines.push(`hosts: ${Object.values(r.hosts).map((h) => (h.includes("/") ? path.relative(REPO, h) : h)).join(", ")}`);
  lines.push("— budgets —");
  lines.push(`${"metric".padEnd(34)} ${"value".padStart(10)} ${"limit".padStart(10)}  result`);
  for (const b of r.budgets) lines.push(`${b.metric.padEnd(34)} ${String(b.value ?? "—").padStart(10)} ${`${b.kind === "max" ? "≤" : "≥"}${b.limit}`.padStart(10)}  ${b.pass == null ? "n/a" : b.pass ? "pass" : "FAIL"}`);
  lines.push("— memory (MiB footprint / RSS) —");
  for (const [name, s] of Object.entries(r.stages)) {
    row(name, `${s.totalFootprintMiB} / ${s.totalRssMiB}`);
    for (const p of s.processes) row(`   ${p.role}`, `${p.footprintMiB} / ${p.rssMiB}`);
  }
  const ix = r.flows.indexing;
  if (ix && !ix.error) {
    lines.push("— indexing —");
    row("PDFs / pages done", `${ix.pdfsDone} of ${ix.pdfs} PDFs, ${ix.pagesDone} of ${ix.pages} pages in ${ix.indexMs} ms (${ix.pagesPerSec} pages/s)${ix.finished ? "" : ", not finished"}`);
    row("vectors", `${ix.vectorsBuilt ?? "—"} built, ${ix.vectorsPerSec ?? "—"}/s while the lane ran, all done ${ix.vectorsDoneMs ?? "—"} ms after resuming${ix.vectorsPending ? `, ${ix.vectorsPending} still waiting` : ""}`);
    row("avg CPU by role", Object.entries(ix.avgCpuByRole).map(([k, v]) => `${k} ${v}%`).join(", "));
    row("peak by role (RSS MiB)", Object.entries(ix.peakByRole).map(([k, v]) => `${k} ${v.rssMiB}`).join(", "));
  }
  lines.push("— errors and notes —");
  for (const [k, v] of Object.entries(r.errors)) row(`error ${k}`, v);
  for (const n of r.notes) row("note", n);
  lines.push(`${r.summary.pass} pass, ${r.summary.fail} fail, ${r.summary.missing} not measured; ${Math.round(r.summary.wallMs / 1000)} s`);
  return lines.join("\n");
}
