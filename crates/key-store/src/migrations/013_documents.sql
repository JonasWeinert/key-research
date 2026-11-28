-- Word, OpenDocument and RTF files of linked folders are indexed too (by key-docx-host's
-- extraction). `indexed_hash` is the content of the version whose passages are stored, so a
-- file whose time changed but whose bytes did not (touched, copied back, autosaved unchanged)
-- is marked current without reading it again.
ALTER TABLE linked_files ADD COLUMN indexed_hash TEXT;
-- A document's headings are passages of kind 'heading' (their anchor in `section`): the link
-- picker looks them up by text.
CREATE INDEX chunks_file_headings ON chunks(file_id) WHERE kind = 'heading';
-- The workspace's own folder for documents made in Key (`<workspace>/Documents`).
ALTER TABLE linked_folders ADD COLUMN builtin INTEGER NOT NULL DEFAULT 0;
