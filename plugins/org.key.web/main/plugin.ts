// org.key.web in main: its typed actions (manifest `"target": "main"`, decided by the kernel), which
// run web search and a saved page's reader in the workspace's host, and saved web pages
// (web-sources.ts: a browser tab's page saved to the library, a source's page fetched, a saved
// page's HTML for the reader), made over what the app lends (`org.key.shell.web`) and provided as
// `org.key.web.pages`. The host keeps the work in Rust (crates/key-desktop-host/src/web_search:
// providers, filters, merging, caching, the keyed fallback; the saved page's reflow and
// references); this routes each action to the host command or the saved pages that do it. Find
// PDF, identifier lookups and adding works stay the kernel's (main/web-search), so they keep
// working while web is off. Started and stopped by the kernel with the plugin (main/app-plugins.ts).
import type { MainActionHandler, MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { WEB_APP_SEAM, WEB_PAGES_SEAM, type WebAppServices, type WebPages } from "./api";

/** Each action and the host command that runs it. */
export const WEB_COMMANDS: Record<string, string> = {
  "web.providers": "web_providers",
  "web.search": "web_search",
  "web.searchCancel": "web_search_cancel",
  "web.filters": "web_filters",
  "web.reflow.document": "store_web_reflow_document",
  "web.reflow.resource": "store_web_reflow_resource",
  "web.reflow.locate": "store_web_reflow_locate",
  "web.reflow.project": "store_web_reflow_project",
  "web.references.detect": "store_web_references_detect",
};

const plugin: MainPlugin = {
  id: "org.key.web",
  async activate(context) {
    const handlers: Record<string, MainActionHandler> = {};
    for (const [action, command] of Object.entries(WEB_COMMANDS))
      handlers[action] = async ({ workspaceId, ...args }) => context.invoke(String(workspaceId), command, args);
    // A merge carries every page so far: as JSON in the binary frame, which has room.
    handlers["web.merge"] = async ({ workspaceId, ...args }) => context.invoke(String(workspaceId), "web_merge", {}, { binary: new TextEncoder().encode(JSON.stringify(args)) });
    // Saved pages are main's (they snapshot pages with the browser): the reader's HTML and a
    // source's page fetched run here, not in the host.
    const app = context.service<WebAppServices>(WEB_APP_SEAM);
    const { WebSources } = await import("./web-sources");
    const pages = app && new WebSources(app.invoke, (viewId) => app.page(viewId), () => app.changed(), (url, work) => app.load(url, work));
    const saved = () => {
      if (!pages) throw Error("The browser is not ready yet");
      return pages;
    };
    handlers["web.page.html"] = async ({ workspaceId, id }) => saved().handle("saved_page_html", { id }, String(workspaceId));
    handlers["web.page.fetch"] = async ({ workspaceId, id, reader }) => saved().handle("saved_page_fetch", { id, reader }, String(workspaceId));
    const off = context.actions(handlers);
    if (pages) context.provide(WEB_PAGES_SEAM, pages satisfies WebPages);
    return { stop: async () => off() };
  },
};
export default plugin;
