import { createRoot } from "react-dom/client";
import { SettingsFrame } from "../../../apps/key-office/apps/key/src/renderer/Settings";
import LocalApiSettings from "../ui/LocalApiSettings";
import { GlobalDrawerHost } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import type { LocalApiSettingsBridge, LocalApiStatus } from "../ui/api";
import "../../../apps/key-office/apps/key/src/renderer/chrome-tokens.css";
import "../../../apps/key-office/apps/key/src/renderer/native.css";
import "../../../apps/key-office/apps/key/src/renderer/chrome.css";
import "../../../apps/key-office/apps/key/src/renderer/shell.css";
import "../../../apps/key-office/apps/key/src/renderer/mac-shell.css";
const query = new URLSearchParams(location.search);
document.documentElement.dataset.theme = query.get("theme") === "dark" ? "dark" : "light";
const noop = () => {};
const view = query.get("state") ?? "clients";
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const state: LocalApiStatus = view === "off"
  ? { configuration: { enabled: false, port: 47616 }, listening: false, clients: [], activity: {} }
  : {
    configuration: { enabled: true, port: 47616 }, listening: true,
    clients: [
      { id: "assistant", name: "Research assistant", createdAt: "2026-11-30T00:00:00Z", grant: { readOnly: true, workspaceIds: ["research"], actionNames: null, preapprovedDestructive: false, os: [], openExternalUrl: false, fileRoots: [] } },
      { id: "cli", name: "key on MacBook Pro", kind: "cli", createdAt: "2026-11-30T00:00:00Z", grant: { readOnly: false, workspaceIds: null, actionNames: null, preapprovedDestructive: false, os: ["openWith"], openExternalUrl: true, fileRoots: ["/sample/documents"] } },
      { id: "writer", name: "Writing agent", createdAt: "2026-11-30T00:00:00Z", grant: { readOnly: false, workspaceIds: ["writing"], actionNames: ["note.*", "library.source.get", "office.*"], preapprovedDestructive: false, os: [], openExternalUrl: false, fileRoots: [] } },
    ],
    activity: { assistant: { streams: 1, lastSeenAt: minutesAgo(0) }, cli: { streams: 0, lastSeenAt: minutesAgo(12) } },
    sessions: [{ id: "s1", name: "Tidy the methods section citations", workspaceId: "research", startedAt: minutesAgo(7), fileRoots: ["/sample/Thesis"] }],
  };
const api: LocalApiSettingsBridge = {
  status: async () => structuredClone(state),
  configure: async configuration => { state.configuration = configuration; state.listening = configuration.enabled; return structuredClone(state); },
  issue: async (name, grant) => { const client = { id: "new", name, grant, createdAt: "2026-11-30T00:00:00Z" }; state.clients.push(client); return { client, token: "key_specimen_token_is_not_a_real_credential_000000" }; },
  revoke: async id => { state.clients = state.clients.filter(client => client.id !== id); },
  stopSession: async id => { state.sessions = state.sessions?.filter(session => session.id !== id); },
  activity: async id => id !== "assistant" ? [] : [
    { seq: 9, at: Date.now() - 40_000, caller: "api:client:assistant", action: "library.source.search", workspaceId: "research", via: "mcp", outcome: "ok" },
    { seq: 8, at: Date.now() - 95_000, caller: "api:client:assistant", action: "library.source.get", workspaceId: "research", via: "mcp", outcome: "ok" },
    { seq: 6, at: Date.now() - 4 * 60_000, caller: "api:client:assistant", action: "note.save", workspaceId: "research", via: "mcp", outcome: "refused", code: "scope_denied" },
    { seq: 4, at: Date.now() - 11 * 60_000, caller: "api:client:assistant", action: "library.summary.get", workspaceId: "research", via: "rest", outcome: "ok" },
    { seq: 2, at: Date.now() - 26 * 60_000, caller: "api:client:assistant", action: "ui.tab.open", workspaceId: "research", via: "rest", outcome: "error", code: "target_unavailable" },
  ],
};
// The settings window is an overlay the shell leases from main (ui.overlay.open); the specimen grants it.
Object.assign(window, { key: { automation: true, localApi: api, on: () => noop, actionWindowId: () => 1, action: async (name: string) => (name === "ui.overlay.open" ? { frames: [] } : {}) } });
localStorage.setItem("key.tips", JSON.stringify({ off: true, seen: [] }));
createRoot(document.getElementById("root")!).render(<main className="key-shell key-ui-root">
  <SettingsFrame label="Key Settings" title={<strong>Key Settings</strong>} scope="Applies to Key on this Mac" groups={[[{ id: "local-api", label: "Local API", icon: "key", keywords: "" }]]} section="local-api" onSection={noop} elsewhere={{ label: "Workspace Settings", sections: [], open: noop }} onClose={noop}>
    <LocalApiSettings workspaces={[{ id: "research", name: "Research", root: "/sample/research" }, { id: "writing", name: "Writing", root: "/sample/writing" }]} api={api} />
  </SettingsFrame><GlobalDrawerHost />
</main>);
