//! Native OS services (plugins.md §2.11): each one's decision and audit path, the exact
//! instructions main's presenter gets, and the kernel's own calls through a fake platform.
use key_kernel::native::{FakePlatform, Instruction, Native, ShareItem, share_file_name};
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, Grant, Kernel, Registry};
use key_plugin_api::OsService;
use serde_json::{Value, json};
use std::path::PathBuf;

fn kernel() -> Kernel {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins/first-party");
    Kernel::new(Registry::load_dir(&dir).unwrap(), Audit::memory(), None)
}

fn native(root: &std::path::Path) -> Native {
    Native::new(Box::new(FakePlatform::default()), root.join("key-share"))
}

fn call(caller: Caller, action: &str, params: Value) -> Call {
    serde_json::from_value(json!({"caller": caller, "action": action, "params": params})).unwrap()
}

const UI: Caller = Caller::Ui { window_id: 1 };

/// An approved decision for the person's window.
fn approve(k: &mut Kernel, action: &str, params: Value) -> u64 {
    let d = k.decide(call(UI, action, params));
    assert_eq!(d.verdict, Verdict::Allow, "{action}");
    d.id
}

fn os_audit(k: &Kernel) -> Vec<(String, String)> {
    k.audit.recent(None, 500).into_iter().filter(|e| e.kind == "os").map(|e| (e.subject, e.outcome)).collect()
}

#[test]
fn open_and_save_panels_are_built_by_the_kernel_and_their_results_audited() {
    let tmp = tempfile::tempdir().unwrap();
    let (mut k, mut n) = (kernel(), native(tmp.path()));
    let request = json!({"title": "Add sources", "multiple": true, "kinds": [{"name": "PDFs", "extensions": ["pdf", ".PDF", "bad ext", "../x"]}]});
    let d = approve(&mut k, "os.dialog.open", request.clone());
    let p = n.prepare(&mut k, d, request.clone()).unwrap();
    let Instruction::OpenPanel { title, filters, properties, .. } = &p.instruction else { panic!() };
    assert_eq!(title.as_deref(), Some("Add sources"));
    assert_eq!(properties, &["openFile", "multiSelections"]);
    let filters = filters.as_ref().unwrap();
    assert_eq!(filters[0].extensions, ["pdf", "PDF"], "unsafe extensions are dropped");
    assert_eq!(filters[1].name, "All files");
    // The decision opens one ticket only.
    assert!(n.prepare(&mut k, d, request).unwrap_err().contains("already used"));
    let answer = n.finish(&mut k, p.ticket, json!({"paths": ["/tmp/a.pdf", "relative.pdf", "/x\u{0}y"]})).unwrap();
    assert_eq!(answer, json!({"paths": ["/tmp/a.pdf"]}), "only absolute paths come back");
    assert!(n.finish(&mut k, p.ticket, json!({})).is_err(), "a ticket closes once");

    let folders = json!({"title": "Link a folder", "buttonLabel": "Link Folder", "folders": "only", "kinds": [{"extensions": ["pdf"]}]});
    let d = approve(&mut k, "os.dialog.open", folders.clone());
    let Instruction::OpenPanel { properties, filters, button_label, .. } = n.prepare(&mut k, d, folders).unwrap().instruction else { panic!() };
    assert_eq!(properties, ["openDirectory", "createDirectory"]);
    assert!(filters.is_none() && button_label.as_deref() == Some("Link Folder"));

    let save = json!({"title": "Export", "defaultPath": "Report.docx", "kinds": [{"name": "Word", "extensions": ["docx"]}]});
    let d = approve(&mut k, "os.dialog.save", save.clone());
    let p = n.prepare(&mut k, d, save).unwrap();
    let Instruction::SavePanel { default_path, properties, .. } = &p.instruction else { panic!() };
    assert_eq!(default_path.as_deref(), Some("Report.docx"));
    assert_eq!(properties, &["createDirectory", "showOverwriteConfirmation"]);
    let Instruction::SavePanel { filters, .. } = &p.instruction else { panic!() };
    assert_eq!(filters.as_ref().unwrap().len(), 2);
    assert_eq!(n.finish(&mut k, p.ticket, json!({"path": null})).unwrap(), json!({"path": null}));

    let only = json!({"kinds": [{"name": "Word", "extensions": ["docx"]}], "allFiles": false});
    let d = approve(&mut k, "os.dialog.save", only.clone());
    let Instruction::SavePanel { filters, .. } = n.prepare(&mut k, d, only).unwrap().instruction else { panic!() };
    assert_eq!(filters.unwrap().len(), 1, "no All files when the caller says so");

    let bad = json!({"defaultPath": "../../etc"});
    let d = approve(&mut k, "os.dialog.open", bad.clone());
    assert!(n.prepare(&mut k, d, bad).is_err());
    let audit = os_audit(&k);
    assert!(audit.contains(&("os.dialog.open".into(), "presented".into())));
    assert!(audit.contains(&("os.dialog.open".into(), "chosen".into())));
    assert!(audit.contains(&("os.dialog.save".into(), "canceled".into())));
    assert!(audit.contains(&("os.dialog.open".into(), "error".into())));
    // Paths are never written to the audit log.
    assert!(!serde_json::to_string(&k.audit.recent(None, 500)).unwrap().contains("a.pdf"));
}

#[test]
fn nothing_is_presented_without_an_approved_decision_for_that_service() {
    let tmp = tempfile::tempdir().unwrap();
    let (mut k, mut n) = (kernel(), native(tmp.path()));
    assert!(n.prepare(&mut k, 999, json!({})).unwrap_err().contains("did not approve"));
    let other = approve(&mut k, "library.summary.get", json!({"workspaceId": "w1"}));
    assert!(n.prepare(&mut k, other, json!({})).unwrap_err().contains("was for library.summary.get"));
    // A refused decision opens nothing: a plugin without the os [dialogs] permission.
    let mut plugin = call(Caller::Plugin { plugin_id: "org.key.feeds".into() }, "os.dialog.open", json!({}));
    plugin.workspace_id = None;
    let d = k.decide(plugin);
    assert!(matches!(d.verdict, Verdict::Refuse { .. }));
    assert!(n.prepare(&mut k, d.id, json!({})).is_err());
    // A decision whose result is in is closed.
    let d = approve(&mut k, "os.dialog.save", json!({}));
    k.complete(d, "ok", None).unwrap();
    assert!(n.prepare(&mut k, d, json!({})).is_err());
}

#[test]
fn sealed_dialogs_and_drag_out_always_ask_external_callers_first() {
    let tmp = tempfile::tempdir().unwrap();
    let root = std::fs::canonicalize(tmp.path()).unwrap().to_string_lossy().into_owned();
    let mut k = kernel();
    let mut grant = Grant::agent_session("w1", Some(&root));
    grant.preapproved_destructive = true;
    for action in ["os.dialog.open", "os.drag.start"] {
        let mut c = call(Caller::Api { client_id: "c".into() }, action, json!({"paths": [root]}));
        c.grant = Some(grant.clone());
        let d = k.decide(c.clone());
        assert!(matches!(d.verdict, Verdict::Confirm { ref reason, .. } if reason == "sealed"), "{action}: {:?}", d.verdict);
        c.confirmed = true;
        assert_eq!(k.decide(c).verdict, Verdict::Allow);
    }
}

#[test]
fn share_sheets_offer_one_kind_and_the_kernel_owns_the_copies() {
    let tmp = tempfile::tempdir().unwrap();
    let (mut k, mut n) = (kernel(), native(tmp.path()));
    let file = tmp.path().join("a.pdf");
    std::fs::write(&file, b"%PDF").unwrap();
    let file = file.to_string_lossy().into_owned();
    let request = json!({"paths": [file, "/nope/missing.pdf"], "urls": ["https://example.org", "javascript:alert(1)"], "texts": ["hi"], "x": 10.4, "y": 20.6});
    let d = approve(&mut k, "os.share.show", request.clone());
    let p = n.prepare(&mut k, d, request).unwrap();
    assert_eq!(p.instruction, Instruction::Share { item: ShareItem::FilePaths(vec![file.clone()]), x: Some(10), y: Some(21) });
    n.finish(&mut k, p.ticket, json!({"shown": true})).unwrap();

    let links = json!({"urls": ["javascript:alert(1)", "https://example.org/a", "key://item/1"], "texts": ["t"]});
    let d = approve(&mut k, "os.share.show", links.clone());
    let Instruction::Share { item, x, .. } = n.prepare(&mut k, d, links).unwrap().instruction else { panic!() };
    assert_eq!(item, ShareItem::Urls(vec!["https://example.org/a".into(), "key://item/1".into()]));
    assert_eq!(x, None);

    let missing = json!({"paths": ["/nope/missing.pdf"]});
    let d = approve(&mut k, "os.share.show", missing.clone());
    assert!(n.prepare(&mut k, d, missing).unwrap_err().contains("not where Key last saw it"));
    let d = approve(&mut k, "os.share.show", json!({}));
    assert!(n.prepare(&mut k, d, json!({})).unwrap_err().contains("nothing to share"));

    // A note's Markdown: the kernel writes the copy, and it goes once the sheet closed.
    let note = json!({"textFile": {"text": "# Note", "name": "My: note/1", "extension": "md"}});
    let d = approve(&mut k, "os.share.show", note.clone());
    let p = n.prepare(&mut k, d, note).unwrap();
    let Instruction::Share { item: ShareItem::FilePaths(files), .. } = &p.instruction else { panic!() };
    assert!(files[0].ends_with("/My note 1.md"), "{}", files[0]);
    assert!(files[0].starts_with(&n.share_root().to_string_lossy().into_owned()));
    assert_eq!(std::fs::read_to_string(&files[0]).unwrap(), "# Note");
    n.finish(&mut k, p.ticket, json!({"shown": true})).unwrap();
    assert!(std::path::Path::new(&files[0]).exists(), "kept a while for Mail and AirDrop");
    n.expire(u64::MAX);
    assert!(!std::path::Path::new(&files[0]).exists());

    // A document copy: main exports into the path the kernel gives it.
    let d = approve(&mut k, "os.share.show", json!({}));
    let path = n.copy_path(&mut k, d, "Draft", "docx").unwrap();
    assert!(path.ends_with("/Draft.docx"));
    std::fs::write(&path, b"doc").unwrap();
    let p = n.prepare(&mut k, d, json!({"paths": [path]})).unwrap();
    n.clear();
    assert!(!std::path::Path::new(&path).exists(), "quit removes every copy");
    assert!(n.finish(&mut k, p.ticket, json!({})).is_err());
    assert_eq!(share_file_name("", "pdf"), "Untitled.pdf");
    assert_eq!(share_file_name("Paper.PDF", "pdf"), "Paper.PDF");
    assert!(os_audit(&k).contains(&("os.share.show".into(), "closed".into())));
}

#[test]
fn stale_share_copies_are_swept_at_start() {
    let tmp = tempfile::tempdir().unwrap();
    let mut n = native(tmp.path());
    std::fs::create_dir_all(n.share_root().join("share-old")).unwrap();
    assert_eq!(n.sweep(0), 1);
    assert!(!n.share_root().join("share-old").exists());
}

#[test]
fn drags_carry_only_existing_files_inside_the_grant() {
    let tmp = tempfile::tempdir().unwrap();
    let (mut k, mut n) = (kernel(), native(tmp.path()));
    let file = tmp.path().join("b.txt");
    std::fs::write(&file, b"b").unwrap();
    let file = file.to_string_lossy().into_owned();
    let request = json!({"paths": [file, "/nope/x"]});
    let d = approve(&mut k, "os.drag.start", request.clone());
    let p = n.prepare(&mut k, d, request).unwrap();
    assert_eq!(p.instruction, Instruction::Drag { files: vec![file.clone()] });
    n.finish(&mut k, p.ticket, json!({})).unwrap();
    // An agent's drag of a file outside its folder is refused by the decision.
    k.open_agent("s1", "w1", Some("/var/empty"));
    let mut c = call(Caller::Agent { session_id: "s1".into() }, "os.drag.start", json!({"paths": [file]}));
    c.workspace_id = Some("w1".into());
    assert!(matches!(k.decide(c).verdict, Verdict::Refuse { ref code, .. } if code == "scope_denied"));
}

#[test]
fn notifications_are_posted_by_the_presenter_and_withdrawn_by_id() {
    let tmp = tempfile::tempdir().unwrap();
    let (mut k, mut n) = (kernel(), native(tmp.path()));
    let post = json!({"title": "  No PDF found, page saved  ", "body": "x".repeat(900)});
    let d = approve(&mut k, "os.notification.post", post.clone());
    let p = n.prepare(&mut k, d, post).unwrap();
    let Instruction::Notification { id, title, body, silent, .. } = p.instruction.clone() else { panic!() };
    assert_eq!(title, "No PDF found, page saved");
    assert_eq!(body.unwrap().len(), 400);
    assert!(!silent);
    let d = approve(&mut k, "os.notification.withdraw", json!({"id": id}));
    assert_eq!(n.prepare(&mut k, d, json!({"id": id})).unwrap().instruction, Instruction::Withdraw { id: id.clone() });
    let d = approve(&mut k, "os.notification.withdraw", json!({"id": id}));
    assert!(n.prepare(&mut k, d, json!({"id": id})).is_err(), "withdrawn once");
    assert_eq!(n.finish(&mut k, p.ticket, json!({"clicked": true})).unwrap(), json!({"clicked": true}));
    let d = approve(&mut k, "os.notification.post", json!({"title": " "}));
    assert!(n.prepare(&mut k, d, json!({"title": " "})).is_err());
    assert!(os_audit(&k).contains(&("os.notification.post".into(), "clicked".into())));
    // A plugin needs os [notifications].
    let c = call(Caller::Plugin { plugin_id: "org.key.feeds".into() }, "os.notification.post", json!({"title": "t"}));
    assert!(matches!(k.decide(c).verdict, Verdict::Refuse { .. }));
}

#[test]
fn mail_compose_is_validated_and_performed_by_the_kernel() {
    let tmp = tempfile::tempdir().unwrap();
    let (mut k, mut n) = (kernel(), native(tmp.path()));
    let file = tmp.path().join("paper.pdf");
    std::fs::write(&file, b"%PDF").unwrap();
    let mail = json!({"to": ["a@example.org"], "subject": "Paper\nattached", "body": "Here.", "attachments": [file.to_string_lossy()]});
    let d = approve(&mut k, "os.mail.compose", mail.clone());
    assert_eq!(n.compose_mail(&mut k, d, mail).unwrap(), json!({"composed": true}));
    let calls = n.platform.recorded();
    assert_eq!(calls[0]["mail"]["subject"], "Paper attached");
    assert_eq!(calls[0]["mail"]["attachments"][0], file.to_string_lossy().as_ref());
    for bad in [json!({"to": ["not an address"]}), json!({"to": ["a@b.c; d@e.f"]}), json!({"attachments": ["/nope/x.pdf"]})] {
        let d = approve(&mut k, "os.mail.compose", bad.clone());
        assert!(n.compose_mail(&mut k, d, bad).is_err());
    }
    let d = approve(&mut k, "os.dialog.open", json!({}));
    assert!(n.compose_mail(&mut k, d, json!({})).is_err(), "a decision for another service");
    assert!(os_audit(&k).contains(&("os.mail.compose".into(), "ok".into())));
    assert!(os_audit(&k).contains(&("os.mail.compose".into(), "error".into())));
}

#[test]
fn system_services_run_on_text_through_the_platform() {
    let tmp = tempfile::tempdir().unwrap();
    let (mut k, mut n) = (kernel(), native(tmp.path()));
    let d = approve(&mut k, "os.services.invoke", json!({}));
    let out = n.invoke_service(&mut k, d, json!({"service": "Make New Sticky Note", "text": "hello"})).unwrap();
    assert_eq!(out, json!({"text": "hello"}));
    let d = approve(&mut k, "os.services.invoke", json!({}));
    assert!(n.invoke_service(&mut k, d, json!({"service": ""})).is_err());
    let mut grant = Grant::person();
    grant.os.retain(|s| *s != OsService::SystemServices);
    let mut c = call(Caller::Api { client_id: "c".into() }, "os.services.invoke", json!({}));
    c.grant = Some(grant);
    assert!(matches!(k.decide(c).verdict, Verdict::Refuse { ref message, .. } if message.contains("systemServices")));
}
