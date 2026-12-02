// org.key.databases over a workspace host's real packages (docs/architecture/plugin-packages.md
// §29, "Tests"): database commands reach the package through the host's plugin list; the host's
// own areas that show rows among other things (search everywhere, the link picker, an item's
// links) ask it through the bridge (src/databases.rs); and while the plugin is off its commands
// are refused, those areas go on without rows, the tables stay on disk, and turning it on brings
// them back. The host compiles this file under cfg(test) from its generated registration list
// (plugins.rs).
mod tests {
    use crate::backend::Host;
    use crate::ipc::Output;
    use serde_json::{Value, json};

    fn with_host(run: impl FnOnce(&Host, &dyn Fn(&str, Value) -> Result<Value, String>)) {
        let root = tempfile::tempdir().unwrap();
        let host = Host::new(root.path().to_path_buf()).unwrap();
        let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
        let headers = http::HeaderMap::new();
        let call = |command: &str, args: Value| match runtime.block_on(host.dispatch(command, &args, &[], &headers))? {
            Output::Json(value) => Ok(value),
            Output::Binary(_) => panic!("expected JSON for {command}"),
        };
        run(&host, &call);
    }

    #[test]
    fn databases_answer_through_the_package_and_rest_while_it_is_off() {
        with_host(|host, call| {
            let created = call("store_database_create", json!({"title":"Table"})).unwrap();
            let id = created["id"].as_str().unwrap().to_string();
            let row = host.library.store.save_database_row(&id, None, "A", None, json!({"title":"Rowan"}).as_object().unwrap(), "Body").unwrap();
            let window = || call("store_database_window", json!({"databaseId": id, "view": {}, "offset": 0, "limit": 10}));
            let rows = window().unwrap();
            assert_eq!(rows["total"], 1);
            let row_hit = |found: &Value, key: &str| found[key].as_array().unwrap().iter().any(|item| item["anchor"] == format!("row:{}", row.id));
            let find = || call("store_find", json!({"text":"Rowan", "kinds":["record"], "titlesOnly":true})).unwrap();
            assert!(row_hit(&find(), "titles"));
            let targets = || call("store_link_targets", json!({"text":"Rowan", "kinds":["record"], "limit":8})).unwrap();
            assert!(targets().as_array().unwrap().iter().any(|t| t["anchor"] == format!("row:{}", row.id)));

            // Off (the kernel turns the review off with it): every database command is refused.
            call("plugins_state", json!({"disabled": ["org.key.review", "org.key.databases"]})).unwrap();
            let off = Err("Databases is turned off in Settings › Plugins".to_string());
            assert_eq!(window(), off);
            assert_eq!(call("store_database_open", json!({"databaseId": id})), off);
            assert_eq!(call("store_database_create", json!({"title":"Another"})), off);
            assert_eq!(call("store_item_view", json!({"kind":"record","id": id})), off);
            // Search, the link picker and an item's links go on without rows.
            assert!(!row_hit(&find(), "titles"));
            assert!(!targets().as_array().unwrap().iter().any(|t| t["anchor"] == format!("row:{}", row.id)));
            assert!(call("store_links", json!({"kind":"record","id": id})).is_ok());
            // The rest of the host keeps answering, and the table is still on disk.
            assert!(call("store_status", json!({})).is_ok());
            assert!(host.library.store.database_row(&id, &row.id).unwrap().is_some());

            // On again: the same table, as it was.
            call("plugins_state", json!({"disabled": []})).unwrap();
            assert_eq!(window().unwrap(), rows);
            assert!(row_hit(&find(), "titles"));
        });
    }
}
