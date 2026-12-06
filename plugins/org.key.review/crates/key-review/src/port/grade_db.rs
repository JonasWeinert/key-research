//! GRADE ratings in a database of the review: one row per rated outcome (its key, name,
//! certainty, the full rating as audited JSON text, and its place in the Summary of findings).
//! The rating column's history is the ratings' history: projected back as `grade.set` events,
//! so a rating's change count and who rated it survive (bridge.rs).
use super::derive::State;
use super::events::Event;
use crate::dbs::{self, Databases, column, set};
use crate::spec::ReviewSpec;
use key_store::databases::{CellHistoryEntry, DatabaseOp, Schema, SnapshotRow};
use serde_json::{Map, Value as Json, json};

pub fn schema() -> Schema {
    let columns = vec![
        column("outcome", "Outcome", "title", json!({})),
        column("key", "Key", "text", json!({})),
        column("certainty", "Certainty", "text", json!({})),
        column("rating", "Rating", "text", json!({ "json": true, "audit": true })),
        column("position", "Order", "number", json!({})),
    ];
    let shown = Json::Array(["outcome", "certainty", "position"].iter().map(|id| json!({ "id": id, "width": if *id == "outcome" { 280 } else { 140 }, "hidden": false, "pinned": *id == "outcome" })).collect());
    Schema { columns, title_column: "outcome".into(), done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None, views: vec![json!({ "id": "sof", "name": "Summary of findings", "layout": "table", "filter": null, "sorts": [{ "column": "position", "descending": false }], "group": null, "columns": shown })] }
}

/// Writes the state's ratings and order (making the database on first use).
pub fn mirror(dbs: &dyn Databases, spec: &mut ReviewSpec, state: &State) -> Result<(), String> {
    if spec.databases.grade.is_empty() {
        if state.grade.outcomes.is_empty() {
            return Ok(());
        }
        spec.databases.grade = dbs.create(&format!("{} · Certainty (GRADE)", spec.title), &schema())?;
    }
    let db = spec.databases.grade.clone();
    let rows = dbs.rows(&db)?;
    let mut last = dbs::last_rank(&rows);
    let mut ops = Vec::new();
    let actor = state.grade.outcomes.values().map(|r| r.by.clone()).find(|b| !b.is_empty());
    for (key, rating) in &state.grade.outcomes {
        let position = state.grade.order.iter().position(|k| k == key).unwrap_or(usize::MAX - 1) as f64;
        let mut cells = Map::new();
        cells.insert("outcome".into(), json!(if rating.label.is_empty() { format!("{} {}", rating.outcome, rating.timepoint).trim().to_string() } else { rating.label.clone() }));
        cells.insert("key".into(), json!(key));
        cells.insert("certainty".into(), json!(super::grade::certainty(rating).0));
        let mut stored = serde_json::to_value(rating).map_err(|e| e.to_string())?;
        stored["key"] = json!(key);
        cells.insert("rating".into(), json!(stored.to_string()));
        cells.insert("position".into(), json!(position));
        match rows.iter().find(|r| dbs::text(&r.cells, "key") == *key) {
            Some(row) => {
                for (k, v) in cells {
                    if row.cells.get(&k) != Some(&v) {
                        ops.push(set(&row.id, &k, v));
                    }
                }
            }
            None => {
                // The rating is set after the row is added, so its history (audited) holds it.
                let id = key_store::new_id();
                let rating = cells.remove("rating").unwrap_or(Json::Null);
                ops.push(DatabaseOp::AddRow { row_id: Some(id.clone()), rank: dbs::next_rank(&mut last)?, subject: None, cells, body: String::new(), parent_id: None });
                ops.push(set(&id, "rating", rating));
            }
        }
    }
    for row in rows.iter().filter(|r| !state.grade.outcomes.contains_key(&dbs::text(&r.cells, "key"))) {
        // A deleted rating: its history keeps it; the row goes.
        ops.push(set(&row.id, "rating", Json::Null));
        ops.push(DatabaseOp::DeleteRow { row_id: row.id.clone() });
    }
    if !ops.is_empty() {
        dbs.apply(&db, &ops, actor.as_deref())?;
    }
    Ok(())
}

/// The ratings as the events that made them (from the rating column's history), then the order.
pub fn project(review: &str, rows: &[SnapshotRow], history: &[CellHistoryEntry], version: &str) -> Vec<Event> {
    let key_of: std::collections::HashMap<&str, String> = rows.iter().map(|r| (r.id.as_str(), dbs::text(&r.cells, "key"))).collect();
    let mut keys: std::collections::HashMap<String, String> = key_of.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
    let mut out = Vec::new();
    for h in history.iter().filter(|h| h.column_id == "rating") {
        let after = h.after.as_str().and_then(|s| serde_json::from_str::<Json>(s).ok());
        let before = h.before.as_str().and_then(|s| serde_json::from_str::<Json>(s).ok());
        let key = match keys.get(&h.row_id) {
            Some(k) => k.clone(),
            None => {
                // A deleted row: its key is in the rating it held.
                let k = before.as_ref().or(after.as_ref()).and_then(|r| r.get("key").and_then(Json::as_str)).unwrap_or("").to_string();
                keys.insert(h.row_id.clone(), k.clone());
                k
            }
        };
        let actor = h.actor.clone().filter(|a| !a.is_empty()).unwrap_or_else(|| "system".into());
        let id = super::bridge::stable_id(&format!("grade-{}-{}", h.row_id, h.at));
        let payload = match after {
            Some(rating) => json!({ "key": key, "rating": rating }),
            None => json!({ "key": key, "deleted": true }),
        };
        let at = payload.pointer("/rating/at").and_then(Json::as_i64).filter(|a| *a > 0).unwrap_or(h.at);
        out.push(Event { id, review_id: review.into(), at, actor: rating_by(&payload).unwrap_or(actor), device: "key".into(), kind: "grade.set".into(), version: version.into(), record_id: None, payload });
    }
    let mut ordered: Vec<&SnapshotRow> = rows.iter().collect();
    ordered.sort_by(|a, b| a.cells.get("position").and_then(Json::as_f64).unwrap_or(f64::MAX).total_cmp(&b.cells.get("position").and_then(Json::as_f64).unwrap_or(f64::MAX)));
    if !ordered.is_empty() {
        let at = out.iter().map(|e| e.at).max().unwrap_or(0);
        let order: Vec<String> = ordered.iter().map(|r| dbs::text(&r.cells, "key")).collect();
        out.push(Event { id: super::bridge::stable_id(&format!("grade-order-{}", order.join("|"))), review_id: review.into(), at, actor: "system".into(), device: "key".into(), kind: "grade.order".into(), version: version.into(), record_id: None, payload: json!({ "order": order }) });
    }
    out
}

fn rating_by(payload: &Json) -> Option<String> {
    payload.pointer("/rating/by").and_then(Json::as_str).filter(|b| !b.is_empty()).map(str::to_string)
}
