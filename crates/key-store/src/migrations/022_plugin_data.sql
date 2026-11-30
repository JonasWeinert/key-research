-- Plugin data (docs/architecture/plugins.md §2.8): JSON only, owned by the kernel. No core
-- table changes; these tables are new. Expression indexes over `data` are created and dropped
-- by the store from manifest declarations (plugin_data.rs), never by plugin SQL.

-- What each plugin declared (its manifest's `data` section) and whether it is installed.
-- active: installed and enabled; dormant: kept after uninstall (still exported and synced,
-- reattached on reinstall); deleted: removed by the user, undoable until the journal entry
-- that deleted it is compacted, then purged.
CREATE TABLE IF NOT EXISTS plugin_data_plugins (
  plugin_id TEXT PRIMARY KEY,
  version INTEGER NOT NULL,
  declaration TEXT NOT NULL CHECK (json_valid(declaration)),
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'dormant', 'deleted')),
  updated_at INTEGER NOT NULL
);

-- Per-item fields: one JSON value per (plugin, field, item).
CREATE TABLE IF NOT EXISTS plugin_fields (
  plugin_id TEXT NOT NULL,
  field TEXT NOT NULL,
  item_id TEXT NOT NULL,
  item_kind TEXT NOT NULL,
  v INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  data TEXT NOT NULL CHECK (json_valid(data)),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (plugin_id, field, item_id)
);
CREATE INDEX IF NOT EXISTS plugin_fields_item ON plugin_fields(item_id, plugin_id);

-- Per-plugin collections of JSON documents. `item` scope records belong to one item.
CREATE TABLE IF NOT EXISTS plugin_records (
  plugin_id TEXT NOT NULL,
  collection TEXT NOT NULL,
  id TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('item', 'plugin', 'cache')),
  item_kind TEXT,
  item_id TEXT,
  v INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  data TEXT NOT NULL CHECK (json_valid(data)),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (plugin_id, collection, id),
  CHECK ((scope = 'item') = (item_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS plugin_records_item ON plugin_records(item_id) WHERE item_id IS NOT NULL;

-- The expression indexes the store built from declarations, so it can drop what a new
-- declaration no longer names.
CREATE TABLE IF NOT EXISTS plugin_data_indexes (
  sql_name TEXT PRIMARY KEY,
  plugin_id TEXT NOT NULL,
  target TEXT NOT NULL,
  name TEXT NOT NULL,
  definition TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS plugin_data_indexes_plugin ON plugin_data_indexes(plugin_id);
