//! Run lifecycle and proposal review use the existing store transactions. These are
//! host primitives; provider scheduling/abort remains with main's fill service.
use crate::desktop::{Definition, input};
use crate::fill_recipes::{Recipe, definition, recipe_schema, scope_schema};
use serde_json::{Map, Value, json};
input!(Create, create, "store_fill_run_create", {
    recipe: Recipe, ids: Option<Vec<String>>, all: Option<bool>, collection_id: Option<String>,
    again: Option<bool>, sample: Option<bool>, auto: Option<bool>, provider: Option<String>, model: Option<String>,
});
input!(Next, next, "store_fill_run_next", { run_id: String, max: Option<usize>, });
input!(Answer, answer, "store_fill_run_answer", {
    run_id: String, source_id: String, content: Option<String>, error: Option<String>,
    tokens_in: Option<i64>, tokens_out: Option<i64>,
});
input!(Status, status, "store_fill_run_status", { run_id: String, status: String, });
input!(List, list, "store_fill_runs", { limit: Option<usize>, });
input!(Get, get, "store_fill_run", { run_id: String, offset: Option<usize>, limit: Option<usize>, passages: Option<bool>, });
input!(Passages, passages, "store_fill_run_passages", { run_id: String, source_id: String, });
input!(Review, review, "store_fill_review", {
    run_id: String, accept: Option<Vec<String>>, reject: Option<Vec<String>>,
    edits: Option<Map<String, Value>>, all: Option<bool>,
});
input!(Undo, undo, "store_fill_run_undo", { run_id: String, });
input!(Delete, delete, "store_fill_run_delete", { run_id: String, });
pub(crate) fn definitions() -> Vec<Definition> {
    let string = json!({"type":"string"});
    let optional_string = json!({"type":["string","null"]});
    let count = json!({"type":["integer","null"],"minimum":0});
    let boolean = json!({"type":["boolean","null"]});
    let mut create_params = scope_schema();
    for (key, value) in [
        ("recipe", recipe_schema()),
        ("sample", boolean.clone()),
        ("auto", boolean.clone()),
        ("provider", optional_string.clone()),
        ("model", optional_string.clone()),
    ] {
        create_params[key] = value;
    }
    vec![
        definition(
            "library.fill.run.create",
            "Create fill run",
            "Create a stored run snapshot with explicit scope, sample and provider metadata. Does not start a provider or main's driver.",
            true,
            create_params,
            &["recipe"],
            json!({"type":"object"}),
            "store_fill_run_create",
            create,
        ),
        definition(
            "library.fill.run.next",
            "Advance fill run",
            "Process rules locally or claim the next AI requests and their evidence. max defaults to 4; does not contact a provider.",
            true,
            json!({"runId":string,"max":count}),
            &["runId"],
            json!({"type":"object"}),
            "store_fill_run_next",
            next,
        ),
        definition(
            "library.fill.run.answer",
            "Record fill answer",
            "Validate a provider answer or record its error for an explicit run/source, retaining token accounting and automatic review rules.",
            true,
            json!({"runId":string,"sourceId":string,"content":optional_string,"error":optional_string,"tokensIn":{"type":["integer","null"]},"tokensOut":{"type":["integer","null"]}}),
            &["runId", "sourceId"],
            json!({"type":"object"}),
            "store_fill_run_answer",
            answer,
        ),
        definition(
            "library.fill.run.status",
            "Set stored fill status",
            "Set a stored run to running, paused or cancelled using existing guards. Does not start or abort main's provider driver.",
            true,
            json!({"runId":string,"status":string}),
            &["runId", "status"],
            json!({"type":"object"}),
            "store_fill_run_status",
            status,
        ),
        definition(
            "library.fill.run.list",
            "List fill runs",
            "List nonsample runs, newest first, with limit defaulting to 20.",
            false,
            json!({"limit":count}),
            &[],
            json!({"type":"array","items":{"type":"object"}}),
            "store_fill_runs",
            list,
        ),
        definition(
            "library.fill.run.get",
            "Read fill run",
            "Read the stored run and ordered proposals with explicit paging; passages are omitted unless requested.",
            false,
            json!({"runId":string,"offset":count,"limit":count,"passages":boolean}),
            &["runId"],
            json!({"type":"object"}),
            "store_fill_run",
            get,
        ),
        definition(
            "library.fill.run.passages",
            "Read fill evidence",
            "Read the stored evidence passages for an explicit run and source.",
            false,
            json!({"runId":string,"sourceId":string}),
            &["runId", "sourceId"],
            json!({"type":"array","items":{"type":"object"}}),
            "store_fill_run_passages",
            passages,
        ),
        definition(
            "library.fill.run.review",
            "Review fill proposals",
            "Accept, edit or reject explicit proposals, or accept all, through the existing journaled transaction and changed-since guards. Edit values are arbitrary JSON.",
            true,
            json!({"runId":string,"accept":{"type":["array","null"],"items":string},"reject":{"type":["array","null"],"items":string},"edits":{"type":["object","null"]},"all":boolean}),
            &["runId"],
            json!({"type":"object"}),
            "store_fill_review",
            review,
        ),
        definition(
            "library.fill.run.undo",
            "Undo fill run",
            "Undo the run's journaled reviews and reopen accepted proposals for review.",
            true,
            json!({"runId":string}),
            &["runId"],
            json!({"type":"object"}),
            "store_fill_run_undo",
            undo,
        ),
        definition(
            "library.fill.run.delete",
            "Delete fill run",
            "Delete an explicit run and its proposal records through the existing handler.",
            true,
            json!({"runId":string}),
            &["runId"],
            json!({"type":"null"}),
            "store_fill_run_delete",
            delete,
        ),
    ]
}
