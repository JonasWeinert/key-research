import { Button } from "@key/design-system";
import { useEffect, useState } from "react";
import { OverflowTabs } from "@key/design-system/overflow";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { databaseCommands } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import type { RecordItem } from "../../../apps/key-office/apps/key/src/renderer/WorkspaceContent";

export interface ContainerTables { container: RecordItem; databases: RecordItem[] }

/** The tables of the container a table database is in (B1): one tab each, in the container's
 *  order, the open one selected; choosing another opens it, and the plus adds a new table at
 *  the end. `revision` reloads the list when the table's schema changes. */
export function DatabaseTables({ workspaceId, recordId, containerId, revision }: { workspaceId: string; recordId: string; containerId: string; revision?: number }) {
  const [tables, setTables] = useState<ContainerTables>();
  useEffect(() => {
    let live = true;
    void (databaseCommands(workspaceId).container(containerId) as Promise<ContainerTables>).then(found => { if (live) setTables(found); }).catch(() => { if (live) setTables(undefined); });
    return () => { live = false; };
  }, [workspaceId, containerId, revision]);
  if (!tables) return null;
  const open = (record: RecordItem) => void shellUi.openContent({ section: "record", workspaceId, record: { ...record, workspaceId } });
  const add = async () => {
    try {
      const added = await databaseCommands(workspaceId).addTable(containerId, "Untitled table") as { container: RecordItem; database: RecordItem };
      window.dispatchEvent(new Event("key:records-changed"));
      open(added.database);
    } catch {
      toast("Could not add the table. Try again.");
    }
  };
  return <div className="key-db-tables">
    <OverflowTabs label={`Tables in ${tables.container.title}`} value={recordId}
      onChange={id => { const record = tables.databases.find(table => table.id === id); if (record && id !== recordId) open(record); }}
      tabs={tables.databases.map(table => ({ id: table.id, label: table.title }))}
      trailing={<Button type="button" className="key-db-view-add" aria-label="New table" title="New table" onClick={() => void add()}><Icon name="plus" size={14} /></Button>} />
  </div>;
}

/** "New table beside this": a container made from this table, then a new table in it. */
export async function addTableBeside(workspaceId: string, record: RecordItem): Promise<void> {
  const commands = databaseCommands(workspaceId);
  const container = await commands.saveContainer(record.title, [record.id]) as RecordItem;
  const added = await commands.addTable(container.id, "Untitled table") as { database: RecordItem };
  window.dispatchEvent(new Event("key:records-changed"));
  await shellUi.openContent({ section: "record", workspaceId, record: { ...added.database, workspaceId } });
}
