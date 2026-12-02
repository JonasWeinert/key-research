import { useEffect, useState } from "react";
import { Button, Select } from "@key/design-system";
import { GlobalDrawer } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { SheetFooter, SheetHeader } from "../../../apps/key-office/apps/key/src/renderer/sheet";
import "./database-sheets.css";
import { databaseCommands, type DatabaseColumn, type DatabaseRollupField, type DatabaseSchema } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { ROLLUP_FUNCTIONS, rollupConfig, type RollupFunction } from "./database-rollup-model";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";

export function DatabaseRollupSheet({ column, schema, databaseId, invoke, workspaceId, onSave, onClose }: {
  column: DatabaseColumn; schema: DatabaseSchema; databaseId: string; invoke: Invoke; workspaceId: string;
  onSave: (column: DatabaseColumn) => void; onClose: () => void;
}) {
  const [config, setConfig] = useState(() => rollupConfig(column));
  const [targetColumns, setTargetColumns] = useState<DatabaseRollupField[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    setError(""); setTargetColumns(undefined);
    void databaseCommands(workspaceId).rollupFields(databaseId, config.relation).then(result => { if (live) setTargetColumns(result.fields); }).catch(() => { if (live) setError("Could not load the rollup fields."); });
    return () => { live = false; };
  }, [config.relation, databaseId, invoke, workspaceId]);
  const relations = schema.columns.filter(item => item.type === "relation");
  return <GlobalDrawer presentation="sheet" label="Configure rollup" onClose={onClose}>
    <form className="key-property-editor key-db-sheet" onSubmit={event => { event.preventDefault(); onSave({ ...column, config }); }}>
      <SheetHeader title="Configure rollup" onClose={onClose} />
      <div className="key-property-body">
      <label>Relation<Select aria-label="Relation" value={config.relation} onChange={event => setConfig({ ...config, relation: event.target.value, field: null })}>
        <option value="$subitems">Sub-items</option>{relations.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
      </Select></label>
      <label>Field<Select aria-label="Field" value={config.field ?? ""} onChange={event => setConfig({ ...config, field: event.target.value || null })}>
        <option value="">Rows themselves</option>{(targetColumns ?? []).filter(item => item.id !== column.id).map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
      </Select></label>
      {error && <p className="key-db-sheet-note" role="alert">{error}</p>}
      <label>Function<Select aria-label="Function" value={config.fn} onChange={event => setConfig({ ...config, fn: event.target.value as RollupFunction })}>
        {ROLLUP_FUNCTIONS.map(fn => <option key={fn} value={fn}>{fn}</option>)}
      </Select></label>
      </div>
      <SheetFooter><Button type="button" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" disabled={!targetColumns}>Save</Button></SheetFooter>
    </form>
  </GlobalDrawer>;
}
