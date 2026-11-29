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
            "50,000 rows x 12 columns (debug): load {load:?}, sort {sort_time:?}, filter {filter_time:?}, cached window {window:?}"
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
