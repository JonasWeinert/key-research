// What agents may do without asking: Ask / Allow / Never per kind of action and workspace
// (Settings › Agent permissions), grants made from an approval card ("For this thread",
// "Always in the workspace"), revokes (so the next request can say why it asks again) and
// the recent decisions. Kept as JSON in the plugin's data folder; nothing here runs an action.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import type { AgentDecision } from "./protocol";

/** Kinds of action the settings table lists. Reads never ask and are not listed. */
export type PermissionKind = "library" | "notes" | "files" | "commands" | "tools" | "permanent";
export type PermissionLevel = "ask" | "allow" | "never";
export const PERMISSION_KINDS: PermissionKind[] = ["library", "notes", "files", "commands", "tools", "permanent"];
export type PermissionPreset = "careful" | "balanced" | "trusting";
export const PRESETS: Record<PermissionPreset, Record<PermissionKind, PermissionLevel>> = {
  careful: { library: "ask", notes: "ask", files: "ask", commands: "ask", tools: "ask", permanent: "ask" },
  balanced: { library: "allow", notes: "ask", files: "ask", commands: "ask", tools: "ask", permanent: "ask" },
  trusting: { library: "allow", notes: "allow", files: "allow", commands: "allow", tools: "allow", permanent: "ask" },
};
/** How a step was allowed (or refused) without a question, or "you" when the person answered. */
export type PermissionVia = "you" | "thread" | "workspace" | "settings" | "never";

export type PermissionGrant = {
  id: string; scope: "thread" | "workspace"; threadId: string | null; threadTitle: string | null; workspaceId: string;
  rule: string; label: string; kind: PermissionKind; grantedAt: number; lastUsedAt: number | null; uses: number;
};
export type PermissionRevoke = { rule: string; label: string; scope: "thread" | "workspace"; threadId: string | null; workspaceId: string; at: number };
export type PermissionDecision = {
  at: number; threadId: string; threadTitle: string | null; workspaceId: string; title: string; kind: PermissionKind;
  decision: AgentDecision; via: PermissionVia;
};
export type PermissionState = {
  policies: Record<string, Partial<Record<PermissionKind, PermissionLevel>>>;
  grants: PermissionGrant[]; revokes: PermissionRevoke[]; decisions: PermissionDecision[];
};
/** What the settings page and the thread's "N allowed" popover read. */
export type PermissionView = {
  policy: Record<PermissionKind, PermissionLevel>; preset: PermissionPreset | null;
  grants: PermissionGrant[]; decisions: PermissionDecision[];
};

/** The kind of a question: the provider's own kinds, or one of Key's actions by its name. */
export function permissionKind(kind: string, action?: string | null, destructive?: boolean): PermissionKind {
  if (destructive) return "permanent";
  if (kind === "fileChange") return "files";
  if (kind === "command") return "commands";
  if (action) {
    if (/^(library\.)?(note|notes|document|documents|docx|text|office)\./.test(action) || /^(library\.file\.|library\.record\.save)/.test(action)) return "notes";
    if (/^(library|history|plugin\.data|feeds|review)\./.test(action)) return "library";
  }
  return "tools";
}

const empty = (): PermissionState => ({ policies: {}, grants: [], revokes: [], decisions: [] });
const MAX_DECISIONS = 200;
const MAX_REVOKES = 100;

export class PermissionStore {
  private state: PermissionState;
  constructor(private readonly file: string | null, private readonly now: () => number = Date.now) {
    this.state = empty();
    if (file && existsSync(file)) {
      try {
        const read = JSON.parse(readFileSync(file, "utf8")) as Partial<PermissionState>;
        this.state = { ...empty(), ...read };
      } catch { this.state = empty(); }
    }
  }
  static at(directory: string): PermissionStore { return new PermissionStore(join(directory, "permissions.json")); }

  private save() {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const temp = `${this.file}.tmp`;
      writeFileSync(temp, JSON.stringify(this.state, null, 1));
      renameSync(temp, this.file);
    } catch { /* settings stay in memory for this run */ }
  }

  policy(workspaceId: string): Record<PermissionKind, PermissionLevel> {
    const set = this.state.policies[workspaceId] ?? {};
    const policy = { ...PRESETS.careful, ...set };
    // Permanent actions can be refused for good, never allowed without asking.
    if (policy.permanent === "allow") policy.permanent = "ask";
    return policy;
  }
  level(workspaceId: string, kind: PermissionKind): PermissionLevel { return this.policy(workspaceId)[kind]; }
  setLevel(workspaceId: string, kind: PermissionKind, level: PermissionLevel) {
    if (kind === "permanent" && level === "allow") throw new Error("Permanent actions always ask");
    this.state.policies[workspaceId] = { ...this.state.policies[workspaceId], [kind]: level };
    this.save();
  }
  setPreset(workspaceId: string, preset: PermissionPreset) {
    this.state.policies[workspaceId] = { ...PRESETS[preset] };
    this.save();
  }

  view(workspaceId: string | null): PermissionView {
    const policy = workspaceId ? this.policy(workspaceId) : { ...PRESETS.careful };
    const preset = (Object.keys(PRESETS) as PermissionPreset[]).find((name) => PERMISSION_KINDS.every((k) => PRESETS[name][k] === policy[k])) ?? null;
    return { policy, preset, grants: [...this.state.grants].sort((a, b) => b.grantedAt - a.grantedAt), decisions: this.state.decisions.slice(-60).reverse() };
  }

  /** A standing grant for this thread, or for the whole workspace. */
  grant(input: Omit<PermissionGrant, "id" | "grantedAt" | "lastUsedAt" | "uses">): PermissionGrant {
    const existing = this.state.grants.find((g) => g.scope === input.scope && g.rule === input.rule && g.workspaceId === input.workspaceId && g.threadId === input.threadId);
    if (existing) return existing;
    const grant: PermissionGrant = { ...input, id: `g-${randomUUID()}`, grantedAt: this.now(), lastUsedAt: null, uses: 0 };
    this.state.grants.push(grant);
    this.state.revokes = this.state.revokes.filter((r) => !(r.rule === grant.rule && r.workspaceId === grant.workspaceId));
    this.save();
    return grant;
  }

  /** The grant that answers this rule, thread first, then workspace. */
  match(threadId: string, workspaceId: string, rule: string): PermissionGrant | null {
    return this.state.grants.find((g) => g.scope === "thread" && g.threadId === threadId && g.rule === rule)
      ?? this.state.grants.find((g) => g.scope === "workspace" && g.workspaceId === workspaceId && g.rule === rule)
      ?? null;
  }
  used(grant: PermissionGrant) {
    grant.lastUsedAt = this.now();
    grant.uses += 1;
    this.save();
  }

  /** Withdraws a grant; the next request it would have answered says why it asks. */
  revoke(grantId: string): PermissionGrant | null {
    const grant = this.state.grants.find((g) => g.id === grantId) ?? null;
    if (!grant) return null;
    this.state.grants = this.state.grants.filter((g) => g !== grant);
    this.state.revokes = [...this.state.revokes, { rule: grant.rule, label: grant.label, scope: grant.scope, threadId: grant.threadId, workspaceId: grant.workspaceId, at: this.now() }].slice(-MAX_REVOKES);
    this.save();
    return grant;
  }
  revokeThreadRule(threadId: string, rule: string, label: string, workspaceId: string) {
    const grant = this.state.grants.find((g) => g.scope === "thread" && g.threadId === threadId && g.rule === rule);
    if (grant) return this.revoke(grant.id);
    this.state.revokes = [...this.state.revokes, { rule, label, scope: "thread" as const, threadId, workspaceId, at: this.now() }].slice(-MAX_REVOKES);
    this.save();
    return null;
  }
  /** A thread is gone: its own grants go with it. */
  forgetThread(threadId: string) {
    this.state.grants = this.state.grants.filter((g) => g.threadId !== threadId);
    this.state.revokes = this.state.revokes.filter((r) => r.threadId !== threadId);
    this.save();
  }

  /** Why a request asks again: a revoke of the rule that would have answered it. Said once. */
  takeRevoke(threadId: string, workspaceId: string, rule: string): PermissionRevoke | null {
    const index = this.state.revokes.findLastIndex((r) => r.rule === rule && (r.scope === "workspace" ? r.workspaceId === workspaceId : r.threadId === threadId));
    if (index < 0) return null;
    const [revoke] = this.state.revokes.splice(index, 1);
    this.save();
    return revoke;
  }

  record(decision: Omit<PermissionDecision, "at">) {
    this.state.decisions = [...this.state.decisions, { ...decision, at: this.now() }].slice(-MAX_DECISIONS);
    this.save();
  }
}

/** "You revoked “Apply tags” for this thread 3 min ago, so it asks again." */
export function revokeReason(revoke: PermissionRevoke, now = Date.now()): string {
  const minutes = Math.round((now - revoke.at) / 60_000);
  const when = minutes < 1 ? "just now" : minutes < 60 ? `${minutes} min ago` : minutes < 60 * 24 ? `${Math.round(minutes / 60)} h ago` : new Date(revoke.at).toLocaleDateString();
  return `You revoked “${revoke.label}” ${revoke.scope === "workspace" ? "for the workspace" : "for this thread"} ${when}, so it asks again.`;
}
