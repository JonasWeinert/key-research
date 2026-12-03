// The ported actions over review v2: the manifest publishes every action of the table with v2's
// parameter names, every action reaches the engine, and what the engine writes lands in the
// records database and the spec, where v2's own actions see it.
use crate::Review;
use serde_json::{Value as Json, json};

const RIS: &str = "TY  - JOUR\nTI  - Walking groups and blood pressure\nAU  - Rivera, Ana\nPY  - 2016\nDO  - 10.9999/walk.1\nAB  - A randomised trial.\nER  - \n\
TY  - JOUR\nTI  - Stretching at work: a cluster trial\nAU  - Okafor, Ben\nPY  - 2019\nDO  - 10.9999/stretch.2\nAB  - Office workers stretched.\nER  - \n";

fn manifest() -> Json {
    serde_json::from_str(include_str!("../../../../manifest.json")).unwrap()
}

#[test]
fn the_manifest_publishes_the_table() {
    let m = manifest();
    let actions: Vec<&Json> = m["contributes"]["actions"].as_array().unwrap().iter().collect();
    for p in super::actions::table() {
        let a = actions.iter().find(|a| a["name"] == p.action.as_str()).unwrap_or_else(|| panic!("{} is not in the manifest", p.action));
        assert_eq!(a["title"], p.title.as_str());
        let props = a["params"]["properties"].as_object().unwrap();
        for old in ["recordId", "recordIds", "actor", "stage", "viewer"] {
            assert!(!props.contains_key(old), "{} publishes the engine's {old}", p.action);
        }
        // Every action has a host command (registered in lib.rs).
        assert!(super::actions::classic_command(&super::actions::command_of(&p.action)).is_some());
    }
    for main in ["review.ai.suggest", "review.ai.extract", "review.fulltext.bytes"] {
        assert!(actions.iter().any(|a| a["name"] == main && a["target"] == "main"), "{main}");
    }
}

fn fixture() -> (tempfile::TempDir, Review, String, String) {
    let dir = tempfile::tempdir().unwrap();
    let store = key_store::Store::open(dir.path()).unwrap();
    let review = Review::over(store, dir.path().to_path_buf());
    let created = review.run("review_create", &json!({ "title": "Movement", "team": [
        { "id": "ann", "name": "Ann", "role": "lead" }, { "id": "bob", "name": "Bob", "role": "reviewer" }] })).unwrap();
    let id = created["id"].as_str().unwrap().to_string();
    let records = created["databases"]["records"].as_str().unwrap().to_string();
    (dir, review, id, records)
}

#[test]
fn every_ported_action_reaches_the_engine() {
    let (_dir, review, id, _) = fixture();
    for p in super::actions::table() {
        let command = super::actions::command_of(&p.action);
        let out = review.run(&command, &json!({ "reviewId": id }));
        if let Err(e) = out {
            assert!(!e.starts_with("Unknown review command") && !e.starts_with("Unknown Key command"), "{}: {e}", p.action);
        }
    }
}

#[test]
fn ported_screening_lands_in_the_records_database() {
    let (_dir, review, id, records) = fixture();
    let run = |command: &str, args: Json| {
        let mut args = args;
        args["reviewId"] = json!(id);
        review.run(command, &args).unwrap_or_else(|e| panic!("{command}: {e}"))
    };
    let imported = run("review_records_import_file", json!({ "text": RIS, "fileName": "search.ris", "person": "ann", "batch": { "name": "MEDLINE", "group": "databases" } }));
    assert_eq!(imported["report"]["added"], 2, "{imported}");
    let rows = crate::dbs::Databases::rows(&crate::dbs::StoreDatabases(key_store::Store::open(_dir.path()).unwrap()), &records).unwrap();
    assert_eq!(rows.len(), 2);
    let walk = rows.iter().find(|r| r.cells["title"] == "Walking groups and blood pressure").unwrap().id.clone();
    // A decision with reasons and a note (the engine's decide), seen by v2's history and PRISMA.
    run("review_protocol_save", json!({ "person": "ann", "protocol": { "rules": { "ta": { "reviewers": 1 } }, "criteria": [{ "id": "c-design", "label": "An eligible design", "reason": "Wrong study design" }] } }));
    run("review_decide_many", json!({ "rowIds": [walk], "phase": "tiab", "value": "exclude", "reasons": ["c-design"], "note": "A survey", "person": "ann" }));
    let spec = run("review_get", json!({}));
    assert_eq!(spec["protocol"]["eligibility"][0]["id"], "c-design", "{spec}");
    let p = run("review_prisma", json!({}));
    assert_eq!(p["excludedScreening"], 1, "{p}");
    let history = run("review_history", json!({ "rowId": walk }));
    assert!(history.as_array().unwrap().iter().any(|h| h["columnId"] == "tiab" && h["actor"] == "ann"), "{history}");
    // The note, label and the decision read back through the engine.
    run("review_records_note", json!({ "rowId": walk, "person": "ann", "text": "Check the design again" }));
    run("review_records_labels", json!({ "rowIds": [walk], "add": ["Background"], "person": "ann" }));
    let record = run("review_record", json!({ "rowId": walk, "phase": "tiab", "person": "ann" }));
    let text = record.to_string();
    assert!(text.contains("Check the design again") && text.contains("Background") && text.contains("A survey"), "{record}");
    // Undo takes the decision back; the record is pending again in v2's PRISMA.
    run("review_undo", json!({ "person": "ann" }));
    assert_eq!(run("review_prisma", json!({}))["pending"], 2);
    assert_eq!(run("review_rob_migrate", json!({}))["migrated"], 0);
    // A list without a query (or a null one) reads every record.
    for query in [json!(null), json!({})] {
        let mut args = json!({ "person": "ann" });
        if !query.is_object() { args["query"] = query; }
        assert!(run("review_records_list", args).to_string().contains("Stretching at work"));
    }
}

#[test]
fn a_folded_duplicate_unfolds() {
    let (dir, review, id, records) = fixture();
    let rec = json!({ "title": "Walking groups and blood pressure", "authors": ["Rivera, Ana"], "year": 2016, "doi": "10.9999/walk.1" });
    let report = review.run("review_records_add", &json!({ "reviewId": id, "label": "MEDLINE", "records": [rec.clone(), rec] })).unwrap();
    assert_eq!(report["duplicates"], 1, "{report}");
    let rows = crate::dbs::Databases::rows(&crate::dbs::StoreDatabases(key_store::Store::open(dir.path()).unwrap()), &records).unwrap();
    let dup = rows.iter().find(|r| r.cells["stage"] == "duplicate").unwrap().id.clone();
    let out = review.run("review_duplicates_unfold", &json!({ "reviewId": id, "rowId": dup })).unwrap();
    assert!(out["unfolded"].is_string(), "{out}");
    let row = crate::dbs::Databases::row(&crate::dbs::StoreDatabases(key_store::Store::open(dir.path()).unwrap()), &records, &dup).unwrap();
    assert_eq!((row.cells["stage"].as_str(), row.cells.get("duplicateOf").cloned().unwrap_or(Json::Null)), (Some("screening"), Json::Null), "{:?}", row.cells);
    assert!(review.run("review_duplicates_unfold", &json!({ "reviewId": id, "rowId": dup })).unwrap_err().contains("not folded"));
    assert_eq!(review.run("review_prisma", &json!({ "reviewId": id })).unwrap()["duplicates"], 0);
}

/// "Send to review…" from the Inbox: works not in the library become records (PRISMA's other
/// methods), through the typed action the Inbox's selection runs.
#[test]
fn inbox_works_are_sent_to_a_review() {
    let (dir, review, id, records) = fixture();
    let store = key_store::Store::open(dir.path()).unwrap();
    let feed = key_store::new_id();
    store.register_inbox_sender(&key_store::inbox::Sender { id: feed.clone(), plugin: "org.key.feeds".into(), kind: "rss".into(), title: "Journal of Movement".into() }).unwrap();
    let delivered = store
        .deliver_to_inbox(&feed, &[json!({ "title": "Cycling to school and fitness", "year": 2021, "authors": ["Dev Haas"], "type": "article", "doi": "10.9999/cycle.4" }), json!({ "title": "Yoga for back pain", "year": 2018, "authors": ["Eli Moreau"], "type": "article" })])
        .unwrap();
    assert_eq!(delivered.len(), 2);
    let out = review.run("review_records_import_inbox", &json!({ "reviewId": id, "person": "ann", "ids": delivered })).unwrap();
    assert_eq!(out["report"]["added"], 2, "{out}");
    let rows = crate::dbs::Databases::rows(&crate::dbs::StoreDatabases(store), &records).unwrap();
    assert!(rows.iter().any(|r| r.cells["title"] == "Cycling to school and fitness"));
    let spec = review.run("review_get", &json!({ "reviewId": id })).unwrap();
    assert_eq!(spec["searches"][0]["group"], "other", "{spec}");
}

/// The shell restores a saved review tab by asking `review_get` with `{id}` (main/shell-main.ts
/// ENTITY_COMMAND): the review answers, so the tab comes back.
#[test]
fn a_saved_review_tab_is_found_by_its_id() {
    let (_dir, review, id, _) = fixture();
    assert_eq!(review.run("review_get", &json!({ "id": id })).unwrap()["id"], json!(id));
    assert_eq!(review.run("review_get", &json!({ "reviewId": id })).unwrap()["id"], json!(id));
}
