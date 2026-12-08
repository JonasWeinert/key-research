// Key's tools for an agent session: org.key.api's session seam gives the session a caller of
// its own (one workspace), and the gate narrows that caller's MCP server to the current view.
import type { ApiActions, ApiSessions } from "../../org.key.api/main/api-sessions";
import type { AgentCore } from "./tools";
import { AgentToolGate, type AgentCatalogueSource, type AgentNarrowed } from "./tools";
import { withholding, type NeverShare } from "./never-share";
import type { AgentService, AgentToolsOpener } from "./service";
import type { AgentApproval } from "./protocol";

const SECRET = /password|token|secret|authorization/i;
const details = (value: Record<string, unknown>) => {
  const json = JSON.stringify(value, (key, v) => (SECRET.test(key) ? "[redacted]" : v), 2);
  return json.length > 2000 ? `${json.slice(0, 2000)}\n…` : json;
};
/** Arguments for a card or a row: secrets redacted, and nothing larger than 2 KB. */
const redacted = (value: unknown): Record<string, unknown> => {
  const json = JSON.stringify(value ?? {}, (key, v) => (SECRET.test(key) ? "[redacted]" : v));
  return json && json.length <= 2000 && json.startsWith("{") ? JSON.parse(json) : {};
};
/** What the approval card says about one of Key's actions. */
export const approvalCard = (approval: Pick<AgentApproval, "spec" | "arguments">) => ({
  title: approval.spec.title,
  detail: [approval.spec.destructive ? "This can’t be undone." : null, approval.spec.name, Object.keys(approval.arguments).length ? details(approval.arguments) : null].filter(Boolean).join("\n"),
  // The card shows the arguments itself; the text above is for transcripts and older windows.
  action: approval.spec.name,
  input: redacted(approval.arguments),
  ...(approval.spec.destructive ? { destructive: true } : {}),
});

/** The argument that lists the items a call touches (sources, notes, documents), if one does. */
export function itemsOf(args: Record<string, unknown>): { key: string; ids: string[] } | null {
  for (const [key, value] of Object.entries(args)) {
    if (!/^(ids|items|sources|sourceIds|itemIds|documentIds|noteIds|resourceIds|targets)$/i.test(key)) continue;
    if (Array.isArray(value) && value.length > 0 && value.length <= 500 && value.every((v) => typeof v === "string" && v.length < 200)) return { key, ids: value as string[] };
  }
  return null;
}
/** The works a citation call cites: `items` given as `{ id }` objects (office.citation.cite). */
export function citedIds(args: Record<string, unknown>): string[] {
  const items = args.items;
  if (!Array.isArray(items)) return [];
  return items.flatMap((it) => (it && typeof it === "object" && typeof (it as { id?: unknown }).id === "string" ? [(it as { id: string }).id] : [])).slice(0, 20);
}
/** Reads that give an item's title by its id, tried in order. */
const TITLE_READS = ["library.source.get", "library.document.get", "note.get"];
async function titlesOf(actions: ApiActions, clientId: string, workspaceId: string, ids: string[]): Promise<{ id: string; title: string }[]> {
  const one = async (id: string) => {
    for (const name of TITLE_READS) {
      const reply = await Promise.race([
        actions.run(clientId, workspaceId, name, { workspaceId, id }).catch(() => null),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
      ]);
      const result = reply && reply.ok ? (reply.result as Record<string, unknown> | null) : null;
      const title = result && (typeof result.title === "string" ? result.title : typeof result.name === "string" ? result.name : null);
      if (title) return { id, title };
    }
    return { id, title: id };
  };
  const shown = await Promise.all(ids.slice(0, 40).map(one));
  return [...shown, ...ids.slice(40).map((id) => ({ id, title: id }))];
}

const LIST_KEYS = ["items", "sources", "results", "rows", "notes", "entries", "hits", "titles", "records", "collections", "files"];
/** What a reply says in a row: how many things it found, and the title of the one it read. */
export function replySummary(result: unknown): { count: number | null; itemTitle: string | null } {
  if (Array.isArray(result)) return { count: result.length, itemTitle: null };
  if (!result || typeof result !== "object") return { count: null, itemTitle: null };
  const record = result as Record<string, unknown>;
  const list = LIST_KEYS.map((key) => record[key]).find(Array.isArray) as unknown[] | undefined;
  const total = typeof record.total === "number" ? record.total : typeof record.count === "number" ? record.count : null;
  const title = typeof record.title === "string" ? record.title : typeof record.name === "string" ? record.name : null;
  return { count: total ?? list?.length ?? null, itemTitle: title };
}
const clip = (value: unknown, max: number) => {
  if (value === undefined) return null;
  const text = typeof value === "string" ? value : JSON.stringify(value, (key, v) => (SECRET.test(key) ? "[redacted]" : v), 2) ?? "";
  return text.length > max ? `${text.slice(0, max)}\n…` : text;
};

/** Reports each call of the gate to the thread, with the catalogue's title for the action. */
function reporting(gate: AgentCatalogueSource, threadId: string, service: AgentService) {
  const titles = new Map<string, string>();
  const mutating = new Set<string>();
  return {
    async list(clientId: string, workspaceId: string) {
      const discovery = await gate.list(clientId, workspaceId);
      for (const action of discovery.actions) { titles.set(action.name, action.title); if (action.mutates) mutating.add(action.name); }
      return discovery;
    },
    async run(clientId: string, workspaceId: string, name: string, input: unknown, signal?: AbortSignal) {
      const startedAt = Date.now();
      const reply = await gate.run(clientId, workspaceId, name, input, signal);
      const summary = reply.ok ? replySummary(reply.result) : { count: null, itemTitle: null };
      service.noteKeyCall(threadId, {
        name, title: titles.get(name) ?? null, input: redacted(input),
        ok: reply.ok, ...summary, error: reply.ok ? null : reply.error.message,
        output: reply.ok ? clip(reply.result, 4000) : null, startedAt, endedAt: Date.now(),
        ...(mutating.has(name) ? { mutates: true } : {}),
      });
      return reply;
    },
  };
}

/** Key's tools for one session: a B2 caller limited to the session's workspace, narrowed by
 *  the gate to the current view, with every write asked on the thread's approval card. */
export function toolsOpener(sessions: () => ApiSessions | undefined, core: AgentCore, service: AgentService, neverShare: () => NeverShare = () => ({ tags: [], collections: [] }), tools: "core" | "all" = "core"): AgentToolsOpener {
  return async (threadId, workspaceId, title, folder) => {
    const seam = sessions();
    if (!seam) return null;
    await core.invoke("grant.set", { sessionId: threadId, grant: { workspaceId, actions: ["*"], allowMutations: true } });
    let gate: AgentToolGate | undefined;
    // The caller's own actions, for the titles of the items the thread's context names.
    let lookup: ((ids: string[]) => Promise<{ id: string; title: string }[]>) | null = null;
    const session = await seam.open({
      name: title,
      workspaceId,
      // The thread's working folder, which the user chose, is the caller's only file grant.
      folder,
      // The agent has Key's brief in its own prompt.
      instructions: null,
      tools,
      // Settings › Local API & command line › Stop ends the thread too.
      stop: async () => { await service.stop(threadId); },
      // The gate passes B2's own specs and replies through, filtered: B2's shapes, typed structurally here.
      // The card lists the items a call touches by title; unticked ones are left out of the call.
      // Never-shared items are left out of reads and refused by name before the gate asks.
      wrap: (actions, clientId) => (lookup = (ids) => titlesOf(actions, clientId, workspaceId, ids), reporting(withholding(gate = new AgentToolGate(actions, core, (id) => (id === clientId ? threadId : null), async (approval, signal) => {
        const listed = itemsOf(approval.arguments);
        const items = listed ? await titlesOf(actions, clientId, workspaceId, listed.ids) : undefined;
        const cited = citedIds(approval.arguments);
        const works = cited.length ? (await titlesOf(actions, clientId, workspaceId, cited)).map((w) => w.title) : undefined;
        const answer = await service.requestDecision(threadId, { ...approvalCard(approval), ...(items && listed ? { items, itemsKey: listed.key } : {}), ...(works ? { works } : {}) }, signal);
        if (!answer.allow) return "deny";
        if (!listed || !answer.keep) return "allowOnce";
        const keep = listed.ids.filter((id) => answer.keep!.includes(id));
        if (!keep.length) return "deny";
        if (keep.length === listed.ids.length) return "allowOnce";
        const narrowed: AgentNarrowed = { decision: "allowOnce", input: { ...approval.arguments, [listed.key]: keep }, skipped: listed.ids.filter((id) => !keep.includes(id)) };
        return narrowed;
      }), actions as unknown as AgentCatalogueSource, neverShare), threadId, service) as unknown as ApiActions),
      // B2's question before a destructive call: answered by the card for the call the gate
      // is running, otherwise asked on the card.
      confirm: async (spec, params, signal) =>
        gate?.confirmed(spec, params) || service.requestApproval(threadId, approvalCard({ spec, arguments: params }), signal),
    });
    // Library writes the session makes are journaled under `agent:<clientId>` (the kernel's
    // journal actor); the thread records the caller so its Changes can find them.
    await service.noteClient(threadId, session.clientId, workspaceId).catch(() => undefined);
    service.setTitleLookup(threadId, lookup);
    return { ...session, close: async () => { service.setTitleLookup(threadId, null); await session.close(); } };
  };
}
