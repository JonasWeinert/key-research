ALTER TABLE db_rows ADD COLUMN parent_id TEXT REFERENCES db_rows(id);
CREATE INDEX db_rows_siblings ON db_rows(database_id, parent_id, rank);

-- Enforce these invariants for every writer, including journal replay.
CREATE TRIGGER db_rows_database_update BEFORE UPDATE OF database_id ON db_rows
WHEN new.database_id <> old.database_id BEGIN
  SELECT RAISE(ABORT, 'Cannot move a row to another database');
END;
CREATE TRIGGER db_rows_parent_insert BEFORE INSERT ON db_rows
WHEN new.parent_id IS NOT NULL BEGIN
  SELECT CASE WHEN new.parent_id = new.id OR EXISTS (
    SELECT 1 FROM db_rows p WHERE p.id = new.parent_id AND p.database_id <> new.database_id
  ) THEN RAISE(ABORT, 'Invalid database row parent') END;
END;

CREATE TRIGGER db_rows_parent_update BEFORE UPDATE OF parent_id, database_id ON db_rows
WHEN new.parent_id IS NOT NULL BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM db_rows p WHERE p.id = new.parent_id AND p.database_id <> new.database_id
  ) OR EXISTS (
    WITH RECURSIVE ancestors(id, parent_id) AS (
      SELECT id, parent_id FROM db_rows WHERE id = new.parent_id
      UNION
      SELECT r.id, r.parent_id FROM db_rows r JOIN ancestors a ON r.id = a.parent_id
    )
    SELECT 1 FROM ancestors WHERE id = new.id
  ) THEN RAISE(ABORT, 'Invalid database row parent') END;
END;
