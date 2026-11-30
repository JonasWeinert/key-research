import { createRoot } from "react-dom/client";
import { SettingsFrame } from "./Settings";
import LocalApiSettings from "./LocalApiSettings";
import { GlobalDrawerHost } from "./GlobalDrawer";
import type { LocalApiSettingsBridge, LocalApiStatus } from "../shared/local-api";
import "./chrome-tokens.css";
import "./native.css";
import "./chrome.css";
import "./shell.css";
import "./mac-shell.css";
const query = new URLSearchParams(location.search);
document.documentElement.dataset.theme = query.get("theme") === "dark" ? "dark" : "light";
const noop = () => {};
const state: LocalApiStatus = { configuration: { enabled: query.get("state") !== "off", port: 47616 }, listening: query.get("state") !== "off", clients: [{ id: "sample", name: "Research assistant", createdAt: "2026-11-30T00:00:00Z", grant: { readOnly: true, workspaceIds: ["research"], actionNames: null, preapprovedWrites: false, fileRoots: [] } }] };
const api: LocalApiSettingsBridge = {
  status: async () => structuredClone(state),
  configure: async configuration => { state.configuration = configuration; state.listening = configuration.enabled; return structuredClone(state); },
  issue: async (name, grant) => { const client = { id: "new", name, grant, createdAt: "2026-11-30T00:00:00Z" }; state.clients.push(client); return { client, token: "key_specimen_token_is_not_a_real_credential_000000" }; },
  revoke: async id => { state.clients = state.clients.filter(client => client.id !== id); },
};
Object.assign(window, { key: { automation: true, localApi: api, on: () => noop } });
createRoot(document.getElementById("root")!).render(<main className="key-shell key-ui-root">
  <SettingsFrame label="Key Settings" title={<strong>Key Settings</strong>} scope="Applies to Key on this Mac" groups={[[{ id: "local-api", label: "Local API", icon: "key", keywords: "" }]]} section="local-api" onSection={noop} elsewhere={{ label: "Workspace Settings", sections: [], open: noop }} onClose={noop}>
    <LocalApiSettings workspaces={[{ id: "research", name: "Research", root: "/sample/research" }, { id: "writing", name: "Writing", root: "/sample/writing" }]} api={api} />
  </SettingsFrame><GlobalDrawerHost />
</main>);
