-- Index scalar cell strings separately so a deleted or retyped column can be
-- excluded by the current schema without rewriting every row.
CREATE TABLE db_row_search_cells (
  row_id TEXT NOT NULL,
  column_id TEXT NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX db_row_search_cells_row ON db_row_search_cells(row_id);
CREATE VIRTUAL TABLE db_row_search_fts USING fts5(text, content='db_row_search_cells', content_rowid='rowid');

CREATE TRIGGER db_row_search_cells_insert AFTER INSERT ON db_row_search_cells BEGIN
  INSERT INTO db_row_search_fts(rowid, text) VALUES (new.rowid, new.text);
END;
CREATE TRIGGER db_row_search_cells_delete AFTER DELETE ON db_row_search_cells BEGIN
  INSERT INTO db_row_search_fts(db_row_search_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
END;
CREATE TRIGGER db_row_search_insert AFTER INSERT ON db_rows BEGIN
  INSERT INTO db_row_search_cells(row_id, column_id, text)
    SELECT new.id, key, value FROM json_each(new.cells) WHERE type='text';
END;
CREATE TRIGGER db_row_search_update AFTER UPDATE OF cells ON db_rows BEGIN
  DELETE FROM db_row_search_cells WHERE row_id=old.id;
  INSERT INTO db_row_search_cells(row_id, column_id, text)
    SELECT new.id, key, value FROM json_each(new.cells) WHERE type='text';
END;
CREATE TRIGGER db_row_search_delete AFTER DELETE ON db_rows BEGIN
  DELETE FROM db_row_search_cells WHERE row_id=old.id;
END;

INSERT INTO db_row_search_cells(row_id, column_id, text)
  SELECT r.id, cell.key, cell.value FROM db_rows r, json_each(r.cells) cell WHERE cell.type='text';
