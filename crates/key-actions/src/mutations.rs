//! Mutations delegate to the existing journal-aware library host handlers.
use crate::{
    PreparedCall, WorkspaceId,
    desktop::{Definition, spec, typed},
    library::{SourceGet, SourceSelection, WorkspaceParams, source_result},
};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::{Map, Value, json};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SourceUpdate {
    pub workspace_id: WorkspaceId,
    pub id: String,
    pub patch: Map<String, Value>,
    pub by_hand: Option<bool>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SourceTrash {
    pub workspace_id: WorkspaceId,
    pub ids: Vec<String>,
    pub trashed: Option<bool>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SourceTag {
    pub workspace_id: WorkspaceId,
    pub ids: Vec<String>,
    pub add: Option<Vec<String>>,
    pub remove: Option<Vec<String>>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CollectionCreate {
    pub workspace_id: WorkspaceId,
    pub name: String,
    pub parent_id: Option<String>,
}

/// Missing leaves the parent alone; null explicitly moves a collection to the root.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum ParentChange {
    #[default]
    Unchanged,
    Root,
    Id(String),
}
impl ParentChange {
    pub fn is_unchanged(&self) -> bool {
        matches!(self, Self::Unchanged)
    }
}
impl<'de> Deserialize<'de> for ParentChange {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        Option::<String>::deserialize(d).map(|id| id.map_or(Self::Root, Self::Id))
    }
}
impl Serialize for ParentChange {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Id(id) => s.serialize_str(id),
            _ => s.serialize_none(),
        }
    }
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CollectionUpdate {
    pub workspace_id: WorkspaceId,
    pub id: String,
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "ParentChange::is_unchanged")]
    pub parent_id: ParentChange,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CollectionReorder {
    pub workspace_id: WorkspaceId,
    pub ids: Vec<String>,
    pub parent_id: Option<String>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Membership {
    pub workspace_id: WorkspaceId,
    pub collection_id: String,
    pub ids: Vec<String>,
    pub present: Option<bool>,
}

pub fn source_update(p: SourceUpdate) -> PreparedCall {
    let mut args = json!({"id":p.id,"patch":p.patch});
    if let Some(value) = p.by_hand {
        args["byHand"] = json!(value);
    }
    PreparedCall::new(p.workspace_id, "store_update", args)
}
pub fn source_trash(p: SourceTrash) -> PreparedCall {
    let mut args = json!({"ids":p.ids});
    if let Some(value) = p.trashed {
        args["trashed"] = json!(value);
    }
    PreparedCall::new(p.workspace_id, "store_trash", args)
}
pub fn source_delete(p: SourceSelection) -> PreparedCall {
    PreparedCall::new(p.workspace_id, "store_delete", json!({"ids":p.ids}))
}
pub fn source_tag(p: SourceTag) -> PreparedCall {
    let mut args = json!({"ids":p.ids});
    if let Some(value) = p.add {
        args["add"] = json!(value);
    }
    if let Some(value) = p.remove {
        args["remove"] = json!(value);
    }
    PreparedCall::new(p.workspace_id, "store_bulk_tag", args)
}
pub fn collection_list(p: WorkspaceParams) -> PreparedCall {
    PreparedCall::new(p.workspace_id, "store_collections", json!({}))
}
pub fn collection_create(p: CollectionCreate) -> PreparedCall {
    let mut args = json!({"name":p.name});
    if let Some(parent) = p.parent_id {
        args["parentId"] = json!(parent);
    }
    PreparedCall::new(p.workspace_id, "store_collection_create", args)
}
pub fn collection_update(p: CollectionUpdate) -> PreparedCall {
    let mut args = json!({"id":p.id});
    if let Some(name) = p.name {
        args["name"] = json!(name);
    }
    match p.parent_id {
        ParentChange::Unchanged => {}
        ParentChange::Root => args["parentId"] = Value::Null,
        ParentChange::Id(id) => args["parentId"] = json!(id),
    }
    PreparedCall::new(p.workspace_id, "store_collection_update", args)
}
pub fn collection_reorder(p: CollectionReorder) -> PreparedCall {
    let mut args = json!({"ids":p.ids});
    if let Some(parent) = p.parent_id {
        args["parentId"] = json!(parent);
    }
    PreparedCall::new(p.workspace_id, "store_collection_reorder", args)
}
pub fn collection_delete(p: SourceGet) -> PreparedCall {
    PreparedCall::new(
        p.workspace_id,
        "store_collection_delete",
        json!({"id":p.id}),
    )
}
pub fn membership(p: Membership) -> PreparedCall {
    let mut args = json!({"collectionId":p.collection_id,"ids":p.ids});
    if let Some(present) = p.present {
        args["present"] = json!(present);
    }
    PreparedCall::new(p.workspace_id, "store_membership", args)
}
pub(crate) fn definitions() -> Vec<Definition> {
    let ids = json!({"type":"array","items":{"type":"string"}});
    let nullable_string = json!({"type":["string","null"]});
    let optional_bool = json!({"type":["boolean","null"]});
    let count = json!({"type":"integer","minimum":0});
    let collection = json!({"type":"object","properties":{"id":{"type":"string"},"name":{"type":"string"},"parentId":nullable_string},"required":["id","name","parentId"]});
    vec![
        Definition {
            spec: spec(
                "library.source.update",
                "Update source",
                "Apply the existing source patch; byHand journals manual edits and marks field origins.",
                true,
                json!({"id":{"type":"string"},"patch":{"type":"object"},"byHand":optional_bool}),
                &["id", "patch"],
                source_result(),
            ),
            command: "store_update",
            prepare: |p| typed(p, source_update),
        },
        Definition {
            spec: spec(
                "library.source.trash",
                "Trash or restore sources",
                "Trash explicit sources; trashed defaults to true, false restores them.",
                true,
                json!({"ids":ids,"trashed":optional_bool}),
                &["ids"],
                count.clone(),
            ),
            command: "store_trash",
            prepare: |p| typed(p, source_trash),
        },
        Definition {
            spec: spec(
                "library.source.delete",
                "Delete sources",
                "Permanently delete explicit sources through the existing library operation.",
                true,
                json!({"ids":ids}),
                &["ids"],
                count.clone(),
            ),
            command: "store_delete",
            prepare: |p| typed(p, source_delete),
        },
        Definition {
            spec: spec(
                "library.source.tag",
                "Edit source tags",
                "Add and remove tags as one existing manual batch edit.",
                true,
                json!({"ids":ids,"add":{"type":["array","null"],"items":{"type":"string"}},"remove":{"type":["array","null"],"items":{"type":"string"}}}),
                &["ids"],
                count.clone(),
            ),
            command: "store_bulk_tag",
            prepare: |p| typed(p, source_tag),
        },
        Definition {
            spec: spec(
                "library.collection.list",
                "List collections",
                "List the workspace's existing collections in their stored order.",
                false,
                json!({}),
                &[],
                json!({"type":"array","items":collection}),
            ),
            command: "store_collections",
            prepare: |p| typed(p, collection_list),
        },
        Definition {
            spec: spec(
                "library.collection.create",
                "Create collection",
                "Create an undoable collection under the named parent or workspace root.",
                true,
                json!({"name":{"type":"string"},"parentId":nullable_string}),
                &["name"],
                collection,
            ),
            command: "store_collection_create",
            prepare: |p| typed(p, collection_create),
        },
        Definition {
            spec: spec(
                "library.collection.update",
                "Update collection",
                "Rename or move a collection; omitted parent leaves it alone, null moves it to the root.",
                true,
                json!({"id":{"type":"string"},"name":nullable_string,"parentId":nullable_string}),
                &["id"],
                json!({"type":"boolean","const":true}),
            ),
            command: "store_collection_update",
            prepare: |p| typed(p, collection_update),
        },
        Definition {
            spec: spec(
                "library.collection.reorder",
                "Reorder collections",
                "Set sibling collection order with the existing undoable operation.",
                true,
                json!({"ids":ids,"parentId":nullable_string}),
                &["ids"],
                json!({"type":"boolean","const":true}),
            ),
            command: "store_collection_reorder",
            prepare: |p| typed(p, collection_reorder),
        },
        Definition {
            spec: spec(
                "library.collection.delete",
                "Delete collection",
                "Delete the named collection through the existing undoable operation.",
                true,
                json!({"id":{"type":"string"}}),
                &["id"],
                json!({"type":"null"}),
            ),
            command: "store_collection_delete",
            prepare: |p| typed(p, collection_delete),
        },
        Definition {
            spec: spec(
                "library.collection.setMembership",
                "File sources in collection",
                "Change membership for explicit sources; present defaults to true, false removes membership.",
                true,
                json!({"collectionId":{"type":"string"},"ids":ids,"present":optional_bool}),
                &["collectionId", "ids"],
                count,
            ),
            command: "store_membership",
            prepare: |p| typed(p, membership),
        },
    ]
}
