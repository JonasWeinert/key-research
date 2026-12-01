//! Typed hygiene inputs; the existing host owns transactions, origins, worker wakeups
//! and merge aliases. Retain the original JSON after validation to preserve defaults.
use crate::desktop::{Definition, input, spec};
use serde::Deserialize;
use serde_json::{Map, Value, json};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[allow(dead_code)]
pub struct BatchEdit {
    #[serde(default)]
    patch: Map<String, Value>,
    #[serde(default)]
    tags_add: Vec<String>,
    #[serde(default)]
    tags_remove: Vec<String>,
    #[serde(default)]
    collections_add: Vec<String>,
    #[serde(default)]
    collections_remove: Vec<String>,
    #[serde(default)]
    formulas: Map<String, Value>,
    #[serde(default = "yes")]
    by_hand: bool,
}
fn yes() -> bool {
    true
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
pub struct MergeRequest {
    keep: String,
    others: Vec<String>,
    #[serde(default)]
    fields: Map<String, Value>,
}
input!(SourceEdit, source_edit, "store_edit", { ids: Vec<String>, edit: BatchEdit, label: Option<String>, });
input!(Duplicates, duplicates, "store_duplicates", { with_sources: Option<bool>, });
input!(
    DuplicateSummary,
    duplicate_summary,
    "store_duplicates_summary",
    {}
);
input!(MergePreview, merge_preview, "store_merge_preview", { ids: Vec<String>, keep: Option<String>, });
input!(MergeApply, merge_apply, "store_merge_sources", { request: MergeRequest, });
input!(MergeExact, merge_exact, "store_merge_exact", {});
input!(Distinct, distinct, "store_mark_distinct", { ids: Vec<String>, });
input!(LinkVersions, link_versions, "store_link_versions", { ids: Vec<String>, linked: Option<bool>, });
input!(Versions, versions, "store_versions", { id: String, });

pub(crate) fn object(properties: Value, required: &[&str]) -> Value {
    json!({"type":"object","properties":properties,"required":required,"additionalProperties":false})
}
pub(crate) fn strings() -> Value {
    json!({"type":"array","items":{"type":"string"}})
}
pub(crate) fn operation() -> Value {
    json!({"type":"object","properties":{"affected":{"type":"integer","minimum":0},"entry":{"type":["object","null"]}},"required":["affected","entry"]})
}
pub(crate) fn definitions() -> Vec<Definition> {
    let ids = strings();
    let string = json!({"type":"string"});
    let nullable_string = json!({"type":["string","null"]});
    let boolean = json!({"type":["boolean","null"]});
    let map = json!({"type":"object"});
    let edit = object(
        json!({"patch":map,"tagsAdd":ids,"tagsRemove":ids,
        "collectionsAdd":ids,"collectionsRemove":ids,"formulas":map,"byHand":{"type":"boolean"}}),
        &[],
    );
    let request = object(
        json!({"keep":string,"others":ids,"fields":map}),
        &["keep", "others"],
    );
    // Each route is still a specific function, never an arbitrary-command escape hatch.
    macro_rules! action {
        ($name:literal, $title:literal, $description:literal, $mutates:expr, $props:expr, $required:expr, $result:expr, $command:literal, $run:ident) => {
            Definition {
                spec: spec(
                    $name,
                    $title,
                    $description,
                    $mutates,
                    $props,
                    $required,
                    $result,
                ),
                command: $command,
                prepare: $run,
            }
        };
    }
    vec![
        action!(
            "library.source.update",
            "Update sources",
            "Apply one journaled edit to explicit sources (one or many): a field patch, tags and collections added or removed, formulas; byHand journals manual edits and marks field origins (omitted: manual field-origin tracking is retained). label names the undo step.",
            true,
            json!({"ids":ids,"edit":edit,"label":nullable_string}),
            &["ids", "edit"],
            operation(),
            "store_edit",
            source_edit
        ),
        action!(
            "library.duplicate.list",
            "List duplicate groups",
            "Compare existing sources; withSources defaults to true, including merge candidates and versions.",
            false,
            json!({"withSources":boolean}),
            &[],
            map.clone(),
            "store_duplicates",
            duplicates
        ),
        action!(
            "library.duplicate.summary",
            "Duplicate summary",
            "Read the cached duplicate count and wake its existing background refresh; pending is true before the first count.",
            false,
            json!({}),
            &[],
            map.clone(),
            "store_duplicates_summary",
            duplicate_summary
        ),
        action!(
            "library.merge.preview",
            "Preview source merge",
            "Read fields, tags, collections and attachment counts before merging; keep optionally chooses the retained source.",
            false,
            json!({"ids":ids,"keep":nullable_string}),
            &["ids"],
            map.clone(),
            "store_merge_preview",
            merge_preview
        ),
        action!(
            "library.merge.apply",
            "Merge sources",
            "Merge explicit sources into keep through the existing journal, attachment transfer and source-alias path.",
            true,
            json!({"request":request}),
            &["request"],
            operation(),
            "store_merge_sources",
            merge_apply
        ),
        action!(
            "library.merge.exact",
            "Merge exact duplicates",
            "Merge the workspace's exact duplicate groups through the existing undoable operation.",
            true,
            json!({}),
            &[],
            operation(),
            "store_merge_exact",
            merge_exact
        ),
        action!(
            "library.duplicate.markDistinct",
            "Mark sources distinct",
            "Record explicit sources as distinct works using the existing undoable duplicate decision.",
            true,
            json!({"ids":ids}),
            &["ids"],
            operation(),
            "store_mark_distinct",
            distinct
        ),
        action!(
            "library.version.link",
            "Link source versions",
            "Link explicit sources as versions; linked defaults to true, false removes the relation.",
            true,
            json!({"ids":ids,"linked":boolean}),
            &["ids"],
            operation(),
            "store_link_versions",
            link_versions
        ),
        action!(
            "library.version.list",
            "List source versions",
            "Read the existing versions of an explicit source.",
            false,
            json!({"id":string}),
            &["id"],
            json!({"type":"array","items":crate::library::source_result()}),
            "store_versions",
            versions
        ),
    ]
}
