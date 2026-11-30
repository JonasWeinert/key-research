//! Legacy per-property fill primitives. The existing host owns validation and storage.
use crate::desktop::{Definition, input, spec};
use serde::Deserialize;
use serde_json::{Value, json};

input!(RecipeGet, recipe_get, "workspace_agent_property", { name: String, });
input!(RecipeSave, recipe_save, "workspace_save_agent_property", {
    name: String,
    // Explicit null is data; omission is not an instruction to save a null config.
    #[serde(deserialize_with = "Value::deserialize")]
    config: Value,
});
input!(Context, context, "workspace_agent_context", { hash: String, inputs: Vec<String>, });
#[derive(Debug, Deserialize)]
#[serde(untagged)]
#[allow(dead_code)]
pub enum ProposalValue {
    Text(String),
    Number(serde_json::Number),
    Boolean(bool),
}
input!(Apply, apply, "workspace_apply_property_proposal", {
    hash: String, name: String, value: ProposalValue,
    #[serde(deserialize_with = "Value::deserialize")]
    expected_value: Value,
    #[serde(deserialize_with = "Value::deserialize")]
    provenance: Value,
});
input!(CopyKnown, copy_known, "workspace_fill_known_property", { hashes: Vec<String>, name: String, input: String, });

pub(crate) fn definitions() -> Vec<Definition> {
    let string = json!({"type":"string"});
    vec![
        Definition {
            spec: spec(
                "library.propertyFill.apply",
                "Apply guarded property proposal",
                "Apply an explicit scalar only while the stored property equals expectedValue, and retain the supplied provenance. Source ids and file hashes keep the existing host compatibility/fallback, select-option synchronization and transaction behavior; no new undo entry is added.",
                true,
                json!({"hash":string,"name":string,"value":{"type":["string","number","boolean"]},"expectedValue":{},"provenance":{}}),
                &["hash", "name", "value", "expectedValue", "provenance"],
                json!({"type":"null"}),
            ),
            command: "workspace_apply_property_proposal",
            prepare: apply,
        },
        Definition {
            spec: spec(
                "library.propertyFill.copyKnown",
                "Copy known metadata to property",
                "Copy known title/authors/year/pageCount into empty properties, retaining the existing ordered first-100 source-hash handling, duplicate/missing skips and metadata validation. Existing values are preserved; no provider or inference is run and no new undo behavior is introduced.",
                true,
                json!({"hashes":{"type":"array","items":string},"name":string,"input":string}),
                &["hashes", "name", "input"],
                json!({"type":"object","properties":{"filled":{"type":"integer","minimum":0},"skipped":{"type":"integer","minimum":0},"method":string},"required":["filled","skipped","method"]}),
            ),
            command: "workspace_fill_known_property",
            prepare: copy_known,
        },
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
