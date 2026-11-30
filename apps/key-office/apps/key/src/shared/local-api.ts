/** External-client credentials are issued only through Key's Settings. */
export interface ApiGrant {
  readOnly: boolean;
  workspaceIds: string[] | null;
  actionNames: string[] | null;
  preapprovedWrites: boolean;
  fileRoots: string[];
}
export interface ApiClient { id: string; name: string; createdAt: string; grant: ApiGrant }
export interface ApiConfiguration { enabled: boolean; port: number }
export interface LocalApiStatus { configuration: ApiConfiguration; listening: boolean; error?: string; clients: ApiClient[] }
export interface LocalApiSettingsBridge {
  status(): Promise<LocalApiStatus>;
  configure(configuration: ApiConfiguration): Promise<LocalApiStatus>;
  issue(name: string, grant: ApiGrant): Promise<{ client: ApiClient; token: string }>;
  revoke(id: string): Promise<void>;
}
