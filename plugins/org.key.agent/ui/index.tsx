// org.key.agent in the renderer (docs/architecture/plugins.md §8): its sidebar panel, its
// window as a view, its palette command and its page in Key Settings. The shell draws each of
// them through its contribution points; nothing in the shell names the agent.
import { contributeActivityItem } from "../../../apps/key-office/apps/key/src/renderer/contributions/activity";
import { contributeMenu, type PaletteContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { contributePanel, type PanelContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/panels";
import { contributeView } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { contributeSettingsPage } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import { AGENT_SIDEBAR_MAX, AGENT_SIDEBAR_MIN, AGENT_SIDEBAR_WIDTH, AgentSidebar, AgentWindowPage } from "./AgentSurfaces";
import { AgentSettings } from "./AgentSettings";
import { agentApi, type AgentViewContext } from "./useAgent";

const OWNER = "org.key.agent";

/** The tab sections, as the views key-agent-core selects tools for. */
const VIEW_OF_SECTION: Record<string, string> = {
  home: "home",
  sources: "library", records: "library", highlights: "library", search: "library", inbox: "library", review: "library",
  person: "library", venue: "library", topic: "library", tag: "library",
  databases: "database", record: "database",
  source: "source", webpage: "source",
  note: "note", canvas: "note",
  document: "document",
  file: "files",
  terminal: "terminal",
};

/** What the agent sees: the focused view, its document and the selection. */
export function agentContext(cx: Pick<PanelContext, "workspaceId" | "content" | "documentViewId" | "selection">): AgentViewContext {
  const section = cx.content?.section;
  const ids = cx.selection.slice(0, 64);
  return {
    workspaceId: cx.workspaceId,
    view: (section && VIEW_OF_SECTION[section]) ?? "home",
    documentKind: section === "document" ? (/\.(pptx|potx|odp)$/i.test(String(cx.content?.path ?? "")) ? "pptx" : "docx") : null,
    activeResourceId: cx.documentViewId ?? null,
    selection: ids.length ? { resourceIds: ids, text: null } : null,
  };
}

contributePanel(OWNER, { id: "agent", title: "Agent", icon: "sparkle", location: "agentSidebar", ui: { kind: "native", component: "AgentSidebar" } }, {
  width: AGENT_SIDEBAR_WIDTH,
  minWidth: AGENT_SIDEBAR_MIN,
  maxWidth: AGENT_SIDEBAR_MAX,
  // The window's bridge or a stand-in (specimens); the workspace is the panel's own.
  available: () => Boolean((window as unknown as { keyAgent?: unknown; key?: unknown }).keyAgent ?? (window as unknown as { key?: unknown }).key),
  render: (cx) => {
    const api = agentApi(cx.workspaceId);
    return api ? <AgentSidebar api={api} context={agentContext(cx)} onClose={cx.close} /> : null;
  },
});

// The agent window: threads, conversation, changes and commands (main opens it as a page).
contributeView(OWNER, { id: "agent", title: "Agent", icon: "sparkle", ui: { kind: "native", component: "AgentWindow" } }, () => <AgentWindowPage />);

contributeMenu<PaletteContext>(OWNER, { menu: "palette", action: "agent.panel.toggle", title: "Show agent", icon: "sparkle", order: 0 }, {
  label: (cx) => (cx.panelOpen("agent") ? "Hide agent" : "Show agent"),
  keywords: "agent codex claude acp assistant ai thread",
  run: (cx) => cx.togglePanel("agent"),
});

contributeSettingsPage(OWNER, "app", 2, { id: "agent", label: "Agent", icon: "sparkle", after: "ai", keywords: "agent codex claude code acp coding agents threads tools permissions approvals mcp" }, (cx) => {
  // Which agents are installed is app-wide; the call names a workspace the window may use.
  const api = agentApi(cx.workspaceId ?? cx.workspaces[0]?.id ?? "");
  return api ? <AgentSettings api={api} /> : null;
});

// The activity bar's Agent: opens and closes its panel.
contributeActivityItem(OWNER, { id: "agent", title: "Agent", icon: "sparkle", order: 700, when: "workspace.open" }, {
  current: (cx) => cx.panelOpen("agent"),
  run: (cx) => cx.togglePanel("agent"),
});
