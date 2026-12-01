import type { IpcMain } from "electron";
import type { ApiClientActivity, ApiConfiguration, ApiGrant, ApiSessionInfo, LocalApiSettingsBridge, LocalApiStatus } from "../ui/api";
import type { CallerActivity } from "../../../apps/key-office/apps/key/src/shared/kernel";
import type { ApiCredentials } from "./credentials";
import type { LocalApiServer } from "./server";
export class ApiSettings implements LocalApiSettingsBridge {
  constructor(private readonly server: Pick<LocalApiServer, "status" | "configure">, private readonly credentials: Pick<ApiCredentials, "list" | "issue" | "revoke"> & Partial<Pick<ApiCredentials, "activity">>, private readonly live: () => Record<string, ApiClientActivity> = () => ({}),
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
  async revoke(id: string) { if (typeof id !== "string" || !id || id.length > 128) throw Error("Name the API client to revoke"); await this.credentials.revoke(id); }
}
export function registerApiSettingsIpc(ipc: Pick<IpcMain, "handle" | "removeHandler">, settings: LocalApiSettingsBridge, authorize: (sender: number) => void): () => void {
  const channels = ["key:local-api-status", "key:local-api-configure", "key:local-api-issue", "key:local-api-revoke", "key:local-api-stop-session", "key:local-api-activity"];
  ipc.handle(channels[0], event => { authorize(event.sender.id); return settings.status(); });
  ipc.handle(channels[1], (event, configuration: ApiConfiguration) => { authorize(event.sender.id); return settings.configure(configuration); });
  ipc.handle(channels[2], (event, name: string, grant: ApiGrant) => { authorize(event.sender.id); return settings.issue(name, grant); });
  ipc.handle(channels[3], (event, id: string) => { authorize(event.sender.id); return settings.revoke(id); });
  ipc.handle(channels[4], (event, id: string) => { authorize(event.sender.id); return settings.stopSession?.(id); });
  ipc.handle(channels[5], (event, id: string) => { authorize(event.sender.id); return settings.activity?.(id) ?? []; });
  return () => channels.forEach(channel => ipc.removeHandler(channel));
}
