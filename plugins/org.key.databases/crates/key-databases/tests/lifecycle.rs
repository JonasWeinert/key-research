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
    let shown = |got: Value| got["databases"].as_array().unwrap().iter().map(|d| (d["id"].as_str().unwrap().to_string(), d["title"].as_str().unwrap().to_string())).collect::<Vec<_>>();
    let got = run("database.container.get", json!({"workspaceId": "w1", "id": id})).unwrap();
    assert_eq!(shown(got), vec![(projects.clone(), "Projects".to_string()), (people.clone(), "People".to_string())]);
    run("database.delete", json!({"workspaceId": "w1", "databaseId": projects})).unwrap();
    let got = run("database.container.get", json!({"workspaceId": "w1", "id": id})).unwrap();
    assert_eq!(shown(got), vec![(people.clone(), "People".to_string())]);
    // Not among the workspace's records (the sidebar's list): its tables are.
    assert!(library.records(None, None, 100, 0).unwrap().iter().all(|r| r.kind != "container"));
}

/// B2: rows of databases with a done role are tasks in one index; `database.tasks.list` lists
/// the open ones across databases with their database's title, a deleted database's left out.
#[test]
fn tasks_from_every_database_list_with_their_database() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let library = key_library::Library::open(dir.path()).unwrap();
    let plugins = Plugins::new(vec![key_databases::plugin()], Host::new(store.clone()).provide("library.records", records(library.clone())));
    let run = |name: &str, params: Value| {
        let call = plugins.prepare(name, params).unwrap().map_err(|e| format!("{e:?}"))?;
        plugins.dispatch(call.command, &call.args).unwrap()
    };
    let table = |title: &str, task: &str, done: bool| {
        let id = run("database.create", json!({"workspaceId": "w1", "title": title})).unwrap()["id"].as_str().unwrap().to_string();
        let database = store.database(&id).unwrap().unwrap();
        let ops = json!([
            {"type": "addColumn", "column": {"id": "fin", "name": "Finished", "type": "checkbox", "config": {}}},
            {"type": "setRole", "role": "done", "columnId": "fin"},
            {"type": "addRow", "rowId": format!("{id}-r"), "rank": "a", "cells": {database.schema.title_column.clone(): task, "fin": done}}
        ]);
        run("database.apply", json!({"workspaceId": "w1", "databaseId": id, "baseRevision": database.revision, "ops": ops})).unwrap();
        id
    };
    let (drafts, chores) = (table("Drafts", "Revise chapter 2", false), table("Chores", "Renew licence", false));
    table("Archive", "Old task", true);
    let listed = |params: Value| run("database.tasks.list", params).unwrap()["tasks"].as_array().unwrap().iter().map(|t| (t["title"].as_str().unwrap().to_string(), t["databaseTitle"].as_str().unwrap().to_string())).collect::<Vec<_>>();
    assert_eq!(listed(json!({"workspaceId": "w1"})), [("Renew licence".to_string(), "Chores".to_string()), ("Revise chapter 2".to_string(), "Drafts".to_string())]);
    assert_eq!(listed(json!({"workspaceId": "w1", "includeDone": true})).len(), 3);
    assert_eq!(listed(json!({"workspaceId": "w1", "databaseId": drafts})).len(), 1);
    run("database.delete", json!({"workspaceId": "w1", "databaseId": chores})).unwrap();
    assert_eq!(listed(json!({"workspaceId": "w1"})), [("Revise chapter 2".to_string(), "Drafts".to_string())]);
}

/// B3: two databases adopt a shared type; a view record of the type lists both databases'
/// rows through the stored view, and an edit in it lands in the row's own database.
#[test]
fn a_view_of_a_type_shows_every_adopting_database_and_edits_go_home() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let library = key_library::Library::open(dir.path()).unwrap();
    let plugins = Plugins::new(vec![key_databases::plugin()], Host::new(store.clone()).provide("library.records", records(library.clone())));
    let run = |name: &str, params: Value| {
        let call = plugins.prepare(name, params).unwrap().map_err(|e| format!("{e:?}"))?;
        plugins.dispatch(call.command, &call.args).unwrap()
    };
    let shared = run("database.type.save", json!({"workspaceId": "w1", "type": {"name": "Person", "fields": [{"key": "email", "name": "Email", "type": "text"}]}})).unwrap();
    let type_id = shared["id"].as_str().unwrap().to_string();
    let table = |title: &str, column: &str, name: &str, email: &str| {
        let id = run("database.create", json!({"workspaceId": "w1", "title": title})).unwrap()["id"].as_str().unwrap().to_string();
        let database = store.database(&id).unwrap().unwrap();
        let ops = json!([
            {"type": "addColumn", "column": {"id": column, "name": column, "type": "text", "config": {}}},
            {"type": "adoptType", "typeId": type_id, "fields": {"email": column}},
            {"type": "addRow", "rowId": format!("{id}-r"), "rank": "a", "cells": {database.schema.title_column.clone(): name, column: email}}
        ]);
        run("database.apply", json!({"workspaceId": "w1", "databaseId": id, "baseRevision": database.revision, "ops": ops})).unwrap();
        id
    };
    let (staff, guests) = (table("Staff", "mail", "Ada", "ada@example.org"), table("Guests", "contact", "Bo", "bo@example.org"));
    let sorted = json!({"sorts": [{"column": "title", "descending": true}]});
    let view = run("database.typeView.save", json!({"workspaceId": "w1", "title": "Everyone", "typeId": type_id, "view": sorted})).unwrap();
    assert_eq!(view["kind"], "view");
    let id = view["id"].as_str().unwrap().to_string();
    let got = run("database.typeView.window", json!({"workspaceId": "w1", "id": id, "offset": 0, "limit": 50})).unwrap();
    let rows: Vec<(String, String)> = got["window"]["rows"].as_array().unwrap().iter().map(|r| (r["cells"]["title"].as_str().unwrap().to_string(), r["cells"]["email"].as_str().unwrap().to_string())).collect();
    assert_eq!(rows, [("Bo".to_string(), "bo@example.org".to_string()), ("Ada".to_string(), "ada@example.org".to_string())]);
    assert_eq!(got["databases"][format!("{guests}-r")], json!(guests));
    assert_eq!(got["databaseTitles"][&staff], json!("Staff"));
    run("database.typeView.setCell", json!({"workspaceId": "w1", "rowId": format!("{guests}-r"), "field": "email", "value": "bo@example.com"})).unwrap();
    assert_eq!(store.database_row(&guests, &format!("{guests}-r")).unwrap().unwrap().cells["contact"], json!("bo@example.com"));
    assert!(run("database.type.delete", json!({"workspaceId": "w1", "id": type_id})).is_err(), "two databases use it");
}

/// B4: a projects database makes a template's tasks for each new project, in the shared Tasks
/// database through a two-way relation; they join the task list (B2) at once.
#[test]
fn a_new_project_makes_its_template_tasks_in_the_task_list() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let library = key_library::Library::open(dir.path()).unwrap();
    let plugins = Plugins::new(vec![key_databases::plugin()], Host::new(store.clone()).provide("library.records", records(library.clone())));
    let run = |name: &str, params: Value| {
        let call = plugins.prepare(name, params).unwrap().map_err(|e| format!("{e:?}"))?;
        plugins.dispatch(call.command, &call.args).unwrap()
    };
    let create = |title: &str| run("database.create", json!({"workspaceId": "w1", "title": title})).unwrap()["id"].as_str().unwrap().to_string();
    let apply = |id: &str, ops: Value| {
        let revision = store.database(id).unwrap().unwrap().revision;
        run("database.apply", json!({"workspaceId": "w1", "databaseId": id, "baseRevision": revision, "ops": ops})).unwrap()
    };
    let (projects, tasks) = (create("Projects"), create("Tasks"));
    apply(&tasks, json!([
        {"type": "addColumn", "column": {"id": "fin", "name": "Done", "type": "checkbox", "config": {}}},
        {"type": "setRole", "role": "done", "columnId": "fin"},
        {"type": "addColumn", "column": {"id": "project", "name": "Project", "type": "relation", "config": {"targetDatabase": projects, "kinds": ["record"], "twoWay": true, "reverseName": "Tasks"}}}
    ]));
    let title = store.database(&tasks).unwrap().unwrap().schema.title_column;
    let template = run("database.template.save", json!({"workspaceId": "w1", "template": {"name": "Kickoff", "database": tasks, "relation": "project", "rows": [{"cells": {title.clone(): "Brief for {{parent.title}}"}}]}})).unwrap();
    apply(&projects, json!([{"type": "setAddTemplate", "templateId": template["id"]}]));
    let project_title = store.database(&projects).unwrap().unwrap().schema.title_column;
    apply(&projects, json!([{"type": "addRow", "rowId": "p1", "rank": "a", "cells": {project_title: "Wetlands"}}]));
    let listed = run("database.tasks.list", json!({"workspaceId": "w1"})).unwrap();
    let titles: Vec<&str> = listed["tasks"].as_array().unwrap().iter().map(|t| t["title"].as_str().unwrap()).collect();
    assert_eq!(titles, ["Brief for Wetlands"]);
    assert!(run("database.template.delete", json!({"workspaceId": "w1", "id": template["id"]})).is_err(), "Projects still makes it");
}

/// B1: each table in a container points back at it (its schema's `container`); a table moved
/// to another container leaves the first; "New table" adds one at the end; the idle sweep
/// mends a pointer at a container that no longer lists the table and a container's gone member.
#[test]
fn tables_point_at_their_container_and_the_sweep_keeps_both_sides_in_step() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let library = key_library::Library::open(dir.path()).unwrap();
    let plugins = Plugins::new(vec![key_databases::plugin()], Host::new(store.clone()).provide("library.records", records(library.clone())));
    let run = |name: &str, params: Value| {
        let call = plugins.prepare(name, params).unwrap().map_err(|e| format!("{e:?}"))?;
        plugins.dispatch(call.command, &call.args).unwrap()
    };
    let table = |title: &str| run("database.create", json!({"workspaceId": "w1", "title": title})).unwrap()["id"].as_str().unwrap().to_string();
    let container_of = |id: &str| store.database(id).unwrap().unwrap().schema.container;
    let (a, b) = (table("A"), table("B"));
    let first = run("database.container.save", json!({"workspaceId": "w1", "title": "One", "databases": [a, b]})).unwrap()["id"].as_str().unwrap().to_string();
    assert_eq!((container_of(&a), container_of(&b)), (Some(first.clone()), Some(first.clone())));
    let opened = run("database.open", json!({"workspaceId": "w1", "databaseId": a})).unwrap();
    assert_eq!(opened["schema"]["container"], json!(first));
    // B moves to a second container: the first no longer lists it.
    let second = run("database.container.save", json!({"workspaceId": "w1", "title": "Two", "databases": [b]})).unwrap()["id"].as_str().unwrap().to_string();
    assert_eq!(container_of(&b), Some(second.clone()));
    let one = run("database.container.get", json!({"workspaceId": "w1", "id": first})).unwrap();
    assert_eq!(one["databases"].as_array().unwrap().len(), 1);
    // New table at the end.
    let added = run("database.container.addTable", json!({"workspaceId": "w1", "id": first, "title": "C"})).unwrap();
    let c = added["database"]["id"].as_str().unwrap().to_string();
    assert_eq!(added["container"]["properties"]["databases"], json!([a, c]));
    assert_eq!(container_of(&c), Some(first.clone()));
    // Out of step (as after a crash or a sync): the sweep mends both sides.
    store.set_database_container(&b, Some(&first)).unwrap();
    let record = library.workspace_record(&first).unwrap().unwrap();
    library.save_record(Some(&first), "container", "One", &json!({"databases": [a, c, "gone"]}), "", Some(record.revision)).unwrap();
    store.set_database_container(&c, None).unwrap();
    run("database.sweep", json!({"workspaceId": "w1"})).unwrap();
    assert_eq!((container_of(&b), container_of(&c)), (None, Some(first.clone())));
    assert_eq!(library.workspace_record(&first).unwrap().unwrap().properties["databases"], json!([a, c]));
}
