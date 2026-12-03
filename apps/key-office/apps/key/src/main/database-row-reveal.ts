// The kernel's: opening a content tab (main/shell-main.ts) turns a link's `row:` anchor into the tab's
// `rowReveal`, a field of the tab spec; the database page only reads it, and with Databases off the
// tab opens to its placeholder with the anchor unused.
/** A row anchor only applies to a marked table record. Each opening gets a fresh token. */
export function databaseRowReveal(record: { kind?: string; properties?: { table?: unknown } } | undefined, anchor: unknown, token: () => string) {
  if (record?.kind !== "database" || record.properties?.table !== true || typeof anchor !== "string" || !anchor.startsWith("row:") || anchor.length <= 4) return undefined;
  return { rowId: anchor.slice(4), token: token() };
}
