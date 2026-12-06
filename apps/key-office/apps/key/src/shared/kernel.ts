/** The kernel authority's types (crates/key-kernel, docs/architecture/kernel-api.md). Main
 *  stamps every call with a Caller; the kernel decides; main executes what it approves. */
import type { ApiGrant } from "../../../../../../plugins/org.key.api/ui/api";

export type Caller =
  | { kind: "ui"; windowId: number }
  | { kind: "main" }
  | { kind: "api"; clientId: string }
  | { kind: "cli"; clientId: string }
  | { kind: "agent"; sessionId: string }
  | { kind: "plugin"; pluginId: string };

/** The audit log's text form of a caller. */
export function callerText(caller: Caller): string {
  switch (caller.kind) {
    case "ui": return `ui:window:${caller.windowId}`;
    case "main": return "main";
    case "api": return `api:client:${caller.clientId}`;
    case "cli": return `cli:${caller.clientId}`;
    case "agent": return `agent:session:${caller.sessionId}`;
    case "plugin": return `plugin:${caller.pluginId}`;
  }
}

export type KernelRoute = "desktop" | "office" | "main" | "ui" | "plugin";
export interface WindowFacts { windowId: number; workspaceId: string; viewWorkspaceIds: (string | null)[] }
export interface DocumentFacts { owner?: string | null; path?: string | null; unavailable?: boolean }
export interface SpecFacts { name: string; mutates?: boolean; destructive?: boolean; target?: "desktop" | "office" | "renderer" | "main" }

export interface KernelCall {
  caller: Caller;
  /** API and CLI clients: the grant record of the client main authenticated. */
  grant?: ApiGrant;
  action: string;
  params: unknown;
  workspaceId?: string;
  spec?: SpecFacts;
  /** `origin`: for the `ui` caller, whether the call came from the window's workspace shell or
   *  a view in it (a manifest's `shellOnly` actions need the shell). */
  facts?: { window?: WindowFacts; document?: DocumentFacts; origin?: "shell" | "view" };
  confirmed?: boolean;
  /** For a `workspace` confirmation (Q13): "all" when the person chose All workspaces. */
  grantScope?: "workspace" | "all";
  /** How an external call arrived, for the audit trail. */
  via?: CallChannel;
}

/** How an external call arrived: B2's REST routes, MCP, the event stream or an agent session. */
export type CallChannel = "rest" | "mcp" | "events" | "agent";

/** One external call in a caller's audit trail (`clients.activity`): the kernel's decision
 *  joined with its result. Parameters are never recorded. */
export interface CallerActivity {
  seq: number; at: number; caller: string; action: string; workspaceId?: string; via?: CallChannel;
  /** `refused` by the grant, `asked` the person (and not approved yet), `declined` by them. */
  outcome: "ok" | "error" | "declined" | "refused" | "asked" | "running";
  code?: string;
}

/** An agent session the kernel holds (`callers.list`). */
export interface AgentSessionInfo { sessionId: string; name: string; workspaceId: string; folder: string | null; openedAt: string }

/** The person's narrowing of a plugin's manifest grant (Q13): null is "all". */
export interface PluginGrant { workspaceIds: string[] | null; actionNames: string[] | null }

export type Verdict =
  | { verdict: "allow" }
  | { verdict: "confirm"; by: "key" | "owner"; reason: "sealed" | "destructive" | string }
  | { verdict: "refuse"; status: number; code: string; message: string };

export type KernelDecision = Verdict & {
  id: number;
  action: string;
  params: unknown;
  owner: string | null;
  route: KernelRoute | null;
  known: boolean;
  mutates: boolean;
  /** Plugins intercepting `action.run` for this approved call, in order (K6). */
  interceptors?: string[];
  /** Operation hooks this call runs (`item.create`, `export.write`, …; crates/key-kernel/src/
   *  operation_hooks.rs): `before` over `{action, params}`, `result` over `{action, params, result}`. */
  hooks?: { hook: string; stage: "before" | "result" }[];
  /** M2: the seam action the caller named (`media.transcribe`) when the call runs as the chosen
   *  provider's own action (`action`, owned by `owner`). */
  seamAction?: string;
  /** M2: why the seam's default provider answers instead of the one the person picked. */
  notice?: string;
};

/** One event on the bus (main/kernel/bus.ts). Facts carry the kernel journal's cursor;
 *  live events never do. */
export interface BusEvent {
  /** The fact or live event's name (`library.changed`, `agent.event`). */
  name: string;
  /** The journal's cursor: present for facts the kernel numbered. */
  seq?: number;
  /** The workspace the event is about. */
  workspaceId?: string;
  /** The renderer channel windows listen on, if any. */
  renderer?: string;
  /** What windows (and listeners) receive. */
  payload?: unknown;
  /** The change name app plugins hear (B2's SSE `change`), when scoped to a workspace. */
  change?: string;
  /** Which windows get the renderer channel: workspace shells (default) or every window. */
  windows?: "shells" | "all";
}
/** A fact as the kernel journals it. */
export interface KernelFact { seq: number; at: number; name: string; workspaceId?: string; context?: Record<string, unknown>; data?: unknown; source: string }
export interface FactBatch { events: KernelFact[]; cursor: number; more: boolean }
export interface EventFilter { event: string; when?: string; batchMs?: number }
/** A hook listener's answer (crates/key-kernel/src/hooks.rs). Out-of-process listeners act
 *  before the operation only: `after` is refused from them. */
export type HookResult =
  | { kind: "next"; value: unknown }
  | { kind: "answer"; value: unknown }
  | { kind: "veto"; reason: string }
  | { kind: "error"; message: string }
  | { kind: "after"; value: unknown };
export type HookOutcome =
  | { outcome: "continue"; value: unknown }
  | { outcome: "answered"; value: unknown; by: string }
  | { outcome: "vetoed"; reason: string; by: string };
export interface HookBegun { run?: number; hook: string; mode: "waterfall" | "serial"; budgetMs: number; listeners: { plugin: string; sandboxed: boolean }[]; sealed?: boolean }
export interface HookStepped { value: unknown; next?: string; done?: HookOutcome }

export type PluginState = "declared" | "enabled" | "active" | "idle" | "disabled";
export interface PluginInfo {
  id: string; name: string; version: string;
  /** The manifest's description and publisher name (older kernels leave them out). */
  description?: string; publisher?: string;
  layer: "kernel" | "shell" | "core" | "app" | "user";
  state: PluginState; alwaysOn: boolean; requires: string[]; requiredBy: string[]; effects: number;
  /** Why Key will not load it: an installed package that changed on disk since it was installed (M2). */
  blocked?: string;
}
/** One seam the kernel knows (`seams.list`): its providers in the order consumers see them, and
 *  the provider the person picked, kept while it is off. */
export interface SeamInfo {
  seam: string; sealed: boolean; cardinality: "single" | "multi" | "chain" | null;
  providers: { plugin: string; version: string; priority: number }[]; consumers: string[]; chosen?: string;
}
export type KernelEffect =
  | { kind: "seam"; seam: string }
  | { kind: "consumer"; seam: string }
  | { kind: "actions"; patterns: string[] }
  | { kind: "hook"; hook: string }
  | { kind: "external"; label: string };
export interface AuditEntry {
  seq: number; at: number; kind: string; caller: string; subject: string;
  workspaceId?: string; outcome: string; detail?: string; via?: CallChannel;
}
export interface SecretsStatus { backend: "keychain" | "local"; locked: boolean; error?: string }
export interface SecretInfo { name: string; hint: string; updatedAt: number }

/** The code every call fails with while the kernel is down: nothing runs without it. */
export const KERNEL_UNAVAILABLE = "kernel_unavailable";

/** Native OS services (plugins.md §2.11): what the kernel tells main's presenter to draw for an
 *  approved `os.*` decision. Field names are Electron's, so the presenter passes them through. */
export type OsFilter = { name: string; extensions: string[] };
type PanelBase = { title?: string; message?: string; defaultPath?: string; buttonLabel?: string; filters?: OsFilter[] };
export type OsOpenPanel = PanelBase & { kind: "openPanel"; properties: ("openFile" | "openDirectory" | "multiSelections" | "createDirectory")[] };
export type OsSavePanel = PanelBase & { kind: "savePanel"; properties: ("createDirectory" | "showOverwriteConfirmation")[] };
export type OsShareItem = { filePaths: string[] } | { urls: string[] } | { texts: string[] };
export type OsShare = { kind: "share"; item: OsShareItem; x?: number; y?: number };
export type OsDrag = { kind: "drag"; files: string[] };
export type OsNotification = { kind: "notification"; id: string; title: string; subtitle?: string; body?: string; silent: boolean };
export type OsWithdraw = { kind: "withdraw"; id: string };
export type OsInstruction = OsOpenPanel | OsSavePanel | OsShare | OsDrag | OsNotification | OsWithdraw;
export interface OsPrepared { ticket: number; instruction: OsInstruction }
/** `os.mail.compose`: the kernel hands it to the person's mail app. */
export interface OsMail { to?: string[]; subject?: string; body?: string; attachments?: string[] }

/** A plugin's workspace grant (Q13): all workspaces, or the ones the person allowed. */
export interface PluginWorkspaces { all: boolean; workspaces: string[] }
