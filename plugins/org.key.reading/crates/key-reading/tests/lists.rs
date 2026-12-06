//! Reading lists (roadmap L3): records in org.key.reading's `lists` collection, run through the
//! plugin's typed actions as the app runs them; each list keeps its own order, presets sort it
//! once, every change is one undo step (deleting a list too), and reading status is untouched.
use key_plugin::{Host, Plugins};
use key_store::{SourceInput, Store};
use serde_json::{Map, Value, json};

fn source(store: &Store, title: &str, family: &str, year: i64, citations: i64, pages: i64) -> String {
    let mut fields = Map::new();
    fields.insert("title".into(), json!(title));
    fields.insert("year".into(), json!(year));
    fields.insert("pageCount".into(), json!(pages));
    fields.insert("citedByCount".into(), json!(citations));
    fields.insert("fileHash".into(), json!(format!("hash-{title}")));
    let id = store.insert_source(SourceInput { kind: "pdf".into(), fields, ..Default::default() }).unwrap().id;
    store.writer().unwrap().execute("UPDATE sources SET creators = ?2 WHERE id = ?1", rusqlite::params![id, json!([{ "family": family, "given": "A" }]).to_string()]).unwrap();
    id
}

struct Fixture {
    _dir: tempfile::TempDir,
    store: Store,
    plugins: Plugins,
}

impl Fixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let plugins = Plugins::new(vec![key_reading::plugin()], Host::new(store.clone()));
        Self { _dir: dir, store, plugins }
    }
    fn run(&self, name: &str, mut params: Value) -> Result<Value, String> {
        params["workspaceId"] = json!("w1");
        let call = self.plugins.prepare(name, params).ok_or("not a package action")?.map_err(|e| format!("{e:?}"))?;
        self.plugins.dispatch(call.command, &call.args).ok_or("no package answered")?
    }
    fn order(&self, list: &str) -> Vec<String> {
        let view = self.run("reading.list.get", json!({ "id": list })).unwrap();
        view["items"].as_array().unwrap().iter().map(|e| e["id"].as_str().unwrap().to_string()).collect()
    }
}

#[test]
fn lists_are_created_added_to_and_each_keeps_its_own_order() {
    let f = Fixture::new();
    let a = source(&f.store, "Alpha", "Zed", 2001, 5, 10);
    let b = source(&f.store, "Beta", "Young", 2020, 50, 10);
    let c = source(&f.store, "Gamma", "Xu", 2010, 0, 10);

    let one = f.run("reading.list.create", json!({ "name": "  Thesis   chapter 2 ", "items": [a, b] })).unwrap();
    assert_eq!(one["name"], "Thesis chapter 2");
    let one = one["id"].as_str().unwrap().to_string();
    let two = f.run("reading.list.create", json!({ "name": "Weekend" })).unwrap()["id"].as_str().unwrap().to_string();
    assert!(f.run("reading.list.create", json!({ "name": "   " })).is_err(), "a list needs a name");

    let added = f.run("reading.list.add", json!({ "id": one, "items": [c, a, "no-such-source"] })).unwrap();
    assert_eq!(added["added"], 1, "a source already on the list keeps its place; unknown ids are skipped");
    assert_eq!(f.order(&one), [a.clone(), b.clone(), c.clone()]);
    f.run("reading.list.add", json!({ "id": two, "items": [c, a] })).unwrap();

    f.run("reading.list.reorder", json!({ "id": one, "items": [c, a, b] })).unwrap();
    assert_eq!(f.order(&one), [c.clone(), a.clone(), b.clone()]);
    assert_eq!(f.order(&two), [c.clone(), a.clone()], "the other list keeps its own order");
    // A partial order: those left out follow, in their order.
    f.run("reading.list.reorder", json!({ "id": one, "items": [b] })).unwrap();
    assert_eq!(f.order(&one), [b.clone(), c.clone(), a.clone()]);

    let lists = f.run("reading.list.list", json!({})).unwrap();
    let names: Vec<(&str, i64)> = lists["lists"].as_array().unwrap().iter().map(|l| (l["name"].as_str().unwrap(), l["count"].as_i64().unwrap())).collect();
    assert_eq!(names, [("Thesis chapter 2", 3), ("Weekend", 2)]);

    let removed = f.run("reading.list.remove", json!({ "id": two, "items": [c] })).unwrap();
    assert_eq!((removed["removed"].as_i64(), f.order(&two)), (Some(1), vec![a.clone()]));
    f.run("reading.list.rename", json!({ "id": two, "name": "Later" })).unwrap();
    assert_eq!(f.run("reading.list.get", json!({ "id": two })).unwrap()["name"], "Later");

    // Reading status is not a list's business.
    assert_eq!(f.store.reading(&a).unwrap().status, "unread");
    assert!(!f.store.reading(&a).unwrap().manual);
}

#[test]
fn sort_presets_reorder_a_list_by_added_year_citations_and_metadata() {
    let f = Fixture::new();
    let a = source(&f.store, "Alpha", "Zed", 2001, 5, 10);
    std::thread::sleep(std::time::Duration::from_millis(3));
    let b = source(&f.store, "Beta", "Young", 2020, 50, 10);
    std::thread::sleep(std::time::Duration::from_millis(3));
    let c = source(&f.store, "Gamma", "Xu", 2010, 0, 10);
    let list = f.run("reading.list.create", json!({ "name": "Sorted", "items": [b, a, c] })).unwrap()["id"].as_str().unwrap().to_string();
    let preset = |p: &str, descending: Option<bool>| {
        f.run("reading.list.reorder", json!({ "id": list, "preset": p, "descending": descending })).unwrap();
        f.order(&list)
    };
    assert_eq!(preset("added", None), [c.clone(), b.clone(), a.clone()], "newest added first");
    assert_eq!(preset("added", Some(false)), [a.clone(), b.clone(), c.clone()]);
    assert_eq!(preset("year", None), [b.clone(), c.clone(), a.clone()]);
    assert_eq!(preset("citations", None), [b.clone(), a.clone(), c.clone()]);
    assert_eq!(preset("metadata", None), [c.clone(), b.clone(), a.clone()], "first author A to Z: Xu, Young, Zed");
    assert!(f.run("reading.list.reorder", json!({ "id": list, "preset": "colour" })).is_err());
    assert!(f.run("reading.list.reorder", json!({ "id": list })).is_err(), "an order or a preset");
}

#[test]
fn every_change_is_one_undo_step_and_a_deleted_list_comes_back() {
    let f = Fixture::new();
    let a = source(&f.store, "Alpha", "Zed", 2001, 5, 10);
    let b = source(&f.store, "Beta", "Young", 2020, 50, 10);
    let list = f.run("reading.list.create", json!({ "name": "Undo me", "items": [a, b] })).unwrap()["id"].as_str().unwrap().to_string();
    f.run("reading.list.reorder", json!({ "id": list, "items": [b, a] })).unwrap();
    f.store.undo().unwrap();
    assert_eq!(f.order(&list), [a.clone(), b.clone()], "the reorder is undone");

    assert_eq!(f.run("reading.list.delete", json!({ "id": list })).unwrap()["deleted"], true);
    assert!(f.run("reading.list.get", json!({ "id": list })).is_err());
    f.store.undo().unwrap();
    assert_eq!(f.order(&list), [a.clone(), b.clone()], "Undo brings a deleted list back, in its order");
}

#[test]
fn trashed_sources_are_hidden_but_kept_and_progress_is_pages_seen_over_pages() {
    let f = Fixture::new();
    let a = source(&f.store, "Alpha", "Zed", 2001, 5, 10);
    let b = source(&f.store, "Beta", "Young", 2020, 50, 4);
    let list = f.run("reading.list.create", json!({ "name": "Progress", "items": [a, b] })).unwrap()["id"].as_str().unwrap().to_string();
    for page in [0, 1, 2, 5] {
        f.run("library.reading.event", json!({ "id": a, "page": page })).unwrap();
    }
    let view = f.run("reading.list.get", json!({ "id": list })).unwrap();
    let first = &view["items"][0];
    assert_eq!((first["pagesRead"].as_i64(), first["pageCount"].as_i64(), first["progress"].as_f64()), (Some(4), Some(10), Some(0.4)));
    assert_eq!(view["items"][1]["progress"].as_f64(), Some(0.0));

    f.store.trash(std::slice::from_ref(&a), true).unwrap();
    assert_eq!(f.order(&list), [b.clone()]);
    // Reordering what is shown keeps the trashed source, after it.
    f.run("reading.list.reorder", json!({ "id": list, "items": [b] })).unwrap();
    f.store.trash(std::slice::from_ref(&a), false).unwrap();
    assert_eq!(f.order(&list), [b.clone(), a.clone()]);
}

#[test]
fn list_actions_check_their_params_against_the_manifest() {
    let f = Fixture::new();
    for (name, params) in [
        ("reading.list.create", json!({})),
        ("reading.list.add", json!({ "id": "x" })),
        ("reading.list.reorder", json!({ "id": "x", "preset": "colour" })),
        ("reading.list.delete", json!({ "id": 3 })),
        ("reading.list.get", json!({ "id": "x", "extra": true })),
    ] {
        let mut params = params;
        params["workspaceId"] = json!("w1");
        assert!(f.plugins.prepare(name, params.clone()).unwrap().is_err(), "{name} {params}");
    }
}
