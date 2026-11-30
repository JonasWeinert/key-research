//! K2: plugin data actions on a real host. A plugin's own calls carry the identity main or
//! the kernel stamps (`$plugin` on the request); target calls name the plugin.
use super::{finish, normalize};
use crate::ipc::{Envelope, Output};
use serde_json::{Value, json};

fn host_reply(host: &crate::backend::Host, runtime: &tokio::runtime::Runtime, action: &str, mut params: Value, plugin: Option<&str>) -> Value {
    params["workspaceId"] = json!("one");
    let mut args = json!({"action":action,"params":params});
    if let Some(plugin) = plugin {
        args["$plugin"] = json!(plugin);
    }
    let mut request = Envelope { id: 9, command: "actions_run".into(), args, binary_length: 0, headers: Default::default() };
    let name = match normalize(&mut request, &[], &key_plugin::Plugins::none()) {
        Ok(name) => name,
        Err(error) => return json!({"ok":false,"error":error}),
    };
    let result = runtime.block_on(host.dispatch(&request.command, &request.args, &[], &http::HeaderMap::new()));
    let Output::Json(value) = finish(name.as_deref(), result).unwrap() else { panic!("expected JSON") };
    value
}

#[test]
fn plugin_data_actions_run_as_the_stamped_plugin_end_to_end() {
    let root = tempfile::tempdir().unwrap();
    let host = crate::backend::Host::new(root.path().to_path_buf()).unwrap();
    let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).build().unwrap();
    let plugin = Some("org.example.replications");
    let reply = |action: &str, params: Value, caller: Option<&str>| host_reply(&host, &runtime, action, params, caller);
    let ok = |action: &str, params: Value, caller: Option<&str>| {
        let result = reply(action, params, caller);
        assert_eq!(result["ok"], true, "{action}: {result}");
        result["result"].clone()
    };
    let source = ok("library.source.create", json!({"source":{"kind":"reference","title":"Replicated?","indexStatus":"metadata"}}), None);
    let id = source["id"].as_str().unwrap().to_string();
    let item = json!({"kind":"source","id":id});

    let data = json!({
        "version": 1,
        "itemFields": {
            "kinds": ["source"],
            "schema": {"type":"object","properties":{"state":{"type":"string"}}},
            "indexes": [{"name":"byState","paths":["$.state"]}],
            "queryable": [{"field":"state","label":"Replication","type":"select"}]
        },
        "collections": [{"name":"studies","scope":"plugin","schema":{"type":"object"}}]
    });
    // Without a stamped caller a plugin's own action fails, and nothing is declared.
    let unstamped = reply("plugin.data.declare", json!({"data":data}), None);
    assert_eq!(unstamped["error"]["code"], "invalid_params");
    assert_eq!(ok("plugin.data.list", json!({}), None), json!([]));
    // A forged or malformed stamp fails too.
    assert_eq!(reply("plugin.data.declare", json!({"data":data}), Some("Not A Plugin"))["error"]["code"], "invalid_params");

    let declared = ok("plugin.data.declare", json!({"data":data}), plugin);
    assert_eq!((declared["plugin"].clone(), declared["state"].clone()), (json!("org.example.replications"), json!("active")));
    assert_eq!(ok("plugin.data.field.set", json!({"item":item,"field":"state","data":"failed"}), plugin), json!(1));
    let field = ok("plugin.data.field.get", json!({"item":item,"field":"state"}), plugin);
    assert_eq!((field["data"].clone(), field["revision"].clone()), (json!("failed"), json!(1)));
    // Another plugin sees nothing of it: it has declared no data.
    let other = reply("plugin.data.field.get", json!({"item":item,"field":"state"}), Some("org.other.plugin"));
    assert_eq!(other["ok"], false);
    let stale = reply("plugin.data.field.set", json!({"item":item,"field":"state","data":"replicated","expectedRevision":0}), plugin);
    assert!(stale["error"]["message"].as_str().unwrap().contains("Stale"), "{stale}");
    let put = ok("plugin.data.record.put", json!({"collection":"studies","data":{"doi":"10.1/x"}}), plugin);
    assert_eq!(put["revision"], 1);
    let page = ok("plugin.data.query", json!({"index":"byState","equals":["failed"]}), plugin);
    assert_eq!(page["records"][0]["item"]["id"], json!(id));

    // The library sees the queryable field as a property: filter, columns.
    let columns = ok("plugin.data.columns", json!({}), None);
    assert_eq!(columns[0]["key"], "org.example.replications#state");
    let values = ok("plugin.data.columnValues", json!({"ids":[id],"keys":["org.example.replications#state"]}), None);
    assert_eq!(values[&id]["org.example.replications#state"], "failed");
    let listed = ok("library.source.list", json!({"filters":[{"field":"plugin","op":"is","value":"failed","key":"org.example.replications#state"}]}), None);
    assert_eq!(listed["total"], 1, "{listed}");

    // Export, keep, delete and undo.
    let bundle = ok("plugin.data.export", json!({"itemIds":[id]}), None);
    assert_eq!(bundle["plugins"][0]["fields"][0]["data"], "failed");
    assert_eq!(ok("plugin.data.uninstall", json!({"plugin":"org.example.replications","choice":"keep"}), None)["state"], "dormant");
    assert_eq!(reply("plugin.data.field.set", json!({"item":item,"field":"state","data":"x"}), plugin)["ok"], false);
    ok("plugin.data.declare", json!({"data":data}), plugin);
    let deleted = ok("plugin.data.delete", json!({"plugin":"org.example.replications"}), None);
    assert_eq!(deleted["state"], "deleted");
    ok("history.undo", json!({}), None);
    assert_eq!(ok("plugin.data.field.get", json!({"item":item,"field":"state"}), plugin)["data"], "failed");
    let imported = ok("plugin.data.import", json!({"bundle":bundle}), None);
    assert_eq!(imported["fields"], 1);
    let step = ok("plugin.data.upgrade.step", json!({}), None);
    assert_eq!(step["remaining"], 0);
}
