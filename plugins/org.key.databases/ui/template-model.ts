// Smart templates (B4) in the UI: which columns a template row can fill, how a cell is typed
// in and stored, placeholders shown by column name (`{{parent.Venue}}`) but stored by id
// (`{{parent.c_…}}`, as key-store fills them), and a draft's problems.
import type { DatabaseColumn, DatabaseOp, DatabaseTemplate } from "../../../apps/key-office/apps/key/src/renderer/database-client";

/** The column kinds a template row fills; the rest (relations, formulas, times) it leaves. */
export const TEMPLATE_CELL_KINDS = ["title", "text", "url", "number", "date", "checkbox", "select"] as const;
export const templateColumns = (columns: readonly DatabaseColumn[]) => columns.filter((c) => (TEMPLATE_CELL_KINDS as readonly string[]).includes(c.type));
/** The placeholders a template's cells can hold, as the editor offers them. */
export const PLACEHOLDER_HELP = "{{parent.title}}, {{parent.Column name}}, {{today}}, {{today+7}}, {{today-1}}";

const PARENT = /\{\{\s*parent\.([^}]+?)\s*\}\}/g;

/** A stored cell's placeholders with the new row's column names in place of their ids. */
export function placeholdersByName(text: string, parentColumns: readonly DatabaseColumn[]): string {
  return text.replace(PARENT, (whole, key: string) => {
    if (key === "title") return "{{parent.title}}";
    const column = parentColumns.find((c) => c.id === key);
    return column ? `{{parent.${column.name}}}` : whole;
  });
}

/** Typed placeholders back to column ids; the title column (by name too) stays `title`. */
export function placeholdersById(text: string, parentColumns: readonly DatabaseColumn[]): string {
  return text.replace(PARENT, (whole, key: string) => {
    const name = key.trim().toLowerCase();
    if (name === "title") return "{{parent.title}}";
    const column = parentColumns.find((c) => c.name.trim().toLowerCase() === name) ?? parentColumns.find((c) => c.id === key.trim());
    if (!column) return whole;
    return column.type === "title" ? "{{parent.title}}" : `{{parent.${column.id}}}`;
  });
}

/** What the editor's field shows for a stored cell. */
export function cellInput(column: DatabaseColumn, value: unknown, parentColumns: readonly DatabaseColumn[]): string {
  if (value === undefined || value === null) return "";
  if (column.type === "checkbox") return value === true ? "true" : value === false ? "false" : "";
  if (typeof value === "string") return placeholdersByName(value, parentColumns);
  if (typeof value === "number") return String(value);
  if (value && typeof value === "object" && typeof (value as { start?: unknown }).start === "string") return (value as { start: string }).start;
  return "";
}

/** A field's text as the cell to store; undefined leaves the cell out. Numbers stay numbers;
 *  placeholders stay text (key-store drops a filled value its column cannot hold). */
export function cellValue(column: DatabaseColumn, input: string, parentColumns: readonly DatabaseColumn[]): unknown {
  const text = input.trim();
  if (!text) return undefined;
  if (column.type === "checkbox") return text === "true";
  if (column.type === "number" && /^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  if (column.type === "select") return text;
  // Kept as typed (spaces too) while editing; saving trims it.
  return placeholdersById(input, parentColumns);
}

export type TemplateDraft = Omit<DatabaseTemplate, "id" | "revision"> & { id?: string; revision?: number };

/** What stops a draft from saving, as key-store says it; undefined when it can save. */
export function templateProblem(draft: TemplateDraft): string | undefined {
  if (!draft.name.trim()) return "A template needs a name";
  if (!draft.database) return "Choose the database its rows go into";
  if (!draft.rows.length || draft.rows.length > 200) return "A template makes 1 to 200 rows";
  return undefined;
}

/** The draft as `database.template.save` takes it: empty cells left out, no empty relation. */
export function templateToSave(draft: TemplateDraft): Omit<DatabaseTemplate, "id" | "revision"> & { id?: string } {
  return {
    ...(draft.id ? { id: draft.id } : {}),
    name: draft.name.trim(),
    database: draft.database,
    ...(draft.relation ? { relation: draft.relation } : {}),
    rows: draft.rows.map((row) => ({ cells: Object.fromEntries(Object.entries(row.cells).map(([k, v]) => [k, typeof v === "string" ? v.trim() : v]).filter(([, v]) => v !== undefined && v !== "")) })),
  };
}

/** The rule's op: make `templateId`'s rows for each new row, or nothing (null). */
export const addTemplateOp = (templateId: string | null): DatabaseOp => ({ type: "setAddTemplate", templateId });
