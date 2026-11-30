//! Turning org.key.fill off and on again (docs/architecture/plugin-packages.md, "Disabling"):
//! the kernel refuses its actions, the workspace host stops its instance and refuses its
//! commands, everything else keeps working, its recipes, runs and cells stay (and properties
//! renamed meanwhile are followed when it is back), and turning it on restores all of it.
use key_fill::{FillStore, engine::Recipe};
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, Kernel, PluginState, Registry, Route};
use key_plugin::{Host, Plugins};
use key_store::{SourceInput, Store};
use serde_json::{Value, json};
use std::path::PathBuf;

fn kernel() -> Kernel {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../first-party");
    let registry = Registry::load_dir(&dir).unwrap();
    assert!(registry.issues.is_empty(), "{:?}", registry.issues);
    assert!(registry.manifest("org.key.fill").is_some(), "the package's manifest sits beside the first-party ones");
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

/// Whether the ledger holds fill's `auto` job (the activity monitor's rows list each job).
fn auto_job(k: &Kernel) -> bool {
    let activity = serde_json::to_value(k.scheduler.activity(0)).unwrap();
    let rows = activity["rows"].as_array().cloned().unwrap_or_default();
    rows.iter().any(|r| r["plugin"] == "org.key.fill" && r["jobs"].as_array().is_some_and(|jobs| jobs.iter().any(|j| j["id"] == "auto")))
}

#[test]
fn the_kernel_refuses_fill_and_drops_its_job_while_it_is_off() {
    let mut k = kernel();
    let w = json!({"workspaceId": "w1"});
    assert_eq!(decide(&mut k, "fill.recipe.list", w.clone()), (Some(Route::Desktop), Some("org.key.fill".into()), "allow".into()));
    // The driver's actions run in the package's main part.
    assert_eq!(decide(&mut k, "fill.driver.active", w.clone()).0, Some(Route::Main));
    assert!(auto_job(&k), "the manifest's auto job is on the ledger");

    k.disable("org.key.fill").unwrap();
    assert_eq!(k.registry.state("org.key.fill"), Some(PluginState::Disabled));
    for action in ["fill.recipe.list", "fill.run.create", "fill.run.review", "fill.marks", "fill.cell.useAnswer", "fill.driver.start", "fill.driver.active", "fill.driver.auto"] {
        assert_eq!(decide(&mut k, action, w.clone()).2, "plugin_disabled", "{action}");
    }
    assert!(k.scheduler.account("org.key.fill").is_none(), "no job is woken for it");
    // The rest of the app: the library and its properties still run.
    assert_eq!(decide(&mut k, "library.summary.get", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "library.property.list", w.clone()).2, "allow");

    k.enable("org.key.fill").unwrap();
    assert_eq!(decide(&mut k, "fill.recipe.list", w).2, "allow");
    assert!(auto_job(&k));
}

#[test]
fn the_host_stops_fill_refuses_its_commands_and_keeps_its_data() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let source = store.insert_source(serde_json::from_value::<SourceInput>(json!({"kind": "reference", "title": "Sleep and memory", "abstract": "1,204 adults"})).unwrap()).unwrap().id;
    let recipe = store
        .fill()
        .save_fill_recipe(Recipe { property: "Sample size".into(), shape: "number".into(), method: "ai".into(), instruction: "How many?".into(), inputs: vec!["abstract".into()], ..Default::default() })
        .unwrap();
    store.save_property_definition("Sample size", &json!({"type": "number"})).unwrap();
    let plugins = Plugins::new(vec![key_fill::plugin()], Host::new(store.clone()));
    let recipes = |plugins: &Plugins| plugins.dispatch("store_fill_recipes", &json!({}));
    assert_eq!(recipes(&plugins).unwrap().unwrap()[0]["id"], recipe.id);
    let create = plugins.prepare("fill.run.create", json!({"workspaceId": "w1", "recipe": recipe, "ids": [source]})).unwrap().unwrap();
    assert_eq!(create.command, "store_fill_run_create");
    let run = plugins.dispatch(create.command, &create.args).unwrap().unwrap();

    plugins.set_disabled(&["org.key.fill".into()]);
    assert_eq!(recipes(&plugins), Some(Err("AI property fill is turned off in Settings › Plugins".into())));
    assert!(plugins.dispatch("store_fill_marks", &json!({})).unwrap().is_err());
    assert!(plugins.prepare("fill.run.list", json!({"workspaceId": "w1"})).unwrap().is_err());
    assert!(plugins.dispatch("store_list", &json!({})).is_none(), "the library's own commands are not the plugin's");
    // Its data stays, dormant; the library goes on, and a property renamed meanwhile is
    // followed when fill is back.
    store.rename_property("Sample size", "Participants").unwrap();
    assert_eq!(store.reader().unwrap().query_row("SELECT count(*) FROM fill_runs", [], |r| r.get::<_, i64>(0)).unwrap(), 1);

    plugins.set_disabled(&[]);
    let back = recipes(&plugins).unwrap().unwrap();
    assert_eq!(back[0]["property"], "Participants");
    let runs = plugins.dispatch("store_fill_runs", &json!({})).unwrap().unwrap();
    assert_eq!(runs[0]["id"], run["id"]);
    assert_eq!(runs[0]["recipe"]["property"], "Participants");
}
