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

const openItem = (content: PanelContext["content"]): string | null => {
  for (const key of ["sourceId", "noteId", "canvasId"]) if (typeof content?.[key] === "string" && content[key]) return content[key] as string;
  return null;
};

/** A library PDF's tab has no content spec, only its reader view (`pdf:<workspace>:<hash>`): the
 *  open item is written as this marker until useContextChips finds the source with that file. */
export const PDF_HASH = "pdf-hash:";

/** What the agent sees: the focused view, its document and the selection. */
export function agentContext(cx: Pick<PanelContext, "workspaceId" | "content" | "documentViewId" | "selection"> & { reader?: PanelContext["reader"] }): AgentViewContext {
  const section = cx.content?.section;
  const ids = cx.selection.slice(0, 64);
  if (!section && cx.reader?.kind === "pdf") {
    const hash = cx.reader.viewId.split(":").pop() ?? "";
    return { workspaceId: cx.workspaceId, view: "source", documentKind: "pdf", activeResourceId: hash ? PDF_HASH + hash : null, selection: ids.length ? { resourceIds: ids, text: null } : null };
  }
  return {
    workspaceId: cx.workspaceId,
    view: (section && VIEW_OF_SECTION[section]) ?? "home",
    documentKind: section === "document" ? (/\.(pptx|potx|odp)$/i.test(String(cx.content?.path ?? "")) ? "pptx" : "docx") : null,
    // The open item: an Office document's view, else the tab's source, note or canvas.
    activeResourceId: cx.documentViewId ?? openItem(cx.content) ?? null,
    selection: ids.length ? { resourceIds: ids, text: null } : null,
  };
}
