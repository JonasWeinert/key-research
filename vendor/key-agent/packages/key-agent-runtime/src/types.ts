// The runtime's typed boundary with Key. Provider-native frames never cross it.

export type ProviderId = "codex" | "claude" | "acp";

/** How much the agent may do before it asks. */
export type AccessMode = "ask" | "auto" | "full";

export interface ProviderStatus {
  readonly id: ProviderId;
  readonly label: string;
  readonly available: boolean;
  readonly path: string | null;
  readonly version: string | null;
  /** How to install the tool when it is missing; null when it is installed. */
  readonly install: { readonly summary: string; readonly command: string | null; readonly url: string } | null;
  readonly problem: string | null;
}

/** An MCP endpoint the provider should connect to, supplied by Key's API (B2). */
export interface McpEndpoint {
  readonly name: string;
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface SessionStart {
  readonly sessionId: string;
  readonly provider: ProviderId;
  readonly cwd: string;
  readonly title: string;
  readonly model?: string;
  readonly access: AccessMode;
  /** The provider's own thread/session id from an earlier run. */
  readonly resume?: string;
  /** For ACP: the agent command line, e.g. ["gemini", "--experimental-acp"]. */
  readonly command?: readonly string[];
  readonly mcp?: readonly McpEndpoint[];
  /** Start from an earlier point of the provider's conversation (edit and resend). */
  readonly rewind?: Rewind;
  /** A private directory for the files' contents before the agent writes them. */
  readonly snapshots?: string;
  /** Text added to the provider's system prompt (Claude Code's --append-system-prompt). */
  readonly systemPrompt?: string;
  /** Start without the person's own plugins, MCP servers and user settings (Claude Code). */
  readonly isolated?: boolean;
}

/** Where to rewind to: drop `beforeTurnId` and every later turn. `checkpoint` is the
 *  provider's own marker for the end of the turn before it (null: rewind to the start). */
export interface Rewind {
  readonly beforeTurnId: string;
  readonly checkpoint: string | null;
}

/** A model the provider offers, as its CLI lists it. */
export interface ModelInfo {
  readonly id: string;
  readonly label: string;
  readonly description: string | null;
  readonly isDefault: boolean;
}

/** A slash command the provider runs itself; Key forwards `/name args` to it. */
export interface CommandInfo {
  readonly name: string;
  readonly description: string | null;
  readonly hint: string | null;
}

export interface ProviderCatalog {
  readonly provider: ProviderId;
  readonly models: readonly ModelInfo[];
  readonly commands: readonly CommandInfo[];
  /** Whether edit-and-resend can rewind this provider's conversation. */
  readonly rewind: boolean;
}

/** What `providers.catalog` needs to ask a provider for its lists. */
export interface CatalogRequest {
  readonly cwd: string;
  readonly command?: readonly string[];
}

export type ApprovalKind = "command" | "fileChange" | "tool";
export type ApprovalDecision = "allow" | "deny";
export type TurnStatus = "completed" | "interrupted" | "failed";

export type RuntimeEvent =
  | { type: "session.ready"; sessionId: string; provider: ProviderId; nativeId: string; model: string | null }
  | { type: "session.exited"; sessionId: string; error: string | null }
  | { type: "turn.started"; sessionId: string; turnId: string }
  | { type: "message.delta"; sessionId: string; turnId: string; itemId: string; text: string }
  | { type: "message.completed"; sessionId: string; turnId: string; itemId: string; text: string }
  | { type: "reasoning.delta"; sessionId: string; turnId: string; itemId: string; text: string }
  | {
      type: "tool.started";
      sessionId: string;
      turnId: string;
      itemId: string;
      kind: ApprovalKind;
      title: string;
      detail: string | null;
    }
  | { type: "tool.output"; sessionId: string; itemId: string; text: string }
  | {
      type: "tool.completed";
      sessionId: string;
      itemId: string;
      status: "completed" | "failed" | "declined";
      output: string | null;
    }
  | { type: "diff"; sessionId: string; itemId: string; path: string; patch: string }
  | {
      type: "file.snapshot";
      sessionId: string;
      itemId: string;
      path: string;
      /** The saved contents' id in the snapshot directory. */
      snapshot: string;
      /** False when the file did not exist yet (reverting removes it). */
      existed: boolean;
    }
  | { type: "session.catalog"; sessionId: string; models: readonly ModelInfo[] | null; commands: readonly CommandInfo[] }
  | {
      type: "approval.requested";
      sessionId: string;
      requestId: string;
      kind: ApprovalKind;
      title: string;
      detail: string | null;
      cwd: string | null;
    }
  | { type: "approval.resolved"; sessionId: string; requestId: string; decision: ApprovalDecision }
  | {
      type: "turn.completed";
      sessionId: string;
      turnId: string;
      status: TurnStatus;
      error: string | null;
      /** The provider's marker for the conversation's end after this turn (Claude Code). */
      checkpoint?: string | null;
      /** Tokens the turn used, when the provider says. */
      tokens?: number | null;
    };

export type EmitEvent = (event: RuntimeEvent) => void;

/** One live provider conversation. Drivers own all native protocol detail. */
export interface ProviderSession {
  readonly nativeId: string;
  send(text: string): Promise<{ turnId: string }>;
  interrupt(): Promise<void>;
  respond(requestId: string, decision: ApprovalDecision): Promise<void>;
  stop(): Promise<void>;
}

export interface ProviderDriver {
  readonly id: ProviderId;
  readonly label: string;
  detect(): Promise<ProviderStatus>;
  start(options: SessionStart, emit: EmitEvent): Promise<ProviderSession>;
  /** The provider's own model and command lists, asked of its CLI. */
  catalog(request: CatalogRequest): Promise<ProviderCatalog>;
}
