-- History v2: every journal entry gets a stable id, a hybrid logical clock and the device that
-- made it (so sync can come later); checkpoints are pinned and never compacted; undone entries
-- stay after a new operation (`dropped`: no longer on the redo stack, still re-appliable).
ALTER TABLE journal ADD COLUMN entry_id TEXT;
ALTER TABLE journal ADD COLUMN hlc TEXT;
ALTER TABLE journal ADD COLUMN device TEXT;
ALTER TABLE journal ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
ALTER TABLE journal ADD COLUMN dropped INTEGER NOT NULL DEFAULT 0;
UPDATE journal SET entry_id = lower(hex(randomblob(16))) WHERE entry_id IS NULL;
UPDATE journal SET hlc = printf('%015d-%05d', created_at, 0) WHERE hlc IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS journal_entry_id ON journal(entry_id);

-- Which journal entries changed a source: a source's history without reading every payload.
CREATE TABLE IF NOT EXISTS journal_sources (
  source_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  PRIMARY KEY (source_id, seq)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS journal_sources_seq ON journal_sources(seq);
INSERT OR IGNORE INTO journal_sources(source_id, seq)
  SELECT json_extract(c.value, '$.id'), j.seq
  FROM journal j, json_each(CASE WHEN json_valid(j.payload) THEN j.payload ELSE '{}' END, '$.changes') c
  WHERE json_extract(c.value, '$.id') IS NOT NULL;
INSERT OR IGNORE INTO journal_sources(source_id, seq)
  SELECT c.value, j.seq
  FROM journal j, json_each(CASE WHEN json_valid(j.payload) THEN j.payload ELSE '{}' END, '$.created') c;
CREATE TRIGGER IF NOT EXISTS journal_sources_gone AFTER DELETE ON journal BEGIN
  DELETE FROM journal_sources WHERE seq = old.seq;
END;
