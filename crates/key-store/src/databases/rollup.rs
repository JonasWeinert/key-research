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

/// Resolved input to a rollup. Keep the whole snapshot row so callers can evaluate
/// calculated fields and timestamps against its target database's schema.
pub enum RollupTarget {
    Row(super::SnapshotRow),
    Source(super::Map<String, Json>),
}

impl super::Store {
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
        let mut statement = db.prepare("SELECT id FROM sources WHERE id IN (SELECT value FROM json_each(?1)) AND trashed_at IS NULL").map_err(super::e)?;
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
                    config: serde_json::json!({"field": field}),
                })
                .collect(),
            ..Default::default()
        };
        let mut rows = present
            .iter()
            .map(|id| super::SnapshotRow {
                id: id.clone(),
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
            "SELECT r.id,r.rank,r.subject_kind,r.subject_id,r.cells,r.revision,r.created_at,r.updated_at,r.database_id \
             FROM db_rows r JOIN json_each(?1) t \
             ON r.id=json_extract(t.value,'$.row') AND r.database_id=json_extract(t.value,'$.database')"
        ).map_err(super::e)?;
        let mut query = statement
            .query([serde_json::to_string(&targets).map_err(super::e)?])
            .map_err(super::e)?;
        let mut rows = HashMap::new();
        while let Some(row) = query.next().map_err(super::e)? {
            let database: String = row.get(8).map_err(super::e)?;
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
