//! User databases (tables with views, relations, sub-items and paging). Every action names
//! its database explicitly and routes to the existing `store_database_*` handler, so the
//! host's schema rules, view evaluation, journal, residency scheduler and `database-changed`
//! events stay the only implementation. Envelopes, view specs and operations are closed;
//! stored column configuration, saved views, filters, sorts and cell values stay JSON.
use crate::desktop::{Definition, input, spec};
use crate::hygiene::{object, strings};
use serde::Deserialize;
use serde_json::{Map, Value, json};

/// The host-evaluated part of a view. Filters and sorts keep the stored view's JSON.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[allow(dead_code)]
pub struct ViewSpec {
    hidden_columns: Option<Vec<String>>,
    filter: Option<Value>,
    sorts: Option<Vec<Value>>,
    group: Option<String>,
    search: Option<String>,
    nested: Option<bool>,
    collapsed_rows: Option<Vec<String>>,
    utc_offset_minutes: Option<i32>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
pub struct Ref {
    kind: String,
    id: String,
    anchor: Option<String>,
}

/// A column as the host stores it; the renderer may echo derived fields such as resultType.
#[derive(Debug, Deserialize)]
#[allow(dead_code)]
pub struct Column {
    id: String,
    name: String,
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    config: Value,
}

#[derive(Debug, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
#[allow(dead_code)]
pub enum Op {
    SetCell {
        row_id: String,
        column_id: String,
        value: Value,
    },
    AddRow {
        row_id: Option<String>,
        rank: String,
        subject: Option<Ref>,
        cells: Option<Map<String, Value>>,
        body: Option<String>,
        parent_id: Option<String>,
    },
    SetParent {
        row_id: String,
        parent_id: Option<String>,
        after: Option<String>,
    },
    Indent {
        row_id: String,
    },
    Outdent {
        row_id: String,
    },
    DeleteRow {
        row_id: String,
    },
    MoveRow {
        row_id: String,
        rank: String,
    },
    SetDoneColumn {
        column_id: Option<String>,
    },
    SetBody {
        row_id: String,
        body: String,
    },
    AddColumn {
        column: Column,
        index: Option<usize>,
    },
    UpdateColumn {
        column: Column,
    },
    DeleteColumn {
        column_id: String,
    },
    ReorderColumns {
        column_ids: Vec<String>,
    },
    AddView {
        view: Map<String, Value>,
    },
    UpdateView {
        view: Map<String, Value>,
    },
    DeleteView {
        view_id: String,
    },
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Residency {
    Shown,
    Warm,
    PutAway,
}

input!(Create, create, "store_database_create", { title: String, });
input!(Open, open, "store_database_open", { database_id: String, });
input!(Delete, delete, "store_database_delete", { database_id: String, });
input!(Window, window, "store_database_window", { database_id: String, view: ViewSpec, offset: usize, limit: usize, group: Option<String>, });
input!(RowIds, row_ids, "store_database_row_ids", { database_id: String, view: ViewSpec, offset: usize, limit: usize, });
input!(RowPosition, row_position, "store_database_row_position", { database_id: String, row_id: String, view: ViewSpec, });
input!(Row, row, "store_database_row", { database_id: String, row_id: String, });
input!(CellRefs, cell_refs, "store_database_cell_refs", { database_id: String, row_id: String, column_id: String, offset: usize, limit: usize, });
input!(Resolve, resolve, "store_database_resolve", { refs: Vec<Ref>, });
input!(Suggestions, suggestions, "store_database_suggestions", { database_id: String, search: String, });
input!(RankBetween, rank_between, "store_database_rank_between", { left: Option<String>, right: Option<String>, });
input!(Operators, operators, "store_database_operators", { types: Vec<String>, });
input!(FormulaCheck, formula_check, "store_database_formula_check", { database_id: String, formula: String, column_id: Option<String>, });
input!(FormulaPreview, formula_preview, "store_database_formula_preview", { database_id: String, formula: String, row_ids: Option<Vec<String>>, limit: Option<usize>, });
input!(RollupFields, rollup_fields, "store_database_rollup_fields", { database_id: String, relation: String, });
input!(Apply, apply, "store_database_apply", { database_id: String, base_revision: i64, ops: Vec<Op>, });
input!(SetResidency, residency, "store_database_residency", { database_id: String, state: Residency, });

fn string() -> Value {
    json!({"type":"string"})
}
fn nullable_string() -> Value {
    json!({"type":["string","null"]})
}
fn count() -> Value {
    json!({"type":"integer","minimum":0})
}
fn nullable_strings() -> Value {
    json!({"type":["array","null"],"items":{"type":"string"}})
}
fn reference() -> Value {
    object(
        json!({"kind":string(),"id":string(),"anchor":nullable_string()}),
        &["kind", "id"],
    )
}
fn view_spec() -> Value {
    object(
        json!({
            "hiddenColumns":nullable_strings(),
            "filter":{"type":["object","null"],"description":"A stored all/any/not/condition filter tree"},
            "sorts":{"type":["array","null"],"items":{"type":"object"}},
            "group":nullable_string(),
            "search":nullable_string(),
            "nested":{"type":["boolean","null"]},
            "collapsedRows":nullable_strings(),
            "utcOffsetMinutes":{"type":["integer","null"]},
        }),
        &[],
    )
}
fn column() -> Value {
    json!({"type":"object","properties":{"id":string(),"name":string(),"type":string(),"config":{}},"required":["id","name","type"],"description":"A stored column; config and derived fields stay JSON"})
}
pub(crate) fn op_schema() -> Value {
    let row = || string();
    let variants: Vec<(&str, Value, Vec<&str>)> = vec![
        (
            "setCell",
            json!({"rowId":row(),"columnId":string(),"value":{}}),
            vec!["rowId", "columnId", "value"],
        ),
        (
            "addRow",
            json!({"rowId":nullable_string(),"rank":string(),"subject":{"oneOf":[reference(),{"type":"null"}]},"cells":{"type":["object","null"]},"body":nullable_string(),"parentId":nullable_string()}),
            vec!["rank"],
        ),
        (
            "setParent",
            json!({"rowId":row(),"parentId":nullable_string(),"after":nullable_string()}),
            vec!["rowId"],
        ),
        ("indent", json!({"rowId":row()}), vec!["rowId"]),
        ("outdent", json!({"rowId":row()}), vec!["rowId"]),
        ("deleteRow", json!({"rowId":row()}), vec!["rowId"]),
        (
            "moveRow",
            json!({"rowId":row(),"rank":string()}),
            vec!["rowId", "rank"],
        ),
        (
            "setDoneColumn",
            json!({"columnId":nullable_string()}),
            vec![],
        ),
        (
            "setBody",
            json!({"rowId":row(),"body":string()}),
            vec!["rowId", "body"],
        ),
        (
            "addColumn",
            json!({"column":column(),"index":{"type":["integer","null"],"minimum":0}}),
            vec!["column"],
        ),
        ("updateColumn", json!({"column":column()}), vec!["column"]),
        ("deleteColumn", json!({"columnId":string()}), vec!["columnId"]),
        (
            "reorderColumns",
            json!({"columnIds":strings()}),
            vec!["columnIds"],
        ),
        ("addView", json!({"view":{"type":"object"}}), vec!["view"]),
        ("updateView", json!({"view":{"type":"object"}}), vec!["view"]),
        ("deleteView", json!({"viewId":string()}), vec!["viewId"]),
    ];
    let variants: Vec<Value> = variants
        .into_iter()
        .map(|(kind, mut props, mut required)| {
            props["type"] = json!({"type":"string","const":kind});
            required.push("type");
            object(props, &required)
        })
        .collect();
    json!({"oneOf":variants})
}

pub(crate) fn definitions() -> Vec<Definition> {
    let id = || json!({"databaseId":string()});
    let any = json!({"type":"object"});
    let window_result = json!({"type":"object","properties":{"revision":{"type":"integer"},"rows":{"type":"array","items":{"type":"object"}},"groups":{"type":"array","items":{"type":"object"}},"total":{"type":"integer","minimum":0},"resolvedRefs":{"type":"array","items":{"type":"object"}}},"required":["revision","rows","groups","total","resolvedRefs"]});
    let paged = |extra: Value| {
        let mut props = json!({"databaseId":string(),"view":view_spec(),"offset":count(),"limit":count()});
        for (key, value) in extra.as_object().unwrap() {
            props[key] = value.clone();
        }
        props
    };
    macro_rules! action {
        ($name:literal, $title:literal, $mutates:expr, $description:literal, $props:expr, $required:expr, $result:expr, $command:literal, $run:ident) => {
            Definition {
                spec: spec($name, $title, $description, $mutates, $props, $required, $result),
                command: $command,
                prepare: $run,
            }
        };
    }
    vec![
        action!(
            "library.database.create",
            "Create a database",
            true,
            "Create an empty table database with the given title (a Title column and one table view) and return its workspace record.",
            json!({"title":string()}),
            &["title"],
            any.clone(),
            "store_database_create",
            create
        ),
        action!(
            "library.database.open",
            "Open a database",
            false,
            "Read an explicit database's schema (columns with formula result types, title and done columns, saved views), revision and row count.",
            id(),
            &["databaseId"],
            json!({"type":"object","properties":{"schema":{"type":"object"},"revision":{"type":"integer"},"rowCount":{"type":"integer","minimum":0}},"required":["schema","revision","rowCount"]}),
            "store_database_open",
            open
        ),
        action!(
            "library.database.delete",
            "Delete a database",
            true,
            "Delete an explicit database with its rows and record. Returns whether it existed.",
            id(),
            &["databaseId"],
            json!({"type":"boolean"}),
            "store_database_delete",
            delete
        ),
        action!(
            "library.database.window",
            "Read a window of rows",
            false,
            "Read rows offset..offset+limit of a database as the view spec filters, sorts, groups, searches and nests them, with group counts and resolved references. group reads that one group's rows instead.",
            paged(json!({"group":nullable_string()})),
            &["databaseId", "view", "offset", "limit"],
            window_result.clone(),
            "store_database_window",
            window
        ),
        action!(
            "library.database.rowIds",
            "List row ids in view order",
            false,
            "List the ids of rows offset..offset+limit in the view's order, with the database revision.",
            paged(json!({})),
            &["databaseId", "view", "offset", "limit"],
            json!({"type":"object","properties":{"revision":{"type":"integer"},"ids":strings()},"required":["revision","ids"]}),
            "store_database_row_ids",
            row_ids
        ),
        action!(
            "library.database.rowPosition",
            "Find a row's position",
            false,
            "Find an explicit row's zero-based position in the view, or null when the view does not show it.",
            json!({"databaseId":string(),"rowId":string(),"view":view_spec()}),
            &["databaseId", "rowId", "view"],
            json!({"type":["integer","null"],"minimum":0}),
            "store_database_row_position",
            row_position
        ),
        action!(
            "library.database.row",
            "Read a row",
            false,
            "Read an explicit row with its cells, body and parent, or null when there is none.",
            json!({"databaseId":string(),"rowId":string()}),
            &["databaseId", "rowId"],
            json!({"type":["object","null"]}),
            "store_database_row",
            row
        ),
        action!(
            "library.database.cellRefs",
            "Page a relation cell",
            false,
            "Read references offset..offset+limit of an explicit row's relation cell, resolved, with the total.",
            json!({"databaseId":string(),"rowId":string(),"columnId":string(),"offset":count(),"limit":count()}),
            &["databaseId", "rowId", "columnId", "offset", "limit"],
            json!({"type":"object","properties":{"refs":{"type":"array"},"resolvedRefs":{"type":"array"},"total":{"type":"integer","minimum":0}},"required":["refs","resolvedRefs","total"]}),
            "store_database_cell_refs",
            cell_refs
        ),
        action!(
            "library.database.resolve",
            "Resolve references",
            false,
            "Resolve explicit item references (kind, id, optional anchor) to their titles, existence and anchor labels, in order.",
            json!({"refs":{"type":"array","items":reference()}}),
            &["refs"],
            json!({"type":"array","items":{"type":"object"}}),
            "store_database_resolve",
            resolve
        ),
        action!(
            "library.database.suggestions",
            "Suggest rows",
            false,
            "Read a window of an explicit database's rows whose title matches the search, with its title column.",
            json!({"databaseId":string(),"search":string()}),
            &["databaseId", "search"],
            json!({"type":"object","properties":{"titleColumn":string(),"window":window_result},"required":["titleColumn","window"]}),
            "store_database_suggestions",
            suggestions
        ),
        action!(
            "library.database.rankBetween",
            "Rank between two rows",
            false,
            "Compute an ordering key strictly between left and right; null means the start or the end.",
            json!({"left":nullable_string(),"right":nullable_string()}),
            &[],
            string(),
            "store_database_rank_between",
            rank_between
        ),
        action!(
            "library.database.operators",
            "Filter operators by column type",
            false,
            "List the filter operators each explicit column type supports. Unknown types fail.",
            json!({"types":strings()}),
            &["types"],
            json!({"type":"object","additionalProperties":strings()}),
            "store_database_operators",
            operators
        ),
        action!(
            "library.database.formulaCheck",
            "Check a row formula",
            false,
            "Check a row formula against an explicit database's columns: ok, result type, the error span, referable fields and blocks. columnId excludes that column's own value.",
            json!({"databaseId":string(),"formula":string(),"columnId":nullable_string()}),
            &["databaseId", "formula"],
            any.clone(),
            "store_database_formula_check",
            formula_check
        ),
        action!(
            "library.database.formulaPreview",
            "Preview a row formula",
            false,
            "Evaluate a row formula on explicit rows (or the first rows) of a database. limit defaults to 5.",
            json!({"databaseId":string(),"formula":string(),"rowIds":nullable_strings(),"limit":{"type":["integer","null"],"minimum":0}}),
            &["databaseId", "formula"],
            json!({"type":"object","properties":{"rows":{"type":"array"}},"required":["rows"]}),
            "store_database_formula_preview",
            formula_preview
        ),
        action!(
            "library.database.rollupFields",
            "List rollup fields",
            false,
            "List the fields a rollup over an explicit relation column (or $subitems) can read.",
            json!({"databaseId":string(),"relation":string()}),
            &["databaseId", "relation"],
            json!({"type":"object","properties":{"fields":{"type":"array"}},"required":["fields"]}),
            "store_database_rollup_fields",
            rollup_fields
        ),
        action!(
            "library.database.apply",
            "Apply database operations",
            true,
            "Apply row, cell, schema and view operations to an explicit database at baseRevision as one undoable step. Returns the new revision, changed rows, deleted row ids and the journal entry.",
            json!({"databaseId":string(),"baseRevision":{"type":"integer"},"ops":{"type":"array","items":op_schema()}}),
            &["databaseId", "baseRevision", "ops"],
            json!({"type":"object","properties":{"revision":{"type":"integer"},"rows":{"type":"array"},"deletedRowIds":strings(),"entry":{"type":["object","null"]}},"required":["revision","rows","deletedRowIds","entry"]}),
            "store_database_apply",
            apply
        ),
        action!(
            "library.database.residency",
            "Set a database's residency",
            false,
            "Tell the host's resource scheduler whether an explicit database is shown, warm or put away. Stored data does not change.",
            json!({"databaseId":string(),"state":{"type":"string","enum":["shown","warm","putAway"]}}),
            &["databaseId", "state"],
            json!({"type":"null"}),
            "store_database_residency",
            residency
        ),
    ]
}
