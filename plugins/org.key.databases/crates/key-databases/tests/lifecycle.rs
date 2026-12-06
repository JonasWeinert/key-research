//! Turning org.key.databases off and on again (docs/architecture/plugin-packages.md,
//! "Disabling"): the kernel refuses its actions and turns the review (which runs on databases)
//! off with it, the workspace host stops its instance and refuses its commands, everything else
//! keeps working (the library, its properties and formulas, notes), its tables stay on disk,
//! dormant, and turning it on restores all of it.
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, Kernel, PluginState, Registry, Route};
use key_plugin::{Host, Plugins, Service, ServiceError};
use key_store::Store;
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::Arc;

fn kernel() -> Kernel {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../first-party");
    let registry = Registry::load_dir(&dir).unwrap();
    assert!(registry.issues.is_empty(), "{:?}", registry.issues);
    let databases = registry.manifest("org.key.databases").expect("the package's manifest sits beside the first-party ones");
    assert_eq!(serde_json::to_value(&databases.layer).unwrap(), json!("core"));
    Kernel::new(registry, Audit::memory(), None)
}

fn decide(k: &mut Kernel, action: &str, params: Value) -> (Option<Route>, Option<String>, String) {
    let call: Call = serde_json::from_value(json!({"caller": Caller::Ui { window_id: 1 }, "action": action, "params": params})).unwrap();
    let d = k.decide(call);
    let verdict = match d.verdict {
        Verdict::Refuse { code, .. } => code,
        Verdict::Confirm { .. } => "confirm".into(),
        Verdict::Allow => "allow".into(),
    };
    (d.route, d.owner, verdict)
}

#[test]
fn the_kernel_refuses_database_actions_and_the_review_while_databases_is_off() {
    let mut k = kernel();
    let db = json!({"workspaceId": "w1", "databaseId": "db"});
    assert_eq!(decide(&mut k, "database.open", db.clone()), (Some(Route::Desktop), Some("org.key.databases".into()), "allow".into()));
    assert_eq!(k.registry.requires("org.key.review"), vec!["org.key.databases".to_string()]);

    // The review runs on databases: it goes off first, and comes back with them.
    assert_eq!(k.disable("org.key.databases").unwrap(), vec!["org.key.review".to_string(), "org.key.databases".to_string()]);
    assert_eq!(k.registry.state("org.key.databases"), Some(PluginState::Disabled));
    assert_eq!(k.registry.state("org.key.review"), Some(PluginState::Disabled));
    for (action, params) in [
        ("database.create", json!({"workspaceId": "w1", "title": "Projects"})),
        ("database.open", db.clone()),
        ("database.window", json!({"workspaceId": "w1", "databaseId": "db", "view": {}, "offset": 0, "limit": 10})),
        ("database.apply", json!({"workspaceId": "w1", "databaseId": "db", "baseRevision": 1, "ops": []})),
        ("database.delete", db.clone()),
        ("database.resolve", json!({"workspaceId": "w1", "refs": []})),
        ("database.formula.check", json!({"workspaceId": "w1", "databaseId": "db", "formula": "1"})),
        ("database.sweep", json!({"workspaceId": "w1"})),
        ("library.item.view", json!({"workspaceId": "w1", "item": {"kind": "source", "id": "s"}})),
        ("review.list", json!({"workspaceId": "w1"})),
    ] {
        assert_eq!(decide(&mut k, action, params).2, "plugin_disabled", "{action}");
    }
    // The rest of the app: the library with its properties and formulas, pages, notes.
    let w = json!({"workspaceId": "w1"});
    assert_eq!(decide(&mut k, "library.summary.get", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "library.property.list", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "database.formula.catalog", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "note.list", w.clone()).2, "allow");

    // Turning the review on turns databases on with it.
    assert_eq!(k.enable("org.key.review").unwrap(), vec!["org.key.databases".to_string(), "org.key.review".to_string()]);
    assert_eq!(decide(&mut k, "database.open", db).2, "allow");
    assert_eq!(decide(&mut k, "review.list", w).2, "allow");
}

/// The library's records over key-library, as the host's `library.records` seam serves them.
fn records(library: key_library::Library) -> Service {
    fn out<T: serde::Serialize>(value: T) -> Result<Value, ServiceError> {
        serde_json::to_value(value).map_err(|e| ServiceError::from(e.to_string()))
    }
    Arc::new(move |method: &str, args: &Value| {
        let ids = || serde_json::from_value::<Vec<String>>(args["ids"].clone()).unwrap();
        match method {
            "get" => out(library.workspace_record(args["id"].as_str().unwrap())?),
            "save" => out(library.save_record(args["id"].as_str(), args["kind"].as_str().unwrap(), args["title"].as_str().unwrap_or(""), &args["properties"], args["body"].as_str().unwrap_or(""), args["expectedRevision"].as_i64())?),
            "byId" => out(library.records_by_id(&ids())?),
            "fullById" => out(library.full_records_by_id(&ids(), args["includeBody"].as_bool().unwrap_or(false))?),
            "titles" => out(library.record_titles(args["text"].as_str().unwrap_or(""), args["limit"].as_u64().unwrap() as usize, args["offset"].as_u64().unwrap() as usize)?),
            "deleteTable" => out(library.delete_table_record(args["id"].as_str().unwrap())?),
            other => Err(ServiceError::from(format!("no {other}"))),
        }
    })
}

#[test]
fn the_host_stops_databases_refuses_its_commands_and_keeps_its_tables() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let library = key_library::Library::open(dir.path()).unwrap();
    let plugins = Plugins::new(vec![key_databases::plugin()], Host::new(store.clone()).provide("library.records", records(library.clone())));
    let run = |plugins: &Plugins, name: &str, params: Value| {
        let call = plugins.prepare(name, params).unwrap().map_err(|e| format!("{e:?}"))?;
        plugins.dispatch(call.command, &call.args).unwrap()
    };
    let created = run(&plugins, "database.create", json!({"workspaceId": "w1", "title": "Projects"})).unwrap();
    let id = created["id"].as_str().unwrap().to_string();
    let opened = run(&plugins, "database.open", json!({"workspaceId": "w1", "databaseId": id})).unwrap();
    run(&plugins, "database.apply", json!({"workspaceId": "w1", "databaseId": id, "baseRevision": opened["revision"], "ops": [{"type": "addRow", "rowId": "r1", "rank": "A", "cells": {"title": "Sleep study"}}]})).unwrap();
    let window = |plugins: &Plugins| run(plugins, "database.window", json!({"workspaceId": "w1", "databaseId": id, "view": {}, "offset": 0, "limit": 10}));
    assert_eq!(window(&plugins).unwrap()["rows"][0]["cells"]["title"], "Sleep study");

    plugins.set_disabled(&["org.key.databases".into()]);
    assert_eq!(plugins.dispatch("store_database_window", &json!({"databaseId": id, "view": {}, "offset": 0, "limit": 10})), Some(Err("Databases is turned off in Settings › Plugins".into())));
    for command in ["store_database_open", "store_database_apply", "store_database_create", "store_database_delete", "store_item_view", "store_database_resolve", "store_database_find_rows", "store_database_links", "store_database_create_with_schema", "store_database_sweep"] {
        assert!(plugins.dispatch(command, &json!({"databaseId": id})).unwrap().is_err(), "{command}");
    }
    assert!(plugins.prepare("database.open", json!({"workspaceId": "w1", "databaseId": id})).unwrap().is_err());
    // The host's bridge sees it as off (search, links and backlinks go on without rows).
    assert!(!plugins.answers("store_database_find_rows") && plugins.claims("store_database_find_rows"));
    // Its data stays, dormant: the table, its row and the page that names it.
    assert_eq!(store.database_row(&id, "r1").unwrap().unwrap().cells["title"], "Sleep study");
    assert!(library.workspace_record(&id).unwrap().is_some());

    plugins.set_disabled(&[]);
    assert_eq!(window(&plugins).unwrap()["rows"][0]["cells"]["title"], "Sleep study");
}

/// An auto-add rule's automation runs `database.autoAdd.run` with the database and the rule:
/// it adds that rule's new matches only; with no rule named, the daily job runs them all.
#[test]
fn auto_add_runs_one_rule_for_its_automation_and_all_for_the_daily_job() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let library = key_library::Library::open(dir.path()).unwrap();
    let plugins = Plugins::new(vec![key_databases::plugin()], Host::new(store.clone()).provide("library.records", records(library)));
    let created = plugins.dispatch("store_database_create", &json!({"title": "Reading"})).unwrap().unwrap();
    let id = created["id"].as_str().unwrap().to_string();
    let rule = store.database_add_auto_add_rule(&id, "note", &[], "Notes").unwrap();
    store.save_note(None, None, "Fresh", "", None).unwrap();
    let run = |params: Value| {
        let call = plugins.prepare("database.autoAdd.run", params).unwrap().unwrap();
        assert_eq!(call.command, "store_database_auto_add");
        plugins.dispatch(call.command, &call.args).unwrap().unwrap()
    };
    assert_eq!(run(json!({"workspaceId": "w1", "databaseId": id, "ruleId": "other"})), json!([]));
    assert_eq!(run(json!({"workspaceId": "w1", "databaseId": id, "ruleId": rule.id})), json!([id]));
    assert_eq!(run(json!({"workspaceId": "w1"})), json!([]), "considered once");
}

/// A container keeps table databases together, in order; only table databases go in, each once,
/// and a member deleted since is left out when it is read.
#[test]
fn a_container_keeps_table_databases_in_order() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let library = key_library::Library::open(dir.path()).unwrap();
    let plugins = Plugins::new(vec![key_databases::plugin()], Host::new(store).provide("library.records", records(library.clone())));
    let run = |name: &str, params: Value| {
        let call = plugins.prepare(name, params).unwrap().map_err(|e| format!("{e:?}"))?;
        plugins.dispatch(call.command, &call.args).unwrap()
    };
    let table = |title: &str| run("database.create", json!({"workspaceId": "w1", "title": title})).unwrap()["id"].as_str().unwrap().to_string();
    let (people, projects) = (table("People"), table("Projects"));
    let page = library.save_record(None, "note", "A note", &json!({}), "", None).unwrap();
    let saved = run("database.container.save", json!({"workspaceId": "w1", "title": "CRM", "databases": [projects, people]})).unwrap();
    assert_eq!((saved["kind"].as_str(), saved["properties"]["databases"].clone()), (Some("container"), json!([projects, people])));
    let id = saved["id"].as_str().unwrap().to_string();
    assert!(run("database.container.save", json!({"workspaceId": "w1", "title": "CRM", "databases": [people, people]})).is_err());
    assert!(run("database.container.save", json!({"workspaceId": "w1", "title": "CRM", "databases": [page.id]})).is_err());
    let got = run("database.container.get", json!({"workspaceId": "w1", "id": id})).unwrap();
    assert_eq!(got["databases"], json!([{"id": projects, "title": "Projects"}, {"id": people, "title": "People"}]));
    run("database.delete", json!({"workspaceId": "w1", "databaseId": projects})).unwrap();
    let got = run("database.container.get", json!({"workspaceId": "w1", "id": id})).unwrap();
    assert_eq!(got["databases"], json!([{"id": people, "title": "People"}]));
    // Not among the workspace's records (the sidebar's list): its tables are.
    assert!(library.records(None, None, 100, 0).unwrap().iter().all(|r| r.kind != "container"));
}
