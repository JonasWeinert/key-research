import { createRoot } from "react-dom/client";
import { SettingsFrame } from "./Settings";
import PluginActivity from "./PluginActivity";
import { GlobalDrawerHost } from "./GlobalDrawer";
import type { ActivityRow, SchedulerActivity, SchedulerBridge } from "../shared/scheduler";
import "@key/design-system/styles.css";
import "./chrome-tokens.css";
import "./native.css";
import "./chrome.css";
import "./shell.css";
import "./mac-shell.css";
const query = new URLSearchParams(location.search);
document.documentElement.dataset.theme = query.get("theme") === "dark" ? "dark" : "light";
const noop = () => {};
const idle = query.get("state") === "idle";
const MB = 1024 * 1024;
const now = Date.UTC(2026, 10, 30, 21, 0);
const limits = { callMs: 5000, memoryMb: 32 };
const row = (plugin: string, name: string, layer: ActivityRow["layer"], state: ActivityRow["state"], cpu: number, memory: number, net: number, tokens: number, wakeups: number, residentMin: number, extra: Partial<ActivityRow> = {}): ActivityRow => ({
  plugin, name, layer, state, pausedBy: null, lastActivation: { kind: "action", name: `${plugin.split(".").pop()}.run` }, lastUsed: now, share: layer === "core" ? 100 : 10,
  cpuMsMinute: idle && layer === "core" ? cpu * 3 : cpu, cpuMsHour: cpu * 40, cpuMsTotal: cpu * 90, wallMsTotal: cpu * 120, memoryBytes: memory * MB, peakMemoryBytes: memory * MB * 1.4,
  netBytes: net, netBytesHour: net / 2, tokens, tokensHour: tokens / 3, wakeups, wakeupsHour: Math.ceil(wakeups / 4), residentMs: residentMin * 60_000,
  calls: wakeups * 30, errors: 0, overruns: 0, queued: 0, running: state === "active" ? 1 : 0, views: 0, residentRequested: null, residentGrant: null,
  limits, defaultLimits: limits, sandboxed: layer === "user", jobs: [], overBudget: null, ...extra,
});
const rows: ActivityRow[] = [
  row("org.key.search", "Search & indexing", "core", "active", 1840, 212, 0, 0, 6, 94, { lastActivation: { kind: "work" } }),
  row("org.key.databases", "Databases", "core", "idle", 96, 48, 0, 0, 3, 71, { views: 1, lastActivation: { kind: "view", name: "db-1" } }),
  row("org.key.pdf", "PDF", "core", "active", 420, 186, 0, 0, 9, 88),
  row("org.key.metadata", "Metadata", "core", "idle", 38, 6, 2_400_000, 0, 14, 52),
  row("org.key.fill", "AI property fill", "app", "active", 210, 22, 640_000, 48_200, 4, 18, { lastActivation: { kind: "job", name: "auto" }, jobs: [{ id: "auto", everySecs: 45, lastRun: now - 12_000, running: false, dueAt: now + 33_000, nextRun: now + 78_000 }] }),
  row("org.key.feeds", "Feeds", "app", "paused", 0, 0, 5_800_000, 0, 23, 12, { pausedBy: "user", jobs: [{ id: "poll", everySecs: 1800, lastRun: now - 600_000, running: false, dueAt: now + 1_200_000, nextRun: null }], lastActivation: { kind: "job", name: "poll" } }),
  row("org.key.zotero", "Zotero", "app", "unloaded", 0, 0, 380_000, 0, 2, 6, { residentRequested: "Keeps your Zotero library in sync while Key is open" }),
  row("dev.example.citegraph", "Citation Graph", "user", "active", 2950, 81, 12_000_000, 0, 41, 33, { overruns: 2, limits: { callMs: 5000, memoryMb: 32 }, overBudget: "Uses 81 MB of memory, more than twice the 24 MB it expects; 2 calls were stopped at its safety limit in the last hour", lastActivation: { kind: "event", name: "library.source.added" } }),
  row("org.key.reading", "Reading list", "app", "unloaded", 0, 0, 0, 0, 1, 2),
];
const activity: SchedulerActivity = {
  now, signals: { userIdleSecs: idle ? 780 : 4, onPower: true, lowPowerMode: false, thermal: "nominal", memory: "normal" }, borrowing: idle, pressure: "none",
  summary: idle ? "Idle Mac on power: background work uses spare capacity" : "Background work keeps to its share: you are using the Mac", slots: 12, backgroundLimit: idle ? 12 : 3, rows,
};
const api: SchedulerBridge = { activity: async () => [{ workspaceId: "w1", activity: structuredClone(activity) }], control: async () => [{ workspaceId: "w1", activity: structuredClone(activity) }] };
Object.assign(window, { key: { automation: true, scheduler: api, on: () => noop, actionWindowId: () => 1, action: async (name: string) => (name === "ui.overlay.open" ? { frames: [] } : {}) } });
localStorage.setItem("key.tips", JSON.stringify({ off: true, seen: [] }));
createRoot(document.getElementById("root")!).render(<main className="key-shell key-ui-root">
  <SettingsFrame label="Key Settings" title={<strong>Key Settings</strong>} scope="Applies to Key on this Mac" groups={[[{ id: "local-api", label: "Local API", icon: "key", keywords: "" }, { id: "command-line", label: "Command Line", icon: "chip", keywords: "" }, { id: "plugin-activity", label: "Plugin activity", icon: "activity", keywords: "" }]]} section="plugin-activity" onSection={noop} elsewhere={{ label: "Workspace Settings", sections: [], open: noop }} onClose={noop}>
    <PluginActivity api={api} interval={60_000} />
  </SettingsFrame><GlobalDrawerHost />
</main>);
