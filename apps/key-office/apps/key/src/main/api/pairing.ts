// Pairing a command-line client (B3's `key login`) without copying a token by hand. The
// client posts its name and a six-digit code; Key shows both in a sheet, and the person picks
// read only or read and write, and this workspace or all of them. Only then is a token issued,
// to that waiting request alone. Nothing is issued if the request went away meanwhile.
import type { ApiClient, ApiGrant } from "../../shared/local-api";
import type { ApiCredentials } from "./credentials";
import { rejectRequest } from "./request";

export interface PairingWorkspace { id: string; name: string }
export interface PairingPrompt { message: string; detail: string; buttons: string[]; defaultId: number; cancelId: number; checkbox: string }
export interface PairingAnswer { response: number; checked: boolean; workspaceId: string }
export interface PairingDependencies {
  credentials: Pick<ApiCredentials, "issue">;
  /** Whether the command line (org.key.cli) is on; pairing is its, so it is refused while off. */
  enabled?(): Promise<boolean>;
  workspaces(): Promise<PairingWorkspace[]>;
  /** A native sheet on the workspace's window (or the front window); undefined when none is open. */
  ask(workspaceId: string | undefined, prompt: PairingPrompt): Promise<PairingAnswer | undefined>;
  now?(): number;
}
export interface PairingRequest { name: string; code: string; readOnly: boolean; workspace?: string }
export interface PairingResult { token: string; client: ApiClient; workspaces: PairingWorkspace[]; workspaceId: string }

const KEYS = new Set(["name", "code", "readOnly", "workspace"]);
export function validatePairing(value: unknown): PairingRequest {
  const v = value as Record<string, unknown>;
  if (!v || typeof v !== "object" || Array.isArray(v) || Object.keys(v).some((key) => !KEYS.has(key)) ||
    typeof v.name !== "string" || !v.name.trim() || v.name.trim().length > 64 || /[\u0000-\u001f]/.test(v.name) ||
    typeof v.code !== "string" || !/^\d{3}-\d{3}$/.test(v.code) ||
    (v.readOnly !== undefined && typeof v.readOnly !== "boolean") ||
    (v.workspace !== undefined && (typeof v.workspace !== "string" || !v.workspace.trim() || v.workspace.length > 256))) {
    return rejectRequest(400, "invalid_request", "Pair with {name, code: \"123-456\", readOnly?, workspace?}");
  }
  return { name: v.name.trim(), code: v.code, readOnly: v.readOnly === true, ...(typeof v.workspace === "string" ? { workspace: v.workspace.trim() } : {}) };
}

export const pairingGrant = (readOnly: boolean, workspaceIds: string[] | null): ApiGrant =>
  ({ readOnly, workspaceIds, actionNames: null, preapprovedDestructive: false, os: [], openExternalUrl: false, fileRoots: [] });

export class ApiPairing {
  private pending = false;
  private recent: number[] = [];
  constructor(private readonly deps: PairingDependencies) {}
  /** One request at a time and at most ten a minute, so no local process can flood Key with sheets. */
  async pair(body: unknown, signal: AbortSignal): Promise<PairingResult> {
    const request = validatePairing(body);
    if (this.deps.enabled && !await this.deps.enabled()) return rejectRequest(403, "plugin_disabled", "Command Line is turned off in Key. Turn it on in Settings › Plugins to pair.");
    const now = this.deps.now?.() ?? Date.now();
    this.recent = this.recent.filter((at) => now - at < 60_000);
    if (this.pending) return rejectRequest(409, "pairing_pending", "Key is already showing a pairing request; answer it first");
    if (this.recent.length >= 10) return rejectRequest(429, "too_many_requests", "Too many pairing requests; wait a minute");
    this.recent.push(now);
    this.pending = true;
    try {
      const workspaces = await this.deps.workspaces();
      let wanted: PairingWorkspace | undefined;
      if (request.workspace) {
        const named = workspaces.filter((w) => w.id === request.workspace || w.name.toLowerCase() === request.workspace!.toLowerCase());
        if (named.length !== 1) return rejectRequest(404, "unknown_workspace", named.length ? `Several workspaces are called “${request.workspace}”; use its id` : `No workspace “${request.workspace}”`);
        wanted = named[0];
      }
      const answer = await this.deps.ask(wanted?.id, {
        message: `Allow “${request.name}” to use Key?`,
        detail: `A command-line client is asking to connect through the local API. Check that your terminal shows the code ${request.code}.\n\n` +
          "Read Only lets it search, read and export your library. Read and Write also lets it add, change and open things; Key still asks before anything destructive.\n\n" +
          "You can change or remove it later in Settings → Local API.",
        buttons: request.readOnly ? ["Read Only", "Read and Write", "Don't Allow"] : ["Read and Write", "Read Only", "Don't Allow"],
        defaultId: 0, cancelId: 2,
        checkbox: "Allow every workspace, not only this one",
      });
      if (!answer) return rejectRequest(409, "no_window", wanted ? `Open “${wanted.name}” in Key to answer the pairing request` : "Open a Key window to answer the pairing request");
      if (answer.response === 2 || answer.response < 0) return rejectRequest(403, "pairing_denied", "Pairing was not allowed in Key");
      if (signal.aborted) return rejectRequest(400, "invalid_request", "The pairing request went away");
      const readOnly = request.readOnly ? answer.response === 0 : answer.response === 1;
      const workspaceIds = answer.checked ? null : [answer.workspaceId];
      // A paired client is the CLI's: the kernel stamps its calls `cli:<id>`.
      const { token, client } = await this.deps.credentials.issue(request.name, pairingGrant(readOnly, workspaceIds), "cli");
      const allowed = workspaces.filter((w) => workspaceIds === null || workspaceIds.includes(w.id));
      return { token, client, workspaces: allowed, workspaceId: answer.workspaceId };
    } finally {
      this.pending = false;
    }
  }
}
