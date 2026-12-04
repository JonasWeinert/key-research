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
            // An analysis reads its extraction database through the host's window
            // (`library.databases.window`): a rollup over arms (sub-rows) feeds it.
            let extraction = run("review.extraction.create", json!({"reviewId":review,"title":"Arms","fields":[
                {"id":"events","label":"Events","kind":"number"},{"id":"n","label":"Participants","kind":"number"},{"id":"pooled","label":"Pooled","kind":"checkbox"}]}))["databaseId"].as_str().unwrap().to_string();
            let rollup = |id: &str, field: &str| json!({"type":"addColumn","column":{"id": id, "name": id, "type": "rollup", "config": {"relation": "$subitems", "field": field, "fn": "sum"}}});
            let ops = json!([rollup("e", "events"), rollup("total", "n"),
                {"type":"addRow","rowId":"s1","rank":"A","cells":{"study":"Study 1","pooled":true}},
                {"type":"addRow","rowId":"s1a","rank":"B","parentId":"s1","cells":{"events":3,"n":20}},
                {"type":"addRow","rowId":"s1b","rank":"C","parentId":"s1","cells":{"events":5,"n":30}}]);
            legacy("store_database_apply_as", json!({"id": extraction, "ops": ops, "actor": "ann"}));
            run("review.analysis.save", json!({"reviewId":review,"analysis":{"id":"a1","label":"Arms","database":extraction,"mapping":{"columns":{"e1":"e","n1":"total"},"filter":["pooled",true]}}}));
            let input = run("review.analysis.input", json!({"reviewId":review,"analysisId":"a1"}));
            assert_eq!((input["studies"][0]["e1"].as_f64(), input["studies"][0]["n1"].as_f64()), (Some(8.0), Some(50.0)), "{input}");
            // A finished R or Python run is announced through `library.events.emit` (only the
            // review's own events go through it).
            let events = crate::backend::seams::library_events();
            assert!(events("emit", &json!({"event": "review-analysis-finished", "data": {"reviewId": review, "analysisId": "a1", "runner": "r", "ok": true}})).is_ok());
            assert!(events("emit", &json!({"event": "library-changed", "data": {}})).is_err());
        });
    }
}
