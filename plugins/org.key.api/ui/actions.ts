// Settings › Local API & command line's calls: the package's person-only actions (manifest `personOnly`), run as
// the person's window in the Settings window's workspace and decided by the kernel. No preload
// bridge names this plugin.
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { LocalApiSettingsBridge } from "./api";

const made = new Map<string, LocalApiSettingsBridge>();
/** One instance per workspace, so the page's effects see a stable bridge. */
export function localApiActions(workspaceId = ""): LocalApiSettingsBridge {
  const run = <T,>(name: string, params: Record<string, unknown> = {}) => bridge().action<T>(name, { workspaceId, ...params });
  let actions = made.get(workspaceId);
  if (!actions) made.set(workspaceId, actions = {
    status: () => run("api.status"),
    configure: (configuration) => run("api.configure", { enabled: configuration.enabled, port: configuration.port }),
    issue: (name, grant) => run("api.clients.issue", { name, grant }),
    revoke: async (id) => { await run("api.clients.revoke", { id }); },
    update: (id, grant) => run("api.clients.update", { id, grant }),
    catalogue: async () => (await bridge().actions(workspaceId)).actions.map((a) => ({ name: a.name, title: a.title })),
    stopSession: async (id) => { await run("api.sessions.stop", { id }); },
    activity: (clientId) => run("api.clients.activity", { clientId }),
  });
  return actions;
}
