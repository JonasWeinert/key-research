//! Formula evaluation over one row, using the source evaluator and dependency memo.
use super::{Json, Schema, SnapshotRow, Store, e};
use crate::formula::{Scope, Value, dependencies, from_json, parse_date};
use crate::formula_catalog::normalize;
use crate::formula_scope::{Env, FormulaMemo, Related, SourceScope, definitions};
use std::collections::{HashMap, HashSet};

/// Typed values resolved for the fields of a bound row's subject.
pub type SubjectFormulaFields = HashMap<String, std::result::Result<Value, String>>;

/// Formula definitions for a database schema. Values are computed in a row scope.
pub struct RowFormulaPlan {
    env: Env,
    columns: Vec<usize>,
    schema: Schema,
    volatile: bool,
    rollup_dependent: HashSet<String>,
}

/// A draft expression parsed once and evaluated in the normal row scope.
pub struct RowFormulaPreview {
    plan: RowFormulaPlan,
    expression: std::result::Result<std::rc::Rc<crate::formula::Node>, crate::formula::FormulaError>,
}

impl RowFormulaPreview {
    pub fn new(schema: &Schema, expression: &str) -> Self {
        let mut draft = schema.clone();
        let references = crate::formula::references(expression);
        let mut n = 0;
        let id = loop {
            let id = format!("formula-preview-{n}");
            let normalized = normalize(&id);
            if draft.columns.iter().all(|column| normalize(&column.id) != normalized && normalize(&column.name) != normalized)
                && references.iter().all(|name| normalize(name) != normalized) { break id; }
            n += 1;
        };
        draft.columns.push(super::Column { id: id.clone(), name: id, kind: "formula".into(), config: serde_json::json!({"formula":expression}) });
        Self { plan: RowFormulaPlan::new(&draft), expression: crate::formula::parse(expression) }
    }
    pub fn plan(&self) -> &RowFormulaPlan { &self.plan }
    pub fn evaluate(&self, row: &SnapshotRow, subject: &SubjectFormulaFields) -> std::result::Result<Value, crate::formula::FormulaError> {
        let expression = self.expression.as_ref().map_err(Clone::clone)?;
        crate::formula::evaluate_node(expression, &self.plan.scope(row, subject))
    }
}

impl RowFormulaPlan {
    /// Precompute columns that read a rollup, directly or through another formula.
    pub fn rollup_dependent_fields(schema: &Schema) -> HashSet<String> {
        let mut forbidden: HashSet<String> = schema.columns.iter().filter(|column| column.kind == "rollup").map(|column| column.id.clone()).collect();
        let formulas: Vec<_> = schema.columns.iter().filter(|column| column.kind == "formula").map(|column| {
            let names = column.config.get("formula").and_then(Json::as_str).and_then(dependencies).map(|(names, _)| names).unwrap_or_default();
            (column, names)
        }).collect();
        loop {
            let mut changed = false;
            for (column, names) in &formulas {
                if forbidden.contains(&column.id) { continue; }
                if names.iter().any(|name| schema.columns.iter().find(|candidate| candidate.id == *name || normalize(&candidate.name) == normalize(name)).is_some_and(|candidate| forbidden.contains(&candidate.id))) {
                    changed |= forbidden.insert(column.id.clone());
                }
            }
            if !changed { break; }
        }
        forbidden
    }

    pub fn reads_rollup(&self, column_id: &str) -> bool { self.rollup_dependent.contains(column_id) }
    /// Infer formula result types from the current schema, following dependencies.
    /// Ambiguous expressions retain the evaluator's `any` type.
    pub fn result_types(schema: &Schema) -> HashMap<String, &'static str> {
        fn infer(
            schema: &Schema,
            index: usize,
            visiting: &mut Vec<usize>,
            memo: &mut HashMap<usize, &'static str>,
        ) -> &'static str {
            if let Some(kind) = memo.get(&index) {
                return kind;
            }
            if visiting.contains(&index) {
                return "any";
            }
            let column = &schema.columns[index];
            let kind =
                match column.kind.as_str() {
                    "number" => "number",
                    "rollup" => match column.config.get("fn").and_then(Json::as_str) {
                        Some("earliest" | "latest") => "date",
                        Some("count" | "countValues" | "sum" | "average" | "min" | "max") => "number",
                        _ => "any",
                    },
                    "date" | "createdAt" | "updatedAt" => "date",
                    "checkbox" => "boolean",
                    "title" | "text" | "url" | "select" => "text",
                    "formula" => {
                        visiting.push(index);
                        let expression = column
                            .config
                            .get("formula")
                            .and_then(Json::as_str)
                            .unwrap_or("");
                        let mut types = HashMap::new();
                        for name in crate::formula::references(expression) {
                            if let Some(target) = schema.columns.iter().position(|c| {
                                c.id == name || normalize(&c.name) == normalize(&name)
                            }) {
                                types.insert(name, infer(schema, target, visiting, memo));
                            } else if let Some(field) = crate::formula_catalog::field(&name) {
                                types.insert(name, field.ty);
                            }
                        }
                        visiting.pop();
                        crate::formula::infer_type(expression, &|name| {
                            types.get(name).copied().unwrap_or("any")
                        })
                    }
                    _ => "any",
                };
            memo.insert(index, kind);
            kind
        }
        let mut memo = HashMap::new();
        schema
            .columns
            .iter()
            .enumerate()
            .filter(|(_, c)| c.kind == "formula")
            .map(|(index, c)| {
                (
                    c.id.clone(),
                    infer(schema, index, &mut Vec::new(), &mut memo),
                )
            })
            .collect()
    }
    /// Check a proposed expression using the same parser and type inference as evaluation.
    pub fn check(schema: &Schema, expression: &str, column_id: Option<&str>) -> Json {
        let mut draft = schema.clone();
        if let Some(id) = column_id {
            if let Some(column) = draft.columns.iter_mut().find(|c| c.id == id) {
                column.kind = "formula".into();
                column.config = serde_json::json!({"formula": expression});
            }
        }
        let types = Self::result_types(&draft);
        let mut known: Vec<(String, &'static str, &'static str)> = Vec::new();
        let mut fields = Vec::new();
        for column in &draft.columns {
            let ty = match column.kind.as_str() {
                "number" => "number",
                "date" | "createdAt" | "updatedAt" => "date",
                "checkbox" => "boolean",
                "title" | "text" | "url" | "select" => "text",
                "formula" => types.get(&column.id).copied().unwrap_or("any"),
                _ => "any",
            };
            known.push((column.name.clone(), "property", ty));
            known.push((column.id.clone(), "property", ty));
            fields.push(serde_json::json!({"id":column.id,"name":column.name,"type":ty}));
        }
        for field in crate::formula_catalog::FIELDS {
            known.push((field.label.into(), "field", field.ty));
            known.push((field.id.into(), "field", field.ty));
            if !draft
                .columns
                .iter()
                .any(|c| c.id == field.id || normalize(&c.name) == normalize(field.label))
            {
                fields.push(serde_json::json!({"id":field.id,"name":field.label,"type":field.ty}));
            }
        }
        let analysis =
            crate::formula::analyze(expression, &crate::formula::Names { known: &known });
        let blocks = analysis.blocks.clone();
        if let Some(error) = analysis.error {
            return serde_json::json!({"ok":false,"error":{"message":error.message,"from":error.start,"to":error.end},"fields":fields,"blocks":blocks});
        }
        if let Some(id) = column_id {
            fn reaches(
                schema: &Schema,
                current: &str,
                target: &str,
                seen: &mut std::collections::HashSet<String>,
            ) -> bool {
                if !seen.insert(current.to_owned()) {
                    return false;
                }
                let Some(column) = schema
                    .columns
                    .iter()
                    .find(|c| c.id == current && c.kind == "formula")
                else {
                    return false;
                };
                let expression = column
                    .config
                    .get("formula")
                    .and_then(Json::as_str)
                    .unwrap_or("");
                for name in crate::formula::references(expression) {
                    if let Some(next) = schema
                        .columns
                        .iter()
                        .find(|c| c.id == name || normalize(&c.name) == normalize(&name))
                    {
                        if next.id == target || reaches(schema, &next.id, target, seen) {
                            return true;
                        }
                    }
                }
                false
            }
            if reaches(&draft, id, id, &mut Default::default()) {
                return serde_json::json!({"ok":false,"error":{"message":"Formula refers back to itself","from":0,"to":expression.chars().count()},"fields":fields,"blocks":blocks});
            }
        }
        let ty = analysis.result_type;
        if !matches!(ty, "text" | "number" | "date" | "boolean") {
            return serde_json::json!({"ok":false,"error":{"message":"Formula must have a scalar result type","from":0,"to":expression.chars().count()},"fields":fields,"blocks":blocks});
        }
        serde_json::json!({"ok":true,"resultType":ty,"fields":fields,"blocks":blocks})
    }
    /// Convert a scalar subject field into the evaluator's value representation.
    pub fn subject_value(value: &Json) -> std::result::Result<Value, String> {
        from_json(value)
    }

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
            rollup_dependent: Self::rollup_dependent_fields(schema),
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
    values: Vec<Json>,
}

impl CachedRow {
    fn heap_size(&self) -> usize {
        fn value_size(value: &Json) -> usize {
            match value {
                Json::String(text) => text.capacity(),
                Json::Array(items) => {
                    items.capacity() * std::mem::size_of::<Json>()
                        + items.iter().map(value_size).sum::<usize>()
                }
                Json::Object(map) => map
                    .iter()
                    .map(|(key, value)| {
                        key.capacity()
                            + std::mem::size_of::<(String, Json)>()
                            + 32
                            + value_size(value)
                    })
                    .sum(),
                _ => 0,
            }
        }
        self.values.capacity() * std::mem::size_of::<Json>()
            + self.values.iter().map(value_size).sum::<usize>()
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
    ) -> &'a [Json] {
        let valid = self.contains(row, generation, day);
        if !valid {
            let scope = self.plan.scope(row, subject);
            let values = (0..self.plan.columns.len())
                .map(|i| match scope.formula(i) {
                    Ok(Value::List(_)) => {
                        serde_json::json!({"error": "Formula must return a scalar value"})
                    }
                    result => crate::formula_scope::json_result(result),
                })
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

    pub(super) fn value(&self, row_id: &str, column_index: usize) -> Option<&Json> {
        let position = self.plan.columns.iter().position(|i| *i == column_index)?;
        self.rows.get(row_id)?.values.get(position)
    }

    pub fn contains(&self, row: &SnapshotRow, generation: u64, day: i64) -> bool {
        self.contains_revision(&row.id, row.revision, generation, day)
    }

    pub(super) fn contains_revision(
        &self,
        id: &str,
        revision: i64,
        generation: u64,
        day: i64,
    ) -> bool {
        self.rows.get(id).is_some_and(|cached| {
            cached.revision == revision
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
            if column.kind == "createdAt" || column.kind == "updatedAt" {
                let timestamp = if column.kind == "createdAt" {
                    self.row.created_at
                } else {
                    self.row.updated_at
                };
                return Ok(Value::Date(timestamp.div_euclid(86_400_000)));
            }
            let value = self
                .row
                .cells
                .get(&column.id)
                .cloned()
                .unwrap_or(Json::Null);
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
            done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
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
            parent_id: None,
            child_count: 0,
            child_done: 0,
            depth: 0,
            context: false,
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
    fn result_types_follow_column_dependencies_and_type_changes() {
        let mut schema = Schema {
            title_column: "title".into(),
            done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
            views: vec![],
            columns: vec![
                column("title", "Title", "title", json!({})),
                column("input", "Input", "number", json!({})),
                column("first", "First", "formula", json!({"formula":"{Input}"})),
                column("second", "Second", "formula", json!({"formula":"{First}"})),
                column(
                    "subject",
                    "Subject year",
                    "formula",
                    json!({"formula":"{Year}"}),
                ),
            ],
        };
        assert_eq!(RowFormulaPlan::result_types(&schema)["second"], "number");
        assert_eq!(RowFormulaPlan::result_types(&schema)["subject"], "number");
        schema.columns[1].kind = "date".into();
        assert_eq!(RowFormulaPlan::result_types(&schema)["second"], "date");
    }

    #[test]
    fn draft_preview_reuses_formula_dependencies_and_keeps_errors() {
        let schema = Schema {
            title_column: "title".into(), done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None, views:vec![],
            columns:vec![
                column("title", "Title", "title", json!({})),
                column("score", "Score", "number", json!({})),
                column("double", "Double", "formula", json!({"formula":"{Score} * 2"})),
            ],
        };
        let row = SnapshotRow { id:"row".into(), parent_id:None, child_count:0, child_done:0, depth:0, context:false,
            rank:"A".into(), subject:None, cells:json!({"score":3}).as_object().unwrap().clone(),
            revision:1, created_at:0, updated_at:0 };
        let draft = RowFormulaPreview::new(&schema, "{Double} + 1");
        assert_eq!(draft.evaluate(&row, &Default::default()).unwrap().to_json(), json!(7));
        let list = RowFormulaPreview::new(&schema, "list(1, 2)");
        assert_eq!(list.evaluate(&row, &Default::default()).unwrap().to_json(), json!([1,2]));
        let invalid = RowFormulaPreview::new(&schema, "1 +");
        assert!(invalid.evaluate(&row, &Default::default()).is_err());
        let colliding = RowFormulaPreview::new(&schema, "{formula-preview-0}");
        let subject = SubjectFormulaFields::from([("formula-preview-0".into(), Ok(Value::Num(42.0)))]);
        assert_eq!(colliding.evaluate(&row, &subject).unwrap().to_json(), json!(42));
        assert_eq!(schema.columns.len(), 3);
    }

    #[test]
    fn check_reports_types_and_parse_errors() {
        let schema = Schema {
            title_column: "title".into(),
            done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
            views: vec![],
            columns: vec![
                column("title", "Title", "title", json!({})),
                column("score", "Score", "number", json!({})),
            ],
        };
        let checked = RowFormulaPlan::check(&schema, "{Score} * 2", None);
        assert_eq!(checked["resultType"], "number");
        assert_eq!(checked["fields"][1]["id"], "score");
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let scalar = RowFormulaPlan::check(&schema, "1 + 2", None);
        assert_eq!(scalar["blocks"], store.formula_analyze("1 + 2", None).unwrap()["blocks"]);
        assert!(scalar["blocks"].is_object());
        let invalid = RowFormulaPlan::check(&schema, "1 +", None);
        assert_eq!(invalid["ok"], false);
        assert!(invalid["error"]["from"].is_number());
        assert!(invalid["blocks"].is_null());
        assert_eq!(
            RowFormulaPlan::check(&schema, "list(1, 2)", None)["ok"],
            false
        );
        let mut cyclic = schema.clone();
        cyclic
            .columns
            .push(column("a", "A", "formula", json!({"formula":"{B} + 1"})));
        cyclic
            .columns
            .push(column("b", "B", "formula", json!({"formula":"1"})));
        let cycle = RowFormulaPlan::check(&cyclic, "{A} + 1", Some("b"));
        assert_eq!(cycle["ok"], false);
        assert!(cycle["blocks"].is_object());
        assert!(
            cycle["error"]["message"]
                .as_str()
                .unwrap()
                .contains("itself")
        );
    }

    #[test]
    fn list_results_are_reported_as_cell_errors() {
        let schema = Schema {
            title_column: "title".into(),
            done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
            views: vec![],
            columns: vec![
                column("title", "Title", "title", json!({})),
                column("f", "List", "formula", json!({"formula":"list(1, 2)"})),
            ],
        };
        let row = SnapshotRow {
            id: "r".into(),
            parent_id: None,
            child_count: 0,
            child_done: 0,
            depth: 0,
            context: false,
            rank: "a".into(),
            subject: None,
            cells: Map::new(),
            revision: 1,
            created_at: 0,
            updated_at: 0,
        };
        let mut cache = RowFormulaCache::new(RowFormulaPlan::new(&schema));
        assert!(cache.values(&row, &HashMap::new(), 1, 1)[0]["error"].is_string());
    }

    #[test]
    fn row_formula_cycles_are_errors() {
        let schema = Schema {
            title_column: "title".into(),
            done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
            views: vec![],
            columns: vec![
                column("title", "Title", "title", json!({})),
                column("a", "A", "formula", json!({"formula": "{B} + 1"})),
                column("b", "B", "formula", json!({"formula": "{A} + 1"})),
            ],
        };
        let row = SnapshotRow {
            id: "r".into(),
            parent_id: None,
            child_count: 0,
            child_done: 0,
            depth: 0,
            context: false,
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
            done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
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
            parent_id: None,
            child_count: 0,
            child_done: 0,
            depth: 0,
            context: false,
            rank: "a".into(),
            subject: None,
            cells: json!({"n": 3}).as_object().unwrap().clone(),
            revision: 1,
            created_at: 0,
            updated_at: 0,
        };
        let mut subject = HashMap::from([("year".into(), Ok(Value::Num(2020.0)))]);
        let mut cache = RowFormulaCache::new(RowFormulaPlan::new(&schema));
        let first = cache.values(&row, &subject, 1, 10)[0].clone();
        let filled_size = cache.estimated_size();
        assert!(filled_size > 0);
        assert!(cache.contains(&row, 1, 10));
        row.cells.insert("n".into(), json!(5));
        assert_eq!(cache.values(&row, &subject, 1, 10)[0], first);
        row.revision += 1;
        let next = cache.values(&row, &subject, 1, 10)[0].clone();
        assert_ne!(next, first);
        subject.insert("year".into(), Ok(Value::Num(2021.0)));
        assert_ne!(cache.values(&row, &subject, 2, 10)[0], next);
        assert!(!cache.contains(&row, 2, 11));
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
            done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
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
            parent_id: None,
            child_count: 0,
            child_done: 0,
            depth: 0,
            context: false,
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

    #[test]
    fn date_formula_filters_use_date_validation_and_order() {
        use crate::databases::{ViewFilter, ViewSpec};
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let schema = Schema {
            title_column: "title".into(),
            done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
            views: vec![],
            columns: vec![
                column("title", "Title", "title", json!({})),
                column("date", "Due", "date", json!({})),
                column("formula", "Result", "formula", json!({"formula":"{Due}"})),
            ],
        };
        store.create_database("db", &schema).unwrap();
        for (rank, date) in [("A", "2024-01-01"), ("B", "2025-01-01")] {
            store
                .save_database_row(
                    "db",
                    None,
                    rank,
                    None,
                    json!({"date":date}).as_object().unwrap(),
                    "",
                )
                .unwrap();
        }
        let mut snapshot = store.database_snapshot_unresolved("db").unwrap();
        let mut resolve = |_: &Schema, rows: &mut [SnapshotRow]| {
            Ok(vec![SubjectFormulaFields::new(); rows.len()])
        };
        let spec = |value: Json| ViewSpec {
            filter: Some(ViewFilter::Condition {
                column: "formula".into(),
                op: "greater".into(),
                value,
            }),
            ..Default::default()
        };
        let result = snapshot
            .window_with_formulas(&spec(json!("2024-06-01")), 0, 10, 1, &mut resolve)
            .unwrap();
        assert_eq!(result.total, 1);
        assert_eq!(result.rows[0].cells["formula"], json!("2025-01-01"));
        assert!(
            snapshot
                .window_with_formulas(&spec(json!("not a date")), 0, 10, 1, &mut resolve)
                .is_err()
        );
    }

    #[test]
    fn snapshot_evaluates_window_lazily_and_view_inputs_before_sorting() {
        use crate::databases::{ViewSort, ViewSpec};
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let schema = Schema {
            title_column: "title".into(),
            done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
            views: vec![],
            columns: vec![
                column("title", "Title", "title", json!({})),
                column("n", "Score", "number", json!({})),
                column(
                    "double",
                    "Double",
                    "formula",
                    json!({"formula":"{Score} * 2"}),
                ),
            ],
        };
        store.create_database("db", &schema).unwrap();
        for (rank, n) in [("A", 3), ("B", 1), ("C", 2)] {
            store
                .save_database_row(
                    "db",
                    None,
                    rank,
                    None,
                    json!({"n":n}).as_object().unwrap(),
                    "",
                )
                .unwrap();
        }
        let mut snapshot = store.database_snapshot_unresolved("db").unwrap();
        let resolved = std::cell::Cell::new(0);
        let mut resolve = |_: &Schema, rows: &mut [SnapshotRow]| {
            resolved.set(resolved.get() + rows.len());
            Ok(vec![SubjectFormulaFields::new(); rows.len()])
        };
        let first = snapshot
            .window_with_formulas(&ViewSpec::default(), 0, 1, 1, &mut resolve)
            .unwrap();
        assert_eq!(first.rows[0].cells["double"], json!(6));
        assert_eq!(resolved.get(), 1);
        let sort = ViewSpec {
            sorts: vec![ViewSort {
                column: "double".into(),
                descending: false,
            }],
            ..Default::default()
        };
        let sorted = snapshot
            .window_with_formulas(&sort, 0, 3, 1, &mut resolve)
            .unwrap();
        assert_eq!(
            sorted
                .rows
                .iter()
                .map(|r| r.cells["double"].clone())
                .collect::<Vec<_>>(),
            vec![json!(2), json!(4), json!(6)]
        );
        assert_eq!(resolved.get(), 3);
        let filtered = ViewSpec {
            filter: Some(crate::databases::ViewFilter::Condition {
                column: "double".into(),
                op: "greater".into(),
                value: json!(3),
            }),
            group: Some("double".into()),
            ..Default::default()
        };
        let window = snapshot
            .window_with_formulas(&filtered, 0, 3, 1, &mut resolve)
            .unwrap();
        assert_eq!(window.total, 2);
        assert_eq!(
            window
                .groups
                .iter()
                .map(|g| g.value.clone())
                .collect::<Vec<_>>(),
            vec![json!(4), json!(6)]
        );
        let invalid = ViewSpec {
            filter: Some(crate::databases::ViewFilter::Condition {
                column: "double".into(),
                op: "contains".into(),
                value: json!("4"),
            }),
            ..Default::default()
        };
        assert!(
            snapshot
                .window_with_formulas(&invalid, 0, 3, 1, &mut resolve)
                .is_err()
        );
        snapshot
            .window_with_formulas(&sort, 0, 3, 1, &mut resolve)
            .unwrap();
        assert_eq!(resolved.get(), 3);
        assert!(
            !store
                .database_row("db", &first.rows[0].id)
                .unwrap()
                .unwrap()
                .cells
                .contains_key("double")
        );
        snapshot.delete_row(&store, &first.rows[0].id).unwrap();
        assert!(!snapshot.has_cached_formula_row(&first.rows[0].id, 2));
    }
}
