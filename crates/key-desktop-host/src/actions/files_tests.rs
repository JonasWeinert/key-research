//! Item 13: typed file, terminal, media, import and citation actions on a real host,
//! compared with the legacy commands they adapt.
use super::tests::with_workspace_action_host;
use super::{binary_params, normalize};
use crate::ipc::Envelope;
use serde_json::{Value, json};

/// Linked folders must lie outside the workspace, whose root is the temporary directory's parent.
pub(super) fn outside() -> tempfile::TempDir {
    tempfile::tempdir_in(std::env::current_exe().unwrap().parent().unwrap()).unwrap()
}

pub(super) fn ok(reply: &dyn Fn(&str, Value) -> Value, action: &str, params: Value) -> Value {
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

fn legacy_ok(legacy: &dyn Fn(&str, Value) -> Value, command: &str, args: Value) -> bool {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| legacy(command, args))).is_ok()
}

#[test]
fn actions_media_keep_state_captions_anchors_annotations_and_note_images_apart() {
    with_workspace_action_host(false, |root, legacy, reply| {
        let run = |action: &str, params: Value| ok(reply, action, params);
        let png = outside();
        let image = png.path().join("figure.png");
        // A 1×1 PNG.
        std::fs::write(&image, [137u8, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 15, 4, 0, 9, 251, 3, 253, 227, 85, 242, 156, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]).unwrap();
        let source = run("library.media.importFile", json!({"path":image,"title":"Figure"}));
        let id = source["id"].as_str().unwrap().to_string();
        assert_eq!(source["kind"], "image");
        let state = run("library.media.get", json!({"id":id}));
        assert_eq!(state, legacy("store_media_get", json!({"id":id})));
        let cues = run("library.media.parseCaptions", json!({"text":"WEBVTT\n\n00:01.000 --> 00:02.500\nHello"}));
        assert_eq!(cues, legacy("store_media_captions_parse", json!({"text":"WEBVTT\n\n00:01.000 --> 00:02.500\nHello"})));
        // Saving a media source's state reaches key-store (the legacy command was taken by the
        // note-image path, so imported captions were refused with "No image to save").
        let video = run("library.source.create", json!({"source":{"kind":"video","title":"Talk","indexStatus":"metadata"}}))["id"].as_str().unwrap().to_string();
        let mut media = run("library.media.get", json!({"id":video}))["media"].clone();
        media["duration"] = json!(10);
        media["captions"] = cues.clone();
        assert_eq!(run("library.media.save", json!({"id":video,"media":media})), json!({"saved":true}));
        assert_eq!(run("library.media.get", json!({"id":video}))["media"]["captions"], cues);
        assert_eq!(legacy("store_media_save", json!({"id":video,"media":media})), json!({"saved":true}));
        let bad = reply("library.media.save", json!({"id":id,"media":media.clone()}));
        assert_eq!(bad["error"]["message"], "Transcript is unordered or outside media duration");
        // The note-image path still takes a file and answers with its media/ address.
        let note_image = legacy("store_media_save", json!({"path":image,"name":"figure.png"}));
        assert!(note_image["src"].as_str().unwrap().starts_with("media/"), "{note_image}");
        assert!(root.join(note_image["src"].as_str().unwrap()).is_file());
        // Anchors, links and annotations.
        let anchor = run("library.media.parseAnchor", json!({"fragment":"region=0.1,0.1,0.2,0.2"}));
        assert_eq!(anchor, legacy("store_media_anchor_parse", json!({"fragment":"region=0.1,0.1,0.2,0.2"})));
        let link = run("library.media.link", json!({"id":id,"anchor":anchor}));
        assert_eq!(link, legacy("store_media_link", json!({"id":id,"anchor":anchor})));
        assert!(link.as_str().unwrap().starts_with("key://"));
        let note = json!({"id":"a1","anchor":anchor,"text":"Look here","color":null});
        let upsert = reply("library.media.annotations", json!({"id":id,"upserts":[note],"deleted":[]}));
        if upsert["ok"] == true {
            assert_eq!(run("library.media.get", json!({"id":id}))["annotations"].as_array().unwrap().len(), 1);
            run("library.media.annotations", json!({"id":id,"upserts":[],"deleted":["a1"]}));
            assert_eq!(run("library.media.get", json!({"id":id}))["annotations"], json!([]));
        } else {
            let legacy_upsert = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| legacy("store_media_annotations", json!({"id":id,"upserts":[note],"deleted":[]}))));
            assert!(legacy_upsert.is_err(), "{upsert}");
        }
        // Web metadata from HTML; nothing is fetched.
        let html = "<meta name=citation_title content=Article><meta name=citation_doi content=10.1234/x>";
        assert_eq!(run("library.web.metadata", json!({"url":"https://e.org","html":html})), legacy("store_web_meta_extract", json!({"url":"https://e.org","html":html})));
        assert_eq!(reply("library.source.importUrl", json!({"url":"not a url"}))["ok"], false);
    });
}

#[test]
fn actions_bibliography_keys_and_autoexports_match_the_legacy_commands() {
    with_workspace_action_host(false, |_, legacy, reply| {
        let run = |action: &str, params: Value| ok(reply, action, params);
        legacy("store_index_control", json!({"action":"pause"}));
        let bib = "@article{lovelace1843,\n  title = {Notes on the Analytical Engine},\n  author = {Lovelace, Ada},\n  year = {1843},\n  journal = {Scientific Memoirs}\n}\n";
        let preview = run("library.bibliography.preview", json!({"text":bib,"fileName":"refs.bib"}));
        assert_eq!(preview, legacy("store_biblio_preview", json!({"text":bib,"fileName":"refs.bib"})));
        let report = run("library.bibliography.import", json!({"text":bib,"fileName":"refs.bib"}));
        assert!(report["id"].is_string(), "{report}");
        assert_eq!(run("library.bibliography.progress", json!({})), Value::Null);
        assert_eq!(run("library.bibliography.history", json!({})), legacy("store_biblio_history", json!({})));
        let sources = run("library.source.list", json!({}));
        let id = sources["items"][0]["id"].as_str().unwrap().to_string();
        assert_eq!(sources["total"], 1);
        // Copy and export.
        for format in ["bibtex", "ris", "csl-json", "keys"] {
            assert_eq!(run("library.bibliography.copy", json!({"ids":[id],"format":format})), legacy("store_biblio_copy", json!({"ids":[id],"format":format})), "{format}");
        }
        let outside_work = json!([{"title":"Outside work","itemType":"article","year":2020}]);
        assert_eq!(run("library.bibliography.copy", json!({"sources":outside_work,"format":"bibtex"})), legacy("store_biblio_copy", json!({"sources":outside_work,"format":"bibtex"})));
        let exported = run("library.bibliography.export", json!({"format":"bibtex","scope":{"ids":[id]}}));
        assert_eq!(exported, legacy("store_biblio_export", json!({"format":"bibtex","scope":{"ids":[id]}})));
        assert_eq!(exported["count"], 1);
        let folder = outside();
        let file = folder.path().join("refs.bib");
        assert_eq!(run("library.bibliography.export", json!({"format":"bibtex","path":file}))["count"], 1);
        assert!(std::fs::read_to_string(&file).unwrap().contains("Analytical Engine"));
        let incoming = folder.path().join("incoming.bib");
        std::fs::write(&incoming, "@article{x,title={New}}").unwrap();
        assert_eq!(run("library.bibliography.upsert", json!({"existingPath":file,"incomingPath":incoming})), legacy("store_biblio_upsert", json!({"existingPath":file,"incomingPath":incoming})));
        // Citation keys: read, set (pinned), unpin, regenerate, pattern and preview.
        let key = run("library.citationKey.get", json!({"id":id}));
        assert_eq!(key, legacy("store_citation_key", json!({"id":id})));
        run("library.citationKey.set", json!({"id":id,"key":"ada1843"}));
        assert_eq!(run("library.citationKey.get", json!({"id":id})), legacy("store_citation_key", json!({"id":id})));
        assert!(run("library.citationKey.get", json!({"id":id})).to_string().contains("ada1843"));
        run("library.citationKey.pin", json!({"id":id,"pinned":false}));
        run("library.citationKey.regenerate", json!({"ids":[id]}));
        assert!(!run("library.citationKey.get", json!({"id":id})).to_string().contains("ada1843"));
        let pattern = run("library.citationKey.pattern", json!({}));
        assert_eq!(pattern, legacy("store_citation_key_pattern", json!({})));
        assert_eq!(run("library.citationKey.preview", json!({"pattern":"auth.lower + year"})), legacy("store_citation_key_preview", json!({"pattern":"auth.lower + year"})));
        let set = run("library.citationKey.setPattern", json!({"pattern":"auth + year","regenerate":true}));
        assert_eq!(set["pattern"], "auth + year");
        assert_eq!(run("library.citationKey.pattern", json!({}))["pattern"], "auth + year");
        // Automatic exports: add, run, list and remove.
        assert_eq!(run("library.autoExport.targets", json!({})), json!([]));
        let auto = folder.path().join("auto.bib");
        let saved = run("library.autoExport.save", json!({"target":{"id":"","collectionId":null,"path":auto,"format":"bibtex"}}));
        let target = saved["id"].as_str().map(str::to_string).unwrap_or_else(|| panic!("{saved}"));
        assert_eq!(run("library.autoExport.targets", json!({})), legacy("store_autoexport_targets", json!({})));
        let all = run("library.autoExport.run", json!({"id":target}));
        assert!(all.is_array(), "{all}");
        assert!(auto.is_file());
        assert_eq!(run("library.autoExport.remove", json!({"id":target})), json!(true));
        assert_eq!(run("library.autoExport.targets", json!({})), json!([]));
        // The import is undone as one step.
        let undone = run("library.bibliography.undo", json!({"id":report["id"]}));
        assert!(undone.is_object(), "{undone}");
        assert_eq!(run("library.source.list", json!({}))["total"], 0);
    });
}

#[test]
fn actions_citations_render_link_resolve_and_check_like_the_legacy_commands() {
    with_workspace_action_host(false, |_, legacy, reply| {
        let run = |action: &str, params: Value| ok(reply, action, params);
        let id = run("library.source.create", json!({"source":{"kind":"reference","title":"Cited work","indexStatus":"metadata","year":2019,"doi":"10.1234/cited","creators":[{"family":"Narang","given":"S."}]}}))["id"].as_str().unwrap().to_string();
        let citations = json!([{"items":[{"id":id,"locator":"4"}]}]);
        // Without links the handler sees no workspace and builds none; with links, the action's.
        let plain = run("library.cite.render", json!({"citations":citations,"bibliography":true}));
        assert_eq!(plain, legacy("store_cite_render", json!({"citations":citations,"bibliography":true})));
        assert_eq!(plain["hrefs"], json!([]));
        let linked = run("library.cite.render", json!({"citations":citations,"links":true}));
        assert_eq!(linked, legacy("store_cite_render", json!({"citations":citations,"workspaceId":"one"})));
        assert_eq!(linked["hrefs"].as_array().unwrap().len(), 1);
        assert_eq!(run("library.cite.render", json!({"ids":[id]})), legacy("store_cite_render", json!({"ids":[id]})));
        assert_eq!(run("library.cite.attribution", json!({"id":id,"page":"4"})), legacy("store_cite_attribution", json!({"id":id,"page":"4"})));
        assert_eq!(run("library.cite.items", json!({"ids":[id]})), legacy("store_cite_items", json!({"ids":[id]})));
        assert_eq!(run("library.cite.styles", json!({})), legacy("store_cite_styles", json!({})));
        let links = run("library.cite.links", json!({"citations":citations}));
        assert_eq!(links, legacy("store_cite_links", json!({"citations":citations,"workspaceId":"one"})));
        assert!(links[0].as_str().unwrap().starts_with("http"));
        let k = links[0].as_str().unwrap().split("k=").nth(1).unwrap().split('&').next().unwrap().to_string();
        for link in [format!("key://cite/doi%3A10.1234%2Fcited?k={k}&w=one"), format!("key://cite/doi%3A10.1234%2Fcited?k={k}&w=elsewhere")] {
            let resolved = run("library.cite.resolve", json!({"url":link}));
            assert_eq!(resolved, legacy("store_cite_resolve", json!({"url":link,"workspaceId":"one"})));
        }
        assert_eq!(reply("library.cite.resolve", json!({"url":"https://example.org"}))["error"]["message"], "Invalid citation deep link");
        let check = json!({"citations":[{"items":[{"id":id}]},{"items":[{"id":"missing"}]}],"bibliographyIds":[id]});
        let issues = run("library.cite.check", check.clone());
        assert_eq!(issues, legacy("store_cite_check", check));
        assert_eq!(run("library.cite.citedIn", json!({"id":id})), legacy("store_cited_in", json!({"id":id})));
        let bad = reply("library.cite.installStyle", json!({"xml":"<not-a-style/>"}));
        assert_eq!(bad["ok"], false);
        assert_eq!(reply("library.cite.installStyle", json!({}))["error"]["message"], "Give a style file or address");
    });
}

#[test]
fn actions_reference_managers_and_file_imports_match_the_legacy_commands() {
    with_workspace_action_host(false, |_, legacy, reply| {
        let run = |action: &str, params: Value| ok(reply, action, params);
        legacy("store_index_control", json!({"action":"pause"}));
        // Status reads answer exactly like their commands; nothing is set up yet.
        for (action, command) in [
            ("library.zotero.status", "store_zotero_status"),
            ("library.zotero.progress", "store_zotero_progress"),
            ("library.zotero.pluginStatus", "store_zotero_plugin_status"),
            ("library.endnote.status", "store_endnote_status"),
            ("library.endnote.progress", "store_endnote_progress"),
            ("library.bibFile.list", "store_bib_links"),
        ] {
            assert_eq!(run(action, json!({})), legacy(command, json!({})), "{action}");
        }
        // A Zotero folder without a database, and a missing EndNote library, fail the same way.
        let empty = outside();
        let zotero = reply("library.zotero.preview", json!({"dataDir":empty.path()}));
        assert_eq!(zotero["ok"], false);
        assert_eq!(legacy_ok(legacy, "store_zotero_preview", json!({"dataDir":empty.path()})), false);
        assert_eq!(reply("library.endnote.preview", json!({"path":empty.path().join("missing.enl")}))["ok"], false);
        assert_eq!(run("library.zotero.sync", json!({})), legacy("store_zotero_sync", json!({})));
        // A linked .bib file: link (imports it), pause, sync, unlink.
        let folder = outside();
        let bib = folder.path().join("refs.bib");
        std::fs::write(&bib, "@article{hopper1952,\n  title = {The Education of a Computer},\n  author = {Hopper, Grace},\n  year = {1952}\n}\n").unwrap();
        let link = run("library.bibFile.link", json!({"path":bib,"collectionId":null}));
        let id = link["id"].as_str().map(str::to_string).unwrap_or_else(|| panic!("{link}"));
        assert_eq!(run("library.source.list", json!({}))["total"], 1);
        assert_eq!(run("library.bibFile.list", json!({})), legacy("store_bib_links", json!({})));
        assert_eq!(run("library.bibFile.update", json!({"id":id,"paused":true}))["paused"], true);
        let synced = run("library.bibFile.sync", json!({"id":id,"force":true}));
        assert!(synced.is_object(), "{synced}");
        run("library.bibFile.unlink", json!({"id":id}));
        assert_eq!(run("library.bibFile.list", json!({}))["links"], json!([]));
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
fn browser_full_text_capture_and_video_transcripts_attach_through_typed_actions() {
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

        // A video's captions, parsed by Key, kept with their track.
        let video = run("library.source.ingest", json!({"candidate":{"kind":"video","title":"Talk","url":"https://vimeo.com/1"},"origin":{"kind":"test"},"target":{"to":"library"}}));
        let video = video["sourceId"].as_str().or(video["id"].as_str()).unwrap();
        let saved = run("library.media.attachTranscript", json!({"id":video,"text":"WEBVTT\n\n00:01.000 --> 00:02.000\nHello\n\n00:02.000 --> 00:03.000\nworld","format":"webvtt","provider":"vimeo","language":"en","label":"English","autoGenerated":false,"url":"https://vimeo.com/1","via":"track"}));
        assert_eq!(saved["cues"], 2);
        assert_eq!(saved["transcript"]["provider"], "vimeo");
        let media = run("library.media.get", json!({"id":video}));
        assert_eq!(media["media"]["captions"][1]["text"], "world");
        assert_eq!(media["media"]["transcript"]["language"], "en");
        assert_eq!(reply("library.media.attachTranscript", json!({"id":video,"text":"[]","format":"segments","provider":"youtube"}))["ok"], false);
        assert_eq!(run("library.media.parseCaptions", json!({"text":"[{\"start\":\"0:04\",\"text\":\"Hi\"}]","format":"segments"}))[0]["end"], 9.0);
    });
}
