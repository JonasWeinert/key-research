//! Query contracts mirror key-store's ListQuery/Filter without linking its storage engine.
//! Validation retains the caller's exact JSON, including explicit false/null and sort order.
use crate::{
    PreparedCall, WorkspaceId,
    desktop::{Definition, spec},
    library::source_result,
};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[allow(dead_code)]
struct Filter {
    field: String,
    value: String,
    op: Option<String>,
    key: Option<String>,
    #[serde(default)]
    negate: bool,
    #[serde(default)]
    any: Vec<Filter>,
    value_type: Option<String>,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[allow(dead_code)]
struct SortKey {
    field: String,
    #[serde(default)]
    descending: bool,
}
macro_rules! query_params {
    ($name:ident { $($extra:tt)* }) => {
        #[derive(Debug, Deserialize)]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        #[allow(dead_code)]
        pub struct $name {
            pub workspace_id: WorkspaceId,
            collection_id: Option<String>, tag: Option<String>, kind: Option<String>,
            item_type: Option<String>, scope: Option<String>, ids: Option<Vec<String>>,
            text: Option<String>, year_from: Option<i64>, year_to: Option<i64>,
            sort: Option<String>, group: Option<String>, limit: Option<usize>,
            #[serde(default)] tag_exact: bool,
            #[serde(default)] descending: bool,
            #[serde(default)] filters: Vec<Filter>,
            #[serde(default)] sorts: Vec<SortKey>,
            #[serde(default)] offset: usize,
            $($extra)*
        }
    }
}
query_params!(SourceList {});
query_params!(SourceSearch { mode: Option<String>, passages_per_source: Option<usize>, });

fn call(workspace: WorkspaceId, command: &'static str, mut params: Value) -> PreparedCall {
    params.as_object_mut().unwrap().remove("workspaceId");
    PreparedCall::new(workspace, command, params)
}
pub fn source_list(params: Value) -> Result<PreparedCall, String> {
    let input: SourceList = serde_json::from_value(params.clone()).map_err(|e| e.to_string())?;
    Ok(call(input.workspace_id, "store_sources", params))
}
pub fn facets(params: Value) -> Result<PreparedCall, String> {
    let input: SourceList = serde_json::from_value(params.clone()).map_err(|e| e.to_string())?;
    Ok(call(input.workspace_id, "store_facets", params))
}
pub fn source_search(params: Value) -> Result<PreparedCall, String> {
    let input: SourceSearch = serde_json::from_value(params.clone()).map_err(|e| e.to_string())?;
    if input.text.is_none() {
        return Err("text must be a string".into());
    }
    Ok(call(input.workspace_id, "store_search", params))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SourceCreate {
    workspace_id: WorkspaceId,
    source: Draft,
}
#[derive(Debug, Deserialize)]
#[allow(dead_code)]
struct Draft {
    kind: String,
    // Source metadata is extensible document data, as with source.update.patch.
    #[serde(flatten)]
    metadata: serde_json::Map<String, Value>,
}
pub fn source_create(params: Value) -> Result<PreparedCall, String> {
    let input: SourceCreate = serde_json::from_value(params.clone()).map_err(|e| e.to_string())?;
    let _ = input.source;
    Ok(call(input.workspace_id, "store_create", params))
}
fn filter_schema() -> Value {
    json!({"type":"object","properties":{
        "field":{"type":"string"},"value":{"type":"string"},
        "op":{"type":["string","null"]},"key":{"type":["string","null"]},
        "valueType":{"type":["string","null"]},"negate":{"type":"boolean"},
        "any":{"type":"array","items":{"$ref":"#/$defs/filter"}}
    },"required":["field","value"],"additionalProperties":false})
}
fn query_schema() -> Value {
    let mut props = json!({});
    for key in [
        "collectionId",
        "tag",
        "kind",
        "itemType",
        "scope",
        "text",
        "sort",
        "group",
    ] {
        props[key] = json!({"type":["string","null"]});
    }
    for key in ["yearFrom", "yearTo"] {
        props[key] = json!({"type":["integer","null"]});
    }
    for key in ["limit"] {
        props[key] = json!({"type":["integer","null"],"minimum":0});
    }
    props["offset"] = json!({"type":"integer","minimum":0});
    for key in ["tagExact", "descending"] {
        props[key] = json!({"type":"boolean"});
    }
    props["ids"] = json!({"type":["array","null"],"items":{"type":"string"}});
    props["filters"] = json!({"type":"array","items":{"$ref":"#/$defs/filter"}});
    props["sorts"] = json!({"type":"array","items":{"type":"object","properties":{"field":{"type":"string"},"descending":{"type":"boolean"}},"required":["field"],"additionalProperties":false}});
    props
}
pub(crate) fn definitions() -> Vec<Definition> {
    let mut search = query_schema();
    search["text"] = json!({"type":"string"});
    search["mode"] = json!({"type":["string","null"]});
    search["passagesPerSource"] = json!({"type":["integer","null"],"minimum":0});
    let page = json!({"type":"object","properties":{"items":{"type":"array","items":source_result()},"total":{"type":"integer"},"nextOffset":{"type":["integer","null"]}},"required":["items","total","nextOffset"]});
    let mut definitions = vec![
        Definition {
            spec: spec(
                "library.source.list",
                "List sources",
                "Read one workspace's paged sources using the existing filters, ordered sorts and grouping.",
                false,
                query_schema(),
                &[],
                page,
            ),
            command: "store_sources",
            prepare: source_list,
        },
        Definition {
            spec: spec(
                "library.source.facets",
                "Library facets",
                "Count existing source facets using the same explicit query as the library.",
                false,
                query_schema(),
                &[],
                json!({"type":"object"}),
            ),
            command: "store_facets",
            prepare: facets,
        },
        Definition {
            spec: spec(
                "library.source.search",
                "Search sources and notes",
                "Run the existing keyword, semantic or hybrid search with explicit filters and passage limits.",
                false,
                search,
                &["text"],
                json!({"type":"object"}),
            ),
            command: "store_search",
            prepare: source_search,
        },
        Definition {
            spec: spec(
                "library.source.create",
                "Create source",
                "Create an ordinary source through the existing handler and its indexing and enrichment wakeups. Metadata remains extensible.",
                true,
                json!({"source":{"type":"object","properties":{"kind":{"type":"string"}},"required":["kind"]}}),
                &["source"],
                source_result(),
            ),
            command: "store_create",
            prepare: source_create,
        },
    ];
    for definition in &mut definitions[..3] {
        definition.spec.params["$defs"] = json!({"filter":filter_schema()});
    }
    definitions
}
