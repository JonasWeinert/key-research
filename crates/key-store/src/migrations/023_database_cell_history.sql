-- The audit trail of database cells whose column config has `audit: true` (review decisions,
-- judgements): who wrote what, when, with the value before. Rows stay when a row is deleted.
CREATE TABLE IF NOT EXISTS db_cell_history (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  database_id TEXT NOT NULL,
  row_id TEXT NOT NULL,
  column_id TEXT NOT NULL,
  person TEXT,
  actor TEXT,
  before TEXT,
  after TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS db_cell_history_row ON db_cell_history(database_id, row_id, seq);
