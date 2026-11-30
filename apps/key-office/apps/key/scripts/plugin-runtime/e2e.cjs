// The example plugin (plugins/examples/reading-time) end to end in headless Electron: the shell
// mounts its inspector section from the manifest, the worker renders it with React, the shell
// validates and draws the tree natively, events go back, the plugin's kernel calls arrive as
// plugin:com.example.reading-time, and its context-menu action tags sources. Screenshots of the
// section and the menu in light and dark go to KEY_SHOTS (default: a temp folder).
//   node scripts/plugin-runtime/build-harness.mjs && node scripts/plugin-runtime/e2e.cjs
const { electron } = require("../lib/launch.cjs");
const assert = require("node:assert/strict");
const { mkdirSync, mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");

const app = path.resolve(__dirname, "../..");
// K1's kernel decides every plugin call when its host is built (build-harness.mjs builds it).
const kernelHost = process.env.KEY_HARNESS_KERNEL ?? path.resolve(app, "../../../../target/debug/key-kernel-host");
const kernelEnv = require("node:fs").existsSync(kernelHost) ? { KEY_HARNESS_KERNEL: kernelHost } : {};
if (!kernelEnv.KEY_HARNESS_KERNEL) console.warn("No key-kernel-host built: plugin calls are decided by the interim kernel.");
const plugin = path.resolve(app, "../../../../plugins/examples/reading-time");
const shots = process.env.KEY_SHOTS || mkdtempSync(path.join(tmpdir(), "key-plugin-shots-"));
mkdirSync(shots, { recursive: true });

async function launch(theme) {
  return electron.launch({
    args: [path.join(app, "out/plugin-harness-main/main.cjs")],
    env: { ...process.env, ...kernelEnv, KEY_HARNESS_PLUGINS: plugin, KEY_HARNESS_THEME: theme },
  });
}
const harness = (electronApp, fn) => electronApp.evaluate(fn);

async function run(theme) {
  const electronApp = await launch(theme);
  try {
    const page = await electronApp.firstWindow();
    page.on("console", (m) => m.type() === "warning" || m.type() === "error" ? console.log(`[page ${m.type()}] ${m.text()}`) : undefined);
    const section = page.locator(".kx-kit-inspector[data-plugin='com.example.reading-time']");
    await section.locator(".kx-kit-text[data-style='title']").waitFor({ timeout: 20_000 });
    assert.equal(await section.locator("h4").textContent(), "Reading time");
    assert.equal(await section.locator(".kx-kit-text[data-style='title']").textContent(), "1 h 48 min");
    assert.equal(await section.locator(".kui-badge").textContent(), "Long read");
    assert.match(await section.locator(".kx-kit-text[data-style='caption']").textContent(), /36 pages at a read pace/);

    // Hooks and state live in the worker: the pace control re-renders through it.
    await section.getByRole("radio", { name: "Skim" }).click();
    await section.locator(".kx-kit-text[data-style='title']", { hasText: "36 min" }).waitFor();
    assert.equal(await section.getByRole("radio", { name: "Skim" }).getAttribute("aria-checked"), "true");
    await section.getByRole("radio", { name: "Read" }).click();
    await section.locator(".kx-kit-text[data-style='title']", { hasText: "1 h 48 min" }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(250);
    await page.locator("aside.kx-inspector-panel").screenshot({ path: path.join(shots, `reading-time-inspector-${theme}.png`) });

    // The Tag button: an event proxied to the worker, which calls the kernel as the plugin.
    await section.getByRole("button", { name: "Tag as Long read" }).click();
    await section.getByRole("button", { name: "Tagged Long read" }).waitFor();
    assert.equal(await section.getByRole("button", { name: "Tagged Long read" }).isDisabled(), true);
    const tags = await harness(electronApp, () => globalThis.__harness.library.get("src-long").tags);
    assert.deepEqual(tags, ["Long read"]);

    // The context-menu action: declared in the manifest, run by main as the plugin.
    await page.locator(".kx-harness-target").click({ button: "right" });
    const entry = page.getByRole("menuitem", { name: /Tag by reading time/ });
    await entry.waitFor();
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(shots, `reading-time-menu-${theme}.png`) });
    await entry.click();
    await page.locator(".kx-harness-toasts li", { hasText: "Tagged 1 source by reading time" }).waitFor();

    const { audit, calls, logs } = await harness(electronApp, () => ({ audit: globalThis.__harness.audit, calls: globalThis.__harness.calls, logs: globalThis.__harness.logs }));
    assert(audit.length > 0, "the kernel saw the plugin's calls");
    for (const entry of audit) assert.equal(entry.caller, "plugin:com.example.reading-time");
    assert(audit.some((a) => a.action === "com.example.reading-time.tag" && a.ok), "the menu ran the plugin's own action");
    assert(audit.some((a) => a.action === "library.source.tag" && a.ok), "the action called a kernel action");
    assert(calls.some((c) => c.name === "library.source.get"), "the section read the source");
    assert.deepEqual(logs.filter((l) => l.level === "error"), []);
    // With K1's kernel: its own audit log has the decisions, under the plugin caller.
    const kernelAudit = await harness(electronApp, async () => globalThis.__harness.ledger ? JSON.stringify(await globalThis.__harness.ledger.audit(0, 500)) : null);
    assert.equal(kernelAudit !== null, !!kernelEnv.KEY_HARNESS_KERNEL, "the real kernel decided the calls");
    if (kernelAudit !== null) {
      assert.match(kernelAudit, /plugin:com\.example\.reading-time|"pluginId":"com\.example\.reading-time"/);
      assert.match(kernelAudit, /library\.source\.tag/);
    }
    const stats = await harness(electronApp, () => {
      const pool = globalThis.__harness.host.pool;
      return pool.all().map((r) => ({ tier: r.tier, solo: r.solo, plugins: [...r.plugins] }));
    });
    assert.deepEqual(stats, [{ tier: "development", solo: true, plugins: ["com.example.reading-time"] }]);
    console.log(`ok ${theme}: inspector section, pace control, tag button, context-menu action, caller stamp${kernelAudit ? ", decided by K1's kernel" : ""}`);
  } finally {
    await electronApp.close();
  }
}

(async () => {
  for (const theme of ["light", "dark"]) await run(theme);
  console.log(`screenshots: ${shots}`);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
