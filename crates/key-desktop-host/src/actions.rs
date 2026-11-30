//! Action transport adapter. Normalize once, then use the unmodified existing dispatch,
//! priority, cancellation, generation and source-change event paths.
use crate::ipc::{Envelope, Output};
use key_actions::{ActionError, ErrorCode};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    action: String,
    params: Value,
}

pub fn normalize(envelope: &mut Envelope, binary: &[u8]) -> Result<Option<String>, ActionError> {
    if envelope.command != "actions_run" {
        return Ok(None);
    }
    let name = envelope
        .args
        .get("action")
        .and_then(Value::as_str)
        .unwrap_or("actions.run");
    if !binary.is_empty() {
        return Err(ActionError::new(
            name,
            ErrorCode::InvalidParams,
            "Desktop actions take JSON parameters, not binary input",
        ));
    }
    let request: Request = serde_json::from_value(envelope.args.clone())
        .map_err(|e| ActionError::new(name, ErrorCode::InvalidParams, e.to_string()))?;
    let call = key_actions::prepare(&request.action, request.params)?;
    envelope.command = call.command.into();
    envelope.args = call.args;
    Ok(Some(request.action))
}

pub fn failure(error: ActionError) -> Output {
    Output::Json(json!({"ok":false,"error":error}))
}
/// Only the new internal host endpoint is enveloped. Main unwraps this; action callers
/// and every existing host command keep their original JSON results.
pub fn finish(action: Option<&str>, result: Result<Output, String>) -> Result<Output, String> {
    let Some(action) = action else {
        return result;
    };
    Ok(match result {
        Ok(Output::Json(result)) => Output::Json(json!({"ok":true,"result":result})),
        Ok(Output::Binary(_)) => failure(ActionError::new(
            action,
            ErrorCode::ExecutionFailed,
            "Desktop action unexpectedly returned binary output",
        )),
        Err(message) => failure(ActionError::new(
            action,
            ErrorCode::ExecutionFailed,
            message,
        )),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn envelope(action: &str, params: Value) -> Envelope {
        Envelope {
            id: 7,
            command: "actions_run".into(),
            args: json!({"action":action,"params":params}),
            binary_length: 0,
            headers: Default::default(),
        }
    }
    fn value(output: Output) -> Value {
        let Output::Json(value) = output else {
            panic!("expected JSON")
        };
        value
    }

    #[test]
    fn actions_normalize_before_scheduling_and_retain_transport_identity() {
        let mut request = envelope(
            "library.source.update",
            json!({"workspaceId":"one","id":"s","patch":{"title":"New"},"byHand":true}),
        );
        request
            .headers
            .insert("x-key-supersede".into(), "edit".into());
        assert_eq!(
            normalize(&mut request, &[]).unwrap().as_deref(),
            Some("library.source.update")
        );
        assert_eq!(request.command, "store_update");
        assert_eq!(request.id, 7);
        assert_eq!(request.headers["x-key-supersede"], "edit");
        assert_eq!(
            request.args,
            json!({"id":"s","patch":{"title":"New"},"byHand":true})
        );
        assert_eq!(
            crate::priority::class_of(&request.command),
            crate::priority::Class::Interactive
        );
        assert!(crate::priority::changes_sources(&request.command));
        assert!(normalize(&mut request, &[]).unwrap().is_none());
    }
    #[test]
    fn actions_report_structured_validation_and_execution_errors_without_changing_legacy_results() {
        let mut request = envelope(
            "library.source.update",
            json!({"workspaceId":"all","id":"s","patch":{}}),
        );
        assert_eq!(
            normalize(&mut request, &[]).unwrap_err().code,
            ErrorCode::InvalidParams
        );
        assert_eq!(request.command, "actions_run");
        assert_eq!(
            normalize(&mut envelope("missing.action", json!({})), &[])
                .unwrap_err()
                .code,
            ErrorCode::UnknownAction
        );
        assert_eq!(
            normalize(
                &mut envelope("library.summary", json!({"workspaceId":"one"})),
                &[1]
            )
            .unwrap_err()
            .code,
            ErrorCode::InvalidParams
        );
        let failed = value(finish(Some("library.note.save"), Err("Disk failure".into())).unwrap());
        assert_eq!(
            failed,
            json!({"ok":false,"error":{"action":"library.note.save","code":"execution_failed","message":"Disk failure"}})
        );
        assert_eq!(
            value(finish(None, Ok(Output::Json(json!(null)))).unwrap()),
            Value::Null
        );
        assert_eq!(
            value(finish(Some("library.note.get"), Ok(Output::Json(json!(null)))).unwrap()),
            json!({"ok":true,"result":null})
        );
    }

    #[test]
    fn actions_use_real_host_source_note_and_collection_handlers_with_undo() {
        let root = tempfile::tempdir().unwrap();
        let host = crate::backend::Host::new(root.path().to_path_buf()).unwrap();
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .build()
            .unwrap();
        let legacy = |command: &str, args: Value| {
            value(
                runtime
                    .block_on(host.dispatch(command, &args, &[], &http::HeaderMap::new()))
                    .unwrap(),
            )
        };
        let run = |action: &str, mut params: Value| {
            params["workspaceId"] = json!("one");
            let mut request = envelope(action, params);
            let name = normalize(&mut request, &[]).unwrap();
            let result = runtime.block_on(host.dispatch(
                &request.command,
                &request.args,
                &[],
                &http::HeaderMap::new(),
            ));
            let reply = value(finish(name.as_deref(), result).unwrap());
            assert_eq!(reply["ok"], true, "{reply}");
            reply["result"].clone()
        };
        let source = legacy(
            "store_create",
            json!({"source":{"kind":"webpage","title":"Original","indexStatus":"ready"}}),
        );
        let id = source["id"].as_str().unwrap();
        assert_eq!(
            run("library.source.get", json!({"id":id})),
            legacy("store_source", json!({"id":id}))
        );
        assert_eq!(
            run("library.summary", json!({})),
            legacy("store_summary", json!({}))
        );
        let changed = run(
            "library.source.update",
            json!({"id":id,"patch":{"title":"Edited"},"byHand":true}),
        );
        assert_eq!(changed["title"], "Edited");
        legacy("store_undo", json!({}));
        assert_eq!(
            legacy("store_source", json!({"id":id}))["title"],
            "Original"
        );
        run("library.source.trash", json!({"ids":[id]}));
        assert!(legacy("store_source", json!({"id":id}))["trashedAt"].is_number());
        run("library.source.trash", json!({"ids":[id],"trashed":false}));
        assert!(legacy("store_source", json!({"id":id}))["trashedAt"].is_null());
        let parent = run("library.collection.create", json!({"name":"Parent"}));
        let child = run(
            "library.collection.create",
            json!({"name":"Child","parentId":parent["id"]}),
        );
        run(
            "library.collection.update",
            json!({"id":child["id"],"parentId":null}),
        );
        let collections = run("library.collection.list", json!({}));
        assert!(
            collections
                .as_array()
                .unwrap()
                .iter()
                .find(|c| c["id"] == child["id"])
                .unwrap()["parentId"]
                .is_null()
        );
        legacy("store_undo", json!({}));
        let collections = run("library.collection.list", json!({}));
        assert_eq!(
            collections
                .as_array()
                .unwrap()
                .iter()
                .find(|c| c["id"] == child["id"])
                .unwrap()["parentId"],
            parent["id"]
        );
        let body = "# A note\n\nTwo  spaces, é and 🦀\n";
        let note = run(
            "library.note.save",
            json!({"sourceId":id,"title":"Note","body":body}),
        );
        assert_eq!(note["body"], body);
        assert_eq!(
            run("library.note.get", json!({"id":note["id"]})),
            legacy("store_note", json!({"id":note["id"]}))
        );
        let meta = run(
            "library.note.metadata",
            json!({"id":note["id"],"patch":{"appearance":{"icon":"🌱"}}}),
        );
        assert_eq!(meta["body"], body);
        run("library.note.delete", json!({"id":note["id"]}));
        assert!(run("library.note.get", json!({"id":note["id"]})).is_null());
        legacy("store_undo", json!({}));
        assert_eq!(
            run("library.note.get", json!({"id":note["id"]}))["body"],
            body
        );
    }

    fn with_action_host(
        test: impl FnOnce(&dyn Fn(&str, Value) -> Value, &dyn Fn(&str, Value) -> Value),
    ) {
        let root = tempfile::tempdir().unwrap();
        let host = crate::backend::Host::new(root.path().to_path_buf()).unwrap();
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .build()
            .unwrap();
        let legacy = |command: &str, args: Value| {
            value(
                runtime
                    .block_on(host.dispatch(command, &args, &[], &http::HeaderMap::new()))
                    .unwrap(),
            )
        };
        let run = |action: &str, mut params: Value| {
            params["workspaceId"] = json!("one");
            let mut request = envelope(action, params);
            let name = normalize(&mut request, &[]).unwrap();
            let result = runtime.block_on(host.dispatch(
                &request.command,
                &request.args,
                &[],
                &http::HeaderMap::new(),
            ));
            let reply = value(finish(name.as_deref(), result).unwrap());
            assert_eq!(reply["ok"], true, "{reply}");
            reply["result"].clone()
        };
        test(&legacy, &run);
    }

    #[test]
    fn actions_query_real_sources_facets_and_indexed_notes_with_legacy_parity() {
        with_action_host(|legacy, run| {
            let source = run(
                "library.source.create",
                json!({"source":{"kind":"reference","title":"Sleep evidence","year":2024,"tags":["reading"],"indexStatus":"metadata","properties":{"Rating":3}}}),
            );
            let id = source["id"].as_str().unwrap();
            run(
                "library.source.create",
                json!({"source":{"kind":"reference","title":"Other evidence","year":2023,"indexStatus":"metadata"}}),
            );
            for args in [
                json!({"sort":"title","descending":false,"limit":1,"offset":0}),
                json!({"ids":[id],"limit":0}),
                json!({"tag":"reading","tagExact":true}),
                json!({"filters":[{"field":"year","value":"2024","op":"is"}],"sorts":[{"field":"title","descending":false}]}),
            ] {
                assert_eq!(
                    run("library.source.list", args.clone()),
                    legacy("store_sources", args.clone())
                );
                assert_eq!(
                    run("library.facets", args.clone()),
                    legacy("store_facets", args)
                );
            }
            let note = run(
                "library.note.save",
                json!({"title":"Index probe","body":"melatoninprobe supports memory"}),
            );
            let args = json!({"text":"melatoninprobe","mode":"keyword","passagesPerSource":2});
            let result = run("library.source.search", args.clone());
            assert_eq!(result, legacy("store_search", args));
            assert!(
                result["notes"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|n| n["noteId"] == note["id"]),
                "{result}"
            );
            assert_eq!(
                legacy("store_source", json!({"id":id}))["properties"]["Rating"],
                3
            );
        });
    }

    #[test]
    fn actions_control_real_history_persisted_state_and_indexing_without_changing_legacy_paths() {
        with_action_host(|legacy, run| {
            let source = run(
                "library.source.create",
                json!({"source":{"kind":"reference","title":"Before","indexStatus":"metadata"}}),
            );
            let id = source["id"].as_str().unwrap();
            run(
                "library.source.update",
                json!({"id":id,"patch":{"title":"After"},"byHand":true}),
            );
            assert_eq!(
                run("library.history.list", json!({"limit":1})),
                legacy("store_journal", json!({"limit":1}))
            );
            let undone = run("library.history.undo", json!({}));
            assert!(undone["entry"].is_object());
            assert_eq!(
                run("library.source.get", json!({"id":id}))["title"],
                "Before"
            );
            let redone = run("library.history.redo", json!({}));
            assert!(redone["entry"].is_object());
            assert_eq!(
                run("library.source.get", json!({"id":id}))["title"],
                "After"
            );
            assert_eq!(
                run("library.ui.get", json!({"key":"sidebar.workspace"})),
                Value::Null
            );
            for v in [json!(false), Value::Null, json!(["note:a", "source:b"])] {
                assert_eq!(
                    run(
                        "library.ui.set",
                        json!({"key":"sidebar.workspace","value":v})
                    ),
                    true
                );
                assert_eq!(run("library.ui.get", json!({"key":"sidebar.workspace"})), v);
            }
            assert_eq!(
                run("library.index.control", json!({"action":"pause"})),
                true
            );
            assert_eq!(
                run(
                    "library.index.prioritize",
                    json!({"ids":[id],"reason":"selected"})
                ),
                true
            );
            assert_eq!(
                run(
                    "library.index.control",
                    json!({"action":"reindex","ids":[id]})
                ),
                true
            );
            assert_eq!(
                run("library.source.get", json!({"id":id}))["indexStatus"],
                "pending"
            );
            assert!(run("library.index.control", json!({"action":"retry_failed"})).is_number());
            assert!(run("library.index.status", json!({}))["counts"].is_object());
            assert_eq!(
                run("library.index.control", json!({"action":"resume"})),
                true
            );
        });
    }
}
