// Measures the Q11 risk items of the hidden sandboxed renderer (plugins.md §3.3): memory per
// renderer and per pooled plugin, cold and warm start, time to a plugin's first tree, and the
// cost of the one-renderer-per-plugin fallback. Plugins are copies of the Reading Time example
// (React, the reconciler and a mounted surface each). Prints a table and writes JSON to
// KEY_MEASURE_OUT when set.
//   node scripts/plugin-runtime/build-harness.mjs && node scripts/plugin-runtime/measure.cjs
const { electron } = require("../lib/launch.cjs");
const { cpSync, mkdtempSync, readFileSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");

const app = path.resolve(__dirname, "../..");
// K1's kernel decides every plugin call when its host is built (build-harness.mjs builds it).
const kernelHost = process.env.KEY_HARNESS_KERNEL ?? path.resolve(app, "../../../../target/debug/key-kernel-host");
const kernelEnv = require("node:fs").existsSync(kernelHost) ? { KEY_HARNESS_KERNEL: kernelHost } : {};
if (!kernelEnv.KEY_HARNESS_KERNEL) console.warn("No key-kernel-host built: plugin calls are decided by the interim kernel.");
const example = path.resolve(app, "../../../../plugins/examples/reading-time");
const RUNS = Number(process.env.KEY_MEASURE_RUNS) || 3;

/** Eight copies of the example under their own ids. */
function copies(count) {
  const root = mkdtempSync(path.join(tmpdir(), "key-plugin-measure-"));
  const manifest = JSON.parse(readFileSync(path.join(example, "manifest.json"), "utf8"));
  return Array.from({ length: count }, (_, i) => {
    const dir = path.join(root, `p${i + 1}`);
    cpSync(path.join(example, "dist"), path.join(dir, "dist"), { recursive: true });
    const id = `com.example.measure${i + 1}`;
    writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ ...manifest, id, contributes: { ...manifest.contributes, actions: [], menus: [] } }));
    return dir;
  });
}

async function run(onePerPlugin, plugins) {
  const electronApp = await electron.launch({
    args: [path.join(app, "out/plugin-harness-main/main.cjs")],
    env: { ...process.env, ...kernelEnv, KEY_HARNESS_PLUGINS: plugins.join(":"), KEY_HARNESS_TIER: "directory", KEY_HARNESS_WINDOW: "0", KEY_HARNESS_POOL: JSON.stringify({ onePerPlugin }) },
  });
  try {
    await electronApp.evaluate(() => new Promise((r) => setTimeout(r, 1500))); // let the app settle
    return await electronApp.evaluate(async ({ app }) => {
      const { host } = globalThis.__harness;
      const settle = (ms) => new Promise((r) => setTimeout(r, ms));
      const pids = () => new Set([...host.sandboxes].map((s) => s.pid()).filter(Boolean));
      const memory = () => {
        const mine = pids();
        const metrics = app.getAppMetrics().filter((m) => mine.has(m.pid));
        // macOS reports KB; workingSetSize is resident (shared framework pages included); `private` is the phys_footprint Activity Monitor shows.
        return { renderers: metrics.length, residentMb: metrics.reduce((s, m) => s + m.memory.workingSetSize, 0) / 1024, privateMb: [...mine].reduce((s, pid) => s + (globalThis.__harness.footprintMb(pid) ?? NaN), 0) };
      };
      const firstTree = (id, n) => new Promise((resolve) => {
        const started = performance.now();
        const sink = { alive: () => true, send: (m) => { if (m.t === "patch") resolve(performance.now() - started); } };
        void host.runtime.mount(`measure/${n}`, id, "ReadingTime", { workspaceId: "harness", item: { id: "src-long" } }, sink);
      });
      const ids = host.runtime.pluginIds();
      const out = { activateMs: [], firstTreeMs: [], memory: [] };
      for (const [i, id] of ids.entries()) {
        const started = performance.now();
        await host.runtime.activate(id);
        out.activateMs.push(performance.now() - started);
        if (i === 0) out.bridgedMs = [...host.sandboxes][0].bridgedAfterMs;
        out.firstTreeMs.push(await firstTree(id, i));
        await settle(800);
        out.memory.push(memory());
      }
      return out;
    });
  } finally {
    await electronApp.close();
  }
}

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const fmt = (n, d = 0) => n.toFixed(d);

(async () => {
  const plugins = copies(8);
  const pooled = [], solo = [];
  for (let i = 0; i < RUNS; i++) {
    pooled.push(await run(false, plugins));
    solo.push(await run(true, plugins));
  }
  const pick = (runs, f) => median(runs.map(f));
  const result = {
    runs: RUNS,
    coldRendererBridgeMs: pick(pooled, (r) => r.bridgedMs),
    coldActivateMs: pick(pooled, (r) => r.activateMs[0]),
    warmActivateMs: pick(pooled, (r) => median(r.activateMs.slice(1))),
    firstTreeMs: pick(pooled, (r) => median(r.firstTreeMs)),
    pooled: {
      oneRendererOnePluginMb: pick(pooled, (r) => r.memory[0].residentMb),
      oneRendererEightPluginsMb: pick(pooled, (r) => r.memory[7].residentMb),
      perExtraPluginMb: pick(pooled, (r) => (r.memory[7].residentMb - r.memory[0].residentMb) / 7),
      perExtraPluginFootprintMb: pick(pooled, (r) => (r.memory[7].privateMb - r.memory[0].privateMb) / 7),
      privateOnePluginMb: pick(pooled, (r) => r.memory[0].privateMb),
      privateEightPluginsMb: pick(pooled, (r) => r.memory[7].privateMb),
      renderers: pooled[0].memory[7].renderers,
    },
    onePerPlugin: {
      eightRenderersMb: pick(solo, (r) => r.memory[7].residentMb),
      perRendererMb: pick(solo, (r) => r.memory[7].residentMb / r.memory[7].renderers),
      privateEightMb: pick(solo, (r) => r.memory[7].privateMb),
      coldActivateMs: pick(solo, (r) => median(r.activateMs)),
      renderers: solo[0].memory[7].renderers,
    },
  };
  if (process.env.KEY_MEASURE_OUT) writeFileSync(process.env.KEY_MEASURE_OUT, JSON.stringify({ result, pooled, solo }, null, 2));
  console.log(`runs: ${RUNS} (median)`);
  console.log(`cold renderer to bridge: ${fmt(result.coldRendererBridgeMs)} ms`);
  console.log(`first plugin (cold renderer + worker + bundle + ready): ${fmt(result.coldActivateMs)} ms`);
  console.log(`further plugin in a warm renderer: ${fmt(result.warmActivateMs)} ms`);
  console.log(`mount to first tree: ${fmt(result.firstTreeMs, 1)} ms`);
  console.log(`pooled: 1 plugin ${fmt(result.pooled.oneRendererOnePluginMb)} MB resident, ${fmt(result.pooled.privateOnePluginMb)} MB footprint; 8 plugins ${fmt(result.pooled.oneRendererEightPluginsMb)} MB resident, ${fmt(result.pooled.privateEightPluginsMb)} MB footprint, in ${result.pooled.renderers} renderer; +${fmt(result.pooled.perExtraPluginMb, 1)} MB resident / +${fmt(result.pooled.perExtraPluginFootprintMb, 1)} MB footprint per extra plugin`);
  console.log(`one per plugin: 8 plugins ${fmt(result.onePerPlugin.eightRenderersMb)} MB resident, ${fmt(result.onePerPlugin.privateEightMb)} MB footprint, in ${result.onePerPlugin.renderers} renderers, ${fmt(result.onePerPlugin.perRendererMb)} MB each; activate ${fmt(result.onePerPlugin.coldActivateMs)} ms`);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
