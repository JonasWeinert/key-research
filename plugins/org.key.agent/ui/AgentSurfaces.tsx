// The agent where the app shows it: the shell's agent sidebar panel and the agent window
// (index.html#view/agent, opened by main/plugin.ts); ui/index.tsx contributes both.
import { useCallback, useEffect, useMemo, useState } from "react";
import "./agent.css";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import type { IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { AgentPanel, AgentWindow } from "./AgentViews";
import type { ContextChip, MentionSearch } from "./Composer";
import { agentApi, useAgent, type AgentApi, type AgentViewContext, type Attachment } from "./useAgent";

/** The sidebar's width: its default, and the range its edge can be dragged through. */
export const AGENT_SIDEBAR_WIDTH = 380;
export const AGENT_SIDEBAR_MIN = 300;
export const AGENT_SIDEBAR_MAX = 720;

const VIEW_LABEL: Record<string, { label: string; icon: IconName }> = {
  home: { label: "Home", icon: "home" },
  library: { label: "Library", icon: "books" },
  database: { label: "Database", icon: "database" },
  source: { label: "Open source", icon: "doc" },
  note: { label: "Open note", icon: "note" },
  document: { label: "Open document", icon: "fileDoc" },
  files: { label: "Open file", icon: "folder" },
  terminal: { label: "Terminal", icon: "chip" },
};
const KIND_ICON: Record<string, IconName> = { source: "doc", note: "note", canvas: "canvas", record: "database", file: "folder", person: "person", venue: "journal", topic: "topic", tag: "tag" };

/** @-mentions: Key's title search (library.find), as attachments with key:// links. */
export function keySearch(workspaceId: string): MentionSearch {
  return async (query) => {
    const found = await libraryAction("library.find", { workspaceId, text: query, phase: "titles", titlesOnly: true, limit: 8 } as never);
    return (found.titles ?? []).map((item): Attachment => ({
      id: `${item.kind}:${item.id}`, kind: "item", title: item.title, href: `key://${item.kind}/${encodeURIComponent(item.id)}`, icon: KIND_ICON[item.kind] ?? "doc",
    }));
  };
}

/** What the agent sees as chips: the view and the selection, each of which the user can withhold. */
function useContextChips(context: AgentViewContext) {
  const [hidden, setHidden] = useState<{ view: string | null; selection: string | null }>({ view: null, selection: null });
  const viewKey = `${context.view}:${context.activeResourceId ?? ""}`;
  const selectionKey = context.selection?.resourceIds.join(",") ?? "";
  // A new view or selection is shown again; withholding applies to what was there.
  const viewHidden = hidden.view === viewKey;
  const selectionHidden = hidden.selection === selectionKey;
  const shared: AgentViewContext = useMemo(() => ({
    ...context,
    ...(viewHidden ? { view: "home", documentKind: null, activeResourceId: null } : {}),
    ...(selectionHidden ? { selection: null } : {}),
  }), [context, viewHidden, selectionHidden]);
  const chips: ContextChip[] = [];
  const view = VIEW_LABEL[context.view];
  if (view && context.view !== "home" && !viewHidden) {
    chips.push({ id: "view", icon: view.icon, label: view.label, title: "The agent sees this view and gets the tools that fit it", onRemove: () => setHidden((h) => ({ ...h, view: viewKey })) });
  }
  const count = context.selection?.resourceIds.length ?? 0;
  if (count && !selectionHidden) {
    chips.push({ id: "selection", icon: "checklist", label: count === 1 ? "1 selected item" : `${count} selected items`, title: "The agent sees what you selected", onRemove: () => setHidden((h) => ({ ...h, selection: selectionKey })) });
  }
  return { shared, chips };
}

export function AgentSidebar({ api, context, onClose }: { api: AgentApi; context: AgentViewContext; onClose: () => void }) {
  const { shared, chips } = useContextChips(context);
  const agent = useAgent(api, shared, { remember: true });
  const search = useMemo(() => keySearch(context.workspaceId), [context.workspaceId]);
  const openWindow = useCallback(() => void api.openWindow(context.workspaceId, agent.selected), [api, context.workspaceId, agent.selected]);
  return (
    <div className="kx-agent-dock">
      <AgentPanel agent={agent} context={chips} search={search} onClose={onClose} onOpenWindow={openWindow} />
    </div>
  );
}

/** `#view/agent/<workspace>/<thread>` */
const fromHash = () => {
  const [, , workspaceId = "", threadId = ""] = location.hash.split("/").map(decodeURIComponent);
  return { workspaceId, threadId };
};

function WindowSurface({ api }: { api: AgentApi }) {
  const [{ workspaceId, threadId }] = useState(fromHash);
  const [context] = useState<AgentViewContext>(() => ({ workspaceId, view: "agent", documentKind: null, activeResourceId: null, selection: null }));
  const agent = useAgent(api, context);
  const search = useMemo(() => keySearch(workspaceId), [workspaceId]);
  useEffect(() => { if (threadId) void agent.open(threadId); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <AgentWindow agent={agent} search={search} />;
}

export function AgentWindowPage() {
  const api = agentApi(fromHash().workspaceId);
  return api ? <WindowSurface api={api} /> : null;
}
