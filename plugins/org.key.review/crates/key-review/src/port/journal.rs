//! A review's journal: the review-level facts that have no row and so no column: citation-
//! searching rounds, the AI-use log and audits, conduct dismissals and retraction checks,
//! extraction pilots and piloted forms, protocol registration, checklist notes, PRISMA-S details
//! (sources, peer review, prior searches); plus, as a fallback, events no database can hold (an
//! answer to a form or tool the review never had, a kind from a newer Key). One K2 plugin-data
//! record per review in the `journal` collection, appended in order. Everything about a record,
//! an answer or an assessment is in the review's databases (bridge.rs, form_db.rs, rob_db.rs).
use super::events::Event;
use crate::spec::PLUGIN;
use key_store::Store;
use key_store::plugin_data::{NoUpgrader, PluginId, RecordWrite};
use serde_json::json;

pub const COLLECTION: &str = "journal";

fn plugin() -> PluginId {
    PluginId::new(PLUGIN).expect("the review's plugin id")
}

/// The journal and its revision (0 when there is none yet).
pub fn read(store: &Store, review: &str) -> Result<(Vec<Event>, i64), String> {
    crate::spec::Specs(store).ensure_declared()?;
    match store.plugin_record(&plugin(), COLLECTION, review, &NoUpgrader)? {
        Some(r) => Ok((serde_json::from_value(r.data.get("events").cloned().unwrap_or(json!([]))).map_err(|e| e.to_string())?, r.revision as i64)),
        None => Ok((Vec::new(), 0)),
    }
}

pub fn append(store: &Store, review: &str, events: &[Event]) -> Result<(), String> {
    write(store, review, events, &[])
}

/// Ids of events merged in from elsewhere (another device, a review file): merged again,
/// they add nothing, as the event log's ids did.
pub fn absorbed(store: &Store, review: &str) -> Result<std::collections::HashSet<String>, String> {
    crate::spec::Specs(store).ensure_declared()?;
    Ok(match store.plugin_record(&plugin(), COLLECTION, review, &NoUpgrader)? {
        Some(r) => serde_json::from_value(r.data.get("absorbed").cloned().unwrap_or(json!([]))).unwrap_or_default(),
        None => Default::default(),
    })
}

/// Appends events, and records the ids of a merge's events.
pub fn write(store: &Store, review: &str, events: &[Event], merged: &[String]) -> Result<(), String> {
    if events.is_empty() && merged.is_empty() {
        return Ok(());
    }
    let (mut all, _) = read(store, review)?;
    let mut ids: Vec<String> = absorbed(store, review)?.into_iter().collect();
    let have: std::collections::HashSet<String> = all.iter().map(|e| e.id.clone()).collect();
    all.extend(events.iter().filter(|e| !have.contains(&e.id)).cloned());
    ids.extend(merged.iter().cloned());
    ids.sort();
    ids.dedup();
    store.put_plugin_record(&plugin(), &RecordWrite { collection: COLLECTION.into(), id: Some(review.into()), item: None, data: json!({ "events": all, "absorbed": ids }), expected_revision: None }, false)?;
    Ok(())
}

pub fn delete(store: &Store, review: &str) -> Result<(), String> {
    crate::spec::Specs(store).ensure_declared()?;
    store.delete_plugin_record(&plugin(), COLLECTION, review, None, false)?;
    Ok(())
}
