//! Main's existing provider driver owns scheduling, secrets and abort signals. These
//! typed intents prepare calls to it; desktop execution must never bypass that driver.
use crate::Target;
use crate::desktop::{Definition, input};
use crate::fill_recipes::{Recipe, definition, recipe_schema, scope_schema};
use serde_json::json;

input!(Start, start, "fill_start", {
    recipe: Recipe, ids: Option<Vec<String>>, all: Option<bool>, collection_id: Option<String>,
    again: Option<bool>, sample: Option<bool>, auto: Option<bool>,
});

pub(crate) fn definitions() -> Vec<Definition> {
    let mut params = scope_schema();
    params["recipe"] = recipe_schema();
    params["sample"] = json!({"type":["boolean","null"]});
    params["auto"] = json!({"type":["boolean","null"]});
    let mut start = definition(
        "workspace.fill.start",
        "Start fill run",
        "Create a run in the named workspace and start main's existing background driver. Uses configured provider/model credentials for AI recipes, or the local rule path for rule recipes; returns the stored summary before completion.",
        true,
        params,
        &["recipe"],
        json!({"type":"object"}),
        "fill_start",
        start,
    );
    start.spec.target = Target::Main;
    vec![start]
}
