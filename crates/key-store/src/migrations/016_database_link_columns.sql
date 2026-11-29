-- Row-owned relation links identify their database and column, never its name.
-- Link IDs restored by the journal must not be reused by subsequent writes.
-- Include IDs retained only in old journal payloads when initializing the counter.
CREATE TABLE link_id_counter (id INTEGER PRIMARY KEY CHECK(id = 1), next_id INTEGER NOT NULL);
INSERT INTO link_id_counter(id, next_id)
SELECT 1, max(
  coalesce((SELECT max(id) FROM links), 0),
  coalesce((SELECT max(CAST(json_extract(change.value, '$.key.id') AS INTEGER))
    FROM journal j, json_each(CASE WHEN json_valid(j.payload) THEN j.payload ELSE '{}' END, '$.rows') change
    WHERE json_extract(change.value, '$.table') = 'links'), 0)
) + 1;
ALTER TABLE links ADD COLUMN owner_part TEXT;
CREATE INDEX links_owner_part ON links(owner_kind, owner_part);
CREATE INDEX links_to_anchor ON links(to_kind, to_id, to_anchor);
