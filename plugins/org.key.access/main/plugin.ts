// org.key.access in main: fetching PDFs through the person's institution (access-route.ts) and
// the plugin's main-only actions (manifest `"target": "main"`, decided by the kernel): the
// status of the route, publishers to ask again, and the person's library proxies (found in Zotero,
// or added, changed and removed; their settings and what each network learned). The
// person's browsers are the browser bridge's (`org.key.browser-bridge.connection`; connecting,
// disconnecting and showing a waiting tab are its `browserBridge.*` actions); the browser shell
// lends Key's own browser, the proxies and the notices (`org.key.browser.access`); the routes are
// the plugin's own host command (`web_access_routes`). It provides `org.key.access.route` to
// Find PDF. Started and stopped by the kernel with the plugin (main/app-plugins.ts): off, Find
// PDF goes without it.
import type { MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { BROWSER_ACCESS, type BrowserAccessSeam } from "../../../apps/key-office/apps/key/src/main/browser/access-seam";
import type { BridgeConnection } from "../../org.key.browser-bridge/main/api";
import { AccessRoute, browserRouteMessage, type AccessRoutes } from "./access-route";
import { ACCESS_ROUTE, type AccessRouteSeam } from "./api";

/** The browser bridge's seam (org.key.browser-bridge): asked for by name, none while it is off. */
const BRIDGE_CONNECTION = "org.key.browser-bridge.connection";

const plugin: MainPlugin = {
  id: "org.key.access",
  async activate(context) {
    const browser = () => {
      const seam = context.service<BrowserAccessSeam>(BROWSER_ACCESS);
      if (!seam) throw new Error("The browser is still starting");
      return seam;
    };
    const connection = () => context.service<BridgeConnection>(BRIDGE_CONNECTION);
    const shell = context.service<BrowserAccessSeam>(BROWSER_ACCESS);
    // Through the bridge while it is on; off, the route says "not connected" as without the
    // extension.
    const bridge: Pick<BridgeConnection, "connected" | "fetchPdf"> = {
      connected: (preferred) => connection()?.connected(preferred),
      fetchPdf: (url, options) => connection()?.fetchPdf(url, options) ?? Promise.resolve({ ok: false, reason: "not-connected", detail: "The browser bridge is turned off" }),
    };
    // Not in test runs (`routing` false): Find PDF then works as without the extension, as before.
    const route =
      shell?.routing
        ? new AccessRoute({
            bridge,
            settings: () => shell.settings(),
            routes: (args, workspaceId) => context.invoke<AccessRoutes>(workspaceId, "web_access_routes", args),
            needsYou: (need) => shell.needsYou(need),
            savedProxy: (url) => shell.savedProxy(url),
            direct: (url) => shell.direct(url),
          })
        : undefined;
    if (route)
      context.provide(ACCESS_ROUTE, {
        available: () => route.available(),
        fetch: (workspaceId, landing, options) => route.fetch(workspaceId, landing, options),
        forget: () => route.forget(),
        message: (result) => browserRouteMessage(result),
      } satisfies AccessRouteSeam);
    const off = context.actions({
      "access.status.get": async () => {
        // The browsers are the bridge's; while it is off there are none and `bridge` says so.
        const bridge = connection();
        const status = bridge ? await bridge.status() : { listening: false, browsers: [], installed: [] };
        return { ...status, bridge: !!bridge, available: !!route?.available(), settings: browser().settings() };
      },
      "access.publisher.retry": async () => {
        route?.forget();
        return null;
      },
      "access.proxy.list": async () => browser().proxies(),
      "access.proxy.import": async (params) => browser().importProxies({ follow: params.follow === true }),
      // The person's own (person-only: no API, agent or plugin caller changes where Key's browser goes).
      "access.proxy.prefs.set": async (params) => browser().setProxyPrefs(params.prefs as Record<string, unknown>),
      "access.proxy.save": async (params) => browser().saveProxy(params.proxy as Record<string, unknown>),
      "access.proxy.remove": async (params) => browser().removeProxy(String(params.id)),
      "access.proxy.network": async (params) =>
        browser().proxyNetwork({
          op: String(params.op),
          id: String(params.id),
          ...(typeof params.proxyId === "string" ? { proxyId: params.proxyId } : {}),
          ...(typeof params.host === "string" ? { host: params.host } : {}),
          ...(params.access === "direct" || params.access === "proxy" ? { access: params.access } : {}),
        }),
    });
    return { stop: async () => off() };
  },
};
export default plugin;
