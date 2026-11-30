//! Typed hygiene inputs; the existing host owns transactions, origins, worker wakeups
//! and merge aliases. Retain the original JSON after validation to preserve defaults.
use crate::{
    PreparedCall, WorkspaceId,
    desktop::{Definition, spec},
};
use serde::Deserialize;
use serde_json::{Map, Value, json};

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
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
pub struct MetadataChange {
    id: String,
    fields: Map<String, Value>,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[allow(dead_code)]
pub struct Published {
    doi: String,
    title: Option<String>,
    venue: Option<String>,
    year: Option<i64>,
    source_id: Option<String>,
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
input!(MetadataPreview, metadata_preview, "store_refresh_metadata", { ids: Vec<String>, });
input!(MetadataApply, metadata_apply, "store_apply_metadata", { items: Vec<MetadataChange>, });
input!(AddPublished, add_published, "store_add_published", { id: String, published: Published, });
input!(Retractions, retractions, "store_retractions", {});
input!(
    RetractionsSeen,
    retractions_seen,
    "store_retractions_seen",
    {}
);
input!(RetractionDismiss, retraction_dismiss, "store_retraction_dismiss", { ids: Vec<String>, dismissed: Option<bool>, });
input!(RetractionCheck, retraction_check, "store_retraction_check", { ids: Option<Vec<String>>, });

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
    let published = object(
        json!({"doi":string,"title":nullable_string,"venue":nullable_string,
        "year":{"type":["integer","null"]},"sourceId":nullable_string}),
        &["doi"],
    );
    let changes =
        json!({"type":"array","items":object(json!({"id":string,"fields":map}), &["id","fields"])});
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
            "library.source.edit",
            "Edit selected sources",
            "Apply one journaled batch edit to explicit sources; omitted byHand retains manual field-origin tracking.",
            true,
            json!({"ids":ids,"edit":edit,"label":nullable_string}),
            &["ids", "edit"],
            operation(),
            "store_edit",
            source_edit
        ),
        action!(
            "library.duplicates.list",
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
            "library.duplicates.summary",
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
            "library.duplicates.distinct",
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
            "library.versions.link",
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
            "library.versions.list",
            "List source versions",
            "Read the existing versions of an explicit source.",
            false,
            json!({"id":string}),
            &["id"],
            json!({"type":"array","items":crate::library::source_result()}),
            "store_versions",
            versions
        ),
        action!(
            "library.metadata.preview",
            "Preview metadata updates",
            "Look up metadata and return per-field proposals without applying them; existing host limits apply (first 100 sources).",
            false,
            json!({"ids":ids}),
            &["ids"],
            json!({"type":"array","items":map}),
            "store_refresh_metadata",
            metadata_preview
        ),
        action!(
            "library.metadata.apply",
            "Apply metadata updates",
            "Apply only the caller's explicit chosen metadata fields through the existing undoable refresh operation.",
            true,
            json!({"items":changes}),
            &["items"],
            operation(),
            "store_apply_metadata",
            metadata_apply
        ),
        action!(
            "library.metadata.addPublished",
            "Add published version",
            "Add or link the explicit published version through existing metadata, version-link and journal paths.",
            true,
            json!({"id":string,"published":published}),
            &["id", "published"],
            json!({"type":"object","properties":{"id":string,"entry":{"type":["object","null"]}},"required":["id","entry"]}),
            "store_add_published",
            add_published
        ),
        action!(
            "library.retractions.list",
            "List retraction notices",
            "Read the workspace's existing flagged, unseen and checked counts and notice items.",
            false,
            json!({}),
            &[],
            map.clone(),
            "store_retractions",
            retractions
        ),
        action!(
            "library.retractions.seen",
            "Mark retraction notices seen",
            "Mark the workspace's current notices seen through the existing store operation.",
            true,
            json!({}),
            &[],
            json!({"type":"boolean","const":true}),
            "store_retractions_seen",
            retractions_seen
        ),
        action!(
            "library.retractions.dismiss",
            "Dismiss retraction notices",
            "Dismiss notices for explicit sources; dismissed defaults to true, false restores them.",
            true,
            json!({"ids":ids,"dismissed":boolean}),
            &["ids"],
            json!({"type":"integer","minimum":0}),
            "store_retraction_dismiss",
            retraction_dismiss
        ),
        action!(
            "library.retractions.check",
            "Check for retractions",
            "Check explicit sources now; omitted or null ids checks the existing due queue (up to 50). An empty list checks none.",
            true,
            json!({"ids":{"type":["array","null"],"items":{"type":"string"}}}),
            &[],
            json!({"type":"object","properties":{"checked":{"type":"integer"},"flagged":{"type":"integer"}},"required":["checked","flagged"]}),
            "store_retraction_check",
            retraction_check
        ),
    ]
}
