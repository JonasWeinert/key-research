//! Databases: list, query with filters, add a row.

use crate::Ctx;
use crate::cli::DbCommand;
use crate::error::{Class, CliError, Result};
use crate::output::Style;
use serde_json::{Map, Value, json};

#[derive(Clone, Debug)]
pub struct Database {
    pub id: String,
    pub title: String,
}

pub fn databases_from_records(records: &Value) -> Vec<Database> {
    records
        .as_array()
        .into_iter()
        .flatten()
        .filter(|r| r["kind"] == json!("database") && r["properties"]["table"] == json!(true))
        .filter_map(|r| {
            Some(Database {
                id: r["id"].as_str()?.to_string(),
                title: r["title"].as_str().unwrap_or_default().to_string(),
            })
        })
        .collect()
}

fn list(ctx: &mut Ctx) -> Result<Vec<Database>> {
    let mut all = Vec::new();
    let mut offset = 0;
    loop {
        let page = ctx.call(
            "library.record.list",
            json!({"limit": 500, "offset": offset}),
        )?;
        let count = page.as_array().map_or(0, Vec::len);
        all.extend(databases_from_records(&page));
        if count < 500 || offset > 50_000 {
            return Ok(all);
        }
        offset += count;
    }
}

fn find(ctx: &mut Ctx, wanted: &str) -> Result<Database> {
    let all = list(ctx)?;
    if let Some(found) = all.iter().find(|d| d.id == wanted) {
        return Ok(found.clone());
    }
    let matches: Vec<&Database> = all
        .iter()
        .filter(|d| d.title.eq_ignore_ascii_case(wanted))
        .collect();
    match matches.as_slice() {
        [one] => Ok((*one).clone()),
        [] => Err(
            CliError::not_found("unknown_database", format!("No database `{wanted}`"))
                .hint("`key db` lists them."),
        ),
        _ => Err(CliError::usage(format!(
            "Several databases are called `{wanted}`; use its id"
        ))),
    }
}

#[derive(Clone, Debug)]
pub struct Column {
    pub id: String,
    pub name: String,
    pub kind: String,
}

pub fn columns(schema: &Value) -> Vec<Column> {
    schema["columns"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|c| {
            Some(Column {
                id: c["id"].as_str()?.to_string(),
                name: c["name"].as_str().unwrap_or_default().to_string(),
                kind: c["type"].as_str().unwrap_or("text").to_string(),
            })
        })
        .collect()
}

fn column<'a>(columns: &'a [Column], wanted: &str) -> Result<&'a Column> {
    columns
        .iter()
        .find(|c| c.id == wanted)
        .or_else(|| columns.iter().find(|c| c.name.eq_ignore_ascii_case(wanted)))
        .ok_or_else(|| {
            let names: Vec<&str> = columns.iter().map(|c| c.name.as_str()).collect();
            CliError::validation(format!("No column `{wanted}`"))
                .hint(format!("Columns: {}", names.join(", ")))
        })
}

/// A typed cell value for a column from command-line text.
pub fn cell_value(column: &Column, raw: &str) -> Value {
    match column.kind.as_str() {
        "number" => raw
            .parse::<f64>()
            .map(|n| {
                if n.fract() == 0.0 && n.abs() < 1e15 {
                    json!(n as i64)
                } else {
                    json!(n)
                }
            })
            .unwrap_or_else(|_| json!(raw)),
        "checkbox" => json!(matches!(
            raw.to_ascii_lowercase().as_str(),
            "true" | "yes" | "1" | "on" | "x"
        )),
        "multiSelect" | "multi_select" | "tags" => json!(
            raw.split(',')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
        ),
        _ => json!(raw),
    }
}

/// Parses `column=value`, `column!=value`, `column~text`, `column>n`, `column<n`.
pub fn parse_filter(text: &str) -> Result<(String, &'static str, String)> {
    for (token, op) in [
        ("!=", "isNot"),
        ("~", "contains"),
        (">", "greater"),
        ("<", "less"),
        ("=", "is"),
    ] {
        if let Some((column, value)) = text.split_once(token)
            && !column.trim().is_empty()
        {
            return Ok((column.trim().to_string(), op, value.trim().to_string()));
        }
    }
    Err(CliError::usage(format!(
        "--where takes column=value, column!=value, column~text, column>n or column<n, not `{text}`"
    )))
}

pub fn view(
    columns: &[Column],
    filters: &[String],
    search: Option<&str>,
    sort: Option<&str>,
    desc: bool,
) -> Result<Value> {
    let mut conditions = Vec::new();
    for filter in filters {
        let (name, op, raw) = parse_filter(filter)?;
        let column = column(columns, &name)?;
        let value = if raw.is_empty() && op == "is" {
            Value::Null
        } else {
            cell_value(column, &raw)
        };
        let (op, value) = if value.is_null() {
            ("empty", Value::Null)
        } else {
            (op, value)
        };
        conditions
            .push(json!({"kind": "condition", "column": column.id, "op": op, "value": value}));
    }
    let mut view = Map::new();
    if !conditions.is_empty() {
        view.insert(
            "filter".into(),
            json!({"kind": "all", "filters": conditions}),
        );
    }
    if let Some(search) = search {
        view.insert("search".into(), json!(search));
    }
    if let Some(sort) = sort {
        view.insert(
            "sorts".into(),
            json!([{"column": column(columns, sort)?.id, "descending": desc}]),
        );
    }
    Ok(Value::Object(view))
}

pub fn cell_text(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        Value::Bool(true) => "✓".into(),
        Value::Bool(false) => String::new(),
        Value::Array(items) => items.iter().map(cell_text).collect::<Vec<_>>().join(", "),
        Value::Object(map) => map
            .get("title")
            .or(map.get("name"))
            .or(map.get("text"))
            .map(cell_text)
            .unwrap_or_else(|| value.to_string()),
        other => other.to_string(),
    }
}

pub fn rows_json(columns: &[Column], window: &Value) -> Value {
    let rows: Vec<Value> = window["rows"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|row| {
            let mut cells = Map::new();
            for c in columns {
                cells.insert(c.name.clone(), row["cells"][&c.id].clone());
            }
            json!({"id": row["id"], "cells": cells})
        })
        .collect();
    json!({"total": window["total"], "rows": rows})
}

pub fn db(ctx: &mut Ctx, command: Option<DbCommand>) -> Result<()> {
    match command.unwrap_or(DbCommand::List) {
        DbCommand::List => {
            let all = list(ctx)?;
            ctx.out.json(&json!({"databases": all.iter().map(|d| json!({"id": d.id, "title": d.title})).collect::<Vec<_>>()}));
            if all.is_empty() {
                ctx.out.line("No databases yet.");
            } else {
                let rows: Vec<Vec<String>> = all
                    .iter()
                    .map(|d| vec![d.id.clone(), d.title.clone()])
                    .collect();
                ctx.out.table(&["ID", "DATABASE"], &rows);
            }
            Ok(())
        }
        DbCommand::Query {
            database,
            filters,
            search,
            sort,
            desc,
            limit,
        } => {
            let found = find(ctx, &database)?;
            let opened = ctx.call("database.open", json!({"databaseId": found.id}))?;
            let columns = columns(&opened["schema"]);
            let view = view(&columns, &filters, search.as_deref(), sort.as_deref(), desc)?;
            let window = ctx.call("database.window", json!({"databaseId": found.id, "view": view, "offset": 0, "limit": limit, "group": null}))?;
            let mut shaped = rows_json(&columns, &window);
            shaped["database"] = json!({"id": found.id, "title": found.title});
            shaped["columns"] = json!(
                columns
                    .iter()
                    .map(|c| json!({"id": c.id, "name": c.name, "type": c.kind}))
                    .collect::<Vec<_>>()
            );
            ctx.out.json(&shaped);
            if ctx.out.human() {
                let headers: Vec<&str> = columns.iter().map(|c| c.name.as_str()).collect();
                let rows: Vec<Vec<String>> = window["rows"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|row| {
                        columns
                            .iter()
                            .map(|c| cell_text(&row["cells"][&c.id]))
                            .collect()
                    })
                    .collect();
                if rows.is_empty() {
                    ctx.out.line("No rows match.");
                } else {
                    ctx.out.table(&headers, &rows);
                    let total = window["total"].as_u64().unwrap_or(rows.len() as u64);
                    if total > rows.len() as u64 {
                        ctx.out.note(ctx.out.paint(
                            Style::Dim,
                            &format!("{} of {total} rows; --limit shows more.", rows.len()),
                        ));
                    }
                }
            }
            Ok(())
        }
        DbCommand::Add {
            database,
            cells,
            title,
        } => {
            let found = find(ctx, &database)?;
            let opened = ctx.call("database.open", json!({"databaseId": found.id}))?;
            let columns = columns(&opened["schema"]);
            let mut values = Map::new();
            if let Some(title) = title {
                let title_column = opened["schema"]["titleColumn"]
                    .as_str()
                    .map(str::to_string)
                    .or_else(|| {
                        columns
                            .iter()
                            .find(|c| c.kind == "title")
                            .map(|c| c.id.clone())
                    });
                let id = title_column.ok_or_else(|| {
                    CliError::validation("This database has no title column; use --set")
                })?;
                values.insert(id, json!(title));
            }
            for cell in &cells {
                let (name, raw) = cell.split_once('=').ok_or_else(|| {
                    CliError::usage(format!("--set takes column=value, not `{cell}`"))
                })?;
                let column = column(&columns, name.trim())?;
                values.insert(column.id.clone(), cell_value(column, raw.trim()));
            }
            if values.is_empty() {
                return Err(CliError::usage(
                    "Give the row a title or --set column=value",
                ));
            }
            // Append after the last row in the default order.
            let total = opened["rowCount"].as_u64().unwrap_or(0);
            let last = if total > 0 {
                let window = ctx.call("database.window", json!({"databaseId": found.id, "view": {}, "offset": total - 1, "limit": 1, "group": null}))?;
                window["rows"][0]["rank"].as_str().map(str::to_string)
            } else {
                None
            };
            let rank = ctx.call("database.rankBetween", json!({"left": last, "right": null}))?;
            let result = ctx.call(
                "database.apply",
                json!({
                    "databaseId": found.id, "baseRevision": opened["revision"],
                    "ops": [{"type": "addRow", "rank": rank, "cells": values}],
                }),
            );
            let result = match result {
                Err(error)
                    if error.class == Class::Failure
                        && error.message.to_lowercase().contains("revision") =>
                {
                    return Err(CliError::new(
                        Class::Conflict,
                        "stale_revision",
                        "The database changed while adding; try again",
                    ));
                }
                other => other?,
            };
            let row = result["rows"]
                .as_array()
                .and_then(|r| r.first())
                .cloned()
                .unwrap_or(Value::Null);
            ctx.out.json(&json!({"database": {"id": found.id, "title": found.title}, "row": {"id": row["id"], "cells": row["cells"]}, "revision": result["revision"]}));
            ctx.out.success(format!("Added a row to “{}”", found.title));
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cols() -> Vec<Column> {
        columns(&json!({"columns": [
            {"id": "title", "name": "Title", "type": "title"},
            {"id": "c1", "name": "Pages", "type": "number"},
            {"id": "c2", "name": "Done", "type": "checkbox"},
            {"id": "c3", "name": "Topics", "type": "multiSelect"}
        ]}))
    }

    #[test]
    fn finds_databases_among_records() {
        let records = json!([{"id": "d1", "kind": "database", "title": "Reading", "properties": {"table": true}}, {"id": "r1", "kind": "note", "title": "x", "properties": {}}]);
        let found = databases_from_records(&records);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].title, "Reading");
    }

    #[test]
    fn parses_filters_into_views() {
        assert_eq!(
            parse_filter("Pages>10").unwrap(),
            ("Pages".into(), "greater", "10".into())
        );
        assert_eq!(
            parse_filter("Title~sleep").unwrap(),
            ("Title".into(), "contains", "sleep".into())
        );
        assert_eq!(
            parse_filter("Done!=true").unwrap(),
            ("Done".into(), "isNot", "true".into())
        );
        assert!(parse_filter("nothing").is_err());
        let view = view(
            &cols(),
            &["pages>10".into(), "Done=yes".into(), "Topics=".into()],
            Some("rem"),
            Some("Pages"),
            true,
        )
        .unwrap();
        assert_eq!(
            view,
            json!({
                "filter": {"kind": "all", "filters": [
                    {"kind": "condition", "column": "c1", "op": "greater", "value": 10},
                    {"kind": "condition", "column": "c2", "op": "is", "value": true},
                    {"kind": "condition", "column": "c3", "op": "empty", "value": null}
                ]},
                "search": "rem",
                "sorts": [{"column": "c1", "descending": true}]
            })
        );
        assert_eq!(
            super::view(&cols(), &["Nope=1".into()], None, None, false)
                .unwrap_err()
                .class,
            Class::Validation
        );
    }

    #[test]
    fn types_cells_and_shapes_rows() {
        let c = cols();
        assert_eq!(cell_value(&c[1], "12"), json!(12));
        assert_eq!(cell_value(&c[1], "1.5"), json!(1.5));
        assert_eq!(cell_value(&c[2], "x"), json!(true));
        assert_eq!(cell_value(&c[3], "a, b"), json!(["a", "b"]));
        let window = json!({"total": 1, "rows": [{"id": "r1", "cells": {"title": "Walker 2017", "c1": 12, "c2": true}}]});
        assert_eq!(
            rows_json(&c, &window),
            json!({"total": 1, "rows": [{"id": "r1", "cells": {"Title": "Walker 2017", "Pages": 12, "Done": true, "Topics": null}}]})
        );
        assert_eq!(cell_text(&json!(["a", {"title": "B"}])), "a, B");
    }
}
