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
/** Native OS services (plugins.md §2.11). Dialogs and drag-out are sealed seams. */
export const OS_SERVICES = ["dialogs", "dragOut", "share", "mail", "notifications", "openWith", "systemServices"] as const;
export type OsService = (typeof OS_SERVICES)[number];
export const SEALED_OS_SERVICES: readonly OsService[] = ["dialogs", "dragOut"];
const OS_NAMESPACES: Record<string, OsService> = { dialog: "dialogs", drag: "dragOut", share: "share", mail: "mail", notification: "notifications", file: "openWith", services: "systemServices" };
/** Opening links is its own permission, not an OS service. */
export const opensExternalUrl = (action: string) => action.startsWith("os.url.");
/** The OS service an os.* action belongs to; undefined for links (openExternalUrl) and any other action. */
export function osService(action: string): OsService | undefined {
  const [namespace, service] = action.split(".");
  return namespace === "os" && !opensExternalUrl(action) ? OS_NAMESPACES[service] ?? "systemServices" : undefined;
}
/** `a.b.*` matches names under `a.b.`; anything else matches exactly (as manifests do). */
export const actionPatternMatches = (pattern: string, name: string) => pattern.endsWith(".*") ? name.startsWith(pattern.slice(0, -1)) : pattern === name;
export interface ApiClient { id: string; name: string; createdAt: string; grant: ApiGrant }
/** Live use since Key started; nothing here is stored. */
export interface ApiClientActivity { lastSeenAt?: string; streams: number }
export interface ApiConfiguration { enabled: boolean; port: number }
/** A caller another plugin opened for a process it runs (an agent thread): read-only here. */
export interface ApiSessionInfo { id: string; name: string; workspaceId: string; startedAt: string; fileRoots: string[] }
export interface LocalApiStatus { configuration: ApiConfiguration; listening: boolean; error?: string; clients: ApiClient[]; activity: Record<string, ApiClientActivity>; sessions?: ApiSessionInfo[] }
export interface LocalApiSettingsBridge {
  status(): Promise<LocalApiStatus>;
  configure(configuration: ApiConfiguration): Promise<LocalApiStatus>;
  issue(name: string, grant: ApiGrant): Promise<{ client: ApiClient; token: string }>;
  revoke(id: string): Promise<void>;
  /** Revokes a session caller and stops what runs it. */
  stopSession?(id: string): Promise<void>;
}
