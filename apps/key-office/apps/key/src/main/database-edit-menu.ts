/** Route the Edit menu to the database journal only for a focused table database. */
export function routeDatabaseHistory(content: { section?: string; record?: { kind?: string; properties?: Record<string, unknown> } } | undefined, undo: boolean, database: (undo: boolean) => void, native: (undo: boolean) => void) {
  if (content?.section === "record" && content.record?.kind === "database" && content.record.properties?.table === true) database(undo);
  else native(undo);
}
