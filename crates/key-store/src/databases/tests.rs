use super::*;
mod store_tests {
    use super::*;
    use serde_json::json;
    fn remove_row_search_migration(db: &rusqlite::Connection) {
        let triggers = db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'db_bound_%'").unwrap()
            .query_map([], |row| row.get::<_, String>(0)).unwrap().collect::<std::result::Result<Vec<_>, _>>().unwrap();
        for trigger in triggers {
            db.execute_batch(&format!("DROP TRIGGER \"{}\"", trigger.replace('"', "\"\""))).unwrap();
        }
        db.execute_batch("DROP TABLE db_bound_subject_fts; DROP TABLE db_bound_subject_titles; DROP INDEX db_rows_bound_subject;").unwrap();
        db.execute_batch("DROP TRIGGER db_rows_parent_insert; DROP TRIGGER db_rows_parent_update; DROP TRIGGER db_rows_database_update;
            DROP INDEX db_rows_parent_fk; DROP INDEX db_rows_siblings; ALTER TABLE db_rows DROP COLUMN parent_id;").unwrap();
        db.execute_batch("DROP TRIGGER db_row_search_insert; DROP TRIGGER db_row_search_update;
            DROP TRIGGER db_row_search_delete; DROP TRIGGER db_row_search_cells_insert;
            DROP TRIGGER db_row_search_cells_delete; DROP TABLE db_row_search_fts;
            DROP TABLE db_row_search_cells;").unwrap();
    }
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
            done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
            views: vec![],
        }
    }
    #[test]
    fn parent_storage_rejects_cycles_and_cross_database_parents() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        store.create_database("one", &schema()).unwrap();
        store.create_database("two", &schema()).unwrap();
        for (db, id) in [("one", "a"), ("one", "b"), ("one", "c"), ("two", "other")] {
            store.save_database_row(db, Some(id), "A", None, &Default::default(), "").unwrap();
        }
        let db = store.db().unwrap();
        db.execute("UPDATE db_rows SET parent_id='a' WHERE id='b'", []).unwrap();
        db.execute("UPDATE db_rows SET parent_id='b' WHERE id='c'", []).unwrap();
        assert!(db.execute("UPDATE db_rows SET parent_id='c' WHERE id='a'", []).is_err());
        assert!(db.execute("UPDATE db_rows SET parent_id='b' WHERE id='b'", []).is_err());
        assert!(db.execute("UPDATE db_rows SET parent_id='other' WHERE id='a'", []).is_err());
        assert!(db.execute("UPDATE db_rows SET parent_id='missing' WHERE id='a'", []).is_err());
        assert!(db.execute("UPDATE db_rows SET database_id='two' WHERE id='a'", []).is_err());
        assert!(db.execute("DELETE FROM db_rows WHERE id='a'", []).is_err());
        let parents = db.prepare("SELECT id,parent_id FROM db_rows WHERE database_id='one' ORDER BY id").unwrap()
            .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))).unwrap()
            .collect::<std::result::Result<Vec<_>, _>>().unwrap();
        assert_eq!(parents, vec![("a".into(), None), ("b".into(), Some("a".into())), ("c".into(), Some("b".into()))]);
    }
    #[test]
    fn parent_operations_order_siblings_and_keep_subtrees() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        store.create_database("db", &schema()).unwrap();
        store.create_database("other", &schema()).unwrap();
        for (db, id, rank) in [("db", "a", "A"), ("db", "b", "B"), ("db", "c", "C"), ("other", "outside", "A")] {
            store.save_database_row(db, Some(id), rank, None, &Default::default(), "").unwrap();
        }
        let apply = |ops: &[DatabaseOp]| {
            let rev = store.database("db").unwrap().unwrap().revision;
            store.apply_database_ops("db", rev, ops)
        };
        let before = store.database("db").unwrap().unwrap().revision;
        let no_op = apply(&[DatabaseOp::Indent { row_id:"a".into() }, DatabaseOp::Outdent { row_id:"a".into() }]).unwrap();
        assert_eq!(no_op.revision, before);
        assert!(no_op.rows.is_empty());
        apply(&[DatabaseOp::Indent { row_id:"b".into() }]).unwrap();
        assert_eq!(store.database_row("db", "b").unwrap().unwrap().parent_id.as_deref(), Some("a"));
        apply(&[DatabaseOp::SetParent { row_id:"c".into(), parent_id:Some("b".into()), after:None }]).unwrap();
        let add: DatabaseOp = serde_json::from_value(json!({"type":"addRow","rowId":"child","rank":"A","parentId":"b"})).unwrap();
        apply(&[add]).unwrap();
        assert_eq!(store.database_row("db", "child").unwrap().unwrap().parent_id.as_deref(), Some("b"));
        apply(&[DatabaseOp::MoveRow { row_id:"b".into(), rank:"Z".into() }]).unwrap();
        assert_eq!(store.database_row("db", "c").unwrap().unwrap().parent_id.as_deref(), Some("b"));
        assert!(apply(&[DatabaseOp::SetParent { row_id:"a".into(), parent_id:Some("c".into()), after:None }]).is_err());
        assert!(apply(&[DatabaseOp::SetParent { row_id:"a".into(), parent_id:Some("outside".into()), after:None }]).is_err());
        apply(&[DatabaseOp::Outdent { row_id:"b".into() }]).unwrap();
        assert_eq!(store.database_row("db", "b").unwrap().unwrap().parent_id, None);
        assert_eq!(store.database_row("db", "c").unwrap().unwrap().parent_id.as_deref(), Some("b"));
        assert_eq!(store.database_row("db", "child").unwrap().unwrap().parent_id.as_deref(), Some("b"));
        let db = store.db().unwrap();
        let mut statement = db.prepare("SELECT id FROM db_rows WHERE database_id='db' AND parent_id IS NULL ORDER BY rank,id").unwrap();
        let siblings = statement.query_map([], |row| row.get::<_, String>(0)).unwrap().collect::<std::result::Result<Vec<_>, _>>().unwrap();
        assert_eq!(siblings, vec!["a", "b"]);
        drop(statement);
        drop(db);
        apply(&[DatabaseOp::SetParent { row_id:"b".into(), parent_id:Some("a".into()), after:None }, DatabaseOp::DeleteRow { row_id:"a".into() }]).unwrap();
        assert!(store.database_row("db", "c").unwrap().is_none());
        store.undo().unwrap();
        assert_eq!(store.database_row("db", "b").unwrap().unwrap().parent_id, None);
        assert_eq!(store.database_row("db", "c").unwrap().unwrap().parent_id.as_deref(), Some("b"));
        assert_eq!(store.database_row("db", "child").unwrap().unwrap().parent_id.as_deref(), Some("b"));
    }
    #[test]
    fn parent_move_respaces_equal_sibling_ranks() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        store.create_database("db", &schema()).unwrap();
        for id in ["a", "b", "c"] {
            store.save_database_row("db", Some(id), "A", None, &Default::default(), "").unwrap();
        }
        let revision = store.database("db").unwrap().unwrap().revision;
        let result = store.apply_database_ops("db", revision, &[DatabaseOp::SetParent { row_id:"c".into(), parent_id:None, after:Some("a".into()) }]).unwrap();
        assert_eq!(result.rows.len(), 3);
        let db = store.db().unwrap();
        let mut statement = db.prepare("SELECT id,rank FROM db_rows WHERE database_id='db' ORDER BY rank,id").unwrap();
        let rows = statement.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))).unwrap().collect::<std::result::Result<Vec<_>, _>>().unwrap();
        assert_eq!(rows.iter().map(|(id, _)| id.as_str()).collect::<Vec<_>>(), vec!["a", "c", "b"]);
        assert!(rows.windows(2).all(|pair| pair[0].1 < pair[1].1));
    }
    #[test]
    fn subtree_deletion_and_undo_restore_rows_and_links() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let note = store.save_note(None, None, "Linked", "", None).unwrap();
        let mut schema = schema();
        schema.columns.push(Column { id:"refs".into(), name:"Refs".into(), kind:"relation".into(), config:json!({}) });
        store.create_database("db", &schema).unwrap();
        for id in ["a", "b", "c"] {
            store.save_database_row("db", Some(id), "A", None,
                json!({"title":id,"refs":[{"kind":"note","id":note.id}]}).as_object().unwrap(), "").unwrap();
        }
        store.save_database_row("db", Some("external"), "B", None,
            json!({"refs":[{"kind":"record","id":"db","anchor":"row:c"}]}).as_object().unwrap(), "").unwrap();
        {
            let db = store.db().unwrap();
            db.execute("UPDATE db_rows SET parent_id='a' WHERE id='b'", []).unwrap();
            db.execute("UPDATE db_rows SET parent_id='b' WHERE id='c'", []).unwrap();
        }
        assert_eq!(store.item_links("note", &note.id).unwrap().backlinks.len(), 3);
        let rev = store.database("db").unwrap().unwrap().revision;
        let result = store.apply_database_ops("db", rev, &[DatabaseOp::DeleteRow { row_id:"a".into() }, DatabaseOp::DeleteRow { row_id:"b".into() }]).unwrap();
        assert_eq!(result.deleted_row_ids, vec!["a", "b", "c"]);
        assert!(store.item_links("note", &note.id).unwrap().backlinks.is_empty());
        assert!(store.db().unwrap().query_row("SELECT broken_at IS NOT NULL FROM links WHERE owner_id='external'", [], |row| row.get::<_, bool>(0)).unwrap());
        store.undo().unwrap();
        assert_eq!(store.item_links("note", &note.id).unwrap().backlinks.len(), 3);
        assert!(!store.db().unwrap().query_row("SELECT broken_at IS NOT NULL FROM links WHERE owner_id='external'", [], |row| row.get::<_, bool>(0)).unwrap());
        {
            let db = store.db().unwrap();
            let parent: String = db.query_row("SELECT parent_id FROM db_rows WHERE id='c'", [], |row| row.get(0)).unwrap();
            assert_eq!(parent, "b");
        }
        store.redo().unwrap();
        assert!(store.database_row("db", "c").unwrap().is_none());
        store.undo().unwrap();
        store.delete_database_row("db", "a").unwrap();
        assert!(store.database_row("db", "c").unwrap().is_none());
        store.undo().unwrap();
        assert_eq!(store.item_links("note", &note.id).unwrap().backlinks.len(), 3);
        assert!(store.delete_database("db").unwrap());
        assert!(store.item_links("note", &note.id).unwrap().backlinks.is_empty());
    }
    #[test]
    fn legacy_relation_links_survive_schema_changes_without_rewrites() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let note = store.save_note(None, None, "Linked", "", None).unwrap();
        let mut schema = schema();
        for (id, name) in [("a", "First"), ("b", "Second")] {
            schema.columns.push(Column {
                id: id.into(),
                name: name.into(),
                kind: "relation".into(),
                config: json!({}),
            });
        }
        store.create_database("db", &schema).unwrap();
        let subject = ItemRef::new("note", &note.id, None);
        store.save_database_row("db", Some("r"), "A", Some(&subject),
            json!({"title":"Row", "a":[{"kind":"note","id":note.id}], "b":[{"kind":"note","id":note.id}]}).as_object().unwrap(), "").unwrap();
        {
            let db = store.db().unwrap();
            remove_row_search_migration(&db);
            db.execute_batch("DROP TABLE link_id_counter; DROP INDEX links_to_anchor; DROP INDEX links_owner_part; ALTER TABLE links DROP COLUMN owner_part; PRAGMA user_version=15;").unwrap();
        }
        drop(store);
        let store = Store::open(root.path()).unwrap();
        assert!(store.find_database_rows("Row", 10).unwrap().is_empty());
        assert_eq!(store.find_database_rows_by_subject_title("Linked", 10).unwrap().len(), 1);
        let indexed: i64 = store.db().unwrap().query_row("SELECT count(*) FROM db_row_search_fts WHERE db_row_search_fts MATCH 'Row'", [], |row| row.get(0)).unwrap();
        assert_eq!(indexed, 1);
        {
            let db = store.db().unwrap();
            let legacy: i64 = db
                .query_row(
                    "SELECT count(*) FROM links WHERE owner_kind='row' AND owner_part IS NULL",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(legacy, 3);
            db.execute_batch("CREATE TRIGGER reject_link_rewrite BEFORE DELETE ON links WHEN OLD.owner_kind='row' BEGIN SELECT RAISE(ABORT,'row links rewritten'); END;").unwrap();
        }
        schema
            .columns
            .iter_mut()
            .find(|c| c.id == "a")
            .unwrap()
            .name = "Renamed".into();
        let base = store.database("db").unwrap().unwrap().revision;
        let renamed = store
            .apply_database_ops(
                "db",
                base,
                &[DatabaseOp::UpdateColumn {
                    column: schema.columns.iter().find(|c| c.id == "a").unwrap().clone(),
                }],
            )
            .unwrap();
        assert!(renamed.needs_link_repair);
        let links = store.item_links("note", &note.id).unwrap().backlinks;
        let mut labels = links
            .iter()
            .map(|link| link.label.as_deref().unwrap())
            .collect::<Vec<_>>();
        labels.sort_unstable();
        assert_eq!(labels, vec!["Renamed", "Second", "Subject"]);
        schema.columns.retain(|c| c.id != "a");
        let deleted = store
            .apply_database_ops(
                "db",
                renamed.revision,
                &[DatabaseOp::DeleteColumn {
                    column_id: "a".into(),
                }],
            )
            .unwrap();
        assert!(deleted.needs_link_repair);
        let links = store.item_links("note", &note.id).unwrap().backlinks;
        let mut labels = links
            .iter()
            .map(|link| link.label.as_deref().unwrap())
            .collect::<Vec<_>>();
        labels.sort_unstable();
        assert_eq!(labels, vec!["Second", "Subject"]);
        let db = store.db().unwrap();
        let physical: i64 = db
            .query_row(
                "SELECT count(*) FROM links WHERE owner_kind='row'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(physical, 3);
        db.execute_batch("DROP TRIGGER reject_link_rewrite")
            .unwrap();
        drop(db);
        crate::priority::with_class(crate::priority::Class::Idle, || {
            store.repair_database_links("db")
        })
        .unwrap();
        let db = store.db().unwrap();
        let repaired: Vec<(Option<String>, Option<String>)> = db
            .prepare("SELECT owner_part,label FROM links WHERE owner_kind='row' ORDER BY seq")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<std::result::Result<_, _>>()
            .unwrap();
        assert_eq!(
            repaired,
            vec![(None, Some("Subject".into())), (Some("db/b".into()), None)]
        );
        drop(db);
        assert_eq!(
            store.item_links("note", &note.id).unwrap().backlinks.len(),
            2
        );
    }

    #[test]
    fn relation_column_identity_survives_rename_and_indexed_deletion() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let note = store.save_note(None, None, "Linked", "", None).unwrap();
        let mut schema = schema();
        schema.columns.push(Column {
            id: "rel".into(),
            name: "Old name".into(),
            kind: "relation".into(),
            config: json!({}),
        });
        store.create_database("db", &schema).unwrap();
        let subject = ItemRef::new("note", &note.id, None);
        store
            .save_database_row(
                "db",
                Some("r"),
                "A",
                Some(&subject),
                json!({"title":"Row","rel":[{"kind":"note","id":note.id}]})
                    .as_object()
                    .unwrap(),
                "",
            )
            .unwrap();
        {
            let db = store.db().unwrap();
            let stored: (String, Option<String>) = db.query_row("SELECT owner_part,label FROM links WHERE owner_kind='row' AND owner_part IS NOT NULL", [], |r| Ok((r.get(0)?,r.get(1)?))).unwrap();
            assert_eq!(stored, ("db/rel".into(), None));
            let plan: String = db
                .query_row(
                    "EXPLAIN QUERY PLAN DELETE FROM links WHERE owner_kind='row' AND owner_part=?1 AND from_kind='record' AND from_id=?2",
                    ["db/rel", "db"],
                    |r| r.get(3),
                )
                .unwrap();
            assert!(plan.contains("links_owner_part"), "{plan}");
            db.execute_batch("CREATE TRIGGER reject_link_rewrite BEFORE DELETE ON links WHEN OLD.owner_kind='row' BEGIN SELECT RAISE(ABORT,'row links rewritten'); END;").unwrap();
        }
        let col = schema.columns.last_mut().unwrap();
        col.name = "New name".into();
        let base = store.database("db").unwrap().unwrap().revision;
        let result = store
            .apply_database_ops(
                "db",
                base,
                &[DatabaseOp::UpdateColumn {
                    column: col.clone(),
                }],
            )
            .unwrap();
        let labels: Vec<_> = store
            .item_links("note", &note.id)
            .unwrap()
            .backlinks
            .into_iter()
            .filter_map(|link| link.label)
            .collect();
        assert!(labels.contains(&"New name".to_string()));
        {
            let db = store.db().unwrap();
            db.execute_batch("DROP TRIGGER reject_link_rewrite")
                .unwrap();
        }
        store
            .apply_database_ops(
                "db",
                result.revision,
                &[DatabaseOp::DeleteColumn {
                    column_id: "rel".into(),
                }],
            )
            .unwrap();
        let db = store.db().unwrap();
        let remaining: Vec<Option<String>> = db
            .prepare("SELECT owner_part FROM links WHERE owner_kind='row'")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<std::result::Result<_, _>>()
            .unwrap();
        assert_eq!(remaining, vec![None]);
        drop(db);
        let links = store.item_links("note", &note.id).unwrap().backlinks;
        assert_eq!(links.len(), 1);
        assert_eq!(links[0].label.as_deref(), Some("Subject"));
    }

    #[test]
    fn deleting_a_relation_column_cannot_remove_another_databases_colliding_owner_part() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let note = store.save_note(None, None, "Linked", "", None).unwrap();
        for (database, column, row) in [("a/b", "c", "one"), ("a", "b/c", "two")] {
            let mut schema = schema();
            schema.columns.push(Column {
                id: column.into(),
                name: "Relation".into(),
                kind: "relation".into(),
                config: json!({}),
            });
            store.create_database(database, &schema).unwrap();
            let mut cells = serde_json::Map::new();
            cells.insert("title".into(), json!("Row"));
            cells.insert(column.into(), json!([{"kind":"note","id":note.id}]));
            store
                .save_database_row(database, Some(row), "A", None, &cells, "")
                .unwrap();
        }
        assert_eq!(
            store.item_links("note", &note.id).unwrap().backlinks.len(),
            2
        );
        let base = store.database("a/b").unwrap().unwrap().revision;
        store
            .apply_database_ops(
                "a/b",
                base,
                &[DatabaseOp::DeleteColumn {
                    column_id: "c".into(),
                }],
            )
            .unwrap();
        let links = store.item_links("note", &note.id).unwrap().backlinks;
        assert_eq!(links.len(), 1);
        assert_eq!(links[0].from.id, "a");
        let db = store.db().unwrap();
        let physical: i64 = db
            .query_row(
                "SELECT count(*) FROM links WHERE owner_part='a/b/c'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(physical, 1);
    }

    #[test]
    fn relation_type_changes_sync_only_rows_converted_and_restore_links() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let note = store.save_note(None, None, "Linked", "", None).unwrap();
        let mut schema = schema();
        schema.columns.push(Column {
            id: "rel".into(),
            name: "Relation".into(),
            kind: "relation".into(),
            config: json!({}),
        });
        store.create_database("db", &schema).unwrap();
        store
            .save_database_row(
                "db",
                Some("r"),
                "A",
                None,
                json!({"title":"Row", "rel":[{"kind":"note","id":note.id}]})
                    .as_object()
                    .unwrap(),
                "",
            )
            .unwrap();
        schema.columns.last_mut().unwrap().kind = "text".into();
        store.save_database_schema("db", &schema).unwrap();
        assert!(
            store
                .item_links("note", &note.id)
                .unwrap()
                .backlinks
                .is_empty()
        );
        schema.columns.last_mut().unwrap().kind = "relation".into();
        store.save_database_schema("db", &schema).unwrap();
        assert_eq!(
            store.item_links("note", &note.id).unwrap().backlinks.len(),
            1
        );
        assert_eq!(
            store.database_row("db", "r").unwrap().unwrap().cells["rel"][0]["id"],
            note.id
        );
    }

    #[test]
    fn inactive_relation_links_do_not_keep_orphan_people() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        {
            let db = store.db().unwrap();
            db.execute("INSERT INTO people(id,name,name_key,family_key,created_at,updated_at) VALUES('p','Person','person','',0,0)", []).unwrap();
        }
        let mut schema = schema();
        schema.columns.push(Column {
            id: "relation".into(),
            name: "Relation".into(),
            kind: "relation".into(),
            config: json!({}),
        });
        store.create_database("db", &schema).unwrap();
        store
            .save_database_row(
                "db",
                Some("r"),
                "A",
                None,
                json!({"title":"Row","relation":[{"kind":"person","id":"p"}]})
                    .as_object()
                    .unwrap(),
                "",
            )
            .unwrap();
        {
            let db = store.db().unwrap();
            crate::graph::prune_orphans(&db).unwrap();
        }
        assert!(store.person("p").unwrap().is_some());
        schema.columns.retain(|c| c.id != "relation");
        store.save_database_schema("db", &schema).unwrap();
        {
            let db = store.db().unwrap();
            crate::graph::prune_orphans(&db).unwrap();
        }
        assert!(store.person("p").unwrap().is_none());
    }

    #[test]
    fn subtree_delete_preserves_other_databases_broken_links_and_redo() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let mut schema = schema();
        schema.columns.push(Column { id:"refs".into(), name:"Refs".into(), kind:"relation".into(), config:json!({}) });
        store.create_database("tree", &schema).unwrap();
        store.create_database("other", &schema).unwrap();
        for id in ["z-parent", "a-child"] { store.save_database_row("tree", Some(id), "A", None, json!({"title":id}).as_object().unwrap(), "").unwrap(); }
        store.db().unwrap().execute("UPDATE db_rows SET parent_id='z-parent' WHERE id='a-child'", []).unwrap();
        store.save_database_row("other", Some("external"), "A", None, json!({"refs":[{"kind":"record","id":"tree","anchor":"row:a-child"},{"kind":"record","id":"tree","anchor":"row:z-parent"}]}).as_object().unwrap(), "").unwrap();
        store.db().unwrap().execute("UPDATE links SET broken_at=42 WHERE owner_id='external' AND to_anchor='row:a-child'", []).unwrap();
        let other_revision = store.database("other").unwrap().unwrap().revision;
        let revision = store.database("tree").unwrap().unwrap().revision;
        store.apply_database_ops("tree", revision, &[DatabaseOp::DeleteRow { row_id:"z-parent".into() }]).unwrap();
        assert!(store.database_row("other", "external").unwrap().is_some());
        assert_eq!(store.database("other").unwrap().unwrap().revision, other_revision);
        let broken = || store.db().unwrap().query_row("SELECT broken_at FROM links WHERE owner_id='external' AND to_anchor='row:a-child'", [], |row| row.get::<_, i64>(0)).unwrap();
        assert_eq!(broken(), 42);
        store.undo().unwrap();
        assert_eq!(store.database_row("tree", "a-child").unwrap().unwrap().parent_id.as_deref(), Some("z-parent"));
        assert_eq!(broken(), 42);
        store.redo().unwrap();
        assert!(store.database_row("tree", "a-child").unwrap().is_none());
        store.undo().unwrap();
        assert!(store.database_row("tree", "z-parent").unwrap().is_some());
    }

    #[test]
    fn subtree_delete_uses_parent_foreign_key_index() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let db = store.db().unwrap();
        let mut statement = db.prepare("EXPLAIN QUERY PLAN DELETE FROM db_rows WHERE id=?1").unwrap();
        let plan = statement.query_map(["parent"], |row| row.get::<_, String>(3)).unwrap()
            .collect::<std::result::Result<Vec<_>, _>>().unwrap();
        assert!(plan.iter().any(|step| step.contains("db_rows_parent_fk")), "{plan:?}");
    }

    #[test]
    fn row_anchor_link_updates_use_the_anchor_index() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let db = store.db().unwrap();
        let mut statement = db.prepare("EXPLAIN QUERY PLAN UPDATE links SET broken_at=1 WHERE to_kind='record' AND to_id=?1 AND to_anchor=?2").unwrap();
        let plan = statement
            .query_map(params!["db", "row:r"], |row| row.get::<_, String>(3))
            .unwrap()
            .collect::<std::result::Result<Vec<_>, _>>()
            .unwrap();
        assert!(
            plan.iter().any(|step| step.contains("links_to_anchor")),
            "{plan:?}"
        );
        let mut statement = db.prepare("EXPLAIN QUERY PLAN SELECT * FROM links WHERE (owner_kind='row' AND owner_id=?1) OR (to_kind='record' AND to_id=?2 AND to_anchor=?3)").unwrap();
        let plan = statement
            .query_map(params!["r", "db", "row:r"], |row| row.get::<_, String>(3))
            .unwrap()
            .collect::<std::result::Result<Vec<_>, _>>()
            .unwrap();
        assert!(
            plan.iter().any(|step| step.contains("links_to_anchor")),
            "{plan:?}"
        );
    }

    #[test]
    fn link_counter_upgrade_reserves_ids_in_old_journal_entries() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let note = store.save_note(None, None, "Linked", "", None).unwrap();
        let mut schema = schema();
        schema.columns.push(Column {
            id: "rel".into(),
            name: "Relation".into(),
            kind: "relation".into(),
            config: json!({}),
        });
        store.create_database("db", &schema).unwrap();
        let cells = json!({"title":"Row","rel":[{"kind":"note","id":note.id}]})
            .as_object()
            .unwrap()
            .clone();
        store
            .save_database_row("db", Some("a"), "A", None, &cells, "")
            .unwrap();
        let old_id = store.item_links("note", &note.id).unwrap().backlinks[0].id;
        store.delete_database_row("db", "a").unwrap();
        {
            let db = store.db().unwrap();
            remove_row_search_migration(&db);
            db.execute_batch("DROP TABLE link_id_counter; DROP INDEX links_to_anchor; DROP INDEX links_owner_part; ALTER TABLE links DROP COLUMN owner_part; PRAGMA user_version=15;").unwrap();
        }
        drop(store);
        let store = Store::open(root.path()).unwrap();
        store
            .save_database_row("db", Some("b"), "B", None, &cells, "")
            .unwrap();
        let new_id = store.item_links("note", &note.id).unwrap().backlinks[0].id;
        assert!(new_id > old_id);
        store.undo().unwrap();
        assert_eq!(
            store.item_links("note", &note.id).unwrap().backlinks.len(),
            2
        );
    }

    #[test]
    fn undoing_a_deletion_does_not_replace_later_row_links() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let note = store.save_note(None, None, "Linked", "", None).unwrap();
        let mut schema = schema();
        schema.columns.push(Column {
            id: "rel".into(),
            name: "Relation".into(),
            kind: "relation".into(),
            config: json!({}),
        });
        let database = store.create_database("db", &schema).unwrap();
        let add = |row_id: &str| DatabaseOp::AddRow {
            parent_id: None,
            row_id: Some(row_id.into()),
            rank: "A".into(),
            subject: None,
            cells: json!({"title":row_id,"rel":[{"kind":"note","id":note.id}]})
                .as_object()
                .unwrap()
                .clone(),
            body: String::new(),
        };
        let first = store
            .apply_database_ops("db", database.revision, &[add("a")])
            .unwrap();
        let deleted = store
            .apply_database_ops(
                "db",
                first.revision,
                &[DatabaseOp::DeleteRow { row_id: "a".into() }],
            )
            .unwrap();
        store
            .apply_database_ops("db", deleted.revision, &[add("b")])
            .unwrap();
        store.undo().unwrap();
        let links = store.item_links("note", &note.id).unwrap().backlinks;
        assert_eq!(links.len(), 2);
        assert!(
            links
                .iter()
                .any(|link| link.from.anchor.as_deref() == Some("row:a"))
        );
        assert!(
            links
                .iter()
                .any(|link| link.from.anchor.as_deref() == Some("row:b"))
        );
    }

    #[test]
    fn batch_delete_undo_restores_cross_links_once() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let mut schema = schema();
        schema.columns.push(Column {
            id: "links".into(),
            name: "Links".into(),
            kind: "relation".into(),
            config: json!({}),
        });
        let database = store.create_database("db", &schema).unwrap();
        let ops: Vec<DatabaseOp> = serde_json::from_value(json!([
            {"type":"addRow", "rowId":"a", "rank":"A", "cells":{"title":"A","links":[{"kind":"record","id":"db","anchor":"row:b"}]}},
            {"type":"addRow", "rowId":"b", "rank":"B", "cells":{"title":"B","links":[{"kind":"record","id":"db","anchor":"row:a"}]}}
        ])).unwrap();
        let created = store
            .apply_database_ops("db", database.revision, &ops)
            .unwrap();
        let deletes = vec![
            DatabaseOp::DeleteRow { row_id: "a".into() },
            DatabaseOp::DeleteRow { row_id: "b".into() },
        ];
        store
            .apply_database_ops("db", created.revision, &deletes)
            .unwrap();
        store.undo().unwrap();
        assert!(store.database_row("db", "a").unwrap().is_some());
        assert!(store.database_row("db", "b").unwrap().is_some());
        let links = store.item_links("record", "db").unwrap();
        assert_eq!(links.outgoing.len(), 2);
        assert!(links.outgoing.iter().all(|link| !link.broken));
    }

    #[test]
    fn operation_batches_merge_and_roll_back_with_journaled_deletions() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        store.create_database("db", &schema()).unwrap();
        let note = store.save_note(None, None, "Linked", "", None).unwrap();
        let base = store.database("db").unwrap().unwrap().revision;
        let apply = |base, value: Json| {
            let ops: Vec<DatabaseOp> = serde_json::from_value(value).unwrap();
            store.apply_database_ops("db", base, &ops)
        };
        let batch = apply(base, json!([
            {"type":"addColumn", "column":{"id":"links","name":"Links","type":"relation","config":{}}},
            {"type":"addColumn", "column":{"id":"extra","name":"Extra","type":"text","config":{}}},
            {"type":"reorderColumns", "columnIds":["title","extra","n","links"]},
            {"type":"addView", "view":{"id":"v","name":"One"}},
            {"type":"updateView", "view":{"id":"v","name":"Two"}},
            {"type":"addRow", "rowId":"r", "rank":"A", "cells":{"title":"old","n":1,"extra":"42","links":[{"kind":"note","id":note.id}]}, "body":"body"},
            {"type":"moveRow", "rowId":"r", "rank":"B"},
            {"type":"setBody", "rowId":"r", "body":"new body"}
        ])).unwrap();
        assert_eq!(batch.rows.len(), 1);
        assert_eq!(batch.rows[0].rank, "B");
        assert_eq!(batch.rows[0].body, "new body");
        assert_eq!(
            store.item_links("note", &note.id).unwrap().backlinks.len(),
            1
        );
        let revision = batch.revision;
        apply(
            revision,
            json!([{"type":"setCell","rowId":"r","columnId":"title","value":"first"}]),
        )
        .unwrap();
        let merged = apply(
            revision,
            json!([{"type":"setCell","rowId":"r","columnId":"n","value":2}]),
        )
        .unwrap();
        assert_eq!(merged.rows[0].cells["title"], "first");
        assert_eq!(merged.rows[0].cells["n"], 2);
        let last = apply(
            revision,
            json!([{"type":"setCell","rowId":"r","columnId":"title","value":"last"}]),
        )
        .unwrap();
        assert_eq!(last.rows[0].cells["title"], "last");
        let failed = apply(
            last.revision,
            json!([
                {"type":"setCell","rowId":"r","columnId":"links","value":[]},
                {"type":"setCell","rowId":"r","columnId":"n","value":"invalid"}
            ]),
        );
        assert!(failed.is_err());
        assert_eq!(
            store.item_links("note", &note.id).unwrap().backlinks.len(),
            1
        );
        assert_eq!(
            store.database("db").unwrap().unwrap().revision,
            last.revision
        );
        let edited = apply(last.revision, json!([
            {"type":"updateColumn","column":{"id":"extra","name":"Count","type":"number","config":{}}},
            {"type":"deleteColumn","columnId":"extra"},
            {"type":"deleteView","viewId":"v"}
        ])).unwrap();
        let db = store.database("db").unwrap().unwrap();
        assert_eq!(
            db.schema
                .columns
                .iter()
                .map(|c| c.id.as_str())
                .collect::<Vec<_>>(),
            vec!["title", "n", "links"]
        );
        assert!(db.schema.views.is_empty());
        let deleted = apply(edited.revision, json!([{"type":"deleteRow","rowId":"r"}])).unwrap();
        assert_eq!(deleted.deleted_row_ids, vec!["r"]);
        assert!(deleted.entry.is_some());
        assert!(
            store
                .item_links("note", &note.id)
                .unwrap()
                .backlinks
                .is_empty()
        );
        store.undo().unwrap();
        assert_eq!(
            store.database_row("db", "r").unwrap().unwrap().cells["title"],
            "last"
        );
        assert_eq!(
            store.item_links("note", &note.id).unwrap().backlinks.len(),
            1
        );
    }

    #[test]
    fn cell_batches_merge_stale_edits_and_roll_back_links() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let note = store.save_note(None, None, "Linked", "", None).unwrap();
        let mut schema = schema();
        schema.columns.push(Column {
            id: "r".into(),
            name: "Links".into(),
            kind: "relation".into(),
            config: json!({}),
        });
        store.create_database("db", &schema).unwrap();
        let row = store
            .save_database_row(
                "db",
                None,
                "A",
                None,
                json!({"title":"old","n":1}).as_object().unwrap(),
                "body",
            )
            .unwrap();
        let base = store.database("db").unwrap().unwrap().revision;
        let edit = |column: &str, value: Json| CellEdit {
            row_id: row.id.clone(),
            column_id: column.into(),
            value,
        };
        store
            .apply_database_cells("db", base, &[edit("title", json!("first"))])
            .unwrap();
        let merged = store
            .apply_database_cells(
                "db",
                base,
                &[
                    edit("n", json!(2)),
                    edit("r", json!([{"kind":"note","id":note.id}])),
                ],
            )
            .unwrap();
        assert_eq!(merged.rows[0].cells["title"], "first");
        assert_eq!(merged.rows[0].cells["n"], 2);
        assert_eq!(merged.rows[0].body, "body");
        assert_eq!(
            store.item_links("note", &note.id).unwrap().backlinks.len(),
            1
        );
        let last = store
            .apply_database_cells("db", base, &[edit("title", json!("last"))])
            .unwrap();
        assert_eq!(last.rows[0].cells["title"], "last");
        assert!(
            store
                .apply_database_cells(
                    "db",
                    base,
                    &[edit("r", json!([])), edit("n", json!("invalid"))]
                )
                .is_err()
        );
        assert_eq!(
            store.item_links("note", &note.id).unwrap().backlinks.len(),
            1
        );
        assert_eq!(
            store.database("db").unwrap().unwrap().revision,
            last.revision
        );
        assert!(
            store
                .apply_database_cells("db", last.revision + 1, &[edit("title", json!("future"))])
                .is_err()
        );
        let second = store
            .save_database_row("db", Some("fail_row"), "B", None, &Map::new(), "")
            .unwrap();
        store.db().unwrap().execute_batch("CREATE TRIGGER fail_test_edit BEFORE UPDATE ON db_rows WHEN NEW.id='fail_row' BEGIN SELECT RAISE(ABORT,'injected failure'); END;").unwrap();
        let current_revision = store.database("db").unwrap().unwrap().revision;
        assert!(
            store
                .apply_database_cells(
                    "db",
                    base,
                    &[
                        edit("r", json!([])),
                        CellEdit {
                            row_id: second.id,
                            column_id: "title".into(),
                            value: json!("fails")
                        },
                    ]
                )
                .is_err()
        );
        assert_eq!(
            store.item_links("note", &note.id).unwrap().backlinks.len(),
            1
        );
        assert_eq!(
            store.database_row("db", &row.id).unwrap().unwrap().cells["r"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            store.database("db").unwrap().unwrap().revision,
            current_revision
        );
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
    #[test]
    fn snapshot_chunks_preserve_row_parents() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        store.create_database("db", &schema()).unwrap();
        let rev = store.database("db").unwrap().unwrap().revision;
        let ops: Vec<DatabaseOp> = serde_json::from_value(json!([
            {"type":"addRow","rowId":"parent","rank":"A"},
            {"type":"addRow","rowId":"child","rank":"B","parentId":"parent"}
        ])).unwrap();
        store.apply_database_ops("db", rev, &ops).unwrap();
        let (mut snapshot, total) = store.database_snapshot_start("db", 1).unwrap();
        assert_eq!(total, 2);
        let first = snapshot.window(&ViewSpec::default(), 0, 1).unwrap();
        assert_eq!(first.rows[0].parent_id, None);
        let chunk = store.database_snapshot_next("db", ("A", "parent"), 1, snapshot.database.revision).unwrap();
        snapshot.append_chunk(chunk).unwrap();
        let next = snapshot.window(&ViewSpec::default(), 1, 1).unwrap();
        assert_eq!(next.rows[0].parent_id.as_deref(), Some("parent"));
        let mut full = store.database_snapshot("db").unwrap();
        assert_eq!(full.window(&ViewSpec::default(), 1, 1).unwrap().rows[0].parent_id.as_deref(), Some("parent"));
        let refs = [ItemRef::new("record", "db", Some("row:child"))];
        let target = store.database_rollup_rows(&refs).unwrap().remove(0).unwrap();
        assert_eq!(target.parent_id.as_deref(), Some("parent"));
    }
    #[test]
    #[ignore = "perf: timed, run alone by the merge gate's perf step"]
    fn formula_rollup_performance_50000_rows() {
        const CHILD: &str = "KEY_DATABASE_FORMULA_PERF_CHILD";
        if std::env::var_os(CHILD).is_none() {
            let output = std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "databases::tests::view_tests::formula_rollup_performance_50000_rows", "--include-ignored", "--nocapture", "--test-threads=1"])
                .env(CHILD, "1").output().unwrap();
            print!("{}", String::from_utf8_lossy(&output.stdout));
            eprint!("{}", String::from_utf8_lossy(&output.stderr));
            assert!(output.status.success(), "isolated formula benchmark failed");
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let source = store.insert_source(serde_json::from_value(json!({"kind":"reference", "title":"Reference", "year":2020})).unwrap()).unwrap();
        let mut schema = schema();
        for i in 0..8 {
            schema.columns.push(Column { id: format!("c{i}"), name: format!("Column {i}"), kind: "text".into(), config: json!({}) });
        }
        schema.columns.push(Column { id: "refs".into(), name: "Refs".into(), kind: "relation".into(), config: json!({}) });
        schema.columns.push(Column { id: "f1".into(), name: "Double".into(), kind: "formula".into(), config: json!({"formula":"{Number} * 2"}) });
        schema.columns.push(Column { id: "f2".into(), name: "Plus one".into(), kind: "formula".into(), config: json!({"formula":"{Number} + 1"}) });
        schema.columns.push(Column { id: "rollup".into(), name: "Count".into(), kind: "rollup".into(), config: json!({"relation":"refs", "field":null, "fn":"count"}) });
        store.create_database("performance", &schema).unwrap();
        {
            let db = store.db().unwrap();
            let tx = db.unchecked_transaction().unwrap();
            let mut stmt = tx.prepare("INSERT INTO db_rows(id,database_id,rank,cells,created_at,updated_at) VALUES (?1,'performance',?2,?3,0,0)").unwrap();
            for i in 0..50_000 {
                let mut cells = json!({"title":format!("Row {i}"), "n":(i * 7919) % 50_000, "done":i % 2 == 0, "refs":[{"kind":"source","id":source.id}]}).as_object().unwrap().clone();
                for j in 0..8 { cells.insert(format!("c{j}"), json!(format!("value {}", i % 100))); }
                stmt.execute(params![format!("r{i}"), format!("{i:08}"), Json::Object(cells).to_string()]).unwrap();
            }
            drop(stmt);
            tx.commit().unwrap();
        }
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        let before = resident_bytes();
        let start = Instant::now();
        let mut snapshot = store.database_snapshot("performance").unwrap();
        let load = start.elapsed();
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        let loaded = resident_bytes();
        let mut resolved_rows = 0;
        let start = Instant::now();
        let mut first = snapshot.window_with_formulas(&ViewSpec::default(), 0, 200, 1, |schema, rows| {
            resolved_rows += rows.len();
            store.hydrate_database_rollups(schema, rows)?;
            Ok(vec![SubjectFormulaFields::default(); rows.len()])
        }).unwrap();
        store.hydrate_database_rollups(&schema, &mut first.rows).unwrap();
        let first_window = start.elapsed();
        assert_eq!(first.rows.len(), 200);
        assert_eq!(first.rows[0].cells["rollup"], json!(1));
        assert_eq!(resolved_rows, 200, "first window evaluated rows outside its range");
        let ascending = ViewSpec { sorts: vec![ViewSort { column:"f1".into(), descending:false }], ..Default::default() };
        let descending = ViewSpec { sorts: vec![ViewSort { column:"f1".into(), descending:true }], ..Default::default() };
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        let (sampling, sampler) = {
            let running = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(true));
            let flag = running.clone();
            let handle = std::thread::spawn(move || {
                let mut peak = 0;
                while flag.load(std::sync::atomic::Ordering::Relaxed) {
                    peak = peak.max(resident_bytes());
                    std::thread::sleep(Duration::from_millis(1));
                }
                peak.max(resident_bytes())
            });
            (running, handle)
        };
        let start = Instant::now();
        snapshot.window_with_formulas(&ascending, 0, 200, 1, |schema, rows| {
            store.hydrate_database_rollups(schema, rows)?;
            Ok(vec![SubjectFormulaFields::default(); rows.len()])
        }).unwrap();
        let cold_sort = start.elapsed();
        let start = Instant::now();
        let sorted = snapshot.window_with_formulas(&descending, 0, 200, 1, |_, _| panic!("cached formulas were resolved again")).unwrap();
        let cached_sort = start.elapsed();
        assert_eq!(sorted.rows[0].cells["f1"], json!(99_998));
        let filter = ViewSpec { filter: Some(ViewFilter::Condition { column:"f1".into(), op:"greater".into(), value:json!(50_000) }), ..Default::default() };
        let start = Instant::now();
        let filtered = snapshot.window_with_formulas(&filter, 0, 200, 1, |_, _| panic!("cached formulas were resolved again")).unwrap();
        let filter_time = start.elapsed();
        assert_eq!(filtered.total, 24_999);
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        let peak = {
            sampling.store(false, std::sync::atomic::Ordering::Relaxed);
            sampler.join().unwrap()
        };
        println!("50,000 rows with formulas and rollup ({}): load {load:?}, first window {first_window:?}, cold sort {cold_sort:?}, cached sort {cached_sort:?}, cached filter {filter_time:?}", if cfg!(debug_assertions) { "debug" } else { "release" });
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        println!("RSS bytes: before {before}, loaded {loaded}, evaluation peak {peak}");
        // The run above was the warm one; the bound takes the best of three, each on a fresh
        // snapshot whose formulas are resolved by one sort and then read from its cache by the
        // other: parallel tests slow single runs, not the fastest one.
        let cached_sort = (0..3)
            .map(|_| {
                let mut snapshot = store.database_snapshot("performance").unwrap();
                snapshot.window_with_formulas(&ascending, 0, 200, 1, |schema, rows| {
                    store.hydrate_database_rollups(schema, rows)?;
                    Ok(vec![SubjectFormulaFields::default(); rows.len()])
                }).unwrap();
                let start = Instant::now();
                let sorted = snapshot.window_with_formulas(&descending, 0, 200, 1, |_, _| panic!("cached formulas were resolved again")).unwrap();
                let took = start.elapsed();
                assert_eq!(sorted.rows[0].cells["f1"], json!(99_998));
                took
            })
            .min()
            .unwrap();
        assert!(cached_sort < Duration::from_millis(if cfg!(debug_assertions) { 1500 } else { 600 }), "cached formula sort exceeded the generous budget: {cached_sort:?}");
    }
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
            done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
            views: vec![],
        }
    }
    #[test]
    fn done_column_is_selected_validated_and_cleared_with_schema_changes() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let mut schema = schema();
        schema.columns.retain(|column| column.kind != "checkbox");
        store.create_database("done", &schema).unwrap();
        let checkbox = |id: &str| Column { id:id.into(), name:id.into(), kind:"checkbox".into(), config:json!({}) };
        let revision = store.database("done").unwrap().unwrap().revision;
        store.apply_database_ops("done", revision, &[
            DatabaseOp::AddColumn { column:checkbox("first"), index:None },
            DatabaseOp::AddColumn { column:checkbox("second"), index:None },
        ]).unwrap();
        let saved = store.database("done").unwrap().unwrap();
        assert_eq!(saved.schema.done_column.as_deref(), Some("first"));
        let op = DatabaseOp::SetDoneColumn { column_id:Some("second".into()) };
        store.apply_database_ops("done", saved.revision, &[op]).unwrap();
        let saved = store.database("done").unwrap().unwrap();
        assert_eq!(saved.schema.done_column.as_deref(), Some("second"));
        assert!(store.apply_database_ops("done", saved.revision, &[DatabaseOp::SetDoneColumn { column_id:Some("n".into()) }]).is_err());
        assert_eq!(store.database("done").unwrap().unwrap().schema.done_column.as_deref(), Some("second"));
        let mut changed = checkbox("second");
        changed.kind = "text".into();
        store.apply_database_ops("done", saved.revision, &[DatabaseOp::UpdateColumn { column:changed.clone() }]).unwrap();
        let saved = store.database("done").unwrap().unwrap();
        assert_eq!(saved.schema.done_column, None);
        changed.kind = "checkbox".into();
        store.apply_database_ops("done", saved.revision, &[DatabaseOp::UpdateColumn { column:changed }]).unwrap();
        let saved = store.database("done").unwrap().unwrap();
        assert_eq!(saved.schema.done_column.as_deref(), Some("second"));
        store.apply_database_ops("done", saved.revision, &[DatabaseOp::DeleteColumn { column_id:"second".into() }]).unwrap();
        let saved = store.database("done").unwrap().unwrap();
        assert_eq!(saved.schema.done_column, None);
        store.apply_database_ops("done", saved.revision, &[DatabaseOp::SetDoneColumn { column_id:Some("first".into()) }]).unwrap();
        let saved = store.database("done").unwrap().unwrap();
        store.apply_database_ops("done", saved.revision, &[DatabaseOp::SetDoneColumn { column_id:None }]).unwrap();
        assert_eq!(store.database("done").unwrap().unwrap().schema.done_column, None);
    }

    #[test]
    fn roles_follow_their_columns_and_unique_keys_refuse_a_second_value() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let column = |id: &str, kind: &str, config: Json| Column { id: id.into(), name: id.into(), kind: kind.into(), config };
        let mut schema = schema();
        schema.columns.push(column("due", "date", json!({})));
        schema.columns.push(column("key", "text", json!({"unique": true})));
        // A new client names the done role alone: it is the done column too.
        schema.roles.done = schema.columns.iter().find(|c| c.kind == "checkbox").map(|c| c.id.clone());
        let created = store.create_database("tasks", &schema).unwrap();
        assert_eq!(created.schema.done_column, created.schema.roles.done);
        assert!(created.schema.done_column.is_some());
        let revision = created.revision;
        assert!(store.apply_database_ops("tasks", revision, &[DatabaseOp::SetRole { role: "due".into(), column_id: Some("key".into()) }]).is_err(), "text cannot be due");
        assert!(store.apply_database_ops("tasks", revision, &[DatabaseOp::SetRole { role: "owner".into(), column_id: None }]).is_err());
        store.apply_database_ops("tasks", revision, &[DatabaseOp::SetRole { role: "due".into(), column_id: Some("due".into()) }, DatabaseOp::SetRole { role: "done".into(), column_id: None }]).unwrap();
        let saved = store.database("tasks").unwrap().unwrap();
        assert_eq!((saved.schema.roles.due.as_deref(), saved.schema.done_column.as_deref()), (Some("due"), None));
        assert_eq!(serde_json::to_value(&saved.schema).unwrap()["roles"], json!({"due": "due"}));
        // The due column becomes text: it no longer plays the role.
        store.apply_database_ops("tasks", saved.revision, &[DatabaseOp::UpdateColumn { column: column("due", "text", json!({})) }]).unwrap();
        let saved = store.database("tasks").unwrap().unwrap();
        assert!(saved.schema.roles.is_empty());
        // Unique key: a second " A-1 " (trimmed, any case) is refused, the batch with it too.
        let add = |id: &str, key: &str, rank: &str| DatabaseOp::AddRow { row_id: Some(id.into()), rank: rank.into(), subject: None, cells: serde_json::from_value(json!({"key": key})).unwrap(), body: String::new(), parent_id: None };
        let r = store.apply_database_ops("tasks", saved.revision, &[add("r1", "A-1", "a"), add("r2", "B-2", "b")]).unwrap().revision;
        let refused = store.apply_database_ops("tasks", r, &[add("r3", "C-3", "c"), add("r4", " a-1 ", "d")]).unwrap_err();
        assert!(refused.contains("key is a unique key"), "{refused}");
        assert!(store.database_row("tasks", "r3").unwrap().is_none(), "nothing of the batch stays");
        let edit = CellEdit { row_id: "r2".into(), column_id: "key".into(), value: json!("a-1") };
        assert!(store.apply_database_cells("tasks", r, &[edit]).is_err());
        // Empty values are not keys; a column with duplicates cannot become unique.
        let r = store.apply_database_ops("tasks", r, &[add("r5", "", "e"), add("r6", "", "f")]).unwrap().revision;
        let mut text = column("note", "text", json!({}));
        let r = store.apply_database_ops("tasks", r, &[DatabaseOp::AddColumn { column: text.clone(), index: None }, DatabaseOp::SetCell { row_id: "r1".into(), column_id: "note".into(), value: json!("same") }, DatabaseOp::SetCell { row_id: "r2".into(), column_id: "note".into(), value: json!("same") }]).unwrap().revision;
        text.config = json!({"unique": true});
        assert!(store.apply_database_ops("tasks", r, &[DatabaseOp::UpdateColumn { column: text }]).is_err());
        assert!(store.apply_database_ops("tasks", r, &[DatabaseOp::UpdateColumn { column: column("key", "checkbox", json!({"unique": true})) }]).is_err(), "a checkbox cannot be a key");
    }

    #[test]
    fn the_task_index_follows_rows_roles_deletes_and_undo_across_databases() {
        use super::{TaskFilter, Tasks};
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let column = |id: &str, kind: &str| Column { id: id.into(), name: id.into(), kind: kind.into(), config: json!({}) };
        let mut schema = schema();
        schema.columns.push(column("due", "date"));
        schema.columns.push(column("who", "text"));
        schema.roles.done = Some("done".into());
        schema.roles.due = Some("due".into());
        schema.roles.assignee = Some("who".into());
        let add = |id: &str, title: &str, due: Option<&str>, who: &str, rank: &str| DatabaseOp::AddRow {
            row_id: Some(id.into()),
            rank: rank.into(),
            subject: None,
            cells: serde_json::from_value(json!({"title": title, "due": due, "who": who})).unwrap(),
            body: String::new(),
            parent_id: None,
        };
        // Rows written before the index exists are found when it is first built.
        let r = store.create_database("a", &schema).unwrap().revision;
        store.apply_database_ops("a", r, &[add("a1", "Write intro", Some("2026-12-10"), "Ana", "a"), add("a2", "Plot", None, "Ben", "b")]).unwrap();
        let tasks = Tasks(&store);
        let titles = |filter: &TaskFilter| tasks.list(filter).unwrap().into_iter().map(|t| t.title).collect::<Vec<_>>();
        assert_eq!(titles(&TaskFilter::default()), ["Write intro", "Plot"], "dated first, undated last");
        // A second database's tasks join the same index as they are written.
        let r = store.create_database("b", &schema).unwrap().revision;
        let r = store.apply_database_ops("b", r, &[add("b1", "Read proofs", Some("2026-12-08"), "Ana", "a")]).unwrap().revision;
        assert_eq!(titles(&TaskFilter::default()), ["Read proofs", "Write intro", "Plot"]);
        assert_eq!(titles(&TaskFilter { assignee: Some("Ana".into()), due_by: Some("2026-12-09".into()), ..Default::default() }), ["Read proofs"]);
        // Done drops out of the open list; undo puts the task back.
        store.apply_database_ops("b", r, &[DatabaseOp::SetCell { row_id: "b1".into(), column_id: "done".into(), value: json!(true) }]).unwrap();
        assert_eq!(titles(&TaskFilter::default()), ["Write intro", "Plot"]);
        let all = tasks.list(&TaskFilter { include_done: true, ..Default::default() }).unwrap();
        assert!(all.iter().any(|t| t.row_id == "b1" && t.done && t.database_id == "b" && t.assignee.as_deref() == Some("Ana")));
        store.undo().unwrap();
        assert_eq!(titles(&TaskFilter::default()), ["Read proofs", "Write intro", "Plot"]);
        // Cell edits through the merge path, deleted rows and a database without a done role.
        let r = store.database("a").unwrap().unwrap().revision;
        let r = store.apply_database_cells("a", r, &[CellEdit { row_id: "a2".into(), column_id: "who".into(), value: json!("Cy") }]).unwrap().revision;
        assert_eq!(titles(&TaskFilter { assignee: Some("Cy".into()), ..Default::default() }), ["Plot"]);
        let r = store.apply_database_ops("a", r, &[DatabaseOp::DeleteRow { row_id: "a1".into() }]).unwrap().revision;
        assert_eq!(titles(&TaskFilter::default()), ["Read proofs", "Plot"]);
        store.undo().unwrap();
        assert_eq!(titles(&TaskFilter::default()), ["Read proofs", "Write intro", "Plot"], "undoing the delete brings its task back");
        let r = store.database("a").unwrap().unwrap().revision.max(r);
        store.apply_database_ops("a", r, &[DatabaseOp::SetRole { role: "done".into(), column_id: None }]).unwrap();
        assert_eq!(titles(&TaskFilter::default()), ["Read proofs"], "rows stop being tasks with the role");
        store.delete_database("b").unwrap();
        assert!(titles(&TaskFilter { include_done: true, ..Default::default() }).is_empty());
    }

    #[test]
    fn databases_adopt_a_shared_type_and_one_view_shows_and_edits_all_their_rows() {
        use super::{SharedType, TypeField, Types, ViewFilter, ViewSort, ViewSpec};
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let types = Types(&store);
        let field = |key: &str, kind: &str| TypeField { key: key.into(), name: key.into(), kind: kind.into(), config: json!({}) };
        assert!(types.save(&SharedType { id: String::new(), name: "Paper".into(), fields: vec![field("title", "text")], revision: 0 }, None).is_err(), "title is every type's own");
        let paper = types.save(&SharedType { id: String::new(), name: "Paper".into(), fields: vec![field("venue", "text"), field("year", "number")], revision: 0 }, None).unwrap();
        let column = |id: &str, kind: &str| Column { id: id.into(), name: id.into(), kind: kind.into(), config: json!({}) };
        let add = |id: &str, title: &str, cells: Json, rank: &str| {
            let mut all: Map<String, Json> = serde_json::from_value(cells).unwrap();
            all.insert("title".into(), json!(title));
            DatabaseOp::AddRow { row_id: Some(id.into()), rank: rank.into(), subject: None, cells: all, body: String::new(), parent_id: None }
        };
        let adopt = |fields: Json| DatabaseOp::AdoptType { type_id: Some(paper.id.clone()), fields: serde_json::from_value(fields).unwrap() };
        // Two databases name the fields differently; a third does not adopt the type.
        let mut a = schema();
        a.columns.extend([column("where", "text"), column("when", "number")]);
        let r = store.create_database("a", &a).unwrap().revision;
        assert!(store.apply_database_ops("a", r, &[adopt(json!({"year": "where"}))]).is_err(), "a text column cannot hold a number field");
        store.apply_database_ops("a", r, &[adopt(json!({"venue": "where", "year": "when"})), add("a1", "Heron flight", json!({"where": "Ibis", "when": 2021}), "a"), add("a2", "Egret nests", json!({"where": "Auk", "when": 2019}), "b")]).unwrap();
        let mut b = schema();
        b.columns.push(column("journal", "text"));
        let r = store.create_database("b", &b).unwrap().revision;
        store.apply_database_ops("b", r, &[adopt(json!({"venue": "journal"})), add("b1", "Crane calls", json!({"journal": "Ibis"}), "a")]).unwrap();
        let r = store.create_database("c", &schema()).unwrap().revision;
        store.apply_database_ops("c", r, &[add("c1", "Not a paper", json!({}), "a")]).unwrap();
        assert_eq!(types.adopters(&paper.id).unwrap(), ["a", "b"]);
        // The view code runs unchanged over the type's schema: filter and sort by fields.
        let (mut snapshot, owners) = types.snapshot(&paper.id).unwrap();
        let spec = ViewSpec { filter: Some(ViewFilter::Condition { column: "venue".into(), op: "is".into(), value: json!("Ibis") }), sorts: vec![ViewSort { column: "title".into(), descending: false }], ..Default::default() };
        let window = snapshot.window(&spec, 0, 50).unwrap();
        let shown: Vec<(String, Json, String)> = window.rows.iter().map(|r| (r.id.clone(), r.cells.get("title").cloned().unwrap_or(Json::Null), owners[&r.id].clone())).collect();
        assert_eq!(shown, [("b1".to_string(), json!("Crane calls"), "b".to_string()), ("a1".to_string(), json!("Heron flight"), "a".to_string())]);
        assert_eq!(snapshot.window(&ViewSpec::default(), 0, 50).unwrap().total, 3, "every adopting database's rows, no others");
        // An edit goes back to the row's own database and column.
        let (database, revision, op) = types.cell_op("b1", "venue", json!("Auk")).unwrap();
        assert_eq!(database, "b");
        store.apply_database_ops(&database, revision, &[op]).unwrap();
        assert_eq!(store.database_row("b", "b1").unwrap().unwrap().cells["journal"], json!("Auk"));
        assert!(types.cell_op("b1", "year", json!(2020)).is_err(), "b has no column for the year");
        // A field that goes is no longer mapped; a type in use cannot be deleted.
        let kept = types.save(&SharedType { fields: vec![field("venue", "text")], ..paper.clone() }, Some(paper.revision)).unwrap();
        assert_eq!(store.database("a").unwrap().unwrap().schema.adopts.unwrap().fields, std::collections::BTreeMap::from([("venue".to_string(), "where".to_string())]));
        assert!(types.delete(&kept.id).is_err());
        for id in ["a", "b"] {
            let r = store.database(id).unwrap().unwrap().revision;
            store.apply_database_ops(id, r, &[DatabaseOp::AdoptType { type_id: None, fields: Default::default() }]).unwrap();
        }
        assert!(types.delete(&kept.id).unwrap());
        assert!(types.list().unwrap().is_empty());
    }

    #[test]
    fn relative_date_filters_follow_local_days_and_refresh_cache_keys() {
        use super::super::column_types::{DateRange, civil_date, local_day_at, unix_seconds};
        use super::super::views::view_cache_key_at;
        let seconds = crate::formula::days_from_civil(2026, 11, 30) * 86_400 + 1800;
        let today = DateRange::relative_at("today", 60, seconds).unwrap();
        assert!(today.matches(&json!("2026-11-30")));
        assert!(today.matches(&json!("2026-11-29T23:00:00Z")));
        assert!(!today.matches(&json!("2026-11-30T23:00:00Z")));
        let previous_local_day = DateRange::relative_at("today", -60, seconds).unwrap();
        assert!(previous_local_day.matches(&json!("2026-11-29")));
        assert!(!previous_local_day.matches(&json!("2026-11-30")));
        let week = DateRange::relative_at("thisWeek", 60, seconds).unwrap();
        assert!(week.matches(&json!("2026-12-06")));
        assert!(!week.matches(&json!("2026-11-29")));
        let month = DateRange::relative_at("thisMonth", 60, seconds).unwrap();
        assert!(month.matches(&json!("2026-11-01")));
        assert!(!month.matches(&json!("2026-12-01")));
        let leap = crate::formula::days_from_civil(2024, 2, 29) * 86_400 + 43_200;
        let february = DateRange::relative_at("thisMonth", 0, leap).unwrap();
        assert!(february.matches(&json!("2024-02-29")));
        assert!(!february.matches(&json!("2024-03-01")));
        let next = DateRange::relative_at("nextDays:3", 60, seconds).unwrap();
        assert!(next.matches(&json!("2026-12-02")));
        assert!(!next.matches(&json!("2026-12-03")));
        let past = DateRange::relative_at("pastDays:3", 60, seconds).unwrap();
        assert!(past.matches(&json!("2026-11-28")));
        assert!(!past.matches(&json!("2026-11-27")));
        assert!(DateRange::relative_at("nextDays:0", 60, seconds).is_none());
        assert!(DateRange::relative_at("pastDays:-1", 60, seconds).is_none());
        assert!(DateRange::relative_at("pastDays:10001", 60, seconds).is_some());
        let spec = ViewSpec { filter: Some(ViewFilter::Condition { column:"date".into(), op:"relative".into(), value:json!("today") }), utc_offset_minutes:Some(60), ..Default::default() };
        let midnight_utc = crate::formula::days_from_civil(2026, 11, 30) * 86_400;
        assert_ne!(view_cache_key_at(&spec, midnight_utc - 3601).unwrap(), view_cache_key_at(&spec, midnight_utc - 3600).unwrap());
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let mut schema = schema();
        schema.columns.push(Column { id:"date".into(), name:"Date".into(), kind:"date".into(), config:json!({}) });
        store.create_database("relative", &schema).unwrap();
        let day = local_day_at(unix_seconds(), 60);
        for (id, rank, date) in [("today", "A", civil_date(day)), ("tomorrow", "B", civil_date(day + 1))] {
            store.save_database_row("relative", Some(id), rank, None, json!({"date":date}).as_object().unwrap(), "").unwrap();
        }
        let mut snapshot = store.database_snapshot("relative").unwrap();
        let page = snapshot.window(&spec, 0, 10).unwrap();
        assert_eq!(page.rows.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["today"]);
    }

    #[test]
    fn date_range_filters_compare_instants_and_civil_dates_with_offsets() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let mut schema = schema();
        schema.columns.push(Column { id: "date".into(), name: "Date".into(), kind: "date".into(), config: json!({}) });
        store.create_database("dates", &schema).unwrap();
        let fixtures = [
            ("civil", "A", json!("2026-11-30")),
            ("inside", "B", json!("2026-11-29T23:30:00Z")),
            ("outside", "C", json!("2026-11-30T23:30:00Z")),
            ("civil-range", "D", json!({"start":"2026-11-28","end":"2026-12-02"})),
            ("time-range", "E", json!({"start":"2026-11-29T22:00:00Z","end":"2026-11-30T02:00:00Z"})),
            ("empty", "F", Json::Null),
            ("start-boundary", "G", json!("2026-11-29T23:00:00Z")),
            ("end-boundary", "H", json!("2026-11-30T23:00:00Z")),
        ];
        for (id, rank, date) in fixtures {
            store.save_database_row("dates", Some(id), rank, None, json!({"date":date}).as_object().unwrap(), "").unwrap();
        }
        let mut snapshot = store.database_snapshot("dates").unwrap();
        let filter = |op: &str, value: Json| ViewSpec {
            filter: Some(ViewFilter::Condition { column: "date".into(), op: op.into(), value }),
            utc_offset_minutes: Some(60), ..Default::default()
        };
        let ids = |snapshot: &mut TableSnapshot, spec: &ViewSpec| {
            let mut ids = snapshot.window(spec, 0, 10).unwrap().rows.into_iter().map(|r| r.id).collect::<Vec<_>>();
            ids.sort(); ids
        };
        let between = filter("between", json!({"start":"2026-11-30T00:00:00+01:00","end":"2026-11-30T23:59:59+01:00"}));
        assert_eq!(ids(&mut snapshot, &between), ["civil", "civil-range", "inside", "start-boundary", "time-range"]);
        let day = filter("between", json!({"start":"2026-11-30", "end":"2026-11-30"}));
        assert_eq!(ids(&mut snapshot, &day), ["civil", "civil-range", "inside", "start-boundary", "time-range"]);
        assert_eq!(ids(&mut snapshot, &filter("onOrAfter", json!("2026-12-01"))), ["civil-range", "end-boundary", "outside"]);
        assert_eq!(ids(&mut snapshot, &filter("onOrBefore", json!("2026-11-29"))), ["civil-range", "time-range"]);
        assert!(snapshot.window(&filter("between", json!({"start":"2026-12-02", "end":"2026-11-30"})), 0, 10).is_err());
        assert!(snapshot.window(&filter("onOrAfter", json!("not a date")), 0, 10).is_err());
        let ty = column_type("date").unwrap();
        assert!(ty.operators().contains(&"between"));
        assert!(ty.matches(&json!("2026-11-30"), "between", &json!({"start":"2026-11-30", "end":"2026-11-30"}), &Json::Null));
        assert!(!ty.matches(&json!("2026-12-01"), "onOrBefore", &json!("2026-11-30"), &Json::Null));
    }

    #[test]
    fn groups_use_stable_keys_first_relation_and_local_date_buckets() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let mut schema = schema();
        schema.columns.extend([
            Column { id: "status".into(), name: "Status".into(), kind: "select".into(), config: json!({"options":[{"id":"red","name":"Red"},{"id":"blue","name":"Blue"}]}) },
            Column { id: "date".into(), name: "Date".into(), kind: "date".into(), config: json!({}) },
            Column { id: "refs".into(), name: "Refs".into(), kind: "relation".into(), config: json!({}) },
        ]);
        store.create_database("groups", &schema).unwrap();
        let fixtures = [
            ("a", "A", json!({"status":"red", "done":true, "date":"2026-11-30", "refs":[{"kind":"source","id":"a"},{"kind":"source","id":"b"}]})),
            ("b", "B", json!({"status":"red", "done":false, "date":"2026-11-29T23:30:00Z", "refs":[{"kind":"source","id":"a"},{"kind":"source","id":"c"}]})),
            ("c", "C", json!({"status":"blue", "date":"2026-11-30T23:30:00Z", "refs":[{"kind":"source","id":"b","anchor":"page:1"}]})),
            ("d", "D", json!({})),
        ];
        for (id, rank, cells) in fixtures {
            store.save_database_row("groups", Some(id), rank, None, cells.as_object().unwrap(), "").unwrap();
        }
        let mut snapshot = store.database_snapshot("groups").unwrap();
        let groups = |snapshot: &mut TableSnapshot, column: &str, offset| {
            snapshot.window(&ViewSpec { group: Some(column.into()), utc_offset_minutes: offset, ..Default::default() }, 0, 0).unwrap().groups
        };
        let status = groups(&mut snapshot, "status", None);
        assert_eq!(status.iter().map(|g| (g.key.as_str(), g.count)).collect::<Vec<_>>(), [("red", 2), ("blue", 1), ("", 1)]);
        let done = groups(&mut snapshot, "done", None);
        assert_eq!(done.iter().map(|g| (g.key.as_str(), g.count)).collect::<Vec<_>>(), [("false", 1), ("true", 1), ("", 2)]);
        let relations = groups(&mut snapshot, "refs", None);
        assert_eq!(relations.iter().map(|g| (g.key.as_str(), g.count)).collect::<Vec<_>>(), [("source:a", 2), ("source:b#page:1", 1), ("", 1)]);
        assert_eq!(relations[0].value, json!({"kind":"source","id":"a"}));
        assert_eq!(relations[2].value, Json::Null);
        let dates = groups(&mut snapshot, "date", Some(60));
        assert_eq!(dates.iter().map(|g| (g.key.as_str(), g.count)).collect::<Vec<_>>(), [("2026-11-30", 2), ("2026-12-01", 1), ("", 1)]);
        let dates = groups(&mut snapshot, "date", Some(0));
        assert_eq!(dates.iter().map(|g| (g.key.as_str(), g.count)).collect::<Vec<_>>(), [("2026-11-29", 1), ("2026-11-30", 2), ("", 1)]);
        schema.columns.iter_mut().find(|column| column.id == "status").unwrap().config["options"][0]["name"] = json!("Renamed");
        store.save_database_schema("groups", &schema).unwrap();
        let mut snapshot = store.database_snapshot("groups").unwrap();
        let status = groups(&mut snapshot, "status", None);
        assert_eq!(status[0].key, "red");
        assert_eq!(status[0].value["name"], "Renamed");
        let date = schema.columns.iter().find(|column| column.id == "date").unwrap();
        let ty = column_type("date").unwrap();
        assert_eq!(super::super::views::group_projection(date, ty, &json!("2026-01-01T00:30:00Z"), true, -60).2, "2025-12-31");
        assert_eq!(super::super::views::group_projection(date, ty, &json!("2026-01-01"), true, -60).2, "2026-01-01");
    }

    #[test]
    fn parent_filter_uses_row_identity_and_validates_operators() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        store.create_database("db", &schema()).unwrap();
        for (id, rank) in [("parent", "A"), ("child", "B"), ("other", "C")] {
            store.save_database_row("db", Some(id), rank, None, json!({}).as_object().unwrap(), "").unwrap();
        }
        let revision = store.database("db").unwrap().unwrap().revision;
        store.apply_database_ops("db", revision, &[DatabaseOp::SetParent {
            row_id: "child".into(), parent_id: Some("parent".into()), after: None,
        }]).unwrap();
        let mut snapshot = store.database_snapshot("db").unwrap();
        let filter = |op: &str, value: Json| ViewSpec {
            filter: Some(ViewFilter::Condition { column: "$parent".into(), op: op.into(), value }),
            ..Default::default()
        };
        let ids = |snapshot: &mut TableSnapshot, op, value| {
            let mut ids = snapshot.window(&filter(op, value), 0, 10).unwrap().rows
                .into_iter().map(|row| row.id).collect::<Vec<_>>();
            ids.sort();
            ids
        };
        assert_eq!(ids(&mut snapshot, "empty", Json::Null), ["other", "parent"]);
        assert_eq!(ids(&mut snapshot, "notEmpty", Json::Null), ["child"]);
        assert_eq!(ids(&mut snapshot, "is", json!("parent")), ["child"]);
        assert_eq!(ids(&mut snapshot, "isNot", json!("parent")), ["other", "parent"]);
        assert!(snapshot.window(&filter("is", Json::Null), 0, 10).is_err());
        assert!(snapshot.window(&filter("contains", json!("parent")), 0, 10).is_err());
        let children = |op: &str, value: Json| ViewSpec {
            filter: Some(ViewFilter::Condition { column: "$subitems".into(), op: op.into(), value }),
            ..Default::default()
        };
        let ids = |snapshot: &mut TableSnapshot, op, value| {
            let mut ids = snapshot.window(&children(op, value), 0, 10).unwrap().rows
                .into_iter().map(|row| row.id).collect::<Vec<_>>();
            ids.sort();
            ids
        };
        assert_eq!(ids(&mut snapshot, "empty", Json::Null), ["child", "other"]);
        assert_eq!(ids(&mut snapshot, "notEmpty", Json::Null), ["parent"]);
        assert_eq!(ids(&mut snapshot, "is", json!([{"kind":"record","id":"db","anchor":"row:child"}])), ["parent"]);
        assert_eq!(ids(&mut snapshot, "isNot", json!([{"kind":"record","id":"db","anchor":"row:child"}])), ["child", "other"]);
        assert!(snapshot.window(&children("contains", json!("child")), 0, 10).is_err());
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
            ..Default::default()
        };
        let page = snapshot.window(&spec, 0, 1).unwrap();
        assert_eq!(page.total, 2);
        assert_eq!(page.rows[0].cells["title"], "Alpha");
        assert_eq!(
            page.groups,
            vec![ViewGroup {
                key: "true".into(),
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
    #[cfg(target_os = "macos")]
    fn resident_bytes() -> u64 {
        // The physical footprint (TASK_VM_INFO), not the resident size: under memory pressure
        // from parallel builds macOS compresses or pages out part of the process, so its
        // resident size moves with the machine's load. The footprint counts compressed and
        // swapped dirty pages too, so it measures what the process allocated whatever the load.
        #[repr(C)]
        #[derive(Default)]
        struct TaskVmInfo {
            virtual_size: u64,
            region_count: i32,
            page_size: i32,
            resident_size: u64,
            resident_size_peak: u64,
            device: u64,
            device_peak: u64,
            internal: u64,
            internal_peak: u64,
            external: u64,
            external_peak: u64,
            reusable: u64,
            reusable_peak: u64,
            purgeable_volatile_pmap: u64,
            purgeable_volatile_resident: u64,
            purgeable_volatile_virtual: u64,
            compressed: u64,
            compressed_peak: u64,
            compressed_lifetime: u64,
            phys_footprint: u64,
        }
        unsafe extern "C" {
            static mach_task_self_: u32;
            fn task_info(task: u32, flavor: u32, info: *mut i32, count: *mut u32) -> i32;
        }
        const TASK_VM_INFO: u32 = 22;
        let mut info = TaskVmInfo::default();
        let mut count = (std::mem::size_of::<TaskVmInfo>() / 4) as u32;
        let result = unsafe { task_info(mach_task_self_, TASK_VM_INFO, (&raw mut info).cast(), &mut count) };
        assert_eq!(result, 0, "task_info failed");
        assert!(info.phys_footprint > 0, "no physical footprint reported");
        info.phys_footprint
    }
    #[cfg(target_os = "linux")]
    fn resident_bytes() -> u64 {
        let status = std::fs::read_to_string("/proc/self/status").unwrap();
        status
            .lines()
            .find_map(|line| line.strip_prefix("VmRSS:"))
            .unwrap()
            .split_whitespace()
            .next()
            .unwrap()
            .parse::<u64>()
            .unwrap()
            * 1024
    }

    #[test]
    #[ignore = "perf: timed, run alone by the merge gate's perf step"]
    fn tree_performance_50000_rows() {
        const CHILD: &str = "KEY_DATABASE_TREE_PERF_CHILD";
        if std::env::var_os(CHILD).is_none() {
            let output = std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "databases::tests::view_tests::tree_performance_50000_rows", "--include-ignored", "--nocapture", "--test-threads=1"])
                .env(CHILD, "1").output().unwrap();
            print!("{}", String::from_utf8_lossy(&output.stdout));
            eprint!("{}", String::from_utf8_lossy(&output.stderr));
            assert!(output.status.success(), "isolated tree benchmark failed");
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let mut schema = schema();
        for i in 0..9 {
            schema.columns.push(Column { id: format!("c{i}"), name: format!("Column {i}"), kind: "text".into(), config: json!({}) });
        }
        store.create_database("tree-performance", &schema).unwrap();
        {
            let db = store.db().unwrap();
            let tx = db.unchecked_transaction().unwrap();
            let mut stmt = tx.prepare("INSERT INTO db_rows(id,database_id,rank,parent_id,cells,created_at,updated_at) VALUES (?1,'tree-performance',?2,?3,?4,0,0)").unwrap();
            for i in 0..50_000 {
                let offset = i % 31;
                let parent = (offset != 0).then(|| format!("r{}", i - offset + (offset - 1) / 5));
                let mut cells = json!({"title":format!("Row {i}"), "n":(i * 7919) % 50_000, "done":i % 2 == 0}).as_object().unwrap().clone();
                for j in 0..9 { cells.insert(format!("c{j}"), json!(format!("value {}", i % 100))); }
                stmt.execute(params![format!("r{i}"), format!("{i:08}"), parent, Json::Object(cells).to_string()]).unwrap();
            }
            drop(stmt);
            tx.commit().unwrap();
        }
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        let before = resident_bytes();
        let start = Instant::now();
        let mut snapshot = store.database_snapshot("tree-performance").unwrap();
        let load = start.elapsed();
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        let loaded = resident_bytes();
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        let (sampling, sampler) = {
            let running = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(true));
            let flag = running.clone();
            let handle = std::thread::spawn(move || {
                let mut peak = 0;
                while flag.load(std::sync::atomic::Ordering::Relaxed) {
                    peak = peak.max(resident_bytes());
                    std::thread::sleep(Duration::from_millis(1));
                }
                peak.max(resident_bytes())
            });
            (running, handle)
        };
        let sort = ViewSpec { nested: true, sorts: vec![ViewSort { column: "n".into(), descending: false }], ..Default::default() };
        let start = Instant::now();
        let first = snapshot.window(&sort, 0, 200).unwrap();
        let sort_time = start.elapsed();
        assert_eq!(first.total, 50_000);
        assert_eq!(first.rows[0].id, "r0");
        assert_eq!(first.rows[0].child_count, 5);
        let start = Instant::now();
        let window = snapshot.window(&sort, 20_000, 200).unwrap();
        let window_time = start.elapsed();
        assert_eq!(window.rows.len(), 200);
        let filter = |n| ViewSpec { nested: true, filter: Some(ViewFilter::Condition { column: "n".into(), op: "greater".into(), value: json!(n) }), ..Default::default() };
        let start = Instant::now();
        assert!(!snapshot.window(&filter(25_000), 0, 200).unwrap().rows.is_empty());
        let filter_time = start.elapsed();
        for i in 0..10 { snapshot.window(&filter(i * 2000), 0, 0).unwrap(); }
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        let filters = resident_bytes();
        for i in 0..1000 { snapshot.set_cell(&store, &format!("r{i}"), "n", json!(i)).unwrap(); }
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        let edits = resident_bytes();
        for i in 0..10 { snapshot.window(&filter(i * 2000), 0, 0).unwrap(); }
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        let filters_again = resident_bytes();
        for i in 0..1000 { snapshot.set_cell(&store, &format!("r{i}"), "n", json!(i + 1)).unwrap(); }
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        let edits_again = resident_bytes();
        // A third round: the allocator keeps some freed pages after the first rounds, so what
        // a leak would show is growth that goes on from the second round to the third.
        for i in 0..10 { snapshot.window(&filter(i * 2000), 0, 0).unwrap(); }
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        let filters_third = resident_bytes();
        for i in 0..1000 { snapshot.set_cell(&store, &format!("r{i}"), "n", json!(i + 2)).unwrap(); }
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        let edits_third = resident_bytes();
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        let peak = { sampling.store(false, std::sync::atomic::Ordering::Relaxed); sampler.join().unwrap() };
        drop((first, window, snapshot));
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        let dropped = resident_bytes();
        println!("50,000 tree rows x 12 ({}): load {load:?}, sort {sort_time:?}, filter {filter_time:?}, cached window {window_time:?}", if cfg!(debug_assertions) { "debug" } else { "release" });
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        {
            println!("RSS bytes: before {before}, loaded {loaded}, peak {peak}, filters {filters}, edits {edits}, filters again {filters_again}, edits again {edits_again}, filters third {filters_third}, edits third {edits_third}, dropped {dropped}");
            assert!(loaded.saturating_sub(before) <= 50_000_000, "loaded tree exceeded 1 KB per row");
            assert!(peak.saturating_sub(before) <= 100_000_000, "tree peak exceeded 2 KB per row");
            assert!(filters_again.saturating_sub(filters) <= 16_000_000, "tree filters retained memory across rounds");
            assert!(edits_again.saturating_sub(edits) <= 16_000_000, "tree edits retained memory across rounds");
            assert!(filters_third.saturating_sub(filters_again) <= 8_000_000, "tree filters kept growing from the second round to the third");
            assert!(edits_third.saturating_sub(edits_again) <= 8_000_000, "tree edits kept growing from the second round to the third");
            assert!(dropped < peak, "dropping the tree did not reduce RSS");
        }
        // The run above was the warm one; the bounds take the best of three, each on a fresh
        // snapshot so the sort and the filter stay cold: parallel tests slow single runs, not
        // the fastest one, so the bounds still catch a real slowdown.
        let rounds: Vec<_> = (0..3)
            .map(|_| {
                let mut snapshot = store.database_snapshot("tree-performance").unwrap();
                let start = Instant::now();
                assert_eq!(snapshot.window(&sort, 0, 200).unwrap().total, 50_000);
                let sort_time = start.elapsed();
                let start = Instant::now();
                assert_eq!(snapshot.window(&sort, 20_000, 200).unwrap().rows.len(), 200);
                let window_time = start.elapsed();
                let start = Instant::now();
                assert!(!snapshot.window(&filter(25_000), 0, 200).unwrap().rows.is_empty());
                let filter_time = start.elapsed();
                (sort_time, filter_time, window_time)
            })
            .collect();
        let sort_time = rounds.iter().map(|r| r.0).min().unwrap();
        let filter_time = rounds.iter().map(|r| r.1).min().unwrap();
        let window_time = rounds.iter().map(|r| r.2).min().unwrap();
        println!("best of three: sort {sort_time:?}, filter {filter_time:?}, cached window {window_time:?}");
        assert!(sort_time < Duration::from_millis(if cfg!(debug_assertions) { 3000 } else { 300 }));
        assert!(filter_time < Duration::from_millis(if cfg!(debug_assertions) { 3000 } else { 300 }));
        assert!(window_time < Duration::from_millis(if cfg!(debug_assertions) { 20 } else { 10 }));
    }

    #[test]
    #[ignore = "perf: timed, run alone by the merge gate's perf step"]
    fn snapshot_performance_50000_rows() {
        // Isolate RSS from the other tests and their allocator caches.
        const CHILD: &str = "KEY_DATABASE_RSS_CHILD";
        if std::env::var_os(CHILD).is_none() {
            let output = std::process::Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    "databases::tests::view_tests::snapshot_performance_50000_rows",
                    "--include-ignored",
                    "--nocapture",
                    "--test-threads=1",
                ])
                .env(CHILD, "1")
                .output()
                .unwrap();
            print!("{}", String::from_utf8_lossy(&output.stdout));
            eprint!("{}", String::from_utf8_lossy(&output.stderr));
            assert!(
                output.status.success(),
                "isolated snapshot benchmark failed"
            );
            return;
        }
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
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        let before = resident_bytes();
        let start = Instant::now();
        let mut snapshot = store.database_snapshot("performance").unwrap();
        let load = start.elapsed();
        assert_eq!(snapshot.len(), 50_000);
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        let loaded = resident_bytes();
        let sort = ViewSpec {
            sorts: vec![ViewSort {
                column: "n".into(),
                descending: false,
            }],
            ..Default::default()
        };
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        let (sampling, sampler) = {
            let running = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(true));
            let flag = running.clone();
            let handle = std::thread::spawn(move || {
                let mut peak = 0;
                while flag.load(std::sync::atomic::Ordering::Relaxed) {
                    peak = peak.max(resident_bytes());
                    std::thread::sleep(Duration::from_millis(1));
                }
                peak.max(resident_bytes())
            });
            (running, handle)
        };
        let start = Instant::now();
        let sorted = snapshot.window(&sort, 0, 200).unwrap();
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        let peak = {
            sampling.store(false, std::sync::atomic::Ordering::Relaxed);
            sampler.join().unwrap()
        };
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
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        {
            let run_filters = |snapshot: &mut TableSnapshot| {
                for i in 0..10 {
                    let spec = ViewSpec {
                        filter: Some(ViewFilter::Condition {
                            column: "n".into(),
                            op: "greater".into(),
                            value: json!(i * 2000),
                        }),
                        ..Default::default()
                    };
                    snapshot.window(&spec, 0, 0).unwrap();
                }
            };
            run_filters(&mut snapshot);
            let filtered_rss = resident_bytes();
            for i in 0..1000 {
                snapshot
                    .set_cell(&store, &format!("r{i}"), "n", json!(i))
                    .unwrap();
            }
            let edited_rss = resident_bytes();
            run_filters(&mut snapshot);
            let filtered_again = resident_bytes();
            for i in 0..1000 {
                snapshot
                    .set_cell(&store, &format!("r{i}"), "n", json!(i + 1))
                    .unwrap();
            }
            let edited_again = resident_bytes();
            drop((sorted, filtered, page, snapshot));
            let dropped = resident_bytes();
            println!(
                "RSS bytes: before {before}, loaded {loaded}, sort peak {peak}, filters {filtered_rss}, edits {edited_rss}, filters again {filtered_again}, edits again {edited_again}, dropped {dropped}"
            );
            assert!(
                loaded.saturating_sub(before) <= 50_000_000,
                "loaded snapshot exceeded 1 KB per row"
            );
            assert!(
                peak.saturating_sub(before) <= 100_000_000,
                "sort peak exceeded 2 KB per row"
            );
            assert!(
                filtered_again <= filtered_rss + 8_000_000,
                "filter rounds grew resident memory"
            );
            assert!(
                edited_again <= edited_rss + 8_000_000,
                "edit rounds grew resident memory"
            );
            assert!(
                dropped < edited_again,
                "RSS did not fall after dropping the snapshot"
            );
            #[cfg(target_os = "macos")]
            fn allocator_stats() -> (usize, usize) {
                #[repr(C)]
                struct Stats {
                    blocks_in_use: u32,
                    size_in_use: usize,
                    max_size_in_use: usize,
                    size_allocated: usize,
                }
                unsafe extern "C" {
                    fn malloc_zone_statistics(zone: *mut std::ffi::c_void, stats: *mut Stats);
                }
                let mut stats = std::mem::MaybeUninit::<Stats>::uninit();
                unsafe {
                    malloc_zone_statistics(std::ptr::null_mut(), stats.as_mut_ptr());
                    let stats = stats.assume_init();
                    (stats.size_in_use, stats.size_allocated)
                }
            }
            #[cfg(target_os = "macos")]
            fn regions() -> std::collections::BTreeMap<u32, u64> {
                #[repr(C)]
                struct Region {
                    protection: u32,
                    max_protection: u32,
                    inheritance: u32,
                    flags: u32,
                    offset: u64,
                    behavior: u32,
                    wired: u32,
                    tag: u32,
                    resident: u32,
                    shared_private: u32,
                    swapped: u32,
                    dirtied: u32,
                    refs: u32,
                    shadow: u32,
                    share: u32,
                    private_resident: u32,
                    shared_resident: u32,
                    obj: u32,
                    depth: u32,
                    address: u64,
                    size: u64,
                }
                #[link(name = "proc")]
                unsafe extern "C" {
                    fn proc_pidinfo(
                        pid: i32,
                        flavor: i32,
                        arg: u64,
                        buffer: *mut std::ffi::c_void,
                        size: i32,
                    ) -> i32;
                }
                let mut address = 0;
                let mut sizes = std::collections::BTreeMap::new();
                loop {
                    let mut region = std::mem::MaybeUninit::<Region>::uninit();
                    let size = std::mem::size_of::<Region>() as i32;
                    let n = unsafe {
                        proc_pidinfo(
                            std::process::id() as i32,
                            7,
                            address,
                            region.as_mut_ptr().cast(),
                            size,
                        )
                    };
                    if n != size {
                        break;
                    }
                    let region = unsafe { region.assume_init() };
                    *sizes.entry(region.tag).or_default() += u64::from(region.resident);
                    let Some(next) = region.address.checked_add(region.size) else {
                        break;
                    };
                    if next <= address {
                        break;
                    }
                    address = next;
                }
                sizes
            }
            let mut drops = Vec::new();
            #[cfg(target_os = "macos")]
            let mut allocations = Vec::new();
            #[cfg(target_os = "macos")]
            let mut region_samples = Vec::new();
            let mut sqlite_bytes = Vec::new();
            for _ in 0..5 {
                let snapshot = store.database_snapshot("performance").unwrap();
                assert_eq!(snapshot.len(), 50_000);
                drop(snapshot);
                drops.push(resident_bytes());
                #[cfg(target_os = "macos")]
                allocations.push(allocator_stats());
                #[cfg(target_os = "macos")]
                region_samples.push(regions());
                sqlite_bytes.push(unsafe { rusqlite::ffi::sqlite3_memory_used() });
            }
            println!("RSS after five load/evaluate/drop cycles: {drops:?}");
            #[cfg(target_os = "macos")]
            println!("Allocator in-use/allocated bytes after drops: {allocations:?}");
            #[cfg(target_os = "macos")]
            println!("Resident pages by region tag after drops: {region_samples:?}");
            println!("SQLite bytes after drops: {sqlite_bytes:?}");
            assert!(
                drops[4] <= drops[0] + 8_000_000,
                "RSS ratcheted up across reloads"
            );
        }
        // The run above was the warm one; the bounds take the best of three, each on a fresh
        // snapshot so the sort and the filter stay cold: parallel tests slow single runs, not
        // the fastest one, so the bounds still catch a real slowdown.
        let rounds: Vec<_> = (0..3)
            .map(|_| {
                let start = Instant::now();
                let mut snapshot = store.database_snapshot("performance").unwrap();
                let load = start.elapsed();
                let start = Instant::now();
                assert_eq!(snapshot.window(&sort, 0, 200).unwrap().rows.len(), 200);
                let sort_time = start.elapsed();
                let start = Instant::now();
                // The edits above moved some values, so only that the filter finds rows.
                assert!(snapshot.window(&filter, 0, 200).unwrap().total > 0);
                let filter_time = start.elapsed();
                let start = Instant::now();
                assert_eq!(snapshot.window(&sort, 20_000, 200).unwrap().rows.len(), 200);
                let window = start.elapsed();
                [load, sort_time, filter_time, window]
            })
            .collect();
        let best = |i: usize| rounds.iter().map(|r| r[i]).min().unwrap();
        let (load, sort_time, filter_time, window) = (best(0), best(1), best(2), best(3));
        println!("best of three: load {load:?}, sort {sort_time:?}, filter {filter_time:?}, cached window {window:?}");
        assert!(load < Duration::from_secs(5));
        assert!(sort_time < Duration::from_secs(3));
        assert!(filter_time < Duration::from_secs(3));
        assert!(window < Duration::from_millis(200));
    }

    #[test]
    #[ignore = "perf: timed, run alone by the merge gate's perf step"]
    fn relation_window_performance_50000_rows() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let mut schema = schema();
        for id in ["a", "b"] {
            schema.columns.push(Column {
                id: id.into(),
                name: id.into(),
                kind: "relation".into(),
                config: json!({}),
            });
        }
        store.create_database("relations", &schema).unwrap();
        {
            let db = store.db().unwrap();
            let tx = db.unchecked_transaction().unwrap();
            {
                let mut source = tx.prepare("INSERT INTO sources(id,kind,title,added_at,updated_at) VALUES (?1,'reference',?2,0,0)").unwrap();
                for i in 0..3000 {
                    source
                        .execute(params![format!("s{i}"), format!("Source {i}")])
                        .unwrap();
                }
            }
            {
                let mut row = tx.prepare("INSERT INTO db_rows(id,database_id,rank,cells,created_at,updated_at) VALUES (?1,'relations',?2,?3,0,0)").unwrap();
                for i in 0..50_000 {
                    let refs = |column: usize| {
                        (0..(1 + (i + column) % 3)).map(|j| json!({"kind":"source","id":format!("s{}", (i * 7 + column * 3 + j) % 3000)})).collect::<Vec<_>>()
                    };
                    let cells = json!({"title":format!("Row {i}"),"a":refs(0),"b":refs(1)});
                    row.execute(params![
                        format!("r{i}"),
                        format!("{i:08}"),
                        cells.to_string()
                    ])
                    .unwrap();
                }
            }
            tx.commit().unwrap();
        }
        let start = Instant::now();
        let mut snapshot = store.database_snapshot_unresolved("relations").unwrap();
        let load = start.elapsed();
        let start = Instant::now();
        let mut page = snapshot.window(&ViewSpec::default(), 0, 200).unwrap();
        let refs = page.refs(&snapshot.database.schema);
        page.resolved_refs = store.resolve_item_refs(&refs).unwrap();
        let window = start.elapsed();
        assert_eq!(page.rows.len(), 200);
        assert_eq!(refs.len(), page.resolved_refs.len());
        assert!(page.resolved_refs.iter().all(|end| end.exists));
        assert!(!refs.contains(&ItemRef::new("source", "s2999", None)));
        assert!(
            snapshot
                .refs()
                .contains(&ItemRef::new("source", "s2999", None))
        );
        println!(
            "50,000 relation rows ({}): load {load:?}, first 200 with {} resolved refs {window:?}",
            if cfg!(debug_assertions) {
                "debug"
            } else {
                "release"
            },
            refs.len()
        );
        // The run above was the warm one; the bounds take the best of three, each on a fresh
        // snapshot: parallel tests slow single runs, not the fastest one.
        let rounds: Vec<_> = (0..3)
            .map(|_| {
                let start = Instant::now();
                let mut snapshot = store.database_snapshot_unresolved("relations").unwrap();
                let load = start.elapsed();
                let start = Instant::now();
                let mut page = snapshot.window(&ViewSpec::default(), 0, 200).unwrap();
                let refs = page.refs(&snapshot.database.schema);
                page.resolved_refs = store.resolve_item_refs(&refs).unwrap();
                let window = start.elapsed();
                assert_eq!(page.rows.len(), 200);
                (load, window)
            })
            .collect();
        let load = rounds.iter().map(|r| r.0).min().unwrap();
        let window = rounds.iter().map(|r| r.1).min().unwrap();
        assert!(load < Duration::from_secs(10), "{load:?}");
        assert!(window < Duration::from_secs(2), "{window:?}");
    }

    #[test]
    fn lookup_evaluation_restores_cells_on_success_and_failure() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let mut schema = schema();
        schema.columns.push(Column {
            id: "lookup".into(),
            name: "Lookup".into(),
            kind: "lookup".into(),
            config: json!({"field":"title"}),
        });
        store.create_database("db", &schema).unwrap();
        for i in 0..257 {
            store
                .save_database_row(
                    "db",
                    Some(&format!("r{i}")),
                    &format!("A{i:04}A"),
                    None,
                    json!({"title":"row"}).as_object().unwrap(),
                    "",
                )
                .unwrap();
        }
        let mut snapshot = store.database_snapshot_unresolved("db").unwrap();
        let spec = ViewSpec {
            sorts: vec![ViewSort {
                column: "lookup".into(),
                descending: false,
            }],
            ..Default::default()
        };
        let before = snapshot.estimated_size();
        let mut calls = 0;
        assert!(
            snapshot
                .window_with_lookups(&spec, 0, 10, |_, rows| {
                    calls += 1;
                    if calls == 2 {
                        return Err("failed".into());
                    }
                    for row in rows {
                        row.cells.insert("lookup".into(), json!("temporary"));
                    }
                    Ok(())
                })
                .is_err()
        );
        assert_eq!(snapshot.estimated_size(), before);
        let window = snapshot
            .window_with_lookups(&spec, 0, 10, |_, rows| {
                for row in rows {
                    row.cells.insert("lookup".into(), json!(row.id));
                }
                Ok(())
            })
            .unwrap();
        assert_eq!(window.rows[0].cells["lookup"], "r0");
        let plain = snapshot.window(&ViewSpec::default(), 0, 257).unwrap();
        assert!(
            plain
                .rows
                .iter()
                .all(|row| !row.cells.contains_key("lookup"))
        );
        assert!(snapshot.has_cached_view(&spec).unwrap());
        snapshot.invalidate_resolved_views();
        assert!(!snapshot.has_cached_view(&spec).unwrap());
    }

    #[test]
    fn unresolved_snapshot_can_hydrate_window_and_search_refs() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let note = store.save_note(None, None, "Needle", "", None).unwrap();
        let mut schema = schema();
        schema.columns.push(Column {
            id: "r".into(),
            name: "Relation".into(),
            kind: "relation".into(),
            config: json!({}),
        });
        store.create_database("db", &schema).unwrap();
        store
            .save_database_row(
                "db",
                None,
                "A",
                None,
                json!({"title":"Row", "r":[{"kind":"note","id":note.id}]})
                    .as_object()
                    .unwrap(),
                "",
            )
            .unwrap();
        let mut snapshot = store.database_snapshot_unresolved("db").unwrap();
        let search = ViewSpec {
            search: "Needle".into(),
            ..Default::default()
        };
        assert_eq!(snapshot.window(&search, 0, 10).unwrap().total, 0);
        let refs = snapshot.refs();
        snapshot
            .update_resolved_refs(&refs, store.resolve_item_refs(&refs).unwrap())
            .unwrap();
        let result = snapshot.window(&search, 0, 10).unwrap();
        assert_eq!(result.total, 1);
        assert_eq!(result.refs(&schema), refs);
        assert_eq!(result.resolved_refs[0].title, "Needle");
        assert!(snapshot.update_resolved_refs(&refs, Vec::new()).is_err());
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
        done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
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
        done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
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
        done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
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
        done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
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
        done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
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
        done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None,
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
