//! Tag plans and operations are validated here and executed by key-store's existing
//! planner, prediction, journal and index code. User values and tree metadata stay JSON.
use crate::{
    PreparedCall, WorkspaceId,
    desktop::{Definition, spec},
    hygiene::{object, strings},
};
use serde::Deserialize;
use serde_json::{Map, Value, json};

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
pub struct Replace {
    from: String,
    #[serde(default)]
    to: Vec<String>,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[allow(dead_code)]
pub struct Property {
    name: String,
    config: Map<String, Value>,
    values: Vec<(String, Value)>,
    #[serde(default)]
    remove_tags: bool,
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
pub struct Operation {
    #[serde(default)]
    replace: Vec<Replace>,
    #[serde(default)]
    tree: Map<String, Value>,
    #[serde(default)]
    property: Option<Property>,
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
pub struct Split {
    tag: String,
    path: Vec<String>,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PropertyType {
    Boolean,
    Select,
}
#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
#[allow(dead_code)]
pub enum Plan {
    Merge {
        from: Vec<String>,
        to: String,
    },
    Nest {
        parent: String,
        children: Vec<String>,
        #[serde(rename = "renameParent")]
        rename_parent: Option<String>,
    },
    Hierarchy {
        splits: Vec<Split>,
    },
    Property {
        name: String,
        #[serde(rename = "propertyType")]
        property_type: PropertyType,
        values: Vec<(String, Value)>,
        #[serde(rename = "removeTags")]
        remove_tags: bool,
    },
    Delete {
        tags: Vec<String>,
    },
    Rename {
        tag: String,
        to: String,
    },
    Unnest {
        tags: Vec<String>,
    },
    Color {
        tags: Vec<String>,
        color: Option<String>,
    },
}
macro_rules! input {
    ($name:ident, $run:ident, $command:literal, {$($fields:tt)*}) => {
        #[derive(Debug, Deserialize)]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        #[allow(dead_code)]
        pub struct $name { pub workspace_id: WorkspaceId, $($fields)* }
        pub fn $run(mut params: Value) -> Result<PreparedCall, String> {
            let input: $name = serde_json::from_value(params.clone()).map_err(|e| e.to_string())?;
            params.as_object_mut().unwrap().remove("workspaceId");
            Ok(PreparedCall::new(input.workspace_id, $command, params))
        }
    }
}
input!(Index, index, "store_tag_index", {});
input!(Suggestions, suggestions, "store_tag_suggestions", { dismissed: Option<Vec<String>>, max_themes: Option<usize>, });
input!(ConvertDefaults, convert_defaults, "store_tag_convert_defaults", { tags: Vec<String>, });
input!(PlanRequest, plan, "store_tag_plan", { plan: Plan, });
input!(Apply, apply, "store_tag_apply_many", { operations: Vec<Operation>, label: Option<String>, with_index: Option<bool>, });

fn pairs() -> Value {
    json!({"type":"array","items":{"type":"array","prefixItems":[{"type":"string"},{}],"minItems":2,"maxItems":2}})
}
fn operation_schema() -> Value {
    let property = object(
        json!({"name":{"type":"string"},"config":{"type":"object"},"values":pairs(),"removeTags":{"type":"boolean"}}),
        &["name", "config", "values"],
    );
    let mut nullable_property = property;
    nullable_property["type"] = json!(["object", "null"]);
    object(
        json!({"replace":{"type":"array","items":object(json!({"from":{"type":"string"},"to":strings()}), &["from"])},"tree":{"type":"object"},"property":nullable_property}),
        &[],
    )
}
fn plan_schema() -> Value {
    let string = json!({"type":"string"});
    let variants = [
        (
            "merge",
            json!({"from":strings(),"to":string}),
            vec!["from", "to"],
        ),
        (
            "nest",
            json!({"parent":string,"children":strings(),"renameParent":{"type":["string","null"]}}),
            vec!["parent", "children"],
        ),
        (
            "hierarchy",
            json!({"splits":{"type":"array","items":object(json!({"tag":string,"path":strings()}), &["tag","path"])}}),
            vec!["splits"],
        ),
        (
            "property",
            json!({"name":string,"propertyType":{"type":"string","enum":["boolean","select"]},"values":pairs(),"removeTags":{"type":"boolean"}}),
            vec!["name", "propertyType", "values", "removeTags"],
        ),
        ("delete", json!({"tags":strings()}), vec!["tags"]),
        (
            "rename",
            json!({"tag":string,"to":string}),
            vec!["tag", "to"],
        ),
        ("unnest", json!({"tags":strings()}), vec!["tags"]),
        (
            "color",
            json!({"tags":strings(),"color":{"type":["string","null"]}}),
            vec!["tags"],
        ),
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
    let map = json!({"type":"object"});
    vec![
        Definition {
            spec: spec(
                "library.tags.index",
                "Tag index",
                "Read the workspace's existing tags, per-source memberships and tag tree.",
                false,
                json!({}),
                &[],
                map.clone(),
            ),
            command: "store_tag_index",
            prepare: index,
        },
        Definition {
            spec: spec(
                "library.tags.suggestions",
                "Suggest tag changes",
                "Read the existing Rust analysis and planned changes; omitted or null dismissed uses stored dismissals and maxThemes retains the host default.",
                false,
                json!({"dismissed":{"type":["array","null"],"items":{"type":"string"}},"maxThemes":{"type":["integer","null"],"minimum":0}}),
                &[],
                json!({"type":"array","items":map}),
            ),
            command: "store_tag_suggestions",
            prepare: suggestions,
        },
        Definition {
            spec: spec(
                "library.tags.convertDefaults",
                "Tag conversion defaults",
                "Read the existing suggested property name and values for explicit tags.",
                false,
                json!({"tags":strings()}),
                &["tags"],
                map.clone(),
            ),
            command: "store_tag_convert_defaults",
            prepare: convert_defaults,
        },
        Definition {
            spec: spec(
                "library.tags.plan",
                "Plan a tag change",
                "Validate an explicit tag plan against the current index and return its operation, preview and prediction without applying it.",
                false,
                json!({"plan":plan_schema()}),
                &["plan"],
                map.clone(),
            ),
            command: "store_tag_plan",
            prepare: plan,
        },
        Definition {
            spec: spec(
                "library.tags.apply",
                "Apply tag operations",
                "Apply explicit tag operations as one existing journal entry; withIndex defaults to false, true includes the changed index or tree.",
                true,
                json!({"operations":{"type":"array","items":operation_schema()},"label":{"type":["string","null"]},"withIndex":{"type":["boolean","null"]}}),
                &["operations"],
                map,
            ),
            command: "store_tag_apply_many",
            prepare: apply,
        },
    ]
}
