// Shared types (B3): Shared Types… (make, edit and delete the workspace's types) and a
// database's Shared Type… (which type it adopts, and which of its columns holds each field).
// Both write through core's actions: `database.type.save|delete` and the `adoptType` op.
import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { GlobalDrawer } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { SheetFooter, SheetHeader } from "../../../apps/key-office/apps/key/src/renderer/sheet";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { Waiting } from "../../../apps/key-office/apps/key/src/renderer/motion";
import { announce } from "../../../apps/key-office/apps/key/src/renderer/a11y";
import { Button, Input, List, ListRow, Select } from "../../../apps/key-office/packages/design-system/src";
import { databaseCommands, type DatabaseColumn, type DatabaseOp, type DatabaseSharedType, type DatabaseTypeField } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { COLUMN_TYPE_LABELS } from "./database-column-model";
import { adoptionOps, columnsFor, fieldKey, mappingProblem, NEW_COLUMN, suggestMapping, TYPE_FIELD_KINDS, typeProblem, type Adoption, type Mapping } from "./shared-type-model";
import "./database-sheets.css";

export const SHARED_TYPES_SHEET = "key:databases-shared-types";
export const openSharedTypes = (workspaceId: string) => window.dispatchEvent(new CustomEvent<{ workspaceId: string }>(SHARED_TYPES_SHEET, { detail: { workspaceId } }));

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function Problem({ error }: { error?: string }) {
  return error ? <p className="key-db-sheet-error" role="alert"><Icon name="warning" size={12} /> {error}</p> : null;
}

/** Draws Shared Types… when asked for (contributed to the `app.start` host slot). */
export function SharedTypesHost() {
  const [workspaceId, setWorkspaceId] = useState<string>();
  useEffect(() => {
    const open = (e: Event) => setWorkspaceId((e as CustomEvent<{ workspaceId: string }>).detail.workspaceId);
    window.addEventListener(SHARED_TYPES_SHEET, open);
    return () => window.removeEventListener(SHARED_TYPES_SHEET, open);
  }, []);
  return workspaceId ? <SharedTypesSheet workspaceId={workspaceId} onClose={() => setWorkspaceId(undefined)} /> : null;
}

type Draft = { id?: string; name: string; fields: DatabaseTypeField[]; revision?: number };

/** The workspace's shared types: a list, and the type being edited. */
export function SharedTypesSheet({ workspaceId, onClose }: { workspaceId: string; onClose(): void }) {
  const calls = useMemo(() => databaseCommands(workspaceId), [workspaceId]);
  const [types, setTypes] = useState<DatabaseSharedType[]>();
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState<string>();
  const reload = useCallback(() => (calls.types() as Promise<DatabaseSharedType[]>).then(setTypes, (e) => setError(message(e))), [calls]);
  useEffect(() => void reload(), [reload]);
  const title = draft ? (draft.id ? `Edit ${draft.name || "Type"}` : "New Type") : "Shared Types";
  const remove = (type: DatabaseSharedType) => {
    setError(undefined);
    void (calls.deleteType(type.id) as Promise<boolean>).then(() => { announce(`Deleted ${type.name}`); return reload(); }, (e) => setError(message(e)));
  };
  return (
    <GlobalDrawer presentation="sheet" label={title} onClose={onClose}>
      <div className="key-property-editor key-db-sheet key-db-types-sheet" role="dialog" aria-label={title}>
        <SheetHeader title={title} subtitle={draft ? "Fields every database that adopts it maps to a column. Each has a title too." : "Types databases share, so a view can show the rows of every database that adopts one."} onClose={onClose} />
        {draft ? (
          <TypeEditor
            draft={draft}
            onChange={setDraft}
            onCancel={() => { setDraft(undefined); setError(undefined); }}
            onSave={async () => {
              setError(undefined);
              try {
                const saved = (await calls.saveType({ ...(draft.id ? { id: draft.id } : {}), name: draft.name.trim(), fields: draft.fields.map((f) => ({ ...f, name: f.name.trim() })) }, draft.revision)) as DatabaseSharedType;
                announce(`Saved ${saved.name}`);
                setDraft(undefined);
                await reload();
              } catch (e) {
                setError(message(e));
              }
            }}
            error={error}
          />
        ) : (
          <>
            <div className="key-property-body">
              {!types && !error && <Waiting size={14} aria-label="Loading shared types" />}
              {types && !types.length && <p className="key-db-sheet-empty">No shared types yet.</p>}
              {types && types.length > 0 && (
                <List aria-label="Shared types" role="list">
                  {types.map((type) => (
                    <ListRow
                      key={type.id}
                      role="listitem"
                      leading={<Icon name="database" size={16} />}
                      trailing={
                        <span className="key-db-sheet-actions">
                          <Button type="button" variant="ghost" aria-label={`Edit ${type.name}`} onClick={() => setDraft({ ...type, fields: type.fields.map((f) => ({ ...f })) })}>Edit</Button>
                          <Button type="button" variant="ghost" aria-label={`Delete ${type.name}`} onClick={() => remove(type)}>Delete</Button>
                        </span>
                      }
                    >
                      {type.name}
                      <small className="key-db-sheet-detail">{type.fields.length === 1 ? "1 field" : `${type.fields.length} fields`} and a title</small>
                    </ListRow>
                  ))}
                </List>
              )}
              <Problem error={error} />
            </div>
            <SheetFooter>
              <Button type="button" onClick={onClose}>Done</Button>
              <Button type="button" variant="primary" onClick={() => { setError(undefined); setDraft({ name: "", fields: [] }); }}>New Type</Button>
            </SheetFooter>
          </>
        )}
      </div>
    </GlobalDrawer>
  );
}

/** A type's name and fields: rename, retype, move (⌥↑ and ⌥↓), remove and add. */
export function TypeEditor({ draft, onChange, onCancel, onSave, error }: { draft: Draft; onChange(next: Draft): void; onCancel(): void; onSave(): void | Promise<void>; error?: string }) {
  const problem = typeProblem(draft);
  const [newField, setNewField] = useState("");
  const setField = (index: number, patch: Partial<DatabaseTypeField>) => onChange({ ...draft, fields: draft.fields.map((f, i) => (i === index ? { ...f, ...patch } : f)) });
  const move = (index: number, step: number) => {
    const to = index + step;
    if (to < 0 || to >= draft.fields.length) return;
    const fields = [...draft.fields];
    [fields[index], fields[to]] = [fields[to], fields[index]];
    onChange({ ...draft, fields });
    announce(`${fields[to].name} moved to position ${to + 1} of ${fields.length}`);
  };
  const add = () => {
    const name = newField.trim();
    if (!name) return;
    onChange({ ...draft, fields: [...draft.fields, { key: fieldKey(name, draft.fields.map((f) => f.key)), name, type: "text" }] });
    setNewField("");
  };
  const onRowKey = (index: number) => (e: KeyboardEvent<HTMLElement>) => {
    if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    e.preventDefault();
    move(index, e.key === "ArrowUp" ? -1 : 1);
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (!problem) void onSave(); }}>
      <div className="key-property-body">
        <label className="key-db-setting">Name
          <Input aria-label="Type name" autoFocus value={draft.name} maxLength={200} onChange={(e) => onChange({ ...draft, name: e.target.value })} />
        </label>
        <ul className="key-db-type-fields" aria-label="Fields">
          {draft.fields.map((field, index) => (
            <li key={field.key} className="key-db-option" onKeyDown={onRowKey(index)}>
              <Input aria-label={`Field ${index + 1} name`} value={field.name} maxLength={200} onChange={(e) => setField(index, { name: e.target.value })} />
              <Select aria-label={`${field.name || `Field ${index + 1}`} type`} value={field.type} onChange={(e) => setField(index, { type: e.target.value })}>
                {TYPE_FIELD_KINDS.map((kind) => <option key={kind} value={kind}>{COLUMN_TYPE_LABELS[kind] ?? kind}</option>)}
              </Select>
              <Button type="button" variant="ghost" aria-label={`Move ${field.name} up`} disabled={index === 0} onClick={() => move(index, -1)}><Icon name="arrowUp" size={12} aria-hidden /></Button>
              <Button type="button" variant="ghost" aria-label={`Move ${field.name} down`} disabled={index === draft.fields.length - 1} onClick={() => move(index, 1)}><Icon name="arrowDown" size={12} aria-hidden /></Button>
              <Button type="button" variant="ghost" aria-label={`Remove ${field.name}`} onClick={() => onChange({ ...draft, fields: draft.fields.filter((_, i) => i !== index) })}>Remove</Button>
            </li>
          ))}
        </ul>
        <div className="key-db-option key-db-option-add">
          <Input aria-label="New field" placeholder="New field" value={newField} maxLength={200} onChange={(e) => setNewField(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
          <Button type="button" disabled={!newField.trim()} onClick={add}>Add Field</Button>
        </div>
        {draft.id && <p className="key-db-sheet-detail">A field you remove or retype stops being mapped in the databases that adopt this type; their columns stay.</p>}
        <Problem error={error ?? (draft.name.trim() || draft.fields.length ? problem : undefined)} />
      </div>
      <SheetFooter>
        <Button type="button" onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={!!problem}>Save</Button>
      </SheetFooter>
    </form>
  );
}

/** Which shared type a database adopts, and which of its columns holds each field: one of the
 *  field's type, a new one, or none. */
export function AdoptTypeSheet({ workspaceId, databaseTitle, columns, adopts, onApply, onClose }: {
  workspaceId: string; databaseTitle: string; columns: readonly DatabaseColumn[]; adopts?: Adoption | null;
  onApply(ops: DatabaseOp[]): Promise<unknown>; onClose(): void;
}) {
  const [types, setTypes] = useState<DatabaseSharedType[]>();
  const [typeId, setTypeId] = useState(adopts?.type ?? "");
  const [mapping, setMapping] = useState<Mapping>({});
  const [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    void (databaseCommands(workspaceId).types() as Promise<DatabaseSharedType[]>).then((found) => { if (live) setTypes(found); }, (e) => live && setError(message(e)));
    return () => { live = false; };
  }, [workspaceId]);
  const type = types?.find((t) => t.id === typeId) ?? null;
  useEffect(() => { if (type) setMapping(suggestMapping(type, columns, adopts)); }, [type, columns, adopts]);
  const problem = type ? mappingProblem(type, mapping, columns) : undefined;
  const title = `${databaseTitle}’s Shared Type`;
  const unchanged = !type && !adopts;
  return (
    <GlobalDrawer presentation="sheet" label={title} onClose={onClose}>
      <form className="key-property-editor key-db-sheet" role="dialog" aria-label={title} onSubmit={(e) => {
        e.preventDefault();
        if (problem || unchanged) return;
        setError(undefined);
        void onApply(adoptionOps(type, mapping)).then(() => { announce(type ? `${databaseTitle} adopts ${type.name}` : `${databaseTitle} adopts no type`); onClose(); }, (e) => setError(message(e)));
      }}>
        <SheetHeader title={title} subtitle="Its rows show in every view of the type it adopts, each field from the column you choose." onClose={onClose} />
        <div className="key-property-body">
          {!types && !error && <Waiting size={14} aria-label="Loading shared types" />}
          {types && (
            <label className="key-db-setting">Adopts
              <Select aria-label="Adopts" value={typeId} onChange={(e) => setTypeId(e.target.value)}>
                <option value="">No type</option>
                {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </Select>
            </label>
          )}
          {types && !types.length && <p className="key-db-sheet-detail">No shared types yet. <Button type="button" variant="ghost" onClick={() => { onClose(); openSharedTypes(workspaceId); }}>Make one…</Button></p>}
          {type && (
            <table className="key-db-adopt-map" aria-label={`${type.name} fields`}>
              <thead><tr><th scope="col">Field</th><th scope="col">Column</th></tr></thead>
              <tbody>
                <tr><th scope="row">Title</th><td>{columns.find((c) => c.type === "title")?.name ?? "Title"}</td></tr>
                {type.fields.map((field) => (
                  <tr key={field.key}>
                    <th scope="row">{field.name} <small className="key-db-sheet-detail">{COLUMN_TYPE_LABELS[field.type] ?? field.type}</small></th>
                    <td>
                      <Select aria-label={`Column for ${field.name}`} value={mapping[field.key] ?? ""} onChange={(e) => setMapping({ ...mapping, [field.key]: e.target.value })}>
                        <option value="">Not mapped</option>
                        {columnsFor(field, columns).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        <option value={NEW_COLUMN}>New column “{field.name}”</option>
                      </Select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <Problem error={error ?? problem} />
        </div>
        <SheetFooter>
          <Button type="button" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!types || !!problem || unchanged}>Save</Button>
        </SheetFooter>
      </form>
    </GlobalDrawer>
  );
}
