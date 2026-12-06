//! Links attached to any column, tag and collection link ends, and two-way relations.
use super::*;
use serde_json::json;

fn store() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    (dir, store)
}
fn table(store: &Store, id: &str) {
    let schema: Schema = serde_json::from_value(json!({"columns":[
        {"id":"title","name":"Title","type":"title","config":{}},
        {"id":"notes","name":"Notes","type":"text","config":{}},
        {"id":"n","name":"Score","type":"number","config":{}}
    ],"titleColumn":"title","views":[]})).unwrap();
    store.create_database(id, &schema).unwrap();
}
fn rev(store: &Store, id: &str) -> i64 {
    store.database(id).unwrap().unwrap().revision
}
fn apply(store: &Store, id: &str, ops: serde_json::Value) -> DatabaseApplyResult {
    let ops: Vec<DatabaseOp> = serde_json::from_value(ops).unwrap();
    store.apply_database_ops(id, rev(store, id), &ops).unwrap()
}
fn backlinks(store: &Store, kind: &str, id: &str) -> Vec<String> {
    store.item_links(kind, id).unwrap().backlinks.iter().map(|l| l.from.anchor.clone().unwrap_or_default()).collect()
}

#[test]
fn any_column_holds_links_that_are_indexed_resolved_and_pruned() {
    let (_dir, store) = store();
    table(&store, "db");
    let source = store.insert_source(serde_json::from_value(json!({"kind":"reference","title":"Linked work","tags":["malaria"]})).unwrap()).unwrap();
    let collection = store.create_collection("Reading list", None, None).unwrap();
    apply(&store, "db", json!([{"type":"addRow","rowId":"r","rank":"A","cells":{"title":"Row","notes":"see"}}]));
    let refs = json!([{"kind":"source","id":source.id},{"kind":"tag","id":"malaria"},{"kind":"collection","id":collection.id},{"kind":"source","id":source.id}]);
    let applied = apply(&store, "db", json!([{"type":"setCellLinks","rowId":"r","columnId":"notes","refs":refs}]));
    let cells = &applied.rows[0].cells;
    assert_eq!(cells["notes"], "see", "the value stays");
    assert_eq!(cell_links(cells, "notes").len(), 3, "duplicates collapse");
    assert_eq!(backlinks(&store, "source", &source.id), vec!["row:r"]);
    // A later edit of the value keeps the links.
    let edited = apply(&store, "db", json!([{"type":"setCell","rowId":"r","columnId":"notes","value":"changed"}]));
    assert_eq!(cell_links(&edited.rows[0].cells, "notes").len(), 3);
    // Tag and collection ends resolve to their names; an unused tag does not exist.
    let ends = store.resolve_item_refs(&[ItemRef::new("tag", "malaria", None), ItemRef::new("collection", &collection.id, None), ItemRef::new("tag", "unused", None)]).unwrap();
    assert_eq!((ends[0].title.as_str(), ends[0].exists), ("malaria", true));
    assert_eq!((ends[1].title.as_str(), ends[1].detail.as_deref()), ("Reading list", Some("collection")));
    assert!(!ends[2].exists);
    // Relation columns keep their links as their value.
    let ops: Vec<DatabaseOp> = serde_json::from_value(json!([{"type":"setCellLinks","rowId":"r","columnId":"title","refs":[{"kind":"","id":"x"}]}])).unwrap();
    assert!(store.apply_database_ops("db", rev(&store, "db"), &ops).is_err());
    // Clearing removes the map; deleting the column drops its links.
    let cleared = apply(&store, "db", json!([{"type":"setCellLinks","rowId":"r","columnId":"notes","refs":[]}]));
    assert!(!cleared.rows[0].cells.contains_key(CELL_LINKS));
    apply(&store, "db", json!([{"type":"setCellLinks","rowId":"r","columnId":"n","refs":[{"kind":"source","id":source.id}]}]));
    apply(&store, "db", json!([{"type":"deleteColumn","columnId":"n"}]));
    let row = apply(&store, "db", json!([{"type":"setCell","rowId":"r","columnId":"notes","value":"x"}])).rows.remove(0);
    assert!(!row.cells.contains_key(CELL_LINKS));
    assert!(backlinks(&store, "source", &source.id).is_empty());
}

#[test]
fn link_targets_offer_tags_and_collections_only_when_asked() {
    let (_dir, store) = store();
    store.insert_source(serde_json::from_value(json!({"kind":"reference","title":"T","tags":["malaria","maths"]})).unwrap()).unwrap();
    store.create_collection("Malaria review", None, None).unwrap();
    let all = store.link_targets("mal", &[], 10).unwrap();
    assert!(!all.iter().any(|t| t.item.kind == "tag" || t.item.kind == "collection"));
    let asked = store.link_targets("mal", &["tag".into(), "collection".into()], 10).unwrap();
    let kinds: Vec<_> = asked.iter().map(|t| (t.item.kind.as_str(), t.title.as_str())).collect();
    assert_eq!(kinds, vec![("tag", "malaria"), ("collection", "Malaria review")]);
}

#[test]
fn two_way_relations_mirror_adds_removes_and_deletes_across_databases() {
    let (_dir, store) = store();
    table(&store, "papers");
    table(&store, "people");
    apply(&store, "people", json!([{"type":"addRow","rowId":"ada","rank":"A","cells":{"title":"Ada"}},{"type":"addRow","rowId":"bo","rank":"B","cells":{"title":"Bo"}}]));
    let created = apply(&store, "papers", json!([{"type":"addColumn","column":{"id":"authors","name":"Authors","type":"relation","config":{"targetDatabase":"people","kinds":["record"],"twoWay":true,"reverseName":"Papers"}}}]));
    assert_eq!(created.also_changed.len(), 1);
    let papers = store.database("papers").unwrap().unwrap().schema;
    let partner = papers.columns.iter().find(|c| c.id == "authors").unwrap().config["twoWay"].as_str().unwrap().to_string();
    let people = store.database("people").unwrap().unwrap().schema;
    let reverse = people.columns.iter().find(|c| c.id == partner).unwrap();
    assert_eq!((reverse.name.as_str(), reverse.config["twoWay"].as_str()), ("Papers", Some("authors")));
    let ada = json!({"kind":"record","id":"people","anchor":"row:ada"});
    let bo = json!({"kind":"record","id":"people","anchor":"row:bo"});
    let result = apply(&store, "papers", json!([{"type":"addRow","rowId":"p1","rank":"A","cells":{"title":"Paper","authors":[ada]}}]));
    assert_eq!(result.also_changed[0].0, "people");
    let back = |row: &str| refs_of(store.database_row("people", row).unwrap().unwrap().cells.get(&partner));
    let p1 = ItemRef::new("record", "papers", Some("row:p1"));
    assert_eq!(back("ada"), vec![p1.clone()]);
    apply(&store, "papers", json!([{"type":"setCell","rowId":"p1","columnId":"authors","value":[bo]}]));
    assert_eq!((back("ada"), back("bo")), (vec![], vec![p1.clone()]));
    // Editing the partner side mirrors back.
    apply(&store, "people", json!([{"type":"setCell","rowId":"ada","columnId":partner,"value":[{"kind":"record","id":"papers","anchor":"row:p1"}]}]));
    let authors = refs_of(store.database_row("papers", "p1").unwrap().unwrap().cells.get("authors"));
    assert_eq!(authors.len(), 2);
    // Deleting a row removes it from its partners.
    apply(&store, "papers", json!([{"type":"deleteRow","rowId":"p1"}]));
    assert_eq!((back("ada"), back("bo")), (vec![], vec![]));
    // Deleting one side makes the other one-way.
    apply(&store, "papers", json!([{"type":"deleteColumn","columnId":"authors"}]));
    let people = store.database("people").unwrap().unwrap().schema;
    assert!(people.columns.iter().find(|c| c.id == partner).unwrap().config.get("twoWay").is_none());
}

#[test]
fn turning_on_two_way_mirrors_existing_values_within_one_database() {
    let (_dir, store) = store();
    table(&store, "db");
    apply(&store, "db", json!([
        {"type":"addColumn","column":{"id":"cites","name":"Cites","type":"relation","config":{"targetDatabase":"db","kinds":["record"]}}},
        {"type":"addRow","rowId":"a","rank":"A","cells":{"title":"A"}},
        {"type":"addRow","rowId":"b","rank":"B","cells":{"title":"B","cites":[{"kind":"record","id":"db","anchor":"row:a"}]}}
    ]));
    let updated = apply(&store, "db", json!([{"type":"updateColumn","column":{"id":"cites","name":"Cites","type":"relation","config":{"targetDatabase":"db","kinds":["record"],"twoWay":true,"reverseName":"Cited by"}}}]));
    assert!(updated.also_changed.is_empty());
    let schema = store.database("db").unwrap().unwrap().schema;
    let cited_by = schema.columns.iter().find(|c| c.name == "Cited by").unwrap().id.clone();
    let a = store.database_row("db", "a").unwrap().unwrap();
    assert_eq!(refs_of(a.cells.get(&cited_by)), vec![ItemRef::new("record", "db", Some("row:b"))]);
}

#[test]
fn undo_and_redo_of_cell_links_restore_the_links_and_their_backlinks() {
    let (_dir, store) = store();
    table(&store, "db");
    let source = store.insert_source(serde_json::from_value(json!({"kind":"reference","title":"Linked work"})).unwrap()).unwrap();
    apply(&store, "db", json!([{"type":"addRow","rowId":"r","rank":"A","cells":{"title":"Row","notes":"see"}}]));
    let applied = apply(&store, "db", json!([{"type":"setCellLinks","rowId":"r","columnId":"notes","refs":[{"kind":"source","id":source.id}]}]));
    assert!(applied.entry.is_some(), "a link edit is one undo step");
    let links = |store: &Store| cell_links(&store.database_row("db", "r").unwrap().unwrap().cells, "notes").len();
    assert_eq!((links(&store), backlinks(&store, "source", &source.id)), (1, vec!["row:r".to_string()]));
    let before = rev(&store, "db");
    store.undo().unwrap();
    assert_eq!(links(&store), 0, "undo takes the link out");
    assert!(backlinks(&store, "source", &source.id).is_empty(), "and its backlink");
    assert!(rev(&store, "db") > before, "open tables see the change");
    assert_eq!(store.database_row("db", "r").unwrap().unwrap().cells["notes"], "see", "the value stays");
    store.redo().unwrap();
    assert_eq!((links(&store), backlinks(&store, "source", &source.id)), (1, vec!["row:r".to_string()]));
    // Clearing, then undoing the clear, brings the links back.
    apply(&store, "db", json!([{"type":"setCellLinks","rowId":"r","columnId":"notes","refs":[]}]));
    assert_eq!(links(&store), 0);
    store.undo().unwrap();
    assert_eq!((links(&store), backlinks(&store, "source", &source.id)), (1, vec!["row:r".to_string()]));
}

#[test]
fn undo_of_a_two_way_relation_edit_also_undoes_its_mirror() {
    let (_dir, store) = store();
    table(&store, "papers");
    table(&store, "people");
    apply(&store, "people", json!([{"type":"addRow","rowId":"ada","rank":"A","cells":{"title":"Ada"}},{"type":"addRow","rowId":"bo","rank":"B","cells":{"title":"Bo"}}]));
    apply(&store, "papers", json!([{"type":"addColumn","column":{"id":"authors","name":"Authors","type":"relation","config":{"targetDatabase":"people","kinds":["record"],"twoWay":true,"reverseName":"Papers"}}}]));
    let partner = store.database("papers").unwrap().unwrap().schema.columns.iter().find(|c| c.id == "authors").unwrap().config["twoWay"].as_str().unwrap().to_string();
    apply(&store, "papers", json!([{"type":"addRow","rowId":"p1","rank":"A","cells":{"title":"Paper"}}]));
    let ada = json!({"kind":"record","id":"people","anchor":"row:ada"});
    let bo = json!({"kind":"record","id":"people","anchor":"row:bo"});
    let p1 = ItemRef::new("record", "papers", Some("row:p1"));
    let back = |row: &str| refs_of(store.database_row("people", row).unwrap().unwrap().cells.get(&partner));
    let authors = || refs_of(store.database_row("papers", "p1").unwrap().unwrap().cells.get("authors")).len();
    let applied = apply(&store, "papers", json!([{"type":"setCell","rowId":"p1","columnId":"authors","value":[ada]}]));
    assert!(applied.entry.is_some());
    assert_eq!((authors(), back("ada")), (1, vec![p1.clone()]));
    apply(&store, "papers", json!([{"type":"setCell","rowId":"p1","columnId":"authors","value":[bo]}]));
    assert_eq!((back("ada"), back("bo")), (vec![], vec![p1.clone()]));
    let people_before = rev(&store, "people");
    store.undo().unwrap();
    assert_eq!((back("ada"), back("bo")), (vec![p1.clone()], vec![]), "the mirror goes back with the cell");
    assert!(rev(&store, "people") > people_before, "the partner database sees the change");
    assert_eq!(store.item_links("record", "people").unwrap().backlinks.iter().filter(|l| l.to.anchor.as_deref() == Some("row:bo")).count(), 0);
    store.undo().unwrap();
    assert_eq!((authors(), back("ada"), back("bo")), (0, vec![], vec![]));
    store.redo().unwrap();
    store.redo().unwrap();
    assert_eq!((back("ada"), back("bo")), (vec![], vec![p1.clone()]));
    // Undoing an edit made on the partner side restores both sides as well.
    apply(&store, "people", json!([{"type":"setCell","rowId":"ada","columnId":partner,"value":[{"kind":"record","id":"papers","anchor":"row:p1"}]}]));
    assert_eq!(authors(), 2);
    store.undo().unwrap();
    assert_eq!((authors(), back("ada")), (1, vec![]));
}

#[test]
fn add_cell_refs_appends_to_a_relation_once_as_one_undo_step_with_mirrors() {
    let (_dir, store) = store();
    table(&store, "papers");
    table(&store, "people");
    apply(&store, "people", json!([{"type":"addRow","rowId":"ada","rank":"A","cells":{"title":"Ada"}},{"type":"addRow","rowId":"bo","rank":"B","cells":{"title":"Bo"}},{"type":"addRow","rowId":"cy","rank":"C","cells":{"title":"Cy"}}]));
    apply(&store, "papers", json!([{"type":"addColumn","column":{"id":"authors","name":"Authors","type":"relation","config":{"targetDatabase":"people","kinds":["record"],"twoWay":true}}}]));
    let partner = store.database("papers").unwrap().unwrap().schema.columns.iter().find(|c| c.id == "authors").unwrap().config["twoWay"].as_str().unwrap().to_string();
    let person = |id: &str| json!({"kind":"record","id":"people","anchor":format!("row:{id}")});
    apply(&store, "papers", json!([{"type":"addRow","rowId":"p1","rank":"A","cells":{"title":"Paper","authors":[person("bo")]}}]));
    let applied = apply(&store, "papers", json!([{"type":"addCellRefs","rowId":"p1","columnId":"authors","refs":[person("ada"),person("bo"),person("cy"),person("ada")]}]));
    assert!(applied.entry.is_some());
    let authors = || refs_of(store.database_row("papers", "p1").unwrap().unwrap().cells.get("authors")).into_iter().map(|r| r.anchor.unwrap()).collect::<Vec<_>>();
    assert_eq!(authors(), vec!["row:bo", "row:ada", "row:cy"], "kept first, then new ones, each once");
    let back = |row: &str| refs_of(store.database_row("people", row).unwrap().unwrap().cells.get(&partner)).len();
    assert_eq!((back("ada"), back("bo"), back("cy")), (1, 1, 1));
    store.undo().unwrap();
    assert_eq!(authors(), vec!["row:bo"]);
    assert_eq!((back("ada"), back("bo"), back("cy")), (0, 1, 0), "one undo takes all the added links and their mirrors out");
    // Only relations take refs; refs outside the column's target are refused.
    let ops: Vec<DatabaseOp> = serde_json::from_value(json!([{"type":"addCellRefs","rowId":"p1","columnId":"notes","refs":[person("ada")]}])).unwrap();
    assert!(store.apply_database_ops("papers", rev(&store, "papers"), &ops).is_err());
    let ops: Vec<DatabaseOp> = serde_json::from_value(json!([{"type":"addCellRefs","rowId":"p1","columnId":"authors","refs":[{"kind":"source","id":"s"}]}])).unwrap();
    assert!(store.apply_database_ops("papers", rev(&store, "papers"), &ops).is_err());
}

fn refs_of(value: Option<&Json>) -> Vec<ItemRef> {
    value.and_then(Json::as_array).map(|refs| refs.iter().filter_map(|v| serde_json::from_value(v.clone()).ok()).collect()).unwrap_or_default()
}

/// A big paste into a two-way relation writes each partner row once per batch, not once per
/// row naming it. `KEY_DB_BULK_ROWS=50000` times the large-library seed's size.
#[test]
fn bulk_rows_with_two_way_relations_mirror_every_link() {
    let rows: usize = std::env::var("KEY_DB_BULK_ROWS").ok().and_then(|n| n.parse().ok()).unwrap_or(3000);
    let people = 600;
    let (_dir, store) = store();
    table(&store, "papers");
    table(&store, "people");
    let started = std::time::Instant::now();
    let rank = |i: usize| format!("{:0>6}V", i);
    let ops: Vec<_> = (0..people).map(|i| json!({"type":"addRow","rowId":format!("p{i}"),"rank":rank(i),"cells":{"title":format!("Person {i}")}})).collect();
    apply(&store, "people", json!(ops));
    apply(&store, "papers", json!([{"type":"addColumn","column":{"id":"authors","name":"Authors","type":"relation","config":{"targetDatabase":"people","kinds":["record"],"twoWay":true,"reverseName":"Papers"}}}]));
    for start in (0..rows).step_by(1000) {
        let ops: Vec<_> = (start..(start + 1000).min(rows)).map(|i| json!({"type":"addRow","rowId":format!("r{i}"),"rank":rank(i),"cells":{
            "title":format!("Paper {i}"),"n":i % 45,
            "authors":[{"kind":"record","id":"people","anchor":format!("row:p{}", i % people)},{"kind":"record","id":"people","anchor":format!("row:p{}", (i * 13) % people)}]
        }})).collect();
        apply(&store, "papers", json!(ops));
    }
    eprintln!("{rows} rows with two-way relations in {} ms", started.elapsed().as_millis());
    let partner = store.database("papers").unwrap().unwrap().schema.columns.iter().find(|c| c.id == "authors").unwrap().config["twoWay"].as_str().unwrap().to_string();
    let mut expected = vec![0usize; people];
    for i in 0..rows {
        expected[i % people] += 1;
        if (i * 13) % people != i % people { expected[(i * 13) % people] += 1; }
    }
    for p in [0, 1, 7, people - 1] {
        let back = refs_of(store.database_row("people", &format!("p{p}")).unwrap().unwrap().cells.get(&partner));
        assert_eq!(back.len(), expected[p], "person {p}");
        // Its links are what a full rewrite would leave: one per reference, in order, each
        // under the partner column.
        let db = store.db().unwrap();
        let links: Vec<(i64, String, Option<String>)> = db
            .prepare("SELECT seq, to_anchor, owner_part FROM links WHERE owner_kind='row' AND owner_id=?1 ORDER BY seq").unwrap()
            .query_map([format!("p{p}")], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap()
            .map(|r| r.unwrap()).collect();
        let part = format!("people/{partner}");
        assert_eq!(links, back.iter().enumerate().map(|(i, r)| (i as i64, r.anchor.clone().unwrap(), Some(part.clone()))).collect::<Vec<_>>());
    }
}

/// A partner row that only gains back-references keeps its search entries; a title edit
/// still reindexes it.
#[test]
fn back_references_alone_leave_a_rows_search_entries_alone() {
    let (_dir, store) = store();
    table(&store, "papers");
    table(&store, "people");
    apply(&store, "people", json!([{"type":"addRow","rowId":"p0","rank":"A","cells":{"title":"Ada Lovelace"}}]));
    apply(&store, "papers", json!([{"type":"addColumn","column":{"id":"authors","name":"Authors","type":"relation","config":{"targetDatabase":"people","kinds":["record"],"twoWay":true}}}]));
    let entries = |store: &Store| -> Vec<(i64, String)> {
        let db = store.db().unwrap();
        let mut statement = db.prepare("SELECT rowid, text FROM db_row_search_cells WHERE row_id='p0' ORDER BY rowid").unwrap();
        let rows = statement.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().map(|r| r.unwrap()).collect();
        rows
    };
    let before = entries(&store);
    assert_eq!(before.iter().map(|(_, t)| t.as_str()).collect::<Vec<_>>(), ["Ada Lovelace"]);
    // A paste big enough to be a bulk write.
    let ops: Vec<_> = (0..120).map(|i| json!({"type":"addRow","rowId":format!("r{i}"),"rank":format!("{i:0>4}V"),"cells":{"title":format!("Paper {i}"),"authors":[{"kind":"record","id":"people","anchor":"row:p0"}]}})).collect();
    apply(&store, "papers", json!(ops));
    assert_eq!(entries(&store), before);
    let partner = store.database("papers").unwrap().unwrap().schema.columns.iter().find(|c| c.id == "authors").unwrap().config["twoWay"].as_str().unwrap().to_string();
    assert_eq!(refs_of(store.database_row("people", "p0").unwrap().unwrap().cells.get(&partner)).len(), 120);
    apply(&store, "people", json!([{"type":"setCell","rowId":"p0","columnId":"title","value":"Ada King"}]));
    assert_eq!(entries(&store).iter().map(|(_, t)| t.as_str()).collect::<Vec<_>>(), ["Ada King"]);
}

/// B4: a project's new row makes its template's tasks in the Tasks database, in the same
/// write: placeholders filled, each task pointing at the project through a two-way relation,
/// and one undo takes the tasks back.
#[test]
fn a_new_row_makes_its_template_rows_in_another_database_in_one_undoable_write() {
    use super::{Template, TemplateRow, Templates, templates::fill};
    let (_dir, store) = store();
    table(&store, "projects");
    table(&store, "tasks");
    apply(&store, "tasks", json!([
        {"type":"addColumn","column":{"id":"due","name":"Due","type":"date","config":{}}},
        {"type":"addColumn","column":{"id":"project","name":"Project","type":"relation","config":{"targetDatabase":"projects","kinds":["record"],"twoWay":true,"reverseName":"Tasks"}}}
    ]));
    let partner = store.database("tasks").unwrap().unwrap().schema.columns.iter().find(|c| c.id == "project").unwrap().config["twoWay"].as_str().unwrap().to_string();
    let row = |cells: serde_json::Value| TemplateRow { cells: serde_json::from_value(cells).unwrap() };
    let templates = Templates(&store);
    assert!(templates.save(&Template { id: String::new(), name: "Kickoff".into(), database: "tasks".into(), relation: Some("due".into()), rows: vec![row(json!({}))], revision: 0 }, None).is_err(), "the link column must be a relation");
    let kickoff = templates.save(&Template { id: String::new(), name: "Kickoff".into(), database: "tasks".into(), relation: Some("project".into()), rows: vec![
        row(json!({"title": "Plan {{parent.title}}", "due": "{{today+7}}"})),
        row(json!({"title": "Review {{parent.title}}", "due": "{{nothing}}"})),
    ], revision: 0 }, None).unwrap();
    apply(&store, "projects", json!([{"type":"setAddTemplate","templateId": kickoff.id}]));
    let result = apply(&store, "projects", json!([{"type":"addRow","rowId":"heron","rank":"A","cells":{"title":"Heron survey"}}]));
    assert!(result.also_changed.iter().any(|(id, _)| id == "tasks"), "the tasks database changed too");
    let made: Vec<(String, Json)> = {
        let mut snapshot = store.database_snapshot("tasks").unwrap();
        snapshot.window(&Default::default(), 0, 10).unwrap().rows.into_iter().map(|r| (r.cells["title"].as_str().unwrap().to_string(), r.cells.get("due").cloned().unwrap_or(Json::Null))).collect()
    };
    let in_a_week = super::column_types::civil_date(crate::now_ms().div_euclid(86_400_000) + 7);
    assert_eq!(made, [("Plan Heron survey".to_string(), json!(in_a_week)), ("Review Heron survey".to_string(), Json::Null)], "a value its column cannot hold is left out");
    let tasks = refs_of(store.database_row("projects", "heron").unwrap().unwrap().cells.get(&partner));
    assert_eq!(tasks.len(), 2, "the project lists both tasks");
    // One undo: the made tasks go, the project's list empties; the project row stays.
    store.undo().unwrap();
    assert_eq!(store.database_snapshot("tasks").unwrap().len(), 0);
    assert!(refs_of(store.database_row("projects", "heron").unwrap().unwrap().cells.get(&partner)).is_empty());
    assert!(templates.delete(&kickoff.id).is_err(), "a rule uses it");
    // Placeholders: parent cells, the title, and days from today.
    let parent: serde_json::Map<String, Json> = serde_json::from_value(json!({"name": "Ibis", "n": 3})).unwrap();
    assert_eq!(fill(&json!("{{parent.title}} #{{parent.n}} by {{ today-1 }}"), &parent, "name", 20_000), json!(format!("Ibis #3 by {}", super::column_types::civil_date(19_999))));
}
