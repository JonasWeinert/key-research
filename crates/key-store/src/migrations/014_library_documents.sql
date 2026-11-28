-- Word, OpenDocument and RTF files of library sources are indexed by heading too (passages of
-- kind 'heading', their anchor `heading:<slug>` in `section`): the link picker looks them up by
-- text, as it does linked folders' documents.
CREATE INDEX chunks_source_headings ON chunks(source_id) WHERE kind = 'heading' AND source_id IS NOT NULL;
