//! Workspace settings preserve existing inheritance, migration and coercion rules.
use crate::desktop::{Definition, input, spec};
use serde::Deserialize;
use serde_json::{Value, json};

// The host deliberately treats non-text/nonboolean JSON as a reset for several fields.
// Keep that existing behavior; close the field names without inventing another policy.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[allow(dead_code)]
pub struct WorkspaceSettingsPatch {
    citation_style: Option<Value>,
    citation_locale: Option<Value>,
    lookups: Option<Value>,
    find_pdf_on_add: Option<Value>,
    add_from_source: Option<Value>,
    battery: Option<Value>,
    default_collection_id: Option<Value>,
}
input!(Get, get, "store_workspace_settings", {});
input!(Update, update, "store_workspace_settings", { patch: WorkspaceSettingsPatch, });

pub(crate) fn definitions() -> Vec<Definition> {
    let patch = json!({"type":"object","properties":{
        "citationStyle":{"description":"Style id or null; existing handler trims text and treats other JSON as inherited."},
        "citationLocale":{"description":"Locale or null; existing handler trims text and treats other JSON as inherited."},
        "lookups":{"description":"Boolean or null; other JSON retains the existing inherited-default coercion."},
        "findPdfOnAdd":{"description":"Boolean; null and other JSON retain the existing false coercion."},
        "addFromSource":{"description":"ask, origin or library; empty/non-text JSON retains the existing ask default."},
        "battery":{"description":"low, battery or never; empty/non-text JSON retains the existing inherited-default coercion."},
        "defaultCollectionId":{"description":"The collection imports go into when they name none (files, URLs, clips, identifiers); null for the library only. Must be a collection of this workspace."}
    },"additionalProperties":false});
    let result = json!({"type":"object","properties":{"own":{"type":"object"},"app":{"type":"object"},"effective":{"type":"object"}},"required":["own","app","effective"]});
    vec![
        Definition {
            spec: spec(
                "workspace.settings.get",
                "Read workspace settings",
                "Read own, app and effective workspace settings through the existing handler. This may persist the one-time migration of legacy app defaults, so it is a mutating action.",
                true,
                json!({}),
                &[],
                result.clone(),
            ),
            command: "store_workspace_settings",
            prepare: get,
        },
        Definition {
            spec: spec(
                "workspace.settings.update",
                "Update workspace settings",
                "Apply explicitly named workspace settings with the existing validation, default inheritance, OpenAlex preference and indexing power-policy effects. Omitted fields remain unchanged; existing JSON coercions stay in the host.",
                true,
                json!({"patch":patch}),
                &["patch"],
                result,
            ),
            command: "store_workspace_settings",
            prepare: update,
        },
    ]
}
