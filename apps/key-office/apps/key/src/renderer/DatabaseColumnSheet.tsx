import { useState } from "react";
import { GlobalDrawer } from "./GlobalDrawer";
import type { DatabaseColumn } from "./database-client";
import { DATABASE_COLUMN_TYPES, OPTION_COLORS, moveOption, optionsOf, withOptions } from "./database-column-model";

const LABELS: Record<string, string> = { title: "Title", text: "Text", number: "Number", date: "Date", checkbox: "Checkbox", select: "Select", multiSelect: "Multiple select", url: "URL", relation: "Relation", lookup: "Lookup", createdAt: "Created time", updatedAt: "Updated time" };
const LOOKUP_FIELDS = [["title", "Title"], ["year", "Year"], ["creators", "Authors"], ["containerTitle", "Venue"], ["date", "Date"], ["doi", "DOI"], ["url", "URL"], ["kind", "Kind"], ["body", "Body"]] as const;
export function DatabaseColumnSheet({ initial, creating, titleColumn, onSave, onDelete, onClose }: {
  initial: DatabaseColumn; creating: boolean; titleColumn: string;
  onSave: (column: DatabaseColumn) => Promise<void>; onDelete: (column: DatabaseColumn) => Promise<void>; onClose: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [option, setOption] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const options = optionsOf(draft);
  const config = draft.config && typeof draft.config === "object" && !Array.isArray(draft.config) ? draft.config as Record<string, unknown> : {};
  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await action(); onClose(); } catch (reason) { setError(String(reason)); }
    finally { setBusy(false); }
  };
  return <GlobalDrawer presentation="sheet" label={creating ? "Add column" : "Edit column"} onClose={onClose} busy={busy}>
    <form className="key-db-column-sheet" onSubmit={event => { event.preventDefault(); if (draft.name.trim()) void run(() => onSave({ ...draft, name: draft.name.trim() })); }}>
      <h2>{creating ? "Add column" : "Edit column"}</h2>
      <label>Name<input autoFocus aria-label="Column name" value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
      <label>Type<select aria-label="Column type" value={draft.type} disabled={draft.id === titleColumn} onChange={event => setDraft({ ...draft, type: event.target.value, config: event.target.value === "lookup" && !config.field && !config.property ? { ...config, field: "title" } : draft.config })}>
        {draft.type === "title" && <option value="title">Title</option>}
        {DATABASE_COLUMN_TYPES.map(type => <option key={type} value={type}>{LABELS[type]}</option>)}
      </select></label>
      {draft.type === "lookup" && <>
        <label>Subject field<select aria-label="Subject field" value={typeof config.property === "string" ? "$property" : typeof config.field === "string" && LOOKUP_FIELDS.some(([id]) => id === config.field) ? config.field : "$field"} onChange={event => {
          const next = { ...config };
          if (event.target.value === "$property") { delete next.field; next.property = ""; }
          else { delete next.property; next.field = event.target.value === "$field" ? "" : event.target.value; }
          setDraft({ ...draft, config: next });
        }}>
          {LOOKUP_FIELDS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}<option value="$property">Custom property</option><option value="$field">Other field</option>
        </select></label>
        {(typeof config.property === "string" || !LOOKUP_FIELDS.some(([id]) => id === config.field)) && <label>{typeof config.property === "string" ? "Property name" : "Field name"}<input aria-label={typeof config.property === "string" ? "Property name" : "Field name"} value={String(config.property ?? config.field ?? "")} onChange={event => setDraft({ ...draft, config: { ...config, [typeof config.property === "string" ? "property" : "field"]: event.target.value } })} /></label>}
      </>}
      {(draft.type === "select" || draft.type === "multiSelect") && <fieldset>
        <legend>Options</legend>
        {options.map((item, index) => <div className="key-db-option" key={item.id}>
          <input aria-label={`Option ${index + 1} name`} value={item.name} onChange={event => setDraft(withOptions(draft, options.map((old, i) => i === index ? { ...old, name: event.target.value } : old)))} />
          <select aria-label={`Option ${index + 1} colour`} value={item.color ?? "gray"} onChange={event => setDraft(withOptions(draft, options.map((old, i) => i === index ? { ...old, color: event.target.value } : old)))}>
            {OPTION_COLORS.map(color => <option key={color} value={color}>{color}</option>)}
          </select>
          <button type="button" aria-label={`Move ${item.name} up`} disabled={index === 0} onClick={() => setDraft(withOptions(draft, moveOption(options, index, -1)))}>↑</button>
          <button type="button" aria-label={`Move ${item.name} down`} disabled={index === options.length - 1} onClick={() => setDraft(withOptions(draft, moveOption(options, index, 1)))}>↓</button>
          <button type="button" aria-label={`Remove ${item.name}`} onClick={() => setDraft(withOptions(draft, options.filter((_, i) => i !== index)))}>Remove</button>
        </div>)}
        <div className="key-db-option"><input aria-label="New option" value={option} onChange={event => setOption(event.target.value)} />
          <button type="button" disabled={!option.trim()} onClick={() => { setDraft(withOptions(draft, [...options, { id: `o_${crypto.randomUUID()}`, name: option.trim(), color: "gray" }])); setOption(""); }}>Add option</button></div>
      </fieldset>}
      {error && <p role="alert">{error}</p>}
      {deleting ? <div><span>Delete this column?</span> <button type="button" disabled={busy} onClick={() => void run(() => onDelete(draft))}>Delete column</button> <button type="button" onClick={() => setDeleting(false)}>Keep</button></div> : !creating && draft.id !== titleColumn && <button type="button" onClick={() => setDeleting(true)}>Delete column…</button>}
      <footer><button type="button" disabled={busy} onClick={onClose}>Cancel</button><button type="submit" disabled={busy || !draft.name.trim() || options.some(item => !item.name.trim()) || (draft.type === "lookup" && !String(config.property ?? config.field ?? "").trim())}>Save</button></footer>
    </form>
  </GlobalDrawer>;
}
