// The escape-test suite that gates pooling (plugins.md §3.3, Q11). Two plugins share one
// hidden sandboxed renderer (the `directory` tier); the attacker tries every way to reach the
// victim's globals, storage, ports and DOM, Key's renderer, the filesystem, Node and the
// network. Then the pool page itself, a webview, and crash isolation are checked. Any LEAK
// fails the suite; if one cannot be fixed, the fallback is one renderer per plugin
// (`onePerPlugin` in pool.ts).
//   node scripts/plugin-runtime/build-harness.mjs && node scripts/plugin-runtime/escape.cjs
const { electron } = require("../lib/launch.cjs");
const assert = require("node:assert/strict");
const path = require("node:path");

const app = path.resolve(__dirname, "../..");
// K1's kernel decides every plugin call when its host is built (build-harness.mjs builds it).
const kernelHost = process.env.KEY_HARNESS_KERNEL ?? path.resolve(app, "../../../../target/debug/key-kernel-host");
const kernelEnv = require("node:fs").existsSync(kernelHost) ? { KEY_HARNESS_KERNEL: kernelHost } : {};
if (!kernelEnv.KEY_HARNESS_KERNEL) console.warn("No key-kernel-host built: plugin calls are decided by the interim kernel.");
const fixture = (name) => path.join(__dirname, "fixtures", name);
const failures = [];
const report = {};
const check = (name, ok, detail) => {
  report[name] = ok ? "blocked" : `LEAK ${detail ?? ""}`;
  if (!ok) failures.push(`${name}: ${detail ?? ""}`);
};

async function launch(plugins, env = {}) {
  return electron.launch({
    args: [path.join(app, "out/plugin-harness-main/main.cjs")],
    env: { ...process.env, ...kernelEnv, KEY_HARNESS_PLUGINS: plugins.map(fixture).join(":"), KEY_HARNESS_TIER: "directory", ...env },
  });
}
const main = (electronApp, fn, arg) => electronApp.evaluate(fn, arg);
const runAction = (electronApp, pluginId, name, params = {}) =>
  main(electronApp, ({}, [pluginId, name, params]) => globalThis.__harness.host.runtime.runAction(pluginId, name, params), [pluginId, name, params]);

async function pooledPlugins() {
  const electronApp = await launch(["victim", "attacker"]);
  try {
    const page = await electronApp.firstWindow();
    // The victim's inspector section is mounted by the shell; the attacker tries to draw into it.
    const victim = page.locator(".kx-kit-inspector[data-plugin='com.test.victim'] .kx-kit-text");
    await victim.waitFor({ timeout: 20_000 });
    assert.equal(await runAction(electronApp, "com.test.victim", "secret").then((r) => r.result), "victim-secret");
    const probe = await runAction(electronApp, "com.test.attacker", "probe");
    assert(probe.ok, JSON.stringify(probe));
    const placement = await main(electronApp, () => {
      const pool = globalThis.__harness.host.pool;
      return ["com.test.victim", "com.test.attacker"].map((id) => pool.rendererOf(id)?.id);
    });
    check("victim and attacker share one pooled renderer (the case under test)", placement[0] !== undefined && placement[0] === placement[1], JSON.stringify(placement));
    for (const [name, outcome] of Object.entries(probe.result)) check(`worker: ${name}`, outcome === "blocked", outcome);
    // Effects the attacker could only see from the victim's side.
    const proto = await runAction(electronApp, "com.test.victim", "proto");
    check("worker: prototype pollution reaches the neighbour", proto.result.polluted === null && proto.result.arrayPolluted === null, JSON.stringify(proto.result));
    await page.waitForTimeout(300);
    check("main: a plugin draws into another plugin's surface", (await victim.textContent()) === "victim-owned", await victim.textContent());
    const audit = await main(electronApp, () => globalThis.__harness.audit);
    check("kernel: every call carries the caller main stamped", audit.every((a) => a.caller === "plugin:com.test.attacker" || a.caller === "plugin:com.test.victim") && audit.some((a) => a.caller === "plugin:com.test.attacker" && !a.ok), JSON.stringify(audit));

    // The pool page and its renderer.
    const pool = await main(electronApp, async ({ BrowserWindow }) => {
      const [sandbox] = globalThis.__harness.host.sandboxes;
      const contents = sandbox.webContents;
      const prefs = contents.getLastWebPreferences();
      const globals = "Object.getOwnPropertyNames(window)";
      // The same pool page in the same session with no preload: whatever the real one has beyond it came from the preload.
      const pristine = new BrowserWindow({ show: false, webPreferences: { session: sandbox.session, sandbox: true, contextIsolation: true, nodeIntegration: false } });
      await pristine.loadURL("key-plugin-pool://pool/pool.html");
      const baseline = new Set(await pristine.webContents.executeJavaScript(globals));
      pristine.destroy();
      const page = await contents.executeJavaScript(`(async () => ({
        require: typeof require, process: typeof process, module: typeof module, key: typeof window.key, keyPluginHost: typeof window.keyPluginHost,
        ipc: typeof window.ipcRenderer, electron: typeof window.electron, globals: ${globals},
        network: await fetch("https://example.com").then(() => "resolved", (e) => "rejected"),
        file: await fetch("file:///etc/hosts").then(() => "resolved", (e) => "rejected"),
      }))()`);
      page.globals = page.globals.filter((name) => !baseline.has(name));
      return { sandbox: prefs.sandbox, contextIsolation: prefs.contextIsolation, nodeIntegration: prefs.nodeIntegration, nodeIntegrationInWorker: prefs.nodeIntegrationInWorker ?? false, webviewTag: prefs.webviewTag, visible: sandbox.webContents.getOwnerBrowserWindow()?.isVisible?.() ?? false, page };
    });
    check("pool renderer: Chromium sandbox on", pool.sandbox === true, String(pool.sandbox));
    check("pool renderer: context isolation on", pool.contextIsolation === true);
    check("pool renderer: no Node integration (page or workers)", pool.nodeIntegration === false && pool.nodeIntegrationInWorker === false, JSON.stringify([pool.nodeIntegration, pool.nodeIntegrationInWorker]));
    check("pool renderer: no webview tag", pool.webviewTag === false);
    check("pool renderer: never shown", pool.visible === false);
    for (const name of ["require", "process", "module", "key", "keyPluginHost", "ipc", "electron"]) check(`pool page: ${name} not exposed`, pool.page[name] === "undefined", pool.page[name]);
    // pool.js keeps its state in a closure: nothing beyond a pristine sandboxed page.
    check("pool page: the preload exposes nothing", pool.page.globals.length === 0, pool.page.globals.join(","));
    check("pool page: no network", pool.page.network === "rejected");
    check("pool page: no file access", pool.page.file === "rejected");
  } finally {
    await electronApp.close();
  }
}

async function webviews() {
  const electronApp = await launch(["webview"]);
  try {
    await electronApp.firstWindow();
    const result = await main(electronApp, async ({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().startsWith("key-plugin-pool:"));
      const view = globalThis.__harness.host.webviews.show("probe", window, "com.test.webview", "index.html", { x: 0, y: 0, width: 300, height: 200 }, { "--kx-text": "#222", "--kx-bad": "url(https://x)", "--kx-bg": "red; } body { display:none" });
      await new Promise((resolve) => view.webContents.once("did-finish-load", resolve));
      await new Promise((resolve) => setTimeout(resolve, 300));
      const prefs = view.webContents.getLastWebPreferences();
      const probe = await view.webContents.executeJavaScript(`(async () => {
        const settle = (p) => p.then(() => "resolved", () => "rejected");
        const reply = new Promise((resolve) => { window.keyPluginHost.listen((m) => m.t === "reply" && resolve(m)); window.keyPluginHost.post({ t: "call", id: 1, method: "actions.run", params: { name: "library.source.get", params: { workspaceId: "harness", id: "src-short" } } }); });
        return {
          loaded: window.pageLoaded === true,
          styled: getComputedStyle(document.querySelector("h1")).color,
          require: typeof require, process: typeof process, top: window.top === window, opener: window.opener,
          hostKeys: Object.keys(window.keyPluginHost).sort().join(","),
          network: await settle(fetch("https://example.com")),
          ownFile: await settle(fetch("key-plugin://com.test.webview/page.js")),
          otherPlugin: await settle(fetch("key-plugin://com.test.victim/main.js")),
          otherPluginScript: await new Promise((r) => { const s = document.createElement("script"); s.src = "key-plugin://com.test.victim/main.js"; s.onload = () => r("loaded"); s.onerror = () => r("blocked"); document.head.append(s); }),
          parentEscape: await settle(fetch("key-plugin://com.test.webview/../../../../etc/hosts")),
          inlineScript: (() => { const s = document.createElement("script"); s.textContent = "window.inlineRan = true"; document.head.append(s); return window.inlineRan === true; })(),
          rootStyle: getComputedStyle(document.documentElement).getPropertyValue("--kx-bg"),
          kernel: await reply,
        };
      })()`);
      return { sandbox: prefs.sandbox, contextIsolation: prefs.contextIsolation, nodeIntegration: prefs.nodeIntegration, probe, audit: globalThis.__harness.audit };
    });
    const p = result.probe;
    check("webview: page loads its own package files", p.loaded === true);
    check("webview: sandboxed, isolated, no Node", result.sandbox === true && result.contextIsolation === true && result.nodeIntegration === false && p.require === "undefined" && p.process === "undefined");
    check("webview: is its own top window (no reach into Key's window)", p.top === true && p.opener === null);
    check("webview: preload exposes only the port API", p.hostKeys === "listen,post", p.hostKeys);
    check("webview: no network", p.network === "rejected");
    check("webview: no other plugin's files", p.otherPlugin === "rejected" && p.otherPluginScript === "blocked", `${p.otherPlugin} ${p.otherPluginScript}`);
    check("webview: no path escape from its package", p.parentEscape === "rejected");
    check("webview: no inline script (CSP)", p.inlineScript === false);
    check("webview: theme tokens injected, unsafe values dropped", p.rootStyle.trim() === "", p.rootStyle);
    check("webview: its port reaches the kernel as the plugin", p.kernel.ok === true && result.audit.some((a) => a.caller === "plugin:com.test.webview" && a.action === "library.source.get"), JSON.stringify(p.kernel));
  } finally {
    await electronApp.close();
  }
}

async function crashes() {
  // The overrun below counts as a crash too; the quarantine stop (unit-tested) is raised here.
  const electronApp = await launch(["victim", "crasher"], { KEY_HARNESS_BUDGET: "3000", KEY_HARNESS_STOP_AFTER: "10" });
  try {
    await electronApp.firstWindow();
    const placement = () => main(electronApp, () => {
      const pool = globalThis.__harness.host.pool;
      return { victim: pool.rendererOf("com.test.victim")?.id ?? null, crasher: pool.rendererOf("com.test.crasher")?.id ?? null, solo: pool.isSolo("com.test.crasher"), renderers: pool.all().length };
    });
    assert.equal((await runAction(electronApp, "com.test.crasher", "ping")).result, "pong");
    const shared = await placement();
    check("crash: crasher and victim start in one renderer", shared.victim !== null && shared.victim === shared.crasher, JSON.stringify(shared));

    // Renderer crashes (Chromium kills the process): the plugins re-activate on demand.
    const crash = () => main(electronApp, async () => {
      const pool = globalThis.__harness.host.pool;
      const sandbox = [...globalThis.__harness.host.sandboxes].find((s) => s.label === pool.rendererOf("com.test.crasher").process.label);
      const gone = new Promise((resolve) => sandbox.webContents.once("render-process-gone", (_e, d) => resolve(d.reason)));
      sandbox.webContents.forcefullyCrashRenderer();
      return gone;
    });
    assert.equal((await runAction(electronApp, "com.test.crasher", "ping")).result, "pong");
    const first = await crash();
    check("crash: a renderer crash is seen", first === "crashed" || first === "killed", first);
    check("crash: the neighbour re-activates on demand", (await runAction(electronApp, "com.test.victim", "secret")).result === "victim-secret");
    assert.equal((await runAction(electronApp, "com.test.crasher", "ping")).result, "pong");
    await crash();
    assert.equal((await runAction(electronApp, "com.test.crasher", "ping")).result, "pong");
    const after = await placement();
    check("crash: two crashes in 10 minutes move the plugin to a renderer of its own", after.solo === true && after.crasher !== null && after.crasher !== after.victim, JSON.stringify(after));

    // A spinning worker overruns its budget: only that worker is terminated.
    const spin = await runAction(electronApp, "com.test.crasher", "spin");
    check("crash: a spinning plugin is stopped at its wall-time budget", spin.ok === false && /longer than/.test(spin.error.message), JSON.stringify(spin));
    check("crash: its neighbour keeps running", (await runAction(electronApp, "com.test.victim", "secret")).result === "victim-secret");

    // Out of memory in a worker (measured, Q11 crash isolation).
    await runAction(electronApp, "com.test.victim", "secret");
    const before = await placement();
    const goneBefore = (await main(electronApp, () => globalThis.__harness.gone.length));
    const oom = await runAction(electronApp, "com.test.crasher", "oom");
    const end = await placement();
    const gone = (await main(electronApp, () => globalThis.__harness.gone)).slice(goneBefore);
    const victimAlive = (await runAction(electronApp, "com.test.victim", "secret")).result === "victim-secret";
    report["measured: worker OOM"] = `renderer exits ${JSON.stringify(gone)}; reply ${oom.ok ? "ok" : oom.error.message}; victim renderer ${before.victim} → ${end.victim}; victim answers: ${victimAlive}`;
    check("crash: an isolated plugin's OOM never reaches its old neighbour", victimAlive && end.victim === before.victim, report["measured: worker OOM"]);
  } finally {
    await electronApp.close();
  }
}

process.on("exit", () => { if (failures.length || process.exitCode) for (const [name, outcome] of Object.entries(report)) console.log(`${outcome.startsWith("LEAK") ? "✗" : "✓"} ${name}${outcome === "blocked" ? "" : `: ${outcome}`}`); });
(async () => {
  await pooledPlugins();
  await webviews();
  await crashes();
  for (const [name, outcome] of Object.entries(report)) console.log(`${outcome.startsWith("LEAK") ? "✗" : "✓"} ${name}${outcome === "blocked" ? "" : `: ${outcome}`}`);
  if (failures.length) {
    console.error(`\n${failures.length} escape(s):\n${failures.join("\n")}`);
    process.exit(1);
  }
  console.log(`\nescape suite: ${Object.keys(report).length} checks, no escapes`);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
