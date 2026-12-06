import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { Button, Input, Select } from "@key/design-system";
import { useEffect, useState } from "react";
import { GlobalDrawer } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { SheetFooter, SheetHeader } from "../../../apps/key-office/apps/key/src/renderer/sheet";
import "./database-sheets.css";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { OPTION_COLORS, moveOption, optionsOf, withOptions } from "./database-column-model";
import { databaseCommands, type DatabaseColumn } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import type { ContainerTables } from "./DatabaseTables";

/** Column types that can be a unique key (key-store's `UNIQUE_KINDS`). */
export const UNIQUE_KINDS = ["title", "text", "url", "number", "date", "select"];
/** Whether a column has settings this sheet edits: options, a unique key, a relation's rows. */
export const hasColumnSettings = (type: string) => ["select", "multiSelect", "relation"].includes(type) || UNIQUE_KINDS.includes(type);

/** A column's settings: a select's options, whether it is a unique key (B1), and which rows
 *  a relation links to (any item, or a table of this database's container). */
export function DatabaseOptionsSheet({ column, onSave, onClose, workspaceId, databaseId, containerId }: {
  column: DatabaseColumn; onSave: (column: DatabaseColumn) => Promise<void>; onClose: () => void;
  workspaceId?: string; databaseId?: string; containerId?: string | null;
}) {
  const [draft, setDraft] = useState(column);
  const [option, setOption] = useState("");
  const [tables, setTables] = useState<ContainerTables>();
  const options = optionsOf(draft);
  const choices = ["select", "multiSelect"].includes(column.type);
  const config = (draft.config && typeof draft.config === "object" && !Array.isArray(draft.config) ? draft.config : {}) as Record<string, unknown>;
  const target = typeof config.targetDatabase === "string" ? config.targetDatabase : "";
  useEffect(() => {
    let live = true;
    if (column.type === "relation" && workspaceId && containerId) void (databaseCommands(workspaceId).container(containerId) as Promise<ContainerTables>).then(found => { if (live) setTables(found); }).catch(() => undefined);
    return () => { live = false; };
  }, [column.type, workspaceId, containerId]);
  const title = choices ? `Options for ${column.name}` : `${column.name} settings`;
  return <GlobalDrawer presentation="sheet" label={title} onClose={onClose}>
    <form className="key-property-editor key-db-sheet" onSubmit={event => {
      event.preventDefault();
      if (options.some(item => !item.name.trim())) return;
      onClose();
      void onSave(draft).catch((error: unknown) => toast(error instanceof Error && /unique key/.test(error.message) ? error.message : "Could not save the settings. Try again."));
    }}>
      <SheetHeader title={title} onClose={onClose} />
      <div className="key-property-body">
      {column.type === "relation" && <label className="key-db-setting">Rows from
        <Select aria-label="Rows from" value={target} onChange={event => setDraft({ ...draft, config: { ...config, targetDatabase: event.target.value || undefined } })}>
          <option value="">Any item in Key</option>
          {(tables?.databases ?? []).filter(table => table.id !== databaseId).map(table => <option key={table.id} value={table.id}>{table.title} (in {tables!.container.title})</option>)}
          {target && !(tables?.databases ?? []).some(table => table.id === target) && <option value={target}>The table it links to now</option>}
        </Select>
      </label>}
      {UNIQUE_KINDS.includes(column.type) && <label className="key-db-setting-check">
        <Input type="checkbox" checked={config.unique === true} onChange={event => setDraft({ ...draft, config: { ...config, unique: event.target.checked || undefined } })} />
        <span><strong>Unique key</strong><br />No two rows may have the same {column.name}. Empty cells don’t count.</span>
      </label>}
      {choices && options.map((item, index) => <div className="key-db-option" key={item.id}>
        <Input aria-label={`Option ${index + 1} name`} value={item.name} onChange={event => setDraft(withOptions(draft, options.map((old, i) => i === index ? { ...old, name: event.target.value } : old)))} />
        <Select aria-label={`Option ${index + 1} colour`} value={item.color ?? "gray"} onChange={event => setDraft(withOptions(draft, options.map((old, i) => i === index ? { ...old, color: event.target.value } : old)))}>{OPTION_COLORS.map(color => <option key={color} value={color}>{color}</option>)}</Select>
        <Button type="button" variant="ghost" aria-label={`Move ${item.name} up`} disabled={index === 0} onClick={() => setDraft(withOptions(draft, moveOption(options, index, -1)))}><Icon name="arrowUp" size={12} aria-hidden /></Button>
        <Button type="button" variant="ghost" aria-label={`Move ${item.name} down`} disabled={index === options.length - 1} onClick={() => setDraft(withOptions(draft, moveOption(options, index, 1)))}><Icon name="arrowDown" size={12} aria-hidden /></Button>
        <Button type="button" variant="ghost" aria-label={`Remove ${item.name}`} onClick={() => setDraft(withOptions(draft, options.filter((_, i) => i !== index)))}>Remove</Button>
      </div>)}
      {choices && <div className="key-db-option key-db-option-add"><Input aria-label="New option" value={option} onChange={event => setOption(event.target.value)} />
        <Button type="button" disabled={!option.trim()} onClick={() => { setDraft(withOptions(draft, [...options, { id: `o_${crypto.randomUUID()}`, name: option.trim(), color: "gray" }])); setOption(""); }}>Add option</Button>
      </div>}
      </div>
      <SheetFooter><Button type="button" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" disabled={options.some(item => !item.name.trim())}>Save</Button></SheetFooter>
    </form>
  </GlobalDrawer>;
}
