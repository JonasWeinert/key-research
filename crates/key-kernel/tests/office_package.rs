//! Turning Office (org.key.office, a core package: plugins/org.key.office) off and on
//! (docs/architecture/plugin-packages.md, "Disabling"). Its actions run in main's office host
//! (`Route::Office`). The kernel refuses the ones it owns while it is off and allows them again
//! when it is on; the engine-level names the kernel owns (`office.engine.*`, `office.batch.run`,
//! `office.host.capabilities`) still route, and main answers them that Office is off. The library,
//! notes, citations and the rest of the app keep working: documents stay files in the library.
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, Grant, Kernel, PluginState, Registry, Route};
use serde_json::{Value, json};
use std::path::PathBuf;

const OFFICE: &str = "org.key.office";

fn kernel() -> Kernel {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins/first-party");
    let registry = Registry::load_dir(&dir).unwrap();
    assert!(registry.issues.is_empty(), "{:?}", registry.issues);
    let office = registry.manifest(OFFICE).expect("Office's package manifest sits beside the first-party ones");
    assert_eq!(serde_json::to_value(&office.layer).unwrap(), json!("core"));
    assert_eq!(office.name, "Office", "the placeholder reads “Office is turned off”");
    Kernel::new(registry, Audit::memory(), None)
}

fn decide(k: &mut Kernel, action: &str, params: Value) -> (Option<Route>, Option<String>, String) {
    let mut call: Call = serde_json::from_value(json!({"caller": Caller::Ui { window_id: 1 }, "action": action, "params": params, "workspaceId": "w1"})).unwrap();
    call.grant = Some(Grant { workspace_ids: Some(vec!["w1".into()]), ..Grant::person() });
    let d = k.decide(call);
    let verdict = match d.verdict {
        Verdict::Refuse { code, .. } => code,
        Verdict::Confirm { .. } => "confirm".into(),
        Verdict::Allow => "allow".into(),
    };
    (d.route, d.owner, verdict)
}

/// Office's own actions, by the patterns its manifest owns.
const OWNED: &[(&str, &str)] = &[
    ("office.document.info", r#"{"doc":1}"#),
    ("office.text.find", r#"{"doc":1,"text":"sleep"}"#),
    ("office.slide.add", r#"{"doc":1}"#),
    ("office.style.apply", r#"{"doc":1,"style":"Heading1"}"#),
    ("office.citation.insert", r#"{"doc":1}"#),
    ("office.bibliography.insert", r#"{"doc":1}"#),
];

fn params(raw: &str) -> Value {
    let mut p: Value = serde_json::from_str(raw).unwrap();
    p["workspaceId"] = json!("w1");
    p
}

#[test]
fn office_is_refused_while_it_is_off_and_restored_when_on() {
    let mut k = kernel();
    for (action, raw) in OWNED {
        let (route, owner, _) = decide(&mut k, action, params(raw));
        assert_eq!((route, owner.as_deref()), (Some(Route::Office), Some(OFFICE)), "{action}");
    }

    let off = k.disable(OFFICE).unwrap();
    assert_eq!(off, vec![OFFICE.to_string()], "nothing depends on Office");
    assert_eq!(k.registry.state(OFFICE), Some(PluginState::Disabled));
    for (action, raw) in OWNED {
        assert_eq!(decide(&mut k, action, params(raw)).2, "plugin_disabled", "{action}");
    }
    // The kernel's engine-level names still route to main, which says Office is off.
    for action in ["office.engine.command", "office.batch.run", "office.host.capabilities"] {
        let (route, owner, _) = decide(&mut k, action, json!({"workspaceId": "w1"}));
        assert_eq!((route, owner.as_deref()), (Some(Route::Office), Some("org.key.kernel")), "{action}");
    }
    // The rest of the app: the library (documents are files in it), notes and citations.
    for action in ["library.source.list", "note.list", "library.cite.render", "workspace.get"] {
        assert_ne!(decide(&mut k, action, json!({"workspaceId": "w1"})).2, "plugin_disabled", "{action}");
    }

    let on = k.enable(OFFICE).unwrap();
    assert_eq!(on, vec![OFFICE.to_string()]);
    for (action, raw) in OWNED {
        assert_ne!(decide(&mut k, action, params(raw)).2, "plugin_disabled", "{action}");
    }
}
