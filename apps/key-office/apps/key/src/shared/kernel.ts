/** The kernel authority's types (crates/key-kernel, docs/architecture/kernel-api.md). Main
 *  stamps every call with a Caller; the kernel decides; main executes what it approves. */
import type { ApiGrant } from "./local-api";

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
  facts?: { window?: WindowFacts; document?: DocumentFacts };
  confirmed?: boolean;
}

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
};

export type PluginState = "declared" | "enabled" | "active" | "idle" | "disabled";
export interface PluginInfo {
  id: string; name: string; version: string;
  layer: "kernel" | "shell" | "core" | "app" | "user";
  state: PluginState; alwaysOn: boolean; requires: string[]; requiredBy: string[]; effects: number;
}
export type KernelEffect =
  | { kind: "seam"; seam: string }
  | { kind: "consumer"; seam: string }
  | { kind: "actions"; patterns: string[] }
  | { kind: "hook"; hook: string }
  | { kind: "external"; label: string };
export interface AuditEntry {
  seq: number; at: number; kind: string; caller: string; subject: string;
  workspaceId?: string; outcome: string; detail?: string;
}
export interface SecretsStatus { backend: "keychain" | "local"; locked: boolean; error?: string }
export interface SecretInfo { name: string; hint: string; updatedAt: number }

/** The code every call fails with while the kernel is down: nothing runs without it. */
export const KERNEL_UNAVAILABLE = "kernel_unavailable";
