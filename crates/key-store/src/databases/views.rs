use super::*;
use std::collections::HashMap;
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotRow {
    pub id: String,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub child_count: usize,
    #[serde(default)]
    pub child_done: usize,
    #[serde(default)]
    pub depth: usize,
    #[serde(default)]
    pub context: bool,
    pub rank: String,
    pub subject: Option<ItemRef>,
    pub cells: Map<String, Json>,
    pub revision: i64,
    pub created_at: i64,
    pub updated_at: i64,
}
// Rows keep column identities once in the schema, not once per cell. Unknown cells
// remain available for old type values and lazy column deletion.
#[derive(Clone, Debug)]
enum StoredCell {
    Missing,
    Value(Json),
    Select(usize),
    MultiSelect(Vec<OptionCell>),
}
#[derive(Clone, Debug)]
enum OptionCell {
    Index(usize),
    Unknown(Json),
}
type ExtraKeys = std::collections::HashMap<String, std::sync::Arc<str>>;
#[derive(Clone, Debug)]
struct CompactRow {
    id: String,
    parent_id: Option<std::sync::Arc<str>>,
    rank: String,
    subject: Option<ItemRef>,
    cells: Vec<StoredCell>,
    extra: Option<Box<[(std::sync::Arc<str>, Json)]>>,
    revision: i64,
    created_at: i64,
    updated_at: i64,
}
// Keep row storage in small allocations. A single growing Vec leaves large freed
// allocations resident in macOS's allocator after repeated snapshot reloads.
const ROWS_PER_CHUNK: usize = 64;
#[derive(Default)]
struct CompactRows {
    chunks: Vec<Vec<CompactRow>>,
    len: usize,
}
impl CompactRows {
    fn len(&self) -> usize {
        self.len
    }
    fn is_empty(&self) -> bool {
        self.len == 0
    }
    fn iter(&self) -> impl Iterator<Item = &CompactRow> {
        self.chunks.iter().flatten()
    }
    fn iter_mut(&mut self) -> impl Iterator<Item = &mut CompactRow> {
        self.chunks.iter_mut().flatten()
    }
    fn last(&self) -> Option<&CompactRow> {
        self.chunks.last().and_then(|c| c.last())
    }
    fn heap_size(&self) -> usize {
        self.chunks.capacity() * std::mem::size_of::<Vec<CompactRow>>()
            + self
                .chunks
                .iter()
                .map(|c| c.capacity() * std::mem::size_of::<CompactRow>())
                .sum::<usize>()
    }
    fn push(&mut self, row: CompactRow) {
        if self.len % ROWS_PER_CHUNK == 0 {
            self.chunks.push(Vec::with_capacity(ROWS_PER_CHUNK));
        }
        self.chunks.last_mut().unwrap().push(row);
        self.len += 1;
    }
    fn insert(&mut self, pos: usize, mut row: CompactRow) {
        assert!(pos <= self.len);
        if pos == self.len {
            self.push(row);
            return;
        }
        let start = pos / ROWS_PER_CHUNK;
        let mut offset = pos % ROWS_PER_CHUNK;
        for chunk in &mut self.chunks[start..] {
            if chunk.len() == ROWS_PER_CHUNK {
                let carry = chunk.pop().unwrap();
                chunk.insert(offset, row);
                row = carry;
                offset = 0;
            } else {
                chunk.insert(offset, row);
                self.len += 1;
                return;
            }
        }
        self.chunks.push(Vec::with_capacity(ROWS_PER_CHUNK));
        self.chunks.last_mut().unwrap().push(row);
        self.len += 1;
    }
    fn remove(&mut self, pos: usize) -> CompactRow {
        assert!(pos < self.len);
        let start = pos / ROWS_PER_CHUNK;
        let removed = self.chunks[start].remove(pos % ROWS_PER_CHUNK);
        for i in start..self.chunks.len() - 1 {
            let next = self.chunks[i + 1].remove(0);
            self.chunks[i].push(next);
        }
        if self.chunks.last().is_some_and(Vec::is_empty) {
            self.chunks.pop();
        }
        self.len -= 1;
        removed
    }
    fn partition_point(&self, predicate: impl Fn(&CompactRow) -> bool) -> usize {
        let (mut left, mut right) = (0, self.len);
        while left < right {
            let middle = left + (right - left) / 2;
            if predicate(&self[middle]) {
                left = middle + 1;
            } else {
                right = middle;
            }
        }
        left
    }
}
impl std::ops::Index<usize> for CompactRows {
    type Output = CompactRow;
    fn index(&self, index: usize) -> &CompactRow {
        &self.chunks[index / ROWS_PER_CHUNK][index % ROWS_PER_CHUNK]
    }
}
impl std::ops::IndexMut<usize> for CompactRows {
    fn index_mut(&mut self, index: usize) -> &mut CompactRow {
        &mut self.chunks[index / ROWS_PER_CHUNK][index % ROWS_PER_CHUNK]
    }
}
impl CompactRow {
    fn from_public(mut row: SnapshotRow, schema: &Schema, extra_keys: &mut ExtraKeys) -> Self {
        let cells = schema
            .columns
            .iter()
            .map(|col| {
                let Some(value) = row.cells.remove(&col.id) else {
                    return StoredCell::Missing;
                };
                let options = col.config.get("options").and_then(Json::as_array);
                let position = |v: &Json| {
                    options.and_then(|options| options.iter().position(|o| o.get("id") == Some(v)))
                };
                match col.kind.as_str() {
                    "select" => position(&value)
                        .map(StoredCell::Select)
                        .unwrap_or(StoredCell::Value(value)),
                    "multiSelect" => match value {
                        Json::Array(values) => StoredCell::MultiSelect(
                            values
                                .into_iter()
                                .map(|value| {
                                    position(&value)
                                        .map(OptionCell::Index)
                                        .unwrap_or(OptionCell::Unknown(value))
                                })
                                .collect(),
                        ),
                        value => StoredCell::Value(value),
                    },
                    _ => StoredCell::Value(value),
                }
            })
            .collect();
        let extra = if row.cells.is_empty() {
            None
        } else {
            Some(
                row.cells
                    .into_iter()
                    .map(|(key, value)| {
                        let shared = extra_keys
                            .entry(key.clone())
                            .or_insert_with(|| std::sync::Arc::<str>::from(key))
                            .clone();
                        (shared, value)
                    })
                    .collect::<Vec<_>>()
                    .into_boxed_slice(),
            )
        };
        Self {
            id: row.id,
            parent_id: row.parent_id.map(|id| {
                extra_keys.entry(id.clone()).or_insert_with(|| std::sync::Arc::<str>::from(id)).clone()
            }),
            rank: row.rank,
            subject: row.subject,
            cells,
            extra,
            revision: row.revision,
            created_at: row.created_at,
            updated_at: row.updated_at,
        }
    }
    fn value<'a>(&'a self, index: usize, col: &'a Column) -> std::borrow::Cow<'a, Json> {
        use std::borrow::Cow;
        if col.kind == "createdAt" {
            return Cow::Owned(Json::from(self.created_at));
        }
        if col.kind == "updatedAt" {
            return Cow::Owned(Json::from(self.updated_at));
        }
        self.stored_value(index, col)
    }
    fn stored_value<'a>(&'a self, index: usize, col: &'a Column) -> std::borrow::Cow<'a, Json> {
        use std::borrow::Cow;
        let option = |index: usize| {
            col.config
                .get("options")
                .and_then(Json::as_array)
                .and_then(|options| options.get(index))
                .and_then(|o| o.get("id"))
                .unwrap_or(&Json::Null)
        };
        match &self.cells[index] {
            StoredCell::Missing => Cow::Borrowed(&Json::Null),
            StoredCell::Value(value) => Cow::Borrowed(value),
            StoredCell::Select(index) => Cow::Borrowed(option(*index)),
            StoredCell::MultiSelect(indices) => Cow::Owned(Json::Array(
                indices
                    .iter()
                    .map(|i| match i {
                        OptionCell::Index(i) => option(*i).clone(),
                        OptionCell::Unknown(v) => v.clone(),
                    })
                    .collect(),
            )),
        }
    }
    fn to_public(&self, schema: &Schema) -> SnapshotRow {
        self.to_public_with_projection(schema, None)
    }
    fn to_public_with_projection(&self, schema: &Schema, view: Option<&ViewSpec>) -> SnapshotRow {
        let mut cells: Map<String, Json> = self
            .extra
            .as_deref()
            .unwrap_or(&[])
            .iter()
            .filter(|(key, _)| view.is_none_or(|view| !view.hidden_columns.iter().any(|id| id == key.as_ref())))
            .map(|(key, value)| (key.to_string(), value.clone()))
            .collect();
        for (index, col) in schema.columns.iter().enumerate() {
            // Rollups still evaluate complete relation inputs before the host's final
            // projection, even when their source relation is not displayed.
            let rollup_input = col.kind == "relation" && schema.columns.iter().any(|column|
                column.kind == "rollup" && column.config.get("relation").and_then(Json::as_str) == Some(col.id.as_str()));
            if view.is_some_and(|view| view.hidden_columns.contains(&col.id)) && !rollup_input { continue; }
            if !matches!(self.cells[index], StoredCell::Missing) {
                let value = self.stored_value(index, col);
                let projected = if view.is_some() && col.kind == "relation" && !rollup_input {
                    value.as_array().map(|refs| serde_json::json!({
                        "refs":refs.iter().take(super::RELATION_PREVIEW).collect::<Vec<_>>(),
                        "more":refs.len().saturating_sub(super::RELATION_PREVIEW)
                    }))
                } else { None };
                cells.insert(col.id.clone(), projected.unwrap_or_else(|| value.into_owned()));
            }
        }
        SnapshotRow {
            id: self.id.clone(),
            parent_id: self.parent_id.as_ref().map(ToString::to_string),
            child_count: 0,
            child_done: 0,
            depth: 0,
            context: false,
            rank: self.rank.clone(),
            subject: self.subject.clone(),
            cells,
            revision: self.revision,
            created_at: self.created_at,
            updated_at: self.updated_at,
        }
    }
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ViewFilter {
    All {
        filters: Vec<ViewFilter>,
    },
    Any {
        filters: Vec<ViewFilter>,
    },
    Not {
        filter: Box<ViewFilter>,
    },
    Condition {
        column: String,
        op: String,
        value: Json,
    },
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ViewSort {
    pub column: String,
    #[serde(default)]
    pub descending: bool,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ViewSpec {
    /// Internal host projection: serde skips this so IPC callers cannot alter evaluation.
    #[serde(skip)]
    pub bounded_relations: bool,
    #[serde(default)]
    pub hidden_columns: Vec<String>,
    #[serde(default)]
    pub filter: Option<ViewFilter>,
    #[serde(default)]
    pub sorts: Vec<ViewSort>,
    #[serde(default)]
    pub group: Option<String>,
    #[serde(default)]
    pub search: String,
    #[serde(default)]
    pub nested: bool,
    #[serde(default)]
    pub collapsed_rows: Vec<String>,
    #[serde(default)]
    pub utc_offset_minutes: Option<i32>,
    /// Who is looking: blind person columns show this person only their own entries, and
    /// filters on them may ask only about the viewer and how far the cell has got.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub viewer: Option<String>,
}

/// Refuses a viewer's filter that would reveal other people's entries in a blind column
/// (`is`, `contains`, `conflict`, `agree`: they tell what others answered).
pub(super) fn check_blind_filter(schema: &Schema, spec: &ViewSpec) -> Result<()> {
    fn walk(schema: &Schema, filter: &ViewFilter, viewer: &str) -> Result<()> {
        match filter {
            ViewFilter::All { filters } | ViewFilter::Any { filters } => filters.iter().try_for_each(|f| walk(schema, f, viewer)),
            ViewFilter::Not { filter } => walk(schema, filter, viewer),
            ViewFilter::Condition { column, op, value } => {
                let blind = schema.columns.iter().find(|c| c.id == *column).is_some_and(|c| {
                    c.kind == "personCell" && c.config.get("blind").and_then(Json::as_bool) == Some(true)
                        && !c.config.get("revealTo").and_then(Json::as_array).is_some_and(|p| p.iter().any(|p| p.as_str() == Some(viewer)))
                });
                let own = matches!(op.as_str(), "mine" | "notMine") && value.as_str() == Some(viewer);
                if blind && !own && !matches!(op.as_str(), "empty" | "notEmpty" | "pending") {
                    return Err("This column is blind: filter it by your own entries".into());
                }
                Ok(())
            }
        }
    }
    match (&spec.viewer, &spec.filter) {
        (Some(viewer), Some(filter)) => walk(schema, filter, viewer),
        _ => Ok(()),
    }
}

pub(super) fn view_cache_key_at(spec: &ViewSpec, seconds: i64) -> Result<String> {
    fn relative(filter: &ViewFilter) -> bool {
        match filter {
            ViewFilter::All { filters } | ViewFilter::Any { filters } => filters.iter().any(relative),
            ViewFilter::Not { filter } => relative(filter),
            ViewFilter::Condition { op, .. } => op == "relative",
        }
    }
    let mut key = serde_json::to_string(spec).map_err(e)?;
    if spec.filter.as_ref().is_some_and(relative) {
        let day = super::column_types::local_day_at(seconds, spec.utc_offset_minutes.unwrap_or(0));
        key.push_str(&format!("|day:{day}"));
    }
    Ok(key)
}

fn view_cache_key(spec: &ViewSpec) -> Result<String> {
    view_cache_key_at(spec, super::column_types::unix_seconds())
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct ViewGroup {
    pub key: String,
    pub value: Json,
    pub count: usize,
    pub offset: usize,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewWindow {
    pub revision: i64,
    pub rows: Vec<SnapshotRow>,
    pub groups: Vec<ViewGroup>,
    pub total: usize,
    #[serde(default)]
    pub resolved_refs: Vec<crate::LinkEnd>,
}
#[derive(Clone)]
struct ViewIndex {
    positions: Vec<usize>,
    /// Depth, child count and context per position: u32s keep a cached index of a large tree small.
    tree_metadata: Vec<(u32, u32, bool)>,
    groups: Vec<ViewGroup>,
    resolved_dependent: bool,
    formula_dependent: bool,
}

fn date_group_day(value: &Json, offset: i32) -> Option<i64> {
    let date = value.as_str().or_else(|| value.get("start").and_then(Json::as_str))?;
    let number = super::column_types::date_number(date)?;
    let seconds = if date.len() == 10 { number } else { number + (offset as f64) * 60.0 };
    Some((seconds / 86_400.0).floor() as i64)
}

fn group_sort(column: &Column, ty: &dyn ColumnType, value: &Json, date_type: bool, offset: i32) -> SortKey {
    if column.kind == "relation" {
        return value.as_array().and_then(|items| items.first())
            .and_then(|item| serde_json::from_value::<ItemRef>(item.clone()).ok())
            .map(|item| SortKey::Text(format!("{}:{}{}", item.kind, item.id,
                item.anchor.as_deref().map(|anchor| format!("#{anchor}")).unwrap_or_default())))
            .unwrap_or(SortKey::Null);
    }
    if date_type {
        return date_group_day(value, offset).map(|day| SortKey::Number(day as f64)).unwrap_or(SortKey::Null);
    }
    ty.sort_key(value, &column.config)
}

pub(super) fn group_projection(column: &Column, ty: &dyn ColumnType, value: &Json, date_type: bool, offset: i32) -> (SortKey, Json, String) {
    if column.kind == "relation" {
        let item = value.as_array().and_then(|items| items.first());
        if let Some(item) = item.and_then(|item| serde_json::from_value::<ItemRef>(item.clone()).ok()) {
            let key = format!("{}:{}{}", item.kind, item.id, item.anchor.as_deref().map(|anchor| format!("#{anchor}")).unwrap_or_default());
            return (SortKey::Text(key.clone()), serde_json::to_value(item).unwrap(), key);
        }
        return (SortKey::Null, Json::Null, String::new());
    }
    if date_type {
        if let Some(day) = date_group_day(value, offset) {
            let key = super::column_types::civil_date(day);
            return (SortKey::Number(day as f64), Json::String(key.clone()), key);
        }
        return (SortKey::Null, Json::Null, String::new());
    }
    let sort = ty.sort_key(value, &column.config);
    let group = ty.group(value, &column.config);
    let key = match &sort {
        SortKey::Null => String::new(),
        SortKey::Bool(b) => b.to_string(),
        SortKey::Number(n) => if *n == 0.0 { "0".into() } else { n.to_string() },
        SortKey::Text(s) => s.clone(),
        SortKey::List(items) if items.len() == 1 => items[0].1.clone(),
        SortKey::List(items) => serde_json::to_string(&items.iter().map(|(_, id)| id).collect::<Vec<_>>()).unwrap(),
    };
    (sort, group, key)
}
/// In-memory rows and cached view indexes. The cache is cleared whenever rows change.
pub struct TableSnapshot {
    pub database: Database,
    rows: CompactRows,
    extra_keys: ExtraKeys,
    cache: std::collections::VecDeque<(String, ViewIndex)>,
    resolved: std::collections::HashMap<ItemRef, crate::LinkEnd>,
    row_heap_bytes: usize,
    resolved_heap_bytes: usize,
    formulas: Option<RowFormulaCache>,
    formula_stamp: Option<(u64, i64)>,
}

fn projected_value<'a>(
    row: &'a CompactRow,
    index: usize,
    column: &'a Column,
    formulas: Option<&'a RowFormulaCache>,
) -> std::borrow::Cow<'a, Json> {
    if column.kind == "formula" {
        let value = formulas
            .and_then(|cache| cache.value(&row.id, index))
            .unwrap_or(&Json::Null);
        return std::borrow::Cow::Borrowed(if value.is_object() {
            &Json::Null
        } else {
            value
        });
    }
    row.value(index, column)
}

fn grouped_value<'a>(row: &'a CompactRow, index: usize, column: &'a Column, formulas: Option<&'a RowFormulaCache>, subitems: &'a HashMap<&str, Json>, database_id: &str) -> std::borrow::Cow<'a, Json> {
    if column.id == "$parent" {
        return std::borrow::Cow::Owned(Json::Array(row.parent_id.as_deref().map(|parent| {
            serde_json::json!({"kind":"record", "id":database_id, "anchor":format!("row:{parent}")})
        }).into_iter().collect()));
    }
    if column.id == "$subitems" {
        return std::borrow::Cow::Borrowed(subitems.get(row.id.as_str()).unwrap_or(&Json::Null));
    }
    projected_value(row, index, column, formulas)
}
pub(super) fn snapshot_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<SnapshotRow> {
    let kind: Option<String> = r.get(2)?;
    let id: Option<String> = r.get(3)?;
    let text: String = r.get(4)?;
    let cells = serde_json::from_str(&text).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(4, rusqlite::types::Type::Text, Box::new(e))
    })?;
    Ok(SnapshotRow {
        id: r.get(0)?,
        parent_id: r.get(8)?,
        child_count: 0,
        child_done: 0,
        depth: 0,
        context: false,
        rank: r.get(1)?,
        subject: kind.zip(id).map(|(kind, id)| ItemRef {
            kind,
            id,
            anchor: None,
        }),
        cells,
        revision: r.get(5)?,
        created_at: r.get(6)?,
        updated_at: r.get(7)?,
    })
}
fn json_heap_size(value: &Json) -> usize {
    use std::mem::size_of;
    match value {
        Json::String(s) => s.capacity(),
        Json::Array(items) => {
            items.capacity() * size_of::<Json>() + items.iter().map(json_heap_size).sum::<usize>()
        }
        Json::Object(map) => map
            .iter()
            .map(|(key, value)| {
                key.capacity() + size_of::<(String, Json)>() + json_heap_size(value) + 32
            })
            .sum(),
        _ => 0,
    }
}
fn item_ref_heap_size(item: &ItemRef) -> usize {
    item.kind.capacity() + item.id.capacity() + item.anchor.as_ref().map_or(0, String::capacity)
}
fn link_end_heap_size(end: &crate::LinkEnd) -> usize {
    end.kind.capacity()
        + end.id.capacity()
        + end.title.capacity()
        + end.anchor.as_ref().map_or(0, String::capacity)
        + end.detail.as_ref().map_or(0, String::capacity)
        + end.anchor_label.as_ref().map_or(0, String::capacity)
}
impl CompactRow {
    fn heap_size(&self) -> usize {
        use std::mem::size_of;
        self.id.capacity()
            + self.rank.capacity()
            + self.subject.as_ref().map_or(0, item_ref_heap_size)
            + self.cells.capacity() * size_of::<StoredCell>()
            + self
                .cells
                .iter()
                .map(|cell| match cell {
                    StoredCell::Value(value) => json_heap_size(value),
                    StoredCell::MultiSelect(values) => {
                        values.capacity() * size_of::<OptionCell>()
                            + values
                                .iter()
                                .map(|v| match v {
                                    OptionCell::Unknown(v) => json_heap_size(v),
                                    _ => 0,
                                })
                                .sum::<usize>()
                    }
                    _ => 0,
                })
                .sum::<usize>()
            + self.extra.as_ref().map_or(0, |extra| {
                extra.len() * size_of::<(std::sync::Arc<str>, Json)>()
                    + extra
                        .iter()
                        .map(|(_, value)| json_heap_size(value))
                        .sum::<usize>()
            })
    }
}
fn resolved_entry_size(item: &ItemRef, end: &crate::LinkEnd) -> usize {
    std::mem::size_of::<(ItemRef, crate::LinkEnd)>()
        + item_ref_heap_size(item)
        + link_end_heap_size(end)
        + 16
}

/// A separately read page of a snapshot. The rows are private to preserve the
/// snapshot's compact representation.
pub struct SnapshotChunk {
    revision: i64,
    rows: Vec<SnapshotRow>,
}
impl Store {
    fn database_snapshot_page(
        &self,
        id: &str,
        after: Option<(&str, &str)>,
        limit: usize,
        expected: Option<i64>,
    ) -> Result<(Database, usize, SnapshotChunk)> {
        let db = self.read()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let (schema, revision, updated_at): (String, i64, i64) = tx
            .query_row(
                "SELECT schema,revision,updated_at FROM db_databases WHERE id=?",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .map_err(e)?;
        if expected.is_some_and(|expected| expected != revision) {
            return Err("Database changed while loading snapshot".into());
        }
        let database = Database {
            id: id.into(),
            schema: serde_json::from_str(&schema).map_err(e)?,
            revision,
            updated_at,
        };
        let total = if after.is_none() {
            tx.query_row(
                "SELECT count(*) FROM db_rows WHERE database_id=?",
                [id],
                |r| r.get::<_, i64>(0),
            )
            .map_err(e)? as usize
        } else {
            0
        };
        let fields = "id,rank,subject_kind,subject_id,cells,revision,created_at,updated_at,parent_id";
        let limit = i64::try_from(limit).map_err(e)?;
        let rows = if let Some((rank, row_id)) = after {
            let sql = format!(
                "SELECT {fields} FROM db_rows WHERE database_id=?1 AND (rank,id)>(?2,?3) ORDER BY rank,id LIMIT ?4"
            );
            let mut statement = tx.prepare(&sql).map_err(e)?;
            let rows = statement
                .query_map(params![id, rank, row_id, limit], snapshot_row)
                .map_err(e)?
                .collect::<std::result::Result<Vec<_>, _>>()
                .map_err(e)?;
            rows
        } else {
            let sql = format!(
                "SELECT {fields} FROM db_rows WHERE database_id=?1 ORDER BY rank,id LIMIT ?2"
            );
            let mut statement = tx.prepare(&sql).map_err(e)?;
            let rows = statement
                .query_map(params![id, limit], snapshot_row)
                .map_err(e)?
                .collect::<std::result::Result<Vec<_>, _>>()
                .map_err(e)?;
            rows
        };
        tx.commit().map_err(e)?;
        Ok((database, total, SnapshotChunk { revision, rows }))
    }
    /// Populate store-owned subject lookup fields for just the supplied rows.
    pub fn hydrate_database_lookups(
        &self,
        schema: &Schema,
        rows: &mut [SnapshotRow],
    ) -> Result<()> {
        for row in rows.iter_mut() {
            for column in schema
                .columns
                .iter()
                .filter(|column| subject_derived(&column.kind))
            {
                row.cells.remove(&column.id);
            }
        }
        let db = self.read()?;
        super::relations::fill_lookups(&db, schema, rows)
    }
    /// Read the first page and total count under one SQLite read transaction.
    pub fn database_snapshot_start(
        &self,
        id: &str,
        limit: usize,
    ) -> Result<(TableSnapshot, usize)> {
        if limit == 0 {
            return Err("Snapshot chunk size must be positive".into());
        }
        let (database, total, chunk) = self.database_snapshot_page(id, None, limit, None)?;
        let mut extra_keys = ExtraKeys::new();
        let mut rows = CompactRows::default();
        for row in chunk.rows {
            rows.push(CompactRow::from_public(
                row,
                &database.schema,
                &mut extra_keys,
            ));
        }
        let row_heap_bytes = rows.iter().map(CompactRow::heap_size).sum();
        let formulas = database
            .schema
            .columns
            .iter()
            .any(|column| column.kind == "formula")
            .then(|| RowFormulaCache::new(RowFormulaPlan::new(&database.schema)));
        Ok((
            TableSnapshot {
                database,
                rows,
                extra_keys,
                cache: Default::default(),
                resolved: Default::default(),
                row_heap_bytes,
                resolved_heap_bytes: 0,
                formulas,
                formula_stamp: None,
            },
            total,
        ))
    }
    /// A snapshot over rows gathered elsewhere (a shared type's view, B3): the same view code
    /// as a database's, over a schema made for them.
    pub(crate) fn snapshot_of_rows(database: Database, list: Vec<SnapshotRow>) -> TableSnapshot {
        let mut extra_keys = ExtraKeys::new();
        let mut rows = CompactRows::default();
        for row in list {
            rows.push(CompactRow::from_public(row, &database.schema, &mut extra_keys));
        }
        let row_heap_bytes = rows.iter().map(CompactRow::heap_size).sum();
        TableSnapshot { database, rows, extra_keys, cache: Default::default(), resolved: Default::default(), row_heap_bytes, resolved_heap_bytes: 0, formulas: None, formula_stamp: None }
    }
    /// Read the next page in its own transaction and reject a changed database.
    pub fn database_snapshot_next(
        &self,
        id: &str,
        after: (&str, &str),
        limit: usize,
        revision: i64,
    ) -> Result<SnapshotChunk> {
        if limit == 0 {
            return Err("Snapshot chunk size must be positive".into());
        }
        self.database_snapshot_page(id, Some(after), limit, Some(revision))
            .map(|(_, _, chunk)| chunk)
    }
    /// One ordered query reads all row metadata and cells, without bodies.
    pub fn database_snapshot(&self, id: &str) -> Result<TableSnapshot> {
        self.database_snapshot_with_resolution(id, true)
    }
    /// Load rows without resolving their references. A caller can resolve the refs in
    /// each window, or all refs before a relation-title search.
    pub fn database_snapshot_unresolved(&self, id: &str) -> Result<TableSnapshot> {
        self.database_snapshot_with_resolution(id, false)
    }
    fn database_snapshot_with_resolution(&self, id: &str, resolve: bool) -> Result<TableSnapshot> {
        let db = self.read()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let (schema, revision, updated_at): (String, i64, i64) = tx
            .query_row(
                "SELECT schema,revision,updated_at FROM db_databases WHERE id=?",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .map_err(e)?;
        let database = Database {
            id: id.into(),
            schema: serde_json::from_str(&schema).map_err(e)?,
            revision,
            updated_at,
        };
        let mut stmt=tx.prepare("SELECT id,rank,subject_kind,subject_id,cells,revision,created_at,updated_at,parent_id FROM db_rows WHERE database_id=? ORDER BY rank,id").map_err(e)?;
        let mut query = stmt.query_map([id], snapshot_row).map_err(e)?;
        let mut rows = CompactRows::default();
        let mut extra_keys = ExtraKeys::new();
        let mut refs = HashSet::new();
        loop {
            let mut chunk = query
                .by_ref()
                .take(256)
                .collect::<std::result::Result<Vec<_>, _>>()
                .map_err(e)?;
            if chunk.is_empty() {
                break;
            }
            super::relations::fill_lookups(&tx, &database.schema, &mut chunk)?;
            if resolve {
                refs.extend(
                    chunk
                        .iter()
                        .flat_map(|row| super::relations::refs_in_row(row, &database.schema)),
                );
            }
            for row in chunk {
                rows.push(CompactRow::from_public(
                    row,
                    &database.schema,
                    &mut extra_keys,
                ));
            }
        }
        drop(query);
        drop(stmt);
        let refs: Vec<ItemRef> = refs.into_iter().collect();
        let resolved: std::collections::HashMap<ItemRef, crate::LinkEnd> = refs
            .iter()
            .cloned()
            .zip(crate::links::resolve_item_refs_in(&tx, &refs)?)
            .collect();
        tx.commit().map_err(e)?;
        let row_heap_bytes = rows.iter().map(CompactRow::heap_size).sum();
        let resolved_heap_bytes = resolved
            .iter()
            .map(|(item, end)| resolved_entry_size(item, end))
            .sum();
        let formulas = database
            .schema
            .columns
            .iter()
            .any(|column| column.kind == "formula")
            .then(|| RowFormulaCache::new(RowFormulaPlan::new(&database.schema)));
        Ok(TableSnapshot {
            database,
            rows,
            extra_keys,
            cache: Default::default(),
            resolved,
            row_heap_bytes,
            resolved_heap_bytes,
            formulas,
            formula_stamp: None,
        })
    }
}
enum CompiledFilter<'a> {
    All(Vec<CompiledFilter<'a>>),
    Any(Vec<CompiledFilter<'a>>),
    Not(Box<CompiledFilter<'a>>),
    Parent(&'a str, Option<&'a str>),
    Subitems(&'a str, &'a Json),
    DateRange(usize, &'a Column, super::column_types::DateRange),
    Condition(
        usize,
        &'a Column,
        &'static dyn ColumnType,
        &'a str,
        &'a Json,
    ),
}

impl CompiledFilter<'_> {
    fn matches(&self, row: &CompactRow, formulas: Option<&RowFormulaCache>, subitems: &HashMap<&str, Json>) -> bool {
        match self {
            Self::All(fs) => fs.iter().all(|f| f.matches(row, formulas, subitems)),
            Self::Any(fs) => fs.iter().any(|f| f.matches(row, formulas, subitems)),
            Self::Not(f) => !f.matches(row, formulas, subitems),
            Self::Parent(op, value) => match *op {
                "empty" => row.parent_id.is_none(),
                "notEmpty" => row.parent_id.is_some(),
                "is" => row.parent_id.as_deref() == *value,
                "isNot" => row.parent_id.as_deref() != *value,
                _ => unreachable!("parent operator was validated"),
            },
            Self::Subitems(op, value) => column_type("relation").unwrap().matches(
                subitems.get(row.id.as_str()).unwrap_or(&Json::Null), op, value, &Json::Null,
            ),
            Self::DateRange(index, column, range) => range.matches(&projected_value(row, *index, column, formulas)),
            Self::Condition(i, c, t, op, v) => {
                t.matches(&projected_value(row, *i, c, formulas), op, v, &c.config)
            }
        }
    }
}
impl TableSnapshot {
    #[cfg(test)]
    pub(super) fn has_cached_formula_row(&self, id: &str, column: usize) -> bool {
        self.formulas
            .as_ref()
            .is_some_and(|cache| cache.value(id, column).is_some())
    }
    pub fn has_formulas(&self) -> bool {
        self.formulas.is_some()
    }
    pub fn formulas_current(&self, generation: u64) -> bool {
        self.formulas.is_none() || self.formula_stamp == Some((generation, crate::formula::today()))
    }
    /// Relation titles are required for searching or sorting relation columns.
    pub fn view_uses_relation_titles(&self, spec: &ViewSpec) -> bool {
        let columns = &self.database.schema.columns;
        spec.sorts.iter().any(|sort| matches!(sort.column.as_str(), "$parent" | "$subitems"))
            || (columns.iter().any(|column| column.kind == "relation")
            && (!spec.search.trim().is_empty()
                || spec.sorts.iter().any(|sort| {
                    columns
                        .iter()
                        .any(|column| column.kind == "relation" && column.id == sort.column)
                })))
    }
    /// Whether this view needs lookup values across the full row set to evaluate it.
    pub fn view_uses_lookups(&self, spec: &ViewSpec) -> bool {
        fn filter_uses(filter: &ViewFilter, ids: &HashSet<&str>) -> bool {
            match filter {
                ViewFilter::All { filters } | ViewFilter::Any { filters } => {
                    filters.iter().any(|f| filter_uses(f, ids))
                }
                ViewFilter::Not { filter } => filter_uses(filter, ids),
                ViewFilter::Condition { column, .. } => ids.contains(column.as_str()),
            }
        }
        let ids: HashSet<_> = self
            .database
            .schema
            .columns
            .iter()
            .filter(|column| subject_derived(&column.kind) || column.kind == "rollup")
            .map(|column| column.id.as_str())
            .collect();
        !ids.is_empty()
            && (!spec.search.trim().is_empty()
                || spec
                    .filter
                    .as_ref()
                    .is_some_and(|filter| filter_uses(filter, &ids))
                || spec
                    .group
                    .as_ref()
                    .is_some_and(|column| ids.contains(column.as_str()))
                || spec
                    .sorts
                    .iter()
                    .any(|sort| ids.contains(sort.column.as_str())))
    }
    /// Whether evaluating the view itself needs formula values for every row.
    pub fn view_uses_formulas(&self, spec: &ViewSpec) -> bool {
        fn filter_uses(filter: &ViewFilter, ids: &HashSet<&str>) -> bool {
            match filter {
                ViewFilter::All { filters } | ViewFilter::Any { filters } => {
                    filters.iter().any(|f| filter_uses(f, ids))
                }
                ViewFilter::Not { filter } => filter_uses(filter, ids),
                ViewFilter::Condition { column, .. } => ids.contains(column.as_str()),
            }
        }
        let ids: HashSet<_> = self
            .database
            .schema
            .columns
            .iter()
            .filter(|column| column.kind == "formula")
            .map(|column| column.id.as_str())
            .collect();
        !ids.is_empty()
            && (!spec.search.trim().is_empty()
                || spec
                    .filter
                    .as_ref()
                    .is_some_and(|filter| filter_uses(filter, &ids))
                || spec
                    .group
                    .as_ref()
                    .is_some_and(|column| ids.contains(column.as_str()))
                || spec
                    .sorts
                    .iter()
                    .any(|sort| ids.contains(sort.column.as_str())))
    }
    /// Calculate only the rows required by this view or its requested window.
    /// The resolver fills lookup columns and returns one subject-field map per row.
    pub fn window_with_formulas(
        &mut self,
        spec: &ViewSpec,
        offset: usize,
        limit: usize,
        generation: u64,
        mut resolve: impl FnMut(&Schema, &mut [SnapshotRow]) -> Result<Vec<SubjectFormulaFields>>,
    ) -> Result<ViewWindow> {
        if self.formulas.is_none() {
            return self.window_raw(spec, offset, limit);
        }
        let day = crate::formula::today();
        if self.formula_stamp != Some((generation, day)) {
            self.cache.retain(|(_, index)| !index.formula_dependent);
            self.formula_stamp = Some((generation, day));
        }
        let positions = if self.view_uses_formulas(spec) {
            (0..self.rows.len()).collect::<Vec<_>>()
        } else {
            self.window_raw(spec, offset, limit)?;
            self.cache
                .front()
                .unwrap()
                .1
                .positions
                .iter()
                .skip(offset)
                .take(limit)
                .copied()
                .collect()
        };
        for chunk in positions.chunks(256) {
            let mut rows = chunk
                .iter()
                .filter(|i| {
                    let row = &self.rows[**i];
                    !self.formulas.as_ref().unwrap().contains_revision(
                        &row.id,
                        row.revision,
                        generation,
                        day,
                    )
                })
                .map(|i| self.rows[*i].to_public(&self.database.schema))
                .collect::<Vec<_>>();
            if rows.is_empty() {
                continue;
            }
            let subjects = resolve(&self.database.schema, &mut rows)?;
            if subjects.len() != rows.len() {
                return Err("Formula subject results do not match rows".into());
            }
            let formulas = self.formulas.as_mut().unwrap();
            for (row, subject) in rows.iter().zip(subjects) {
                formulas.values(row, &subject, generation, day);
            }
        }
        self.window_raw(spec, offset, limit)
    }
    /// Evaluate with temporary lookup values, restoring the original cells even on error.
    pub fn window_with_lookups(
        &mut self,
        spec: &ViewSpec,
        offset: usize,
        limit: usize,
        hydrate: impl FnMut(&Schema, &mut [SnapshotRow]) -> Result<()>,
    ) -> Result<ViewWindow> {
        self.window_with_hydration(hydrate, |snapshot| snapshot.window(spec, offset, limit))
    }

    /// Hydrate lookup inputs for a view and resolve formula subjects in batches.
    pub fn window_with_lookups_and_formulas(
        &mut self,
        spec: &ViewSpec,
        offset: usize,
        limit: usize,
        generation: u64,
        hydrate: impl FnMut(&Schema, &mut [SnapshotRow]) -> Result<()>,
        resolve: impl FnMut(&Schema, &mut [SnapshotRow]) -> Result<Vec<SubjectFormulaFields>>,
    ) -> Result<ViewWindow> {
        self.window_with_hydration(hydrate, |snapshot| {
            snapshot.window_with_formulas(spec, offset, limit, generation, resolve)
        })
    }

    fn window_with_hydration(
        &mut self,
        mut hydrate: impl FnMut(&Schema, &mut [SnapshotRow]) -> Result<()>,
        evaluate: impl FnOnce(&mut Self) -> Result<ViewWindow>,
    ) -> Result<ViewWindow> {
        let schema = &self.database.schema;
        let indices = schema
            .columns
            .iter()
            .enumerate()
            .filter_map(|(i, c)| (subject_derived(&c.kind) || c.kind == "rollup").then_some(i))
            .collect::<Vec<_>>();
        let mut saved = Vec::with_capacity(self.rows.len() * indices.len());
        let mut result = Ok(());
        for rows in &mut self.rows.chunks {
            let mut public = rows
                .iter()
                .map(|row| row.to_public(schema))
                .collect::<Vec<_>>();
            if let Err(error) = hydrate(schema, &mut public) {
                result = Err(error);
                break;
            }
            for (row, mut public) in rows.iter_mut().zip(public) {
                self.row_heap_bytes -= row.heap_size();
                for &i in &indices {
                    let value = public
                        .cells
                        .remove(&schema.columns[i].id)
                        .map(StoredCell::Value)
                        .unwrap_or(StoredCell::Missing);
                    saved.push(std::mem::replace(&mut row.cells[i], value));
                }
                self.row_heap_bytes += row.heap_size();
            }
        }
        let result = result.and_then(|()| evaluate(self));
        for (row, cells) in self
            .rows
            .iter_mut()
            .zip(saved.chunks_mut(indices.len().max(1)))
        {
            self.row_heap_bytes -= row.heap_size();
            for (&i, old) in indices.iter().zip(cells) {
                row.cells[i] = std::mem::replace(old, StoredCell::Missing);
            }
            self.row_heap_bytes += row.heap_size();
        }
        result
    }
    /// Discard only indexes that depend on external data.
    pub fn invalidate_resolved_views(&mut self) {
        self.cache.retain(|(_, index)| !index.resolved_dependent);
    }
    /// The keyset cursor used to resume the ordered scan.
    pub fn last_cursor(&self) -> Option<(String, String)> {
        self.rows
            .last()
            .map(|row| (row.rank.clone(), row.id.clone()))
    }
    /// Append a page read at the same database revision.
    pub fn append_chunk(&mut self, chunk: SnapshotChunk) -> Result<usize> {
        if chunk.revision != self.database.revision {
            return Err("Database changed while loading snapshot".into());
        }
        if let (Some(last), Some(first)) = (self.rows.last(), chunk.rows.first()) {
            if (&last.rank, &last.id) >= (&first.rank, &first.id) {
                return Err("Snapshot chunks are out of order".into());
            }
        }
        let count = chunk.rows.len();
        for row in chunk.rows {
            let row = CompactRow::from_public(row, &self.database.schema, &mut self.extra_keys);
            self.row_heap_bytes += row.heap_size();
            self.rows.push(row);
        }
        self.cache.clear();
        Ok(count)
    }
    /// Estimated resident bytes, including cached view indexes. Updated without scanning rows.
    pub fn estimated_size(&self) -> usize {
        use std::mem::size_of;
        size_of::<Self>()
            + self.rows.heap_size()
            + self.row_heap_bytes
            + self.extra_keys.capacity() * (size_of::<(String, std::sync::Arc<str>)>() + 1)
            + self
                .extra_keys
                .iter()
                .map(|(key, shared)| key.capacity() + shared.len() + 2 * size_of::<usize>())
                .sum::<usize>()
            + self.resolved_heap_bytes
            + self
                .formulas
                .as_ref()
                .map_or(0, RowFormulaCache::estimated_size)
            + self
                .cache
                .iter()
                .map(|(key, index)| {
                    key.capacity()
                        + index.positions.capacity() * size_of::<usize>()
                        + index.tree_metadata.capacity() * size_of::<(u32, u32, bool)>()
                        + index.groups.capacity() * size_of::<ViewGroup>()
                        + index
                            .groups
                            .iter()
                            .map(|group| group.key.capacity() + json_heap_size(&group.value))
                            .sum::<usize>()
                })
                .sum::<usize>()
            + serde_json::to_vec(&self.database).map_or(0, |schema| schema.len() * 2)
    }
    fn put_resolved(&mut self, item: ItemRef, end: crate::LinkEnd) {
        if let Some((old_item, old)) = self.resolved.remove_entry(&item) {
            self.resolved_heap_bytes -= resolved_entry_size(&old_item, &old);
        }
        self.resolved_heap_bytes += resolved_entry_size(&item, &end);
        self.resolved.insert(item, end);
    }
    /// Distinct refs needed to search relation titles throughout this snapshot.
    pub fn refs(&self) -> Vec<ItemRef> {
        self.refs_range(0, self.rows.len(), false)
    }
    /// Reference identities in a bounded range of snapshot rows.
    pub fn refs_range(&self, offset: usize, limit: usize, include_tree: bool) -> Vec<ItemRef> {
        let columns = self
            .database
            .schema
            .columns
            .iter()
            .enumerate()
            .filter(|(_, c)| c.kind == "relation")
            .collect::<Vec<_>>();
        let mut refs = HashSet::new();
        for row in self.rows.iter().skip(offset).take(limit) {
            refs.extend(row.subject.iter().cloned());
            if include_tree && row.parent_id.is_some() {
                refs.insert(ItemRef::new("record", &self.database.id, Some(&format!("row:{}", row.id))));
                refs.insert(ItemRef::new("record", &self.database.id, Some(&format!("row:{}", row.parent_id.as_deref().unwrap()))));
            }
            for (index, column) in &columns {
                if let Some(values) = row.value(*index, column).as_array() {
                    refs.extend(
                        values.iter().filter_map(|value| {
                            serde_json::from_value::<ItemRef>(value.clone()).ok()
                        }),
                    );
                }
            }
        }
        refs.into_iter().collect()
    }
    /// Update titles and existence together; search indexes depend on these values.
    pub fn update_resolved_refs(
        &mut self,
        refs: &[ItemRef],
        ends: Vec<crate::LinkEnd>,
    ) -> Result<()> {
        self.install_resolved_refs(refs, ends, true)
    }
    /// Load temporary titles for an index evaluation, invalidating dependent indexes
    /// only when the source generation changed.
    pub fn install_resolved_refs(
        &mut self,
        refs: &[ItemRef],
        ends: Vec<crate::LinkEnd>,
        invalidate: bool,
    ) -> Result<()> {
        if refs.len() != ends.len()
            || refs.iter().zip(&ends).any(|(item, end)| {
                item.kind != end.kind || item.id != end.id || item.anchor != end.anchor
            })
        {
            return Err("Resolved refs do not match request".into());
        }
        self.resolved = Default::default();
        self.resolved_heap_bytes = 0;
        for (item, end) in refs.iter().cloned().zip(ends) {
            self.put_resolved(item, end);
        }
        if invalidate {
            self.invalidate_resolved_views();
        }
        Ok(())
    }
    /// Resolved titles are temporary evaluation data, never snapshot residency.
    pub fn clear_resolved_refs(&mut self) {
        self.resolved = Default::default();
        self.resolved_heap_bytes = 0;
    }
    pub fn has_cached_view(&self, spec: &ViewSpec) -> Result<bool> {
        let key = view_cache_key(spec)?;
        Ok(self.cache.iter().any(|(candidate, _)| candidate == &key))
    }
    /// Position in a previously evaluated view; the outer option is absent if it was evicted.
    pub fn cached_row_position(
        &self,
        spec: &ViewSpec,
        row_id: &str,
    ) -> Result<Option<Option<usize>>> {
        let key = view_cache_key(spec)?;
        Ok(self
            .cache
            .iter()
            .find(|(candidate, _)| candidate == &key)
            .map(|(_, index)| {
                index
                    .positions
                    .iter()
                    .position(|position| self.rows[*position].id == row_id)
            }))
    }
    /// Identities in a previously evaluated view, without materializing row cells.
    pub fn cached_row_ids(
        &self,
        spec: &ViewSpec,
        offset: usize,
        limit: usize,
    ) -> Result<Option<Vec<String>>> {
        let key = view_cache_key(spec)?;
        Ok(self
            .cache
            .iter()
            .find(|(candidate, _)| candidate == &key)
            .map(|(_, index)| {
                index
                    .positions
                    .iter()
                    .skip(offset)
                    .take(limit)
                    .map(|position| self.rows[*position].id.clone())
                    .collect()
            }))
    }
    #[cfg(test)]
    pub(super) fn cache_len_for_test(&self) -> usize {
        self.cache.len()
    }
    pub fn len(&self) -> usize {
        self.rows.len()
    }
    pub fn is_empty(&self) -> bool {
        self.rows.is_empty()
    }
    fn column(&self, id: &str) -> Result<&Column> {
        self.database
            .schema
            .columns
            .iter()
            .find(|c| c.id == id)
            .ok_or_else(|| format!("Unknown column: {id}"))
    }
    fn column_index(&self, id: &str) -> Result<usize> {
        self.database
            .schema
            .columns
            .iter()
            .position(|c| c.id == id)
            .ok_or_else(|| format!("Unknown column: {id}"))
    }
    fn compile_filter<'a>(
        &'a self,
        filter: &'a ViewFilter,
        types: &HashMap<String, &'static str>,
        offset: i32,
    ) -> Result<CompiledFilter<'a>> {
        Ok(match filter {
            ViewFilter::All { filters } => CompiledFilter::All(
                filters
                    .iter()
                    .map(|f| self.compile_filter(f, types, offset))
                    .collect::<Result<_>>()?,
            ),
            ViewFilter::Any { filters } => CompiledFilter::Any(
                filters
                    .iter()
                    .map(|f| self.compile_filter(f, types, offset))
                    .collect::<Result<_>>()?,
            ),
            ViewFilter::Not { filter } => {
                CompiledFilter::Not(Box::new(self.compile_filter(filter, types, offset)?))
            }
            ViewFilter::Condition { column, op, value } => {
                if column == "$parent" {
                    let parent = match op.as_str() {
                        "empty" | "notEmpty" => None,
                        "is" | "isNot" => Some(value.as_str().ok_or("Invalid filter")?),
                        _ => return Err("Invalid filter".into()),
                    };
                    return Ok(CompiledFilter::Parent(op, parent));
                }
                if column == "$subitems" {
                    let ty = column_type("relation").unwrap();
                    if !ty.operators().contains(&op.as_str()) || !ty.valid_filter(op, value, &Json::Null) {
                        return Err("Invalid filter".into());
                    }
                    return Ok(CompiledFilter::Subitems(op, value));
                }
                let col = self.column(column)?;
                let ty = self.effective_type(col, types);
                if !ty.operators().contains(&op.as_str())
                    || !ty.valid_filter(op, value, &col.config)
                {
                    return Err("Invalid filter".into());
                }
                if matches!(op.as_str(), "onOrAfter" | "onOrBefore" | "between" | "relative") {
                    let range = super::column_types::DateRange::new(op, value, offset).ok_or("Invalid date range")?;
                    return Ok(CompiledFilter::DateRange(self.column_index(column)?, col, range));
                }
                CompiledFilter::Condition(self.column_index(column)?, col, ty, op, value)
            }
        })
    }
    fn effective_type(
        &self,
        column: &Column,
        types: &HashMap<String, &'static str>,
    ) -> &'static dyn ColumnType {
        let kind = if column.kind == "formula" {
            match types.get(&column.id).copied() {
                Some("boolean") => "checkbox",
                Some("number") => "number",
                Some("date") => "date",
                Some("text") => "text",
                _ => "formula",
            }
        } else {
            &column.kind
        };
        column_type(kind).unwrap()
    }
    fn index(&self, spec: &ViewSpec) -> Result<ViewIndex> {
        fn uses_subitems(filter: &ViewFilter) -> bool {
            match filter {
                ViewFilter::All { filters } | ViewFilter::Any { filters } => filters.iter().any(uses_subitems),
                ViewFilter::Not { filter } => uses_subitems(filter),
                ViewFilter::Condition { column, .. } => column == "$subitems",
            }
        }
        let types = RowFormulaPlan::result_types(&self.database.schema);
        let offset = spec.utc_offset_minutes.unwrap_or(0);
        if !(-1439..=1439).contains(&offset) { return Err("Invalid UTC offset".into()); }
        let filter = spec
            .filter
            .as_ref()
            .map(|f| self.compile_filter(f, &types, offset))
            .transpose()?;
        let sorts = spec
            .sorts
            .iter()
            .map(|s| {
                if matches!(s.column.as_str(), "$parent" | "$subitems") {
                    return Ok((s, None));
                }
                let c = self.column(&s.column)?;
                Ok((s, Some((
                    self.column_index(&s.column)?,
                    c,
                    self.effective_type(c, &types),
                ))))
            })
            .collect::<Result<Vec<_>>>()?;
        let parent_column = Column { id:"$parent".into(), name:"Parent".into(), kind:"relation".into(), config:Json::Null };
        let subitems_column = Column { id:"$subitems".into(), name:"Sub-items".into(), kind:"relation".into(), config:Json::Null };
        let group = spec
            .group
            .as_ref()
            .map(|id| -> Result<_> {
                if id == "$parent" { return Ok((usize::MAX, &parent_column, column_type("relation").unwrap())); }
                if id == "$subitems" { return Ok((usize::MAX, &subitems_column, column_type("relation").unwrap())); }
                let c = self.column(id)?;
                Ok((self.column_index(id)?, c, self.effective_type(c, &types)))
            })
            .transpose()?;
        let search = spec.search.trim().to_lowercase();
        let search_cols = self
            .database
            .schema
            .columns
            .iter()
            .enumerate()
            .map(|(i, c)| (i, c, self.effective_type(c, &types)))
            .collect::<Vec<_>>();
        let mut subitems = HashMap::new();
        if spec.filter.as_ref().is_some_and(uses_subitems)
            || spec.sorts.iter().any(|sort| sort.column == "$subitems")
            || spec.group.as_deref() == Some("$subitems") {
            for row in self.rows.iter() {
                if let Some(parent) = row.parent_id.as_deref() {
                    let value = subitems.entry(parent).or_insert_with(|| Json::Array(Vec::new()));
                    value.as_array_mut().unwrap().push(serde_json::json!({
                        "kind": "record", "id": self.database.id, "anchor": format!("row:{}", row.id)
                    }));
                }
            }
        }
        let matches: Vec<bool> = self
            .rows
            .iter()
            .map(|row| {
                filter.as_ref().is_none_or(|f| f.matches(row, self.formulas.as_ref(), &subitems))
                    && (search.is_empty() || search_cols.iter().any(|(i, c, t)| {
                        t.search_text(&projected_value(row, *i, c, self.formulas.as_ref()), &c.config, &self.resolved)
                            .to_lowercase().contains(&search)
                    }))
            })
            .collect();
        let mut entries = self
            .rows
            .iter()
            .enumerate()
            .filter(|(i, _)| spec.nested || matches[*i])
            .map(|(i, row)| {
                let group_key = group.map(|(i, c, t)| group_sort(c, t,
                    &grouped_value(row, i, c, self.formulas.as_ref(), &subitems, &self.database.id),
                    c.kind == "date" || types.get(&c.id) == Some(&"date"), offset));
                let keys = sorts
                    .iter()
                    .map(|(sort, stored)| {
                        if let Some((i, c, t)) = stored {
                            let value = projected_value(row, *i, c, self.formulas.as_ref());
                            if c.kind == "relation" && value.as_array().is_some_and(|items| !items.is_empty()) {
                                SortKey::Text(t.search_text(&value, &c.config, &self.resolved).to_lowercase())
                            } else {
                                t.sort_key(&value, &c.config)
                            }
                        } else {
                            let refs: Vec<ItemRef> = if sort.column == "$parent" {
                                row.parent_id.as_deref().map(|parent| ItemRef::new("record", &self.database.id, Some(&format!("row:{parent}")))).into_iter().collect()
                            } else {
                                subitems.get(row.id.as_str()).and_then(Json::as_array).into_iter().flatten()
                                    .filter_map(|item| serde_json::from_value(item.clone()).ok()).collect()
                            };
                            if refs.is_empty() { SortKey::Null } else {
                                let text = refs.iter().map(|item| {
                                    self.resolved.get(item).map(|end| format!("{} {}", end.title, end.anchor_label.as_deref().unwrap_or("")))
                                        .unwrap_or_else(|| item.anchor.clone().unwrap_or_else(|| item.id.clone()))
                                }).collect::<Vec<_>>().join(" ").to_lowercase();
                                SortKey::Text(text)
                            }
                        }
                    })
                    .collect::<Vec<_>>();
                (i, group_key, keys)
            })
            .collect::<Vec<_>>();
        if group.is_some() || !sorts.is_empty() {
            entries.sort_by(|a, b| {
                if let (false, Some(x), Some(y)) = (spec.nested, &a.1, &b.1) {
                    let order = x.compare(y);
                    if order != Ordering::Equal {
                        return order;
                    }
                }
                for (i, (sort, _)) in sorts.iter().enumerate() {
                    let x = &a.2[i];
                    let y = &b.2[i];
                    let order = x.compare(y);
                    if order != Ordering::Equal {
                        return if sort.descending
                            && !matches!(x, SortKey::Null)
                            && !matches!(y, SortKey::Null)
                        {
                            order.reverse()
                        } else {
                            order
                        };
                    }
                }
                let a = &self.rows[a.0];
                let b = &self.rows[b.0];
                a.rank.cmp(&b.rank).then_with(|| a.id.cmp(&b.id))
            });
        }
        if spec.nested {
            let by_id: HashMap<&str, usize> = self.rows.iter().enumerate()
                .map(|(i, row)| (row.id.as_str(), i)).collect();
            let parents: Vec<_> = self.rows.iter().map(|row| {
                row.parent_id.as_deref().and_then(|id| by_id.get(id).copied())
            }).collect();
            let collapsed: HashSet<&str> = spec.collapsed_rows.iter().map(String::as_str).collect();
            let collapsed: Vec<_> = self.rows.iter().map(|row| collapsed.contains(row.id.as_str())).collect();
            let order: Vec<_> = entries.iter().map(|entry| entry.0).collect();
            let tree = super::tree_index(&order, &parents, &matches, &collapsed);
            let mut positions = Vec::with_capacity(tree.len());
            let mut metadata = Vec::with_capacity(tree.len());
            let mut groups: Vec<ViewGroup> = Vec::new();
            if let Some((column_index, col, ty)) = group {
                let mut sections = Vec::new();
                let mut start = 0;
                while start < tree.len() {
                    let mut end = start + 1;
                    while end < tree.len() && tree[end].depth != 0 { end += 1; }
                    let row = &self.rows[tree[start].position];
                    let key = group_sort(col, ty, &grouped_value(row, column_index, col, self.formulas.as_ref(), &subitems, &self.database.id),
                        col.kind == "date" || types.get(&col.id) == Some(&"date"), offset);
                    sections.push((start, end, key));
                    start = end;
                }
                sections.sort_by(|a, b| a.2.compare(&b.2));
                let mut previous: Option<&SortKey> = None;
                for (start, end, key) in &sections {
                    if previous.is_some_and(|p| p.compare(key) == Ordering::Equal) {
                        groups.last_mut().unwrap().count += end - start;
                    } else {
                        let row = &self.rows[tree[*start].position];
                        let (_, value, key) = group_projection(col, ty, &grouped_value(row, column_index, col, self.formulas.as_ref(), &subitems, &self.database.id),
                            col.kind == "date" || types.get(&col.id) == Some(&"date"), offset);
                        groups.push(ViewGroup {
                            key, value,
                            count: end - start,
                            offset: positions.len(),
                        });
                    }
                    for row in &tree[*start..*end] {
                        positions.push(row.position);
                        metadata.push((row.depth as u32, row.child_count as u32, row.context));
                    }
                    previous = Some(key);
                }
            } else {
                for row in tree {
                    positions.push(row.position);
                    metadata.push((row.depth as u32, row.child_count as u32, row.context));
                }
            }
            return Ok(ViewIndex {
                positions, tree_metadata: metadata, groups,
                resolved_dependent: self.view_uses_relation_titles(spec) || self.view_uses_lookups(spec),
                formula_dependent: self.view_uses_formulas(spec),
            });
        }
        let mut groups: Vec<ViewGroup> = Vec::new();
        if let Some((column_index, col, ty)) = group {
            let mut previous: Option<&SortKey> = None;
            for (position, (i, key, _)) in entries.iter().enumerate() {
                let key = key.as_ref().unwrap();
                if previous.is_some_and(|p| p.compare(key) == Ordering::Equal) {
                    groups.last_mut().unwrap().count += 1;
                } else {
                    let (_, value, group_key) = group_projection(col, ty,
                        &grouped_value(&self.rows[*i], column_index, col, self.formulas.as_ref(), &subitems, &self.database.id),
                        col.kind == "date" || types.get(&col.id) == Some(&"date"), offset);
                    groups.push(ViewGroup {
                        key: group_key,
                        value,
                        count: 1,
                        offset: position,
                    });
                }
                previous = Some(key);
            }
        }
        Ok(ViewIndex {
            positions: entries.into_iter().map(|e| e.0).collect(),
            tree_metadata: Vec::new(),
            groups,
            resolved_dependent: self.view_uses_relation_titles(spec)
                || self.view_uses_lookups(spec),
            formula_dependent: self.view_uses_formulas(spec),
        })
    }
    /// A window is independent of the representation of the cached view index.
    pub fn window(&mut self, spec: &ViewSpec, offset: usize, limit: usize) -> Result<ViewWindow> {
        if self.formulas.is_some() {
            return Err("Formula windows need a subject resolver".into());
        }
        self.window_raw(spec, offset, limit)
    }
    fn window_raw(&mut self, spec: &ViewSpec, offset: usize, limit: usize) -> Result<ViewWindow> {
        check_blind_filter(&self.database.schema, spec)?;
        let key = view_cache_key(spec)?;
        if let Some(pos) = self.cache.iter().position(|(k, _)| k == &key) {
            let entry = self.cache.remove(pos).unwrap();
            self.cache.push_front(entry);
        } else {
            let index = self.index(spec)?;
            self.cache.push_front((key, index));
            if self.cache.len() > 8 {
                self.cache.pop_back();
            }
        }
        let index = &self.cache.front().unwrap().1;
        let total = index.positions.len();
        let rows: Vec<SnapshotRow> = index
            .positions
            .iter()
            .enumerate()
            .skip(offset)
            .take(limit)
            .map(|(position, i)| {
                let row = &self.rows[*i];
                let mut public = row.to_public_with_projection(&self.database.schema, spec.bounded_relations.then_some(spec));
                if let Some(&(depth, child_count, context)) = index.tree_metadata.get(position) {
                    public.depth = depth as usize;
                    public.child_count = child_count as usize;
                    public.context = context;
                }
                if let Some(viewer) = &spec.viewer {
                    super::mask_person_cells(&self.database.schema, &mut public.cells, viewer);
                }
                if let Some(formulas) = &self.formulas {
                    for (index, column) in self
                        .database
                        .schema
                        .columns
                        .iter()
                        .enumerate()
                        .filter(|(_, c)| c.kind == "formula")
                    {
                        public.cells.remove(&column.id);
                        if let Some(value) = formulas.value(&row.id, index) {
                            public.cells.insert(column.id.clone(), value.clone());
                        }
                    }
                }
                public
            })
            .collect();
        let refs: Vec<ItemRef> = rows
            .iter()
            .flat_map(|row| super::relations::refs_in_row(row, &self.database.schema))
            .collect::<HashSet<_>>()
            .into_iter()
            .collect();
        let resolved_refs = refs
            .iter()
            .filter_map(|item| self.resolved.get(item).cloned())
            .collect();
        Ok(ViewWindow {
            revision: self.database.revision,
            rows,
            groups: index.groups.clone(),
            total,
            resolved_refs,
        })
    }
    /// Writes a cell before changing the snapshot, so a failed write cannot corrupt it.
    pub fn set_cell(
        &mut self,
        store: &Store,
        row_id: &str,
        column: &str,
        value: Json,
    ) -> Result<()> {
        let col = self.column(column)?;
        if !column_type(&col.kind).unwrap().editable()
            || !column_type(&col.kind).unwrap().valid(&value, &col.config)
        {
            return Err("Invalid cell value".into());
        }
        let pos = self
            .rows
            .iter()
            .position(|r| r.id == row_id)
            .ok_or("Unknown database row")?;
        let db = store.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let revision: i64 = tx
            .query_row(
                "SELECT revision FROM db_databases WHERE id=?",
                [&self.database.id],
                |r| r.get(0),
            )
            .map_err(e)?;
        if revision != self.database.revision {
            return Err("Database snapshot is stale".into());
        }
        let current = tx
            .query_row(
                &format!("SELECT {ROW} FROM db_rows WHERE database_id=?1 AND id=?2"),
                params![self.database.id, row_id],
                row,
            )
            .map_err(e)?;
        if current.revision != self.rows[pos].revision {
            return Err("Database snapshot is stale".into());
        }
        let mut cells = current.cells;
        retain_cells(&mut cells, &self.database.schema);
        cells.insert(
            column.into(),
            column_type(&col.kind).unwrap().normalize(&value),
        );
        let now = now_ms();
        super::relations::sync_row(
            &tx,
            &self.database.id,
            row_id,
            &self.database.schema,
            current.subject.as_ref(),
            &cells,
        )?;
        tx.execute("UPDATE db_rows SET cells=?3,revision=revision+1,updated_at=?4 WHERE database_id=?1 AND id=?2",params![self.database.id,row_id,Json::Object(cells.clone()).to_string(),now]).map_err(e)?;
        super::tasks::sync(&tx, &self.database.id, Some(&[row_id.to_string()]))?;
        tx.execute(
            "UPDATE db_databases SET revision=revision+1,updated_at=?2 WHERE id=?1",
            params![self.database.id, now],
        )
        .map_err(e)?;
        let mut edited = self.rows[pos].to_public(&self.database.schema);
        for (id, value) in &cells {
            edited.cells.insert(id.clone(), value.clone());
        }
        let mut refs = super::relations::refs_in_row(&edited, &self.database.schema);
        refs.extend(
            self.resolved
                .keys()
                .filter(|item| {
                    item.kind == "record"
                        && item.id == self.database.id
                        && item.anchor.as_deref() == Some(&format!("row:{row_id}"))
                })
                .cloned(),
        );
        let resolved = crate::links::resolve_item_refs_in(&tx, &refs)?;
        tx.commit().map_err(e)?;
        let mut row = self.rows[pos].to_public(&self.database.schema);
        for col in self
            .database
            .schema
            .columns
            .iter()
            .filter(|c| subject_derived(&c.kind))
        {
            if let Some(value) = row.cells.get(&col.id) {
                cells.insert(col.id.clone(), value.clone());
            }
        }
        row.cells = cells;
        row.revision += 1;
        row.updated_at = now;
        for (item, resolved) in refs.into_iter().zip(resolved) {
            self.put_resolved(item, resolved);
        }
        self.row_heap_bytes -= self.rows[pos].heap_size();
        self.rows[pos] = CompactRow::from_public(row, &self.database.schema, &mut self.extra_keys);
        self.row_heap_bytes += self.rows[pos].heap_size();
        self.database.revision += 1;
        self.database.updated_at = now;
        self.cache.clear();
        Ok(())
    }
    /// Adds a free row and inserts it into the snapshot's manual order.
    pub fn add_row(
        &mut self,
        store: &Store,
        rank: &str,
        cells: &Map<String, Json>,
        body: &str,
    ) -> Result<SnapshotRow> {
        self.add_bound_row(store, rank, None, cells, body)
    }
    /// Adds a row bound to a subject, or a free row when no subject is supplied.
    pub fn add_bound_row(
        &mut self,
        store: &Store,
        rank: &str,
        subject: Option<&ItemRef>,
        cells: &Map<String, Json>,
        body: &str,
    ) -> Result<SnapshotRow> {
        if subject.is_some_and(|s| s.kind.is_empty() || s.id.is_empty() || s.anchor.is_some()) {
            return Err("Invalid subject".into());
        }
        rank_between(Some(rank), None)?;
        for (id, value) in cells {
            let col = self.column(id)?;
            if !column_type(&col.kind).unwrap().editable()
                || !column_type(&col.kind).unwrap().valid(value, &col.config)
            {
                return Err("Invalid cell value".into());
            }
        }
        let cells: Map<String, Json> = cells
            .iter()
            .map(|(id, value)| {
                let col = self.column(id).unwrap();
                (id.clone(), column_type(&col.kind).unwrap().normalize(value))
            })
            .collect();
        let db = store.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let revision: i64 = tx
            .query_row(
                "SELECT revision FROM db_databases WHERE id=?",
                [&self.database.id],
                |r| r.get(0),
            )
            .map_err(e)?;
        if revision != self.database.revision {
            return Err("Database snapshot is stale".into());
        }
        let id = new_id();
        let now = now_ms();
        tx.execute("INSERT INTO db_rows(id,database_id,rank,subject_kind,subject_id,cells,body,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?8)",params![id,self.database.id,rank,subject.map(|s|&s.kind),subject.map(|s|&s.id),Json::Object(cells.clone()).to_string(),body,now]).map_err(e)?;
        super::relations::sync_row(
            &tx,
            &self.database.id,
            &id,
            &self.database.schema,
            subject,
            &cells,
        )?;
        super::tasks::sync(&tx, &self.database.id, Some(std::slice::from_ref(&id)))?;
        tx.execute(
            "UPDATE db_databases SET revision=revision+1,updated_at=?2 WHERE id=?1",
            params![self.database.id, now],
        )
        .map_err(e)?;
        let mut row = SnapshotRow {
            id,
            parent_id: None,
            child_count: 0,
            child_done: 0,
            depth: 0,
            context: false,
            rank: rank.into(),
            subject: subject.cloned(),
            cells: cells.clone(),
            revision: 1,
            created_at: now,
            updated_at: now,
        };
        super::relations::fill_lookups(&tx, &self.database.schema, std::slice::from_mut(&mut row))?;
        let refs = super::relations::refs_in_row(&row, &self.database.schema);
        let resolved = crate::links::resolve_item_refs_in(&tx, &refs)?;
        tx.commit().map_err(e)?;
        for (item, resolved) in refs.into_iter().zip(resolved) {
            self.put_resolved(item, resolved);
        }
        let pos = self
            .rows
            .partition_point(|r| (&r.rank, &r.id) < (&row.rank, &row.id));
        let compact =
            CompactRow::from_public(row.clone(), &self.database.schema, &mut self.extra_keys);
        self.row_heap_bytes += compact.heap_size();
        self.rows.insert(pos, compact);
        self.database.revision += 1;
        self.database.updated_at = now;
        self.cache.clear();
        Ok(row)
    }
    /// Moves a row in manual order; sorted views remain sorted by their columns.
    pub fn move_row(&mut self, store: &Store, row_id: &str, rank: &str) -> Result<()> {
        rank_between(Some(rank), None)?;
        let pos = self
            .rows
            .iter()
            .position(|r| r.id == row_id)
            .ok_or("Unknown database row")?;
        let db = store.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let revision: i64 = tx
            .query_row(
                "SELECT revision FROM db_databases WHERE id=?",
                [&self.database.id],
                |r| r.get(0),
            )
            .map_err(e)?;
        if revision != self.database.revision {
            return Err("Database snapshot is stale".into());
        }
        let now = now_ms();
        tx.execute("UPDATE db_rows SET rank=?3,revision=revision+1,updated_at=?4 WHERE database_id=?1 AND id=?2",params![self.database.id,row_id,rank,now]).map_err(e)?;
        tx.execute(
            "UPDATE db_databases SET revision=revision+1,updated_at=?2 WHERE id=?1",
            params![self.database.id, now],
        )
        .map_err(e)?;
        tx.commit().map_err(e)?;
        let mut row = self.rows.remove(pos);
        self.row_heap_bytes -= row.heap_size();
        row.rank = rank.into();
        row.revision += 1;
        row.updated_at = now;
        let pos = self
            .rows
            .partition_point(|r| (&r.rank, &r.id) < (&row.rank, &row.id));
        self.row_heap_bytes += row.heap_size();
        self.rows.insert(pos, row);
        self.database.revision += 1;
        self.database.updated_at = now;
        self.cache.clear();
        Ok(())
    }
    /// Deletes a row through the library journal and removes it from the open snapshot.
    pub fn delete_row(&mut self, store: &Store, row_id: &str) -> Result<Option<JournalEntry>> {
        let pos = self
            .rows
            .iter()
            .position(|r| r.id == row_id)
            .ok_or("Unknown database row")?;
        let now = now_ms();
        let (_, entry) =
            store.journaled("database-row", "Delete database row", &[], |db, rec| {
                let revision: i64 = db
                    .query_row(
                        "SELECT revision FROM db_databases WHERE id=?",
                        [&self.database.id],
                        |r| r.get(0),
                    )
                    .map_err(e)?;
                if revision != self.database.revision {
                    return Err("Database snapshot is stale".into());
                }
                rec.watch(
                    db,
                    "db_rows",
                    "database_id=? AND id=?",
                    vec![self.database.id.clone().into(), row_id.to_string().into()],
                )?;
                rec.watch(db, "links", "(owner_kind='row' AND owner_id=?1) OR (to_kind='record' AND to_id=?2 AND to_anchor=?3)", vec![row_id.to_string().into(), self.database.id.clone().into(), format!("row:{row_id}").into()])?;
                super::relations::delete_row_links(db, &self.database.id, row_id)?;
                let n = db
                    .execute(
                        "DELETE FROM db_rows WHERE database_id=?1 AND id=?2",
                        params![self.database.id, row_id],
                    )
                    .map_err(e)?;
                if n == 0 {
                    return Err("Unknown database row".into());
                }
                db.execute(
                    "UPDATE db_databases SET revision=revision+1,updated_at=?2 WHERE id=?1",
                    params![self.database.id, now],
                )
                .map_err(e)?;
                Ok(())
            })?;
        self.row_heap_bytes -= self.rows[pos].heap_size();
        self.rows.remove(pos);
        if let Some(formulas) = &mut self.formulas {
            formulas.remove(row_id);
        }
        let anchor = format!("row:{row_id}");
        for (item, resolved) in &mut self.resolved {
            if item.kind == "record"
                && item.id == self.database.id
                && item.anchor.as_deref() == Some(&anchor)
            {
                resolved.exists = false;
                self.resolved_heap_bytes -= resolved_entry_size(item, resolved);
                resolved.anchor_label = Some("Missing row".into());
                self.resolved_heap_bytes += resolved_entry_size(item, resolved);
            }
        }
        self.database.revision += 1;
        self.database.updated_at = now;
        self.cache.clear();
        Ok(entry)
    }
}

impl ViewWindow {
    /// Ref identities in this window only, including bound-row subjects.
    pub fn refs(&self, schema: &Schema) -> Vec<ItemRef> {
        self.rows
            .iter()
            .flat_map(|row| super::relations::refs_in_row(row, schema))
            .chain(self.groups.iter().filter_map(|group| serde_json::from_value::<ItemRef>(group.value.clone()).ok()))
            .collect::<HashSet<_>>()
            .into_iter()
            .collect()
    }
}

#[cfg(test)]
mod compact_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn chunked_rows_keep_order_across_insert_and_remove() {
        let row = |id: usize| CompactRow {
            parent_id: None,
            id: id.to_string(),
            rank: String::new(),
            subject: None,
            cells: Vec::new(),
            extra: None,
            revision: 1,
            created_at: 0,
            updated_at: 0,
        };
        let mut rows = CompactRows::default();
        let mut expected = Vec::new();
        for i in 0..200 {
            rows.push(row(i));
            expected.push(i.to_string());
        }
        for (pos, id) in [(0, 200), (64, 201), (129, 202), (203, 203)] {
            rows.insert(pos, row(id));
            expected.insert(pos, id.to_string());
        }
        for pos in [64, 0, 128, 200] {
            assert_eq!(rows.remove(pos).id, expected.remove(pos));
        }
        assert_eq!(
            rows.iter().map(|row| &row.id).collect::<Vec<_>>(),
            expected.iter().collect::<Vec<_>>()
        );
        for (i, id) in expected.iter().enumerate() {
            assert_eq!(&rows[i].id, id);
        }
        assert_eq!(rows.len(), expected.len());
    }

    #[test]
    fn refreshing_relation_titles_keeps_cell_only_indexes() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let note = store.save_note(None, None, "Note", "", None).unwrap();
        let schema = Schema {
            columns: vec![
                Column {
                    id: "title".into(),
                    name: "Title".into(),
                    kind: "title".into(),
                    config: json!({}),
                },
                Column {
                    id: "link".into(),
                    name: "Link".into(),
                    kind: "relation".into(),
                    config: json!({}),
                },
            ],
            title_column: "title".into(),
            done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
            views: vec![],
        };
        store.create_database("db", &schema).unwrap();
        store
            .save_database_row(
                "db",
                Some("r"),
                "A",
                None,
                json!({"title":"Row", "link":[{"kind":"note","id":note.id}]})
                    .as_object()
                    .unwrap(),
                "",
            )
            .unwrap();
        let mut snapshot = store.database_snapshot_unresolved("db").unwrap();
        let plain = ViewSpec::default();
        let relation = ViewSpec {
            sorts: vec![ViewSort {
                column: "link".into(),
                descending: false,
            }],
            ..Default::default()
        };
        let refs = snapshot.refs();
        snapshot
            .update_resolved_refs(&refs, store.resolve_item_refs(&refs).unwrap())
            .unwrap();
        snapshot.window(&plain, 0, 1).unwrap();
        snapshot.window(&relation, 0, 1).unwrap();
        assert_eq!(snapshot.cache_len_for_test(), 2);
        snapshot
            .update_resolved_refs(&refs, store.resolve_item_refs(&refs).unwrap())
            .unwrap();
        assert_eq!(snapshot.cache_len_for_test(), 1);
        snapshot.window(&plain, 0, 1).unwrap();
        assert_eq!(snapshot.cache_len_for_test(), 1);
        snapshot.window(&relation, 0, 1).unwrap();
        assert_eq!(snapshot.cache_len_for_test(), 2);
    }

    #[test]
    fn deleted_column_keys_are_interned_across_loaded_chunks() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let mut schema = Schema {
            columns: vec![
                Column {
                    id: "title".into(),
                    name: "Title".into(),
                    kind: "title".into(),
                    config: json!({}),
                },
                Column {
                    id: "old".into(),
                    name: "Old".into(),
                    kind: "text".into(),
                    config: json!({}),
                },
            ],
            title_column: "title".into(),
            done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
            views: vec![],
        };
        store.create_database("db", &schema).unwrap();
        for (id, rank) in [("a", "A"), ("b", "B")] {
            store
                .save_database_row(
                    "db",
                    Some(id),
                    rank,
                    None,
                    json!({"title":id, "old":"preserved"}).as_object().unwrap(),
                    "",
                )
                .unwrap();
        }
        schema.columns.pop();
        store.save_database_schema("db", &schema).unwrap();
        let (mut snapshot, total) = store.database_snapshot_start("db", 1).unwrap();
        assert_eq!(total, 2);
        let cursor = snapshot.last_cursor().unwrap();
        let next = store
            .database_snapshot_next("db", (&cursor.0, &cursor.1), 1, snapshot.database.revision)
            .unwrap();
        snapshot.append_chunk(next).unwrap();
        let first = &snapshot.rows[0].extra.as_ref().unwrap()[0].0;
        let second = &snapshot.rows[1].extra.as_ref().unwrap()[0].0;
        assert!(std::sync::Arc::ptr_eq(first, second));
        assert_eq!(snapshot.extra_keys.len(), 1);
        let page = snapshot.window(&ViewSpec::default(), 0, 2).unwrap();
        assert!(page.rows.iter().all(|row| row.cells["old"] == "preserved"));
    }

    #[test]
    fn snapshot_pages_use_rank_and_id_and_reject_a_changed_revision() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let schema = Schema {
            columns: vec![Column {
                id: "title".into(),
                name: "Title".into(),
                kind: "title".into(),
                config: json!({}),
            }],
            title_column: "title".into(),
            done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
            views: vec![],
        };
        store.create_database("db", &schema).unwrap();
        for id in ["a", "b", "c"] {
            store
                .save_database_row(
                    "db",
                    Some(id),
                    "A",
                    None,
                    json!({"title":id}).as_object().unwrap(),
                    "",
                )
                .unwrap();
        }
        let (mut snapshot, total) = store.database_snapshot_start("db", 1).unwrap();
        assert_eq!(total, 3);
        let cursor = snapshot.last_cursor().unwrap();
        let chunk = store
            .database_snapshot_next("db", (&cursor.0, &cursor.1), 1, snapshot.database.revision)
            .unwrap();
        assert_eq!(snapshot.append_chunk(chunk).unwrap(), 1);
        assert_eq!(
            snapshot
                .window(&ViewSpec::default(), 0, 2)
                .unwrap()
                .rows
                .iter()
                .map(|r| r.id.as_str())
                .collect::<Vec<_>>(),
            vec!["a", "b"]
        );
        store
            .save_database_row("db", Some("d"), "B", None, &Map::new(), "")
            .unwrap();
        let cursor = snapshot.last_cursor().unwrap();
        assert!(
            store
                .database_snapshot_next("db", (&cursor.0, &cursor.1), 1, snapshot.database.revision)
                .is_err()
        );
    }

    #[test]
    fn estimated_size_tracks_cached_indexes_and_row_edits() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let schema = Schema {
            columns: vec![Column {
                id: "title".into(),
                name: "Title".into(),
                kind: "title".into(),
                config: json!({}),
            }],
            title_column: "title".into(),
            done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
            views: vec![],
        };
        store.create_database("db", &schema).unwrap();
        let row = store
            .save_database_row(
                "db",
                None,
                "A",
                None,
                json!({"title":"x"}).as_object().unwrap(),
                "",
            )
            .unwrap();
        let mut snapshot = store.database_snapshot_unresolved("db").unwrap();
        let initial = snapshot.estimated_size();
        snapshot.window(&ViewSpec::default(), 0, 1).unwrap();
        let indexed = snapshot.estimated_size();
        assert!(indexed > initial);
        snapshot
            .set_cell(&store, &row.id, "title", json!("a".repeat(4096)))
            .unwrap();
        assert!(snapshot.estimated_size() > initial + 4000);
    }

    #[test]
    fn compact_cells_preserve_public_values_and_option_order() {
        let schema = Schema {
            columns: vec![
                Column {
                    id: "title".into(),
                    name: "Title".into(),
                    kind: "title".into(),
                    config: json!({}),
                },
                Column {
                    id: "single".into(),
                    name: "Single".into(),
                    kind: "select".into(),
                    config: json!({"options":[{"id":"a"},{"id":"b"}]}),
                },
                Column {
                    id: "multi".into(),
                    name: "Multi".into(),
                    kind: "multiSelect".into(),
                    config: json!({"options":[{"id":"a"},{"id":"b"}]}),
                },
                Column {
                    id: "missing".into(),
                    name: "Missing".into(),
                    kind: "text".into(),
                    config: json!({}),
                },
                Column {
                    id: "created".into(),
                    name: "Created".into(),
                    kind: "createdAt".into(),
                    config: json!({}),
                },
            ],
            title_column: "title".into(),
            done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
            views: vec![],
        };
        let row = SnapshotRow { id: "row".into(), parent_id: None, child_count: 0, child_done: 0, depth: 0, context: false, rank: "A".into(), subject: None,
            cells: json!({"title":"Name", "single":"b", "multi":["b","removed","a"], "created": 7, "$types":{"old": 4}, "deleted":"kept"}).as_object().unwrap().clone(),
            revision: 1, created_at: 42, updated_at: 50 };
        let mut extra_keys = ExtraKeys::new();
        let compact = CompactRow::from_public(row.clone(), &schema, &mut extra_keys);
        let another = CompactRow::from_public(row.clone(), &schema, &mut extra_keys);
        assert!(std::sync::Arc::ptr_eq(
            &compact.extra.as_ref().unwrap()[0].0,
            &another.extra.as_ref().unwrap()[0].0
        ));
        assert!(matches!(compact.cells[1], StoredCell::Select(1)));
        assert!(
            matches!(&compact.cells[2], StoredCell::MultiSelect(v) if matches!(v.as_slice(), [OptionCell::Index(1), OptionCell::Unknown(_), OptionCell::Index(0)]))
        );
        assert!(matches!(compact.cells[3], StoredCell::Missing));
        assert_eq!(compact.value(4, &schema.columns[4]).as_ref(), &json!(42));
        assert_eq!(compact.to_public(&schema), row);
    }
}
