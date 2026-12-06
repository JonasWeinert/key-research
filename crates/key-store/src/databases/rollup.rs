//! Aggregation for database rollups. Target resolution is performed by the caller.
use super::{Json, column_type};
use std::cmp::Ordering;

/// Aggregate values from existing targets. Null entries represent empty fields.
/// For `count`, callers supply one entry per existing target, regardless of field.
pub fn aggregate_rollup(function: &str, values: &[Json]) -> Result<Json, String> {
    let nonempty = |v: &&Json| {
        !v.is_null() && v.as_str() != Some("") && !v.as_array().is_some_and(Vec::is_empty)
    };
    match function {
        "count" => Ok(Json::from(values.len())),
        "countValues" => Ok(Json::from(values.iter().filter(nonempty).count())),
        "percentChecked" => Ok(serde_json::json!({
            "done": values.iter().filter(|v| v.as_bool() == Some(true)).count(),
            "total": values.len(),
        })),
        "sum" | "average" | "min" | "max" => {
            let numbers: Vec<_> = values.iter().filter_map(Json::as_f64).collect();
            if numbers.is_empty() {
                return Ok(Json::Null);
            }
            let value = match function {
                "sum" => numbers.iter().sum(),
                "average" => numbers.iter().sum::<f64>() / numbers.len() as f64,
                "min" => numbers.iter().copied().fold(f64::INFINITY, f64::min),
                _ => numbers.iter().copied().fold(f64::NEG_INFINITY, f64::max),
            };
            Ok(serde_json::Number::from_f64(value)
                .map(Json::Number)
                .unwrap_or(Json::Null))
        }
        "earliest" | "latest" => {
            let date = column_type("date").expect("date column type");
            let config = Json::Null;
            let mut dates = values
                .iter()
                .filter(|v| !v.is_null() && date.valid(v, &config));
            let Some(mut selected) = dates.next() else {
                return Ok(Json::Null);
            };
            for value in dates {
                let order = date.compare(value, selected, &config);
                if (function == "earliest" && order == Ordering::Less)
                    || (function == "latest" && order == Ordering::Greater)
                {
                    selected = value;
                }
            }
            Ok(selected.clone())
        }
        _ => Err(format!("Unknown rollup function: {function}")),
    }
}

// Resolve each distinct target once, while retaining occurrences for each aggregate.
fn collect_rollup_refs(
    rows: &[super::SnapshotRow],
    relation: &str,
) -> super::Result<(Vec<crate::ItemRef>, Vec<Vec<usize>>)> {
    let mut refs = Vec::new();
    let mut ref_indices = std::collections::HashMap::new();
    let mut row_indices = Vec::with_capacity(rows.len());
    for row in rows {
        let mut indices = Vec::new();
        if let Some(items) = row.cells.get(relation).and_then(Json::as_array) {
            for item in items {
                let item =
                    serde_json::from_value::<crate::ItemRef>(item.clone()).map_err(super::e)?;
                let index = *ref_indices.entry(item.clone()).or_insert_with(|| {
                    let index = refs.len();
                    refs.push(item);
                    index
                });
                indices.push(index);
            }
        }
        row_indices.push(indices);
    }
    Ok((refs, row_indices))
}

/// Resolved input to a rollup. Keep the whole snapshot row so callers can evaluate
/// calculated fields and timestamps against its target database's schema.
pub enum RollupTarget {
    Row(super::SnapshotRow),
    Source(super::Map<String, Json>),
}

impl super::Store {
    /// Source fields accepted by lookup columns, including named custom properties.
    pub fn database_source_rollup_fields(&self) -> super::Result<Vec<Json>> {
        fn label(id: &str) -> String {
            let mut out = String::new();
            for (index, ch) in id.chars().enumerate() {
                if index > 0 && ch.is_uppercase() { out.push(' '); }
                if index == 0 { out.extend(ch.to_uppercase()); } else { out.push(ch); }
            }
            out
        }
        let mut fields = vec![
            serde_json::json!({"id":"kind", "name":"Kind", "type":"text", "of":"source"}),
            serde_json::json!({"id":"creators", "name":"Authors", "type":"list", "of":"source"}),
        ];
        for (id, _) in crate::TEXT_FIELDS {
            let name = match *id { "containerTitle" => "Venue".into(), "doi" => "DOI".into(), "url" => "URL".into(), _ => label(id) };
            let kind = if matches!(*id, "date" | "accessed" | "retractionDate") { "date" } else { "text" };
            fields.push(serde_json::json!({"id":id, "name":name, "type":kind, "of":"source"}));
        }
        for (id, _) in crate::NUMBER_FIELDS {
            fields.push(serde_json::json!({"id":id, "name":label(id), "type":"number", "of":"source"}));
        }
        let db = self.read()?;
        let mut statement = db.prepare("SELECT name, CASE WHEN json_type(config, '$.type')='text' THEN json_extract(config, '$.type') ELSE 'text' END FROM property_definitions ORDER BY name COLLATE NOCASE").map_err(super::e)?;
        let properties = statement.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))).map_err(super::e)?;
        for property in properties {
            let (name, kind) = property.map_err(super::e)?;
            fields.push(serde_json::json!({"id":format!("$property:{name}"), "name":name, "type":kind, "of":"source"}));
        }
        Ok(fields)
    }
    /// Populate the two read-only tree relations for a batch of window rows.
    pub fn hydrate_database_tree_relations(&self, schema: &super::Schema, rows: &mut [super::SnapshotRow]) -> super::Result<()> {
        let (parents, parent_indices) = self.database_parent_rollup_refs(rows)?;
        let (children, child_indices) = self.database_subitem_rollup_refs(rows)?;
        let done = match &schema.done_column {
            Some(column) => self.database_child_done_counts(rows, column)?,
            None => Default::default(),
        };
        for ((row, parent), child) in rows.iter_mut().zip(parent_indices).zip(child_indices) {
            row.child_count = child.len();
            row.child_done = done.get(&row.id).copied().unwrap_or(0);
            let values = |refs: &[crate::ItemRef], indices: Vec<usize>| -> super::Result<Json> {
                indices.into_iter().map(|i| serde_json::to_value(&refs[i]).map_err(super::e))
                    .collect::<super::Result<Vec<_>>>().map(Json::Array)
            };
            row.cells.insert("$parent".into(), values(&parents, parent)?);
            row.cells.insert("$subitems".into(), values(&children, child)?);
        }
        Ok(())
    }

    pub(super) fn database_child_done_counts(&self, rows: &[super::SnapshotRow], column: &str) -> super::Result<std::collections::HashMap<String, usize>> {
        if rows.is_empty() { return Ok(Default::default()); }
        let ids: Vec<_> = rows.iter().map(|row| &row.id).collect();
        let db = self.read()?;
        let mut statement = db.prepare(
            "SELECT child.parent_id, count(*) FROM (SELECT DISTINCT value FROM json_each(?1)) wanted \
             CROSS JOIN db_rows parent ON parent.id=wanted.value \
             CROSS JOIN db_rows child INDEXED BY db_rows_siblings \
               ON child.database_id=parent.database_id AND child.parent_id=parent.id \
             WHERE EXISTS (SELECT 1 FROM json_each(child.cells) cell WHERE cell.key=?2 AND cell.type='true') \
             GROUP BY child.parent_id"
        ).map_err(super::e)?;
        let encoded = serde_json::to_string(&ids).map_err(super::e)?;
        statement.query_map(rusqlite::params![encoded, column], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)? as usize))
        }).map_err(super::e)?.collect::<std::result::Result<_, _>>().map_err(super::e)
    }

    /// Fill rollup values for a batch of rows. One target projection is made per
    /// rollup column, rather than per row or relation cell.
    pub fn hydrate_database_rollups(
        &self,
        schema: &super::Schema,
        rows: &mut [super::SnapshotRow],
    ) -> super::Result<()> {
        self.hydrate_database_rollups_with(schema, rows, |schema, plan, rows| {
            self.default_rollup_subjects(schema, plan, rows)
        })
    }

    /// Resolve target-row lookup and formula inputs with the caller's subject resolver.
    pub fn hydrate_database_rollups_with(
        &self,
        schema: &super::Schema,
        rows: &mut [super::SnapshotRow],
        mut resolve: impl FnMut(
            &super::Schema,
            &super::RowFormulaPlan,
            &mut [super::SnapshotRow],
        ) -> super::Result<Vec<super::SubjectFormulaFields>>,
    ) -> super::Result<()> {
        let mut relations: std::collections::BTreeMap<&str, Vec<&super::Column>> =
            std::collections::BTreeMap::new();
        for column in schema.columns.iter().filter(|c| c.kind == "rollup") {
            let relation = column
                .config
                .get("relation")
                .and_then(Json::as_str)
                .ok_or("Rollup needs a relation column")?;
            relations.entry(relation).or_default().push(column);
        }
        for (relation, columns) in relations {
            let (refs, row_indices) = if relation == "$subitems" {
                self.database_subitem_rollup_refs(rows)?
            } else if relation == "$parent" {
                self.database_parent_rollup_refs(rows)?
            } else {
                collect_rollup_refs(rows, relation)?
            };
            let fields = columns
                .iter()
                .map(|column| column.config.get("field").and_then(Json::as_str))
                .collect::<Vec<_>>();
            let projections =
                self.database_rollup_target_projections(&refs, &fields, &mut resolve)?;
            for (column, values) in columns.iter().zip(projections) {
                let function = column
                    .config
                    .get("fn")
                    .and_then(Json::as_str)
                    .ok_or("Rollup needs a function")?;
                for (row, indices) in rows.iter_mut().zip(&row_indices) {
                    let present = indices
                        .iter()
                        .filter_map(|&index| values[index].clone())
                        .collect::<Vec<_>>();
                    let invalid = present.iter().any(|value| value.get("error").and_then(Json::as_str) == Some("This field reads another rollup"));
                    let value = if invalid { serde_json::json!({"error":"This field reads another rollup"}) } else { aggregate_rollup(function, &present)? };
                    row.cells.insert(column.id.clone(), value);
                }
            }
        }
        Ok(())
    }

    // A snapshot row stores the parent id, while the row reference also needs the
    // database id. Resolve the identities for the whole input batch in one query.
    fn database_parent_rollup_refs(
        &self,
        rows: &[super::SnapshotRow],
    ) -> super::Result<(Vec<crate::ItemRef>, Vec<Vec<usize>>)> {
        use std::collections::HashMap;
        if rows.is_empty() {
            return Ok((Vec::new(), Vec::new()));
        }
        let ids: Vec<_> = rows.iter().map(|row| &row.id).collect();
        let db = self.read()?;
        let mut statement = db.prepare(
            "SELECT id, database_id, parent_id FROM db_rows \
             WHERE id IN (SELECT value FROM json_each(?1)) AND parent_id IS NOT NULL"
        ).map_err(super::e)?;
        let encoded = serde_json::to_string(&ids).map_err(super::e)?;
        let identities = statement.query_map([encoded], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?))
        }).map_err(super::e)?;
        let mut refs = Vec::new();
        let mut seen = HashMap::new();
        let mut by_row = HashMap::new();
        for identity in identities {
            let (row_id, database_id, parent_id) = identity.map_err(super::e)?;
            let item = crate::ItemRef::new("record", &database_id, Some(&format!("row:{parent_id}")));
            let index = *seen.entry(item.clone()).or_insert_with(|| {
                let index = refs.len();
                refs.push(item);
                index
            });
            by_row.insert(row_id, index);
        }
        let indices = rows.iter().map(|row| by_row.get(&row.id).copied().into_iter().collect()).collect();
        Ok((refs, indices))
    }

    // A chunked snapshot may not contain all children yet. Read direct children for
    // the requested parents using the sibling index, without scanning the database.
    fn database_subitem_rollup_refs(
        &self,
        rows: &[super::SnapshotRow],
    ) -> super::Result<(Vec<crate::ItemRef>, Vec<Vec<usize>>)> {
        use std::collections::HashMap;
        if rows.is_empty() {
            return Ok((Vec::new(), Vec::new()));
        }
        let mut unique = std::collections::HashSet::new();
        let ids: Vec<_> = rows.iter().map(|row| &row.id).filter(|id| unique.insert(*id)).collect();
        let db = self.read()?;
        let mut statement = db.prepare(
            "SELECT parent.id, child.database_id, child.id FROM json_each(?1) wanted \
             CROSS JOIN db_rows parent ON parent.id=wanted.value \
             CROSS JOIN db_rows child INDEXED BY db_rows_siblings \
               ON child.database_id=parent.database_id AND child.parent_id=parent.id \
             ORDER BY parent.id, child.rank, child.id"
        ).map_err(super::e)?;
        let mut query = statement.query([serde_json::to_string(&ids).map_err(super::e)?]).map_err(super::e)?;
        let mut refs = Vec::new();
        let mut by_parent: HashMap<String, Vec<usize>> = HashMap::new();
        let mut seen = HashMap::new();
        while let Some(row) = query.next().map_err(super::e)? {
            let parent: String = row.get(0).map_err(super::e)?;
            let database: String = row.get(1).map_err(super::e)?;
            let child: String = row.get(2).map_err(super::e)?;
            let item = crate::ItemRef::new("record", &database, Some(&format!("row:{child}")));
            let index = *seen.entry(item.clone()).or_insert_with(|| {
                let index = refs.len();
                refs.push(item);
                index
            });
            by_parent.entry(parent).or_default().push(index);
        }
        let indices = rows.iter().map(|row| by_parent.get(&row.id).cloned().unwrap_or_default()).collect();
        Ok((refs, indices))
    }
    /// Resolve one field for a mixed batch, preserving missing targets separately
    /// from existing targets whose field is empty. Target schemas and source fields
    /// are fetched in batches; row formulas share the normal row evaluator.
    pub fn database_rollup_target_values(
        &self,
        refs: &[crate::ItemRef],
        field: Option<&str>,
    ) -> super::Result<Vec<Option<Json>>> {
        Ok(self
            .database_rollup_target_projections(refs, &[field], &mut |schema, plan, rows| {
                self.default_rollup_subjects(schema, plan, rows)
            })?
            .remove(0))
    }

    fn default_rollup_subjects(
        &self,
        schema: &super::Schema,
        plan: &super::RowFormulaPlan,
        rows: &mut [super::SnapshotRow],
    ) -> super::Result<Vec<super::SubjectFormulaFields>> {
        self.hydrate_database_lookups(schema, rows)?;
        let sources = self.database_formula_source_fields(plan, rows)?;
        Ok(rows
            .iter()
            .map(|row| {
                row.subject
                    .as_ref()
                    .filter(|s| s.kind == "source")
                    .and_then(|s| sources.get(&s.id))
                    .cloned()
                    .unwrap_or_default()
            })
            .collect())
    }

    // Resolve all requested fields for a relation from one target batch.
    fn database_rollup_target_projections(
        &self,
        refs: &[crate::ItemRef],
        fields: &[Option<&str>],
        resolve: &mut impl FnMut(
            &super::Schema,
            &super::RowFormulaPlan,
            &mut [super::SnapshotRow],
        ) -> super::Result<Vec<super::SubjectFormulaFields>>,
    ) -> super::Result<Vec<Vec<Option<Json>>>> {
        use std::collections::HashMap;
        let source_fields = fields
            .iter()
            .flatten()
            .map(|s| (*s).to_owned())
            .collect::<std::collections::HashSet<_>>()
            .into_iter()
            .collect::<Vec<_>>();
        let targets = self.database_rollup_targets(refs, &source_fields)?;
        let ids = refs
            .iter()
            .zip(&targets)
            .filter_map(|(item, target)| {
                matches!(target, Some(RollupTarget::Row(_))).then_some(item.id.clone())
            })
            .collect::<std::collections::HashSet<_>>();
        let schemas: HashMap<String, super::Schema> = if ids.is_empty() {
            HashMap::new()
        } else {
            let db = self.read()?;
            let mut statement = db.prepare("SELECT id, schema FROM db_databases WHERE id IN (SELECT value FROM json_each(?1))").map_err(super::e)?;
            let entries = statement
                .query_map([serde_json::to_string(&ids).map_err(super::e)?], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
                })
                .map_err(super::e)?
                .collect::<std::result::Result<Vec<_>, _>>()
                .map_err(super::e)?;
            entries
                .into_iter()
                .map(|(id, json)| Ok((id, serde_json::from_str(&json).map_err(super::e)?)))
                .collect::<super::Result<_>>()?
        };
        let mut output = vec![vec![None; refs.len()]; fields.len()];
        let mut grouped: HashMap<&str, Vec<(usize, super::SnapshotRow)>> = HashMap::new();
        for (index, (item, target)) in refs.iter().zip(targets).enumerate() {
            match target {
                Some(RollupTarget::Source(values)) => {
                    for (field, projection) in fields.iter().zip(&mut output) {
                        projection[index] = Some(
                            field
                                .and_then(|name| values.get(name).cloned())
                                .unwrap_or(Json::Null),
                        );
                    }
                }
                Some(RollupTarget::Row(row)) => {
                    grouped.entry(&item.id).or_default().push((index, row))
                }
                None => {}
            }
        }
        for (database_id, entries) in grouped {
            let Some(schema) = schemas.get(database_id) else {
                continue;
            };
            let (indices, mut rows): (Vec<_>, Vec<_>) = entries.into_iter().unzip();
            let plan = super::RowFormulaPlan::new(schema);
            let needs_subjects = fields.iter().flatten().any(|field| {
                schema.columns.iter().any(|column| {
                    column.id == *field && (super::subject_derived(&column.kind) || column.kind == "formula") && !plan.reads_rollup(&column.id)
                })
            });
            let subjects = if needs_subjects {
                resolve(schema, &plan, &mut rows)?
            } else {
                vec![super::SubjectFormulaFields::default(); rows.len()]
            };
            if subjects.len() != rows.len() {
                return Err("Rollup target subjects do not match rows".into());
            }
            for ((index, row), subject) in indices.into_iter().zip(rows).zip(subjects) {
                for (field, projection) in fields.iter().zip(&mut output) {
                    let column =
                        field.and_then(|name| schema.columns.iter().find(|c| c.id == name));
                    let value = match column {
                        Some(c) if plan.reads_rollup(&c.id) => serde_json::json!({"error":"This field reads another rollup"}),
                        Some(c) if c.kind == "formula" => {
                            match plan.evaluate(&row, &subject, &c.id) {
                                Ok(crate::formula::Value::List(_)) => {
                                    serde_json::json!({"error": "Formula must return a scalar value"})
                                }
                                result => crate::formula_scope::json_result(result),
                            }
                        }
                        Some(c) => super::column_type(&c.kind)
                            .map(|t| t.value(&row, c).into_owned())
                            .unwrap_or(Json::Null),
                        None => Json::Null,
                    };
                    projection[index] = Some(value);
                }
            }
        }
        Ok(output)
    }
    /// Fetch rows and source lookup fields for a mixed batch of targets.
    /// Each result is aligned with the corresponding reference; a missing target is
    /// distinct from an existing target with no value for a requested field. Computed
    /// row fields must be evaluated by the caller using the target database schema.
    pub fn database_rollup_targets(
        &self,
        refs: &[crate::ItemRef],
        fields: &[String],
    ) -> super::Result<Vec<Option<RollupTarget>>> {
        let rows = self.database_rollup_rows(refs)?;
        let sources = self.database_rollup_sources(refs, fields)?;
        Ok(rows
            .into_iter()
            .zip(sources)
            .map(|(row, source)| {
                row.map(RollupTarget::Row)
                    .or_else(|| source.map(RollupTarget::Source))
            })
            .collect())
    }

    /// Resolve source fields for a batch of references using the existing lookup
    /// resolver. Missing and trashed sources remain distinct from empty fields.
    pub fn database_rollup_sources(
        &self,
        refs: &[crate::ItemRef],
        fields: &[String],
    ) -> super::Result<Vec<Option<super::Map<String, Json>>>> {
        use std::collections::HashMap;
        let ids = refs
            .iter()
            .filter(|item| item.kind == "source" && item.anchor.is_none())
            .map(|item| &item.id)
            .collect::<Vec<_>>();
        if ids.is_empty() {
            return Ok(vec![None; refs.len()]);
        }
        let db = self.read()?;
        let mut statement = db.prepare("SELECT id FROM sources WHERE id IN (SELECT value FROM json_each(?1)) AND trashed_at IS NULL AND merged_into IS NULL").map_err(super::e)?;
        let present = statement
            .query_map([serde_json::to_string(&ids).map_err(super::e)?], |row| {
                row.get::<_, String>(0)
            })
            .map_err(super::e)?
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(super::e)?;
        let schema = super::Schema {
            columns: fields
                .iter()
                .map(|field| super::Column {
                    id: field.clone(),
                    name: field.clone(),
                    kind: "lookup".into(),
                    config: if let Some(property) = field.strip_prefix("$property:") {
                        serde_json::json!({"property": property})
                    } else {
                        serde_json::json!({"field": field})
                    },
                })
                .collect(),
            ..Default::default()
        };
        let mut rows = present
            .iter()
            .map(|id| super::SnapshotRow {
                id: id.clone(),
                parent_id: None,
                child_count: 0,
                child_done: 0,
                depth: 0,
                context: false,
                rank: String::new(),
                subject: Some(crate::ItemRef::new("source", id, None)),
                cells: Default::default(),
                revision: 0,
                created_at: 0,
                updated_at: 0,
            })
            .collect::<Vec<_>>();
        super::relations::fill_lookups(&db, &schema, &mut rows)?;
        let values: HashMap<_, _> = rows.into_iter().map(|row| (row.id, row.cells)).collect();
        Ok(refs
            .iter()
            .map(|item| {
                if item.kind != "source" || item.anchor.is_some() {
                    return None;
                }
                values.get(&item.id).cloned()
            })
            .collect())
    }

    /// Fetch row targets in order, checking both database and row identity.
    /// Missing entries remain absent, and bodies are excluded.
    pub fn database_rollup_rows(
        &self,
        refs: &[crate::ItemRef],
    ) -> super::Result<Vec<Option<super::SnapshotRow>>> {
        use std::collections::HashMap;
        let targets = refs
            .iter()
            .filter_map(|item| {
                (item.kind == "record")
                    .then(|| {
                        item.anchor
                            .as_deref()
                            .and_then(|anchor| anchor.strip_prefix("row:"))
                            .filter(|id| !id.is_empty())
                            .map(|id| serde_json::json!({"database": item.id, "row": id}))
                    })
                    .flatten()
            })
            .collect::<Vec<_>>();
        if targets.is_empty() {
            return Ok(vec![None; refs.len()]);
        }
        let db = self.read()?;
        let mut statement = db.prepare(
            "SELECT r.id,r.rank,r.subject_kind,r.subject_id,r.cells,r.revision,r.created_at,r.updated_at,r.parent_id,r.database_id \
             FROM db_rows r JOIN json_each(?1) t \
             ON r.id=json_extract(t.value,'$.row') AND r.database_id=json_extract(t.value,'$.database')"
        ).map_err(super::e)?;
        let mut query = statement
            .query([serde_json::to_string(&targets).map_err(super::e)?])
            .map_err(super::e)?;
        let mut rows = HashMap::new();
        while let Some(row) = query.next().map_err(super::e)? {
            let database: String = row.get(9).map_err(super::e)?;
            let snapshot = super::views::snapshot_row(row).map_err(super::e)?;
            rows.insert((database, snapshot.id.clone()), snapshot);
        }
        Ok(refs
            .iter()
            .map(|item| {
                if item.kind != "record" {
                    return None;
                }
                let id = item.anchor.as_deref()?.strip_prefix("row:")?;
                rows.get(&(item.id.clone(), id.to_owned())).cloned()
            })
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn rollup_targets_reject_transitive_rollups_and_batch_safe_formulas() {
        use super::super::{Column, DatabaseOp, RowFormulaPlan, Schema};
        let root = tempfile::tempdir().unwrap();
        let store = super::super::Store::open(root.path()).unwrap();
        let column = |id: &str, name: &str, kind: &str, config: Json| Column { id:id.into(), name:name.into(), kind:kind.into(), config };
        let target = Schema { title_column:"title".into(), done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None, views:vec![], columns:vec![
            column("title", "Title", "title", json!({})),
            column("score", "Score", "number", json!({})),
            column("safe", "Safe", "formula", json!({"formula":"{Score} * 2"})),
            column("count", "Count", "rollup", json!({"relation":"$subitems","field":null,"fn":"count"})),
            column("dependent", "Dependent", "formula", json!({"formula":"{Count} + 1"})),
            column("transitive", "Transitive", "formula", json!({"formula":"{Dependent} + 1"})),
        ] };
        store.create_database("target", &target).unwrap();
        for (id, rank, score) in [("a", "A", 2), ("b", "B", 3)] {
            store.save_database_row("target", Some(id), rank, None, json!({"score":score}).as_object().unwrap(), "").unwrap();
        }
        let mut source = Schema { title_column:"title".into(), done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None, views:vec![], columns:vec![
            column("title", "Title", "title", json!({})), column("refs", "Refs", "relation", json!({})),
        ] };
        for field in ["safe", "count", "dependent", "transitive"] {
            source.columns.push(column(field, field, "rollup", json!({"relation":"refs","field":field,"fn":"sum"})));
        }
        source.columns.push(column("own", "Own", "formula", json!({"formula":"{safe} + 1"})));
        store.create_database("source", &source).unwrap();
        let refs = json!([{"kind":"record","id":"target","anchor":"row:a"},{"kind":"record","id":"target","anchor":"row:b"}]);
        store.save_database_row("source", Some("row"), "A", None, json!({"refs":refs}).as_object().unwrap(), "").unwrap();
        let mut rows = store.database_rollup_rows(&[crate::ItemRef::new("record", "source", Some("row:row"))]).unwrap().into_iter().flatten().collect::<Vec<_>>();
        store.hydrate_database_rollups(&source, &mut rows).unwrap();
        assert_eq!(rows[0].cells["safe"], json!(10.0));
        for field in ["count", "dependent", "transitive"] { assert_eq!(rows[0].cells[field], json!({"error":"This field reads another rollup"})); }
        assert_eq!(RowFormulaPlan::new(&source).evaluate(&rows[0], &Default::default(), "own").unwrap().to_json(), json!(11));

        let mut restricted = source.clone();
        restricted.columns.iter_mut().find(|column| column.id == "refs").unwrap().config = json!({"targetDatabase":"target"});
        let error = store.save_database_schema("source", &restricted).unwrap_err();
        assert!(error.contains("reads another rollup") && error.contains("Choose"), "{error}");
        restricted.columns.retain(|column| !["count", "dependent", "transitive"].contains(&column.id.as_str()));
        store.save_database_schema("source", &restricted).unwrap();
        let revision = store.database("source").unwrap().unwrap().revision;
        let bad = column("bad", "Bad total", "rollup", json!({"relation":"refs","field":"transitive","fn":"sum"}));
        let error = store.apply_database_ops("source", revision, &[DatabaseOp::AddColumn { column:bad, index:None }]).unwrap_err();
        assert!(error.contains("reads another rollup"), "{error}");
        assert!(store.database("source").unwrap().unwrap().schema.columns.iter().all(|column| column.id != "bad"));
    }

    #[test]
    fn batches_source_fields_and_distinguishes_missing_sources() {
        let dir = tempfile::tempdir().unwrap();
        let store = super::super::Store::open(dir.path()).unwrap();
        let input: crate::SourceInput =
            serde_json::from_value(json!({"kind":"reference", "title":"Paper", "year":2020}))
                .unwrap();
        let id = store.insert_source(input).unwrap().id;
        let refs = vec![
            crate::ItemRef::new("source", &id, None),
            crate::ItemRef::new("source", "missing", None),
            crate::ItemRef::new("source", &id, Some("page:1")),
        ];
        let fields = vec!["year".to_string(), "title".to_string()];
        let values = store.database_rollup_sources(&refs, &fields).unwrap();
        assert_eq!(values[0].as_ref().unwrap()["year"], json!(2020));
        assert_eq!(values[0].as_ref().unwrap()["title"], json!("Paper"));
        assert!(values[1].is_none());
        assert!(values[2].is_none());
    }

    #[test]
    fn batches_row_targets_and_checks_database_identity() {
        let dir = tempfile::tempdir().unwrap();
        let store = super::super::Store::open(dir.path()).unwrap();
        let schema = super::super::Schema {
            columns: vec![super::super::Column {
                id: "title".into(),
                name: "Title".into(),
                kind: "title".into(),
                config: json!({}),
            }],
            title_column: "title".into(),
            done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
            views: vec![],
        };
        store.create_database("a", &schema).unwrap();
        store.create_database("b", &schema).unwrap();
        store
            .save_database_row(
                "a",
                Some("row1"),
                "A",
                None,
                json!({"title":"One"}).as_object().unwrap(),
                "private body",
            )
            .unwrap();
        let refs = vec![
            crate::ItemRef::new("record", "a", Some("row:row1")),
            crate::ItemRef::new("record", "b", Some("row:row1")),
            crate::ItemRef::new("record", "a", Some("row:missing")),
            crate::ItemRef::new("source", "a", Some("row:row1")),
            crate::ItemRef::new("record", "a", Some("row:row1")),
        ];
        let rows = store.database_rollup_rows(&refs).unwrap();
        assert_eq!(rows.len(), 5);
        assert_eq!(rows[0].as_ref().unwrap().cells["title"], json!("One"));
        assert!(rows[1..4].iter().all(Option::is_none));
        assert_eq!(rows[0], rows[4]);
        assert!(store.database_rollup_rows(&[]).unwrap().is_empty());
    }

    #[test]
    fn batches_mixed_target_fields_without_confusing_missing_and_empty() {
        let dir = tempfile::tempdir().unwrap();
        let store = super::super::Store::open(dir.path()).unwrap();
        let schema = super::super::Schema {
            columns: vec![super::super::Column {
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
        store
            .save_database_row(
                "db",
                Some("row"),
                "A",
                None,
                json!({"title":"Target"}).as_object().unwrap(),
                "",
            )
            .unwrap();
        let source = store
            .insert_source(
                serde_json::from_value(json!({
                    "kind":"reference", "title":"Paper", "year":2020
                }))
                .unwrap(),
            )
            .unwrap();
        let refs = vec![
            crate::ItemRef::new("record", "db", Some("row:row")),
            crate::ItemRef::new("source", &source.id, None),
            crate::ItemRef::new("record", "db", Some("row:missing")),
            crate::ItemRef::new("source", &source.id, None),
        ];
        let values = store
            .database_rollup_targets(&refs, &["year".into()])
            .unwrap();
        let Some(RollupTarget::Row(row)) = &values[0] else {
            panic!("expected row")
        };
        assert_eq!(row.cells["title"], json!("Target"));
        assert!(!row.cells.contains_key("year"));
        let Some(RollupTarget::Source(fields)) = &values[1] else {
            panic!("expected source")
        };
        assert_eq!(fields["year"], json!(2020));
        assert!(values[2].is_none());
        let Some(RollupTarget::Source(repeated)) = &values[3] else {
            panic!("expected source")
        };
        assert_eq!(fields, repeated);
    }

    #[test]
    fn projects_computed_fields_for_mixed_targets_in_batches() {
        let dir = tempfile::tempdir().unwrap();
        let store = super::super::Store::open(dir.path()).unwrap();
        let schema = super::super::Schema {
            title_column: "title".into(),
            done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
            views: vec![],
            columns: vec![
                super::super::Column {
                    id: "title".into(),
                    name: "Title".into(),
                    kind: "title".into(),
                    config: json!({}),
                },
                super::super::Column {
                    id: "score".into(),
                    name: "Score".into(),
                    kind: "number".into(),
                    config: json!({}),
                },
                super::super::Column {
                    id: "result".into(),
                    name: "Result".into(),
                    kind: "formula".into(),
                    config: json!({"formula":"{Score} + {Year}"}),
                },
                super::super::Column {
                    id: "year".into(),
                    name: "Year lookup".into(),
                    kind: "lookup".into(),
                    config: json!({"field":"year"}),
                },
                super::super::Column {
                    id: "created".into(),
                    name: "Created".into(),
                    kind: "createdAt".into(),
                    config: json!({}),
                },
            ],
        };
        store.create_database("db", &schema).unwrap();
        let source = store
            .insert_source(
                serde_json::from_value(json!({"kind":"reference","title":"Paper","year":2020}))
                    .unwrap(),
            )
            .unwrap();
        store
            .save_database_row(
                "db",
                Some("r"),
                "A",
                Some(&crate::ItemRef::new("source", &source.id, None)),
                json!({"score": 3}).as_object().unwrap(),
                "",
            )
            .unwrap();
        let refs = vec![
            crate::ItemRef::new("record", "db", Some("row:r")),
            crate::ItemRef::new("source", &source.id, None),
            crate::ItemRef::new("record", "db", Some("row:missing")),
        ];
        assert_eq!(
            store
                .database_rollup_target_projections(
                    &refs,
                    &[Some("score"), None],
                    &mut |_, _, _| { panic!("raw target fields do not need subject resolution") }
                )
                .unwrap(),
            vec![
                vec![Some(json!(3)), Some(Json::Null), None],
                vec![Some(Json::Null), Some(Json::Null), None]
            ]
        );
        assert_eq!(
            store
                .database_rollup_target_projections(
                    &refs,
                    &[Some("result"), Some("year"), None, Some("year")],
                    &mut |schema, plan, rows| store.default_rollup_subjects(schema, plan, rows),
                )
                .unwrap(),
            vec![
                vec![Some(json!(2023)), Some(Json::Null), None],
                vec![Some(json!(2020)), Some(json!(2020)), None],
                vec![Some(Json::Null), Some(Json::Null), None],
                vec![Some(json!(2020)), Some(json!(2020)), None],
            ]
        );
        assert_eq!(
            store
                .database_rollup_target_values(&refs, Some("result"))
                .unwrap(),
            vec![Some(json!(2023)), Some(Json::Null), None]
        );
        assert_eq!(
            store
                .database_rollup_target_values(&refs, Some("year"))
                .unwrap(),
            vec![Some(json!(2020)), Some(json!(2020)), None]
        );
        assert!(
            store
                .database_rollup_target_values(&refs, Some("created"))
                .unwrap()[0]
                .as_ref()
                .unwrap()
                .is_number()
        );
        assert_eq!(
            store.database_rollup_target_values(&refs, None).unwrap(),
            vec![Some(Json::Null), Some(Json::Null), None]
        );
    }

    #[test]
    fn hydrates_rollups_across_rows_and_excludes_missing_targets() {
        let dir = tempfile::tempdir().unwrap();
        let store = super::super::Store::open(dir.path()).unwrap();
        let source = |year| {
            store
                .insert_source(
                    serde_json::from_value(json!({"kind":"reference","title":"Paper","year":year}))
                        .unwrap(),
                )
                .unwrap()
                .id
        };
        let a = source(2020);
        let b = source(2024);
        let columns = [
            ("count", "count", Json::Null),
            ("average", "average", json!("year")),
        ]
        .into_iter()
        .map(|(id, function, field)| super::super::Column {
            id: id.into(),
            name: id.into(),
            kind: "rollup".into(),
            config: json!({"relation":"refs", "field":field, "fn":function}),
        })
        .collect();
        let schema = super::super::Schema {
            columns,
            ..Default::default()
        };
        let row = |id: &str, refs: Json| super::super::SnapshotRow {
            id: id.into(),
            parent_id: None,
            child_count: 0,
            child_done: 0,
            depth: 0,
            context: false,
            rank: "A".into(),
            subject: None,
            cells: json!({"refs":refs}).as_object().unwrap().clone(),
            revision: 1,
            created_at: 0,
            updated_at: 0,
        };
        let mut rows = vec![
            row(
                "one",
                json!([{"kind":"source","id":a}, {"kind":"source","id":"missing"}, {"kind":"source","id":b}]),
            ),
            row("two", json!([])),
            row(
                "repeated",
                json!([{ "kind":"source", "id":a }, { "kind":"source", "id":a }]),
            ),
        ];
        let (refs, indices) = collect_rollup_refs(&rows, "refs").unwrap();
        assert_eq!(refs.len(), 3);
        assert_eq!(indices, vec![vec![0, 1, 2], vec![], vec![0, 0]]);
        store.hydrate_database_rollups(&schema, &mut rows).unwrap();
        assert_eq!(rows[0].cells["count"], json!(2));
        assert_eq!(rows[0].cells["average"], json!(2022.0));
        assert_eq!(rows[1].cells["count"], json!(0));
        assert_eq!(rows[1].cells["average"], Json::Null);
        assert_eq!(rows[2].cells["count"], json!(2));
        assert_eq!(rows[2].cells["average"], json!(2020.0));
    }

    #[test]
    fn source_rollup_fields_disambiguate_custom_properties() {
        let dir = tempfile::tempdir().unwrap();
        let store = super::super::Store::open(dir.path()).unwrap();
        store.save_property_definition("year", &json!({"type":"number"})).unwrap();
        store.save_property_definition("Score", &json!({"type":"number"})).unwrap();
        let source = store.insert_source(serde_json::from_value(json!({
            "kind":"reference", "title":"Paper", "year":2020, "properties":{"year":5,"Score":7}
        })).unwrap()).unwrap();
        let fields = store.database_source_rollup_fields().unwrap();
        for (id, kind) in [("year", "number"), ("$property:year", "number"), ("$property:Score", "number"), ("title", "text")] {
            assert!(fields.iter().any(|field| field["id"] == id && field["type"] == kind && field["of"] == "source"));
        }
        let refs = [crate::ItemRef::new("source", &source.id, None)];
        assert_eq!(store.database_rollup_target_values(&refs, Some("year")).unwrap(), vec![Some(json!(2020))]);
        assert_eq!(store.database_rollup_target_values(&refs, Some("$property:year")).unwrap(), vec![Some(json!(5))]);
        assert_eq!(store.database_rollup_target_values(&refs, Some("$property:Score")).unwrap(), vec![Some(json!(7))]);
    }

    #[test]
    fn parent_rollups_batch_and_deduplicate_parent_targets() {
        let dir = tempfile::tempdir().unwrap();
        let store = super::super::Store::open(dir.path()).unwrap();
        let schema = super::super::Schema {
            columns: vec![
                super::super::Column { id: "title".into(), name: "Title".into(), kind: "title".into(), config: json!({}) },
                super::super::Column { id: "score".into(), name: "Score".into(), kind: "number".into(), config: json!({}) },
                super::super::Column { id: "count".into(), name: "Parents".into(), kind: "rollup".into(), config: json!({"relation":"$parent", "field":null, "fn":"count"}) },
                super::super::Column { id: "total".into(), name: "Parent score".into(), kind: "rollup".into(), config: json!({"relation":"$parent", "field":"score", "fn":"sum"}) },
            ],
            title_column: "title".into(), done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None, views: vec![],
        };
        store.create_database("db", &schema).unwrap();
        let revision = store.database("db").unwrap().unwrap().revision;
        let ops: Vec<super::super::DatabaseOp> = serde_json::from_value(json!([
            {"type":"addRow","rowId":"parent","rank":"A","cells":{"score":7}},
            {"type":"addRow","rowId":"child1","rank":"B","parentId":"parent","cells":{"score":3}},
            {"type":"addRow","rowId":"child2","rank":"C","parentId":"parent"},
            {"type":"addRow","rowId":"grandchild","rank":"D","parentId":"child1"}
        ])).unwrap();
        store.apply_database_ops("db", revision, &ops).unwrap();
        let mut snapshot = store.database_snapshot("db").unwrap();
        let mut rows = snapshot.window(&super::super::ViewSpec::default(), 0, 4).unwrap().rows;
        rows.push(rows[1].clone());
        let (refs, indices) = store.database_parent_rollup_refs(&rows).unwrap();
        assert_eq!(refs.len(), 2);
        assert_eq!(indices[0], Vec::<usize>::new());
        assert_eq!(indices[1], indices[2]);
        assert_eq!(indices[1], indices[4]);
        store.hydrate_database_tree_relations(&schema, &mut rows).unwrap();
        assert_eq!(rows[0].cells["$parent"], json!([]));
        assert_eq!(rows[0].cells["$subitems"], json!([
            {"kind":"record","id":"db","anchor":"row:child1"},
            {"kind":"record","id":"db","anchor":"row:child2"}
        ]));
        assert_eq!(rows[1].cells["$parent"], json!([
            {"kind":"record","id":"db","anchor":"row:parent"}
        ]));
        assert_eq!(rows[1].cells["$subitems"], json!([
            {"kind":"record","id":"db","anchor":"row:grandchild"}
        ]));
        store.hydrate_database_rollups(&schema, &mut rows).unwrap();
        assert_eq!(rows[0].cells["count"], json!(0));
        assert_eq!(rows[0].cells["total"], Json::Null);
        for row in [&rows[1], &rows[2], &rows[4]] {
            assert_eq!(row.cells["count"], json!(1));
            assert_eq!(row.cells["total"], json!(7.0));
        }
        assert_eq!(rows[3].cells["total"], json!(3.0));
    }

    #[test]
    fn subitem_rollups_batch_direct_children_even_in_partial_snapshots() {
        let dir = tempfile::tempdir().unwrap();
        let store = super::super::Store::open(dir.path()).unwrap();
        let mut schema = super::super::Schema {
            columns: vec![super::super::Column { id: "title".into(), name: "Title".into(), kind: "title".into(), config: json!({}) }],
            title_column: "title".into(), done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None, views: vec![],
        };
        schema.columns.push(super::super::Column { id: "done".into(), name: "Done".into(), kind: "checkbox".into(), config: json!({}) });
        for (id, field, function) in [("count", Json::Null, "count"), ("progress", json!("done"), "percentChecked")] {
            schema.columns.push(super::super::Column { id: id.into(), name: id.into(), kind: "rollup".into(), config: json!({"relation":"$subitems", "field":field, "fn":function}) });
        }
        store.create_database("db", &schema).unwrap();
        let revision = store.database("db").unwrap().unwrap().revision;
        let ops: Vec<super::super::DatabaseOp> = serde_json::from_value(json!([
            {"type":"addRow","rowId":"parent","rank":"A"},
            {"type":"addRow","rowId":"other","rank":"B"},
            {"type":"addRow","rowId":"child1","rank":"C","parentId":"parent","cells":{"done":true}},
            {"type":"addRow","rowId":"child2","rank":"D","parentId":"parent","cells":{"done":false}},
            {"type":"addRow","rowId":"grandchild","rank":"E","parentId":"child1","cells":{"done":true}}
        ])).unwrap();
        store.apply_database_ops("db", revision, &ops).unwrap();
        let (mut snapshot, _) = store.database_snapshot_start("db", 2).unwrap();
        let mut rows = snapshot.window(&super::super::ViewSpec::default(), 0, 2).unwrap().rows;
        rows.push(rows[0].clone());
        store.hydrate_database_tree_relations(&schema, &mut rows).unwrap();
        assert_eq!(rows[0].child_count, 2);
        assert_eq!(rows[1].child_count, 0);
        assert_eq!(rows[2].child_count, 2);
        store.hydrate_database_tree_relations(&schema, &mut []).unwrap();
        store.hydrate_database_rollups(&schema, &mut rows).unwrap();
        assert_eq!(rows[0].cells["count"], json!(2));
        assert_eq!(rows[0].cells["progress"], json!({"done":1,"total":2}));
        assert_eq!(rows[1].cells["count"], json!(0));
        assert_eq!(rows[1].cells["progress"], json!({"done":0,"total":0}));
        assert_eq!(rows[2].cells["count"], json!(2));
    }

    #[test]
    fn rollup_column_is_read_only_and_uses_the_aggregate_type() {
        let ty = column_type("rollup").unwrap();
        assert!(!ty.editable());
        assert!(ty.valid(&json!(12), &json!({"fn":"sum"})));
        assert!(!ty.valid(&json!("12"), &json!({"fn":"sum"})));
        let dates = json!({"fn":"earliest"});
        assert!(ty.valid(&json!("2025-01-01"), &dates));
        assert_eq!(
            ty.compare(
                &json!("2024-01-01T01:00:00+02:00"),
                &json!("2024-01-01T00:00:00Z"),
                &dates
            ),
            Ordering::Less
        );
        assert_eq!(
            ty.compare(
                &json!({"done":1,"total":4}),
                &json!({"done":2,"total":4}),
                &json!({"fn":"percentChecked"})
            ),
            Ordering::Less
        );
    }

    #[test]
    fn aggregates_counts_numbers_and_empty_values() {
        let values = vec![json!(2), Json::Null, json!(4), json!(""), json!([])];
        for (function, expected) in [
            ("count", json!(5)),
            ("countValues", json!(2)),
            ("sum", json!(6.0)),
            ("average", json!(3.0)),
            ("min", json!(2.0)),
            ("max", json!(4.0)),
        ] {
            assert_eq!(aggregate_rollup(function, &values).unwrap(), expected);
        }
        assert_eq!(
            aggregate_rollup("average", &[Json::Null]).unwrap(),
            Json::Null
        );
        assert!(aggregate_rollup("unknown", &values).is_err());
    }

    #[test]
    fn aggregates_dates_on_the_existing_civil_timeline_and_checkbox_progress() {
        let dates = vec![
            json!("2024-01-01T01:00:00+02:00"),
            json!("2024-01-01T00:00:00Z"),
            json!("invalid"),
            Json::Null,
        ];
        assert_eq!(aggregate_rollup("earliest", &dates).unwrap(), dates[0]);
        assert_eq!(aggregate_rollup("latest", &dates).unwrap(), dates[1]);
        assert_eq!(
            aggregate_rollup("percentChecked", &[json!(true), json!(false), Json::Null]).unwrap(),
            json!({"done":1,"total":3})
        );
    }
}
