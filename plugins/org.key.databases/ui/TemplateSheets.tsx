// Smart templates (B4): Templates… (make, edit and delete them: the database their rows go
// into, the relation that links each made row to the new row, and the rows with their cells and
// placeholders) and a database's When a Row Is Added… (the template each new row makes). Both
// write through core's actions: `database.template.save|delete` and the `setAddTemplate` op.
import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { GlobalDrawer } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { SheetFooter, SheetHeader } from "../../../apps/key-office/apps/key/src/renderer/sheet";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { Waiting } from "../../../apps/key-office/apps/key/src/renderer/motion";
import { announce } from "../../../apps/key-office/apps/key/src/renderer/a11y";
import { Button, Input, List, ListRow, Select } from "../../../apps/key-office/packages/design-system/src";
import { databaseCommands, type DatabaseColumn, type DatabaseOp, type DatabaseSchema, type DatabaseTemplate } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { COLUMN_TYPE_LABELS } from "./database-column-model";
import { cellOptions } from "./database-cell-model";
import { isTableDatabase } from "./database-record-model";
import { addTemplateOp, cellInput, cellValue, PLACEHOLDER_HELP, templateColumns, templateProblem, templateToSave, type TemplateDraft } from "./template-model";
import "./database-sheets.css";

export const TEMPLATES_SHEET = "key:databases-templates";
export type TemplatesRequest = { workspaceId: string; parent?: string };
/** Opens Templates…; `parent`: the database whose columns placeholders name at first. */
export const openTemplates = (detail: TemplatesRequest) => window.dispatchEvent(new CustomEvent<TemplatesRequest>(TEMPLATES_SHEET, { detail }));

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
type Table = { id: string; title: string };

function Problem({ error }: { error?: string }) {
  return error ? <p className="key-db-sheet-error" role="alert"><Icon name="warning" size={12} /> {error}</p> : null;
}

/** Draws Templates… when asked for (contributed to the `app.start` host slot). */
export function TemplatesHost() {
  const [request, setRequest] = useState<TemplatesRequest>();
  useEffect(() => {
    const open = (e: Event) => setRequest((e as CustomEvent<TemplatesRequest>).detail);
    window.addEventListener(TEMPLATES_SHEET, open);
    return () => window.removeEventListener(TEMPLATES_SHEET, open);
  }, []);
  return request ? <TemplatesSheet {...request} onClose={() => setRequest(undefined)} /> : null;
}

/** The workspace's table databases, by title. */
function useTables(workspaceId: string) {
  const [tables, setTables] = useState<Table[]>();
  useEffect(() => {
    let live = true;
    void (databaseCommands(workspaceId).records() as Promise<{ id: string; kind: string; title: string; properties: Record<string, unknown> }[]>).then(
      (records) => live && setTables(records.filter(isTableDatabase).map((r) => ({ id: r.id, title: r.title || "Untitled database" })).sort((a, b) => a.title.localeCompare(b.title))),
      () => live && setTables([]),
    );
    return () => { live = false; };
  }, [workspaceId]);
  return tables;
}

/** A database's columns, read when it is chosen. */
function useColumns(workspaceId: string, databaseId?: string) {
  const [columns, setColumns] = useState<DatabaseColumn[]>();
  useEffect(() => {
    let live = true;
    setColumns(undefined);
    if (databaseId) void (databaseCommands(workspaceId).open(databaseId) as Promise<{ schema: DatabaseSchema }>).then((found) => live && setColumns(found.schema.columns), () => live && setColumns([]));
    return () => { live = false; };
  }, [workspaceId, databaseId]);
  return columns;
}

/** The workspace's templates: a list, and the template being edited. */
export function TemplatesSheet({ workspaceId, parent, onClose }: TemplatesRequest & { onClose(): void }) {
  const calls = useMemo(() => databaseCommands(workspaceId), [workspaceId]);
  const tables = useTables(workspaceId);
  const [templates, setTemplates] = useState<DatabaseTemplate[]>();
  const [draft, setDraft] = useState<TemplateDraft>();
  const [error, setError] = useState<string>();
  const reload = useCallback(() => (calls.templates() as Promise<DatabaseTemplate[]>).then(setTemplates, (e) => setError(message(e))), [calls]);
  useEffect(() => void reload(), [reload]);
  const tableTitle = (id: string) => tables?.find((t) => t.id === id)?.title ?? "a database";
  const title = draft ? (draft.id ? `Edit ${draft.name || "Template"}` : "New Template") : "Templates";
  const remove = (template: DatabaseTemplate) => {
    setError(undefined);
    void (calls.deleteTemplate(template.id) as Promise<boolean>).then(() => { announce(`Deleted ${template.name}`); return reload(); }, (e) => setError(message(e)));
  };
  return (
    <GlobalDrawer presentation="sheet" label={title} onClose={onClose}>
      <div className="key-property-editor key-db-sheet key-db-templates-sheet" role="dialog" aria-label={title}>
        <SheetHeader title={title} subtitle={draft ? "The rows each new row makes, linked back to it." : "Rows a new row makes, such as the tasks every new project starts with."} onClose={onClose} />
        {draft ? (
          <TemplateEditor
            workspaceId={workspaceId}
            tables={tables ?? []}
            parent={parent}
            draft={draft}
            onChange={setDraft}
            error={error}
            onCancel={() => { setDraft(undefined); setError(undefined); }}
            onSave={async () => {
              setError(undefined);
              try {
                const saved = (await calls.saveTemplate(templateToSave(draft), draft.revision)) as DatabaseTemplate;
                announce(`Saved ${saved.name}`);
                setDraft(undefined);
                await reload();
              } catch (e) {
                setError(message(e));
              }
            }}
          />
        ) : (
          <>
            <div className="key-property-body">
              {!templates && !error && <Waiting size={14} aria-label="Loading templates" />}
              {templates && !templates.length && <p className="key-db-sheet-empty">No templates yet.</p>}
              {templates && templates.length > 0 && (
                <List aria-label="Templates" role="list">
                  {templates.map((template) => (
                    <ListRow
                      key={template.id}
                      role="listitem"
                      leading={<Icon name="database" size={16} />}
                      trailing={
                        <span className="key-db-sheet-actions">
                          <Button type="button" variant="ghost" aria-label={`Edit ${template.name}`} onClick={() => setDraft({ ...template, rows: template.rows.map((r) => ({ cells: { ...r.cells } })) })}>Edit</Button>
                          <Button type="button" variant="ghost" aria-label={`Delete ${template.name}`} onClick={() => remove(template)}>Delete</Button>
                        </span>
                      }
                    >
                      {template.name}
                      <small className="key-db-sheet-detail">{template.rows.length === 1 ? "1 row" : `${template.rows.length} rows`} in {tableTitle(template.database)}</small>
                    </ListRow>
                  ))}
                </List>
              )}
              <Problem error={error} />
            </div>
            <SheetFooter>
              <Button type="button" onClick={onClose}>Done</Button>
              <Button type="button" variant="primary" disabled={!tables} onClick={() => { setError(undefined); setDraft({ name: "", database: tables?.[0]?.id ?? "", rows: [{ cells: {} }] }); }}>New Template</Button>
            </SheetFooter>
          </>
        )}
      </div>
    </GlobalDrawer>
  );
}

/** A template: its name, target database and link column, and its rows (add, move with ⌥↑
 *  and ⌥↓, remove), each cell typed with placeholders by the new row's column names. */
export function TemplateEditor({ workspaceId, tables, parent, draft, onChange, onCancel, onSave, error }: {
  workspaceId: string; tables: readonly Table[]; parent?: string; draft: TemplateDraft;
  onChange(next: TemplateDraft): void; onCancel(): void; onSave(): void | Promise<void>; error?: string;
}) {
  const [from, setFrom] = useState(parent ?? "");
  const columns = useColumns(workspaceId, draft.database);
  const parentColumns = useColumns(workspaceId, from || undefined) ?? [];
  // Cells are typed as text; kept per row and column while editing, stored on each change.
  const fillable = columns ? templateColumns(columns) : [];
  const relations = columns?.filter((c) => c.type === "relation") ?? [];
  const problem = templateProblem(draft);
  const setCell = (index: number, column: DatabaseColumn, input: string) => {
    const value = cellValue(column, input, parentColumns);
    const rows = draft.rows.map((row, i) => {
      if (i !== index) return row;
      const cells = { ...row.cells };
      if (value === undefined) delete cells[column.id];
      else cells[column.id] = value;
      return { cells };
    });
    onChange({ ...draft, rows });
  };
  const move = (index: number, step: number) => {
    const to = index + step;
    if (to < 0 || to >= draft.rows.length) return;
    const rows = [...draft.rows];
    [rows[index], rows[to]] = [rows[to], rows[index]];
    onChange({ ...draft, rows });
    announce(`Row ${index + 1} moved to position ${to + 1} of ${rows.length}`);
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
          <Input aria-label="Template name" autoFocus value={draft.name} maxLength={200} onChange={(e) => onChange({ ...draft, name: e.target.value })} />
        </label>
        <label className="key-db-setting">Makes rows in
          <Select aria-label="Makes rows in" value={draft.database} onChange={(e) => onChange({ ...draft, database: e.target.value, relation: undefined, rows: draft.rows.map(() => ({ cells: {} })) })}>
            {!draft.database && <option value="">Choose a database</option>}
            {tables.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </Select>
        </label>
        <label className="key-db-setting">Linked to the new row by
          <Select aria-label="Linked to the new row by" value={draft.relation ?? ""} onChange={(e) => onChange({ ...draft, relation: e.target.value || undefined })}>
            <option value="">No link</option>
            {relations.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </label>
        <label className="key-db-setting">Placeholders name the columns of
          <Select aria-label="Placeholders name the columns of" value={from} onChange={(e) => setFrom(e.target.value)}>
            <option value="">Only the new row’s title</option>
            {tables.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </Select>
        </label>
        <p className="key-db-sheet-detail">Cells may hold {PLACEHOLDER_HELP}. A filled value its column can’t hold is left empty.</p>
        {!columns && draft.database && <Waiting size={14} aria-label="Loading the database's columns" />}
        {columns && draft.rows.map((row, index) => (
          <fieldset key={index} className="key-db-template-row" onKeyDown={onRowKey(index)}>
            <legend>Row {index + 1}</legend>
            {fillable.map((column) => {
              const label = `Row ${index + 1} ${column.name}`;
              const value = cellInput(column, row.cells[column.id], parentColumns);
              return (
                <label key={column.id} className="key-db-template-cell">
                  <span>{column.name} <small className="key-db-sheet-detail">{COLUMN_TYPE_LABELS[column.type] ?? column.type}</small></span>
                  {column.type === "checkbox" ? (
                    <Select aria-label={label} value={value} onChange={(e) => setCell(index, column, e.target.value)}>
                      <option value="">Leave empty</option><option value="true">Checked</option><option value="false">Not checked</option>
                    </Select>
                  ) : column.type === "select" ? (
                    <Select aria-label={label} value={value} onChange={(e) => setCell(index, column, e.target.value)}>
                      <option value="">Leave empty</option>
                      {cellOptions(column).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                    </Select>
                  ) : (
                    <Input aria-label={label} value={value} placeholder={column.type === "date" ? "2026-12-24 or {{today+7}}" : column.type === "title" ? "{{parent.title}} review" : ""} onChange={(e) => setCell(index, column, e.target.value)} />
                  )}
                </label>
              );
            })}
            <span className="key-db-sheet-actions">
              <Button type="button" variant="ghost" aria-label={`Move row ${index + 1} up`} disabled={index === 0} onClick={() => move(index, -1)}><Icon name="arrowUp" size={12} aria-hidden /></Button>
              <Button type="button" variant="ghost" aria-label={`Move row ${index + 1} down`} disabled={index === draft.rows.length - 1} onClick={() => move(index, 1)}><Icon name="arrowDown" size={12} aria-hidden /></Button>
              <Button type="button" variant="ghost" aria-label={`Remove row ${index + 1}`} disabled={draft.rows.length === 1} onClick={() => onChange({ ...draft, rows: draft.rows.filter((_, i) => i !== index) })}>Remove</Button>
            </span>
          </fieldset>
        ))}
        <Button type="button" disabled={draft.rows.length >= 200} onClick={() => onChange({ ...draft, rows: [...draft.rows, { cells: {} }] })}>Add Row</Button>
        <Problem error={error ?? (draft.name.trim() ? problem : undefined)} />
      </div>
      <SheetFooter>
        <Button type="button" onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={!!problem}>Save</Button>
      </SheetFooter>
    </form>
  );
}

/** A database's rule: the template each new row makes, or none. */
export function AddTemplateSheet({ workspaceId, databaseId, databaseTitle, current, onApply, onClose }: {
  workspaceId: string; databaseId: string; databaseTitle: string; current?: string | null;
  onApply(ops: DatabaseOp[]): Promise<unknown>; onClose(): void;
}) {
  const tables = useTables(workspaceId);
  const [templates, setTemplates] = useState<DatabaseTemplate[]>();
  const [choice, setChoice] = useState(current ?? "");
  const [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    void (databaseCommands(workspaceId).templates() as Promise<DatabaseTemplate[]>).then((found) => live && setTemplates(found), (e) => live && setError(message(e)));
    return () => { live = false; };
  }, [workspaceId]);
  const chosen = templates?.find((t) => t.id === choice);
  const title = `When a Row Is Added to ${databaseTitle}`;
  return (
    <GlobalDrawer presentation="sheet" label={title} onClose={onClose}>
      <form className="key-property-editor key-db-sheet" role="dialog" aria-label={title} onSubmit={(e) => {
        e.preventDefault();
        if (choice === (current ?? "")) return onClose();
        setError(undefined);
        void onApply([addTemplateOp(choice || null)]).then(() => { announce(chosen ? `New rows make ${chosen.name}` : "New rows make nothing"); onClose(); }, (e) => setError(message(e)));
      }}>
        <SheetHeader title={title} subtitle="Each new row makes the template’s rows with it; one undo takes them all back." onClose={onClose} />
        <div className="key-property-body">
          {!templates && !error && <Waiting size={14} aria-label="Loading templates" />}
          {templates && (
            <label className="key-db-setting">Make
              <Select aria-label="Make" value={choice} onChange={(e) => setChoice(e.target.value)}>
                <option value="">Nothing</option>
                {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </Select>
            </label>
          )}
          {chosen && <p className="key-db-sheet-detail">{chosen.rows.length === 1 ? "1 row" : `${chosen.rows.length} rows`} in {tables?.find((t) => t.id === chosen.database)?.title ?? "its database"}{chosen.relation ? ", linked to the new row" : ""}.</p>}
          <p className="key-db-sheet-detail"><Button type="button" variant="ghost" onClick={() => { onClose(); openTemplates({ workspaceId, parent: databaseId }); }}>Edit Templates…</Button></p>
          <Problem error={error} />
        </div>
        <SheetFooter>
          <Button type="button" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!templates}>Save</Button>
        </SheetFooter>
      </form>
    </GlobalDrawer>
  );
}
