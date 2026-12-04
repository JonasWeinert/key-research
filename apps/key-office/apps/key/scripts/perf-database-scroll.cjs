// The database view's scroll at size, on its own: a "Papers" database of --rows rows with a
// two-way relation to "People" and a formula column (as the large-library suite seeds it),
// opened in a table and scrolled 200 steps of 500 px. Prints frame times; --profile also
// prints the renderer's hottest functions during the scroll (CDP CPU profile).
//
//   node scripts/perf-database-scroll.cjs [--rows 3000] [--step 500] [--profile] [--trace file.cjs] [--hosts dir]
//
// Budget: p95 frame ≤ 50 ms (the suite's), aiming at 60 fps.
const { mkdtemp, rm } = require("node:fs/promises");
const { existsSync } = require("node:fs");
const path = require("node:path");
const { tmpdir } = require("node:os");
const { launch, close, until, scrollProbe, delay } = require("./perf-lib.cjs");

const argv = process.argv.slice(2);
const opt = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const ROWS = Number(opt("--rows", 3000));
const PEOPLE = 600;
const REPO = path.resolve(__dirname, "../../../../..");

function pickHosts() {
  const dir = opt("--hosts", path.join(REPO, "target/backend/release"));
  for (const [env, name] of [["KEY_HOST_EXECUTABLE", "key-desktop-host"], ["KEY_KERNEL_EXECUTABLE", "key-kernel-host"], ["KEY_PLUGIN_HOST_EXECUTABLE", "key-plugin-host"]]) {
    const file = path.join(dir, name);
    if (!process.env[env] && existsSync(file)) process.env[env] = file;
  }
}

(async () => {
  pickHosts();
  const temp = await mkdtemp(path.join(tmpdir(), "key-db-scroll-"));
  const { app, shell } = await launch({ profile: path.join(temp, "profile"), workspaces: path.join(temp, "ws") });
  try {
    const [ws] = await shell.evaluate(() => window.key.workspaces());
    const call = (command, args = {}) => shell.evaluate(({ command, args, id }) => window.key.invoke(command, args, id), { command, args, id: ws.id });
    // Time spent in store_database_apply alone (the seed also opens each database per batch),
    // timed in the page. The batch is handed to the page first and the answer stays there:
    // moving 1,000 ops between this script and the page over CDP is no part of the app's cost
    // (it was about 130 ms a batch, a third of what was timed). `handoverMs` is that part.
    let applyMs = 0;
    let handoverMs = 0;
    const apply = async (databaseId, ops) => {
      for (let i = 0; i < ops.length; i += 1000) {
        const opened = await call("store_database_open", { databaseId });
        const handed = Date.now();
        await shell.evaluate((batch) => { window.__e2eOps = batch; }, ops.slice(i, i + 1000));
        handoverMs += Date.now() - handed;
        applyMs += await shell.evaluate(async ({ databaseId, revision, id }) => {
          const started = performance.now();
          await window.key.invoke("store_database_apply", { databaseId, baseRevision: revision, ops: window.__e2eOps }, id);
          window.__e2eOps = undefined;
          return performance.now() - started;
        }, { databaseId, revision: opened.revision, id: ws.id });
      }
    };
    const rank = (i) => `${i.toString(36).padStart(6, "0")}V`;
    const t0 = Date.now();
    const people = (await call("store_database_create", { title: "People" })).id;
    const papers = (await call("store_database_create", { title: "Papers" })).id;
    await apply(people, Array.from({ length: PEOPLE }, (_, i) => ({ type: "addRow", rowId: `p${i}`, rank: rank(i), cells: { title: `Person ${i}` } })));
    await apply(papers, [
      { type: "addColumn", column: { id: "authors", name: "Authors", type: "relation", config: { targetDatabase: people, kinds: ["record"], twoWay: true, reverseName: "Papers" } } },
      { type: "addColumn", column: { id: "year", name: "Year", type: "number", config: {} } },
      { type: "addColumn", column: { id: "read", name: "Read", type: "checkbox", config: {} } },
      { type: "addColumn", column: { id: "score", name: "Score", type: "formula", config: { formula: "{Year} - 1900" } } },
      ...Array.from({ length: ROWS }, (_, i) => ({
        type: "addRow",
        rowId: `r${i}`,
        rank: rank(i),
        cells: { title: `Paper ${i}`, year: 1980 + (i % 45), read: i % 3 === 0, authors: [{ kind: "record", id: people, anchor: `row:p${i % PEOPLE}` }, { kind: "record", id: people, anchor: `row:p${(i * 13) % PEOPLE}` }] },
      })),
    ]);
    console.error(`seeded ${ROWS} rows in ${Date.now() - t0} ms (apply ${Math.round(applyMs)} ms; handing the ops to the page ${handoverMs} ms)`);
    const opened = Date.now();
    await shell.evaluate(({ id, db }) => window.key.tabAction("open-content", { section: "record", workspaceId: id, record: { id: db } }), { id: ws.id, db: papers });
    const openMs = await until(shell, () => document.querySelectorAll("section.key-user-database .kx-db-cell").length > 10, null, opened, 60000);
    await delay(800);
    await shell.evaluate(() => {
      const scope = document.querySelector("section.key-user-database");
      const all = [...scope.querySelectorAll("*")].filter((e) => e.scrollHeight > e.clientHeight + 200 && /(auto|scroll)/.test(getComputedStyle(e).overflowY));
      all.sort((a, b) => b.scrollHeight - a.scrollHeight);
      all[0].setAttribute("data-e2e-scroller", "");
    });
    const shape = await shell.evaluate(() => {
      const rows = [...document.querySelectorAll("section.key-user-database .kx-table-row")];
      const row = rows[3];
      const per = {};
      for (const cell of row?.querySelectorAll(":scope > .kx-db-cell") ?? []) per[cell.dataset.column] = cell.querySelectorAll("*").length + 1;
      return { rows: rows.length, nodesPerRow: row ? row.querySelectorAll("*").length + 1 : 0, perCell: per, documentNodes: document.querySelectorAll("*").length };
    });
    console.error(JSON.stringify(shape));
    let cdp;
    if (argv.includes("--profile")) {
      cdp = await app.context().newCDPSession(shell);
      await cdp.send("Profiler.enable");
      await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
      await cdp.send("Profiler.start");
    }
    // The window's own frame pace with nothing changing (hidden test windows run slower than 60 Hz).
    const idle = await shell.evaluate(async () => {
      const frames = [];
      let last = performance.now();
      for (let i = 0; i < 60; i++) {
        await new Promise(requestAnimationFrame);
        const now = performance.now();
        frames.push(now - last);
        last = now;
      }
      frames.sort((a, b) => a - b);
      return { p50FrameMs: Math.round(frames[30] * 10) / 10, p95FrameMs: Math.round(frames[57] * 10) / 10 };
    });
    if (opt("--trace")) await require(path.resolve(opt("--trace")))(app, shell, scrollProbe);
    const metricsCdp = await app.context().newCDPSession(shell);
    await metricsCdp.send("Performance.enable");
    const metrics = async () => Object.fromEntries((await metricsCdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
    const before = await metrics();
    const scroll = await scrollProbe(shell, "[data-e2e-scroller]", { steps: 200, stepPx: Number(opt("--step", 500)) });
    const after = await metrics();
    // Where the forward scroll's time went (ms): script, style, layout, and the counts.
    scroll.costMs = Object.fromEntries(["ScriptDuration", "RecalcStyleDuration", "LayoutDuration", "TaskDuration"].map((k) => [k, Math.round((after[k] - before[k]) * 1000)]));
    scroll.counts = Object.fromEntries(["RecalcStyleCount", "LayoutCount", "Nodes", "JSEventListeners"].map((k) => [k, Math.round(after[k] - (k === "Nodes" || k === "JSEventListeners" ? 0 : before[k]))]));
    const reverse = await scrollProbe(shell, "[data-e2e-scroller]", { steps: 100, stepPx: -1000 });
    console.log(JSON.stringify({ rows: ROWS, openMs, idle, scroll, reverse }, null, 1));
    if (cdp) {
      const { profile } = await cdp.send("Profiler.stop");
      const self = new Map();
      const byId = new Map(profile.nodes.map((n) => [n.id, n]));
      const dt = profile.timeDeltas;
      profile.samples.forEach((id, i) => {
        const n = byId.get(id);
        const f = n.callFrame;
        const key = `${f.functionName || "(anon)"} ${path.basename(f.url || "")}:${f.lineNumber + 1}`;
        self.set(key, (self.get(key) ?? 0) + (dt[i] ?? 0) / 1000);
      });
      const top = [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40);
      for (const [k, v] of top) console.log(`${v.toFixed(1).padStart(8)} ms  ${k}`);
    }
  } finally {
    await close(app);
    await rm(temp, { recursive: true, force: true }).catch(() => {});
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
