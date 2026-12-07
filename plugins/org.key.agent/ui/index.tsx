// org.key.agent in the renderer (docs/architecture/plugins.md §8): the inspector's Agent tab (A),
// the bottom panel (E), a thread as a tab and the agent window (the `agent` view, D), the ask
// bar (B: a field in the title band, answers in a strip under it), the floating card (C, an
// app host), the status item, the palette commands and its section of Settings › Agents. The shell draws each of them through its contribution
// points; nothing in the shell names the agent.
import { contributeActivityItem } from "../../../apps/key-office/apps/key/src/renderer/contributions/activity";
import { contributeHost } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { contributeMenu, type PaletteContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { contributePanel, useWindowPanelContext, type PanelContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/panels";
import { contributeStatusItem } from "../../../apps/key-office/apps/key/src/renderer/contributions/status";
import { contributeView } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { contributeSettingsSection } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import { AgentSidebar, AgentTab, AgentWindowPage, openAgentWindow, ReaderAgent } from "./AgentSurfaces";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { AGENT_READER, type AgentReader } from "./api";
import { AgentAskField, AgentAskStrip, AgentButton, AgentOverlays, agentShown, BOTTOM_PANEL, INSPECTOR_PANEL, toggleAgent, useAgentStatus } from "./AgentPlacements";
import { AgentSettings } from "./AgentSettings";
import { agentContext } from "./agent-context";
import { agentApi, type AgentApi } from "./useAgent";

export { agentContext };

const OWNER = "org.key.agent";

/** A docked agent sees the window's reader too (the inspector's own context leaves it out), so a
 *  library PDF in front counts as its open source. */
function DockedAgent({ api, cx, surface }: { api: AgentApi; cx: PanelContext; surface: string }) {
  const windowCx = useWindowPanelContext();
  const reader = cx.reader ?? (windowCx?.workspaceId === cx.workspaceId ? windowCx?.reader : undefined);
  return <AgentSidebar api={api} context={agentContext({ ...cx, reader })} onClose={cx.close} surface={surface} />;
}
// The window's bridge or a stand-in (specimens).
const available = () => Boolean((window as unknown as { keyAgent?: unknown; key?: unknown }).keyAgent ?? (window as unknown as { key?: unknown }).key);

// A: the inspector's Info | Agent tab.
contributePanel(OWNER, { id: INSPECTOR_PANEL, title: "Agent", icon: "sparkle", location: "inspector", ui: { kind: "native", component: "AgentSidebar" } }, {
  width: 300,
  tab: true,
  available,
  render: (cx) => {
    const api = agentApi();
    return api ? <DockedAgent api={api} cx={cx} surface="inspector" /> : null;
  },
});

// E: docked across the bottom of the content, under a reader or editor.
contributePanel(OWNER, { id: BOTTOM_PANEL, title: "Agent", icon: "sparkle", location: "drawer", ui: { kind: "native", component: "AgentSidebar" } }, {
  width: 0,
  available,
  render: (cx) => {
    const api = agentApi();
    return api ? <DockedAgent api={api} cx={cx} surface="bottom" /> : null;
  },
});

// In a reader: a tab of its side panel, beside Details and References (the PDF's and the web
// page's panels draw it through this seam).
provideSeam<AgentReader>(OWNER, AGENT_READER, { ReaderAgent });

// D: a thread as a tab (`{ section: "view", view: "agent", key: <thread> }`), and the agent
// window main opens as a page (`#view/agent/<workspace>/<thread>`).
contributeView<{ key?: string }>(OWNER, { id: "agent", title: "Agent", icon: "sparkle", ui: { kind: "native", component: "AgentWindow" } }, (cx) => {
  if (cx.viewId.startsWith("page:")) return <AgentWindowPage />;
  const api = agentApi();
  return api ? <AgentTab api={api} cx={cx} /> : null;
});

// B: the ask field in the title band, and its answers in a strip under it that pushes the
// content down. C: the floating card, over the window.
contributeHost(OWNER, { id: "agent-ask", slot: "app.title", order: 40, when: "workspace.open" }, { render: () => <AgentAskField /> });
contributeHost(OWNER, { id: "agent-button", slot: "app.title", order: 41, when: "workspace.open" }, { render: () => <AgentButton /> });
contributeHost(OWNER, { id: "agent-ask-answers", slot: "content.top", order: 40, when: "workspace.open" }, { render: () => <AgentAskStrip /> });
contributeHost(OWNER, { id: "agent-overlays", slot: "app.end", order: 40, when: "workspace.open" }, { render: () => <AgentOverlays /> });

// The status bar: a thread working or waiting for you.
contributeStatusItem(OWNER, { id: "agent", order: 360, when: "workspace.open" }, { use: useAgentStatus });

contributeMenu<PaletteContext>(OWNER, { menu: "palette", action: "agent.panel.toggle", title: "Show agent", icon: "sparkle", order: 0 }, {
  label: () => (agentShown() ? "Hide agent" : "Show agent"),
  keywords: "agent codex claude acp assistant ai thread ask",
  run: (cx) => toggleAgent(cx.workspaceId),
});
contributeMenu<PaletteContext>(OWNER, { menu: "palette", action: "agent.thread.newTab", title: "New agent thread in the agent window", icon: "sparkle", order: 1 }, {
  keywords: "agent thread window desk new codex claude",
  run: (cx) => void (cx.workspaceId && openAgentWindow(cx.workspaceId, null).catch(() => undefined)),
});

// Settings › Agents (the shell's page): the agent's section. Which
// agents are installed is app-wide (`scope: "app"` actions): no workspace is named.
contributeSettingsSection(OWNER, "app", "agents", "agent", 0, ({ workspaceId, workspaces, onSection }) => {
  const api = agentApi();
  return api ? <AgentSettings api={api} workspaceId={workspaceId} workspaces={workspaces} onSection={onSection} /> : null;
});

// The activity bar's Agent: shows and hides it where it lives.
contributeActivityItem(OWNER, { id: "agent", title: "Agent", icon: "sparkle", order: 700, when: "workspace.open" }, {
  current: () => agentShown(),
  run: (cx) => toggleAgent(cx.workspaceId),
});
