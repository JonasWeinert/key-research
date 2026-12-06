-- Workspace records may be views of a shared type (org.key.databases, B3): the rows of every
-- database that adopts the type, in one table. SQLite cannot change a CHECK in place, so the table is rebuilt
-- (its rows, ids and revisions unchanged) with its indexes and triggers, and the documents'
-- triggers that add and rename source records.
PRAGMA foreign_keys=OFF;
BEGIN IMMEDIATE;
-- The documents' triggers that write records are recreated after the swap.
DROP TRIGGER workspace_source_insert;
DROP TRIGGER workspace_source_update;
CREATE TABLE workspace_records_next(id TEXT PRIMARY KEY,kind TEXT NOT NULL CHECK(kind IN ('source','note','document','page','database','file','container','view')),document_hash TEXT UNIQUE REFERENCES documents(hash) ON DELETE CASCADE,title TEXT NOT NULL,properties TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(properties) AND json_type(properties)='object'),body TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL DEFAULT 1,updated_at INTEGER NOT NULL,CHECK((kind='source')=(document_hash IS NOT NULL)));
INSERT INTO workspace_records_next(id,kind,document_hash,title,properties,body,revision,updated_at) SELECT id,kind,document_hash,title,properties,body,revision,updated_at FROM workspace_records;
DROP TABLE workspace_records;
ALTER TABLE workspace_records_next RENAME TO workspace_records;
CREATE TRIGGER workspace_record_insert AFTER INSERT ON workspace_records BEGIN INSERT INTO workspace_record_fts VALUES(new.id,new.title,new.body,new.properties); END;
CREATE TRIGGER workspace_record_delete AFTER DELETE ON workspace_records BEGIN DELETE FROM workspace_record_fts WHERE id=old.id; END;
CREATE TRIGGER workspace_record_update AFTER UPDATE ON workspace_records BEGIN DELETE FROM workspace_record_fts WHERE id=old.id; INSERT INTO workspace_record_fts VALUES(new.id,new.title,new.body,new.properties); END;
CREATE INDEX workspace_record_path ON workspace_records(json_extract(properties,'$.path')) WHERE kind!='source';
CREATE TRIGGER workspace_source_insert AFTER INSERT ON documents BEGIN INSERT INTO workspace_records(id,kind,document_hash,title,updated_at) VALUES('source:'||new.hash,'source',new.hash,new.title,new.updated_at); END;
CREATE TRIGGER workspace_source_update AFTER UPDATE OF title ON documents BEGIN UPDATE workspace_records SET title=new.title,revision=revision+1,updated_at=new.updated_at WHERE document_hash=new.hash; END;
CREATE INDEX workspace_entry_type ON workspace_records(json_extract(properties,'$.sourceType'));
PRAGMA user_version=16;
COMMIT;
PRAGMA foreign_keys=ON;
