import type { IncomingMessage, ServerResponse } from "node:http";
import type { ActionReply } from "../../../apps/key-office/apps/key/src/shared/actions";
import type { ApiCredentials } from "./credentials";
import { kernel } from "../../../apps/key-office/apps/key/src/main/kernel/client";
import { rejectRequest } from "./request";
interface ApiEvent { id: number; event: "change" | "action-result"; workspaceId: string; clientId?: string; data: unknown; seq?: number }
/** `kernel`: opened from a kernel cursor; its change frames carry `id: k<seq>`, others no id,
 *  so a reconnect resumes from the kernel's journal. */
interface Subscriber { clientId: string; workspaceId: string; response: ServerResponse; close(): void; kernel?: boolean }
/** One page of the kernel's journal (`events.replay`). */
export type KernelReplay = (after: number, limit: number) => Promise<{ events: { seq: number; workspaceId?: string; context?: Record<string, unknown> }[]; cursor: number; more: boolean }>;
/** Frames one kernel-cursor resume may replay before it asks the client to query state. */
const KERNEL_REPLAY_MAX = 4096;
/** Scoped invalidations, not raw engine payloads. Results are private to their client. Ids
 *  are this server's (256 kept); a change the kernel journaled also carries its kernel cursor
 *  (`k<seq>`), which resumes a stream across restarts. */
export class ApiEvents {
  private sequence = 0;
  private journal: ApiEvent[] = [];
  private subscribers = new Set<Subscriber>();
  private stopRevocations: () => void;
  private stopped = false;
  constructor(private readonly credentials: Pick<ApiCredentials, "current" | "onRevoked">, private readonly limit = 256, private readonly maxEventBytes = 64 * 1024, private readonly workspaceExists?: (id: string) => Promise<boolean>, private readonly replay: KernelReplay = (after, limit) => kernel().events.replay(after, [], limit)) {
    this.stopRevocations = credentials.onRevoked(id => { for (const stream of this.subscribers) if (stream.clientId === id) stream.close(); this.journal = this.journal.filter(event => event.clientId !== id); });
  }
  get connections() { return this.subscribers.size; }
  /** Open event streams per client. */
  streams(): Map<string, number> { const counts = new Map<string, number>(); for (const s of this.subscribers) counts.set(s.clientId, (counts.get(s.clientId) ?? 0) + 1); return counts; }
  change(workspaceId: string, name: string, seq?: number): void { this.publish({ event: "change", workspaceId, data: seq === undefined ? { name } : { name, cursor: `k${seq}` }, ...(seq === undefined ? {} : { seq }) }); }
  completed(clientId: string, workspaceId: string, action: string, reply: ActionReply): void { this.publish({ event: "action-result", workspaceId, clientId, data: { action, reply } }); }
  private visible(event: ApiEvent, stream: Pick<Subscriber, "clientId" | "workspaceId">) { return event.workspaceId === stream.workspaceId && (!event.clientId || event.clientId === stream.clientId); }
  private frame(event: ApiEvent, kernelIds = false) { return `${kernelIds ? event.seq === undefined ? "" : `id: k${event.seq}\n` : `id: ${event.id}\n`}event: ${event.event}\ndata: ${JSON.stringify({ workspaceId: event.workspaceId, ...event.data as object })}\n\n`; }
  private publish(event: Omit<ApiEvent, "id">) {
    if (this.stopped || !event.workspaceId || event.workspaceId === "all") return;
    const entry = { ...event, id: ++this.sequence, data: structuredClone(event.data) };
    if (Buffer.byteLength(this.frame(entry)) > this.maxEventBytes) entry.data = { omitted: true, reason: "Event exceeds the size limit; query the action again" };
    this.journal.push(entry); if (this.journal.length > this.limit) this.journal.shift();
    for (const stream of this.subscribers) if (this.visible(entry, stream)) this.write(stream, this.frame(entry, stream.kernel));
  }
  private write(stream: Subscriber, data: string) { try { if (!stream.response.write(data)) { stream.close(); stream.response.destroy(); } } catch { stream.close(); } }
  async connect(clientId: string, workspaceId: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (this.workspaceExists && !await this.workspaceExists(workspaceId)) return rejectRequest(403, "scope_denied", "Workspace is not registered");
    const client = await this.credentials.current(clientId);
    if (!client) return rejectRequest(401, "unauthorized", "API client has been revoked");
    if (!workspaceId.trim() || workspaceId === "all") return rejectRequest(400, "invalid_request", "Name one workspaceId");
    const caller = client.kind === "cli" ? { kind: "cli" as const, clientId: client.id } : { kind: "api" as const, clientId: client.id };
    const verdict = await kernel().scopeWorkspace(caller, workspaceId, (this.credentials as { kernelOwned?: boolean }).kernelOwned ? undefined : client.grant);
    if (verdict.verdict === "refuse") return rejectRequest(verdict.status, verdict.code, verdict.message);
    if (this.stopped) return rejectRequest(503, "unavailable", "The local API is stopping");
    if (this.subscribers.size >= 64 || [...this.subscribers].filter(s => s.clientId === clientId).length >= 8) return rejectRequest(429, "too_many_streams", "Too many event streams");
    const query = new URL(request.url ?? "/", "http://localhost").searchParams.get("cursor");
    const cursor = query ?? request.headers["last-event-id"];
    const kernelCursor = typeof cursor === "string" && /^k\d+$/.test(cursor) && Number.isSafeInteger(Number(cursor.slice(1))) ? Number(cursor.slice(1)) : undefined;
    let after = this.sequence;
    if (cursor !== undefined && kernelCursor === undefined) {
      if (typeof cursor !== "string" || !/^\d+$/.test(cursor) || !Number.isSafeInteger(Number(cursor)) || Number(cursor) > this.sequence) return rejectRequest(400, "invalid_cursor", "Invalid Last-Event-ID");
      after = Number(cursor);
      if (after < (this.journal[0]?.id ?? this.sequence + 1) - 1) return rejectRequest(409, "replay_unavailable", "Event history expired; query current state and reconnect");
    }
    // A kernel cursor: the kernel's journal, which outlives restarts, is read before the stream
    // opens, so an expired cursor is still a 409.
    let replayed: ApiEvent[] = [];
    if (kernelCursor !== undefined) {
      try { replayed = await this.kernelReplay(kernelCursor, workspaceId); } catch (error) {
        const message = String((error as Error)?.message ?? error);
        if (/replay_unavailable/.test(message)) return rejectRequest(409, "replay_unavailable", "Event history expired; query current state and reconnect");
        if (/past the last/i.test(message)) return rejectRequest(400, "invalid_cursor", "Invalid cursor");
        throw error;
      }
      if (this.stopped) return rejectRequest(503, "unavailable", "The local API is stopping");
    }
    let timer: ReturnType<typeof setInterval>;
    const stream: Subscriber = { clientId, workspaceId, response, ...(kernelCursor === undefined ? {} : { kernel: true }), close: () => {
      if (!this.subscribers.delete(stream)) return;
      clearInterval(timer); response.off("close", stream.close); request.off("aborted", stream.close);
      response.end();
    } };
    this.subscribers.add(stream); response.on("close", stream.close); request.on("aborted", stream.close);
    response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", "X-Accel-Buffering": "no" });
    timer = setInterval(() => this.write(stream, ": heartbeat\n\n"), 15_000); timer.unref();
    this.write(stream, ": connected\n\n");
    if (kernelCursor === undefined) {
      for (const entry of this.journal) if (this.subscribers.has(stream) && entry.id > after && this.visible(entry, stream)) this.write(stream, this.frame(entry));
      return;
    }
    let last = kernelCursor;
    for (const entry of replayed) if (this.subscribers.has(stream)) { this.write(stream, this.frame(entry, true)); last = entry.seq!; }
    // Changes published while the kernel was read are in this server's journal: sent once.
    for (const entry of this.journal) if (this.subscribers.has(stream) && entry.seq !== undefined && entry.seq > last && this.visible(entry, stream)) { this.write(stream, this.frame(entry, true)); last = entry.seq; }
  }
  /** The workspace's journaled changes after `after`, as stream frames. */
  private async kernelReplay(after: number, workspaceId: string): Promise<ApiEvent[]> {
    const out: ApiEvent[] = [];
    for (let cursor = after; ;) {
      const page = await this.replay(cursor, 500);
      for (const fact of page.events) {
        const change = fact.context?.change;
        if (fact.workspaceId === workspaceId && typeof change === "string") out.push({ id: 0, seq: fact.seq, event: "change", workspaceId, data: { name: change, cursor: `k${fact.seq}` } });
      }
      if (out.length > KERNEL_REPLAY_MAX) throw new Error("replay_unavailable: too many changes to replay");
      if (!page.more || page.cursor <= cursor) return out;
      cursor = page.cursor;
    }
  }
  disconnect(): void { for (const stream of this.subscribers) stream.close(); }
  stop(): void { this.stopped = true; this.stopRevocations(); for (const stream of this.subscribers) stream.close(); this.journal = []; }
}
