//! Cell provenance and automatic-fill candidates share the store's existing sync logic.
use crate::desktop::{Definition, input};
use crate::fill_recipes::definition;
use serde_json::json;
input!(AutoCandidates, auto_candidates, "store_fill_auto_candidates", { limit: Option<usize>, settle_ms: Option<i64>, });
input!(Sync, sync, "store_fill_sync", {});
input!(Marks, marks, "store_fill_marks", {});
input!(SourceCells, source_cells, "store_fill_source_cells", { id: String, });
input!(Cell, cell, "store_fill_cell", { id: String, property: String, });
input!(UseAnswer, use_answer, "store_fill_cell_use_answer", { id: String, property: String, });
input!(Keep, keep, "store_fill_cell_keep", { id: String, property: String, });
input!(AgainIds, again_ids, "store_fill_again_ids", { recipe_id: String, ids: Option<Vec<String>>, include_edited: Option<bool>, });
pub(crate) fn definitions() -> Vec<Definition> {
    let string = json!({"type":"string"});
    vec![
        definition(
            "library.fill.autoCandidates",
            "Read automatic fill candidates",
            "Synchronise cell provenance and read eligible recipes and ids with existing daily limits. settleMs defaults to 20000 and is clamped at zero; no run or provider is started.",
            true,
            json!({"limit":{"type":["integer","null"],"minimum":0},"settleMs":{"type":["integer","null"]}}),
            &[],
            json!({"type":"array","items":{"type":"object"}}),
            "store_fill_auto_candidates",
            auto_candidates,
        ),
        definition(
            "library.fill.sync",
            "Synchronise fill provenance",
            "Update edited and out-of-date cell provenance using existing input and recipe hashes.",
            true,
            json!({}),
            &[],
            json!({"type":"integer","minimum":0}),
            "store_fill_sync",
            sync,
        ),
        definition(
            "library.fill.marks",
            "Read fill marks",
            "Synchronise provenance and read edited/out-of-date cell marks and saved recipes with stale counts.",
            true,
            json!({}),
            &[],
            json!({"type":"object"}),
            "store_fill_marks",
            marks,
        ),
        definition(
            "library.fill.sourceCells",
            "Read source fill marks",
            "Synchronise provenance and read fill marks for an explicit source.",
            true,
            json!({"id":string}),
            &["id"],
            json!({"type":"object"}),
            "store_fill_source_cells",
            source_cells,
        ),
        definition(
            "library.fill.cell.get",
            "Read filled cell",
            "Synchronise provenance and read an explicit cell's answer, current/user values, evidence and history; null when absent.",
            true,
            json!({"id":string,"property":string}),
            &["id", "property"],
            json!({"type":["object","null"]}),
            "store_fill_cell",
            cell,
        ),
        definition(
            "library.fill.cell.useAnswer",
            "Use fill answer again",
            "Restore the cell's stored answer and clear its user edit in one journaled transaction.",
            true,
            json!({"id":string,"property":string}),
            &["id", "property"],
            json!({"type":"object"}),
            "store_fill_cell_use_answer",
            use_answer,
        ),
        definition(
            "library.fill.cell.keep",
            "Keep current filled value",
            "Keep the current value and clear its out-of-date mark through the existing journaled handler.",
            true,
            json!({"id":string,"property":string}),
            &["id", "property"],
            json!({"type":"object"}),
            "store_fill_cell_keep",
            keep,
        ),
        definition(
            "library.fill.againIds",
            "Read refill source ids",
            "Synchronise provenance and read stale cells for an explicit recipe and optional source scope; includeEdited defaults to false.",
            true,
            json!({"recipeId":string,"ids":{"type":["array","null"],"items":string},"includeEdited":{"type":["boolean","null"]}}),
            &["recipeId"],
            json!({"type":"array","items":string}),
            "store_fill_again_ids",
            again_ids,
        ),
    ]
}
