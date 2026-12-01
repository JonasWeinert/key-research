//! Item 13: typed file, terminal, media, import and citation actions on a real host,
//! compared with the legacy commands they adapt.
use super::tests::with_workspace_action_host;
use super::{binary_params, normalize};
use crate::ipc::Envelope;
use serde_json::{Value, json};

/// Linked folders must lie outside the workspace, whose root is the temporary directory's parent.
pub(crate) fn outside() -> tempfile::TempDir {
    tempfile::tempdir_in(std::env::current_exe().unwrap().parent().unwrap()).unwrap()
}

pub(crate) fn ok(reply: &dyn Fn(&str, Value) -> Value, action: &str, params: Value) -> Value {
    let result = reply(action, params);
    assert_eq!(result["ok"], true, "{action}: {result}");
    result["result"].clone()
}

#[test]
fn actions_files_keep_revisions_tables_runs_and_terminal_ownership() {
    with_workspace_action_host(false, |_, legacy, reply| {
        let run = |action: &str, params: Value| ok(reply, action, params);
        let files = outside();
        std::fs::write(files.path().join("notes.txt"), "original").unwrap();
        std::fs::write(files.path().join("table.csv"), "name,value\n\"Quoted, name\",12\n").unwrap();
        std::fs::write(files.path().join("data.bin"), "x").unwrap();
        let folder = legacy("store_linked_link", json!({"path":files.path()}));
        let folder_id = folder["id"].as_str().unwrap().to_string();
        let at = |path: &str| legacy("store_linked_file_at", json!({"folderId":folder_id,"path":path}))["id"].as_str().unwrap().to_string();
        let (text, table, other) = (at("notes.txt"), at("table.csv"), at("data.bin"));

        let read = run("library.file.text.read", json!({"id":text}));
        assert_eq!(read, legacy("file_text_read", json!({"id":text})));
        assert_eq!(read["text"], "original");
        assert_eq!(run("library.file.table.read", json!({"id":table,"delimiter":"csv"})), legacy("file_table_read", json!({"id":table,"delimiter":"csv"})));
        let bad = reply("library.file.table.read", json!({"id":table,"delimiter":"pipe"}));
        assert_eq!((bad["ok"].clone(), bad["error"]["message"].clone()), (json!(false), json!("Unknown table delimiter")));

        // Saves are fenced by the revision they were read at; a stale revision changes nothing.
        let saved = run("library.file.text.save", json!({"id":text,"text":"edited","encoding":read["encoding"],"expected":read["revision"]}));
        assert!(saved["hash"].is_string());
        assert_eq!(std::fs::read_to_string(files.path().join("notes.txt")).unwrap(), "edited");
        let stale = reply("library.file.text.save", json!({"id":text,"text":"lost","encoding":read["encoding"],"expected":read["revision"]}));
        assert_eq!(stale["ok"], false);
        assert_eq!(stale["error"]["code"], "execution_failed");
        assert_eq!(std::fs::read_to_string(files.path().join("notes.txt")).unwrap(), "edited");
        assert_eq!(reply("library.file.text.read", json!({"id":"missing"}))["ok"], false);

        // Run plans: an unsupported file, then a script with an unavailable environment.
        assert_eq!(run("library.file.run.plan", json!({"id":other})), legacy("file_run_plan", json!({"id":other})));
        assert_eq!(run("library.file.run.plan", json!({"id":other}))["supported"], false);
        std::fs::write(files.path().join("script.py"), "print(42)").unwrap();
        let script = at("script.py");
        let plan = run("library.file.run.plan", json!({"id":script,"environmentId":"removed-venv"}));
        assert_eq!(plan, legacy("file_run_plan", json!({"id":script,"environmentId":"removed-venv"})));
        assert!(plan["plan"].is_null() && plan["error"].as_str().unwrap().contains("unavailable"));
        assert_eq!(reply("library.file.run", json!({"id":other}))["error"]["message"], "This file has no supported runner");
        assert_eq!(run("library.file.environments", json!({"folderId":folder_id}))["environments"].is_array(), true);

        // A terminal session: typed input and polling reach the PTY the typed open made.
        let session = run("library.terminal.open", json!({"folderId":folder_id,"cols":100}))["session"].as_u64().unwrap();
        assert_eq!(run("library.terminal.resize", json!({"session":session,"cols":90,"rows":30})), Value::Null);
        assert_eq!(run("library.terminal.input", json!({"session":session,"text":"printf 'ACTION_PTY_OK\\n'; exit 0\n"})), Value::Null);
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        let mut output = Vec::new();
        loop {
            let poll = run("library.terminal.poll", json!({"session":session}));
            output.extend(poll["data"].as_array().unwrap().iter().map(|v| v.as_u64().unwrap() as u8));
            if poll["eof"] == true && poll["exitCode"].is_number() {
                break;
            }
            assert!(std::time::Instant::now() < deadline, "{}", String::from_utf8_lossy(&output));
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert!(String::from_utf8_lossy(&output).contains("ACTION_PTY_OK"));
        assert_eq!(run("library.terminal.close", json!({"session":session})), Value::Null);
        // A closed (or never opened) session is refused like the legacy command refuses it.
        let closed = reply("library.terminal.poll", json!({"session":session}));
        assert_eq!(closed["ok"], false);
        let legacy_closed = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| legacy("file_terminal_poll", json!({"session":session}))));
        assert!(legacy_closed.is_err());
    });
}

#[test]
fn actions_large_parameters_arrive_in_the_binary_frame() {
    let params = json!({"workspaceId":"one","id":"f","text":"x".repeat(600_000),"encoding":"utf8","expected":{}});
    let mut envelope = Envelope { id: 1, command: "actions_run".into(), args: json!({"action":"library.file.text.save"}), binary_length: 0, headers: Default::default() };
    let mut binary = serde_json::to_vec(&params).unwrap();
    binary_params(&mut envelope, &mut binary);
    assert!(binary.is_empty());
    assert_eq!(normalize(&mut envelope, &binary, &key_plugin::Plugins::none()).unwrap().as_deref(), Some("library.file.text.save"));
    assert_eq!(envelope.command, "file_text_save");
    assert_eq!(envelope.args["text"].as_str().unwrap().len(), 600_000);
    assert!(envelope.args.get("workspaceId").is_none());
    // Parameters already in the envelope keep any binary frame, which normalization refuses.
    let mut envelope = Envelope { id: 2, command: "actions_run".into(), args: json!({"action":"library.file.text.save","params":{}}), binary_length: 0, headers: Default::default() };
    let mut binary = b"{}".to_vec();
    binary_params(&mut envelope, &mut binary);
    assert!(normalize(&mut envelope, &binary, &key_plugin::Plugins::none()).is_err());
    // Legacy commands never change.
    let mut envelope = Envelope { id: 3, command: "file_text_save".into(), args: json!({}), binary_length: 0, headers: Default::default() };
    let mut binary = b"{}".to_vec();
    binary_params(&mut envelope, &mut binary);
    assert_eq!(binary, b"{}");
}

#[test]
fn actions_folders_documents_and_source_moves_match_the_legacy_commands() {
    with_workspace_action_host(false, |_, legacy, reply| {
        let run = |action: &str, params: Value| ok(reply, action, params);
        let files = outside();
        std::fs::create_dir(files.path().join("sub")).unwrap();
        std::fs::write(files.path().join("sub/note.md"), "# Heading\n\nBody").unwrap();
        std::fs::write(files.path().join("paper.txt"), "text").unwrap();
        let folder = run("library.folder.link", json!({"path":files.path()}));
        let id = folder["id"].as_str().unwrap().to_string();
        assert_eq!(run("library.folder.list", json!({})), legacy("store_linked_folders", json!({})));
        assert_eq!(run("library.folder.list", json!({})).as_array().unwrap().len(), 1);
        for dir in [json!(null), json!(""), json!("sub")] {
            assert_eq!(run("library.folder.entries", json!({"folderId":id,"dir":dir})), legacy("store_linked_entries", json!({"folderId":id,"dir":dir})));
        }
        let note = run("library.file.at", json!({"folderId":id,"path":"sub/note.md"}));
        let file = note["id"].as_str().unwrap().to_string();
        assert_eq!(run("library.file.get", json!({"id":file})), legacy("store_linked_file", json!({"id":file})));
        assert_eq!(run("library.file.get", json!({"id":"missing"})), Value::Null);
        assert_eq!(run("library.file.read", json!({"id":file}))["text"], "# Heading\n\nBody");
        assert_eq!(run("library.file.prioritize", json!({"id":file})), json!(true));
        let stale = reply("library.file.write", json!({"id":file,"text":"lost","expectedMtime":1}));
        assert_eq!(stale["ok"], false);
        assert_eq!(std::fs::read_to_string(files.path().join("sub/note.md")).unwrap(), "# Heading\n\nBody");
        run("library.file.write", json!({"id":file,"text":"# New"}));
        assert_eq!(std::fs::read_to_string(files.path().join("sub/note.md")).unwrap(), "# New");
        let text = run("library.file.at", json!({"folderId":id,"path":"paper.txt"}))["id"].clone();
        assert_eq!(reply("library.file.openPdf", json!({"id":text}))["error"]["message"], "Not a PDF");
        // Tracking off and on again, then a sync of named paths.
        let off = run("library.folder.set", json!({"id":id,"tracked":false}));
        assert_eq!(off["tracked"], false);
        assert_eq!(run("library.folder.set", json!({"id":id,"tracked":true,"indexed":null}))["tracked"], true);
        std::fs::write(files.path().join("added.md"), "new").unwrap();
        let report = run("library.folder.sync", json!({"id":id,"paths":["added.md"]}));
        assert!(report.is_object(), "{report}");
        assert!(run("library.folder.entries", json!({"folderId":id}))["files"].as_array().unwrap().iter().any(|f| f["name"] == "added.md"));
        // Documents: a path inside the folder is its linked file; outside, null.
        let path = files.path().join("sub/note.md");
        assert_eq!(run("library.document.file", json!({"path":path}))["id"], file.as_str());
        assert_eq!(run("library.document.file", json!({"path":"/nowhere/x.docx"})), Value::Null);
        assert_eq!(run("library.document.source", json!({"path":path})), legacy("store_document_source", json!({"path":path})));
        let documents = run("library.documents.folder", json!({}));
        assert_eq!(documents["tracked"], true);
        assert_eq!(run("library.documents.folder", json!({}))["id"], documents["id"]);
        run("library.folder.unlink", json!({"id":id}));
        assert!(run("library.folder.list", json!({})).as_array().unwrap().iter().all(|f| f["id"] != id.as_str()));

        // The source move: a work goes in, a second arrival with other details records conflicts.
        let moved = run("library.source.ingest", json!({"candidate":{"title":"Moved work","doi":"10.1234/moved","year":2020},"origin":{"kind":"test"},"target":{"to":"library"}}));
        let source = moved["sourceId"].as_str().or(moved["id"].as_str()).map(str::to_string).unwrap_or_else(|| panic!("{moved}"));
        let again = legacy("source_ingest", json!({"candidate":{"title":"Moved work (revised)","doi":"10.1234/moved","year":2021},"origin":{"kind":"test"}}));
        assert!(again.is_object());
        assert_eq!(run("library.source.origins", json!({"id":source})), legacy("source_origins", json!({"id":source})));
        let proposal = run("library.source.conflicts", json!({"id":source}));
        assert_eq!(proposal, legacy("source_conflicts", json!({"id":source})));
        assert_eq!(run("library.source.conflictCounts", json!({"ids":[source]})), legacy("source_conflict_counts", json!({"ids":[source]})));
        let resolved = run("library.source.resolveConflicts", json!({"id":source,"apply":{},"dismiss":["title","year"]}));
        assert!(resolved.is_object(), "{resolved}");
        assert_eq!(run("library.source.conflictCounts", json!({"ids":[source]})), legacy("source_conflict_counts", json!({"ids":[source]})));
    });
}

#[test]
fn actions_workspace_entries_and_project_folders_match_the_legacy_commands() {
    with_workspace_action_host(true, |_, legacy, reply| {
        let run = |action: &str, params: Value| ok(reply, action, params);
        assert_eq!(run("library.entries.list", json!({})), legacy("workspace_entries", json!({})));
        let saved = run("library.entries.save", json!({"sourceType":"web","title":"Saved page","url":"https://example.test","content":"Body","properties":{"flag":false}}));
        let id = saved["id"].as_str().unwrap().to_string();
        assert_eq!(run("library.entries.get", json!({"id":id})), legacy("workspace_entry", json!({"id":id})));
        let list = run("library.entries.list", json!({"query":"Saved","limit":5,"offset":0}));
        assert_eq!(list, legacy("workspace_entries", json!({"query":"Saved","limit":5,"offset":0})));
        assert_eq!(list["total"], 1);
        let stale = reply("library.entries.save", json!({"id":id,"sourceType":"web","title":"Lost","expectedRevision":99}));
        assert_eq!(stale["ok"], false);
        assert_eq!(run("library.entries.get", json!({"id":id}))["title"], "Saved page");
        let project = run("library.project.create", json!({"name":"Folders"}));
        let files = outside();
        let link = run("library.projectFolders.link", json!({"projectId":project["id"],"path":files.path()}));
        assert_eq!(run("library.projectFolders.list", json!({})), legacy("workspace_linked_folders", json!({})));
        let scan = run("library.projectFolders.scan", json!({"id":link["id"],"maxEntries":10}));
        assert!(scan.is_object(), "{scan}");
    });
}

#[test]
fn actions_naming_mirror_and_markdown_export_match_the_legacy_commands() {
    with_workspace_action_host(false, |_, legacy, reply| {
        let run = |action: &str, params: Value| ok(reply, action, params);
        let source = run("library.source.create", json!({"source":{"kind":"reference","title":"Exported work","indexStatus":"metadata","year":2021,"creators":[{"family":"Hopper","given":"Grace"}]}}))["id"].as_str().unwrap().to_string();
        let rules = run("library.fileNames.rules", json!({}));
        assert_eq!(rules, legacy("store_file_naming", json!({})));
        let mut changed = rules["rules"].clone();
        changed["template"] = json!("{year} {title}");
        let saved = run("library.fileNames.saveRules", json!({"rules":changed}));
        assert_eq!(saved["rules"]["template"], "{year} {title}");
        assert_eq!(saved["default"], rules["default"]);
        assert_eq!(run("library.fileNames.rules", json!({}))["rules"]["template"], "{year} {title}");
        assert_eq!(run("library.fileNames.preview", json!({"ids":[source]})), legacy("store_file_naming_preview", json!({"ids":[source]})));
        assert_eq!(run("library.fileNames.readableNames", json!({"ids":[source]})), legacy("store_file_readable_names", json!({"ids":[source]})));
        assert_eq!(run("library.fileNames.renamePlan", json!({"ids":[source]})), legacy("store_file_rename_plan", json!({"ids":[source]})));
        let applied = reply("library.fileNames.renameApply", json!({"renames":[]}));
        assert_eq!(applied["ok"].clone(), json!(legacy_ok(legacy, "store_file_rename_apply", json!({"renames":[]}))));
        let mirror = run("library.fileMirror.get", json!({}));
        assert_eq!(mirror, legacy("store_file_mirror_config", json!({})));
        let off = run("library.fileMirror.configure", json!({"config":{"enabled":false,"folder":null,"byCollection":true}}));
        assert_eq!(off["config"]["byCollection"], true);
        assert_eq!(run("library.fileMirror.get", json!({}))["config"]["byCollection"], true);

        // Markdown export into a real folder, then its status, preview and a one-shot render.
        // (Citation keys come from org.key.citations, which main starts with each host.)
        legacy("store_citation_key_pattern", json!({}));
        let folder = outside();
        let config = run("library.export.markdown.config", json!({}));
        assert_eq!(config, legacy("store_md_export_config", json!({})));
        let mut next = config["config"].clone();
        next["folder"] = json!(folder.path());
        let configured = run("library.export.markdown.configure", json!({"config":next}));
        assert_eq!(configured["config"]["folder"], json!(folder.path()));
        assert_eq!(run("library.export.markdown.preview", json!({"sourceId":source})), legacy("store_md_export_preview", json!({"sourceId":source})));
        let summary = run("library.export.markdown.run", json!({"ids":[source],"force":true}));
        assert!(summary.is_object(), "{summary}");
        assert!(std::fs::read_dir(folder.path()).unwrap().count() > 0, "{summary}");
        assert_eq!(run("library.export.markdown.status", json!({})), legacy("store_md_export_status", json!({})));
        let render = reply("library.export.markdown.render", json!({"ids":[source]}));
        assert_eq!(render["ok"], json!(legacy_ok(legacy, "store_md_export_render", json!({"ids":[source]}))));
        if render["ok"] == true {
            assert_eq!(render["result"], legacy("store_md_export_render", json!({"ids":[source]})));
        }
        let empty = reply("library.export.markdown.render", json!({"ids":["missing"]}));
        assert_eq!(empty["error"]["message"], "No highlights to export");
        assert_eq!(run("library.export.markdown.restore", json!({})), legacy("store_md_export_restore", json!({})));
    });
}

pub(crate) fn legacy_ok(legacy: &dyn Fn(&str, Value) -> Value, command: &str, args: Value) -> bool {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| legacy(command, args))).is_ok()
}

#[test]
fn actions_file_imports_match_the_legacy_commands() {
    with_workspace_action_host(false, |_, legacy, reply| {
        let run = |action: &str, params: Value| ok(reply, action, params);
        legacy("store_index_control", json!({"action":"pause"}));
        let folder = outside();
        // Files added to the library, and a file attached to a source.
        let note = folder.path().join("notes.md");
        std::fs::write(&note, "# Notes\n\nText").unwrap();
        let added = reply("library.import.files", json!({"paths":[note]}));
        assert_eq!(added["ok"], json!(legacy_ok(legacy, "store_import_files", json!({"paths":[folder.path().join("notes.md")]}))), "{added}");
        let source = run("library.source.create", json!({"source":{"kind":"reference","title":"Attach here","indexStatus":"metadata"}}))["id"].as_str().unwrap().to_string();
        let attach = reply("library.source.attachFile", json!({"id":source,"path":folder.path().join("missing.pdf")}));
        assert_eq!(attach["ok"], false);
    });
}

#[test]
fn browser_full_text_capture_attaches_through_typed_actions() {
    with_workspace_action_host(false, |_, legacy, reply| {
        let run = |action: &str, params: Value| ok(reply, action, params);
        // An article saved with its details only, its page waiting beside it.
        let article = run("library.source.ingest", json!({"candidate":{"title":"Work","doi":"10.1234/work"},"origin":{"kind":"test"},"target":{"to":"library"}}));
        let id = article["sourceId"].as_str().or(article["id"].as_str()).unwrap().to_string();
        legacy("store_structure_hint", json!({"id":id,"html":"<html><body><header>Journal</header><main><h1>Work</h1><p>Abstract only</p></main></body></html>","url":"https://e.org/work"}));
        // No PDF came: the kept page becomes its full text, the whole page since it is a landing page.
        let page = run("library.web.attachFullText", json!({"id":id,"kind":"page","url":"https://e.org/work","reason":"no-pdf"}));
        assert_eq!(page["capture"]["mode"], "page");
        assert_eq!(page["capture"]["reason"], "no-pdf");
        assert_eq!(page["source"]["kind"], "web");
        assert_eq!(page["source"]["properties"]["fullTextCapture"]["kind"], "page");
        // The page is gone after use; a retry without a page says what to do.
        let again = reply("library.web.attachFullText", json!({"id":id,"kind":"page","url":"https://e.org/work"}));
        assert!(again["error"]["message"].as_str().unwrap().contains("Open it in the browser"));
        // A later PDF takes over as the full text; the page stays as another one.
        let dir = tempfile::tempdir().unwrap();
        let pdf = dir.path().join("Article.pdf");
        std::fs::write(&pdf, b"%PDF-1.4\n%fixture\n").unwrap();
        let attached = run("library.web.attachFullText", json!({"id":id,"kind":"pdf","url":"https://e.org/work.pdf","path":pdf}));
        assert_eq!(attached["source"]["kind"], "pdf");
        assert_eq!(attached["fullTexts"].as_array().unwrap().len(), 2);
        assert_eq!(attached["source"]["properties"]["fullTextCapture"]["kind"], "pdf");
        assert!(attached["source"]["properties"]["fullTextCapture"]["reason"].is_null());
        std::fs::write(&pdf, b"<html>Sign in</html>").unwrap();
        assert_eq!(reply("library.web.attachFullText", json!({"id":id,"kind":"pdf","url":"https://e.org/x","path":pdf}))["ok"], false);

    });
}
