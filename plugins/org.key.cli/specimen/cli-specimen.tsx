import { createRoot } from "react-dom/client";
import { SettingsFrame } from "../../../apps/key-office/apps/key/src/renderer/Settings";
import CliSettings from "../ui/CliSettings";
import { GlobalDrawerHost } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import type { CliInstallBridge, CliInstallStatus } from "../ui/api";
import "../../../apps/key-office/apps/key/src/renderer/chrome-tokens.css";
import "../../../apps/key-office/apps/key/src/renderer/native.css";
import "../../../apps/key-office/apps/key/src/renderer/chrome.css";
import "../../../apps/key-office/apps/key/src/renderer/shell.css";
import "../../../apps/key-office/apps/key/src/renderer/mac-shell.css";
const query = new URLSearchParams(location.search);
document.documentElement.dataset.theme = query.get("theme") === "dark" ? "dark" : "light";
const noop = () => {};
const view = query.get("state") ?? "install";
const binary = "/Applications/Key.app/Contents/Resources/bin/key";
const local = { dir: "/Users/sample/.local/bin", label: "~/.local/bin", writable: true, onPath: view === "installed", installed: view === "installed" ? "key" as const : "none" as const, ...(view === "installed" ? { target: binary } : {}) };
const system = { dir: "/usr/local/bin", label: "/usr/local/bin", writable: false, onPath: true, installed: "none" as const };
const state: CliInstallStatus = { binary, shell: "zsh", locations: view === "admin" ? [system, local] : [local, system] };
const api: CliInstallBridge = {
  status: async () => structuredClone(state),
  install: async (dir) => { state.locations = state.locations.map((l) => l.dir === dir ? { ...l, installed: "key", target: binary } : l); return structuredClone(state); },
  uninstall: async (dir) => { state.locations = state.locations.map((l) => l.dir === dir ? { ...l, installed: "none" } : l); return structuredClone(state); },
};
Object.assign(window, { key: { automation: true, cliInstall: api, on: () => noop, actionWindowId: () => 1, action: async (name: string) => (name === "ui.overlay.open" ? { frames: [] } : {}) } });
localStorage.setItem("key.tips", JSON.stringify({ off: true, seen: [] }));
createRoot(document.getElementById("root")!).render(<main className="key-shell key-ui-root">
  <SettingsFrame label="Key Settings" title={<strong>Key Settings</strong>} scope="Applies to Key on this Mac" groups={[[{ id: "local-api", label: "Local API", icon: "key", keywords: "" }, { id: "command-line", label: "Command Line", icon: "chip", keywords: "" }]]} section="command-line" onSection={noop} elsewhere={{ label: "Workspace Settings", sections: [], open: noop }} onClose={noop}>
    <CliSettings api={api} />
  </SettingsFrame><GlobalDrawerHost />
</main>);
