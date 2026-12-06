import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { Button, Input, Select } from "@key/design-system";
import { useState } from "react";
import { GlobalDrawer } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { SheetFooter, SheetHeader } from "../../../apps/key-office/apps/key/src/renderer/sheet";
import "./database-sheets.css";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { OPTION_COLORS, moveOption, optionsOf, withOptions } from "./database-column-model";
import type { DatabaseColumn } from "../../../apps/key-office/apps/key/src/renderer/database-client";

export function DatabaseOptionsSheet({ column, onSave, onClose }: {
  column: DatabaseColumn; onSave: (column: DatabaseColumn) => Promise<void>; onClose: () => void;
}) {
  const [draft, setDraft] = useState(column);
  const [option, setOption] = useState("");
  const options = optionsOf(draft);
  return <GlobalDrawer presentation="sheet" label={`Options for ${column.name}`} onClose={onClose}>
    <form className="key-property-editor key-db-sheet" onSubmit={event => {
      event.preventDefault();
      if (options.some(item => !item.name.trim())) return;
      onClose();
      void onSave(draft).catch(() => toast("Could not save the options. Try again."));
    }}>
      <SheetHeader title={`Options for ${column.name}`} onClose={onClose} />
      <div className="key-property-body">
      {options.map((item, index) => <div className="key-db-option" key={item.id}>
        <Input aria-label={`Option ${index + 1} name`} value={item.name} onChange={event => setDraft(withOptions(draft, options.map((old, i) => i === index ? { ...old, name: event.target.value } : old)))} />
        <Select aria-label={`Option ${index + 1} colour`} value={item.color ?? "gray"} onChange={event => setDraft(withOptions(draft, options.map((old, i) => i === index ? { ...old, color: event.target.value } : old)))}>{OPTION_COLORS.map(color => <option key={color} value={color}>{color}</option>)}</Select>
        <Button type="button" variant="ghost" aria-label={`Move ${item.name} up`} disabled={index === 0} onClick={() => setDraft(withOptions(draft, moveOption(options, index, -1)))}><Icon name="arrowUp" size={12} aria-hidden /></Button>
        <Button type="button" variant="ghost" aria-label={`Move ${item.name} down`} disabled={index === options.length - 1} onClick={() => setDraft(withOptions(draft, moveOption(options, index, 1)))}><Icon name="arrowDown" size={12} aria-hidden /></Button>
        <Button type="button" variant="ghost" aria-label={`Remove ${item.name}`} onClick={() => setDraft(withOptions(draft, options.filter((_, i) => i !== index)))}>Remove</Button>
      </div>)}
      <div className="key-db-option key-db-option-add"><Input aria-label="New option" value={option} onChange={event => setOption(event.target.value)} />
        <Button type="button" disabled={!option.trim()} onClick={() => { setDraft(withOptions(draft, [...options, { id: `o_${crypto.randomUUID()}`, name: option.trim(), color: "gray" }])); setOption(""); }}>Add option</Button>
      </div>
      </div>
      <SheetFooter><Button type="button" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" disabled={options.some(item => !item.name.trim())}>Save</Button></SheetFooter>
    </form>
  </GlobalDrawer>;
}
