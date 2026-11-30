-- SQLite checks the parent foreign key by parent_id alone during each deletion.
CREATE INDEX db_rows_parent_fk ON db_rows(parent_id);
