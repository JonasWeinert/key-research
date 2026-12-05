// Static specimen of the agent in Key's shell, over a mocked window.keyAgent. The panel is
// drawn as the inspector's Agent tab (the shell's CSS, the `panels` point's `tab` panel at
// `inspector`) and the window through ContributedPage, as index.html#view/agent opens it.
// ?view=window|panel &state=<fixture> &theme=light|dark &panel=<sidebar width>
// window.__agent.play(events, ms) streams events into the open thread (scripts/agent-specimen.cjs).
import type { CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import { List, ListRow } from "@key/design-system";
import "../../../apps/key-office/apps/key/src/renderer/chrome-tokens.css";
import "@key/design-system/styles.css";
import "../../../apps/key-office/apps/key/src/renderer/design-shell.css";
import "../../../apps/key-office/apps/key/src/renderer/native.css";
import "../../../apps/key-office/apps/key/src/renderer/chrome.css";
import "../../../apps/key-office/apps/key/src/renderer/shell.css";
import "../../../apps/key-office/apps/key/src/renderer/inspector.css";
import "../../../apps/key-office/apps/key/src/renderer/inspector-tabs.css";
import "../../../apps/key-office/apps/key/src/renderer/mac-shell.css";
import "../../../apps/key-office/apps/key/src/renderer/menu.css";
import { usePanels } from "../../../apps/key-office/apps/key/src/renderer/contributions/panels";
import { ContributedPage } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { FIXTURES, PROVIDERS, THREADS, streamOf } from "./specimen-fixtures";
import type { Entry, Event } from "./model";
import type { AgentApi } from "./useAgent";

const params = new URLSearchParams(location.search);
const view = params.get("view") ?? "window";
const state = params.get("state") ?? "approval";
document.documentElement.dataset.theme = params.get("theme") === "dark" ? "dark" : "light";

const listeners = new Set<(message: { threadId: string; event: Event }) => void>();
const calls: { method: string; args: unknown[] }[] = [];
const record = (method: string, ...args: unknown[]) => { calls.push({ method, args }); };
const fixture = FIXTURES[state] ?? FIXTURES.approval;
const noProviders = state === "setup";
const providers = PROVIDERS.map((p) => (noProviders && p.id !== "acp" ? { ...p, available: false, version: null, path: null, install: p.id === "codex"
  ? { summary: "", command: "npm install -g @openai/codex", url: "https://developers.openai.com/codex/cli" }
  : { summary: "", command: "curl -fsSL https://claude.ai/install.sh | bash", url: "https://docs.anthropic.com/en/docs/claude-code/setup" } } : p));
const threads = state === "setup" || state === "new" ? [] : THREADS;

const api: AgentApi = {
  providers: async () => providers,
  threads: async () => threads,
  thread: async (id) => ({ session: { id, title: THREADS.find((t) => t.id === id)?.title ?? "New thread", contextRevision: 1 }, entries: fixture.entries, running: Boolean(fixture.running) }),
  create: async (o) => { record("create", o); return { session: { id: "t1" } }; },
  send: async (id, text) => { record("send", id, text); return undefined; },
  interrupt: async (id) => { record("interrupt", id); return undefined; },
  respond: async (...args) => { record("respond", ...args); return undefined; },
  context: async () => ({ contextRevision: 1 }),
  installHelp: async () => undefined,
  openWindow: async () => undefined,
  rename: async (...args) => { record("rename", ...args); },
  archive: async (...args) => { record("archive", ...args); },
  remove: async (...args) => { record("remove", ...args); },
  configure: async (...args) => { record("configure", ...args); return {}; },
  openLink: async (url) => { record("openLink", url); },
  onEvent: (callback) => { listeners.add(callback); return () => listeners.delete(callback); },
};
(window as unknown as { keyAgent: AgentApi }).keyAgent = api;
// Key's own bridge, for @-mentions (library.find over titles).
const library = [
  { kind: "source", id: "s3", title: "Peer effects with random assignment: results for Dartmouth roommates" },
  { kind: "source", id: "s1", title: "Peer effects in the classroom: evidence from random assignment" },
  { kind: "note", id: "n12", title: "Identification notes" },
  { kind: "source", id: "s6", title: "Peer effects in academic outcomes: evidence from a natural experiment" },
];
(window as unknown as { key: unknown }).key = {
  action: async (name: string, params: { text?: string }) => {
    if (name !== "library.find") throw new Error(`No ${name} in the specimen`);
    const q = (params.text ?? "").toLowerCase();
    return { titles: library.filter((item) => item.title.toLowerCase().includes(q)), text: [], meaning: [], pending: false, semantic: false };
  },
};

/** For the capture script: stream events into the thread, `ms` apart (0: one frame each). */
const emit = (event: Event) => { for (const l of listeners) l({ threadId: "t1", event }); };
(window as unknown as { __agent: unknown }).__agent = {
  calls,
  emit,
  stream: streamOf,
  play: (events: Entry[], ms = 16) => new Promise<void>((resolve) => {
    let i = 0;
    const tick = () => {
      if (i >= events.length) return resolve();
      emit(events[i++] as Event);
      if (ms) setTimeout(tick, ms); else requestAnimationFrame(tick);
    };
    tick();
  }),
};

// The panel is open on the workspace's last thread; the window opens on the hash's thread.
const open = state !== "setup" && state !== "new";
try {
  localStorage.clear();
  localStorage.setItem("key.panel.agent.open", "true");
  if (params.get("panel")) localStorage.setItem("key.panel.agent.width", params.get("panel")!);
  if (open) localStorage.setItem("key.agent.thread.w", "t1");
} catch { /* private mode */ }
history.replaceState(null, "", `${location.search}#view/agent/w/${open ? "t1" : ""}`);

const sources = [
  ["Peer effects in the classroom: evidence from random assignment", "Sacerdote · 2001"],
  ["Identification of endogenous social effects: the reflection problem", "Manski · 1993"],
  ["Peer effects with random assignment: results for Dartmouth roommates", "Sacerdote · 2001"],
  ["Estimating peer effects on achievement", "Hoxby · 2000"],
  ["The economics of social networks", "Jackson · 2008"],
  ["Peer effects in academic outcomes: evidence from a natural experiment", "Zimmerman · 2003"],
];

const PANEL_WIDTH = Number(params.get("panel")) || 360;

/** The shell around the panel: Key's sidebar, a library tab and the inspector on its Agent tab. */
function Shell() {
  const inspector = usePanels("inspector", { view: "sources" });
  const tab = inspector.here.find((p) => p.native.tab);
  const edge = { width: PANEL_WIDTH };
  return (
    <div className="key-shell" data-sidebar="open" style={{ "--kx-sidebar-width": "232px", height: "100vh" } as CSSProperties}>
      <aside className="key-sidebar key-ui-root">
        <div className="kx-sidebar-titlebar" />
        <div className="kx-sidebar-scroll">
          <nav className="kx-nav" aria-label="Main">
            {([["search", "Search"], ["books", "Library"], ["inbox", "Inbox"], ["note", "Notes"], ["database", "Databases"]] as const).map(([icon, label], i) => (
              <button key={label} className="kx-nav-item" aria-current={i === 1 ? "page" : undefined}><Icon name={icon} /><span>{label}</span></button>
            ))}
          </nav>
        </div>
      </aside>
      <div className="key-shell-body key-ui-root" style={{ right: edge.width }}>
        <div style={{ position: "absolute", inset: `40px ${edge.width}px 0 var(--kx-sidebar-width)`, background: "var(--kx-bg)", overflow: "hidden" }}>
          <List separators aria-label="Sources">
            {sources.map(([title, detail], i) => <ListRow key={title} selected={i === 2 || i === 3} detail={detail} leading={<Icon name="doc" />}>{title}</ListRow>)}
          </List>
        </div>
      </div>
      <aside className="kx-inspector-panel key-ui-root" aria-label="Inspector" style={{ "--kx-inspector-width": `${PANEL_WIDTH}px` } as CSSProperties}>
        <div className="kx-inspector-panel-bar">
          <div className="kx-inspector-tabs" role="tablist" aria-label="Inspector">
            <button type="button" role="tab" aria-selected={false} className="kx-inspector-tab">Info</button>
            <button type="button" role="tab" aria-selected className="kx-inspector-tab">Agent</button>
          </div>
        </div>
        <div className="kx-inspector-tab-body" role="tabpanel" aria-label="Agent">
          {tab?.native.render({ workspaceId: "w", content: { section: "sources" }, selection: ["s3", "s4"], close: () => {} })}
        </div>
      </aside>
    </div>
  );
}

// The plugin registers its panel and view once window.keyAgent exists.
void import("./index").then(() =>
  createRoot(document.getElementById("root")!).render(view === "panel" ? <Shell /> : <div style={{ height: "100vh" }}><ContributedPage hash={location.hash} /></div>));
