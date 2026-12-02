import { describe, expect, it } from "vitest";
import { createTableDatabase, isTableDatabase } from "../ui/database-record-model";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";

describe("table database records", () => {
  it("routes only the explicit table marker to the new page", () => {
    expect(isTableDatabase({ kind: "database", properties: { table: true } })).toBe(true);
    expect(isTableDatabase({ kind: "database", properties: { view: {} } })).toBe(false);
    expect(isTableDatabase({ kind: "database", properties: { table: "true" } })).toBe(false);
    expect(isTableDatabase({ kind: "page", properties: { table: true } })).toBe(false);
  });
  it("creates through the host before adding project membership", async () => {
    const calls: unknown[][] = [];
    const invoke: Invoke = async <T>(command: string, args?: Record<string, unknown>, workspaceId?: string) => {
      calls.push([command, args, workspaceId]);
      return { id: "db", kind: "database", properties: { table: true } } as T;
    };
    // Membership is the typed project action; the table itself a typed database action.
    (globalThis as unknown as { window: { key: unknown } }).window = { key: { action: (name: string, { workspaceId, ...args }: Record<string, unknown>) => {
      expect(name).toBe("library.project.setMembership");
      return invoke("workspace_set_project_membership", args, workspaceId as string);
    } } };
    withDatabaseActions(invoke);
    const result = await createTableDatabase("workspace", "project");
    expect(result.id).toBe("db");
    expect(calls).toEqual([
      ["store_database_create", { title: "Untitled database" }, "workspace"],
      ["workspace_set_project_membership", { projectId: "project", recordId: "db", present: true }, "workspace"],
    ]);
  });
});
