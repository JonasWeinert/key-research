// Shared types (B3) in the UI: the fields a type can have, a draft's problems (as key-store's
// `SharedType::validate` says them), and a database's adoption: which column holds each field.
import type { DatabaseColumn, DatabaseOp, DatabaseSharedType, DatabaseTypeField } from "../../../apps/key-office/apps/key/src/renderer/database-client";

/** The column types a type's field can have: the editable ones a person types into. */
export const TYPE_FIELD_KINDS = ["text", "number", "date", "checkbox", "select", "multiSelect", "url"] as const;
/** The title every type has (each database's title column); no field may take its key. */
export const TITLE_KEY = "title";

/** A field key from its name: lower case letters, digits and `_`, unique, never `title`. */
export function fieldKey(name: string, taken: readonly string[]): string {
  const base = name.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 56) || "field";
  const root = base === TITLE_KEY ? "title_field" : base;
  let key = root;
  for (let n = 2; taken.includes(key); n++) key = `${root}_${n}`;
  return key;
}

/** What stops a draft from saving, in the store's words; undefined when it can save. */
export function typeProblem(draft: Pick<DatabaseSharedType, "name" | "fields">): string | undefined {
  if (!draft.name.trim()) return "A type needs a name";
  const keys = new Set<string>();
  for (const field of draft.fields) {
    if (!field.name.trim()) return "Every field needs a name";
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(field.key) || field.key === TITLE_KEY || keys.has(field.key)) return `“${field.name}” needs a unique key`;
    if (!(TYPE_FIELD_KINDS as readonly string[]).includes(field.type)) return `A field cannot be of type ${field.type}`;
    keys.add(field.key);
  }
  return undefined;
}

/** A database's adoption as its schema stores it (`schema.adopts`). */
export interface Adoption { type: string; fields: Record<string, string> }
/** Each field's column: a column id, NEW_COLUMN (add one for it) or "" (none). */
export const NEW_COLUMN = "+new";
export type Mapping = Record<string, string>;

/** The columns a field can map to: those of its type. */
export const columnsFor = (field: DatabaseTypeField, columns: readonly DatabaseColumn[]) => columns.filter((c) => c.type === field.type);

/** The mapping to start from: the database's own where it still holds, else a column of the
 *  field's type and name, else none. */
export function suggestMapping(type: DatabaseSharedType, columns: readonly DatabaseColumn[], adopts?: Adoption | null): Mapping {
  const used = new Set<string>();
  const out: Mapping = {};
  for (const field of type.fields) {
    const own = adopts?.type === type.id ? adopts.fields[field.key] : undefined;
    const candidates = columnsFor(field, columns).filter((c) => !used.has(c.id));
    const pick = candidates.find((c) => c.id === own) ?? candidates.find((c) => c.name.trim().toLowerCase() === field.name.trim().toLowerCase());
    out[field.key] = pick?.id ?? "";
    if (pick) used.add(pick.id);
  }
  return out;
}

/** A column mapped to two fields, by name; undefined when none is. */
export function mappingProblem(type: DatabaseSharedType, mapping: Mapping, columns: readonly DatabaseColumn[]): string | undefined {
  const seen = new Map<string, string>();
  for (const field of type.fields) {
    const column = mapping[field.key];
    if (!column || column === NEW_COLUMN) continue;
    if (seen.has(column)) return `${columns.find((c) => c.id === column)?.name ?? "A column"} holds both ${seen.get(column)} and ${field.name}`;
    seen.set(column, field.name);
  }
  return undefined;
}

/** The ops that adopt `type` with `mapping` (adding the new columns first), or stop adopting
 *  one (`type` null). One apply: one undo step. */
export function adoptionOps(type: DatabaseSharedType | null, mapping: Mapping, newId: () => string = () => `c_${crypto.randomUUID()}`): DatabaseOp[] {
  if (!type) return [{ type: "adoptType", typeId: null, fields: {} }];
  const ops: DatabaseOp[] = [];
  const fields: Record<string, string> = {};
  for (const field of type.fields) {
    let column = mapping[field.key];
    if (column === NEW_COLUMN) {
      column = newId();
      ops.push({ type: "addColumn", column: { id: column, name: field.name, type: field.type, config: field.config ?? {} } });
    }
    if (column) fields[field.key] = column;
  }
  return [...ops, { type: "adoptType", typeId: type.id, fields }];
}
