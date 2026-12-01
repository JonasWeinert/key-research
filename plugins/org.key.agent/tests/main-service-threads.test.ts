// AgentService's thread management and approval plumbing over an in-memory core and a
// scripted runtime: status, rename, archive, delete, per-thread settings, "allow for this
// thread" rules, notes sent after a declined step, and Key's tool calls in the transcript.
import { describe, expect, it, vi } from "vitest";
import type { AgentArgs, AgentResults, AgentSession, AgentTranscriptEntry } from "../main/protocol";
import type { AgentRuntimeArgs, AgentRuntimeEvent } from "../main/runtime";
import { AgentService, approvalRule, type AgentServiceEvent } from "../main/service";

function memoryCore() {
  const sessions = new Map<string, AgentSession>();
  const transcripts = new Map<string, AgentTranscriptEntry[]>();
  return {
    sessions, transcripts,
    async invoke<K extends keyof AgentArgs>(command: K, args: AgentArgs[K]): Promise<AgentResults[K]> {
      const a = args as Record<string, unknown> & { sessionId: string };
      const session = () => { const s = sessions.get(a.sessionId); if (!s) throw new Error("Unknown agent session"); return s; };
      switch (command) {
        case "sessions.open": {
          const s = { id: a.sessionId, title: String(a.title), grant: a.grant, context: a.context, contextRevision: 1, contextHistory: [] } as unknown as AgentSession;
          sessions.set(s.id, s);
          return s as never;
        }
        case "sessions.list": return [...sessions.values()] as never;
        case "sessions.read": return session() as never;
        case "sessions.rename": { const s = { ...session(), title: String(a.title) }; sessions.set(s.id, s); return s as never; }
        case "sessions.delete": session(); sessions.delete(a.sessionId); transcripts.delete(a.sessionId); return { deleted: true } as never;
        case "transcript.append": session(); transcripts.set(a.sessionId, [...(transcripts.get(a.sessionId) ?? []), ...(a.entries as AgentTranscriptEntry[])]); return { bytes: 1 } as never;
        case "transcript.read": session(); return (transcripts.get(a.sessionId) ?? []) as never;
        default: throw new Error(`Unexpected ${command}`);
      }
    },
  };
}

function boot() {
  const core = memoryCore();
  const calls: { command: string; args: Record<string, unknown> }[] = [];
  const runtime = {
    invoke: vi.fn(async <K extends keyof AgentRuntimeArgs>(command: K, args: AgentRuntimeArgs[K]) => {
      calls.push({ command, args: args as Record<string, unknown> });
      if (command === "session.start") return { sessionId: "x", provider: "codex", nativeId: "n" } as never;
      if (command === "turn.send") return { turnId: "turn" } as never;
      return {} as never;
    }),
  };
  const events: (AgentRuntimeEvent | AgentServiceEvent)[] = [];
  let clock = 1000;
  const service = new AgentService(core, runtime, ({ event }) => events.push(event), () => clock++);
  const create = () => service.create({ provider: "codex", access: "ask", cwd: "/w", context: { workspaceId: "w", view: "home", documentKind: null, activeResourceId: null, selection: null } });
  return { core, runtime, calls, events, service, create };
}

describe("AgentService threads", () => {
  it("reports each thread's status, and renames, archives and deletes threads", async () => {
    const { service, create, core, events } = boot();
    const { session } = await create();
    const id = session.id;
    await service.send(id, "Find sources");
    expect((await service.threads())[0]).toMatchObject({ status: "running", preview: "Find sources", archived: false });
    await service.onRuntimeEvent({ type: "approval.requested", sessionId: id, requestId: "r1", kind: "command", title: "rm -rf x", detail: null, cwd: "/w" });
    expect((await service.threads())[0].status).toBe("waiting");
    await service.onRuntimeEvent({ type: "turn.completed", sessionId: id, turnId: "turn", status: "failed", error: "No" });
    expect((await service.threads())[0].status).toBe("failed");
    expect(events.filter((e) => e.type === "thread.changed").length).toBeGreaterThanOrEqual(4);

    await service.rename(id, "Peer effects");
    await service.archive(id, true);
    expect((await service.threads())[0]).toMatchObject({ title: "Peer effects", archived: true });
    await service.archive(id, false);
    expect((await service.threads())[0].archived).toBe(false);
    await service.delete(id);
    expect(await service.threads()).toEqual([]);
    expect(core.transcripts.has(id)).toBe(false);
  });

  it("changes a thread's model and permissions for its next message, restarting a live agent", async () => {
    const { service, create, calls } = boot();
    const { session } = await create();
    await service.send(session.id, "One");
    await service.onRuntimeEvent({ type: "turn.completed", sessionId: session.id, turnId: "turn", status: "completed", error: null });
    await service.configure(session.id, { model: "opus", access: "full" });
    expect(calls.map((c) => c.command)).toContain("session.stop");
    await service.send(session.id, "Two");
    const starts = calls.filter((c) => c.command === "session.start");
    expect(starts).toHaveLength(2);
    expect(starts[1].args).toMatchObject({ model: "opus", access: "full" });
    expect((await service.threads())[0].model).toBe("opus");
  });

  it("refuses to change settings mid-turn", async () => {
    const { service, create } = boot();
    const { session } = await create();
    await service.send(session.id, "One");
    await expect(service.configure(session.id, { model: "x" })).rejects.toThrow(/Wait for the agent/);
  });
});

describe("AgentService approvals", () => {
  it("answers like questions at once after Allow for this thread, and remembers the rule", async () => {
    const { service, create, calls, core } = boot();
    const { session } = await create();
    const id = session.id;
    await service.send(id, "Edit");
    await service.onRuntimeEvent({ type: "approval.requested", sessionId: id, requestId: "r1", kind: "fileChange", title: "Edit a.md", detail: null, cwd: "/w" });
    await service.respond(id, "r1", "allow", { scope: "thread" });
    expect(calls.at(-1)).toMatchObject({ command: "approval.respond", args: { requestId: "r1", decision: "allow" } });
    await service.onRuntimeEvent({ type: "approval.requested", sessionId: id, requestId: "r2", kind: "fileChange", title: "Edit b.md", detail: null, cwd: "/w" });
    expect(calls.at(-1)).toMatchObject({ command: "approval.respond", args: { requestId: "r2", decision: "allow" } });
    expect(core.transcripts.get(id)!.filter((e) => e.type === "approval.resolved").at(-1)).toMatchObject({ requestId: "r2", auto: true });
    expect(core.transcripts.get(id)!.find((e) => e.type === "approval.rule")).toMatchObject({ rule: "fileChange", label: "File edits" });
    // Commands are allowed per program, not wholesale.
    await service.onRuntimeEvent({ type: "approval.requested", sessionId: id, requestId: "r3", kind: "command", title: "rm -rf build", detail: null, cwd: "/w" });
    expect(calls.at(-1)?.args).not.toMatchObject({ requestId: "r3" });
    // Key's own questions follow the same rules; destructive ones always ask.
    await service.respond(id, "r3", "allow", { scope: "thread" });
    const tag = service.requestApproval(id, { title: "Add tag", detail: null, action: "library.tag.add" });
    const [pending] = core.transcripts.get(id)!.filter((e) => e.type === "approval.requested" && e.title === "Add tag");
    await service.respond(id, String(pending.requestId), "allow", { scope: "thread" });
    expect(await tag).toBe(true);
    expect(await service.requestApproval(id, { title: "Add tag", detail: null, action: "library.tag.add" })).toBe(true);
    const destructive = service.requestApproval(id, { title: "Delete collection", detail: null, action: "library.collection.delete", destructive: true });
    const asked = core.transcripts.get(id)!.findLast((e) => e.type === "approval.requested")!;
    expect(asked).toMatchObject({ title: "Delete collection", destructive: true });
    await service.respond(id, String(asked.requestId), "deny");
    expect(await destructive).toBe(false);
    expect(approvalRule("command", "/usr/bin/pandoc a.md")).toEqual({ rule: "command:pandoc", label: "Commands starting with pandoc" });
  });

  it("sends the note the user wrote when declining once the turn is over", async () => {
    const { service, create, calls, events } = boot();
    const { session } = await create();
    await service.send(session.id, "Edit");
    await service.onRuntimeEvent({ type: "approval.requested", sessionId: session.id, requestId: "r1", kind: "fileChange", title: "Edit a.md", detail: null, cwd: "/w" });
    await service.respond(session.id, "r1", "deny", { note: "Use the template in notes/ instead" });
    expect(calls.filter((c) => c.command === "turn.send")).toHaveLength(1);
    await service.onRuntimeEvent({ type: "turn.completed", sessionId: session.id, turnId: "turn", status: "completed", error: null });
    await vi.waitFor(() => expect(calls.filter((c) => c.command === "turn.send")).toHaveLength(2));
    expect(calls.at(-1)?.args).toMatchObject({ text: "Use the template in notes/ instead" });
    expect(events.find((e) => e.type === "user" as string)).toMatchObject({ note: true });
  });

  it("records Key's tool calls for the thread's rows", async () => {
    const { service, create, core } = boot();
    const { session } = await create();
    service.noteKeyCall(session.id, { name: "library.source.search", title: "Search sources and notes", input: { query: "peer" }, ok: true, count: 12, itemTitle: null, error: null, output: "[]", startedAt: 1, endedAt: 2 });
    await vi.waitFor(() => expect(core.transcripts.get(session.id)!.find((e) => e.type === "key.call")).toMatchObject({ name: "library.source.search", count: 12 }));
  });
});

describe("Key's tool replies in words", () => {
  it("counts what a reply found and names what it read", async () => {
    const { replySummary, approvalCard } = await import("../main/session-tools");
    expect(replySummary([1, 2, 3])).toEqual({ count: 3, itemTitle: null });
    expect(replySummary({ sources: [1, 2], total: 40 })).toEqual({ count: 40, itemTitle: null });
    expect(replySummary({ id: "s3", title: "Peer effects" })).toEqual({ count: null, itemTitle: "Peer effects" });
    const card = approvalCard({ spec: { name: "library.tag.add", title: "Add tag", destructive: false } as never, arguments: { tag: "x", token: "secret" } });
    expect(card).toMatchObject({ title: "Add tag", action: "library.tag.add", input: { tag: "x", token: "[redacted]" } });
  });
});
