// What the agent is told about Key: a short brief for its system prompt (or its first message,
// for agents without one), and the context block each message starts with.
import type { AgentContext } from "./protocol";

/** The brief: Key's tools before the disk, how to read and cite a source, and how writes work.
 *  `toolsBrief` is what org.key.api tells every MCP client about Key's tools (its sessions
 *  seam's `toolsBrief`); without it (org.key.api is turned off) the brief names no tools. */
export const keyBrief = (toolsBrief?: string | null) => `You are working inside Key, a research app. The person's library (sources, notes, highlights, tags, collections) lives in Key, not in files on disk. Use Key's tools (the "key" MCP server) for anything about it.

- What is open: each message from the person starts with a <key-context> block naming the view, the open item (kind, id and title) and the selection. "This paper", "the open PDF" and "these" mean the items named there.
${toolsBrief ? `${toolsBrief.split("\n").slice(1).join("\n")}\n` : ""}- Do not search the disk, run shell commands or open files to find the person's papers or notes. If Key's tools cannot find something, say so and ask.
- Changes to the library are shown to the person on a card in Key, which they approve. Do not ask for permission in chat first.
- Keep answers short and plain.`;

/** The context block a message starts with: the view, the open item and the selection, with
 *  titles where Key has them. Null when there is nothing to say. */
export function contextBlock(context: AgentContext | null | undefined, titles: Map<string, string>): string | null {
  if (!context || typeof context !== "object") return null;
  const c = context as { view?: unknown; documentKind?: unknown; activeResourceId?: unknown; selection?: { resourceIds?: unknown; text?: unknown } | null };
  const name = (id: string) => (titles.get(id) ? `${id} "${titles.get(id)}"` : id);
  const lines: string[] = [];
  const view = typeof c.view === "string" ? c.view : "home";
  lines.push(`view: ${view}${typeof c.documentKind === "string" && c.documentKind ? ` (${c.documentKind})` : ""}`);
  if (typeof c.activeResourceId === "string" && c.activeResourceId) lines.push(`open: ${view === "note" ? "note" : view === "source" ? "source" : "item"} ${name(c.activeResourceId)}`);
  const ids = Array.isArray(c.selection?.resourceIds) ? (c.selection!.resourceIds as unknown[]).filter((id): id is string => typeof id === "string") : [];
  if (ids.length) lines.push(`selected: ${ids.slice(0, 20).map(name).join("; ")}${ids.length > 20 ? `; and ${ids.length - 20} more` : ""}`);
  const text = typeof c.selection?.text === "string" ? c.selection.text.trim() : "";
  if (text) lines.push(`selected text: ${JSON.stringify(text.slice(0, 2000))}`);
  if (lines.length === 1 && view === "home") return null;
  return `<key-context>\n${lines.join("\n")}\n</key-context>`;
}

/** The ids a context names (the open item and the selection), to look up their titles. */
export function contextIds(context: AgentContext | null | undefined): string[] {
  const c = (context ?? {}) as { activeResourceId?: unknown; selection?: { resourceIds?: unknown } | null };
  const ids = [typeof c.activeResourceId === "string" ? c.activeResourceId : null, ...(Array.isArray(c.selection?.resourceIds) ? c.selection!.resourceIds as unknown[] : [])];
  return [...new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0))].slice(0, 21);
}
