// Sandboxed plugins' surfaces in the shell (plugins.md §4.3): the Reading Log example
// (plugins/examples/reading-log) placed at the sidebar, the inspector, the drawer and the
// agent-sidebar edge, its view's opener, and Key's confirmation sheet for its destructive call.
// The plugin's own code runs in the page on @key/plugin-ui's runtime, against a mocked kernel;
// the shell's real contribution points, kit renderer and sheet draw it. `?theme=dark`, `?sheet=1`.
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { runPlugin } from "@key/plugin-ui";
import type { FromPlugin, ToPlugin } from "@key/plugin-ui/protocol";
import readingLog from "../../../../../../plugins/examples/reading-log/src/index";
import manifest from "../../../../../../plugins/examples/reading-log/manifest.json";
import { ContributedHosts } from "./contributions/hosts";
import { EdgePanels, StackedPanels, usePanels } from "./contributions/panels";
import { ContributedSidebar } from "./contributions/sidebar";
import { GlobalDrawerHost } from "./GlobalDrawer";
import { Icon } from "./icons";
import { setShellContext } from "./item-actions";
import type { Invoke } from "./library-api";
import { registerSandboxedPlugins } from "./plugin-ui/register";
import type { ConfirmRequest } from "./plugin-ui/ConfirmSheet";
import "@key/design-system/styles.css";
import "./chrome-tokens.css";
import "./design-shell.css";
import "./native.css";
import "./chrome.css";
import "./shell.css";
import "./mac-shell.css";
import "./shell/layout.css";
import "./inspector.css";
import "./plugin-surfaces-specimen.css";

const query = new URLSearchParams(location.search);
document.documentElement.dataset.theme = query.get("theme") === "dark" ? "dark" : "light";
const noop = () => {};
const workspaceId = "w1";
const PLUGIN = manifest.id;
const sources: Record<string, { id: string; title: string; year: number; creators: { family: string }[]; filePath?: string; pages?: string }> = {
  s1: { id: "s1", title: "Attention and effort in reading long texts", year: 2019, creators: [{ family: "Kahneman" }], filePath: "/papers/attention.pdf", pages: "201–236" },
  s2: { id: "s2", title: "A note on skimming", year: 2021, creators: [{ family: "Rayner" }] },
  s3: { id: "s3", title: "Eye movements in reading and information processing", year: 1998, creators: [{ family: "Rayner" }] },
};
const day = "2026-12-03";
const sessions = [
  { item: "key://source/s1", minutes: 30, at: `${day}T09:10:00Z` },
  { item: "key://note/n1", minutes: 15, at: `${day}T08:40:00Z` },
  { item: "key://source/s3", minutes: 25, at: "2026-12-02T16:05:00Z" },
];
const b64 = (text: string) => btoa(unescape(encodeURIComponent(text)));

// The mocked kernel, answering the plugin's calls as `plugin:com.example.reading-log`.
function kernel(method: string, params: Record<string, unknown>): unknown {
  switch (method) {
    case "data.record.list": return params.collection === "sessions" ? { records: sessions.map((data, i) => ({ id: `r${i}`, data, revision: 1 })), cursor: null } : { records: [], cursor: null };
    case "data.record.get": case "data.field.get": return null;
    case "settings.get": return { dailyGoal: 60 };
    case "events.publish": return null;
    case "actions.run": {
      const { name, params: p } = params as { name: string; params: { id?: string } };
      if (name === "library.source.get") return sources[p.id ?? ""] ?? null;
      throw Object.assign(new Error(`No ${name} here`), { code: "unknown_action" });
    }
    case "net.fetch": return { status: 200, headers: [], body: b64(JSON.stringify({ message: { items: [{ title: ["Attention and effort"], DOI: "10.1037/0033-295X.80.4.237" }] } })) };
  }
  throw Object.assign(new Error(`No ${method} here`), { code: "unknown_action" });
}

// The worker side, in the page: one plugin instance on a channel.
let toPlugin: (message: ToPlugin) => void = noop;
const surfaces = new Map<string, (message: unknown) => void>();
let onSurface: (message: unknown) => void = noop;
runPlugin(readingLog, {
  post: (message: FromPlugin) => {
    if (message.t === "call")
      void Promise.resolve().then(() => kernel(message.method, (message.params ?? {}) as Record<string, unknown>)).then(
        (result) => toPlugin({ t: "reply", id: message.id, ok: true, result: (result ?? null) as never }),
        (error: Error & { code?: string }) => toPlugin({ t: "reply", id: message.id, ok: false, error: { code: error.code ?? "execution_failed", message: error.message } }),
      );
    else if (message.t === "ui.commit") onSurface({ t: "patch", surface: message.surface, patches: message.patches });
    else if (message.t === "ui.value") onSurface({ t: "value", surface: message.surface, value: message.value, done: message.done });
    else if (message.t === "ui.error") onSurface({ t: "error", surface: message.surface, message: message.message });
  },
  listen: (handler) => { toPlugin = handler; },
});
toPlugin({ t: "activate", plugin: { id: PLUGIN, version: manifest.version } });

let confirm: (request: unknown) => void = noop;
const pageThumb = `data:image/svg+xml;base64,${b64(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320"><rect width="240" height="320" fill="#fff"/><rect x="24" y="30" width="150" height="10" fill="#333"/>${Array.from({ length: 16 }, (_, i) => `<rect x="24" y="${64 + i * 14}" width="${i % 5 === 4 ? 120 : 192}" height="5" fill="#aaa"/>`).join("")}</svg>`)}`;
Object.assign(window, {
  key: {
    automation: true, on: () => noop, actionWindowId: () => 1,
    action: async (name: string, params: { id?: string }) => {
      if (name === "ui.overlay.open") return { frames: [] };
      if (name === "library.source.get") return sources[params.id ?? ""] ?? null;
      if (name === "note.get") return { id: "n1", title: "Notes on skimming", body: "Skimming trades depth for coverage." };
      return {};
    },
    thumbnail: async () => pageThumb,
    pluginUi: {
      plugins: async () => [{ id: PLUGIN, name: manifest.name, version: manifest.version, contributes: manifest.contributes, permissions: manifest.permissions }],
      mount: (surface: string, _pluginId: string, render: string, props: unknown) => {
        surfaces.set(surface, noop);
        onSurface({ t: "state", surface, state: "running" });
        toPlugin({ t: "ui.mount", surface, render, props: props as never });
      },
      update: (surface: string, props: unknown) => toPlugin({ t: "ui.update", surface, props: props as never }),
      unmount: (surface: string) => toPlugin({ t: "ui.unmount", surface }),
      event: (surface: string, handler: string, args: unknown[]) => toPlugin({ t: "ui.event", surface, handler, args: args as never }),
      action: async () => ({ ok: true }), menu: async () => ({ ok: true }), restart: noop,
      settings: async () => ({ dailyGoal: 60 }), asset: async () => null, webview: noop,
      onMessage: (callback: (message: unknown) => void) => { onSurface = callback; return noop; },
      onConfirm: (callback: (request: unknown) => void) => { confirm = callback; return noop; },
      answerConfirm: noop,
    },
  },
});
const invoke = (() => Promise.reject(new Error("No library in the specimen"))) as unknown as Invoke;
setShellContext({ invoke, workspaceId });
localStorage.setItem("key.tips", JSON.stringify({ off: true, seen: [] }));
for (const id of ["com.example.reading-log.selection", "com.example.reading-log.sessions", "com.example.reading-log.lookup"]) localStorage.setItem(`key.panel.${id}.open`, "true");
localStorage.setItem("key.panels.bottom.height", "270");

const sheet: ConfirmRequest = {
  id: 1, pluginId: PLUGIN, pluginName: manifest.name, action: "plugin.data.delete",
  title: "Allow “Reading Log” to delete plugin data?",
  message: "Reading Log wants to run “Delete plugin data” in “Thesis”. It changes or removes data in a way the plugin can’t take back. Key asks each time.",
  workspace: "Thesis", confirm: "Allow", destructive: true,
};

function Specimen() {
  const [ready, setReady] = useState(false);
  useEffect(() => void registerSandboxedPlugins().then(() => setReady(true)), []);
  useEffect(() => { if (ready && query.get("sheet") === "1") setTimeout(() => confirm(sheet), 50); }, [ready]);
  const when = { view: "sources" };
  const drawer = usePanels("drawer", when), edge = usePanels("agentSidebar", when), inspector = usePanels("inspector", when);
  const panelCx = { workspaceId, content: { section: "sources" }, selection: ["s1"] };
  const sidebarCx = { invoke, workspaceId, workspaceName: "Thesis", content: { section: "sources" }, refreshKey: 0, height: 600, openContent: noop, fail: noop };
  return (
    <main className="key-shell key-ui-root kx-surfaces-specimen" data-ready={ready || undefined}>
      <aside className="key-sidebar kx-specimen-sidebar">
        <div className="kx-specimen-workspace"><Icon name="books" size={14} /><strong>Thesis</strong></div>
        {ready && <div className="kx-sidebar-scroll"><ContributedSidebar cx={sidebarCx} /></div>}
      </aside>
      <section className="kx-specimen-main">
        <div className="kx-specimen-content">
          <header><h2>Sources</h2></header>
          <ul className="kx-specimen-rows">
            {Object.values(sources).map((s) => (
              <li key={s.id} aria-selected={s.id === "s1"}><Icon name="filePdf" size={14} /><span>{s.title}</span><small>{s.creators[0].family} · {s.year}</small></li>
            ))}
          </ul>
        </div>
        {ready && <EdgePanels state={drawer} dock="bottom" cx={panelCx} />}
      </section>
      <div className="kx-dock" data-side="right">
        {ready && <EdgePanels state={edge} dock="right" cx={panelCx} />}
        <div className="kx-dock-inspector">
          <aside className="kx-inspector-panel key-ui-root" aria-label="Inspector">
            <div className="kx-inspector-panel-bar"><span>Inspector</span></div>
            <div className="kx-inspector-panel-scroll">
              {ready && <StackedPanels state={inspector} cx={panelCx} />}
            </div>
          </aside>
        </div>
      </div>
      <ContributedHosts slot="app.end" cx={{ invoke, workspaceId, workspaces: [] }} />
      <GlobalDrawerHost />
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Specimen />);
