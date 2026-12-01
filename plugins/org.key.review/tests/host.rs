// org.key.review over a workspace host's real seams (docs/architecture/plugin-packages.md,
// "Tests"): a review's databases are library items created through the host's
// `library.databases` seam, decisions are audited under the reviewer through it, and the
// plugin's typed actions run as the host runs them. The host compiles this file under
// cfg(test) from its generated registration list (plugins.rs).
mod tests {
    use serde_json::{Value, json};

    #[test]
    fn reviews_are_built_on_the_hosts_databases() {
        crate::actions::tests::with_workspace_action_host(false, |_, legacy, reply| {
            let run = |action: &str, params: Value| {
                let result = reply(action, params);
                assert_eq!(result["ok"], true, "{action}: {result}");
                result["result"].clone()
            };
            let created = run("review.create", json!({"title":"Sleep and memory","team":[
                {"id":"ann","name":"Ann","role":"reviewer"},{"id":"bob","name":"Bob","role":"reviewer"},{"id":"lead","name":"Lea","role":"lead"}]}));
            let review = created["id"].as_str().unwrap().to_string();
            let records = created["databases"]["records"].as_str().unwrap().to_string();
            // The records database is a library item with the review's schema and views.
            let opened = legacy("store_database_open", json!({"databaseId": records}));
            let columns: Vec<&str> = opened["schema"]["columns"].as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap()).collect();
            assert!(columns.contains(&"tiab") && columns.contains(&"stage"), "{opened}");
            assert_eq!(opened["schema"]["views"][0]["layout"], "board");
            let added = run("review.records.add", json!({"reviewId":review,"label":"MEDLINE","kind":"database","records":[
                {"title":"Sleep spindles and recall","authors":["Lee, A"],"year":2020},{"title":"Naps and learning","authors":["Mo, B"],"year":2021}]}));
            assert_eq!(added["added"], 2);
            let window = legacy("store_database_window", json!({"databaseId": records, "view": {}, "offset": 0, "limit": 10}));
            let row = window["rows"][0]["id"].as_str().unwrap().to_string();
            run("review.decide", json!({"reviewId":review,"rowId":row,"person":"ann","phase":"tiab","decision":"in"}));
            let decided = run("review.decide", json!({"reviewId":review,"rowId":row,"person":"bob","phase":"tiab","decision":"out"}));
            assert_eq!(decided["state"], "conflict");
            // A blind viewer sees only their own entry through the host's database window.
            let ann = legacy("store_database_window", json!({"databaseId": records, "view": {"viewer": "ann"}, "offset": 0, "limit": 10}));
            let cell = ann["rows"].as_array().unwrap().iter().find(|r| r["id"] == row).unwrap()["cells"]["tiab"].clone();
            assert_eq!(cell, json!({"ann":"in","$hidden":1}));
            // So does the row opened on its own; without a viewer every entry is hidden, and the
            // lead (the column reveals to leads and arbiters) sees both.
            let one = |viewer: Value| legacy("store_database_row", json!({"databaseId": records, "rowId": row, "viewer": viewer}))["cells"]["tiab"].clone();
            assert_eq!(one(json!("ann")), json!({"ann":"in","$hidden":1}));
            assert_eq!(one(Value::Null), json!({"$hidden":2}));
            assert_eq!(one(json!("lead")), json!({"ann":"in","bob":"out"}));
            let history = run("review.history", json!({"reviewId":review,"rowId":row}));
            let actors: Vec<&str> = history.as_array().unwrap().iter().map(|h| h["actor"].as_str().unwrap()).collect();
            assert_eq!(actors, ["ann", "bob"]);
            let p = run("review.prisma", json!({"reviewId":review}));
            assert_eq!((p["identified"].as_u64(), p["pending"].as_u64()), (Some(2), Some(2)));
            assert!(run("review.rob.tools", json!({})).as_array().unwrap().iter().any(|t| t["id"] == "rob2"));
            let missing = reply("review.get", json!({"reviewId":"missing"}));
            assert_eq!(missing["ok"], false);
        });
    }
}
