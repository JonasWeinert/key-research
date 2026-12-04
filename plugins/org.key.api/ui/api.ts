/** External clients are callers `client:<id>` with grants from the plugin permission model
 *  (docs/architecture/plugins.md §2.7, §8). Credentials are issued only through Key's Settings. */
export interface ApiGrant {
  /** No action whose `mutates` fact is true. */
  readOnly: boolean;
  /** Per-workspace grants; null is "All workspaces". */
  workspaceIds: string[] | null;
  /** The `actions {patterns}` permission: exact names or `namespace.*`; null is every action. */
  actionNames: string[] | null;
  /** Destructive actions run without asking each time. Sealed OS services always ask. */
  preapprovedDestructive: boolean;
  /** The `os {services}` permission; os.* actions need their service. */
  os: OsService[];
  /** The `openExternalUrl` permission (plugins.md §2.7, System): os.url.* actions open links. */
  openExternalUrl: boolean;
  /** Folders whose files Office actions may open or write. */
  fileRoots: string[];
}
/** Native OS services (plugins.md §2.11). Dialogs and drag-out are sealed seams. Which action
 *  needs which service, and every other grant check, is the kernel's (crates/key-kernel). */
export const OS_SERVICES = ["dialogs", "dragOut", "share", "mail", "notifications", "openWith", "systemServices"] as const;
export type OsService = (typeof OS_SERVICES)[number];
export const SEALED_OS_SERVICES: readonly OsService[] = ["dialogs", "dragOut"];
/** A plugin's data namespace as an action rule (`plugin.data.*` is grantable per plugin
 *  namespace; the kernel decides what the rule lets through). `plugin.data.*` is every plugin's. */
export const pluginDataRule = (pluginId: string) => `plugin.data.${pluginId}.*`;
export const ALL_PLUGIN_DATA = "plugin.data.*";
/** A client the kernel holds (`kernel.permissions`): `cli` ones were paired by `key login` and
 *  call as `cli:<id>`; the others as `api:client:<id>`. */
export interface ApiClient { id: string; name: string; createdAt: string; grant: ApiGrant; kind?: "api" | "cli" }
/** Live use since Key started; nothing here is stored. */
export interface ApiClientActivity { lastSeenAt?: string; streams: number }
export interface ApiConfiguration { enabled: boolean; port: number }
/** A caller another plugin opened for a process it runs (an agent thread): read-only here. */
export interface ApiSessionInfo { id: string; name: string; workspaceId: string; startedAt: string; fileRoots: string[] }
export interface LocalApiStatus { configuration: ApiConfiguration; listening: boolean; error?: string; clients: ApiClient[]; activity: Record<string, ApiClientActivity>; sessions?: ApiSessionInfo[] }
/** One call in a client's audit trail, from the kernel (shared/kernel.ts `CallerActivity`). */
export type { CallerActivity as ApiCallActivity } from "../../../apps/key-office/apps/key/src/shared/kernel";
export interface LocalApiSettingsBridge {
  status(): Promise<LocalApiStatus>;
  configure(configuration: ApiConfiguration): Promise<LocalApiStatus>;
  issue(name: string, grant: ApiGrant): Promise<{ client: ApiClient; token: string }>;
  revoke(id: string): Promise<void>;
  /** Changes an existing client's grant (`clients.update`); it applies from the client's next request. */
  update?(id: string, grant: ApiGrant): Promise<ApiClient>;
  /** The actions Key offers, for picking rules (the window's catalogue). */
  catalogue?(): Promise<{ name: string; title?: string }[]>;
  /** Revokes a session caller and stops what runs it. */
  stopSession?(id: string): Promise<void>;
  /** A client's recent calls over REST, MCP and the CLI, newest first, from the kernel's audit log. */
  activity?(clientId: string): Promise<import("../../../apps/key-office/apps/key/src/shared/kernel").CallerActivity[]>;
}
