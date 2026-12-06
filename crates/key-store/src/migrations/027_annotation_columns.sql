-- Annotation model v2 (annotations.rs): kind and colour (a palette entry's id) as columns, kept
-- in step with the payload on every write, for annotation.query. Older rows take theirs from
-- their payload, as annotations::upgrade reads them.
ALTER TABLE annotations ADD COLUMN kind TEXT NOT NULL DEFAULT 'highlight';
ALTER TABLE annotations ADD COLUMN color TEXT NOT NULL DEFAULT 'orange';
UPDATE annotations SET
  kind = CASE
    WHEN json_extract(payload, '$.kind') IN ('highlight', 'underline', 'strike', 'ink', 'region', 'bookmark') THEN json_extract(payload, '$.kind')
    WHEN json_extract(payload, '$.anchor.kind') = 'region' THEN 'region'
    ELSE 'highlight' END,
  color = CASE
    WHEN coalesce(trim(json_extract(payload, '$.color'), ' ' || char(9) || char(10) || char(13)), '') IN ('', 'yellow') THEN 'orange'
    ELSE trim(json_extract(payload, '$.color'), ' ' || char(9) || char(10) || char(13)) END
  WHERE json_valid(payload);
CREATE INDEX IF NOT EXISTS annotations_color ON annotations(color);
CREATE INDEX IF NOT EXISTS annotations_kind ON annotations(kind);
