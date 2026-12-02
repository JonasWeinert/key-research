//! A database's residency for the scheduler (`scheduler.residency.set`): the kernel's, routed to
//! org.key.databases' `store_database_residency`. The database actions themselves (`database.*`,
//! `library.item.view`) are the org.key.databases package's manifest actions
//! (plugins/org.key.databases), with their schemas and handlers.
use crate::desktop::{Definition, input, spec};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Residency {
    Shown,
    Warm,
    PutAway,
}

input!(SetResidency, residency, "store_database_residency", { database_id: String, state: Residency, });

pub(crate) fn definitions() -> Vec<Definition> {
    let string: Value = json!({"type":"string"});
    vec![Definition {
        spec: spec(
            "scheduler.residency.set",
            "Set a database's residency",
            "Tell the host's resource scheduler whether an explicit database is shown, warm or put away. Stored data does not change.",
            false,
            json!({"databaseId":string,"state":{"type":"string","enum":["shown","warm","putAway"]}}),
            &["databaseId", "state"],
            json!({"type":"null"}),
        ),
        command: "store_database_residency",
        prepare: residency,
    }]
}
