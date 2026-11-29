use super::*;
mod store_tests {
    use super::*;
    use serde_json::json;
    fn schema() -> Schema {
        Schema {
            columns: vec![
                Column {
                    id: "title".into(),
                    name: "Name".into(),
                    kind: "title".into(),
                    config: json!({}),
                },
                Column {
                    id: "n".into(),
                    name: "Number".into(),
                    kind: "number".into(),
                    config: json!({}),
                },
            ],
            title_column: "title".into(),
            views: vec![],
        }
    }
    #[test]
    fn registry_checks_values_and_converts_supported_types() {
        let config = json!({"options":[{"id":"a","name":"Ready","color":"blue"}]});
        assert!(column_type("select").unwrap().valid(&json!("a"), &config));
        assert!(
            !column_type("select")
                .unwrap()
                .valid(&json!("missing"), &config)
        );
        assert_eq!(
            column_type("select").unwrap().text(&json!("a"), &config),
            "Ready"
        );
        assert!(
            column_type("multiSelect")
                .unwrap()
                .valid(&json!(["a"]), &config)
        );
        assert!(
            !column_type("checkbox")
                .unwrap()
                .valid(&json!(1), &json!({}))
        );
        assert_eq!(
            column_type("number")
                .unwrap()
                .convert(&json!("42"), "text", &json!({})),
            Some(json!(42.0))
        );
        assert_eq!(
            column_type("number")
                .unwrap()
                .convert(&json!("bad"), "text", &json!({})),
            None
        );
    }
    #[test]
    fn conversion_keeps_the_latest_value() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let mut schema = schema();
        store.create_database("db", &schema).unwrap();
        let row = store
            .save_database_row(
                "db",
                None,
                &rank_between(None, None).unwrap(),
                None,
                json!({"n":42}).as_object().unwrap(),
                "",
            )
            .unwrap();
        schema.columns[1].kind = "text".into();
        store.save_database_schema("db", &schema).unwrap();
        let current = store.database_row("db", &row.id).unwrap().unwrap();
        assert_eq!(current.cells["n"], json!("42"));
        store
            .save_database_row(
                "db",
                Some(&row.id),
                &row.rank,
                None,
                json!({"n":"56"}).as_object().unwrap(),
                "",
            )
            .unwrap();
        schema.columns[1].kind = "number".into();
        store.save_database_schema("db", &schema).unwrap();
        assert_eq!(
            store.database_row("db", &row.id).unwrap().unwrap().cells["n"],
            json!(56.0)
        );
    }
    #[test]
    fn ranks_stay_between_bounds() {
        let mut right = rank_between(None, None).unwrap();
        for _ in 0..100 {
            let next = rank_between(None, Some(&right)).unwrap();
            assert!(next < right);
            right = next;
        }
        let mut left = rank_between(None, None).unwrap();
        for _ in 0..100 {
            let next = rank_between(Some(&left), None).unwrap();
            assert!(next > left);
            left = next;
        }
        assert!(rank_between(Some("z"), Some("a")).is_err());
    }
    #[test]
    fn rows_schema_types_and_undo() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let mut schema = schema();
        store.create_database("db", &schema).unwrap();
        let cells = json!({"title":"A","n":42}).as_object().unwrap().clone();
        let row = store
            .save_database_row(
                "db",
                None,
                &rank_between(None, None).unwrap(),
                None,
                &cells,
                "body",
            )
            .unwrap();
        assert_eq!(store.database_row("db", &row.id).unwrap().unwrap(), row);
        assert!(
            store
                .save_database_row(
                    "db",
                    Some(&row.id),
                    &row.rank,
                    None,
                    json!({"n":"bad"}).as_object().unwrap(),
                    ""
                )
                .is_err()
        );
        schema.columns[1].kind = "checkbox".into();
        store.save_database_schema("db", &schema).unwrap();
        assert!(
            !store
                .database_row("db", &row.id)
                .unwrap()
                .unwrap()
                .cells
                .contains_key("n")
        );
        schema.columns[1].kind = "number".into();
        store.save_database_schema("db", &schema).unwrap();
        assert_eq!(
            store.database_row("db", &row.id).unwrap().unwrap().cells["n"],
            json!(42)
        );
        store.delete_database_row("db", &row.id).unwrap().unwrap();
        assert!(store.database_row("db", &row.id).unwrap().is_none());
        let rev = store.database("db").unwrap().unwrap().revision;
        store.undo().unwrap();
        assert!(store.database("db").unwrap().unwrap().revision > rev);
        assert_eq!(
            store.database_row("db", &row.id).unwrap().unwrap().body,
            "body"
        );
        store.redo().unwrap();
        assert!(store.database_row("db", &row.id).unwrap().is_none());
        schema.columns.pop();
        store.save_database_schema("db", &schema).unwrap();
        schema.columns.push(Column {
            id: "n".into(),
            name: "New".into(),
            kind: "number".into(),
            config: json!({}),
        });
        assert!(store.save_database_schema("db", &schema).is_err());
    }
}
mod view_tests {
    use super::*;
    use serde_json::json;
    use std::time::{Duration, Instant};
    fn schema() -> Schema {
        Schema {
            columns: vec![
                Column {
                    id: "title".into(),
                    name: "Name".into(),
                    kind: "title".into(),
                    config: json!({}),
                },
                Column {
                    id: "n".into(),
                    name: "Number".into(),
                    kind: "number".into(),
                    config: json!({}),
                },
                Column {
                    id: "done".into(),
                    name: "Done".into(),
                    kind: "checkbox".into(),
                    config: json!({}),
                },
            ],
            title_column: "title".into(),
            views: vec![],
        }
    }
    #[test]
    fn views_filter_sort_group_search_and_update() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        store.create_database("db", &schema()).unwrap();
        let mut rank = rank_between(None, None).unwrap();
        for (title, n, done) in [("Alpha", 3, true), ("Beta", 1, false), ("Gamma", 2, true)] {
            store
                .save_database_row(
                    "db",
                    None,
                    &rank,
                    None,
                    json!({"title":title,"n":n,"done":done})
                        .as_object()
                        .unwrap(),
                    "body",
                )
                .unwrap();
            rank = rank_between(Some(&rank), None).unwrap();
        }
        let mut snapshot = store.database_snapshot("db").unwrap();
        let spec = ViewSpec {
            filter: Some(ViewFilter::All {
                filters: vec![
                    ViewFilter::Condition {
                        column: "n".into(),
                        op: "greater".into(),
                        value: json!(1),
                    },
                    ViewFilter::Not {
                        filter: Box::new(ViewFilter::Condition {
                            column: "title".into(),
                            op: "is".into(),
                            value: json!("missing"),
                        }),
                    },
                ],
            }),
            sorts: vec![ViewSort {
                column: "n".into(),
                descending: true,
            }],
            group: Some("done".into()),
            search: String::new(),
        };
        let page = snapshot.window(&spec, 0, 1).unwrap();
        assert_eq!(page.total, 2);
        assert_eq!(page.rows[0].cells["title"], "Alpha");
        assert_eq!(
            page.groups,
            vec![ViewGroup {
                value: json!(true),
                count: 2,
                offset: 0
            }]
        );
        let id = page.rows[0].id.clone();
        snapshot.set_cell(&store, &id, "n", json!(0)).unwrap();
        let page = snapshot.window(&spec, 0, 20).unwrap();
        assert_eq!(page.total, 1);
        assert_eq!(page.rows[0].cells["title"], "Gamma");
        assert_eq!(store.database_row("db", &id).unwrap().unwrap().body, "body");
        let search = ViewSpec {
            search: "bet".into(),
            ..Default::default()
        };
        assert_eq!(
            snapshot.window(&search, 0, 20).unwrap().rows[0].cells["title"],
            "Beta"
        );
        let any = ViewSpec {
            filter: Some(ViewFilter::Any {
                filters: vec![
                    ViewFilter::Condition {
                        column: "done".into(),
                        op: "is".into(),
                        value: json!(false),
                    },
                    ViewFilter::Condition {
                        column: "n".into(),
                        op: "is".into(),
                        value: json!(0),
                    },
                ],
            }),
            ..Default::default()
        };
        assert_eq!(snapshot.window(&any, 0, 20).unwrap().total, 2);
        assert!(
            snapshot
                .window(
                    &ViewSpec {
                        sorts: vec![ViewSort {
                            column: "missing".into(),
                            descending: false
                        }],
                        ..Default::default()
                    },
                    0,
                    1
                )
                .is_err()
        );
        let mut other = store.database_snapshot("db").unwrap();
        snapshot
            .set_cell(&store, &id, "title", json!("Changed"))
            .unwrap();
        assert!(other.set_cell(&store, &id, "n", json!(9)).is_err());
        assert_eq!(
            store.database_row("db", &id).unwrap().unwrap().cells["title"],
            json!("Changed")
        );
    }
    #[test]
    fn snapshot_row_edits_write_through_and_invalidate_views() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        store.create_database("db", &schema()).unwrap();
        let mut snapshot = store.database_snapshot("db").unwrap();
        let rank = rank_between(None, None).unwrap();
        let a = snapshot
            .add_row(
                &store,
                &rank,
                json!({"title":"A","n":2}).as_object().unwrap(),
                "body",
            )
            .unwrap();
        let next = rank_between(Some(&rank), None).unwrap();
        let b = snapshot
            .add_row(
                &store,
                &next,
                json!({"title":"B","n":1}).as_object().unwrap(),
                "",
            )
            .unwrap();
        let spec = ViewSpec::default();
        assert_eq!(snapshot.window(&spec, 0, 10).unwrap().rows[0].id, a.id);
        snapshot
            .move_row(&store, &b.id, &rank_between(None, Some(&rank)).unwrap())
            .unwrap();
        assert_eq!(snapshot.window(&spec, 0, 10).unwrap().rows[0].id, b.id);
        snapshot.delete_row(&store, &a.id).unwrap().unwrap();
        assert_eq!(snapshot.window(&spec, 0, 10).unwrap().total, 1);
        store.undo().unwrap();
        assert_eq!(
            store.database_row("db", &a.id).unwrap().unwrap().body,
            "body"
        );
        assert!(snapshot.move_row(&store, &b.id, &rank).is_err());
        assert_eq!(store.database_snapshot("db").unwrap().len(), 2);
    }
    #[test]
    fn snapshot_performance_50000_rows() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let mut schema = schema();
        for i in 0..9 {
            schema.columns.push(Column {
                id: format!("c{i}"),
                name: format!("Column {i}"),
                kind: "text".into(),
                config: json!({}),
            });
        }
        store.create_database("performance", &schema).unwrap();
        {
            let db = store.db().unwrap();
            let tx = db.unchecked_transaction().unwrap();
            let mut stmt=tx.prepare("INSERT INTO db_rows(id,database_id,rank,cells,created_at,updated_at) VALUES (?1,'performance',?2,?3,0,0)").unwrap();
            for i in 0..50_000 {
                let mut cells =
                    json!({"title":format!("Row {i}"),"n":(i*7919)%50_000,"done":i%2==0})
                        .as_object()
                        .unwrap()
                        .clone();
                for j in 0..9 {
                    cells.insert(format!("c{j}"), json!(format!("value {}", i % 100)));
                }
                stmt.execute(params![
                    format!("r{i}"),
                    format!("{i:08}"),
                    Json::Object(cells).to_string()
                ])
                .unwrap();
            }
            drop(stmt);
            tx.commit().unwrap();
        }
        let start = Instant::now();
        let mut snapshot = store.database_snapshot("performance").unwrap();
        let load = start.elapsed();
        assert_eq!(snapshot.len(), 50_000);
        let sort = ViewSpec {
            sorts: vec![ViewSort {
                column: "n".into(),
                descending: false,
            }],
            ..Default::default()
        };
        let start = Instant::now();
        let sorted = snapshot.window(&sort, 0, 200).unwrap();
        let sort_time = start.elapsed();
        assert_eq!(sorted.rows[0].cells["n"], 0);
        let filter = ViewSpec {
            filter: Some(ViewFilter::Condition {
                column: "n".into(),
                op: "greater".into(),
                value: json!(25_000),
            }),
            ..Default::default()
        };
        let start = Instant::now();
        let filtered = snapshot.window(&filter, 0, 200).unwrap();
        let filter_time = start.elapsed();
        assert_eq!(filtered.total, 24_999);
        let start = Instant::now();
        let page = snapshot.window(&sort, 20_000, 200).unwrap();
        let window = start.elapsed();
        assert_eq!(page.rows.len(), 200);
        println!(
            "50,000 rows x 12 columns ({}): load {load:?}, sort {sort_time:?}, filter {filter_time:?}, cached window {window:?}",
            if cfg!(debug_assertions) {
                "debug"
            } else {
                "release"
            }
        );
        assert!(load < Duration::from_secs(5));
        assert!(sort_time < Duration::from_secs(3));
        assert!(filter_time < Duration::from_secs(3));
        assert!(window < Duration::from_millis(200));
    }
}

#[test]
fn typed_order_dates_and_urls() {
    use serde_json::json;
    let date = column_type("date").unwrap();
    let c = json!({});
    for s in [
        "2024-02-29",
        "2024-02-29T12:34:56+02:00",
        "2024-01-01T12:00",
    ] {
        assert!(date.valid(&json!(s), &c), "{s}");
    }
    for s in ["2023-02-29", "2024-13-01", "2024-01-01T24:00", "nonsense"] {
        assert!(!date.valid(&json!(s), &c), "{s}");
    }
    assert!(!date.valid(&json!({"start":"2024-01-02","end":"2024-01-01"}), &c));
    assert_eq!(
        date.compare(
            &json!("2024-01-01T12:00:00+02:00"),
            &json!("2024-01-01T10:00:00Z"),
            &c
        ),
        Ordering::Equal
    );
    let url = column_type("url").unwrap();
    assert!(!url.valid(&json!("  "), &c));
    assert_eq!(url.normalize(&json!("  example  ")), json!("example"));
    let opts =
        json!({"options":[{"id":"z","name":"First","color":"red"},{"id":"a","name":"Second"}]});
    let select = column_type("select").unwrap();
    assert_eq!(
        select.compare(&json!("z"), &json!("a"), &opts),
        Ordering::Less
    );
    assert_eq!(select.group(&json!("z"), &opts), opts["options"][0]);
    let multi = column_type("multiSelect").unwrap();
    assert_eq!(
        multi.compare(&json!(["z"]), &json!(["a"]), &opts),
        Ordering::Less
    );
}

#[test]
fn empty_sorts_last_and_cache_is_bounded() {
    use serde_json::json;
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let schema = Schema {
        columns: vec![
            Column {
                id: "t".into(),
                name: "Title".into(),
                kind: "title".into(),
                config: json!({}),
            },
            Column {
                id: "n".into(),
                name: "Number".into(),
                kind: "number".into(),
                config: json!({}),
            },
        ],
        title_column: "t".into(),
        views: vec![],
    };
    store.create_database("db", &schema).unwrap();
    for (rank, cells) in [
        ("A", json!({"t":"empty"})),
        ("B", json!({"t":"one","n":1})),
        ("C", json!({"t":"two","n":2})),
    ] {
        store
            .save_database_row("db", None, rank, None, cells.as_object().unwrap(), "")
            .unwrap();
    }
    let mut snap = store.database_snapshot("db").unwrap();
    for descending in [false, true] {
        let spec = ViewSpec {
            sorts: vec![ViewSort {
                column: "n".into(),
                descending,
            }],
            ..Default::default()
        };
        let page = snap.window(&spec, 0, 10).unwrap();
        assert_eq!(page.rows.last().unwrap().cells["t"], "empty");
    }
    for i in 0..20 {
        snap.window(
            &ViewSpec {
                search: i.to_string(),
                ..Default::default()
            },
            0,
            10,
        )
        .unwrap();
    }
    assert!(snap.cache_len_for_test() <= 8);
}

#[test]
fn relations_bound_lookups_backlinks_and_undo() {
    use serde_json::json;
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    {
        let db = store.db().unwrap();
        db.execute("INSERT INTO sources(id,kind,title,year,creators,properties,added_at,updated_at) VALUES ('s','reference','Source',2020,'[{\"literal\":\"Author\"}]','{\"Status\":\"Ready\"}',0,0)",[]).unwrap();
    }
    let mut schema = Schema {
        columns: vec![
            Column {
                id: "t".into(),
                name: "Title".into(),
                kind: "title".into(),
                config: json!({}),
            },
            Column {
                id: "r".into(),
                name: "References".into(),
                kind: "relation".into(),
                config: json!({"kinds":["source","record"]}),
            },
            Column {
                id: "year".into(),
                name: "Year".into(),
                kind: "lookup".into(),
                config: json!({"field":"year"}),
            },
            Column {
                id: "prop".into(),
                name: "Status".into(),
                kind: "lookup".into(),
                config: json!({"property":"Status"}),
            },
        ],
        title_column: "t".into(),
        views: vec![],
    };
    store.create_database("db", &schema).unwrap();
    let source = ItemRef::new("source", "s", None);
    let target = store
        .save_database_row(
            "db",
            None,
            "A",
            None,
            json!({"t":"Target"}).as_object().unwrap(),
            "",
        )
        .unwrap();
    let target_ref = ItemRef::new("record", "db", Some(&format!("row:{}", target.id)));
    let mut snapshot = store.database_snapshot("db").unwrap();
    let row = snapshot
        .add_bound_row(
            &store,
            "B",
            Some(&source),
            json!({"t":"Bound","r":[source.clone(),target_ref.clone()]})
                .as_object()
                .unwrap(),
            "",
        )
        .unwrap();
    assert_eq!(row.cells["year"], 2020);
    assert_eq!(row.cells["prop"], "Ready");
    let filtered = snapshot
        .window(
            &ViewSpec {
                filter: Some(ViewFilter::Condition {
                    column: "year".into(),
                    op: "greater".into(),
                    value: json!(2019),
                }),
                ..Default::default()
            },
            0,
            10,
        )
        .unwrap();
    assert_eq!(filtered.total, 1);

    assert!(
        !store
            .database_row("db", &row.id)
            .unwrap()
            .unwrap()
            .cells
            .contains_key("year")
    );
    let page = snapshot.window(&ViewSpec::default(), 0, 10).unwrap();
    assert!(
        serde_json::to_value(&page)
            .unwrap()
            .get("resolvedRefs")
            .is_some()
    );
    assert!(
        page.resolved_refs
            .iter()
            .any(|r| r.id == "s" && r.title == "Source" && r.exists)
    );
    assert!(
        page.resolved_refs
            .iter()
            .any(|r| r.anchor.as_deref() == target_ref.anchor.as_deref()
                && r.anchor_label.as_deref() == Some("Target"))
    );
    assert!(
        store
            .delete_database_row("other", &row.id)
            .unwrap()
            .is_none()
    );
    assert!(!store.delete_database("other").unwrap());
    let backlinks = store.item_links("source", "s").unwrap().backlinks;
    assert_eq!(backlinks.len(), 2);
    assert!(
        backlinks
            .iter()
            .all(|l| l.from.anchor_label.as_deref() == Some("Bound"))
    );
    assert!(
        snapshot
            .set_cell(&store, &row.id, "year", json!(2022))
            .is_err()
    );
    assert!(
        snapshot
            .add_bound_row(&store, "C", Some(&source), &Map::new(), "")
            .is_err()
    );
    store
        .delete_database_row("db", &target.id)
        .unwrap()
        .unwrap();
    let broken = store.resolve_item_refs(&[target_ref.clone()]).unwrap();
    assert!(!broken[0].exists);
    let outgoing = store.item_links("record", "db").unwrap().outgoing;
    assert!(
        outgoing
            .iter()
            .any(|l| l.to.anchor == target_ref.anchor && l.broken)
    );
    store.undo().unwrap();
    assert!(store.resolve_item_refs(&[target_ref.clone()]).unwrap()[0].exists);
    assert!(
        store
            .item_links("record", "db")
            .unwrap()
            .outgoing
            .iter()
            .any(|l| l.to.anchor == target_ref.anchor && !l.broken)
    );
    schema.columns[1].name = "Citations".into();
    store.save_database_schema("db", &schema).unwrap();
    assert!(
        store
            .item_links("source", "s")
            .unwrap()
            .backlinks
            .iter()
            .any(|l| l.label.as_deref() == Some("Citations"))
    );
}

#[test]
fn missing_relation_and_note_deletion_are_resolved() {
    use serde_json::json;
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let note = store.save_note(None, None, "A note", "body", None).unwrap();
    let schema = Schema {
        columns: vec![
            Column {
                id: "t".into(),
                name: "Title".into(),
                kind: "title".into(),
                config: json!({}),
            },
            Column {
                id: "r".into(),
                name: "Link".into(),
                kind: "relation".into(),
                config: json!({}),
            },
        ],
        title_column: "t".into(),
        views: vec![],
    };
    store.create_database("db", &schema).unwrap();
    let note_ref = ItemRef::new("note", &note.id, None);
    let missing = ItemRef::new("note", "missing", None);
    store
        .save_database_row(
            "db",
            None,
            "A",
            None,
            json!({"t":"Row","r":[note_ref.clone(),missing.clone()]})
                .as_object()
                .unwrap(),
            "",
        )
        .unwrap();
    let records = vec![crate::find::PageRecord {
        id: "workspace".into(),
        kind: "document".into(),
        title: "Document".into(),
    }];
    let resolved_record = store
        .resolve_item_refs_with_records(
            &[
                ItemRef::new("record", "workspace", None),
                ItemRef::new("record", "absent", None),
            ],
            &records,
        )
        .unwrap();
    assert_eq!(resolved_record[0].title, "Document");
    assert!(resolved_record[0].exists);
    assert!(!resolved_record[1].exists);
    let resolved = store
        .resolve_item_refs(&[note_ref.clone(), missing])
        .unwrap();
    assert_eq!(resolved[0].title, "A note");
    assert!(resolved[0].exists);
    assert!(!resolved[1].exists);
    assert_eq!(
        store.item_links("note", &note.id).unwrap().backlinks.len(),
        1
    );
    store.delete_note_undoable(&note.id).unwrap().unwrap();
    assert!(!store.resolve_item_refs(&[note_ref.clone()]).unwrap()[0].exists);
    assert!(
        store
            .item_links("record", "db")
            .unwrap()
            .outgoing
            .iter()
            .any(|l| l.to.id == note.id && l.broken)
    );
    store.undo().unwrap();
    assert!(store.resolve_item_refs(&[note_ref]).unwrap()[0].exists);
    assert_eq!(
        store.item_links("note", &note.id).unwrap().backlinks.len(),
        1
    );
}

#[test]
fn option_order_drives_grouping_and_descending_sort() {
    use serde_json::json;
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let config = json!({"options":[{"id":"z","name":"First","color":"red"},{"id":"a","name":"Second","color":"blue"}]});
    let schema = Schema {
        columns: vec![
            Column {
                id: "t".into(),
                name: "Title".into(),
                kind: "title".into(),
                config: json!({}),
            },
            Column {
                id: "s".into(),
                name: "Status".into(),
                kind: "select".into(),
                config: config.clone(),
            },
        ],
        title_column: "t".into(),
        views: vec![],
    };
    store.create_database("db", &schema).unwrap();
    for (rank, v) in [
        ("A", json!({"t":"Empty"})),
        ("B", json!({"t":"Second","s":"a"})),
        ("C", json!({"t":"First","s":"z"})),
    ] {
        store
            .save_database_row("db", None, rank, None, v.as_object().unwrap(), "")
            .unwrap();
    }
    let mut snapshot = store.database_snapshot("db").unwrap();
    let spec = ViewSpec {
        group: Some("s".into()),
        ..Default::default()
    };
    let page = snapshot.window(&spec, 0, 10).unwrap();
    assert_eq!(
        page.rows
            .iter()
            .map(|r| r.cells["t"].as_str().unwrap())
            .collect::<Vec<_>>(),
        vec!["First", "Second", "Empty"]
    );
    assert_eq!(page.groups[0].value, config["options"][0]);
    assert_eq!(page.groups[1].value, config["options"][1]);
    assert_eq!(page.groups[2].value, Json::Null);
    let mut removed = schema.clone();
    removed.columns[1].config = json!({"options":[]});
    store.save_database_schema("db", &removed).unwrap();
    let mut after = store.database_snapshot("db").unwrap();
    let groups = after.window(&spec, 0, 10).unwrap().groups;
    assert_eq!(groups.len(), 3);
    assert_eq!(groups[0].value, json!("a"));
    assert_eq!(groups[1].value, json!("z"));

    let spec = ViewSpec {
        sorts: vec![ViewSort {
            column: "s".into(),
            descending: true,
        }],
        ..Default::default()
    };
    let page = snapshot.window(&spec, 0, 10).unwrap();
    assert_eq!(
        page.rows
            .iter()
            .map(|r| r.cells["t"].as_str().unwrap())
            .collect::<Vec<_>>(),
        vec!["Second", "First", "Empty"]
    );
}

#[test]
fn deleting_a_database_drops_owned_links_and_breaks_incoming_row_links() {
    use serde_json::json;
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let note = store.save_note(None, None, "Target", "", None).unwrap();
    let schema = Schema {
        columns: vec![
            Column {
                id: "t".into(),
                name: "Title".into(),
                kind: "title".into(),
                config: json!({}),
            },
            Column {
                id: "r".into(),
                name: "Link".into(),
                kind: "relation".into(),
                config: json!({}),
            },
        ],
        title_column: "t".into(),
        views: vec![],
    };
    store.create_database("db", &schema).unwrap();
    let row = store
        .save_database_row(
            "db",
            None,
            "A",
            None,
            json!({"t":"Row","r":[{"kind":"note","id":note.id}]})
                .as_object()
                .unwrap(),
            "",
        )
        .unwrap();
    let target = ItemRef::new("record", "db", Some(&format!("row:{}", row.id)));
    let from = ItemRef::new("note", &note.id, None);
    store
        .replace_links(
            &from,
            &[crate::LinkInput {
                from: from.clone(),
                to: target,
                label: None,
                context: None,
            }],
        )
        .unwrap();
    assert_eq!(
        store.item_links("note", &note.id).unwrap().backlinks.len(),
        1
    );
    assert!(store.delete_database("db").unwrap());
    let links = store.item_links("note", &note.id).unwrap();
    assert!(links.backlinks.is_empty());
    assert!(links.outgoing[0].broken);
}

#[test]
fn bound_topic_lookup_reads_subject_fields() {
    use serde_json::json;
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    {
        let db = store.db().unwrap();
        db.execute(
            "INSERT INTO topics(id,name,level) VALUES ('topic','Climate','topic')",
            [],
        )
        .unwrap();
    }
    let schema = Schema {
        columns: vec![
            Column {
                id: "t".into(),
                name: "Title".into(),
                kind: "title".into(),
                config: json!({}),
            },
            Column {
                id: "name".into(),
                name: "Topic".into(),
                kind: "lookup".into(),
                config: json!({"field":"name"}),
            },
        ],
        title_column: "t".into(),
        views: vec![],
    };
    store.create_database("db", &schema).unwrap();
    let mut snapshot = store.database_snapshot("db").unwrap();
    let row = snapshot
        .add_bound_row(
            &store,
            "A",
            Some(&ItemRef::new("topic", "topic", None)),
            &Map::new(),
            "",
        )
        .unwrap();
    assert_eq!(row.cells["name"], "Climate");
    assert!(
        !store
            .database_row("db", &row.id)
            .unwrap()
            .unwrap()
            .cells
            .contains_key("name")
    );
}
