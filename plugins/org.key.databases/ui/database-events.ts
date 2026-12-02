type OnEvent = (event: string, callback: (value: unknown) => void) => () => void;

/** Refresh custom layouts for this database and its workspace's background changes. */
export function subscribeDatabaseRefresh(on: OnEvent, workspaceId: string, databaseId: string, refresh: () => void) {
  const offDatabase = on("database-changed", value => {
    const event = value as { workspaceId?: string; databaseId?: string } | null;
    if (event?.workspaceId === workspaceId && event.databaseId === databaseId) refresh();
  });
  const offLibrary = on("library-changed", refresh);
  const offSources = on("library-sources-changed", value => {
    if ((value as { workspaceId?: string } | null)?.workspaceId === workspaceId) refresh();
  });
  return () => { offDatabase(); offLibrary(); offSources(); };
}
