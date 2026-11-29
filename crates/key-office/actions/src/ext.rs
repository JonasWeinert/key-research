//! The actions on the framed protocol: `actions.list {kind?}` answers the catalogue at once;
//! `actions.run {action, doc?, params?}` runs one on a thread of its own (its calls wait for the
//! engines' command threads) and answers its result. `doc` beside `params` goes into them, so
//! the app can track which document a request is for as it does for every other command.

use key_office_kit::host::{Client, Extension};
use key_office_kit::ipc::{Envelope, Reply};
use serde_json::{Value, json};

/// The router's [`Extension`] for `actions.*`.
pub struct Actions;

impl Extension for Actions {
    fn handles(&self, command: &str) -> bool {
        matches!(command, "actions.list" | "actions.run")
    }

    fn handle(&self, client: Client, env: Envelope, _bin: Vec<u8>) {
        if env.command == "actions.list" {
            let kind = env.args.get("kind").and_then(Value::as_str);
            client.respond(env.id, Ok(Reply::json(crate::catalog(kind))));
            return;
        }
        let id = env.id;
        let worker = client.clone();
        let spawned = std::thread::Builder::new().name("key-office-action".into()).spawn(move || {
            let result = run_request(&worker, &env.args);
            worker.respond(id, result.map(Reply::json));
        });
        if spawned.is_err() {
            client.respond(id, Err("the host could not start the action".into()));
        }
    }
}

fn run_request(client: &Client, args: &Value) -> Result<Value, String> {
    let action = args.get("action").and_then(Value::as_str).ok_or("`action` is required")?;
    let mut params = args.get("params").cloned().filter(|p| !p.is_null()).unwrap_or_else(|| json!({}));
    if !params.is_object() {
        return Err("`params` must be an object".into());
    }
    if let Some(doc) = args.get("doc").filter(|d| !d.is_null())
        && params.get("doc").is_none()
        && crate::takes_doc(action)
    {
        params["doc"] = doc.clone();
    }
    crate::run(client, action, params)
}
