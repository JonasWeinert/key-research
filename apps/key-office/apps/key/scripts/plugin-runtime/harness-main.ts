// The plugin runtime's end-to-end harness: Electron's main process with the real pool, sandbox,
// router, interim kernel and IPC (src/main/plugin-runtime), a small in-memory library behind the
// catalogue, and one hidden window showing the shell's harness page with the app's preload.
// Built by build-harness.mjs; driven by e2e.cjs, escape.cjs and measure.cjs.
import { app, BrowserWindow, protocol } from "electron";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { loadDevPlugin } from "../../src/main/plugin-runtime/dev-loader";
import { startPluginHost } from "../../src/main/plugin-runtime/ipc";
import { POOL_SCHEME_PRIVILEGES } from "../../src/main/plugin-runtime/sandbox";
import { WEBVIEW_SCHEME_PRIVILEGES } from "../../src/main/plugin-runtime/webview";
import type { Tier } from "../../src/main/plugin-runtime/pool";
import { ActionCatalogueService } from "../../src/main/actions";
import { KernelClient } from "../../src/main/kernel/client";
import { KernelGate } from "../../src/main/kernel/gate";
import { connectKernel, gateBridge } from "../../src/main/plugin-runtime/kernel-wiring";
import type { ActionSpec } from "../../src/shared/actions";

protocol.registerSchemesAsPrivileged([POOL_SCHEME_PRIVILEGES, WEBVIEW_SCHEME_PRIVILEGES]);
if (process.env.KEY_USER_DATA) app.setPath("userData", process.env.KEY_USER_DATA);
app.on("window-all-closed", () => {});
// Headless: no Dock icon, no focus.
if (process.platform === "darwin") app.dock?.hide();

const appRoot = resolve(__dirname, "../..");
interface Source { id: string; title: string; pages?: string; tags: string[] }
const library = new Map<string, Source>([
  ["src-long", { id: "src-long", title: "Attention and effort in reading long texts", pages: "201–236", tags: [] }],
  ["src-short", { id: "src-short", title: "A note on skimming", pages: "12-19", tags: [] }],
  ["src-none", { id: "src-none", title: "An untitled preprint", tags: [] }],
]);
const calls: { name: string; params: unknown; gesture?: boolean }[] = [];
const audit: { caller: string; action: string; ok: boolean }[] = [];
const logs: { pluginId: string; level: string; message: string }[] = [];
const gone: { label: string; reason: string }[] = [];
app.on("render-process-gone", (_e, contents, details) => gone.push({ label: contents.getTitle(), reason: details.reason }));
const settings = new Map<string, Record<string, unknown>>();

async function run(name: string, params: Record<string, unknown>, options: { gesture?: boolean }) {
  calls.push({ name, params, ...(options.gesture ? { gesture: true } : {}) });
  if (params.workspaceId !== "harness") return { ok: false as const, error: { action: name, code: "invalid_params" as const, message: "workspaceId must name one workspace" } };
  if (name === "library.source.get") return { ok: true as const, result: structuredClone(library.get(String(params.id)) ?? null) };
  if (name === "library.source.tag") {
    for (const id of (params.ids as string[]) ?? []) {
      const source = library.get(id);
      if (!source) continue;
      source.tags = [...source.tags.filter((t) => !((params.remove as string[]) ?? []).includes(t)), ...((params.add as string[]) ?? []).filter((t) => !source.tags.includes(t))];
    }
    return { ok: true as const, result: null };
  }
  return { ok: false as const, error: { action: name, code: "unknown_action" as const, message: "No such action" } };
}

/** macOS's phys_footprint (what Activity Monitor shows as Memory) of a process, in MB. */
function footprintMb(pid: number): number | null {
  try {
    const out = execFileSync("/usr/bin/footprint", ["--pid", String(pid)], { encoding: "utf8", timeout: 10_000 });
    const m = /Footprint:\s*([\d.]+)\s*(KB|MB|GB)/.exec(out);
    return m ? Number(m[1]) * ({ KB: 1 / 1024, MB: 1, GB: 1024 } as const)[m[2] as "KB"] : null;
  } catch {
    return null;
  }
}

void app.whenReady().then(async () => {
  const folders = (process.env.KEY_HARNESS_PLUGINS ?? "").split(":").filter(Boolean);
  const tier = (process.env.KEY_HARNESS_TIER ?? "development") as Tier;
  const plugins = await Promise.all(folders.map(async (folder) => ({ ...(await loadDevPlugin(folder)), tier })));
  // With KEY_HARNESS_KERNEL (a built key-kernel-host), every plugin call goes through K1's
  // real kernel and gate, with the library as a desktop host behind the catalogue.
  let gate: KernelGate | undefined;
  let ledger: KernelClient | undefined;
  if (process.env.KEY_HARNESS_KERNEL) {
    ledger = new KernelClient({ executable: process.env.KEY_HARNESS_KERNEL, dataDir: join(app.getPath("userData"), "kernel"), plugins: resolve(appRoot, "../../../../plugins/first-party"), packages: folders });
    const spec = (name: string, mutates: boolean): ActionSpec => ({ name, title: name, description: name, kinds: ["source"], mutates, params: { type: "object" }, result: {}, contexts: [], target: "desktop" });
    const catalogue = new ActionCatalogueService({
      kernel: () => ledger!,
      office: { list: async () => [], run: async () => { throw new Error("No Office in the harness"); } },
      desktop: (async (command: string, args: Record<string, unknown>) => {
        if (command === "actions_list") return { version: 1, actions: [spec("library.source.get", false), spec("library.source.tag", true), spec("library.source.list", false)] };
        if (command === "actions_run") return run(String(args.action), args.params as Record<string, unknown>, {});
        throw new Error(`No ${command} in the harness`);
      }) as never,
    });
    gate = new KernelGate(catalogue);
  }
  const host = startPluginHost({
    preloadDir: join(appRoot, "out/preload"),
    run,
    destructive: (name) => name === "library.source.delete",
    window: (contents) => BrowserWindow.fromWebContents(contents),
    log: (pluginId, level, message) => logs.push({ pluginId, level, message }),
    settings: {
      get: async (id) => ({ ...(settings.get(id) ?? {}) }),
      set: async (id, values) => {
        const next = { ...(settings.get(id) ?? {}), ...values };
        for (const [name, value] of Object.entries(values)) if (value === null) delete next[name];
        settings.set(id, next);
        return { ...next };
      },
    },
    audit: (caller, action, ok) => void audit.push({ caller: `${caller.kind}:${caller.pluginId}`, action, ok }),
    callBudgetMs: Number(process.env.KEY_HARNESS_BUDGET) || undefined,
    stopAfterCrashes: Number(process.env.KEY_HARNESS_STOP_AFTER) || undefined,
    pool: JSON.parse(process.env.KEY_HARNESS_POOL ?? "{}"),
    ...(gate && ledger ? { kernel: gateBridge(gate), activated: (id: string) => void ledger!.activate(id).catch(() => undefined) } : {}),
  }, plugins);
  if (gate && ledger) connectKernel(host.runtime, gate, ledger, { enable: plugins.map((p) => p.manifest.id), tickMs: Number(process.env.KEY_HARNESS_TICK) || undefined });
  (globalThis as Record<string, unknown>).__harness = { host, library, calls, logs, audit, gone, ledger, settings, appMetrics: () => app.getAppMetrics(), footprintMb };
  if (process.env.KEY_HARNESS_WINDOW === "0") return;
  const window = new BrowserWindow({
    show: false,
    width: 760,
    height: 640,
    paintWhenInitiallyHidden: true,
    webPreferences: { preload: join(appRoot, "out/preload/index.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  const search = new URLSearchParams({ theme: process.env.KEY_HARNESS_THEME ?? "light", source: process.env.KEY_HARNESS_SOURCE ?? "src-long" });
  await window.loadFile(join(appRoot, "out/plugin-harness/plugin-ui/harness.html"), { search: search.toString() });
});
