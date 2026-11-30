//! Formula evaluation over one row, using the source evaluator and dependency memo.
use super::{Json, Schema, SnapshotRow, Store, e};
use crate::formula::{Scope, Value, dependencies, from_json, parse_date};
use crate::formula_catalog::normalize;
use crate::formula_scope::{Env, FormulaMemo, Related, SourceScope, definitions};
use std::collections::HashMap;

/// Typed values resolved for the fields of a bound row's subject.
pub type SubjectFormulaFields = HashMap<String, std::result::Result<Value, String>>;

/// Formula definitions for a database schema. Values are computed in a row scope.
pub struct RowFormulaPlan {
    env: Env,
    columns: Vec<usize>,
    schema: Schema,
    volatile: bool,
}

impl RowFormulaPlan {
    pub fn new(schema: &Schema) -> Self {
        let formulas: Vec<_> = schema
            .columns
            .iter()
            .enumerate()
            .filter(|(_, column)| column.kind == "formula")
            .map(|(index, column)| {
                (
                    index,
                    (
                        column.name.clone(),
                        column
                            .config
                            .get("formula")
                            .and_then(Json::as_str)
                            .unwrap_or("")
                            .to_owned(),
                    ),
                )
            })
            .collect();
        let volatile = formulas
            .iter()
            .any(|(_, (_, text))| dependencies(text).is_some_and(|(_, day)| day));
        Self {
            env: Env::new(
                formulas
                    .iter()
                    .map(|(_, formula)| formula.clone())
                    .collect(),
            ),
            columns: formulas.into_iter().map(|(index, _)| index).collect(),
            schema: schema.clone(),
            volatile,
        }
    }

    pub(super) fn scope<'a>(
        &'a self,
        row: &'a SnapshotRow,
        subject: &'a SubjectFormulaFields,
    ) -> RowScope<'a> {
        RowScope {
            plan: self,
            schema: &self.schema,
            row,
            subject,
            memo: FormulaMemo::default(),
        }
    }

    /// Evaluate one formula column. Subject fields are already resolved by the caller.
    pub fn evaluate(
        &self,
        row: &SnapshotRow,
        subject: &SubjectFormulaFields,
        column_id: &str,
    ) -> std::result::Result<Value, String> {
        let index = self
            .columns
            .iter()
            .position(|i| self.schema.columns[*i].id == column_id)
            .ok_or("Unknown formula column")?;
        self.scope(row, subject).formula(index)
    }

    /// References that are not database columns must come from the row's subject.
    pub fn subject_fields(&self) -> Vec<String> {
        let mut fields = Vec::new();
        for i in 0..self.env.len() {
            if let Some((names, _)) = dependencies(self.env.text(i)) {
                for name in names {
                    let key = normalize(&name);
                    let column = self
                        .schema
                        .columns
                        .iter()
                        .find(|c| c.id == name || normalize(&c.name) == key);
                    let subject_name = match column {
                        Some(c) if c.kind == "title" => "Title".to_owned(),
                        Some(_) => continue,
                        None => name,
                    };
                    if !fields
                        .iter()
                        .any(|existing: &String| normalize(existing) == normalize(&subject_name))
                    {
                        fields.push(subject_name);
                    }
                }
            }
        }
        fields
    }
}

impl Store {
    /// Resolve the source subject fields needed by these formulas in one source batch.
    pub fn database_formula_source_fields(
        &self,
        plan: &RowFormulaPlan,
        rows: &[SnapshotRow],
    ) -> crate::Result<HashMap<String, SubjectFormulaFields>> {
        let ids: Vec<String> = rows
            .iter()
            .filter_map(|row| row.subject.as_ref())
            .filter(|subject| subject.kind == "source")
            .map(|subject| subject.id.clone())
            .collect::<std::collections::HashSet<_>>()
            .into_iter()
            .collect();
        let fields = plan.subject_fields();
        if ids.is_empty() || fields.is_empty() {
            return Ok(HashMap::new());
        }
        let db = self.read()?;
        let mut formulas = definitions(&db)?;
        // Related-field loading inspects formulas' inputs; dummy names cannot collide
        // with user properties, but let it see the row formulas' source references.
        formulas.extend(
            (0..plan.env.len()).map(|i| (format!("\0row{i}"), plan.env.text(i).to_owned())),
        );
        let env = Env::new(formulas);
        let related = Related::load(&db, &env, Some(&ids))?;
        let json = serde_json::to_string(&ids).map_err(e)?;
        let mut statement = db.prepare(&format!("{} WHERE s.id IN (SELECT value FROM json_each(?1)) AND s.trashed_at IS NULL AND s.merged_into IS NULL", crate::select_sources())).map_err(e)?;
        let sources = statement.query_map([json], crate::read_source).map_err(e)?;
        let mut result = HashMap::new();
        for source in sources {
            let source = source.map_err(e)?;
            let scope = SourceScope::new(&source, &related, &env);
            let values = fields
                .iter()
                .map(|field| (field.clone(), scope.lookup(field)))
                .collect();
            result.insert(source.id.clone(), values);
        }
        Ok(result)
    }
}

struct CachedRow {
    revision: i64,
    generation: u64,
    day: i64,
    values: Vec<std::result::Result<Value, String>>,
}

impl CachedRow {
    fn heap_size(&self) -> usize {
        fn value_size(value: &Value) -> usize {
            match value {
                Value::Str(text) => text.capacity(),
                Value::List(items) => {
                    items.capacity() * std::mem::size_of::<Value>()
                        + items.iter().map(value_size).sum::<usize>()
                }
                _ => 0,
            }
        }
        self.values.capacity() * std::mem::size_of::<std::result::Result<Value, String>>()
            + self
                .values
                .iter()
                .map(|value| match value {
                    Ok(value) => value_size(value),
                    Err(error) => error.capacity(),
                })
                .sum::<usize>()
    }
}

/// Cached row results belong to one formula plan and are invalidated on revision,
/// external generation, or (for date-sensitive formulas) UTC day changes.
pub struct RowFormulaCache {
    plan: RowFormulaPlan,
    rows: std::collections::HashMap<String, CachedRow>,
    row_heap_bytes: usize,
    plan_bytes: usize,
}

impl RowFormulaCache {
    pub fn new(plan: RowFormulaPlan) -> Self {
        let plan_bytes = serde_json::to_vec(&plan.schema).map_or(0, |schema| schema.len() * 4);
        Self {
            plan,
            rows: Default::default(),
            row_heap_bytes: 0,
            plan_bytes,
        }
    }

    pub fn column_ids(&self) -> impl Iterator<Item = &str> {
        self.plan
            .columns
            .iter()
            .map(|i| self.plan.schema.columns[*i].id.as_str())
    }

    pub fn remove(&mut self, row_id: &str) {
        if let Some((id, row)) = self.rows.remove_entry(row_id) {
            self.row_heap_bytes -= id.capacity() + row.heap_size();
        }
    }

    pub fn values<'a>(
        &'a mut self,
        row: &SnapshotRow,
        subject: &SubjectFormulaFields,
        generation: u64,
        day: i64,
    ) -> &'a [std::result::Result<Value, String>] {
        let valid = self.contains(row, generation, day);
        if !valid {
            let scope = self.plan.scope(row, subject);
            let values = (0..self.plan.columns.len())
                .map(|i| scope.formula(i))
                .collect();
            let cached = CachedRow {
                revision: row.revision,
                generation,
                day,
                values,
            };
            self.remove(&row.id);
            self.row_heap_bytes += row.id.len() + cached.heap_size();
            self.rows.insert(row.id.clone(), cached);
        }
        &self.rows[&row.id].values
    }

    pub fn contains(&self, row: &SnapshotRow, generation: u64, day: i64) -> bool {
        self.rows.get(&row.id).is_some_and(|cached| {
            cached.revision == row.revision
                && cached.generation == generation
                && (!self.plan.volatile || cached.day == day)
        })
    }

    /// Conservative heap estimate for the host's snapshot budget.
    pub fn estimated_size(&self) -> usize {
        std::mem::size_of::<Self>()
            + self.plan_bytes
            + self.rows.capacity() * (std::mem::size_of::<(String, CachedRow)>() + 1)
            + self.row_heap_bytes
    }
}

pub(super) struct RowScope<'a> {
    plan: &'a RowFormulaPlan,
    schema: &'a Schema,
    row: &'a SnapshotRow,
    subject: &'a SubjectFormulaFields,
    memo: FormulaMemo,
}

impl RowScope<'_> {
    pub(super) fn formula(&self, index: usize) -> std::result::Result<Value, String> {
        self.memo.formula(index, &self.plan.env, self)
    }
}

impl Scope for RowScope<'_> {
    fn lookup(&self, name: &str) -> std::result::Result<Value, String> {
        let key = normalize(name);
        if let Some((index, column)) = self
            .schema
            .columns
            .iter()
            .enumerate()
            .find(|(_, column)| column.id == name || normalize(&column.name) == key)
        {
            if column.kind == "title" && self.row.subject.is_some() {
                if let Some(value) = self
                    .subject
                    .iter()
                    .find(|(field, _)| normalize(field) == "title")
                    .map(|(_, value)| value)
                {
                    return value.clone();
                }
            }
            if column.kind == "formula" {
                return self
                    .plan
                    .columns
                    .iter()
                    .position(|i| *i == index)
                    .map_or(Ok(Value::Null), |i| self.formula(i));
            }
            let value = match column.kind.as_str() {
                "createdAt" => Json::from(self.row.created_at),
                "updatedAt" => Json::from(self.row.updated_at),
                _ => self
                    .row
                    .cells
                    .get(&column.id)
                    .cloned()
                    .unwrap_or(Json::Null),
            };
            if column.kind == "date" {
                let date = value
                    .as_str()
                    .or_else(|| value.get("start").and_then(Json::as_str));
                return Ok(date.and_then(parse_date).map_or(Value::Null, Value::Date));
            }
            return from_json(&value);
        }
        self.subject
            .iter()
            .find(|(field, _)| normalize(field) == key)
            .map_or(Ok(Value::Null), |(_, value)| value.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::databases::Column;
    use serde_json::{Map, json};

    fn column(id: &str, name: &str, kind: &str, config: Json) -> Column {
        Column {
            id: id.into(),
            name: name.into(),
            kind: kind.into(),
            config,
        }
    }

    #[test]
    fn row_scope_uses_shared_evaluator_dependencies_and_subject_fields() {
        let schema = Schema {
            title_column: "title".into(),
            views: vec![],
            columns: vec![
                column("title", "Title", "title", json!({})),
                column("n", "Score", "number", json!({})),
                column("date", "Due", "date", json!({})),
                column("a", "Double", "formula", json!({"formula": "{Score} * 2"})),
                column(
                    "b",
                    "Result",
                    "formula",
                    json!({"formula": "{Double} + {Year}"}),
                ),
                column(
                    "c",
                    "Year of due",
                    "formula",
                    json!({"formula": "year({Due})"}),
                ),
            ],
        };
        let row = SnapshotRow {
            id: "r".into(),
            rank: "a".into(),
            subject: None,
            cells: json!({"n": 3, "date": "2024-02-01"})
                .as_object()
                .unwrap()
                .clone(),
            revision: 1,
            created_at: 0,
            updated_at: 0,
        };
        let subject = HashMap::from([("year".into(), Ok(Value::Num(2020.0)))]);
        let plan = RowFormulaPlan::new(&schema);
        let scope = plan.scope(&row, &subject);
        assert_eq!(scope.formula(1).unwrap(), Value::Num(2026.0));
        assert_eq!(scope.formula(2).unwrap(), Value::Num(2024.0));
        assert_eq!(scope.formula(0).unwrap(), Value::Num(6.0));
        assert_eq!(
            plan.evaluate(&row, &subject, "b").unwrap(),
            Value::Num(2026.0)
        );
        assert!(plan.evaluate(&row, &subject, "missing").is_err());
    }

    #[test]
    fn row_formula_cycles_are_errors() {
        let schema = Schema {
            title_column: "title".into(),
            views: vec![],
            columns: vec![
                column("title", "Title", "title", json!({})),
                column("a", "A", "formula", json!({"formula": "{B} + 1"})),
                column("b", "B", "formula", json!({"formula": "{A} + 1"})),
            ],
        };
        let row = SnapshotRow {
            id: "r".into(),
            rank: "a".into(),
            subject: None,
            cells: Map::new(),
            revision: 1,
            created_at: 0,
            updated_at: 0,
        };
        let plan = RowFormulaPlan::new(&schema);
        let subject = HashMap::new();
        assert!(
            plan.scope(&row, &subject)
                .formula(0)
                .unwrap_err()
                .contains("refers back to itself")
        );
    }

    #[test]
    fn cache_follows_row_revision_generation_and_day() {
        let schema = Schema {
            title_column: "title".into(),
            views: vec![],
            columns: vec![
                column("title", "Title", "title", json!({})),
                column("n", "Score", "number", json!({})),
                column(
                    "a",
                    "Total",
                    "formula",
                    json!({"formula": "{Score} + {Year} + year(today())"}),
                ),
            ],
        };
        let mut row = SnapshotRow {
            id: "r".into(),
            rank: "a".into(),
            subject: None,
            cells: json!({"n": 3}).as_object().unwrap().clone(),
            revision: 1,
            created_at: 0,
            updated_at: 0,
        };
        let mut subject = HashMap::from([("year".into(), Ok(Value::Num(2020.0)))]);
        let mut cache = RowFormulaCache::new(RowFormulaPlan::new(&schema));
        let first = cache.values(&row, &subject, 1, 10)[0].clone().unwrap();
        let filled_size = cache.estimated_size();
        assert!(filled_size > 0);
        assert!(cache.contains(&row, 1, 10));
        row.cells.insert("n".into(), json!(5));
        assert_eq!(cache.values(&row, &subject, 1, 10)[0], Ok(first.clone()));
        row.revision += 1;
        let next = cache.values(&row, &subject, 1, 10)[0].clone().unwrap();
        assert_ne!(next, first);
        subject.insert("year".into(), Ok(Value::Num(2021.0)));
        assert_ne!(cache.values(&row, &subject, 2, 10)[0], Ok(next));
        cache.values(&row, &subject, 2, 11);
        assert_eq!(cache.rows["r"].day, 11);
        cache.remove("r");
        assert!(!cache.contains(&row, 2, 11));
        assert!(cache.estimated_size() < filled_size);
    }

    #[test]
    fn source_subject_fields_are_resolved_in_batch_with_source_types() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let add = |title: &str, year: i64| {
            store
                .insert_source(
                    serde_json::from_value(json!({"kind":"reference", "title":title, "year":year}))
                        .unwrap(),
                )
                .unwrap()
                .id
        };
        let a = add("Alpha", 2020);
        let b = add("Beta", 2021);
        let schema = Schema {
            title_column: "title".into(),
            views: vec![],
            columns: vec![
                column("title", "Name", "title", json!({})),
                column(
                    "result",
                    "Result",
                    "formula",
                    json!({"formula":"{Name} & \" \" & year({Published})"}),
                ),
            ],
        };
        let plan = RowFormulaPlan::new(&schema);
        let row = |id: &str| SnapshotRow {
            id: format!("row-{id}"),
            rank: "a".into(),
            subject: Some(crate::ItemRef {
                kind: "source".into(),
                id: id.into(),
                anchor: None,
            }),
            cells: Map::new(),
            revision: 1,
            created_at: 0,
            updated_at: 0,
        };
        let rows = vec![row(&a), row(&b)];
        let fields = store.database_formula_source_fields(&plan, &rows).unwrap();
        assert_eq!(fields.len(), 2);
        assert_eq!(
            plan.evaluate(&rows[0], &fields[&a], "result").unwrap(),
            Value::Str("Alpha 2020".into())
        );
        assert_eq!(
            plan.evaluate(&rows[1], &fields[&b], "result").unwrap(),
            Value::Str("Beta 2021".into())
        );
    }
}
