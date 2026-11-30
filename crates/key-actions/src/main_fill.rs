//! Main's existing provider driver owns scheduling, secrets and abort signals. These
//! typed intents prepare calls to it; desktop execution must never bypass that driver. The
//! rest of `fill.*` is org.key.fill's (plugins/org.key.fill/manifest.json); the recipe
//! envelope here mirrors its recipe schema.
use crate::Target;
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
fn recipe_schema() -> Value {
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
fn scope_schema() -> Value {
    json!({"ids":{"type":["array","null"],"items":{"type":"string"}},
        "all":{"type":["boolean","null"]},"collectionId":{"type":["string","null"]},
        "again":{"type":["boolean","null"]}})
}
fn definition(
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

input!(Start, start, "fill_start", {
    recipe: Recipe, ids: Option<Vec<String>>, all: Option<bool>, collection_id: Option<String>,
    again: Option<bool>, sample: Option<bool>, auto: Option<bool>,
});
input!(Pause, pause, "fill_pause", { run_id: String, });
input!(Resume, resume, "fill_resume", { run_id: String, });
input!(Cancel, cancel, "fill_cancel", { run_id: String, });
input!(Active, active, "fill_active", {});

pub(crate) fn definitions() -> Vec<Definition> {
    let mut params = scope_schema();
    params["recipe"] = recipe_schema();
    params["sample"] = json!({"type":["boolean","null"]});
    params["auto"] = json!({"type":["boolean","null"]});
    let mut start = definition(
        "fill.driver.start",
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
    let mut definitions = vec![start];
    for (name, title, description, command, prepare) in [
        (
            "fill.driver.pause",
            "Pause fill run",
            "Abort the named run's in-flight provider work before persisting paused status through the existing driver.",
            "fill_pause",
            pause as fn(_) -> _,
        ),
        (
            "fill.driver.resume",
            "Resume fill run",
            "Persist running status and resume the named run through the existing driver, retaining its duplicate-driver guard.",
            "fill_resume",
            resume as fn(_) -> _,
        ),
        (
            "fill.driver.cancel",
            "Cancel fill run",
            "Abort the named run's in-flight provider work before persisting cancelled status through the existing driver.",
            "fill_cancel",
            cancel as fn(_) -> _,
        ),
    ] {
        let mut def = definition(
            name,
            title,
            description,
            true,
            json!({"runId":{"type":"string"}}),
            &["runId"],
            json!({"type":"object"}),
            command,
            prepare,
        );
        def.spec.target = Target::Main;
        definitions.push(def);
    }
    let mut active = definition(
        "fill.driver.active",
        "Get active fill runs",
        "Return the named workspace's active driver summaries. The first call watches automatic recipes and resumes persisted running runs after restart; discovery can start provider work.",
        true,
        json!({}),
        &[],
        json!({"type":"array","items":{"type":"object"}}),
        "fill_active",
        active,
    );
    active.spec.target = Target::Main;
    definitions.push(active);
    definitions
}
