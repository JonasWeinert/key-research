// org.key.browser-bridge in main (docs/architecture/plugin-packages.md §5): the local, paired
// connection the Key browser extension talks to (bridge.ts), what the extension may ask of Key
// (sources.ts, through the app's `org.key.shell.browserExtension` seam), the review's outbox it
// carries, and its typed `browserBridge.*` actions (Settings › Library access). Turned off, the
// listener closes: the extension says Key is not connected, pairings are kept, and turning it on
// listens again.
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { MainPlugin, MainPluginContext } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { BROWSER_EXTENSION_SEAM, type BrowserExtensionHost } from "../../../apps/key-office/apps/key/src/shared/browser-extension";
import type { BridgeCitations, BridgeConnection, BridgeOutbox } from "./api";
import { BrowserBridge } from "./bridge";
import { activateBrowser, bridgeBrowser, installedBridgeBrowsers, openInBrowser } from "./browsers";
import { PDF_SETTING_ADDRESS, downloadsPdfs } from "./pdf-setting";
import { watchExtensionBuild } from "./reload";
import { browserExtensionApi } from "./sources";
import type { ReadingListSeam } from "../../org.key.reading/main/api";

export const CONNECTION_SEAM = "org.key.browser-bridge.connection";
export const OUTBOX_SEAM = "org.key.browser-bridge.outbox";
export const CITATIONS_SEAM = "org.key.browser-bridge.citations";

const text = (value: unknown, name: string) => {
  if (typeof value !== "string" || !value) throw new Error(`${name} is required`);
  return value;
};

const plugin: MainPlugin = {
  id: "org.key.browser-bridge",
  async activate(context: MainPluginContext) {
    const host = context.service<BrowserExtensionHost>(BROWSER_EXTENSION_SEAM);
    const stops: (() => void)[] = [];
    let bridge: BrowserBridge | undefined;
    const sources = host && browserExtensionApi({ workspaces: () => host.workspaces(), invoke: (c, a, w) => host.invoke(c, a, w), action: (name, params) => host.action(name, params), workspace: (requested) => host.workspace(requested), changed: () => host.changed(), theme: () => host.theme(),
      // The "Reading list" choice: the reading list's (org.key.reading), none while it is off.
      readingList: () => context.service<ReadingListSeam>("org.key.reading.list") });
    if (sources) context.provide(CITATIONS_SEAM, {
      cite: async (ids, workspaceId, items) => (await sources.cite(ids, workspaceId, { items: items as never })) as Record<string, unknown>,
      bibliography: (existing, incoming, workspaceId) => sources.bibliography!(existing, incoming, workspaceId),
      keySources: (keys, workspaceId) => sources.keySources!(keys, workspaceId),
    } satisfies BridgeCitations);
    if (host?.listen && sources) {
      bridge = await new BrowserBridge({
        file: host.file,
        incoming: host.incoming,
        extension: {
          ...sources,
          contributions: (url) => host.contributions(url),
          contribute: (input) => host.contribute(input),
        },
        developmentReload: host.developmentReload,
        // The extension's folder for that kind of browser, shown in Finder (until it is in the stores).
        revealExtension: (kind) => {
          const folder = host.extensionFolder(kind);
          if (!folder || !existsSync(join(folder, "manifest.json"))) return false;
          host.reveal(join(folder, "manifest.json"));
          return true;
        },
      }).start();
      if (host.developmentReload) {
        const folder = host.extensionFolder("chrome");
        if (folder) stops.push(watchExtensionBuild(join(folder, "build.json"), () => bridge?.reloadExtensions() ?? 0));
      }
      stops.push(bridge.onChange(() => context.events.emit("access-changed")) as unknown as () => void);
    }
    const running = () => {
      if (!bridge) throw Error("The browser bridge is not running");
      return bridge;
    };
    const status = async () => {
      const state = bridge?.status() ?? { listening: false, browsers: [] };
      // A browser set to download PDFs also saves what Key fetches through it: said in Settings.
      const browsers = await Promise.all(
        state.browsers.map(async (b) => {
          const known = bridgeBrowser(b.id);
          const downloads = known ? await downloadsPdfs(known).catch(() => undefined) : undefined;
          return downloads ? { ...b, downloadsPdfs: true, pdfSetting: PDF_SETTING_ADDRESS[known!.kind] } : b;
        }),
      );
      return { ...state, browsers, installed: installedBridgeBrowsers().map((b) => ({ id: b.id, name: b.name })) };
    };
    const bringForward = async (jobId: string) => {
      // The tab that waits for the person, in front, in its browser.
      const browser = bridge?.show(jobId);
      const app = browser && bridgeBrowser(browser.id);
      if (app) await activateBrowser(app);
      return !!browser;
    };
    context.provide(CONNECTION_SEAM, {
      connected: (preferred) => bridge?.connected(preferred),
      fetchPdf: (url, options) => bridge ? bridge.fetchPdf(url, options) : Promise.resolve({ ok: false, reason: "not-connected", detail: "The browser bridge is turned off" }),
      status,
      savesPdfs: async (name) => {
        const browser = installedBridgeBrowsers().find((b) => b.name === name);
        return !!browser && (await downloadsPdfs(browser)) === true;
      },
      bringForward,
    } satisfies BridgeConnection);
    context.provide(OUTBOX_SEAM, {
      put: (item) => running().outboxPut(item),
      status: (id) => bridge?.outboxStatus(id),
    } satisfies BridgeOutbox);
    // Its typed actions (manifest, `"target": "main"`, person-only): the kernel decides each call.
    context.actions({
      "browserBridge.status": async () => status(),
      "browserBridge.pair": async (p) => {
        const browser = bridgeBrowser(text(p.browser, "browser"));
        if (!browser) throw Error("Unknown browser");
        if (!bridge?.status().listening) throw Error("Key could not open its local address for the extension. Is another copy of Key running?");
        // Key's own page in that browser: it walks through installing the extension and connects.
        await openInBrowser(browser, bridge.beginPairing(browser));
        return {};
      },
      "browserBridge.show": async (p) => ({ shown: await bringForward(text(p.jobId, "jobId")) }),
      "browserBridge.unpair": async (p) => (await bridge?.unpair(text(p.browser, "browser"))) ?? {},
      // The extension's floating button settings, mirrored here (Settings › Library access).
      "browserBridge.pill.get": async () => running().pillSettings(),
      "browserBridge.pill.set": async (p) => {
        if (!p.settings || typeof p.settings !== "object") throw Error("settings is required");
        return running().setPillSettings(p.settings);
      },
    });
    context.events.emit("access-changed");
    return {
      async stop() {
        for (const stop of stops.splice(0)) stop();
        bridge?.stop();
        bridge = undefined;
        context.events.emit("access-changed");
      },
    };
  },
};
export default plugin;
