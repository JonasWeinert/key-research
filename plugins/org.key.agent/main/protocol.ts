// The main-process plumbing for crates/key-agent-core's framed commands.
export type AgentView = "home" | "library" | "database" | "source" | "note" | "document" | "files" | "terminal" | "agent";
export type AgentContext = {
  workspaceId: string | null;
  view: AgentView;
  documentKind: string | null;
  activeResourceId: string | null;
  selection: { resourceIds: string[]; text: string | null } | null;
  windowId?: number;
};
export type AgentGrant = { workspaceId: string; actions: string[]; allowMutations: boolean };
export type AgentActionSpec = {
  name: string; title: string; description: string; kinds: string[]; mutates: boolean; destructive?: boolean;
  params: Record<string, unknown>; result: Record<string, unknown>;
  contexts?: string[]; target?: "desktop" | "office" | "main" | "renderer"; requiresSelection?: boolean;
};
export type AgentDiscovery = { version: number; actions: AgentActionSpec[] };
export type AgentSession = {
  id: string; title: string; grant: AgentGrant; context: AgentContext; contextRevision: number;
  contextHistory: { revision: number; context: AgentContext }[];
};
/** The person's answer to a question: this call, every like call in the thread, every like
 *  call in the workspace (written to Settings), or no. key-agent-core's own one-shot approval
 *  (`approvals.resolve`) takes "allowOnce" for every allow: the wider scopes live in main
 *  (permissions.ts) and answer later questions before they reach the card. */
export type AgentDecision = "allowOnce" | "allowThread" | "allowWorkspace" | "deny";
export type AgentApprovalStatus = "pending" | "allowed" | "denied" | "consumed" | "revoked";
export type AgentApprovalCall = {
  sessionId: string; approvalId: string; contextRevision: number;
  action: string; arguments: Record<string, unknown>;
};
export type AgentApproval = Omit<AgentApprovalCall, "approvalId"> & {
  id: string; spec: AgentActionSpec; status: AgentApprovalStatus;
};
export type AgentCapabilities = {
  protocolVersion: number; engineAvailable: boolean; providers: string[]; features: string[];
};
export type AgentTool = {
  name: string; title: string; description: string;
  inputSchema: Record<string, unknown>; outputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean };
};
export interface AgentArgs {
  "agent.capabilities": Record<string, never>;
  "sessions.open": { sessionId: string; title: string; grant: AgentGrant; context: AgentContext };
  "sessions.list": Record<string, never>;
  "sessions.read": { sessionId: string };
  "sessions.rename": { sessionId: string; title: string };
  "sessions.delete": { sessionId: string };
  "context.set": { sessionId: string; expectedRevision: number; context: AgentContext };
  "grant.set": { sessionId: string; grant: AgentGrant };
  "catalogue.set": { discovery: AgentDiscovery };
  "tools.list": { sessionId: string };
  "approvals.request": AgentApprovalCall;
  "approvals.resolve": { sessionId: string; approvalId: string; contextRevision: number; decision: Extract<AgentDecision, "allowOnce" | "deny"> };
  "approvals.consume": AgentApprovalCall;
  "transcript.append": { sessionId: string; entries: AgentTranscriptEntry[] };
  "transcript.read": { sessionId: string };
  "snapshots.directory": { sessionId: string };
  "files.revert": { sessionId: string; snapshot: string };
}
export interface AgentResults {
  "agent.capabilities": AgentCapabilities;
  "sessions.open": AgentSession;
  "sessions.list": AgentSession[];
  "sessions.read": AgentSession;
  "sessions.rename": AgentSession;
  "sessions.delete": { deleted: true };
  "context.set": AgentSession;
  "grant.set": AgentSession;
  "catalogue.set": { actions: number };
  "tools.list": AgentTool[];
  "approvals.request": AgentApproval;
  "approvals.resolve": AgentApproval;
  "approvals.consume": AgentApproval;
  "transcript.append": { bytes: number };
  "transcript.read": AgentTranscriptEntry[];
  "snapshots.directory": { directory: string };
  "files.revert": { path: string; restored?: true; removed?: true };
}
/** One line of a thread's stored conversation (see plugins/org.key.agent/crates/key-agent-core/src/transcripts.rs). */
export type AgentTranscriptEntry = { type: string; [key: string]: unknown };
