import { expect, it, vi } from "vitest";
import { subscribeDatabaseRefresh } from "../ui/database-events";

it("refreshes only for this database and workspace's background changes", () => {
  const listeners = new Map<string, (value: unknown) => void>();
  const on = (event: string, callback: (value: unknown) => void) => {
    listeners.set(event, callback);
    return () => { listeners.delete(event); };
  };
  const refresh = vi.fn();
  const off = subscribeDatabaseRefresh(on, "w", "db", refresh);
  listeners.get("library-sources-changed")?.({ workspaceId: "other" });
  listeners.get("database-changed")?.({ workspaceId: "w", databaseId: "other" });
  expect(refresh).not.toHaveBeenCalled();
  listeners.get("library-sources-changed")?.({ workspaceId: "w" });
  listeners.get("database-changed")?.({ workspaceId: "w", databaseId: "db" });
  listeners.get("library-changed")?.(undefined);
  expect(refresh).toHaveBeenCalledTimes(3);
  off();
  expect(listeners.size).toBe(0);
});
