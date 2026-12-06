import type { ApiClientActivity, ApiConfiguration, ApiGrant, ApiSessionInfo, LocalApiSettingsBridge, LocalApiStatus } from "../ui/api";
import type { CallerActivity } from "../../../apps/key-office/apps/key/src/shared/kernel";
import type { ApiCredentials } from "./credentials";
import type { LocalApiServer } from "./server";
export class ApiSettings implements LocalApiSettingsBridge {
  constructor(private readonly server: Pick<LocalApiServer, "status" | "configure">, private readonly credentials: Pick<ApiCredentials, "list" | "issue" | "revoke"> & Partial<Pick<ApiCredentials, "activity" | "update">>, private readonly live: () => Record<string, ApiClientActivity> = () => ({}),
    private sessions?: { list(): ApiSessionInfo[] | Promise<ApiSessionInfo[]>; stopSession(id: string): Promise<void> }) {}
  /** Shows the session callers (shared/api-sessions.ts) beside the clients. */
  useSessions(sessions: { list(): ApiSessionInfo[] | Promise<ApiSessionInfo[]>; stopSession(id: string): Promise<void> }) { this.sessions = sessions; }
  async status(): Promise<LocalApiStatus> {
    const clients = await this.credentials.list(), activity = this.live();
    const sessions = this.sessions ? await this.sessions.list() : undefined;
    return { ...this.server.status(), clients, activity: Object.fromEntries(clients.filter(client => activity[client.id]).map(client => [client.id, activity[client.id]])), ...(sessions ? { sessions } : {}) };
  }
  /** One client's recent calls (REST, MCP, CLI) from the kernel's audit log; no parameters. */
  async activity(clientId: string): Promise<CallerActivity[]> {
    if (typeof clientId !== "string" || !clientId || clientId.length > 128) throw Error("Name the API client");
    return this.credentials.activity ? this.credentials.activity(clientId, 30) : [];
  }
  async stopSession(id: string) {
    if (typeof id !== "string" || !id || id.length > 128 || !this.sessions) throw Error("Name the session to stop");
    await this.sessions.stopSession(id);
  }
  async configure(configuration: ApiConfiguration): Promise<LocalApiStatus> { await this.credentials.list(); await this.server.configure(configuration); return this.status(); }
  issue(name: string, grant: ApiGrant) { return this.credentials.issue(name, grant); }
  async update(id: string, grant: ApiGrant) {
    if (typeof id !== "string" || !id || id.length > 128) throw Error("Name the API client to change");
    if (!grant || typeof grant !== "object" || Array.isArray(grant)) throw Error("Give the client's new access");
    if (!this.credentials.update) throw Error("Changing a client's access is not available");
    return this.credentials.update(id, grant);
  }
  async revoke(id: string) { if (typeof id !== "string" || !id || id.length > 128) throw Error("Name the API client to revoke"); await this.credentials.revoke(id); }
}
/** Settings › Local API & command line as the package's user-only actions (manifest `userOnly`): the kernel lets
 *  only the person's windows run them and main takes them only from a workspace shell, so no API,
 *  MCP, CLI, agent or plugin caller can mint a token or change the listener. */
export function apiSettingsActions(settings: LocalApiSettingsBridge): Record<string, (params: Record<string, unknown>) => Promise<unknown>> {
  return {
    "api.status": () => settings.status(),
    "api.configure": (p) => settings.configure({ enabled: p.enabled as boolean, port: p.port as number }),
    "api.clients.issue": (p) => settings.issue(p.name as string, p.grant as ApiGrant),
    "api.clients.update": (p) => { if (!settings.update) throw Error("Changing a client's access is not available"); return settings.update(p.id as string, p.grant as ApiGrant); },
    "api.clients.revoke": async (p) => { await settings.revoke(p.id as string); return null; },
    "api.clients.activity": async (p) => (await settings.activity?.(p.clientId as string)) ?? [],
    "api.sessions.stop": async (p) => { await settings.stopSession?.(p.id as string); return null; },
  };
}
