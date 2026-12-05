// What the agent sees of a window: the focused view, its document and the selection, as the
// shell tells its panels (contributions/panels.tsx PanelContext).
import type { PanelContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/panels";
import type { AgentViewContext } from "./useAgent";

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
