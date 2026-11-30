//! Legacy per-property fill primitives. The existing host owns validation and storage.
use crate::desktop::{Definition, input, spec};
use serde_json::{Value, json};

input!(RecipeGet, recipe_get, "workspace_agent_property", { name: String, });
input!(RecipeSave, recipe_save, "workspace_save_agent_property", {
    name: String,
    // Explicit null is data; omission is not an instruction to save a null config.
    #[serde(deserialize_with = "Value::deserialize")]
    config: Value,
});
input!(Context, context, "workspace_agent_context", { hash: String, inputs: Vec<String>, });

pub(crate) fn definitions() -> Vec<Definition> {
    let string = json!({"type":"string"});
    vec![
        Definition {
            spec: spec(
                "library.propertyFill.context",
                "Read property fill inputs",
                "Read explicitly requested stored metadata or leading text for a source id or file hash, retaining the existing legacy-library fallback and per-handler input/text limits. Input names and order reach the original handler unchanged; no extraction or provider is started.",
                false,
                json!({"hash":string,"inputs":{"type":"array","items":string}}),
                &["hash", "inputs"],
                json!({"type":"object"}),
            ),
            command: "workspace_agent_context",
            prepare: context,
        },
        Definition {
            spec: spec(
                "library.propertyFill.recipe.get",
                "Read property fill instructions",
                "Read the legacy per-property fill configuration by its exact name; a missing configuration returns null. This is separate from the newer fill-run recipes.",
                false,
                json!({"name":string}),
                &["name"],
                json!({"type":["object","null"]}),
            ),
            command: "workspace_agent_property",
            prepare: recipe_get,
        },
        Definition {
            spec: spec(
                "library.propertyFill.recipe.save",
                "Save property fill instructions",
                "Save the legacy per-property fill configuration through the existing prompt/input validation and name normalization. Configuration JSON remains store data, including extension fields; this does not run a provider or start a fill run.",
                true,
                json!({"name":string,"config":{}}),
                &["name", "config"],
                json!({"type":"null"}),
            ),
            command: "workspace_save_agent_property",
            prepare: recipe_save,
        },
    ]
}
