import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { databaseCommands, type DatabaseRecord } from "../../../apps/key-office/apps/key/src/renderer/database-client";

/** Legacy database records are saved workspace views; only the marker selects a table. */
export function isTableDatabase(record: { kind: string; properties: Record<string, unknown> }): boolean {
  return record.kind === "database" && record.properties.table === true;
}

/** A table's workspace identity must exist before the host creates its schema. */
export async function createTableDatabase(workspaceId: string, projectId?: string): Promise<DatabaseRecord> {
  const record = await databaseCommands(workspaceId).create("Untitled database");
  if (projectId) await libraryAction("library.project.setMembership", { workspaceId, projectId, recordId: record.id, present: true });
  return record;
}
