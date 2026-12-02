-- The keyword index's stems (stem.rs): contentless, written by the store next to chunks_fts
-- and sources_fts; filled for older libraries in the background (meta 'stemIndex').
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_stem USING fts5(text, content='', contentless_delete=1, tokenize='unicode61 remove_diacritics 2');
CREATE VIRTUAL TABLE IF NOT EXISTS sources_stem USING fts5(title, creators, container, abstract, tags, notes, identifiers, content='', contentless_delete=1, tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER IF NOT EXISTS chunks_stem_ad AFTER DELETE ON chunks BEGIN
  DELETE FROM chunks_stem WHERE rowid = old.id;
END;
-- An empty library has nothing to fill (stem.rs VERSION).
INSERT OR IGNORE INTO meta(key, value) SELECT 'stemIndex', '1' WHERE NOT EXISTS (SELECT 1 FROM chunks) AND NOT EXISTS (SELECT 1 FROM sources);
