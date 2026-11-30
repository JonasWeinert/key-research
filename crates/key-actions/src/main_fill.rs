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
    let mut definitions = vec![start];
    for (name, title, description, command, prepare) in [
        (
            "workspace.fill.pause",
            "Pause fill run",
            "Abort the named run's in-flight provider work before persisting paused status through the existing driver.",
            "fill_pause",
            pause as fn(_) -> _,
        ),
        (
            "workspace.fill.resume",
            "Resume fill run",
            "Persist running status and resume the named run through the existing driver, retaining its duplicate-driver guard.",
            "fill_resume",
            resume as fn(_) -> _,
        ),
        (
            "workspace.fill.cancel",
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
        "workspace.fill.active",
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
