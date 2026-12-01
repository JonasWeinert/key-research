// org.key.web in main: its typed actions (manifest `"target": "main"`, decided by the kernel), which
// run web search and a saved page's reader in the workspace's host. The host keeps the work in
// Rust (crates/key-desktop-host/src/web_search: providers, filters, merging, caching, the keyed
// fallback; the saved page's reflow and references); this only routes each action to the host
// command that does it. Find PDF, identifier lookups and adding works stay main's and the
// library's (main/web-search), so they keep working while web is off. Started and stopped by the
// kernel with the plugin (main/app-plugins.ts).
import type { MainActionHandler, MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";

/** Each action and the host command that runs it. */
export const WEB_COMMANDS: Record<string, string> = {
  "web.providers": "web_providers",
  "web.search": "web_search",
  "web.searchCancel": "web_search_cancel",
  "web.filters": "web_filters",
  "web.page.html": "saved_page_html",
  "web.page.fetch": "saved_page_fetch",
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
    const off = context.actions(handlers);
    return { stop: async () => off() };
  },
};
export default plugin;
