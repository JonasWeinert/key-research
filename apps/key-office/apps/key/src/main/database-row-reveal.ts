/** A row anchor only applies to a marked table record. Each opening gets a fresh token. */
export function databaseRowReveal(record: { kind?: string; properties?: { table?: unknown } } | undefined, anchor: unknown, token: () => string) {
  if (record?.kind !== "database" || record.properties?.table !== true || typeof anchor !== "string" || !anchor.startsWith("row:") || anchor.length <= 4) return undefined;
  return { rowId: anchor.slice(4), token: token() };
}
