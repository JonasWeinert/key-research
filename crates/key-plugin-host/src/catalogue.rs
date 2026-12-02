//! The typed `key:api` interfaces (one per catalogue namespace, `wit/deps/api/catalogue.wit`)
//! linked dynamically: each function becomes a call of its catalogue action with the record's
//! fields mapped back to the schema's names. The table comes from the same catalogue the WIT
//! was generated from, so no hand-kept map exists.
use key_plugin_api::wit::kebab;
use serde_json::{Map, Number, Value};
use std::collections::BTreeMap;
use wasmtime::component::Val;

pub const API_PACKAGE_VERSION: &str = "0.1.0";

/// One typed function: the action it calls and its record fields (kebab → schema name).
#[derive(Clone, Debug)]
pub struct TypedAction {
    pub action: String,
    pub fields: BTreeMap<String, String>,
}

/// interface (kebab) → function (kebab) → action.
pub type ApiTable = BTreeMap<String, BTreeMap<String, TypedAction>>;

pub fn table() -> ApiTable {
    let mut actions = serde_json::to_value(key_actions::desktop_catalogue()).map(|v| v["actions"].as_array().cloned().unwrap_or_default()).unwrap_or_default();
    actions.extend(serde_json::to_value(key_actions::main_catalogue()).map(|v| v["actions"].as_array().cloned().unwrap_or_default()).unwrap_or_default());
    // The packages' actions (plugins/org.key.*/manifest.json), as the WIT is generated from them
    // (tests/wit.rs): the library's `library.source.get`, databases' `database.*`, ….
    for text in key_scheduler::first_party::MANIFESTS {
        let Ok(manifest) = serde_json::from_str::<Value>(text) else { continue };
        let known: std::collections::BTreeSet<String> = actions.iter().filter_map(|a| a["name"].as_str().map(str::to_string)).collect();
        actions.extend(manifest["contributes"]["actions"].as_array().into_iter().flatten().filter(|a| a["name"].as_str().is_some_and(|n| !known.contains(n))).cloned());
    }
    let mut table = ApiTable::new();
    for spec in actions {
        let Some(name) = spec["name"].as_str() else { continue };
        let Some((namespace, verb)) = name.rsplit_once('.') else { continue };
        let fields = spec["params"]["properties"].as_object().map(|p| p.keys().map(|k| (kebab(k), k.clone())).collect()).unwrap_or_default();
        table.entry(kebab(namespace)).or_default().insert(kebab(verb), TypedAction { action: name.to_string(), fields });
    }
    table
}

/// A component value as JSON, record fields renamed through `fields`.
pub fn to_json(value: &Val, fields: Option<&BTreeMap<String, String>>) -> Value {
    match value {
        Val::Bool(b) => Value::Bool(*b),
        Val::S8(n) => Value::from(*n),
        Val::U8(n) => Value::from(*n),
        Val::S16(n) => Value::from(*n),
        Val::U16(n) => Value::from(*n),
        Val::S32(n) => Value::from(*n),
        Val::U32(n) => Value::from(*n),
        Val::S64(n) => Value::from(*n),
        Val::U64(n) => Value::from(*n),
        Val::Float32(n) => Number::from_f64(f64::from(*n)).map_or(Value::Null, Value::Number),
        Val::Float64(n) => Number::from_f64(*n).map_or(Value::Null, Value::Number),
        Val::Char(c) => Value::String(c.to_string()),
        Val::String(s) => Value::String(s.clone()),
        Val::List(items) | Val::Tuple(items) => Value::Array(items.iter().map(|v| to_json(v, None)).collect()),
        Val::Option(inner) => inner.as_deref().map_or(Value::Null, |v| to_json(v, None)),
        Val::Enum(name) => Value::String(name.clone()),
        Val::Record(entries) => {
            let mut map = Map::new();
            for (name, v) in entries {
                if matches!(v, Val::Option(None)) {
                    continue;
                }
                let key = fields.and_then(|f| f.get(name)).cloned().unwrap_or_else(|| name.clone());
                map.insert(key, to_json(v, None));
            }
            Value::Object(map)
        }
        _ => Value::Null,
    }
}

/// The WIT `error-code` for a kernel or main code.
pub fn error_code(code: &str) -> &'static str {
    match code {
        "unknown_action" => "unknown-action",
        "invalid_params" => "invalid-params",
        "target_unavailable" | "kernel_unavailable" => "target-unavailable",
        "unauthorized" | "scope_denied" | "plugin_disabled" | "permission_denied" | "read_only" => "permission-denied",
        "timed_out" => "timed-out",
        _ => "execution-failed",
    }
}

/// `result<json, action-error>` as a component value.
pub fn result_val(action: &str, result: Result<Value, crate::bridge::CallError>) -> Val {
    match result {
        Ok(value) => Val::Result(Ok(Some(Box::new(Val::String(value.to_string()))))),
        Err(error) => Val::Result(Err(Some(Box::new(Val::Record(vec![
            ("action".into(), Val::String(action.into())),
            ("code".into(), Val::Enum(error_code(&error.code).into())),
            ("message".into(), Val::String(error.message)),
        ]))))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn typed_functions_map_back_to_catalogue_names() {
        let t = table();
        let get = &t["library-source"]["get"];
        assert_eq!(get.action, "library.source.get");
        assert_eq!(get.fields.get("workspace-id").map(String::as_str), Some("workspaceId"));
        let record = Val::Record(vec![("workspace-id".into(), Val::String("w".into())), ("missing".into(), Val::Option(None))]);
        assert_eq!(to_json(&record, Some(&get.fields)), serde_json::json!({"workspaceId": "w"}));
    }
}
