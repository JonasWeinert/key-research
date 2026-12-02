//! The parameter shape every workspace action shares. The library's own actions (sources,
//! collections, the Inbox, entities, hygiene, formulas, properties, export, entries and the
//! source move) are the org.key.library package's manifest actions (plugins/org.key.library),
//! with their schemas and handlers.
use crate::desktop::WorkspaceId;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkspaceParams {
    pub workspace_id: WorkspaceId,
}
