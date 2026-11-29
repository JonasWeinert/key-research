import { Button, Input, Select } from "@key/design-system";
import { useState } from "react";
import { GlobalDrawer } from "./GlobalDrawer";
import { toast } from "./item-actions";
import { OPTION_COLORS, moveOption, optionsOf, withOptions } from "./database-column-model";
import type { DatabaseColumn } from "./database-client";

export function DatabaseOptionsSheet({ column, onSave, onClose }: {
  column: DatabaseColumn; onSave: (column: DatabaseColumn) => Promise<void>; onClose: () => void;
}) {
  const [draft, setDraft] = useState(column);
  const [option, setOption] = useState("");
  const [busy, setBusy] = useState(false);
  const options = optionsOf(draft);
  return <GlobalDrawer presentation="sheet" label={`Options for ${column.name}`} onClose={onClose} busy={busy}>
    <form className="key-db-column-sheet" onSubmit={event => {
      event.preventDefault();
      if (busy || options.some(item => !item.name.trim())) return;
      setBusy(true);
      void onSave(draft).then(onClose).catch(() => toast("Could not save the options. Try again.")).finally(() => setBusy(false));
    }}>
      <h2>Options for {column.name}</h2>
      {options.map((item, index) => <div className="key-db-option" key={item.id}>
        <Input aria-label={`Option ${index + 1} name`} value={item.name} onChange={event => setDraft(withOptions(draft, options.map((old, i) => i === index ? { ...old, name: event.target.value } : old)))} />
        <Select aria-label={`Option ${index + 1} colour`} value={item.color ?? "gray"} onChange={event => setDraft(withOptions(draft, options.map((old, i) => i === index ? { ...old, color: event.target.value } : old)))}>{OPTION_COLORS.map(color => <option key={color} value={color}>{color}</option>)}</Select>
        <Button type="button" aria-label={`Move ${item.name} up`} disabled={index === 0} onClick={() => setDraft(withOptions(draft, moveOption(options, index, -1)))}>↑</Button>
        <Button type="button" aria-label={`Move ${item.name} down`} disabled={index === options.length - 1} onClick={() => setDraft(withOptions(draft, moveOption(options, index, 1)))}>↓</Button>
        <Button type="button" aria-label={`Remove ${item.name}`} onClick={() => setDraft(withOptions(draft, options.filter((_, i) => i !== index)))}>Remove</Button>
      </div>)}
      <div className="key-db-option"><Input aria-label="New option" value={option} onChange={event => setOption(event.target.value)} />
        <Button type="button" disabled={!option.trim()} onClick={() => { setDraft(withOptions(draft, [...options, { id: `o_${crypto.randomUUID()}`, name: option.trim(), color: "gray" }])); setOption(""); }}>Add option</Button>
      </div>
      <footer><Button type="button" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy || options.some(item => !item.name.trim())}>Save</Button></footer>
    </form>
  </GlobalDrawer>;
}
