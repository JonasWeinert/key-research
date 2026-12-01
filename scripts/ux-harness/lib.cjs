// Launching the real, built app hidden (test mode: no window on screen, no focus, no Dock) with a
// temporary profile and workspace, and the helpers every harness step uses.
const path = require("node:path");
const http = require("node:http");
const { mkdtemp, readFile, writeFile, mkdir } = require("node:fs/promises");
const { existsSync } = require("node:fs");
const { tmpdir } = require("node:os");

const REPO = path.resolve(__dirname, "../..");
// UX_APP runs another build of the app (a copy of `out/` kept for a before/after comparison).
const APP = process.env.UX_APP ? path.resolve(process.env.UX_APP) : path.join(REPO, "apps/key-office/apps/key");
const { electron } = require(path.join(REPO, "apps/key-office/apps/key", "scripts/lib/launch.cjs"));
const PROBES = require("node:fs").readFileSync(path.join(__dirname, "probes.js"), "utf8");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, what, timeout = 30000) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await check().catch(() => undefined);
    if (v) return v;
    if (Date.now() > end) throw Error(`Timed out waiting for ${what}`);
    await wait(150);
  }
}

/** A tiny local web server: an article page for the web reader, nothing else. */
function mockServer() {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html><head><meta charset="utf-8"><title>Vague plans and what they cost</title><meta name="citation_title" content="Vague plans and what they cost"><meta name="citation_author" content="Okafor, Amara"><meta name="citation_publication_date" content="2024/05/14"></head><body><article><h1>Vague plans and what they cost</h1><p>By Amara Okafor</p>${"<p>A data set rarely dictates one analysis. Researchers choose which participants to exclude, which covariates to adjust for, how to code an outcome and which test to run. Each choice is defensible on its own, yet together they let the same data support quite different conclusions.</p>".repeat(12)}</article></body></html>`);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

function hostEnv() {
  const target = process.env.CARGO_TARGET_DIR || path.join(REPO, "target");
  const env = {};
  const pick = (name, file) => {
    if (process.env[name]) return;
    const p = path.join(target, "debug", file);
    if (existsSync(p)) env[name] = p;
  };
  pick("KEY_HOST_EXECUTABLE", "key-desktop-host");
  pick("KEY_KERNEL_EXECUTABLE", "key-kernel-host");
  pick("KEY_CLI_EXECUTABLE", "key");
  return env;
}

async function launchApp({ width = 1440, height = 900 } = {}) {
  const temp = await mkdtemp(path.join(tmpdir(), "key-ux-harness-"));
  const server = await mockServer();
  const mock = `http://127.0.0.1:${server.address().port}`;
  const app = await electron.launch({
    args: [APP, `--host-resolver-rules=MAP *.example 127.0.0.1:${server.address().port}`],
    env: {
      ...process.env,
      ...hostEnv(),
      KEY_TEST_RUN_DIR: temp,
      KEY_SKIP_ONBOARDING: "1",
      KEY_NO_WINDOW_RESTORE: "1",
      KEY_USER_DATA: path.join(temp, "profile"),
      KEY_WORKSPACE_PARENT: path.join(temp, "workspaces"),
      KEY_OPENALEX_FIXTURES: path.join(REPO, "tests/fixtures/openalex"),
      KEY_DB_SEARCH_MOCK: "1",
    },
  });
  if (process.env.UX_VERBOSE) app.process().stderr.on("data", (d) => process.stderr.write(`[main] ${d}`));
  const shell = await app.firstWindow({ timeout: 180000 });
  shell.setDefaultTimeout(30000);
  await shell.waitForFunction(() => window.key);
  await shell.getByRole("region", { name: "Home", exact: true }).waitFor({ timeout: 60000 });
  const [ws] = await shell.evaluate(() => window.key.workspaces());
  const ctx = {
    app,
    shell,
    ws,
    temp,
    mock,
    server,
    windowId: null,
    call: (command, args = {}) => shell.evaluate(({ command, args, id }) => window.key.invoke(command, args, id), { command, args, id: ws.id }),
    action: (name, params = {}) => shell.evaluate(({ name, params }) => window.key.action(name, params), { name, params }),
    tabAction: (a, payload = {}) => shell.evaluate(({ a, payload }) => window.key.tabAction(a, payload), { a, payload }),
    tabs: () => shell.evaluate(() => window.key.tabs()),
  };
  ctx.windowId = await shell.evaluate(() => window.key.actionWindowId());
  await setSize(ctx, width, height);
  return ctx;
}

async function setSize(ctx, width, height = 900) {
  // Right after launch the main process can drop the evaluation ("Resulting promise was garbage
  // collected"); try again rather than lose the run.
  for (let i = 0; ; i++) {
    try {
      await ctx.app.evaluate(({ BrowserWindow }, [w, h]) => {
        const win = BrowserWindow.getAllWindows()[0];
        win.setContentSize(w, h);
      }, [width, height]);
      break;
    } catch (e) {
      if (i >= 4 || !/garbage collected/.test(String(e))) throw e;
      await wait(500);
    }
  }
  await until(async () => (await ctx.shell.evaluate(([w, h]) => innerWidth === w && innerHeight === h, [width, height])) || null, `window ${width}x${height}`, 8000).catch(() => {});
  await wait(250);
}

async function theme(ctx, scheme) {
  await ctx.shell.evaluate((t) => window.key.setAppSettings({ theme: t }), scheme);
  for (const p of ctx.app.windows()) await p.emulateMedia({ colorScheme: scheme }).catch(() => {});
  await wait(400);
}

/** Injects the probes into a page (idempotent) and runs one. */
async function probe(page, fn, ...args) {
  await page.evaluate(PROBES);
  return page.evaluate(({ fn, args }) => window.__ux[fn](...args), { fn, args });
}

const BACKDROP = { light: "rgb(226, 226, 230)", dark: "rgb(52, 52, 56)" };
/** The window as it looks: the shell plus every visible native view (PDF reader, browser) on top. */
async function capture(ctx, file, scheme = "light") {
  const layers = await ctx.app.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    const out = [];
    for (const v of w.contentView.children) {
      if (!v.getVisible?.() || !v.webContents || v.webContents === w.webContents) continue;
      const b = v.getBounds();
      if (b.width < 2 || b.height < 2) continue;
      try {
        const image = await v.webContents.capturePage();
        out.push({ ...b, image: image.toDataURL() });
      } catch {}
    }
    return out;
  }).catch(() => []);
  const base = await ctx.shell.screenshot();
  const png = layers.length
    ? Buffer.from(
        await ctx.shell.evaluate(
          async ({ base, layers, backdrop }) => {
            const load = (src) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = src; });
            const first = await load(base);
            const scale = first.width / innerWidth;
            const c = document.createElement("canvas");
            c.width = first.width;
            c.height = first.height;
            const g = c.getContext("2d", { alpha: false });
            g.fillStyle = backdrop;
            g.fillRect(0, 0, c.width, c.height);
            g.drawImage(first, 0, 0);
            for (const l of layers) g.drawImage(await load(l.image), l.x * scale, l.y * scale, l.width * scale, l.height * scale);
            return c.toDataURL("image/png").split(",")[1];
          },
          { base: `data:image/png;base64,${base.toString("base64")}`, layers, backdrop: BACKDROP[scheme] },
        ),
        "base64",
      )
    : base;
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, png);
  return file;
}

/** Native views (reader, browser) as Playwright pages. */
const nativePages = (ctx, suffix) => ctx.app.windows().filter((p) => !p.isClosed() && (!suffix || p.url().endsWith(suffix)));

module.exports = { REPO, APP, wait, until, launchApp, setSize, theme, probe, capture, nativePages, PROBES };
