// The `org.key.api.sessions` seam (docs/architecture/plugins.md §2.3, §8): short-lived API
// callers that another app plugin opens for a process it runs, such as an agent session
// (org.key.agent). Each is a caller with its own grant, served over a private loopback MCP
// endpoint that exists only while a session is open. Nothing here is stored.
import type { ActionCatalogue, ActionReply, ActionSpec } from "../../../apps/key-office/apps/key/src/shared/actions";

export const API_SESSIONS_SEAM = "org.key.api.sessions";

/** B2's dispatcher as a caller sees it: discovery and calls under that caller's grant. */
export interface ApiActions {
  list(clientId: string, workspaceId: string): Promise<ActionCatalogue>;
  run(clientId: string, workspaceId: string, name: string, input: unknown, signal?: AbortSignal): Promise<ActionReply>;
}

export interface ApiSessionOptions {
  /** Shown in Key's confirmations, e.g. "Agent: Summarise chapter 2". */
  name: string;
  /** The one workspace the caller's grant covers. */
  workspaceId: string;
  /** The folder the user chose for the process (an agent thread's working folder): the only
   *  files Office and `os.file.*` actions may use. None grants no files. */
  folder?: string | null;
  /** Ends the process when the person stops the session in Settings › Local API & command line. */
  stop(): Promise<void>;
  /** The MCP server's instructions: null for none (an agent that has them in its own prompt);
   *  left out, Key's short brief on its tools. */
  instructions?: string | null;
  /** The tools its MCP server lists: the core set with find and run (default), or every action. */
  tools?: "core" | "all";
  /** Narrows what the caller's MCP server lists and runs (the agent's view filter). */
  wrap?(actions: ApiActions, clientId: string): ApiActions;
  /** A destructive call to approve. Sealed OS services (dialogs, drag-out) never come here:
   *  they always ask in Key's own sheet. */
  confirm(spec: ActionSpec, params: Record<string, unknown>, signal?: AbortSignal): Promise<boolean>;
}

export interface ApiSession {
  /** The caller, `client:<clientId>` in the permission model. */
  clientId: string;
  /** Streamable HTTP on 127.0.0.1; send `headers` with every request. */
  mcp: { url: string; headers: Record<string, string> };
  close(): Promise<void>;
}

export interface ApiSessions {
  /** What Key tells every MCP client about its tools: a heading line, then one line per point.
   *  A plugin whose agent has its own prompt puts these lines there (and opens its sessions
   *  with `instructions: null`). */
  readonly toolsBrief: string;
  open(options: ApiSessionOptions): Promise<ApiSession>;
}
