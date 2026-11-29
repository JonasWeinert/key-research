CREATE TABLE db_databases (
  id TEXT PRIMARY KEY,
  schema TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);
CREATE TABLE db_rows (
  id TEXT PRIMARY KEY,
  database_id TEXT NOT NULL REFERENCES db_databases(id) ON DELETE CASCADE,
  rank TEXT NOT NULL,
  subject_kind TEXT,
  subject_id TEXT,
  cells TEXT NOT NULL DEFAULT '{}',
  body TEXT NOT NULL DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK ((subject_kind IS NULL) = (subject_id IS NULL))
);
CREATE INDEX db_rows_order ON db_rows(database_id, rank);
CREATE UNIQUE INDEX db_rows_subject ON db_rows(database_id, subject_kind, subject_id) WHERE subject_id IS NOT NULL;
-- Retain deleted column ids so a later column cannot reveal their old cells.
CREATE TABLE db_column_ids (
  database_id TEXT NOT NULL REFERENCES db_databases(id) ON DELETE CASCADE,
  column_id TEXT NOT NULL,
  PRIMARY KEY (database_id, column_id)
);
