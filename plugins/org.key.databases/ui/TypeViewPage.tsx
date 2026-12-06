import { Button, Input, Select } from "@key/design-system";
import { useCallback, useEffect, useState } from "react";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { databaseCommands, type DatabaseSharedType, type DatabaseTypeField, type DatabaseTypeView } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import type { RecordItem } from "../../../apps/key-office/apps/key/src/renderer/WorkspaceContent";
import "./type-view.css";

const PAGE = 200;
/** Field types a cell in this view writes as typed text or a tick. */
const TYPED = new Set(["text", "url", "email", "number", "date"]);

/** A cell's value as the view shows it. */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(cellText).filter(Boolean).join(", ");
  if (typeof value === "object") {
    const item = value as { title?: unknown; name?: unknown; id?: unknown };
    return String(item.title ?? item.name ?? item.id ?? "");
  }
  return String(value);
}

/** What typed text writes into a field: a number for a number field, nothing for empty. */
export function typedValue(field: Pick<DatabaseTypeField, "type">, text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (field.type === "number") {
    const number = Number(trimmed);
    return Number.isFinite(number) ? number : undefined;
  }
  return trimmed;
}

function TypedCell({ field, value, onSave }: { field: DatabaseTypeField; value: unknown; onSave: (value: unknown) => void }) {
  const [draft, setDraft] = useState(cellText(value));
  useEffect(() => setDraft(cellText(value)), [value]);
  const commit = () => {
    if (draft === cellText(value)) return;
    const next = typedValue(field, draft);
    if (next === undefined) { setDraft(cellText(value)); toast(`${field.name} takes a number.`); return; }
    onSave(next);
  };
  return <Input aria-label={field.name} type={field.type === "number" ? "text" : field.type === "date" ? "date" : "text"} inputMode={field.type === "number" ? "decimal" : undefined}
    value={draft} onChange={event => setDraft(event.target.value)} onBlur={commit}
    onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); if (event.key === "Escape") { setDraft(cellText(value)); event.currentTarget.blur(); } }} />;
}

/** A view of a shared type (B3): the rows of every database that adopts it, in one table;
 *  each edit goes to the row's own database. */
export function TypeViewPage({ workspaceId, record }: { workspaceId: string; record: RecordItem }) {
  const [shown, setShown] = useState<DatabaseTypeView>();
  const [types, setTypes] = useState<DatabaseSharedType[]>([]);
  const [failed, setFailed] = useState("");
  const [current, setCurrent] = useState(record);
  const load = useCallback(() => {
    let live = true;
    void (databaseCommands(workspaceId).typeView(current.id, 0, PAGE) as Promise<DatabaseTypeView>)
      .then(found => { if (live) { setShown(found); setFailed(""); } })
      .catch((error: unknown) => { if (live) setFailed(error instanceof Error ? error.message : "Could not load this view."); });
    return () => { live = false; };
  }, [workspaceId, current.id, current.revision]);
  useEffect(() => {
    const stop = load();
    const changed = () => void load();
    window.addEventListener("key:records-changed", changed);
    return () => { stop(); window.removeEventListener("key:records-changed", changed); };
  }, [load]);
  useEffect(() => { void (databaseCommands(workspaceId).types() as Promise<DatabaseSharedType[]>).then(setTypes).catch(() => setTypes([])); }, [workspaceId]);
  const save = async (rowId: string, field: string, value: unknown) => {
    try {
      await databaseCommands(workspaceId).typeViewSetCell(rowId, field, value);
      load();
    } catch {
      toast("Could not save the change. Try again.");
    }
  };
  const switchType = async (typeId: string) => {
    try {
      const saved = await databaseCommands(workspaceId).saveTypeView(current.title, typeId, current.id, current.revision) as RecordItem;
      setCurrent({ ...current, ...saved });
    } catch {
      toast("Could not change the type. Try again.");
    }
  };
  const fields = shown?.type.fields ?? [];
  const typeId = String(current.properties.type ?? "");
  return <div className="key-type-view">
    <header className="key-type-view-head">
      <h1>{current.title || "Untitled view"}</h1>
      <label className="key-type-view-type">Type
        <Select aria-label="Type" value={typeId} onChange={event => void switchType(event.target.value)}>
          {types.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </Select>
      </label>
    </header>
    {failed && <p className="key-type-view-note">{failed} <Button type="button" onClick={() => void load()}>Try again</Button></p>}
    {shown && <>
      <p className="key-type-view-note">{shown.window.total === 0 ? `No database uses ${shown.type.name} yet.` : `${shown.window.total} rows from ${Object.keys(shown.databaseTitles).length} databases${shown.window.total > PAGE ? `, the first ${PAGE} shown` : ""}`}</p>
      {shown.window.rows.length > 0 && <table className="key-type-view-table">
        <thead><tr><th scope="col">Name</th>{fields.map(f => <th key={f.key} scope="col">{f.name}</th>)}<th scope="col">Database</th></tr></thead>
        <tbody>{shown.window.rows.map(row => <tr key={row.id}>
          <td><TypedCell field={{ key: "title", name: "Name", type: "text" }} value={row.cells.title} onSave={value => void save(row.id, "title", value)} /></td>
          {fields.map(field => <td key={field.key}>{
            field.type === "checkbox"
              ? <Input type="checkbox" aria-label={field.name} checked={row.cells[field.key] === true} onChange={event => void save(row.id, field.key, event.target.checked)} />
              : TYPED.has(field.type)
                ? <TypedCell field={field} value={row.cells[field.key]} onSave={value => void save(row.id, field.key, value)} />
                : <span>{cellText(row.cells[field.key])}</span>
          }</td>)}
          <td className="key-type-view-source">{shown.databaseTitles[shown.databases[row.id]] ?? ""}</td>
        </tr>)}</tbody>
      </table>}
    </>}
  </div>;
}
