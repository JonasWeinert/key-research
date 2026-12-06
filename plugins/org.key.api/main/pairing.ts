// Pairing a command-line client (B3's `key login`) or an add-in in another app (Key Cite for
// Word and for LibreOffice, V4) without copying a token by hand. The client posts its name and a
// six-digit code; Key shows both in a sheet, and the person picks read only or read and write
// (a command-line client) and this workspace or all of them. Only then is a token issued, to that
// waiting request alone. Nothing is issued if the request went away meanwhile. An add-in's token
// reads only, and only what citing and placing review outputs need (`ADDIN_ACTIONS`).
import type { ApiClient, ApiGrant } from "../ui/api";
import type { ApiCredentials } from "./credentials";
import { rejectRequest } from "./request";

export interface PairingWorkspace { id: string; name: string }
export interface PairingPrompt { message: string; detail: string; buttons: string[]; defaultId: number; cancelId: number; checkbox: string }
export interface PairingAnswer { response: number; checked: boolean; workspaceId: string }
export interface PairingDependencies {
  credentials: Pick<ApiCredentials, "issue">;
  /** Whether the command line (org.key.cli) is on; its pairing is refused while off. */
  enabled?(): Promise<boolean>;
  /** Whether Documents (org.key.office), whose add-ins these are, is on; theirs is refused while off. */
  addinsEnabled?(): Promise<boolean>;
  workspaces(): Promise<PairingWorkspace[]>;
  /** A native sheet on the workspace's window (or the front window); undefined when none is open. */
  ask(workspaceId: string | undefined, prompt: PairingPrompt): Promise<PairingAnswer | undefined>;
  now?(): number;
}
/** `addin`: an add-in in another app asks (its token is `addinGrant`'s), else a command-line client. */
export interface PairingRequest { name: string; code: string; readOnly: boolean; workspace?: string; addin?: boolean }
export interface PairingResult { token: string; client: ApiClient; workspaces: PairingWorkspace[]; workspaceId: string }

const KEYS = new Set(["name", "code", "readOnly", "workspace", "addin"]);
export function validatePairing(value: unknown): PairingRequest {
  const v = value as Record<string, unknown>;
  if (!v || typeof v !== "object" || Array.isArray(v) || Object.keys(v).some((key) => !KEYS.has(key)) ||
    typeof v.name !== "string" || !v.name.trim() || v.name.trim().length > 64 || /[\u0000-\u001f]/.test(v.name) ||
    typeof v.code !== "string" || !/^\d{3}-\d{3}$/.test(v.code) ||
    (v.readOnly !== undefined && typeof v.readOnly !== "boolean") ||
    (v.workspace !== undefined && (typeof v.workspace !== "string" || !v.workspace.trim() || v.workspace.length > 256)) ||
    (v.addin !== undefined && typeof v.addin !== "boolean")) {
    return rejectRequest(400, "invalid_request", "Pair with {name, code: \"123-456\", readOnly?, workspace?, addin?}");
  }
  return { name: v.name.trim(), code: v.code, readOnly: v.readOnly === true, ...(typeof v.workspace === "string" ? { workspace: v.workspace.trim() } : {}), ...(v.addin === true ? { addin: true } : {}) };
}

export const pairingGrant = (readOnly: boolean, workspaceIds: string[] | null): ApiGrant =>
  ({ readOnly, workspaceIds, actionNames: null, preapprovedDestructive: false, os: [], openExternalUrl: false, fileRoots: [] });

/** What an add-in may call: Office's citation actions (the Zotero field it inserts), searching the
 *  library and formatting citations of what it finds, and review outputs to place. */
// Key Cite's pane is Key's own Citations pane: it also lists the styles, checks the cited works,
// reads a source's details for its cards, and groups and links citations as Key does. The finder
// (office.citation.pick) opens in Key, where the person picks.
export const ADDIN_ACTIONS = ["office.citation.*", "library.source.search", "library.source.get", "library.source.list", "library.cite.items", "library.cite.render", "library.cite.styles", "library.cite.check", "library.cite.links", "library.cite.group", "review.output.*"];
export const addinGrant = (workspaceIds: string[] | null): ApiGrant => ({ ...pairingGrant(true, workspaceIds), actionNames: [...ADDIN_ACTIONS] });
/** An add-in's grant follows the add-in Key carries: one paired before an update widened what
 *  it needs (Key Cite's pane lists works and checks references) gets the current actions, with
 *  its workspaces and read-only kept. Add-in grants are the ones naming `office.citation.*`. */
export async function refreshAddinGrants(credentials: Pick<ApiCredentials, "list" | "update">): Promise<number> {
  let updated = 0;
  for (const client of await credentials.list()) {
    const names = client.grant?.actionNames;
    if (!names?.includes("office.citation.*") || ADDIN_ACTIONS.every((n) => names.includes(n))) continue;
    await credentials.update(client.id, { ...client.grant, actionNames: [...new Set([...names, ...ADDIN_ACTIONS])] });
    updated++;
  }
  return updated;
}

export class ApiPairing {
  private pending = false;
  private recent: number[] = [];
  constructor(private readonly deps: PairingDependencies) {}
  /** One request at a time and at most ten a minute, so no local process can flood Key with sheets. */
  async pair(body: unknown, signal: AbortSignal): Promise<PairingResult> {
    const request = validatePairing(body);
    if (request.addin) {
      if (this.deps.addinsEnabled && !await this.deps.addinsEnabled()) return rejectRequest(403, "plugin_disabled", "Documents is turned off in Key. Turn it on in Settings › Plugins to pair.");
    } else if (this.deps.enabled && !await this.deps.enabled()) return rejectRequest(403, "plugin_disabled", "Command Line is turned off in Key. Turn it on in Settings › Plugins to pair.");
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
      const answer = await this.deps.ask(wanted?.id, request.addin ? {
        message: `Allow “${request.name}” to use Key?`,
        detail: `An add-in in another app is asking to connect through the local API. Check that the add-in shows the code ${request.code}.\n\n` +
          "It can search your library, format citations and fetch review outputs to put in its document. It cannot change anything in Key.\n\n" +
          "You can remove it later in Settings → Local API.",
        buttons: ["Allow", "Don't Allow"],
        defaultId: 0, cancelId: 1,
        checkbox: "Allow every workspace, not only this one",
      } : {
        message: `Allow “${request.name}” to use Key?`,
        detail: `A command-line client is asking to connect through the local API. Check that your terminal shows the code ${request.code}.\n\n` +
          "Read Only lets it search, read and export your library. Read and Write also lets it add, change and open things; Key still asks before anything destructive.\n\n" +
          "You can change or remove it later in Settings → Local API.",
        buttons: request.readOnly ? ["Read Only", "Read and Write", "Don't Allow"] : ["Read and Write", "Read Only", "Don't Allow"],
        defaultId: 0, cancelId: 2,
        checkbox: "Allow every workspace, not only this one",
      });
      if (!answer) return rejectRequest(409, "no_window", wanted ? `Open “${wanted.name}” in Key to answer the pairing request` : "Open a Key window to answer the pairing request");
      if (answer.response === (request.addin ? 1 : 2) || answer.response < 0) return rejectRequest(403, "pairing_denied", "Pairing was not allowed in Key");
      if (signal.aborted) return rejectRequest(400, "invalid_request", "The pairing request went away");
      const readOnly = request.readOnly ? answer.response === 0 : answer.response === 1;
      const workspaceIds = answer.checked ? null : [answer.workspaceId];
      // A command-line client is the CLI's: the kernel stamps its calls `cli:<id>`. An add-in is
      // an API client with its own narrow grant.
      const { token, client } = request.addin
        ? await this.deps.credentials.issue(request.name, addinGrant(workspaceIds), "api")
        : await this.deps.credentials.issue(request.name, pairingGrant(readOnly, workspaceIds), "cli");
      const allowed = workspaces.filter((w) => workspaceIds === null || workspaceIds.includes(w.id));
      return { token, client, workspaces: allowed, workspaceId: answer.workspaceId };
    } finally {
      this.pending = false;
    }
  }
}
