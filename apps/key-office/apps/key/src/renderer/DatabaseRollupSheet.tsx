import { useEffect, useState } from "react";
import { Button, Select } from "@key/design-system";
import { GlobalDrawer } from "./GlobalDrawer";
import { databaseCommands, type DatabaseColumn, type DatabaseRollupField, type DatabaseSchema } from "./database-client";
import { ROLLUP_FUNCTIONS, rollupConfig, type RollupFunction } from "./database-rollup-model";
import type { Invoke } from "./library-api";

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
    void databaseCommands(invoke, workspaceId).rollupFields(databaseId, config.relation).then(result => { if (live) setTargetColumns(result.fields); }).catch(() => { if (live) setError("Could not load the rollup fields."); });
    return () => { live = false; };
  }, [config.relation, databaseId, invoke, workspaceId]);
  const relations = schema.columns.filter(item => item.type === "relation");
  return <GlobalDrawer presentation="sheet" label="Configure rollup" onClose={onClose}>
    <form className="key-db-column-sheet" onSubmit={event => { event.preventDefault(); onSave({ ...column, config }); }}>
      <h2>Configure rollup</h2>
      <label>Relation<Select aria-label="Relation" value={config.relation} onChange={event => setConfig({ ...config, relation: event.target.value, field: null })}>
        <option value="$subitems">Sub-items</option>{relations.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
      </Select></label>
      <label>Field<Select aria-label="Field" value={config.field ?? ""} onChange={event => setConfig({ ...config, field: event.target.value || null })}>
        <option value="">Rows themselves</option>{(targetColumns ?? []).filter(item => item.id !== column.id).map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
      </Select></label>
      {error && <p role="alert">{error}</p>}
      <label>Function<Select aria-label="Function" value={config.fn} onChange={event => setConfig({ ...config, fn: event.target.value as RollupFunction })}>
        {ROLLUP_FUNCTIONS.map(fn => <option key={fn} value={fn}>{fn}</option>)}
      </Select></label>
      <footer><Button type="button" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!targetColumns}>Save</Button></footer>
    </form>
  </GlobalDrawer>;
}
