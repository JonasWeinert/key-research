// org.key.access in main: fetching PDFs through the person's institution (access-route.ts) and
// the plugin's main-only actions (manifest `"target": "main"`, decided by the kernel): the
// browsers paired with the Key extension, the waiting tab, publishers to ask again, and the
// library proxies found in Zotero. The browser shell lends the bridge, Key's own browser, the
// proxies and the notices (`org.key.browser.access`); the routes are the plugin's own host
// command (`web_access_routes`). It provides `org.key.access.route` to Find PDF. Started and
// stopped by the kernel with the plugin (main/app-plugins.ts): off, Find PDF goes without it.
import type { MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { BROWSER_ACCESS, type BrowserAccessSeam } from "../../../apps/key-office/apps/key/src/main/browser-bridge/access-seam";
import { AccessRoute, browserRouteMessage, type AccessRoutes } from "./access-route";
import { ACCESS_ROUTE, type AccessRouteSeam } from "./api";

const plugin: MainPlugin = {
  id: "org.key.access",
  async activate(context) {
    const browser = () => {
      const seam = context.service<BrowserAccessSeam>(BROWSER_ACCESS);
      if (!seam) throw new Error("The browser is still starting");
      return seam;
    };
    const shell = context.service<BrowserAccessSeam>(BROWSER_ACCESS);
    const bridge = shell?.bridge();
    // Not in test runs (no bridge): Find PDF then works as without the extension, as before.
    const route =
      shell && bridge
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
        const status = await browser().status();
        return { ...status, available: !!route?.available(), settings: browser().settings() };
      },
      "access.browser.connect": async (params) => {
        await browser().pair(String(params.browser));
        return {};
      },
      "access.browser.disconnect": async (params) => browser().unpair(String(params.browser)) ?? null,
      "access.browser.show": async (params) => browser().show(String(params.jobId)),
      "access.publisher.retry": async () => {
        route?.forget();
        return null;
      },
      "access.proxy.list": async () => browser().proxies(),
      "access.proxy.import": async (params) => browser().importProxies({ follow: params.follow === true }),
    });
    return { stop: async () => off() };
  },
};
export default plugin;
