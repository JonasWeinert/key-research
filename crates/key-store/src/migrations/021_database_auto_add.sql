-- Auto-add rules: a database keeps adding new library items of a kind that match filters.
CREATE TABLE IF NOT EXISTS db_auto_add (
  id TEXT PRIMARY KEY,
  database_id TEXT NOT NULL REFERENCES db_databases(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  filters TEXT NOT NULL DEFAULT '[]',
  label TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS db_auto_add_database ON db_auto_add(database_id);
-- Items a rule has already considered: a row the user deletes is not added again.
CREATE TABLE IF NOT EXISTS db_auto_add_seen (
  rule_id TEXT NOT NULL REFERENCES db_auto_add(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  PRIMARY KEY (rule_id, item_id)
) WITHOUT ROWID;
