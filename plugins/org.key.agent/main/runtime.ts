// Supervises the headless key-agent runtime (vendor/key-agent, bundled to
// key-agent-runtime.mjs): a Node process speaking Key's framed protocol that runs
// the user's own agent tools. Electron starts it with ELECTRON_RUN_AS_NODE.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { RustHost } from "../../../apps/key-office/apps/key/src/main/rust-bridge";

export type AgentProviderId = "codex" | "claude" | "acp";
export type AgentAccess = "ask" | "auto" | "full";
export type AgentProviderStatus = {
  id: AgentProviderId; label: string; available: boolean; path: string | null; version: string | null;
  install: { summary: string; command: string | null; url: string } | null; problem: string | null;
};
/** A model as the provider's CLI lists it, and a slash command the provider runs itself. */
export type AgentModelInfo = { id: string; label: string; description: string | null; isDefault: boolean };
export type AgentCommandInfo = { name: string; description: string | null; hint: string | null };
export type AgentCatalog = { provider: AgentProviderId; models: AgentModelInfo[]; commands: AgentCommandInfo[]; rewind: boolean };
export type AgentRuntimeEvent =
  | { type: "session.ready"; sessionId: string; provider: AgentProviderId; nativeId: string; model: string | null }
  | { type: "session.exited"; sessionId: string; error: string | null }
  | { type: "turn.started"; sessionId: string; turnId: string }
  | { type: "message.delta" | "reasoning.delta"; sessionId: string; turnId: string; itemId: string; text: string }
  | { type: "message.completed"; sessionId: string; turnId: string; itemId: string; text: string }
  | { type: "tool.started"; sessionId: string; turnId: string; itemId: string; kind: "command" | "fileChange" | "tool"; title: string; detail: string | null }
  | { type: "tool.output"; sessionId: string; itemId: string; text: string }
  | { type: "tool.completed"; sessionId: string; itemId: string; status: "completed" | "failed" | "declined"; output: string | null }
  | { type: "diff"; sessionId: string; itemId: string; path: string; patch: string }
  | { type: "file.snapshot"; sessionId: string; itemId: string; path: string; snapshot: string; existed: boolean }
  | { type: "session.catalog"; sessionId: string; models: AgentModelInfo[] | null; commands: AgentCommandInfo[] }
  | { type: "approval.requested"; sessionId: string; requestId: string; kind: "command" | "fileChange" | "tool"; title: string; detail: string | null; cwd: string | null }
  | { type: "approval.resolved"; sessionId: string; requestId: string; decision: "allow" | "deny" }
  | { type: "turn.completed"; sessionId: string; turnId: string; status: "completed" | "interrupted" | "failed"; error: string | null; checkpoint?: string | null; /** Tokens the turn used, when the provider says. */ tokens?: number | null };

export interface AgentRuntimeArgs {
  "runtime.capabilities": Record<string, never>;
  "providers.detect": Record<string, never>;
  "providers.catalog": { provider: AgentProviderId; cwd: string; command?: string[] };
  "session.start": {
    sessionId: string; provider: AgentProviderId; cwd: string; title: string; access: AgentAccess;
    model?: string; resume?: string; command?: string[]; mcp?: { name: string; url: string; headers?: Record<string, string> }[];
    rewind?: { beforeTurnId: string; checkpoint: string | null }; snapshots?: string;
    systemPrompt?: string; isolated?: boolean;
  };
  "turn.send": { sessionId: string; text: string };
  "turn.interrupt": { sessionId: string };
  "approval.respond": { sessionId: string; requestId: string; decision: "allow" | "deny" };
  "session.stop": { sessionId: string };
}
export interface AgentRuntimeResults {
  "runtime.capabilities": { protocolVersion: number; version: string; providers: AgentProviderStatus[]; sessions: string[] };
  "providers.detect": AgentProviderStatus[];
  "providers.catalog": AgentCatalog;
  "session.start": { sessionId: string; provider: AgentProviderId; nativeId: string };
  "turn.send": { turnId: string };
  "turn.interrupt": { interrupted: boolean };
  "approval.respond": { decision: "allow" | "deny" };
  "session.stop": { stopped: boolean };
}

/** Where the built runtime is: packaged resources, else the repository's build output. */
export function runtimeScript(packaged: boolean, resources: string, repo: string): string {
  return packaged ? join(resources, "key-agent/key-agent-runtime.mjs") : join(repo, "target/key-agent-runtime/key-agent-runtime.mjs");
}

export class AgentRuntime {
  private host?: RustHost;
  private ended = false;
  constructor(
    private readonly script: string,
    private readonly options: {
      node?: string;
      env?: Record<string, string>;
      onEvent?: (event: AgentRuntimeEvent) => void;
      onExit?: (error: Error) => void;
    } = {},
  ) {}
  available(): boolean { return existsSync(this.script); }
  private process(): RustHost {
    if (this.host) return this.host;
    const host = new RustHost({
      executable: this.options.node ?? process.execPath,
      args: [this.script],
      label: "The agent runtime",
      env: { ELECTRON_RUN_AS_NODE: "1", ...this.options.env },
      onEvent: (name, result) => { if (name === "agent.event") this.options.onEvent?.(result as AgentRuntimeEvent); },
      onExit: (error) => {
        if (this.host !== host) return;
        this.host = undefined;
        this.options.onExit?.(error);
      },
    });
    this.host = host;
    return host;
  }
  invoke<K extends keyof AgentRuntimeArgs>(command: K, args: AgentRuntimeArgs[K]): Promise<AgentRuntimeResults[K]> {
    if (this.ended) return Promise.reject(new Error("The agent runtime has stopped"));
    if (!this.available()) return Promise.reject(new Error("The agent runtime is not built"));
    // Starting a provider waits for its handshake; a turn's progress arrives as events.
    return this.process().invoke(command, args as Record<string, unknown>, { timeoutMs: command === "session.start" ? 120_000 : 60_000 }) as Promise<AgentRuntimeResults[K]>;
  }
  async shutdown(): Promise<boolean> {
    this.ended = true;
    const host = this.host;
    this.host = undefined;
    return host ? host.shutdown() : true;
  }
}
