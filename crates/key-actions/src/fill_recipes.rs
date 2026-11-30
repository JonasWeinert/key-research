//! Recipe envelopes mirror the store's defaultable fields. Validation/normalisation stays
//! in key-store; typed preparation preserves the original JSON, without filling defaults.
use crate::desktop::{Definition, input, spec};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
#[allow(dead_code)]
pub struct Rule {
    kind: String,
    formula: String,
    pattern: String,
    input: String,
}
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
#[allow(dead_code)]
pub struct Recipe {
    id: String,
    name: String,
    description: String,
    property: String,
    shape: String,
    options: Vec<String>,
    method: String,
    task: String,
    instruction: String,
    inputs: Vec<String>,
    sections: Vec<String>,
    rule: Rule,
    auto: bool,
    auto_since: i64,
    refill: bool,
    budget: usize,
    on_change: String,
    daily_tokens: u64,
}
input!(Recipes, recipes, "store_fill_recipes", {});
input!(Starters, starters, "store_fill_starters", {});
input!(Save, save, "store_fill_recipe_save", { recipe: Recipe, });
input!(Delete, delete, "store_fill_recipe_delete", { id: String, });
input!(Export, export, "store_fill_recipe_export", { recipe: Recipe, });
input!(Import, import, "store_fill_recipe_import", { text: String, });
input!(Validate, validate, "store_fill_validate", { recipe: Recipe, });
input!(Estimate, estimate, "store_fill_estimate", {
    recipe: Recipe, ids: Option<Vec<String>>, all: Option<bool>,
    collection_id: Option<String>, again: Option<bool>,
});

pub(crate) fn recipe_schema() -> Value {
    let string = json!({"type":"string"});
    let strings = json!({"type":"array","items":string});
    json!({"type":"object","additionalProperties":false,"properties":{
        "id":string,"name":string,"description":string,"property":string,"shape":string,
        "options":strings,"method":string,"task":string,"instruction":string,"inputs":strings,
        "sections":strings,"rule":{"type":"object","additionalProperties":false,"properties":{
            "kind":string,"formula":string,"pattern":string,"input":string}},
        "auto":{"type":"boolean"},"autoSince":{"type":"integer"},"refill":{"type":"boolean"},
        "budget":{"type":"integer","minimum":0},"onChange":string,"dailyTokens":{"type":"integer","minimum":0}
    }})
}
pub(crate) fn scope_schema() -> Value {
    json!({"ids":{"type":["array","null"],"items":{"type":"string"}},
        "all":{"type":["boolean","null"]},"collectionId":{"type":["string","null"]},
        "again":{"type":["boolean","null"]}})
}
pub(crate) fn definition(
    name: &str,
    title: &str,
    description: &str,
    mutates: bool,
    properties: Value,
    required: &[&str],
    result: Value,
    command: &'static str,
    prepare: fn(Value) -> Result<crate::PreparedCall, String>,
) -> Definition {
    Definition {
        spec: spec(
            name,
            title,
            description,
            mutates,
            properties,
            required,
            result,
        ),
        command,
        prepare,
    }
}
pub(crate) fn definitions() -> Vec<Definition> {
    let recipe = recipe_schema();
    let mut estimate_params = scope_schema();
    estimate_params["recipe"] = recipe.clone();
    vec![
        definition(
            "library.fill.recipes",
            "List fill recipes",
            "Read saved recipes in the existing update order.",
            false,
            json!({}),
            &[],
            json!({"type":"array","items":{"type":"object"}}),
            "store_fill_recipes",
            recipes,
        ),
        definition(
            "library.fill.starters",
            "List starter recipes",
            "Read Key's built-in fill recipe gallery without saving it.",
            false,
            json!({}),
            &[],
            json!({"type":"array","items":{"type":"object"}}),
            "store_fill_starters",
            starters,
        ),
        definition(
            "library.fill.recipe.save",
            "Save fill recipe",
            "Validate and save an explicit recipe, retaining automatic-fill dates and cell invalidation in the store.",
            true,
            json!({"recipe":recipe}),
            &["recipe"],
            json!({"type":"object"}),
            "store_fill_recipe_save",
            save,
        ),
        definition(
            "library.fill.recipe.delete",
            "Delete fill recipe",
            "Delete an explicit saved recipe; existing run snapshots and answers remain.",
            true,
            json!({"id":{"type":"string"}}),
            &["id"],
            json!({"type":"null"}),
            "store_fill_recipe_delete",
            delete,
        ),
        definition(
            "library.fill.recipe.export",
            "Export fill recipe",
            "Validate a recipe and return shareable JSON text without ids or automatic-fill dates.",
            false,
            json!({"recipe":recipe}),
            &["recipe"],
            json!({"type":"object","properties":{"text":{"type":"string"}},"required":["text"]}),
            "store_fill_recipe_export",
            export,
        ),
        definition(
            "library.fill.recipe.import",
            "Import fill recipe",
            "Validate shared recipe text, assigning a fresh id and disabling automatic filling; does not save it.",
            false,
            json!({"text":{"type":"string"}}),
            &["text"],
            json!({"type":"object"}),
            "store_fill_recipe_import",
            import,
        ),
        definition(
            "library.fill.recipe.validate",
            "Validate fill recipe",
            "Return the store's validated recipe and defaults without saving it.",
            false,
            json!({"recipe":recipe}),
            &["recipe"],
            json!({"type":"object"}),
            "store_fill_validate",
            validate,
        ),
        definition(
            "library.fill.estimate",
            "Estimate fill run",
            "Estimate eligible sources and tokens with existing scope rules: nonempty ids, else all, else collection, else empty. again may synchronise cell provenance; no provider is called.",
            true,
            estimate_params,
            &["recipe"],
            json!({"type":"object"}),
            "store_fill_estimate",
            estimate,
        ),
    ]
}
