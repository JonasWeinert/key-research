//! Action transport adapter. Normalize once, then use the unmodified existing dispatch,
//! priority, cancellation, generation and source-change event paths.
use crate::ipc::{Envelope, Output};
use key_actions::{ActionError, ErrorCode};
use serde::Deserialize;
use serde_json::{Value, json};

#[cfg(test)]
#[path = "actions/main_workspace_tests.rs"]
mod main_workspace_tests;
#[cfg(test)]
#[path = "actions/property_fill_tests.rs"]
mod property_fill_tests;
#[cfg(test)]
#[path = "actions/database_tests.rs"]
mod database_tests;
// Item 13: files, terminal, media, import and citations.
#[cfg(test)]
#[path = "actions/files_tests.rs"]
mod files_tests;
// K2: plugin data, run as a stamped plugin caller.
#[cfg(test)]
#[path = "actions/plugin_data_tests.rs"]
mod plugin_data_tests;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    action: String,
    params: Value,
    /// The plugin the call runs as, stamped by main or the kernel from the caller's identity
    /// (plugins.md §2.4 change 4), never by a client: actions that run as a plugin need it.
    #[serde(default, rename = "$plugin")]
    plugin: Option<String>,
}

/// Pure discovery/preparation for main-owned actions. In particular, this endpoint
/// cannot normalize a registry mutation into a desktop command and bypass its hooks.
pub fn main_request(envelope: &Envelope, binary: &[u8]) -> Option<Output> {
    match envelope.command.as_str() {
        "actions_main_list" => Some(Output::Json(
            serde_json::to_value(key_actions::main_catalogue()).unwrap(),
        )),
        "actions_main_prepare" => {
            let name = envelope
                .args
                .get("action")
                .and_then(Value::as_str)
                .unwrap_or("actions.main.prepare");
            let result = if !binary.is_empty() {
                Err(ActionError::new(
                    name,
                    ErrorCode::InvalidParams,
                    "Main actions take JSON parameters, not binary input",
                ))
            } else {
                serde_json::from_value::<Request>(envelope.args.clone())
                    .map_err(|error| {
                        ActionError::new(name, ErrorCode::InvalidParams, error.to_string())
                    })
                    .and_then(|request| key_actions::prepare_main(&request.action, request.params))
            };
            Some(match result {
                Ok(call) => Output::Json(json!({"ok":true,"result":call})),
                Err(error) => failure(error),
            })
        }
        _ => None,
    }
}

/// Parameters too large for the 1 MiB control frame (a large text save) arrive as JSON in
/// the binary frame, with `{action}` alone in the envelope. They become ordinary JSON
/// parameters before normalization, so no prepared command sees the binary frame.
pub fn binary_params(envelope: &mut Envelope, binary: &mut Vec<u8>) {
    if envelope.command != "actions_run" || binary.is_empty() || envelope.args.get("params").is_some() {
        return;
    }
    if let (Ok(params), Some(args)) = (serde_json::from_slice::<Value>(binary), envelope.args.as_object_mut()) {
        args.insert("params".into(), params);
        binary.clear();
    }
}

/// The desktop catalogue: key-actions' specs and the plugin packages' (their manifests').
pub fn catalogue(plugins: &key_plugin::Plugins) -> key_actions::Catalogue {
    let mut catalogue = key_actions::desktop_catalogue();
    catalogue.actions.extend(plugins.specs().into_iter().filter_map(|spec| serde_json::from_value(spec).ok()));
    catalogue
}

pub fn normalize(envelope: &mut Envelope, binary: &[u8], plugins: &key_plugin::Plugins) -> Result<Option<String>, ActionError> {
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
    let caller = request
        .plugin
        .map(key_actions::plugin_data::PluginCaller::new)
        .transpose()
        .map_err(|message| ActionError::new(name, ErrorCode::InvalidParams, message))?;
    // A plugin package's action (its manifest's spec, its own host command).
    match plugins.prepare(&request.action, request.params.clone()) {
        Some(Ok(call)) => {
            envelope.command = call.command.into();
            envelope.args = call.args;
            return Ok(Some(request.action));
        }
        Some(Err(key_plugin::PrepareError::Invalid(message))) => return Err(ActionError::new(name, ErrorCode::InvalidParams, message)),
        None => {}
    }
    let call = key_actions::prepare_as(&request.action, request.params, caller.as_ref())?;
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

/// Main needs the actual normalized command for its existing UI notifications. This
/// metadata stays in the internal host envelope; public action calls expose only result.
pub fn finish_with_dispatch(
    action: Option<&str>,
    command: &str,
    args: &Value,
    result: Result<Output, String>,
) -> Result<Output, String> {
    let output = finish(action, result)?;
    Ok(match output {
        Output::Json(mut reply) if action.is_some() && reply["ok"] == true => {
            reply["dispatch"] = json!({"command":command,"args":args});
            Output::Json(reply)
        }
        other => other,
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
            json!({"workspaceId":"one","ids":["s"],"edit":{"patch":{"title":"New"},"byHand":true}}),
        );
        request
            .headers
            .insert("x-key-supersede".into(), "edit".into());
        assert_eq!(
            normalize(&mut request, &[], &key_plugin::Plugins::none()).unwrap().as_deref(),
            Some("library.source.update")
        );
        assert_eq!(request.command, "store_edit");
        assert_eq!(request.id, 7);
        assert_eq!(request.headers["x-key-supersede"], "edit");
        assert_eq!(request.args["ids"], json!(["s"]));
        assert_eq!(
            request.args["edit"],
            json!({"patch":{"title":"New"},"byHand":true})
        );
        assert_eq!(
            crate::priority::class_of(&request.command),
            crate::priority::Class::Interactive
        );
        assert!(crate::priority::changes_sources(&request.command));
        assert!(normalize(&mut request, &[], &key_plugin::Plugins::none()).unwrap().is_none());
    }
    #[test]
    fn actions_report_structured_validation_and_execution_errors_without_changing_legacy_results() {
        let mut request = envelope(
            "library.source.update",
            json!({"workspaceId":"all","ids":["s"],"edit":{"patch":{}}}),
        );
        assert_eq!(
            normalize(&mut request, &[], &key_plugin::Plugins::none()).unwrap_err().code,
            ErrorCode::InvalidParams
        );
        assert_eq!(request.command, "actions_run");
        assert_eq!(
            normalize(&mut envelope("missing.action", json!({})), &[], &key_plugin::Plugins::none())
                .unwrap_err()
                .code,
            ErrorCode::UnknownAction
        );
        assert_eq!(
            normalize(
                &mut envelope("library.summary.get", json!({"workspaceId":"one"})),
                &[1],
                &key_plugin::Plugins::none()
            )
            .unwrap_err()
            .code,
            ErrorCode::InvalidParams
        );
        let failed = value(finish(Some("note.save"), Err("Disk failure".into())).unwrap());
        assert_eq!(
            failed,
            json!({"ok":false,"error":{"action":"note.save","code":"execution_failed","message":"Disk failure"}})
        );
        assert_eq!(
            value(finish(None, Ok(Output::Json(json!(null)))).unwrap()),
            Value::Null
        );
        assert_eq!(
            value(finish(Some("note.get"), Ok(Output::Json(json!(null)))).unwrap()),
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
            let name = normalize(&mut request, &[], &key_plugin::Plugins::none()).unwrap();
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
            run("library.summary.get", json!({})),
            legacy("store_summary", json!({}))
        );
        let changed = run(
            "library.source.update",
            json!({"ids":[id],"edit":{"patch":{"title":"Edited"},"byHand":true}}),
        );
        assert_eq!(changed["affected"], 1);
        assert_eq!(run("library.source.get", json!({"id":id}))["title"], "Edited");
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
            "note.save",
            json!({"sourceId":id,"title":"Note","body":body}),
        );
        assert_eq!(note["body"], body);
        assert_eq!(
            run("note.get", json!({"id":note["id"]})),
            legacy("store_note", json!({"id":note["id"]}))
        );
        let meta = run(
            "note.metadata",
            json!({"id":note["id"],"patch":{"appearance":{"icon":"🌱"}}}),
        );
        assert_eq!(meta["body"], body);
        run("note.delete", json!({"id":note["id"]}));
        assert!(run("note.get", json!({"id":note["id"]})).is_null());
        legacy("store_undo", json!({}));
        assert_eq!(
            run("note.get", json!({"id":note["id"]}))["body"],
            body
        );
    }

    fn with_action_host(
        test: impl FnOnce(&dyn Fn(&str, Value) -> Value, &dyn Fn(&str, Value) -> Value),
    ) {
        with_workspace_action_host(false, |_, legacy, reply| {
            let run = |action: &str, params: Value| {
                let result = reply(action, params);
                assert_eq!(result["ok"], true, "{result}");
                result["result"].clone()
            };
            test(legacy, &run);
        });
    }

    // Project folders must live in a real initialized workspace, with its library in .key.
    // The run closure returns the public reply so tests can inspect execution failures too.
    pub(super) fn with_workspace_action_host(
        initialized: bool,
        test: impl FnOnce(
            &std::path::Path,
            &dyn Fn(&str, Value) -> Value,
            &dyn Fn(&str, Value) -> Value,
        ),
    ) {
        let root = tempfile::tempdir().unwrap();
        let host_root = if initialized {
            root.path().join(".key")
        } else {
            root.path().to_path_buf()
        };
        let host = crate::backend::Host::new(host_root).unwrap();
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
        if initialized {
            legacy(
                "workspace_initialize",
                json!({"name":"Action workspace","workspaceRoot":root.path()}),
            );
        }
        let reply = |action: &str, mut params: Value| {
            params["workspaceId"] = json!("one");
            let mut request = envelope(action, params);
            let name = normalize(&mut request, &[], &key_plugin::Plugins::none()).unwrap();
            let result = runtime.block_on(host.dispatch(
                &request.command,
                &request.args,
                &[],
                &http::HeaderMap::new(),
            ));
            value(finish(name.as_deref(), result).unwrap())
        };
        test(root.path(), &legacy, &reply);
    }

    #[test]
    fn actions_projects_keep_folders_order_validation_and_idempotent_membership() {
        with_workspace_action_host(true, |root, legacy, reply| {
            let run = |name: &str, args: Value| {
                let result = reply(name, args);
                assert_eq!(result["ok"], true, "{result}");
                result["result"].clone()
            };
            assert_eq!(
                run("library.project.list", json!({})),
                legacy("workspace_projects", json!({}))
            );
            for name in ["", "  ", &"x".repeat(257)] {
                let error = reply("library.project.create", json!({"name":name}));
                assert_eq!(error["ok"], false);
                assert_eq!(error["error"]["code"], "execution_failed");
                assert!(
                    error["error"]["message"]
                        .as_str()
                        .unwrap()
                        .contains("Name must contain")
                );
            }
            assert_eq!(run("library.project.list", json!({})), json!([]));
            let zulu = run(
                "library.project.create",
                json!({"name":"  Zulu Research  "}),
            );
            let alpha = run("library.project.create", json!({"name":"Alpha"}));
            assert_eq!(zulu["name"], "Zulu Research");
            let folder = std::path::Path::new(zulu["folder"].as_str().unwrap());
            assert!(folder.is_dir());
            assert_eq!(
                folder.parent().unwrap().canonicalize().unwrap(),
                root.canonicalize().unwrap()
            );
            assert!(
                folder
                    .file_name()
                    .unwrap()
                    .to_str()
                    .unwrap()
                    .starts_with("Zulu-Research-")
            );
            let projects = run("library.project.list", json!({}));
            assert_eq!(projects, legacy("workspace_projects", json!({})));
            assert_eq!(projects[0], alpha);
            assert_eq!(projects[1], zulu);
            let record = legacy(
                "workspace_save_record",
                json!({"kind":"page","title":"Project proof","properties":{},"body":""}),
            );
            let args = json!({"projectId":zulu["id"],"recordId":record["id"],"present":true});
            assert_eq!(
                run("library.project.setMembership", args.clone()),
                Value::Null
            );
            run("library.project.setMembership", args);
            assert_eq!(
                legacy("workspace_records", json!({"projectId":zulu["id"]})),
                json!([record.clone()])
            );
            assert_eq!(
                legacy("workspace_records", json!({"projectId":alpha["id"]})),
                json!([])
            );
            for _ in 0..2 {
                run(
                    "library.project.setMembership",
                    json!({"projectId":zulu["id"],"recordId":record["id"],"present":false}),
                );
            }
            assert_eq!(
                legacy("workspace_records", json!({"projectId":zulu["id"]})),
                json!([])
            );
            assert_eq!(
                legacy("workspace_record", json!({"id":record["id"]})),
                record
            );
            assert_eq!(
                reply(
                    "library.project.setMembership",
                    json!({"projectId":"missing","recordId":record["id"],"present":true})
                )["error"]["code"],
                "execution_failed"
            );
            assert!(folder.is_dir());
        });
    }

    #[test]
    fn actions_records_keep_revision_fences_atomic_failures_search_and_project_scopes() {
        with_workspace_action_host(true, |_, legacy, reply| {
            let run = |name: &str, args: Value| {
                let result = reply(name, args);
                assert_eq!(result["ok"], true, "{result}");
                result["result"].clone()
            };
            assert_eq!(
                run("library.record.get", json!({"id":"missing"})),
                Value::Null
            );
            let original = json!({"id":"proof","kind":"page","title":"  Scarlet Heron  ","properties":{"reviewed":false,"future":{"value":null,"order":[3,1,3]}},"body":"# Reading\n\nHidden orchid\n"});
            let record = run("library.record.save", original.clone());
            assert_eq!(record["title"], "Scarlet Heron");
            assert_eq!(record["body"], original["body"]);
            assert_eq!(record["properties"], original["properties"]);
            assert_eq!(record["revision"], 1);
            assert_eq!(record, legacy("workspace_record", json!({"id":"proof"})));
            for kind in ["note", "document", "database", "file"] {
                let other = run(
                    "library.record.save",
                    json!({"kind":kind,"title":format!("Other {kind}"),"properties":{},"body":"","expectedRevision":null}),
                );
                assert_eq!(other["kind"], kind);
            }
            for args in [
                json!({}),
                json!({"projectId":null,"query":null,"limit":null,"offset":null}),
                json!({"query":"hidden orchid"}),
                json!({"query":"  "}),
                json!({"query":"%_"}),
                json!({"query":"\"quoted\""}),
                json!({"limit":0}),
                json!({"limit":501,"offset":2}),
            ] {
                assert_eq!(
                    run("library.record.list", args.clone()),
                    legacy("workspace_records", args)
                );
            }
            assert_eq!(
                run("library.record.list", json!({"query":"hidden orchid"})),
                json!([record.clone()])
            );
            let project = run("library.project.create", json!({"name":"Record proof"}));
            run(
                "library.project.setMembership",
                json!({"projectId":project["id"],"recordId":"proof","present":true}),
            );
            assert_eq!(
                run("library.record.list", json!({"projectId":project["id"]})),
                json!([record.clone()])
            );
            assert_eq!(
                run("library.record.list", json!({"projectId":"missing"})),
                json!([])
            );
            let mut edit = original.clone();
            edit["title"] = json!("Golden Heron");
            edit["body"] = json!("New synapse");
            edit["expectedRevision"] = record["revision"].clone();
            let saved = run("library.record.save", edit.clone());
            assert_eq!(saved["revision"], 2);
            assert_eq!(saved["body"], "New synapse");
            assert_eq!(
                run("library.record.list", json!({"query":"hidden orchid"})),
                json!([])
            );
            assert_eq!(
                run("library.record.list", json!({"query":"New synapse"})),
                json!([saved.clone()])
            );
            let mut wrong_kind = edit.clone();
            wrong_kind["expectedRevision"] = saved["revision"].clone();
            wrong_kind["kind"] = json!("note");
            let mut blank_title = edit.clone();
            blank_title["expectedRevision"] = saved["revision"].clone();
            blank_title["title"] = json!("  ");
            let mut missing = edit.clone();
            missing["id"] = json!("missing");
            let mut oversized = edit.clone();
            oversized["expectedRevision"] = saved["revision"].clone();
            oversized["properties"] = json!({"large":"x".repeat(65536)});
            let mut body_too_large = edit.clone();
            body_too_large["expectedRevision"] = saved["revision"].clone();
            body_too_large["body"] = json!("x".repeat(1024 * 1024 + 1));
            for (args, message) in [
                (original, "Record changed"),
                (edit, "Record changed"),
                (wrong_kind, "Record kind cannot be changed"),
                (blank_title, "Name must contain"),
                (missing, "Record no longer exists"),
                (oversized, "Record requires object properties"),
                (body_too_large, "Record requires object properties"),
            ] {
                let failure = reply("library.record.save", args);
                assert_eq!(failure["ok"], false);
                assert_eq!(failure["error"]["code"], "execution_failed");
                assert!(
                    failure["error"]["message"]
                        .as_str()
                        .unwrap()
                        .contains(message),
                    "{failure}"
                );
                assert_eq!(run("library.record.get", json!({"id":"proof"})), saved);
            }
            for kind in ["source", "future-kind"] {
                assert_eq!(
                    reply(
                        "library.record.save",
                        json!({"kind":kind,"title":"Rejected","properties":{},"body":""})
                    )["error"]["code"],
                    "execution_failed"
                );
            }
            assert_eq!(
                run("library.record.list", json!({"query":"Rejected"})),
                json!([])
            );
            assert_eq!(
                run("library.record.list", json!({"projectId":project["id"]})),
                json!([saved.clone()])
            );
            assert_eq!(legacy("workspace_record", json!({"id":"proof"})), saved);
        });
    }

    #[test]
    fn actions_analysis_keep_layout_options_outdated_filters_and_reanalysis_cleanup() {
        with_workspace_action_host(true, |root, legacy, reply| {
            let run = |name: &str, args: Value| {
                let result = reply(name, args);
                assert_eq!(result["ok"], true, "{result}");
                result["result"].clone()
            };
            // No PDF, model or provider is run: the indexer remains paused throughout.
            run("search.index.control", json!({"action":"pause"}));
            let store = key_store::Store::open(root.join(".key")).unwrap();
            let create = |id: &str, kind: &str, file: bool, engine: &str| {
                let mut input = json!({"id":id,"kind":kind,"title":"A","indexStatus":"ready"});
                if file {
                    input["filePath"] = json!(root.join(format!("missing-{id}.pdf")));
                }
                let source = store
                    .insert_source(serde_json::from_value(input).unwrap())
                    .unwrap();
                store
                    .set_analysis(&source.id, engine, Some("# Stored\n\nExact text\n"), false)
                    .unwrap();
                source.id
            };
            let old = create("old", "pdf", true, "layout");
            let current = create("current", "pdf", true, "layout-onnx");
            let no_file = create("no-file", "pdf", false, "layout");
            let web = create("web", "web", true, "layout");
            let trashed = create("trashed", "pdf", true, "layout");
            run("library.source.trash", json!({"ids":[trashed]}));
            assert_eq!(
                run("search.analysis.options", json!({"layoutModel":true})),
                json!({"layoutModel":true,"outdated":1})
            );
            assert_eq!(
                run("search.analysis.options", json!({"layoutModel":false})),
                json!({"layoutModel":false,"outdated":1})
            );
            for args in [
                json!({}),
                json!({"layoutModel":null,"reanalyzeOutdated":null}),
                json!({"reanalyzeOutdated":false}),
            ] {
                assert_eq!(
                    run("search.analysis.options", args.clone()),
                    legacy("store_analysis_options", args)
                );
                assert_eq!(store.source(&old).unwrap().unwrap().index_status, "ready");
                assert_eq!(
                    store.source(&current).unwrap().unwrap().index_status,
                    "ready"
                );
            }
            let before = store.analysis(&old).unwrap().unwrap().analyzed_at;
            assert_eq!(
                run(
                    "search.analysis.options",
                    json!({"layoutModel":true,"reanalyzeOutdated":true})
                ),
                json!({"layoutModel":true,"outdated":1})
            );
            assert_eq!(store.source(&old).unwrap().unwrap().index_status, "pending");
            for id in [&current, &no_file, &web, &trashed] {
                assert_eq!(store.source(id).unwrap().unwrap().index_status, "ready");
            }
            assert_eq!(
                store.analysis(&old).unwrap().unwrap().analyzed_at,
                before,
                "bulk queue retains the old analysis until indexing replaces it"
            );
            store
                .replace_references(
                    &current,
                    &[key_store::ReferenceInput {
                        number: Some(1),
                        text: "Fixture reference".into(),
                        ..Default::default()
                    }],
                )
                .unwrap();
            store
                .replace_citations(
                    &current,
                    1,
                    false,
                    None,
                    &[key_store::CitationInput {
                        page: 0,
                        start: 0,
                        end: 3,
                        rect: [0, 0, 100, 20],
                        text: "[1]".into(),
                        numbers: vec![1],
                    }],
                )
                .unwrap();
            let args = json!({"id":current});
            let report = run("search.analysis.get", args.clone());
            assert_eq!(report, legacy("store_analysis", args.clone()));
            assert_eq!(report["analysis"]["engine"], "layout-onnx");
            assert_eq!(report["references"].as_array().unwrap().len(), 1);
            assert_eq!(report["citations"].as_array().unwrap().len(), 1);
            assert_eq!(
                run("search.analysis.markdown", args.clone()),
                json!("# Stored\n\nExact text\n")
            );
            assert_eq!(
                run("search.analysis.markdown", args.clone()),
                legacy("store_markdown", args.clone())
            );
            assert_eq!(run("search.analysis.rerun", args.clone()), json!(true));
            assert!(store.analysis(&current).unwrap().is_none());
            assert!(store.references(&current).unwrap().is_empty());
            assert!(store.citations(&current).unwrap().is_empty());
            assert_eq!(
                store.source(&current).unwrap().unwrap().index_status,
                "pending"
            );
            assert_eq!(run("search.analysis.markdown", args.clone()), Value::Null);
            assert_eq!(
                run("search.analysis.get", args.clone()),
                legacy("store_analysis", args)
            );
            assert_eq!(
                run("search.analysis.rerun", json!({"id":"missing"})),
                legacy("store_reanalyze", json!({"id":"missing"}))
            );
            assert_eq!(
                run("library.source.get", json!({"id":"missing"})),
                Value::Null
            );
            assert_eq!(
                run("search.analysis.markdown", json!({"id":"missing"})),
                Value::Null
            );
            let missing = run("search.analysis.get", json!({"id":"missing"}));
            assert!(missing["analysis"].is_null());
            assert!(missing["indexStatus"].is_null());
            assert_eq!(missing["references"], json!([]));
            assert_eq!(missing["citations"], json!([]));
            assert!(store.analysis(&web).unwrap().is_some());
        });
    }

    #[test]
    fn actions_settings_keep_legacy_migration_inheritance_resets_and_failed_update_atomicity() {
        with_workspace_action_host(true, |root, legacy, reply| {
            let run = |name: &str, args: Value| {
                let result = reply(name, args);
                assert_eq!(result["ok"], true, "{result}");
                result["result"].clone()
            };
            let store = key_store::Store::open(root.join(".key")).unwrap();
            assert!(store.meta("settings.workspace").unwrap().is_none());
            let initial = run("workspace.settings.get", json!({}));
            let migrated = store.meta("settings.workspace").unwrap().unwrap();
            assert!(initial["own"]["findPdfOnAdd"].is_boolean());
            assert!(initial["own"]["addFromSource"].is_string());
            assert_eq!(initial, legacy("store_workspace_settings", json!({})));
            assert_eq!(store.meta("settings.workspace").unwrap().unwrap(), migrated);
            let changed = run(
                "workspace.settings.update",
                json!({"patch":{"citationStyle":"  apa  ","citationLocale":" en-GB ","lookups":false,"findPdfOnAdd":true,"addFromSource":"origin","battery":"never"}}),
            );
            assert_eq!(changed["own"]["citationStyle"], "apa");
            assert_eq!(changed["effective"]["citationLocale"], "en-GB");
            assert_eq!(changed["effective"]["lookups"], false);
            assert_eq!(changed["effective"]["findPdfOnAdd"], true);
            assert_eq!(changed["effective"]["addFromSource"], "origin");
            assert_eq!(changed["effective"]["battery"], "never");
            for patch in [
                json!({"citationLocale":"fr-FR"}),
                json!({}),
                json!({"citationStyle":null,"citationLocale":null,"lookups":null,"findPdfOnAdd":false,"addFromSource":"library","battery":"low"}),
                json!({"citationStyle":"","citationLocale":" ","lookups":false,"addFromSource":"","battery":""}),
                json!({"citationStyle":false,"citationLocale":[],"lookups":"false","findPdfOnAdd":{},"addFromSource":7,"battery":false}),
            ] {
                let args = json!({"patch":patch});
                let result = run("workspace.settings.update", args.clone());
                assert_eq!(result, legacy("store_workspace_settings", args));
                assert_eq!(result, run("workspace.settings.get", json!({})));
            }
            let inherited = run("workspace.settings.get", json!({}));
            for field in ["citationStyle", "citationLocale", "lookups"] {
                assert_eq!(inherited["own"][field], Value::Null);
                assert_eq!(inherited["effective"][field], inherited["app"][field]);
            }
            assert_eq!(inherited["effective"]["findPdfOnAdd"], false);
            assert_eq!(inherited["effective"]["addFromSource"], "ask");
            assert_eq!(inherited["effective"]["battery"], "low");
            let before = store.meta("settings.workspace").unwrap().unwrap();
            for patch in [
                json!({"citationStyle":"bad/path"}),
                json!({"citationLocale":"bad_locale"}),
                json!({"addFromSource":"elsewhere","lookups":true}),
                json!({"battery":"invalid","citationStyle":"apa"}),
            ] {
                let result = reply("workspace.settings.update", json!({"patch":patch}));
                assert_eq!(result["ok"], false);
                assert_eq!(result["error"]["code"], "execution_failed");
                assert_eq!(store.meta("settings.workspace").unwrap().unwrap(), before);
                assert_eq!(run("workspace.settings.get", json!({})), inherited);
            }
            let reopened = key_store::Store::open(root.join(".key")).unwrap();
            assert_eq!(
                reopened.meta("settings.workspace").unwrap().unwrap(),
                before
            );
        });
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
                    run("library.source.facets", args.clone()),
                    legacy("store_facets", args)
                );
            }
            let note = run(
                "note.save",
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
                json!({"ids":[id],"edit":{"patch":{"title":"After"},"byHand":true}}),
            );
            assert_eq!(
                run("history.list", json!({"limit":1})),
                legacy("store_journal", json!({"limit":1}))
            );
            let undone = run("history.undo", json!({}));
            assert!(undone["entry"].is_object());
            assert_eq!(
                run("library.source.get", json!({"id":id}))["title"],
                "Before"
            );
            let redone = run("history.redo", json!({}));
            assert!(redone["entry"].is_object());
            assert_eq!(
                run("library.source.get", json!({"id":id}))["title"],
                "After"
            );
            assert_eq!(
                run("workspace.uiState.get", json!({"key":"sidebar.workspace"})),
                Value::Null
            );
            for v in [json!(false), Value::Null, json!(["note:a", "source:b"])] {
                assert_eq!(
                    run(
                        "workspace.uiState.set",
                        json!({"key":"sidebar.workspace","value":v})
                    ),
                    true
                );
                assert_eq!(run("workspace.uiState.get", json!({"key":"sidebar.workspace"})), v);
            }
            // Pause is not a barrier for a worker already past its pause check. A trashed
            // source is excluded by both index queues, so the exact queued-state assertion
            // below inspects this handler's write without racing background processing.
            run("library.source.trash", json!({"ids":[id],"trashed":true}));
            assert_eq!(
                run("search.index.control", json!({"action":"pause"})),
                true
            );
            assert_eq!(
                run(
                    "search.index.prioritize",
                    json!({"ids":[id],"reason":"selected"})
                ),
                true
            );
            assert_eq!(
                run(
                    "search.index.control",
                    json!({"action":"reindex","ids":[id]})
                ),
                true
            );
            assert_eq!(
                run("library.source.get", json!({"id":id}))["indexStatus"],
                "pending"
            );
            assert!(run("search.index.control", json!({"action":"retry_failed"})).is_number());
            assert!(run("search.index.status", json!({}))["counts"].is_object());
            assert_eq!(
                run("search.index.control", json!({"action":"resume"})),
                true
            );
        });
    }

    #[test]
    fn actions_hygiene_preserves_real_batch_origins_merge_aliases_notes_undo_and_notices() {
        with_action_host(|legacy, run| {
            let a = run(
                "library.source.create",
                json!({"source":{"kind":"reference","title":"One work","doi":"10.1234/same","tags":["first"],"indexStatus":"metadata"}}),
            );
            let b = run(
                "library.source.create",
                json!({"source":{"kind":"reference","title":"One work","doi":"10.1234/same","tags":["second"],"indexStatus":"metadata"}}),
            );
            let (aid, bid) = (a["id"].as_str().unwrap(), b["id"].as_str().unwrap());
            let ids = json!([aid, bid]);
            let report = run("library.duplicate.list", json!({"withSources":false}));
            assert_eq!(
                report,
                legacy("store_duplicates", json!({"withSources":false}))
            );
            assert_eq!(report["exactGroups"], 1);
            assert!(run("library.duplicate.summary", json!({}))["count"].is_number());
            run(
                "library.source.edit",
                json!({"ids":ids,"edit":{"patch":{"year":2026,"volume":null},"tagsAdd":["batch"]},"label":"Batch proof"}),
            );
            let edited = run("library.source.get", json!({"id":aid}));
            assert_eq!(edited["year"], 2026);
            assert!(
                edited["editedFields"]
                    .as_array()
                    .unwrap()
                    .contains(&json!("year"))
            );
            let step = run("history.undo", json!({}));
            assert_eq!(step["entry"]["label"], "Batch proof");
            assert!(run("library.source.get", json!({"id":aid}))["year"].is_null());
            run("library.version.link", json!({"ids":ids}));
            assert_eq!(
                run("library.version.list", json!({"id":aid})),
                legacy("store_versions", json!({"id":aid}))
            );
            assert_eq!(
                run("library.version.list", json!({"id":aid}))[0]["id"],
                bid
            );
            run("library.version.link", json!({"ids":ids,"linked":false}));
            assert!(
                run("library.version.list", json!({"id":aid}))
                    .as_array()
                    .unwrap()
                    .is_empty()
            );
            run("library.duplicate.markDistinct", json!({"ids":ids}));
            assert_eq!(run("library.duplicate.list", json!({}))["count"], 0);
            run("history.undo", json!({}));
            let note = run(
                "note.save",
                json!({"sourceId":bid,"body":"merge body é"}),
            );
            let preview = run("library.merge.preview", json!({"ids":ids,"keep":aid}));
            assert_eq!(
                preview,
                legacy("store_merge_preview", json!({"ids":ids,"keep":aid}))
            );
            assert_eq!(preview["notes"], 1);
            let merged = run(
                "library.merge.apply",
                json!({"request":{"keep":aid,"others":[bid],"fields":{"title":"Chosen title"}}}),
            );
            assert!(merged["entry"].is_object());
            assert_eq!(run("library.source.get", json!({"id":bid}))["id"], aid);
            assert_eq!(
                run("note.get", json!({"id":note["id"]}))["sourceId"],
                aid
            );
            assert_eq!(
                run("library.source.get", json!({"id":aid}))["title"],
                "Chosen title"
            );
            run("history.undo", json!({}));
            assert_eq!(run("library.source.get", json!({"id":bid}))["id"], bid);
            assert_eq!(
                run("note.get", json!({"id":note["id"]}))["sourceId"],
                bid
            );
            run(
                "metadata.apply",
                json!({"items":[{"id":aid,"fields":{"year":2025,"abstract":"Chosen update"}}]}),
            );
            assert_eq!(run("library.source.get", json!({"id":aid}))["year"], 2025);
            run("history.undo", json!({}));
            assert!(run("library.source.get", json!({"id":aid}))["year"].is_null());
            // Empty explicit queues exercise network-capable routes without network I/O.
            assert_eq!(
                run("metadata.preview", json!({"ids":[]})),
                json!([])
            );
            assert_eq!(
                run("metadata.retraction.check", json!({"ids":[]})),
                json!({"checked":0,"flagged":0})
            );
            run(
                "library.source.update",
                json!({"ids":[aid],"edit":{"patch":{"retracted":1},"byHand":false}}),
            );
            assert_eq!(
                run("metadata.retraction.list", json!({})),
                legacy("store_retractions", json!({}))
            );
            assert_eq!(run("metadata.retraction.list", json!({}))["flagged"], 1);
            assert_eq!(run("metadata.retraction.dismiss", json!({"ids":[aid]})), 1);
            assert_eq!(run("metadata.retraction.list", json!({}))["flagged"], 0);
            run(
                "metadata.retraction.dismiss",
                json!({"ids":[aid],"dismissed":false}),
            );
            assert_eq!(run("metadata.retraction.list", json!({}))["flagged"], 1);
            assert_eq!(run("metadata.retraction.markSeen", json!({})), true);
            assert_eq!(run("metadata.retraction.list", json!({}))["unseen"], 0);
            assert!(run("library.merge.exact", json!({}))["entry"].is_object());
        });
    }

    #[test]
    fn actions_tags_plan_apply_index_and_undo_use_existing_store_transactions() {
        with_action_host(|legacy, run| {
            let source = run(
                "library.source.create",
                json!({"source":{"kind":"reference","title":"Tag proof","tags":["ml","Read"],"indexStatus":"metadata"}}),
            );
            let id = source["id"].as_str().unwrap();
            assert_eq!(
                run("library.tag.list", json!({})),
                legacy("store_tag_index", json!({}))
            );
            let args = json!({"plan":{"type":"rename","tag":"ml","to":"Machine learning"}});
            let change = run("library.tag.plan", args.clone());
            assert_eq!(change, legacy("store_tag_plan", args));
            assert_eq!(change["items"], 1);
            // Planning is read-only, and two operations become one journal entry.
            assert!(
                run("library.source.get", json!({"id":id}))["tags"]
                    .as_array()
                    .unwrap()
                    .contains(&json!("ml"))
            );
            let applied = run(
                "library.tag.apply",
                json!({"operations":[change["operation"],{"tree":{"Machine learning":{"parent":"Methods"}}}],"label":"Planned tag batch","withIndex":true}),
            );
            assert_eq!(applied["affected"], 1);
            assert_eq!(
                applied["index"]["tree"]["Machine learning"]["parent"],
                "Methods"
            );
            assert!(
                run("library.source.get", json!({"id":id}))["tags"]
                    .as_array()
                    .unwrap()
                    .contains(&json!("Machine learning"))
            );
            let undone = run("history.undo", json!({}));
            assert_eq!(undone["entry"]["label"], "Planned tag batch");
            assert!(
                run("library.source.get", json!({"id":id}))["tags"]
                    .as_array()
                    .unwrap()
                    .contains(&json!("ml"))
            );
            assert!(
                run("library.tag.list", json!({}))["tree"]
                    .get("Machine learning")
                    .is_none()
            );
            let suggestions = json!({"dismissed":[],"maxThemes":0});
            assert_eq!(
                run("library.tag.suggest", suggestions.clone()),
                legacy("store_tag_suggestions", suggestions)
            );
            assert_eq!(
                run("library.tag.previewConversion", json!({"tags":["Read"]})),
                legacy("store_tag_convert_defaults", json!({"tags":["Read"]}))
            );
            let change = run(
                "library.tag.plan",
                json!({"plan":{"type":"property","name":"Reviewed","propertyType":"boolean","values":[["Read",false]],"removeTags":true}}),
            );
            // Existing boolean plans turn presence of a tag into true, regardless of
            // its supplied value. The action must retain that planner behavior.
            assert_eq!(change["operation"]["property"]["values"][0][1], true);
            let legacy_plan = json!({"plan":{"type":"property","name":"Legacy","propertyType":"text","values":[["Read","Reviewed"]],"removeTags":false}});
            let legacy_change = run("library.tag.plan", legacy_plan.clone());
            assert_eq!(legacy_change, legacy("store_tag_plan", legacy_plan));
            assert_eq!(
                legacy_change["operation"]["property"]["config"]["type"],
                "select"
            );
            run(
                "library.tag.apply",
                json!({"operations":[change["operation"]],"withIndex":false}),
            );
            let changed = run("library.source.get", json!({"id":id}));
            assert_eq!(changed["properties"]["Reviewed"], true);
            assert!(!changed["tags"].as_array().unwrap().contains(&json!("Read")));
            run("history.undo", json!({}));
            assert!(
                run("library.source.get", json!({"id":id}))["tags"]
                    .as_array()
                    .unwrap()
                    .contains(&json!("Read"))
            );
            // An explicitly supplied operation can set false, unchanged by routing.
            run(
                "library.tag.apply",
                json!({"operations":[{"property":{"name":"Reviewed","config":{"type":"boolean"},"values":[["Read",false]],"removeTags":false}}]}),
            );
            assert_eq!(
                run("library.source.get", json!({"id":id}))["properties"]["Reviewed"],
                false
            );
            run("history.undo", json!({}));
            let tree = run(
                "library.tag.apply",
                json!({"operations":[{"tree":{"ml":{"color":"blue"}}}],"withIndex":true}),
            );
            assert_eq!(tree["tree"]["ml"]["color"], "blue");
            assert!(tree.get("index").is_none());
        });
    }

    #[test]
    fn actions_reading_and_related_keep_hash_resolution_manual_status_and_symmetric_undo() {
        with_action_host(|legacy, run| {
            let a = run(
                "library.source.create",
                json!({"source":{"kind":"reference","title":"Reading proof","fileHash":"reading-hash","pageCount":3,"indexStatus":"metadata"}}),
            );
            let b = run(
                "library.source.create",
                json!({"source":{"kind":"reference","title":"Related proof","indexStatus":"metadata"}}),
            );
            let (aid, bid) = (a["id"].as_str().unwrap(), b["id"].as_str().unwrap());
            assert_eq!(
                run("library.reading.get", json!({"id":"reading-hash"})),
                legacy("store_reading", json!({"id":aid}))
            );
            let opened = run(
                "library.reading.event",
                json!({"id":"reading-hash","kind":"open","page":0,"pageCount":3}),
            );
            assert_eq!(opened["status"], "reading");
            assert_eq!(opened["pagesRead"], 1);
            assert_eq!(
                run("library.reading.get", json!({"id":aid})),
                legacy("store_reading", json!({"id":"reading-hash"}))
            );
            run(
                "library.reading.set",
                json!({"ids":["reading-hash"],"status":"unread"}),
            );
            let reached = run(
                "library.reading.event",
                json!({"id":aid,"page":2,"pageCount":3}),
            );
            assert_eq!(reached["status"], "unread");
            assert_eq!(reached["manual"], true);
            run("history.undo", json!({}));
            assert_eq!(
                run("library.reading.get", json!({"id":aid}))["status"],
                "reading"
            );
            run("library.reading.set", json!({"ids":[aid],"status":null}));
            let reached = run(
                "library.reading.event",
                json!({"id":aid,"page":2,"pageCount":3}),
            );
            assert_eq!(reached["status"], "read");
            assert_eq!(reached["manual"], false);
            assert_eq!(reached["pagesRead"], 2);
            run("library.relation.link", json!({"a":aid,"b":bid}));
            assert_eq!(
                run("library.relation.list", json!({"id":aid})),
                legacy("store_related", json!({"id":aid}))
            );
            assert_eq!(
                run("library.relation.list", json!({"id":aid}))["manual"][0]["id"],
                bid
            );
            assert_eq!(
                run("library.relation.list", json!({"id":bid}))["manual"][0]["id"],
                aid
            );
            run(
                "library.relation.link",
                json!({"a":aid,"b":bid,"linked":false}),
            );
            assert!(
                run("library.relation.list", json!({"id":aid}))["manual"]
                    .as_array()
                    .unwrap()
                    .is_empty()
            );
            run("history.undo", json!({}));
            assert_eq!(
                run("library.relation.list", json!({"id":aid}))["manual"][0]["id"],
                bid
            );
        });
    }
    #[test]
    fn actions_properties_keep_real_options_formula_renames_and_delete_values() {
        with_action_host(|legacy, run| {
            let source = run(
                "library.source.create",
                json!({"source":{"kind":"reference","title":"Property proof","indexStatus":"metadata","properties":{"Status":"Later","Score":3}}}),
            );
            let id = source["id"].as_str().unwrap();
            assert_eq!(
                run(
                    "library.property.save",
                    json!({"name":"Status","config":{"type":"select","options":["Later","Read"],"display":"badge","custom":{"enabled":false}}})
                ),
                Value::Null
            );
            assert_eq!(
                run("library.property.list", json!({})),
                legacy("workspace_attributes", json!({}))
            );
            let options = run("library.property.options", json!({"name":"Status"}));
            assert_eq!(
                options,
                legacy("store_property_options", json!({"name":"Status"}))
            );
            assert_eq!(options[0]["value"], "Later");
            assert_eq!(options[0]["count"], 1);
            assert_eq!(options[1]["value"], "Read");
            assert_eq!(
                run(
                    "library.property.option.rename",
                    json!({"name":"Status","from":"Later","to":"Read"})
                ),
                1
            );
            assert_eq!(
                run("library.property.options", json!({"name":"Status"}))
                    .as_array()
                    .unwrap()
                    .len(),
                1
            );
            assert_eq!(
                run("library.source.get", json!({"id":id}))["properties"]["Status"],
                "Read"
            );
            run(
                "library.property.save",
                json!({"name":"Score","config":{"type":"number"}}),
            );
            run(
                "library.property.save",
                json!({"name":"Double","config":{"type":"formula","formula":"{Score} * 2"}}),
            );
            let renamed = run(
                "library.property.rename",
                json!({"name":"Score","newName":"Rating"}),
            );
            assert_eq!(renamed["attribute"]["name"], "Rating");
            let definitions = run("library.property.list", json!({}));
            let formula = definitions
                .as_array()
                .unwrap()
                .iter()
                .find(|d| d["name"] == "Double")
                .unwrap();
            assert_eq!(formula["formula"], "{Rating} * 2");
            assert_eq!(
                legacy(
                    "store_formula_evaluate",
                    json!({"id":id,"formula":"{Double}"})
                )["value"],
                6.0
            );
            assert_eq!(
                run("library.property.delete", json!({"name":"Status"})),
                0
            );
            assert_eq!(
                run("library.source.get", json!({"id":id}))["properties"]["Status"],
                "Read"
            );
            run(
                "library.property.save",
                json!({"name":"Status","config":{"type":"text"}}),
            );
            assert_eq!(
                run(
                    "library.property.delete",
                    json!({"name":"Status","deleteValues":true})
                ),
                1
            );
            assert!(
                run("library.source.get", json!({"id":id}))["properties"]
                    .get("Status")
                    .is_none()
            );
        });
    }
    #[test]
    fn actions_formulas_share_real_catalogue_analysis_preview_and_read_only_evaluation() {
        with_action_host(|legacy, run| {
            let source = run(
                "library.source.create",
                json!({"source":{"kind":"reference","title":"Formula proof","indexStatus":"metadata","properties":{"Score":3,"Flag":false}}}),
            );
            let id = source["id"].as_str().unwrap();
            run(
                "library.property.save",
                json!({"name":"Score","config":{"type":"number"}}),
            );
            let before = run("library.source.get", json!({"id":id}));
            let journal = run("history.list", json!({}));
            assert_eq!(
                run("database.formula.catalog", json!({})),
                legacy("store_formula_catalog", json!({}))
            );
            assert!(
                run("database.formula.catalog", json!({}))["properties"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|p| p["name"] == "Score")
            );
            assert_eq!(
                run("database.formula.status", json!({})),
                legacy("store_formula_status", json!({}))
            );
            let evaluated = run(
                "database.formula.evaluate",
                json!({"formula":"{Score} * 2","id":id}),
            );
            assert_eq!(
                evaluated,
                legacy(
                    "store_formula_evaluate",
                    json!({"formula":"{Score} * 2","id":id})
                )
            );
            assert_eq!(evaluated["value"], 6.0);
            assert_eq!(
                run(
                    "database.formula.evaluate",
                    json!({"formula":"{Flag}","properties":{"Flag":false}})
                )["value"],
                false
            );
            let invalid = run("database.formula.analyze", json!({"formula":"1 +"}));
            assert_eq!(invalid["ok"], false);
            assert!(invalid["error"]["message"].is_string());
            let preview = run(
                "database.formula.preview",
                json!({"formula":"{Score} * 2","ids":[id,"missing",id],"limit":0}),
            );
            assert_eq!(
                preview,
                legacy(
                    "store_formula_preview",
                    json!({"formula":"{Score} * 2","ids":[id,"missing",id],"limit":0})
                )
            );
            assert_eq!(preview["rows"].as_array().unwrap().len(), 2);
            assert_eq!(preview["rows"][0]["value"], 6.0);
            assert_eq!(
                run("database.formula.format", json!({"blocks":null})),
                json!({"formula":"empty"})
            );
            let blocks = json!({"t":"op","op":"*","args":[{"t":"field","name":"Score"},{"t":"number","v":2}]});
            assert_eq!(
                run("database.formula.format", json!({"blocks":blocks})),
                json!({"formula":"{Score} * 2"})
            );
            let prompt = run(
                "database.formula.prompt",
                json!({"description":"Double the score"}),
            );
            assert_eq!(
                prompt,
                legacy(
                    "store_formula_prompt",
                    json!({"description":"Double the score"})
                )
            );
            assert!(prompt["prompt"].as_str().unwrap().contains("Score"));
            let answer = run(
                "database.formula.parseAnswer",
                json!({"content":"{\"formula\":\"{Score} * 2\",\"explanation\":\"Double\"}"}),
            );
            assert_eq!(answer["analysis"]["ok"], true);
            assert_eq!(answer["explanation"], "Double");
            assert_eq!(run("library.source.get", json!({"id":id})), before);
            assert_eq!(run("history.list", json!({})), journal);
        });
    }
    #[test]
    fn actions_lookups_keep_cached_graph_metrics_and_explicit_enrichment_counts() {
        with_action_host(|legacy, run| {
            // No identifiers and a short title: enrichment cannot issue a network lookup.
            let source = run(
                "library.source.create",
                json!({"source":{"kind":"reference","title":"Local","indexStatus":"metadata"}}),
            );
            let id = source["id"].as_str().unwrap();
            let graph = run("library.source.graph", json!({"id":id}));
            assert_eq!(graph, legacy("store_source_graph", json!({"id":id})));
            assert!(graph["people"].is_array());
            assert!(graph["topics"].is_array());
            for flag in [
                json!({}),
                json!({"force":null}),
                json!({"force":false}),
                json!({"force":true}),
            ] {
                let mut params = flag;
                params["id"] = json!(id);
                let refreshed = run("metadata.metrics.get", params.clone());
                params["kind"] = json!("source");
                assert_eq!(refreshed, legacy("store_refresh", params));
                assert_eq!(refreshed["id"], id);
                assert_eq!(refreshed["refreshing"], false);
            }
            assert_eq!(run("metadata.enrich", json!({"ids":[]})), 0);
            assert_eq!(
                run("metadata.enrich", json!({"ids":[id,"missing",id]})),
                2
            );
            run("library.source.trash", json!({"ids":[id]}));
            assert_eq!(run("metadata.enrich", json!({"ids":[id]})), 0);
        });
    }
    #[test]
    fn actions_fill_recipes_keep_store_normalization_import_safety_and_scope_precedence() {
        with_action_host(|legacy, run| {
            let recipe = json!({"id":"fill-proof","name":"  Proof  ","property":" Score ","shape":"number","method":"rule","rule":{"kind":"formula","formula":"0"},"budget":0,"onChange":"unknown","dailyTokens":0});
            let validated = run("fill.recipe.validate", json!({"recipe":recipe}));
            assert_eq!(
                validated,
                legacy("store_fill_validate", json!({"recipe":recipe}))
            );
            assert_eq!(validated["name"], "Proof");
            assert_eq!(validated["property"], "Score");
            assert_eq!(validated["budget"], 16000);
            assert_eq!(validated["onChange"], "mark");
            assert_eq!(validated["dailyTokens"], 250000);
            assert_eq!(
                run("fill.recipe.starters", json!({})),
                legacy("store_fill_starters", json!({}))
            );
            assert_eq!(run("fill.recipe.list", json!({})), json!([]));
            let mut automatic = recipe.clone();
            automatic["auto"] = json!(true);
            automatic["onChange"] = json!("refill");
            let saved = run("fill.recipe.save", json!({"recipe":automatic}));
            assert!(saved["autoSince"].as_i64().unwrap() > 0);
            assert_eq!(
                run("fill.recipe.save", json!({"recipe":saved}))["autoSince"],
                saved["autoSince"]
            );
            assert_eq!(
                run("fill.recipe.list", json!({})),
                legacy("store_fill_recipes", json!({}))
            );
            let exported = run("fill.recipe.export", json!({"recipe":saved}));
            assert_eq!(
                exported,
                legacy("store_fill_recipe_export", json!({"recipe":saved}))
            );
            let text: Value = serde_json::from_str(exported["text"].as_str().unwrap()).unwrap();
            assert!(text.get("id").is_none());
            assert!(text.get("autoSince").is_none());
            let imported = run(
                "fill.recipe.import",
                json!({"text":exported["text"]}),
            );
            assert_ne!(imported["id"], saved["id"]);
            assert_eq!(imported["auto"], false);
            assert_eq!(imported["onChange"], "mark");
            assert_eq!(
                run("fill.recipe.list", json!({}))
                    .as_array()
                    .unwrap()
                    .len(),
                1
            );
            let a = run(
                "library.source.create",
                json!({"source":{"kind":"reference","title":"A","indexStatus":"metadata"}}),
            );
            let b = run(
                "library.source.create",
                json!({"source":{"kind":"reference","title":"B","indexStatus":"metadata","properties":{"Score":12}}}),
            );
            let c = run("library.collection.create", json!({"name":"Scope"}));
            run(
                "library.collection.setMembership",
                json!({"collectionId":c["id"],"ids":[a["id"]]}),
            );
            for scope in [
                json!({}),
                json!({"ids":null,"all":false}),
                json!({"ids":[],"all":true}),
                json!({"collectionId":c["id"]}),
                json!({"ids":[b["id"]],"all":true,"collectionId":c["id"],"again":false}),
            ] {
                let mut args = scope;
                args["recipe"] = recipe.clone();
                assert_eq!(
                    run("fill.estimate", args.clone()),
                    legacy("store_fill_estimate", args)
                );
            }
            assert_eq!(
                run("fill.estimate", json!({"recipe":recipe}))["sources"],
                0
            );
            let estimate = run("fill.estimate", json!({"recipe":recipe,"all":true}));
            assert_eq!(estimate["sources"], 2);
            assert_eq!(estimate["eligible"], 1);
            assert_eq!(estimate["skipped"], 1);
            assert_eq!(
                run("fill.recipe.delete", json!({"id":saved["id"]})),
                Value::Null
            );
            assert_eq!(run("fill.recipe.list", json!({})), json!([]));
        });
    }

    #[test]
    fn actions_fill_runs_keep_order_evidence_tokens_review_guards_and_undo() {
        with_action_host(|legacy, run| {
            let a=run("library.source.create",json!({"source":{"kind":"reference","title":"Alpha","abstract":"A trial with n = 40.","indexStatus":"metadata"}}))["id"].clone();
            let b=run("library.source.create",json!({"source":{"kind":"reference","title":"Beta","abstract":"A trial with n = 90.","indexStatus":"metadata"}}))["id"].clone();
            let typed=run("library.source.create",json!({"source":{"kind":"reference","title":"Typed","indexStatus":"metadata","properties":{"Count":12}}}))["id"].clone();
            let recipe = json!({"id":"count-recipe","property":"Count","shape":"number","method":"ai","instruction":"How many?","inputs":["abstract"]});
            let created = run(
                "fill.run.create",
                json!({"recipe":recipe,"ids":[b,a,b,typed],"provider":"mock","model":"model-one","sample":false,"auto":false}),
            );
            let id = created["id"].clone();
            assert_eq!(created["total"], 3);
            assert_eq!(created["counts"]["skipped"], 1);
            assert_eq!(
                run(
                    "fill.run.status",
                    json!({"runId":id,"status":"paused"})
                )["status"],
                "paused"
            );
            assert_eq!(
                run("fill.run.next", json!({"runId":id})),
                json!({"requests":[],"status":"paused"})
            );
            assert_eq!(
                run(
                    "fill.run.status",
                    json!({"runId":id,"status":"running"})
                )["status"],
                "running"
            );
            let next = run("fill.run.next", json!({"runId":id,"max":10}));
            assert_eq!(next["requests"].as_array().unwrap().len(), 2);
            assert_eq!(next["requests"][0]["sourceId"], b);
            assert_eq!(next["requests"][1]["sourceId"], a);
            assert!(
                next["requests"][0]["prompt"]
                    .as_str()
                    .unwrap()
                    .contains("n = 90")
            );
            run(
                "fill.run.answer",
                json!({"runId":id,"sourceId":b,"content":"{\"value\":90}","tokensIn":100,"tokensOut":10}),
            );
            assert_eq!(
                run(
                    "fill.run.answer",
                    json!({"runId":id,"sourceId":a,"content":"{\"value\":40,\"evidence\":[{\"passage\":\"P1\",\"quote\":\"n = 40\"}]}","tokensIn":200,"tokensOut":20})
                )["status"],
                "done"
            );
            let args = json!({"runId":id,"offset":0,"limit":10,"passages":true});
            let detail = run("fill.run.get", args.clone());
            assert_eq!(detail, legacy("store_fill_run", args));
            assert_eq!(detail["run"]["tokensIn"], 300);
            assert_eq!(detail["run"]["tokensOut"], 30);
            assert_eq!(detail["items"][1]["evidence"][0]["verified"], true);
            assert_eq!(
                run(
                    "fill.run.get",
                    json!({"runId":id,"offset":1,"limit":1,"passages":false})
                )["items"][0]["sourceId"],
                a
            );
            assert_eq!(
                run(
                    "fill.run.passages",
                    json!({"runId":id,"sourceId":a})
                ),
                legacy("store_fill_run_passages", json!({"runId":id,"sourceId":a}))
            );
            assert_eq!(
                run("fill.run.list", json!({"limit":20})),
                legacy("store_fill_runs", json!({"limit":20}))
            );
            run(
                "library.source.update",
                json!({"ids":[b],"edit":{"patch":{"properties":{"Count":91}},"byHand":true}}),
            );
            let reviewed = run("fill.run.review", json!({"runId":id,"all":true}));
            assert_eq!(reviewed["accepted"], 1);
            assert_eq!(reviewed["changedSince"], 1);
            assert_eq!(
                run("library.source.get", json!({"id":a}))["properties"]["Count"],
                40
            );
            assert_eq!(
                run("library.source.get", json!({"id":b}))["properties"]["Count"],
                91
            );
            assert_eq!(
                run("library.source.get", json!({"id":typed}))["properties"]["Count"],
                12
            );
            let undone = run("fill.run.undo", json!({"runId":id}));
            assert_eq!(undone, json!({"undone":1,"reopened":1}));
            assert!(
                run("library.source.get", json!({"id":a}))["properties"]
                    .get("Count")
                    .is_none()
            );
            assert_eq!(
                run(
                    "fill.run.review",
                    json!({"runId":id,"reject":[a],"all":false})
                )["rejected"],
                1
            );
            assert_eq!(
                run("fill.run.delete", json!({"runId":id})),
                Value::Null
            );
            assert_eq!(run("fill.run.list", json!({})), json!([]));
            // A sample rule run is local, does not ask a provider, and stays out of run history.
            let rule = json!({"property":"Flag","shape":"boolean","method":"rule","rule":{"kind":"formula","formula":"false"}});
            let sample = run(
                "fill.run.create",
                json!({"recipe":rule,"ids":[a],"sample":true}),
            )["id"]
                .clone();
            assert_eq!(
                run("fill.run.next", json!({"runId":sample})),
                json!({"requests":[],"status":"done"})
            );
            let mut edits = json!({});
            edits[a.as_str().unwrap()] = json!(false);
            assert_eq!(
                run(
                    "fill.run.review",
                    json!({"runId":sample,"edits":edits})
                )["accepted"],
                1
            );
            assert_eq!(
                run("library.source.get", json!({"id":a}))["properties"]["Flag"],
                false
            );
            assert_eq!(run("fill.run.list", json!({})), json!([]));
            let failed = run(
                "fill.run.create",
                json!({"recipe":recipe,"ids":[a]}),
            )["id"]
                .clone();
            run("fill.run.next", json!({"runId":failed}));
            run(
                "fill.run.answer",
                json!({"runId":failed,"sourceId":a,"error":"Fixture provider failure","content":null,"tokensIn":null}),
            );
            assert_eq!(
                run("fill.run.get", json!({"runId":failed}))["items"][0]["error"],
                "Fixture provider failure"
            );
        });
    }

    #[test]
    fn actions_fill_cells_keep_provenance_refill_filters_values_and_journal_undo() {
        with_action_host(|legacy, run| {
            let a=run("library.source.create",json!({"source":{"kind":"reference","title":"Alpha","abstract":"n = 40","indexStatus":"metadata"}}))["id"].clone();
            let b=run("library.source.create",json!({"source":{"kind":"reference","title":"Beta","abstract":"n = 90","indexStatus":"metadata"}}))["id"].clone();
            let recipe = run(
                "fill.recipe.save",
                json!({"recipe":{"id":"cell-proof","property":"Count","shape":"number","method":"ai","instruction":"How many?","inputs":["abstract"],"onChange":"refill"}}),
            );
            let id = run(
                "fill.run.create",
                json!({"recipe":recipe,"ids":[a,b],"provider":"mock","model":"fixture"}),
            )["id"]
                .clone();
            run("fill.run.next", json!({"runId":id}));
            run(
                "fill.run.answer",
                json!({"runId":id,"sourceId":a,"content":"{\"value\":40,\"evidence\":[{\"passage\":\"P1\",\"quote\":\"n = 40\"}]}"}),
            );
            run(
                "fill.run.answer",
                json!({"runId":id,"sourceId":b,"content":"{\"value\":90}"}),
            );
            run("fill.run.review", json!({"runId":id,"all":true}));
            assert_eq!(
                run("fill.cell.get", json!({"id":a,"property":"Absent"})),
                Value::Null
            );
            assert_eq!(run("fill.marks", json!({}))["cells"], json!({}));
            run(
                "library.source.edit",
                json!({"ids":[a],"edit":{"patch":{"properties":{"Count":42}},"byHand":true}}),
            );
            let cell = run("fill.cell.get", json!({"id":a,"property":"Count"}));
            assert_eq!(
                cell,
                legacy("store_fill_cell", json!({"id":a,"property":"Count"}))
            );
            assert_eq!(cell["value"], 40);
            assert_eq!(cell["userValue"], 42);
            assert_eq!(cell["current"], 42);
            assert_eq!(cell["edited"], true);
            assert_eq!(cell["evidence"][0]["verified"], true);
            assert_eq!(cell["passages"][0]["label"], "Abstract");
            run(
                "library.source.update",
                json!({"ids":[a],"edit":{"patch":{"abstract":"n = 41"}}}),
            );
            run(
                "library.source.update",
                json!({"ids":[b],"edit":{"patch":{"abstract":"n = 91"}}}),
            );
            assert!(run("fill.sync", json!({})).is_u64());
            assert_eq!(
                run("fill.sync", json!({})),
                legacy("store_fill_sync", json!({}))
            );
            let marks = run("fill.marks", json!({}));
            assert_eq!(marks, legacy("store_fill_marks", json!({})));
            assert_eq!(marks["cells"][a.as_str().unwrap()]["Count"]["edited"], true);
            assert_eq!(marks["cells"][b.as_str().unwrap()]["Count"]["stale"], true);
            assert_eq!(
                run("fill.sourceCells", json!({"id":a})),
                legacy("store_fill_source_cells", json!({"id":a}))
            );
            assert_eq!(
                run("fill.againIds", json!({"recipeId":recipe["id"]})),
                json!([b])
            );
            assert_eq!(
                run(
                    "fill.againIds",
                    json!({"recipeId":recipe["id"],"ids":[a,a],"includeEdited":true})
                ),
                json!([a])
            );
            assert_eq!(
                run(
                    "fill.againIds",
                    json!({"recipeId":recipe["id"],"ids":[a],"includeEdited":false})
                ),
                json!([])
            );
            let candidates = run(
                "fill.autoCandidates",
                json!({"settleMs":-5,"limit":50}),
            );
            assert_eq!(
                candidates,
                legacy(
                    "store_fill_auto_candidates",
                    json!({"settleMs":0,"limit":50})
                )
            );
            assert_eq!(candidates[0]["ids"], json!([b]));
            assert_eq!(candidates[0]["again"], true);
            let kept = run("fill.cell.keep", json!({"id":b,"property":"Count"}));
            assert!(kept["entry"].is_object());
            assert_eq!(
                run("library.source.get", json!({"id":b}))["properties"]["Count"],
                90
            );
            assert!(
                run("fill.cell.get", json!({"id":b,"property":"Count"}))["stale"].is_null()
            );
            run("history.undo", json!({}));
            assert_eq!(
                run("fill.cell.get", json!({"id":b,"property":"Count"}))["stale"],
                "inputs"
            );
            let restored = run(
                "fill.cell.useAnswer",
                json!({"id":a,"property":"Count"}),
            );
            assert!(restored["entry"].is_object());
            assert_eq!(
                run("library.source.get", json!({"id":a}))["properties"]["Count"],
                40
            );
            assert_eq!(
                run("fill.cell.get", json!({"id":a,"property":"Count"}))["edited"],
                false
            );
            run("history.undo", json!({}));
            assert_eq!(
                run("library.source.get", json!({"id":a}))["properties"]["Count"],
                42
            );
            assert_eq!(
                run("fill.cell.get", json!({"id":a,"property":"Count"}))["value"],
                40
            );
        });
    }

    #[test]
    fn actions_links_keep_note_exclusions_highlight_uses_and_database_row_enrichment() {
        with_action_host(|legacy, run| {
            let source=run("library.source.create",json!({"source":{"kind":"reference","title":"Source proof","indexStatus":"metadata"}}))["id"].clone();
            legacy(
                "library_apply_annotations",
                json!({"hash":source,"upserts":[{"id":"proof","text":"Proof","anchor":{"pages":[{"page":0}]}}],"deleted":[]}),
            );
            let href = format!(
                "[Proof](key://source/{}#highlight:proof)",
                source.as_str().unwrap()
            );
            let note = run(
                "note.save",
                json!({"title":"Linked note","body":href}),
            )["id"]
                .clone();
            let own = run(
                "note.save",
                json!({"sourceId":source,"title":"Own note","body":href}),
            )["id"]
                .clone();
            let args = json!({"kind":"source","id":source});
            let links = run("link.get", args.clone());
            assert_eq!(links, legacy("store_links", args));
            assert_eq!(links["backlinks"].as_array().unwrap().len(), 1);
            assert_eq!(links["backlinks"][0]["from"]["id"], note);
            let uses = run(
                "link.highlightUses",
                json!({"sourceId":source,"highlightId":"proof"}),
            );
            assert_eq!(
                uses,
                legacy(
                    "store_highlight_uses",
                    json!({"sourceId":source,"highlightId":"proof"})
                )
            );
            assert!(uses.as_array().unwrap().iter().any(|u| u["id"] == note));
            assert!(uses.as_array().unwrap().iter().any(|u| u["id"] == own));
            run(
                "library.source.update",
                json!({"ids":[source],"edit":{"patch":{"title":"Renamed source"}}}),
            );
            assert_eq!(
                run("link.get", json!({"kind":"note","id":note}))["outgoing"][0]["to"]["title"],
                "Renamed source"
            );
            for args in [
                json!({}),
                json!({"text":null,"kinds":null,"limit":null}),
                json!({"text":"note","kinds":["note"],"limit":0}),
                json!({"text":"","kinds":["future-kind"]}),
            ] {
                assert_eq!(
                    run("link.targets", args.clone()),
                    legacy("store_link_targets", args)
                );
            }
            let database = legacy("store_database_create", json!({"title":"Database proof"}));
            let id = database["id"].clone();
            let revision =
                legacy("store_database_open", json!({"databaseId":id}))["revision"].clone();
            legacy(
                "store_database_apply",
                json!({"databaseId":id,"baseRevision":revision,"ops":[
                    {"type":"addRow","rowId":"plain-proof","rank":"A","cells":{"title":"Row proof"}},
                    {"type":"addRow","rowId":"bound-proof","rank":"B","subject":{"kind":"source","id":source}}
                ]}),
            );
            let args = json!({"text":"Row proof","kinds":["record"],"limit":8});
            let targets = run("link.targets", args.clone());
            assert_eq!(targets, legacy("store_link_targets", args));
            assert!(targets.as_array().unwrap().iter().any(|t| t["id"] == id
                && t["anchor"] == "row:plain-proof"
                && t["detail"] == "Database proof"));
            let args = json!({"kind":"source","id":source});
            let links = run("link.get", args.clone());
            assert_eq!(links, legacy("store_links", args));
            assert!(
                links["backlinks"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|l| l["from"]["title"] == "Database proof"
                        && l["from"]["anchorLabel"] == "Renamed source")
            );
            run("note.delete", json!({"id":note}));
            assert!(
                !run("link.get", json!({"kind":"source","id":source}))["backlinks"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|l| l["from"]["id"] == note)
            );
        });
    }

    #[test]
    fn actions_dispatch_metadata_reports_only_successful_normalized_host_calls() {
        let mut request = envelope(
            "metadata.metrics.get",
            json!({"workspaceId":"one","id":"s","force":false}),
        );
        let action = normalize(&mut request, &[], &key_plugin::Plugins::none()).unwrap();
        let reply = value(
            finish_with_dispatch(
                action.as_deref(),
                &request.command,
                &request.args,
                Ok(Output::Json(json!({"id":"s"}))),
            )
            .unwrap(),
        );
        assert_eq!(
            reply,
            json!({"ok":true,"result":{"id":"s"},"dispatch":{"command":"store_refresh","args":{"kind":"source","id":"s","force":false}}})
        );
        let failure = value(
            finish_with_dispatch(
                action.as_deref(),
                &request.command,
                &request.args,
                Err("Read failed".into()),
            )
            .unwrap(),
        );
        assert_eq!(failure["ok"], false);
        assert!(failure.get("dispatch").is_none());
        let legacy = json!({"ok":true,"custom":"legacy data"});
        assert_eq!(
            value(
                finish_with_dispatch(
                    None,
                    "store_source",
                    &json!({"id":"s"}),
                    Ok(Output::Json(legacy.clone()))
                )
                .unwrap()
            ),
            legacy
        );
        let binary = value(
            finish_with_dispatch(
                action.as_deref(),
                &request.command,
                &request.args,
                Ok(Output::Binary(vec![1])),
            )
            .unwrap(),
        );
        assert_eq!(binary["ok"], false);
        assert!(binary.get("dispatch").is_none());
    }
    #[test]
    fn actions_entities_keep_pages_maps_merges_and_highlights_on_the_real_store() {
        with_workspace_action_host(false, |_, legacy, reply| {
            let run = |action: &str, params: Value| {
                let result = reply(action, params);
                assert_eq!(result["ok"], true, "{action}: {result}");
                result["result"].clone()
            };
            let source = |title: &str, given: &str, tags: Value| {
                run(
                    "library.source.create",
                    json!({"source":{"kind":"reference","title":title,"indexStatus":"metadata","year":2020,"containerTitle":"Journal of Memory","tags":tags,"creators":[{"family":"Lovelace","given":given}]}}),
                )["id"]
                .as_str()
                .unwrap()
                .to_string()
            };
            let first = source("Analytical engines", "Ada", json!(["methods"]));
            let second = source("Notes on engines", "A.", json!(["methods", "history"]));
            let suggestions = run("library.person.merge.suggestions", json!({}));
            assert_eq!(suggestions, legacy("store_merge_suggestions", json!({})));
            assert_eq!(suggestions.as_array().unwrap().len(), 1, "{suggestions}");
            let (keep, other) = (
                suggestions[0]["person"]["id"].as_str().unwrap().to_string(),
                suggestions[0]["other"]["id"].as_str().unwrap().to_string(),
            );
            assert_eq!(suggestions[0]["reason"], "Similar name");
            // Pages: exact legacy results, null for unknown ids.
            for (action, command, id) in [
                ("library.person.get", "store_person", keep.as_str()),
                ("library.person.get", "store_person", "missing"),
                ("library.tag.get", "store_tag", "methods"),
                ("library.tag.get", "store_tag", "absent"),
                ("library.topic.get", "store_topic", "missing"),
            ] {
                assert_eq!(run(action, json!({"id":id})), legacy(command, json!({"id":id})), "{action} {id}");
            }
            assert_eq!(run("library.person.get", json!({"id":"missing"})), Value::Null);
            assert_eq!(run("library.tag.get", json!({"id":"methods"}))["sourceCount"], 2);
            let venue = run("library.source.get", json!({"id":first}))["venueId"].clone();
            if let Some(venue) = venue.as_str() {
                assert_eq!(run("library.venue.get", json!({"id":venue})), legacy("store_venue", json!({"id":venue})));
                let refreshed = run("metadata.venue.refresh", json!({"id":venue}));
                assert_eq!(refreshed["refreshing"], false);
            }
            // No OpenAlex identity: nothing is fetched, the page comes back with refreshing false.
            for force in [json!(null), json!(false), json!(true)] {
                let refreshed = run("metadata.person.refresh", json!({"id":keep,"force":force}));
                assert_eq!(refreshed, legacy("store_refresh", json!({"kind":"person","id":keep,"force":force})));
                assert_eq!(refreshed["refreshing"], false);
                assert_eq!(refreshed["person"]["id"], keep.as_str());
            }
            let extra = reply("metadata.citationsByYear.get", json!({"kind":"person","id":keep}));
            assert_eq!(extra["ok"], false);
            assert_eq!(extra["error"]["message"], "Not in OpenAlex yet");
            // Relation maps and their centers.
            for (kind, id) in [("person", keep.as_str()), ("tag", "methods"), ("source", first.as_str()), ("person", "missing")] {
                assert_eq!(
                    run("library.relation.map", json!({"kind":kind,"id":id,"limit":3})),
                    legacy("store_relation_map", json!({"kind":kind,"id":id,"limit":3})),
                    "{kind}"
                );
            }
            assert_eq!(run("library.relation.map", json!({"kind":"tag","id":"methods"})), legacy("store_relation_map", json!({"kind":"tag","id":"methods"})));
            // An unknown kind has no named center: null, exactly like the legacy command.
            assert_eq!(run("library.relation.map", json!({"kind":"grant","id":"g"})), Value::Null);
            assert_eq!(legacy("store_relation_map", json!({"kind":"grant","id":"g"})), Value::Null);
            for text in ["love", "meth", " "] {
                assert_eq!(run("library.relation.centers", json!({"text":text})), legacy("store_map_centers", json!({"text":text})));
            }
            assert!(run("library.relation.centers", json!({"text":"love"})).as_array().unwrap().iter().any(|node| node["kind"] == "person"));
            // Highlights by source id: the same (empty) list as the legacy command.
            assert_eq!(run("annotation.highlight.list", json!({"hash":second})), legacy("library_annotations", json!({"hash":second})));
            // Dismissing works in either order; a merge folds the other person into keep.
            assert_eq!(run("library.person.merge.dismiss", json!({"personId":other,"otherId":keep})), Value::Null);
            assert_eq!(run("library.person.merge.suggestions", json!({})), json!([]));
            let merged = run("library.person.merge", json!({"keep":keep,"other":other}));
            assert_eq!(merged["id"], keep.as_str());
            assert_eq!(run("library.person.get", json!({"id":other})), Value::Null);
            let page = run("library.person.get", json!({"id":keep}));
            assert_eq!(page, legacy("store_person", json!({"id":keep})));
            let people = run("library.source.get", json!({"id":second}))["creators"][0]["personId"].clone();
            assert_eq!(people, json!(keep));
        });
    }
    #[test]
    fn actions_documents_keep_semantic_pages_key_store_properties_and_legacy_failures() {
        with_workspace_action_host(false, |_, legacy, reply| {
            let run = |action: &str, params: Value| {
                let result = reply(action, params);
                assert_eq!(result["ok"], true, "{action}: {result}");
                result["result"].clone()
            };
            for params in [json!({}), json!({"projectId":null,"offset":0,"limit":200,"removed":false,"statuses":null}), json!({"removed":true,"documentHashes":["missing"]})] {
                let page = run("library.document.list", params.clone());
                assert_eq!(page, legacy("semantic_library_page", params));
                assert!(page["documents"].is_array() && page["nextOffset"].is_null());
            }
            // A hash naming a key-store source sets the property as a source edit.
            let id = |title: &str| run("library.source.create", json!({"source":{"kind":"reference","title":title,"indexStatus":"metadata"}}))["id"].as_str().unwrap().to_string();
            let (typed, old) = (id("Typed"), id("Legacy"));
            for value in [json!(false), json!("Reading"), json!(3)] {
                assert_eq!(run("library.property.setValue", json!({"hash":typed,"name":"Status","value":value})), Value::Null);
                assert_eq!(legacy("library_set_property", json!({"hash":old,"name":"Status","value":value})), Value::Null);
                let read = |id: &str| run("library.source.get", json!({"id":id}))["properties"]["Status"].clone();
                assert_eq!(read(&typed), value);
                assert_eq!(read(&typed), read(&old));
            }
            // Hashes no document has fail exactly as the legacy commands do, changing nothing.
            for (action, command, params) in [
                ("library.document.setRemoved", "library_set_removed", json!({"hash":"missing","removed":true})),
                ("library.document.setLabels", "library_set_labels", json!({"hash":"missing","tags":["x"],"collections":[]})),
                ("library.document.update", "library_update_metadata", json!({"hash":"missing","title":"T","year":null,"authors":[]})),
            ] {
                let typed = reply(action, params.clone());
                assert_eq!(typed["ok"], false, "{action}");
                let legacy_error = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| legacy(command, params.clone())));
                assert!(legacy_error.is_err(), "{command} unexpectedly succeeded");
            }
        });
    }
    // Item 15: canvases and source details.
    #[test]
    fn actions_canvases_and_details_keep_links_mending_and_legacy_results_on_the_real_store() {
        with_workspace_action_host(false, |_, legacy, reply| {
            let run = |action: &str, params: Value| {
                let result = reply(action, params);
                assert_eq!(result["ok"], true, "{action}: {result}");
                result["result"].clone()
            };
            let source = run(
                "library.source.create",
                json!({"source":{"kind":"reference","title":"Canvas card","indexStatus":"metadata","tags":["maps"]}}),
            )["id"].as_str().unwrap().to_string();
            let collection = run("library.collection.create", json!({"name":"Reading"}))["id"].as_str().unwrap().to_string();
            run("library.collection.setMembership", json!({"ids":[source],"collectionId":collection,"present":true}));
            // Create: the blank document, with or without a title.
            let blank = run("library.canvas.create", json!({}));
            assert_eq!(blank["title"], "");
            assert_eq!(blank["doc"], json!({"version":1,"nodes":[],"edges":[]}));
            let canvas = run("library.canvas.create", json!({"title":"Plan"}));
            let id = canvas["id"].as_str().unwrap().to_string();
            assert_eq!(canvas["title"], "Plan");
            assert_eq!(run("library.canvas.list", json!({})), legacy("store_canvases", json!({})));
            assert_eq!(run("library.canvas.list", json!({})).as_array().unwrap().len(), 2);
            // Save: a title alone keeps the document; a document rewrites the canvas's links.
            let doc = json!({"version":1,"nodes":[{"id":"n1","ref":{"kind":"source","id":source},"title":"Card"}],"edges":[]});
            run("library.canvas.save", json!({"id":id,"doc":doc}));
            let renamed = run("library.canvas.save", json!({"id":id,"title":"Plan B","doc":null}));
            assert_eq!(renamed["doc"], doc);
            assert_eq!(renamed["title"], "Plan B");
            assert_eq!(run("library.canvas.get", json!({"id":id})), legacy("store_canvas", json!({"id":id})));
            assert_eq!(run("library.canvas.get", json!({"id":"missing"})), Value::Null);
            let links = |kind: &str, item: &str| legacy("store_links", json!({"kind":kind,"id":item}));
            let backlinks = links("source", &source);
            assert!(backlinks.to_string().contains(&id), "{backlinks}");
            // Delete, then save it back under the same id (undo): the document and links return.
            assert_eq!(run("library.canvas.delete", json!({"id":id})), Value::Null);
            assert_eq!(run("library.canvas.get", json!({"id":id})), Value::Null);
            assert!(!links("source", &source).to_string().contains(&format!("\"{id}\"")));
            run("library.canvas.save", json!({"id":id,"title":"Plan B","doc":doc}));
            assert_eq!(run("library.canvas.get", json!({"id":id}))["doc"], doc);
            assert!(links("source", &source).to_string().contains(&id));
            // Source details: by id or hash, exactly the legacy result.
            let details = run("library.source.details", json!({"hash":source}));
            assert_eq!(details, legacy("library_metadata_details", json!({"hash":source})));
            assert_eq!(details["tags"], json!(["maps"]));
            assert_eq!(details["collections"], json!(["Reading"]));
            // An unknown hash falls back to the legacy library, which has nothing for it.
            let missing = run("library.source.details", json!({"hash":"nope"}));
            assert_eq!(missing, legacy("library_metadata_details", json!({"hash":"nope"})));
            assert_eq!(missing, json!({"tags":[],"collections":[],"properties":{}}));
        });
    }
    // Item 12: the selection inbox, search everywhere and the scholarly lookup.
    #[test]
    fn actions_inbox_find_and_lookup_answer_like_the_legacy_commands_on_the_real_host() {
        with_workspace_action_host(false, |_, legacy, reply| {
            let run = |action: &str, params: Value| {
                let result = reply(action, params);
                assert_eq!(result["ok"], true, "{action}: {result}");
                result["result"].clone()
            };
            let work = |n: u32| json!({"provider":"openalex","providerId":format!("W{n}"),"title":format!("Attention over long sequences {n}"),"authors":["A B"],"year":2025,"doi":format!("10.7/long{n}"),"ids":{"openalex":format!("W{n}")},"key":format!("doi:10.7/long{n}"),"foundBy":["openalex"],"rank":0,"landingUrl":null});
            let works = json!({"works":[work(1),work(2)]});
            assert_eq!(run("library.inbox.state", works.clone()), legacy("inbox_state", works.clone()));
            assert_eq!(run("library.inbox.state", works.clone())[0]["state"], "none");
            // Saving: the typed save and the legacy save keep their works alike.
            let origin = json!({"kind":"reader","label":"a cited work","sourceId":null});
            let typed = run("library.inbox.save", json!({"work":work(1),"origin":origin}));
            let old = legacy("inbox_save", json!({"work":work(2),"origin":origin}));
            assert_eq!((typed["state"].clone(), typed["existed"].clone()), (old["state"].clone(), old["existed"].clone()));
            assert_eq!(typed["state"], "inbox", "{typed}");
            assert_eq!(run("library.inbox.save", json!({"work":work(1)}))["existed"], true);
            let states = run("library.inbox.state", works.clone());
            assert_eq!(states, legacy("inbox_state", works));
            let ids: Vec<String> = states.as_array().unwrap().iter().map(|s| s["itemId"].as_str().unwrap().to_string()).collect();
            let both = |action: &str, command: &str, args: Value| {
                let answer = run(action, args.clone());
                assert_eq!(answer, legacy(command, args), "{action}");
                answer
            };
            both("library.inbox.overview", "inbox_selection_overview", json!({"ids":ids}));
            assert_eq!(both("library.inbox.works", "inbox_works", json!({"ids":ids})).as_array().unwrap().len(), 2);
            // The Inbox page's list, triage and counts; their old `feeds_*` names answer alike.
            assert_eq!(both("library.inbox.items", "inbox_items", json!({"view":"all","subscriptionId":null,"kind":null,"savedByYou":false,"limit":100,"keep":[]}))["total"], 2);
            assert_eq!(run("library.inbox.items", json!({"view":"saved"})), legacy("feeds_items", json!({"view":"saved"})));
            assert_eq!(run("library.inbox.set", json!({"ids":[ids[1]],"read":false})), json!(1));
            assert_eq!(both("library.inbox.counts", "inbox_counts", json!({"since":0}))["unread"], 1);
            assert_eq!(legacy("feeds_counts", json!({"since":0}))["unread"], 1);
            assert_eq!(run("library.inbox.markRead", json!({"savedByYou":true})), json!(1));
            assert_eq!(run("library.inbox.counts", json!({}))["unread"], 0);
            // Adding into a collection, then taking the add back.
            let collection = run("library.collection.create", json!({"name":"From the Inbox"}))["id"].as_str().unwrap().to_string();
            let added = run("library.inbox.add", json!({"ids":[ids[0]],"collections":[collection]}));
            assert_eq!(added["added"].as_array().unwrap().len(), 1, "{added}");
            assert_eq!(run("library.inbox.state", json!({"works":[work(1)]}))[0]["state"], "library");
            assert_eq!(run("library.inbox.addUndo", json!({"added":added["added"]})), json!(1));
            assert_eq!(run("library.inbox.state", json!({"works":[work(1)]}))[0]["state"], "inbox");
            let legacy_added = legacy("inbox_add", json!({"ids":[ids[1]]}));
            assert_eq!(legacy_added["added"].as_array().unwrap().len(), 1);
            assert_eq!(run("library.inbox.add", json!({"ids":[ids[1]],"collections":[]}))["skipped"][0]["reason"], legacy("inbox_add", json!({"ids":[ids[1]]}))["skipped"][0]["reason"]);
            // Search everywhere: every caller's shape answers as the legacy command does.
            run("note.save", json!({"title":"Sleep spindles","body":"Spindles and recall"}));
            run("library.source.create", json!({"source":{"kind":"reference","title":"Sleep and memory","indexStatus":"metadata"}}));
            for args in [
                json!({"text":"sleep","kinds":null,"titlesOnly":false,"limit":null,"filters":[],"phase":"titles"}),
                json!({"text":"sleep","kinds":["note"],"titlesOnly":true,"limit":4,"filters":[]}),
                json!({"text":"sleep","counted":true,"limit":30,"filters":[],"item":null,"show":[]}),
                json!({"text":"row","kinds":["record"],"phase":"titles","limit":60}),
                json!({}),
            ] {
                let found = both("library.find", "store_find", args.clone());
                assert!(found["titles"].is_array(), "{found}");
            }
            assert!(both("library.find", "store_find", json!({"text":"sleep","phase":"titles"}))["titles"].to_string().contains("Sleep spindles"));
            // The lookup fails as the legacy command does for a resource it cannot use.
            let failed = reply("library.scholarly.lookup", json!({"resource":""}));
            assert_eq!(failed["error"]["code"], "execution_failed");
            assert!(failed["error"]["message"].as_str().unwrap().contains("No usable DOI or title"), "{failed}");
        });
    }
    // Item 15: reviews keep their handlers, journal and reads, by explicit review id.
    #[test]
    fn actions_reviews_create_import_screen_undo_and_read_like_the_legacy_commands() {
        with_workspace_action_host(false, |_, legacy, reply| {
            let run = |action: &str, params: Value| {
                let result = reply(action, params);
                assert_eq!(result["ok"], true, "{action}: {result}");
                result["result"].clone()
            };
            let created = run("library.review.create", json!({"name":"Sleep and memory","ownerName":"Ada"}));
            let (review, actor) = (created["reviewId"].as_str().unwrap().to_string(), created["actor"].as_str().unwrap().to_string());
            assert_eq!(run("library.review.list", json!({})), legacy("review_list", json!({})));
            assert_eq!(run("library.review.list", json!({}))[0]["name"], "Sleep and memory");
            let both = |action: &str, command: &str, args: Value| {
                let mut with_review = args.clone();
                with_review["reviewId"] = json!(review);
                let typed = run(action, with_review.clone());
                assert_eq!(typed, legacy(command, with_review), "{action}");
                typed
            };
            let records = json!([{"title":"Sleep spindles and recall","year":2020},{"title":"Naps and learning","year":2021}]);
            let imported = run("library.review.importRecords", json!({"reviewId":review,"records":records,"batch":{"name":"Hand"},"actor":actor}));
            assert_eq!(imported["report"]["added"], 2, "{imported}");
            let stamp = both("library.review.stamp", "review_stamp", json!({}));
            let ids = both("library.review.queue", "review_queue", json!({"stage":"ta","viewer":actor,"filter":""}));
            assert_eq!(ids.as_array().unwrap().len(), 2, "{ids}");
            let first = ids[0].as_str().unwrap().to_string();
            run("library.review.decide", json!({"reviewId":review,"recordIds":[first],"stage":"ta","value":"exclude","reasons":[],"other":"","note":"Off topic","evidence":[],"actor":actor}));
            assert_ne!(run("library.review.stamp", json!({"reviewId":review})), stamp);
            both("library.review.record", "review_record", json!({"recordId":first,"stage":"ta","viewer":actor}));
            both("library.review.get", "review_get", json!({"viewer":actor}));
            both("library.review.records", "review_records", json!({"query":{},"viewer":actor}));
            let prisma = both("library.review.prisma", "review_prisma", json!({}));
            both("library.review.audit", "review_audit", json!({"offset":0,"limit":100}));
            // Undo takes the decision back; the queue has both records again.
            let undone = run("library.review.undo", json!({"reviewId":review,"actor":actor}));
            assert_eq!(undone["recordId"], first.as_str(), "{undone}");
            assert_eq!(both("library.review.queue", "review_queue", json!({"stage":"ta","viewer":actor,"filter":""})).as_array().unwrap().len(), 2);
            assert_ne!(run("library.review.prisma", json!({"reviewId":review})), prisma);
            // Notes and labels with null and omitted optional fields.
            run("library.review.note", json!({"reviewId":review,"recordId":first,"text":"Check the full text","noteId":null,"actor":actor}));
            run("library.review.labels", json!({"reviewId":review,"recordIds":[first],"add":["nap"],"remove":[],"actor":actor}));
            let view = both("library.review.record", "review_record", json!({"recordId":first,"stage":"ta","viewer":actor}));
            assert!(view.to_string().contains("Check the full text") && view.to_string().contains("nap"), "{view}");
            // Reads that need no review, and a rename and archive through the review id.
            assert_eq!(run("library.review.linksForSource", json!({"sourceId":"none"})), legacy("review_links_for_source", json!({"sourceId":"none"})));
            run("library.review.rename", json!({"reviewId":review,"name":"Sleep","actor":actor}));
            run("library.review.archive", json!({"reviewId":review,"archived":true,"actor":actor}));
            let listed = run("library.review.list", json!({}));
            assert_eq!((listed[0]["name"].clone(), listed[0]["archived"].clone()), (json!("Sleep"), json!(true)));
            // A failing handler stays a structured execution failure with its own message.
            let missing = reply("library.review.rename", json!({"reviewId":"missing","name":"x","actor":actor}));
            assert_eq!(missing["ok"], false, "{missing}");
            assert_eq!(missing["error"]["code"], "execution_failed");
            assert_eq!(run("library.review.delete", json!({"reviewId":review})), json!(true));
            assert_eq!(run("library.review.list", json!({})), json!([]));
        });
    }
}
