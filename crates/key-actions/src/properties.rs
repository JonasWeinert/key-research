//! Workspace property definitions and select options reuse the existing store handlers.
use crate::desktop::{Definition, input, spec};
use serde_json::{Map, Value, json};

input!(List, list, "workspace_attributes", {});
input!(Save, save, "workspace_save_attribute", { name: String, config: Map<String, Value>, });
input!(Rename, rename, "workspace_rename_attribute", { name: String, new_name: String, });
input!(Delete, delete, "workspace_delete_attribute", { name: String, delete_values: Option<bool>, });
input!(Options, options, "store_property_options", { name: String, });
input!(RenameOption, rename_option, "store_rename_property_option", { name: String, from: String, to: String, });

pub(crate) fn definitions() -> Vec<Definition> {
    let string = json!({"type":"string"});
    // Configurations are extensible store data, not action envelope fields.
    let definition = json!({"type":"object","properties":{"name":string},"required":["name"]});
    vec![
        Definition {
            spec: spec(
                "library.properties.list",
                "List workspace properties",
                "Read shared property definitions, including their existing configuration and inferred formula types.",
                false,
                json!({}),
                &[],
                json!({"type":"array","items":definition.clone()}),
            ),
            command: "workspace_attributes",
            prepare: list,
        },
        Definition {
            spec: spec(
                "library.properties.save",
                "Save workspace property",
                "Save an explicit property configuration through the existing validation, select-option and formula synchronization paths.",
                true,
                json!({"name":string,"config":{"type":"object"}}),
                &["name", "config"],
                json!({"type":"null"}),
            ),
            command: "workspace_save_attribute",
            prepare: save,
        },
        Definition {
            spec: spec(
                "library.properties.rename",
                "Rename workspace property",
                "Rename an explicit property and its stored values, formula references, recipes and provenance through the existing store transaction.",
                true,
                json!({"name":string,"newName":string}),
                &["name", "newName"],
                json!({"type":"object","properties":{"attribute":definition},"required":["attribute"]}),
            ),
            command: "workspace_rename_attribute",
            prepare: rename,
        },
        Definition {
            spec: spec(
                "library.properties.delete",
                "Delete workspace property",
                "Delete an explicit property definition; deleteValues defaults to false and retains stored values.",
                true,
                json!({"name":string,"deleteValues":{"type":["boolean","null"]}}),
                &["name"],
                json!({"type":"integer","minimum":0}),
            ),
            command: "workspace_delete_attribute",
            prepare: delete,
        },
        Definition {
            spec: spec(
                "library.properties.options",
                "List property options",
                "Read an explicit select property's options in stored order, including source counts.",
                false,
                json!({"name":string}),
                &["name"],
                json!({"type":"array","items":{"type":"object","properties":{"id":string,"value":string,"position":{"type":"integer"},"count":{"type":"integer"}},"required":["id","value","position","count"]}}),
            ),
            command: "store_property_options",
            prepare: options,
        },
        Definition {
            spec: spec(
                "library.properties.renameOption",
                "Rename property option",
                "Rename one explicit select option, updating stored values; renaming to an existing option merges them through the existing transaction.",
                true,
                json!({"name":string,"from":string,"to":string}),
                &["name", "from", "to"],
                json!({"type":"integer","minimum":0}),
            ),
            command: "store_rename_property_option",
            prepare: rename_option,
        },
    ]
}
