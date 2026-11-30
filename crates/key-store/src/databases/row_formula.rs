//! Formula evaluation over one row, using the source evaluator and dependency memo.
use super::{Json, Map, Schema, SnapshotRow};
use crate::formula::{Scope, Value, from_json, parse_date};
use crate::formula_catalog::normalize;
use crate::formula_scope::{Env, FormulaMemo};

/// Formula definitions for a database schema. Values are computed in a row scope.
pub struct RowFormulaPlan {
    env: Env,
    columns: Vec<usize>,
    schema: Schema,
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
        Self {
            env: Env::new(
                formulas
                    .iter()
                    .map(|(_, formula)| formula.clone())
                    .collect(),
            ),
            columns: formulas.into_iter().map(|(index, _)| index).collect(),
            schema: schema.clone(),
        }
    }

    pub(super) fn scope<'a>(
        &'a self,
        row: &'a SnapshotRow,
        subject: &'a Map<String, Json>,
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
        subject: &Map<String, Json>,
        column_id: &str,
    ) -> std::result::Result<Value, String> {
        let index = self
            .columns
            .iter()
            .position(|i| self.schema.columns[*i].id == column_id)
            .ok_or("Unknown formula column")?;
        self.scope(row, subject).formula(index)
    }
}

pub(super) struct RowScope<'a> {
    plan: &'a RowFormulaPlan,
    schema: &'a Schema,
    row: &'a SnapshotRow,
    subject: &'a Map<String, Json>,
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
            .map_or(Ok(Value::Null), |(_, value)| from_json(value))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::databases::Column;
    use serde_json::json;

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
        let subject = json!({"year": 2020}).as_object().unwrap().clone();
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
        let subject = Map::new();
        assert!(
            plan.scope(&row, &subject)
                .formula(0)
                .unwrap_err()
                .contains("refers back to itself")
        );
    }
}
