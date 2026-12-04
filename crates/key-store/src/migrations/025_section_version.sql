-- A newspaper article's section (CSL `section`) and a program's or dataset's version (CSL
-- `version`): the browser's Save card and the formats' field maps read and write them.
ALTER TABLE sources ADD COLUMN section TEXT;
ALTER TABLE sources ADD COLUMN version TEXT;
