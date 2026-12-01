//! Turning org.key.api and org.key.cli off and on (docs/architecture/plugin-packages.md,
//! "Disabling"). The kernel, over the real manifests in their packages, refuses the plugins'
//! callers while they are off and lets them back in when they are on; clients and their grants
//! (the kernel's, sealed) stay. The `key` binary reports both cases cleanly: no listener while the
//! API is off (Key isn't running, exit 3) and a refusal while the CLI is off (not allowed, exit 5).
//! Main's half (the listener stops and starts, pairing refused) is
//! plugins/org.key.api/tests/lifecycle.test.ts; the renderer's, plugins/org.key.*/tests/disable.test.tsx.
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, ClientKind, Grant, Kernel, PluginState, Registry};
use serde_json::json;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::process::Command;

fn kernel() -> Kernel {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../first-party");
    let registry = Registry::load_dir(&dir).unwrap();
    assert!(registry.issues.is_empty(), "{:?}", registry.issues);
    for id in ["org.key.api", "org.key.cli"] {
        assert!(registry.manifest(id).is_some(), "{id}'s manifest sits in its package beside the first-party ones");
    }
    Kernel::new(registry, Audit::memory(), None)
}

fn grant() -> Grant {
    Grant {
        read_only: false,
        workspace_ids: Some(vec!["w1".into()]),
        action_names: None,
        preapproved_destructive: false,
        os: vec![],
        open_external_url: false,
        file_roots: vec![],
    }
}

fn verdict(k: &mut Kernel, caller: &Caller) -> String {
    let call: Call = serde_json::from_value(json!({"caller": caller, "action": "library.summary.get", "params": {"workspaceId": "w1"}, "workspaceId": "w1"})).unwrap();
    match k.decide(call).verdict {
        Verdict::Refuse { code, .. } => code,
        Verdict::Confirm { .. } => "confirm".into(),
        Verdict::Allow => "allow".into(),
    }
}

#[test]
fn the_kernel_refuses_api_and_cli_callers_while_their_plugin_is_off() {
    let mut k = kernel();
    let (api, _) = k.issue_client("Research agent", grant(), ClientKind::Api).unwrap();
    let (cli, _) = k.issue_client("key on Mac", grant(), ClientKind::Cli).unwrap();
    let ui = Caller::Ui { window_id: 1 };
    assert_eq!((verdict(&mut k, &api.caller()), verdict(&mut k, &cli.caller())), ("allow".into(), "allow".into()));

    // The command line off: its callers and pairing are refused, API clients and the app are not.
    assert_eq!(k.disable("org.key.cli").unwrap(), ["org.key.cli"]);
    assert_eq!(k.registry.state("org.key.cli"), Some(PluginState::Disabled));
    assert_eq!(verdict(&mut k, &cli.caller()), "plugin_disabled");
    assert_eq!(verdict(&mut k, &api.caller()), "allow");
    assert_eq!(verdict(&mut k, &ui), "allow", "the rest of the app keeps working");
    assert!(k.issue_client("again", grant(), ClientKind::Cli).unwrap_err().contains("Command Line is turned off"));
    k.enable("org.key.cli").unwrap();
    assert_eq!(verdict(&mut k, &cli.caller()), "allow");

    // The API off: the command line goes with it (it depends on the API).
    assert_eq!(k.disable("org.key.api").unwrap(), ["org.key.cli", "org.key.api"]);
    assert_eq!((verdict(&mut k, &api.caller()), verdict(&mut k, &cli.caller())), ("plugin_disabled".into(), "plugin_disabled".into()));
    assert_eq!(verdict(&mut k, &ui), "allow", "the rest of the app keeps working");

    // On again (the CLI brings the API it needs): both kinds of client are back, unchanged.
    assert_eq!(k.enable("org.key.cli").unwrap(), ["org.key.api", "org.key.cli"]);
    assert_eq!((verdict(&mut k, &api.caller()), verdict(&mut k, &cli.caller())), ("allow".into(), "allow".into()));
    assert_eq!(k.permissions.client(&api.id).map(|c| c.name.as_str()), Some("Research agent"), "clients outlive their plugin being off");
    assert_eq!(k.permissions.client(&cli.id).map(|c| c.name.as_str()), Some("key on Mac"));
}

/// The `key` binary against an address, with its own empty config and data folders.
fn key(url: &str, args: &[&str]) -> (i32, String) {
    let home = tempfile::tempdir().unwrap();
    let output = Command::new(env!("CARGO_BIN_EXE_key"))
        .args(args)
        .env("KEY_API_URL", url)
        .env("KEY_API_TOKEN", format!("key_{}", "a".repeat(43)))
        .env("KEY_WORKSPACE", "w1")
        .env("KEY_CLI_CONFIG_DIR", home.path().join("config"))
        .env("KEY_USER_DATA", home.path().join("data"))
        .env("HOME", home.path())
        .env("NO_COLOR", "1")
        .output()
        .unwrap();
    (output.status.code().unwrap_or(-1), String::from_utf8_lossy(&output.stderr).into_owned())
}

#[test]
fn the_cli_says_key_is_not_listening_while_the_api_is_off() {
    // A port nothing listens on, as while org.key.api is off.
    let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let (code, stderr) = key(&format!("http://127.0.0.1:{port}"), &["actions"]);
    assert_eq!(code, 3, "{stderr}");
    assert!(stderr.contains("Key isn't running"), "{stderr}");
}

#[test]
fn the_cli_reports_the_refusal_while_the_command_line_is_off() {
    // What the API answers a cli: caller while org.key.cli is off.
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    // Not joined: should the binary stop early, the test fails on its answer instead of waiting.
    std::thread::spawn(move || {
        // `/v1/info` answers (the API is on); the client's call is refused.
        loop {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buffer = [0u8; 4096];
            let read = stream.read(&mut buffer).unwrap_or(0);
            let info = String::from_utf8_lossy(&buffer[..read]).starts_with("GET /v1/info ");
            let (status, body) = if info {
                ("200 OK", r#"{"name":"Key","version":"1.0.0","api":1,"pairing":true}"#)
            } else {
                ("403 Forbidden", r#"{"error":{"code":"plugin_disabled","message":"Command Line is turned off in Settings › Plugins"}}"#)
            };
            let reply = format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            stream.write_all(reply.as_bytes()).unwrap();
            if !info {
                break;
            }
        }
    });
    let (code, stderr) = key(&format!("http://127.0.0.1:{port}"), &["actions"]);
    assert_eq!(code, 5, "{stderr}");
    assert!(stderr.contains("Command Line is turned off"), "{stderr}");
}
