//! A test plugin that does what each action's name says, including the things the host must
//! stop: endless loops, unbounded memory, traps, ungranted network. It also keeps data in its
//! own store, draws a kit surface (a counter) and upgrades its stored values.
wit_bindgen::generate!({
    inline: "package key:probe; world probe { include key:plugin/listener@0.1.0; export key:plugin/ui@0.1.0; export key:plugin/data-upgrade@0.1.0; import key:api/%library-source@0.1.0; }",
    path: "../../wit",
    world: "key:probe/probe",
    generate_all,
});

use exports::key::plugin::{data_upgrade, handlers, lifecycle, listeners, ui};
use key::api::types::{ActionError, ErrorCode};
use serde_json::{Value, json};
use std::sync::atomic::{AtomicU64, Ordering};

static CALLS: AtomicU64 = AtomicU64::new(0);
static mut HOARD: Vec<Vec<u8>> = Vec::new();
static mut SEEN: Vec<String> = Vec::new();
static COUNT: AtomicU64 = AtomicU64::new(0);

struct Probe;

fn fail(action: &str, message: impl Into<String>) -> ActionError {
    ActionError { action: action.into(), code: ErrorCode::ExecutionFailed, message: message.into() }
}

impl lifecycle::Guest for Probe {
    fn activate(_reason: String) {}
    fn deactivate() {}
}

impl handlers::Guest for Probe {
    fn run_action(name: String, params: String) -> Result<String, ActionError> {
        let p: Value = serde_json::from_str(&params).unwrap_or(Value::Null);
        let verb = name.rsplit('.').next().unwrap_or_default();
        let calls = CALLS.fetch_add(1, Ordering::Relaxed) + 1;
        match verb {
            "echo" => Ok(json!({"params": p, "calls": calls}).to_string()),
            "loop" => {
                let mut x: u64 = 1;
                loop {
                    x = x.wrapping_mul(6364136223846793005).wrapping_add(1);
                    if x == 0 {
                        return Ok(x.to_string());
                    }
                }
            }
            "grow" => {
                let mb = p["mb"].as_u64().unwrap_or(64) as usize;
                for _ in 0..mb {
                    // SAFETY-free: single-threaded guest, the hoard only grows.
                    #[allow(static_mut_refs)]
                    unsafe { HOARD.push(vec![1u8; 1 << 20]) };
                }
                Ok(json!({"grew": mb}).to_string())
            }
            "trap" => panic!("probe asked to trap"),
            "call" => {
                let action = p["action"].as_str().unwrap_or_default();
                match key::api::actions::run(action, &p["params"].to_string()) {
                    Ok(r) => Ok(json!({"ok": serde_json::from_str::<Value>(&r).unwrap_or(Value::Null)}).to_string()),
                    Err(e) => Ok(json!({"error": {"code": format!("{:?}", e.code), "message": e.message}}).to_string()),
                }
            }
            "typed" => {
                let params = key::api::library_source::GetParams {
                    id: p["id"].as_str().unwrap_or_default().into(),
                    workspace_id: p["workspaceId"].as_str().unwrap_or_default().into(),
                };
                match key::api::library_source::get(&params) {
                    Ok(r) => Ok(json!({"ok": serde_json::from_str::<Value>(&r).unwrap_or(Value::Null)}).to_string()),
                    Err(e) => Ok(json!({"error": {"code": format!("{:?}", e.code), "message": e.message}}).to_string()),
                }
            }
            "fetch" => {
                use key::plugin::net::{Method, Request};
                let request = Request { method: Method::Get, url: p["url"].as_str().unwrap_or_default().into(), headers: vec![], body: None, secret: None };
                match key::plugin::net::fetch(&request) {
                    Ok(r) => Ok(json!({"status": r.status, "body": String::from_utf8_lossy(&r.body)}).to_string()),
                    Err(e) => Ok(json!({"error": {"code": format!("{:?}", e.code), "message": e.message}}).to_string()),
                }
            }
            "events" => {
                #[allow(static_mut_refs)]
                let seen = unsafe { SEEN.clone() };
                Ok(json!({"seen": seen}).to_string())
            }
            "data" => {
                use key::plugin::data;
                let ws = p["workspaceId"].as_str().unwrap_or("w");
                let item = data::ItemRef { kind: "source".into(), id: "s1".into() };
                let out = (|| -> Result<Value, ActionError> {
                    let put = data::record_put(ws, "notes", None, Some(&item), &json!({"text": "hi"}).to_string(), None)?;
                    let got = data::record_get(ws, "notes", "r1")?;
                    let field = data::field_set(ws, &item, "state", &json!({"read": true}).to_string(), Some(0))?;
                    Ok(json!({"put": serde_json::from_str::<Value>(&put).unwrap_or(Value::Null), "got": got.map(|g| serde_json::from_str::<Value>(&g).unwrap_or(Value::Null)), "field": field}))
                })();
                match out {
                    Ok(v) => Ok(v.to_string()),
                    Err(e) => Ok(json!({"error": {"code": format!("{:?}", e.code), "message": e.message}}).to_string()),
                }
            }
            "log" => {
                key::plugin::log::write(key::plugin::log::Level::Info, "probe says hello");
                Ok("{}".into())
            }
            _ => Err(fail(&name, "unknown probe action")),
        }
    }
}

impl listeners::Guest for Probe {
    fn on_hook(hook: String, value: String) -> Result<listeners::HookResult, ActionError> {
        let mut v: Value = serde_json::from_str(&value).unwrap_or(Value::Null);
        if v["params"]["forbid"] == true {
            return Ok(listeners::HookResult::Veto(format!("probe vetoed {hook}")));
        }
        if v["params"]["answer"] == true {
            return Ok(listeners::HookResult::Answered(json!({"answeredBy": "probe"}).to_string()));
        }
        if v["params"].is_object() {
            v["params"]["seenByProbe"] = json!(true);
        }
        Ok(listeners::HookResult::Next(v.to_string()))
    }
    fn on_events(events: Vec<String>) -> Result<(), ActionError> {
        for e in events {
            let name = serde_json::from_str::<Value>(&e).ok().and_then(|v| v["name"].as_str().map(str::to_string)).unwrap_or_default();
            #[allow(static_mut_refs)]
            unsafe { SEEN.push(name) };
        }
        Ok(())
    }
}

fn counter(surface: &str, component: &str) -> String {
    let n = COUNT.load(Ordering::Relaxed);
    json!({"component": "Stack", "props": {"gap": "small"}, "children": [
        {"component": "Text", "props": {"text": format!("{component} in {surface}: {n}")}},
        {"component": "Button", "props": {"title": "Add", "onPress": {"$handler": "add"}}},
    ]})
    .to_string()
}

impl ui::Guest for Probe {
    fn render(surface: String, component: String, props: String) -> Result<String, ActionError> {
        let p: Value = serde_json::from_str(&props).unwrap_or(Value::Null);
        if p["broken"] == true {
            return Ok(json!({"component": "Script", "props": {"src": "x"}}).to_string());
        }
        COUNT.store(p["start"].as_u64().unwrap_or(0), Ordering::Relaxed);
        Ok(counter(&surface, &component))
    }
    fn on_ui_event(surface: String, handler: String, _args: String) -> Result<String, ActionError> {
        if handler != "add" {
            return Err(fail(&handler, "unknown handler"));
        }
        COUNT.fetch_add(1, Ordering::Relaxed);
        Ok(counter(&surface, "Counter"))
    }
}

impl data_upgrade::Guest for Probe {
    /// Marks each step it took (`{"v2": true}` from version 1); a value `{"refuse": true}` fails.
    fn upgrade_record(version: u32, value: String) -> Result<String, ActionError> {
        let mut v: Value = serde_json::from_str(&value).unwrap_or(Value::Null);
        if v["refuse"] == true {
            return Err(fail("upgrade-record", "probe refused to upgrade"));
        }
        if let Some(o) = v.as_object_mut() {
            o.insert(format!("v{}", version + 1), json!(true));
        }
        Ok(v.to_string())
    }
}

export!(Probe);
