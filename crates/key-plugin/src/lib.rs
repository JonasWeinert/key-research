//! The contract between a first-party Rust plugin package (`plugins/<id>/crates/<crate>`) and
//! the workspace host that links it (docs/architecture/plugin-packages.md, plugins.md §3.1).
//!
//! A package's crate exports `plugin() -> NativePlugin`, written by [`register!`]: its manifest
//! (the one source of its typed actions' specs), which host command runs each action, the host
//! commands it answers, and how to start an instance. The host links every package through one
//! generated list (`tools/plugin-packages.mjs` writes it from the manifests) and keeps them in
//! [`Plugins`]: an instance starts on first use, stops when the plugin is turned off (its
//! commands and actions are then refused, its data stays where it is) and starts again when it
//! is turned on. A package reaches other areas only through the seams the host lends it
//! ([`Host::service`]), never by importing them.
use serde_json::{Map, Value as Json, json};
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::{Arc, Mutex, RwLock},
};

pub use key_store::Store;
pub use serde_json;

/// What a package's crate exports (`key_plugin::register!` writes `pub fn plugin()`).
pub struct NativePlugin {
    pub id: &'static str,
    /// The package's manifest.json, embedded.
    pub manifest: &'static str,
    /// Each typed action (manifest `contributes.actions`) and the host command that runs it.
    pub actions: &'static [(&'static str, &'static str)],
    /// The host commands the plugin answers: exact names, or prefixes ending in `_`.
    pub commands: &'static [&'static str],
    pub start: fn(&Host) -> Result<Arc<dyn Instance>, String>,
    /// A helper process the package runs from the host's own executable (its arguments name
    /// it): `Some(exit code)` when this process is that helper, which then exits.
    pub helper: Option<fn() -> Option<i32>>,
    /// Actions whose command also gets the caller's workspace, as `callerWorkspaceId` (what
    /// they make names it: a public citation link).
    pub keep_workspace: &'static [&'static str],
}

impl NativePlugin {
    pub fn answers(&self, command: &str) -> bool {
        self.commands.iter().any(|c| if c.ends_with('_') { command.starts_with(c) } else { command == *c })
    }

    /// The manifest's action specs in the desktop catalogue's shape (key-actions `Spec`). Actions
    /// the package's main part runs (`"target": "main"`) are main's to list, not the host's.
    pub fn specs(&self) -> Vec<Json> {
        let manifest: Json = serde_json::from_str(self.manifest).unwrap_or(Json::Null);
        manifest["contributes"]["actions"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|a| a.get("target").and_then(Json::as_str) != Some("main"))
            .map(|a| {
                json!({
                    "name": a["name"], "title": a["title"], "description": a["description"], "kinds": ["library"],
                    "mutates": a["mutates"], "destructive": a.get("destructive").cloned().unwrap_or(json!(false)),
                    "params": a["params"], "result": a["result"], "contexts": ["workspace"], "target": "desktop",
                })
            })
            .collect()
    }
}

/// A failed seam call: what to tell the person, and when trying again may help.
#[derive(Clone, Debug, PartialEq)]
pub struct ServiceError {
    pub message: String,
    pub retry_after_ms: Option<i64>,
}

impl From<String> for ServiceError {
    fn from(message: String) -> Self {
        Self { message, retry_after_ms: None }
    }
}

/// A seam the host provides, called with a method name and JSON (plugins.md §2.3). JSON keeps
/// compiled-in packages on the same contract as sandboxed ones.
pub type Service = Arc<dyn Fn(&str, &Json) -> Result<Json, ServiceError> + Send + Sync>;

/// What a workspace host lends a plugin instance: the workspace's store and the seams.
#[derive(Clone)]
pub struct Host {
    pub store: Store,
    services: BTreeMap<String, Service>,
}

impl Host {
    pub fn new(store: Store) -> Self {
        Self { store, services: BTreeMap::new() }
    }

    /// Provides a seam (the host's own, or an always-on area's).
    pub fn provide(mut self, seam: &str, service: Service) -> Self {
        self.services.insert(seam.into(), service);
        self
    }

    /// A seam by name; `None` when nothing provides it.
    pub fn service(&self, seam: &str) -> Option<Service> {
        self.services.get(seam).cloned()
    }
}

/// A running plugin in one workspace host.
pub trait Instance: Send + Sync {
    /// Runs one of the plugin's host commands; `None` when the command is not its own.
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>>;
    /// Runs a command that takes bytes (`input`, the request's binary frame) or answers with
    /// them (`Payload::Binary`); by default the JSON [`Instance::dispatch`].
    fn call(&self, command: &str, args: &Json, _input: &[u8]) -> Option<Result<Payload, String>> {
        self.dispatch(command, args).map(|r| r.map(Payload::Json))
    }
    /// Work in flight (the host does not suspend while it is).
    fn busy(&self) -> bool {
        false
    }
    /// The plugin was turned off: stop work in flight; the instance is dropped after.
    fn stop(&self) {}
    /// The scheduler's ledger unloaded the plugin (idle past its timeout, or the person chose
    /// Unload): let go of what is rebuilt on demand (a model, caches). The instance stays and
    /// its state with it; the next call finds it as before. Answers whether it let anything go.
    fn unload(&self) -> bool {
        false
    }
}

/// What a command answers: JSON, or bytes (a rendered page).
#[derive(Debug, PartialEq)]
pub enum Payload {
    Json(Json),
    Binary(Vec<u8>),
}

/// A typed action ready for its host command.
#[derive(Debug, PartialEq)]
pub struct Prepared {
    pub workspace_id: String,
    pub command: &'static str,
    pub args: Json,
}

/// Why a typed action could not be prepared: `unknown` (not a package's action) or invalid.
#[derive(Debug, PartialEq)]
pub enum PrepareError {
    Invalid(String),
}

struct Entry {
    plugin: NativePlugin,
    instance: Mutex<Option<Arc<dyn Instance>>>,
    specs: Vec<Json>,
}

/// The packages one host links, with their instances.
pub struct Plugins {
    entries: Vec<Entry>,
    host: Option<Host>,
    disabled: RwLock<BTreeSet<String>>,
}

impl Plugins {
    pub fn new(plugins: Vec<NativePlugin>, host: Host) -> Self {
        let entries = plugins.into_iter().map(|plugin| Entry { specs: plugin.specs(), plugin, instance: Mutex::new(None) }).collect();
        Self { entries, host: Some(host), disabled: RwLock::default() }
    }

    /// No packages (tests of a host's other paths).
    pub fn none() -> Self {
        Self { entries: Vec::new(), host: None, disabled: RwLock::default() }
    }

    pub fn ids(&self) -> Vec<&'static str> {
        self.entries.iter().map(|e| e.plugin.id).collect()
    }

    pub fn is_enabled(&self, id: &str) -> bool {
        !self.disabled.read().unwrap_or_else(|e| e.into_inner()).contains(id)
    }

    /// Main's word on which plugins are off: their instances stop now; turned back on, they
    /// start again on first use.
    pub fn set_disabled(&self, ids: &[String]) {
        *self.disabled.write().unwrap_or_else(|e| e.into_inner()) = ids.iter().cloned().collect();
        for entry in &self.entries {
            if !self.is_enabled(entry.plugin.id) {
                if let Some(instance) = entry.instance.lock().unwrap_or_else(|e| e.into_inner()).take() {
                    instance.stop();
                }
            }
        }
    }

    /// The ledger unloaded `id`: its running instance lets go of what it rebuilds on demand
    /// ([`Instance::unload`]). An instance not started has nothing to drop.
    pub fn unload(&self, id: &str) -> bool {
        let Some(entry) = self.entries.iter().find(|e| e.plugin.id == id) else { return false };
        let instance = entry.instance.lock().unwrap_or_else(|e| e.into_inner()).clone();
        instance.is_some_and(|instance| instance.unload())
    }

    fn instance(&self, entry: &Entry) -> Result<Arc<dyn Instance>, String> {
        let mut slot = entry.instance.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(instance) = slot.as_ref() {
            return Ok(instance.clone());
        }
        let host = self.host.as_ref().ok_or("No host for plugin packages")?;
        let instance = (entry.plugin.start)(host)?;
        *slot = Some(instance.clone());
        Ok(instance)
    }

    /// Runs a host command a package answers; `None` when none does. A turned-off plugin's
    /// commands are refused.
    pub fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        let entry = self.entries.iter().find(|e| e.plugin.answers(command))?;
        if !self.is_enabled(entry.plugin.id) {
            return Some(Err(turned_off(&entry.specs, entry.plugin.manifest)));
        }
        Some(self.instance(entry).and_then(|instance| instance.dispatch(command, args).unwrap_or_else(|| Err(format!("No such command {command}")))))
    }

    /// [`Plugins::dispatch`] for a command that takes or answers bytes ([`Instance::call`]).
    pub fn call(&self, command: &str, args: &Json, input: &[u8]) -> Option<Result<Payload, String>> {
        let entry = self.entries.iter().find(|e| e.plugin.answers(command))?;
        if !self.is_enabled(entry.plugin.id) {
            return Some(Err(turned_off(&entry.specs, entry.plugin.manifest)));
        }
        Some(self.instance(entry).and_then(|instance| instance.call(command, args, input).unwrap_or_else(|| Err(format!("No such command {command}")))))
    }

    /// Whether a package that is on answers a host command (a hook the host offers packages,
    /// such as the library's journal step).
    pub fn answers(&self, command: &str) -> bool {
        self.entries.iter().any(|e| e.plugin.answers(command) && self.is_enabled(e.plugin.id))
    }

    /// Whether a package answers a host command, on or off (an off one refuses it): the host
    /// sends it to the packages rather than to an area that shares its name's family.
    pub fn claims(&self, command: &str) -> bool {
        self.entries.iter().any(|e| e.plugin.answers(command))
    }

    /// The host is exiting: every running instance stops (helper processes it started end).
    pub fn stop_all(&self) {
        for entry in &self.entries {
            if let Some(instance) = entry.instance.lock().unwrap_or_else(|e| e.into_inner()).take() {
                instance.stop();
            }
        }
    }

    /// Whether a running instance has work in flight.
    pub fn busy(&self) -> bool {
        self.entries.iter().any(|e| e.instance.lock().unwrap_or_else(|e| e.into_inner()).as_ref().is_some_and(|i| i.busy()))
    }

    /// Every package's action specs, for the desktop catalogue (`actions_list`).
    pub fn specs(&self) -> Vec<Json> {
        self.entries.iter().flat_map(|e| e.specs.iter().cloned()).collect()
    }

    /// A typed action of a package as its host command, its parameters checked against the
    /// manifest's schema; `None` when no package declares it. A turned-off plugin's actions
    /// are refused here too (the kernel refuses them first).
    pub fn prepare(&self, name: &str, params: Json) -> Option<Result<Prepared, PrepareError>> {
        let entry = self.entries.iter().find(|e| e.plugin.actions.iter().any(|(a, _)| *a == name))?;
        if !self.is_enabled(entry.plugin.id) {
            return Some(Err(PrepareError::Invalid(turned_off(&entry.specs, entry.plugin.manifest))));
        }
        prepare_with(&entry.plugin, &entry.specs, name, params)
    }
}

/// A package's typed action as its host command, checked against its manifest's schema, with no
/// host or lifecycle (the API contract fixture's closed-input check); `None` when no package
/// declares it.
pub fn prepare(plugins: &[NativePlugin], name: &str, params: Json) -> Option<Result<Prepared, PrepareError>> {
    let plugin = plugins.iter().find(|p| p.actions.iter().any(|(a, _)| *a == name))?;
    prepare_with(plugin, &plugin.specs(), name, params)
}

fn prepare_with(plugin: &NativePlugin, specs: &[Json], name: &str, params: Json) -> Option<Result<Prepared, PrepareError>> {
    let command = plugin.actions.iter().find(|(a, _)| *a == name).map(|(_, c)| *c)?;
    let spec = specs.iter().find(|s| s["name"] == name)?;
    Some((|| {
        check(&spec["params"], &params, "params").map_err(PrepareError::Invalid)?;
        let Json::Object(mut args) = params else { return Err(PrepareError::Invalid("Parameters must be an object".into())) };
        let workspace_id = match args.remove("workspaceId") {
            Some(Json::String(id)) if !id.trim().is_empty() && id != "all" => id,
            _ => return Err(PrepareError::Invalid("workspaceId must name one workspace".into())),
        };
        if plugin.keep_workspace.contains(&name) {
            args.insert("callerWorkspaceId".into(), Json::String(workspace_id.clone()));
        }
        Ok(Prepared { workspace_id, command, args: Json::Object(args) })
    })())
}

fn turned_off(_specs: &[Json], manifest: &str) -> String {
    let name = serde_json::from_str::<Json>(manifest).ok().and_then(|m| m["name"].as_str().map(String::from)).unwrap_or_else(|| "This plugin".into());
    format!("{name} is turned off in Settings › Plugins")
}

/// Checks a value against the JSON Schema subset manifests use: `type` (one or several),
/// `enum`, `const`, `not`, `oneOf`, `anyOf`, `properties`, `required`, `additionalProperties: false`,
/// `items`, `prefixItems`, `minItems`, `maxItems` (a tag-to-property pair), `minimum`, `maximum`,
/// and `$ref` to the schema's own `$defs` (`#/$defs/<name>`, the library's nested query filters).
pub fn check(schema: &Json, value: &Json, path: &str) -> Result<(), String> {
    check_in(schema, schema, value, path)
}

fn check_in(root: &Json, schema: &Json, value: &Json, path: &str) -> Result<(), String> {
    let check = |schema: &Json, value: &Json, path: &str| check_in(root, schema, value, path);
    if let Some(reference) = schema.get("$ref").and_then(Json::as_str) {
        let target = reference.strip_prefix("#/$defs/").and_then(|name| root.get("$defs")?.get(name)).ok_or_else(|| format!("{path} names an unknown schema {reference}"))?;
        return check(target, value, path);
    }
    if let Some(types) = schema.get("type") {
        let wanted: Vec<&str> = match types {
            Json::String(t) => vec![t.as_str()],
            Json::Array(list) => list.iter().filter_map(Json::as_str).collect(),
            _ => Vec::new(),
        };
        let is = |t: &str| match t {
            "object" => value.is_object(),
            "array" => value.is_array(),
            "string" => value.is_string(),
            "boolean" => value.is_boolean(),
            "integer" => value.is_i64() || value.is_u64(),
            "number" => value.is_number(),
            "null" => value.is_null(),
            _ => true,
        };
        if !wanted.is_empty() && !wanted.iter().any(|t| is(t)) {
            return Err(format!("{path} must be {}", wanted.join(" or ")));
        }
    }
    if let Some(wanted) = schema.get("const") {
        if wanted != value {
            return Err(format!("{path} must be {wanted}"));
        }
    }
    if let Some(not) = schema.get("not") {
        if check(not, value, path).is_ok() {
            return Err(format!("{path} is not allowed here"));
        }
    }
    // One shape of several (a database operation by its `type`): exactly one must fit.
    if let Some(shapes) = schema.get("oneOf").and_then(Json::as_array) {
        let fits = shapes.iter().filter(|shape| check(shape, value, path).is_ok()).count();
        if fits != 1 {
            return Err(format!("{path} is not one of its allowed shapes"));
        }
    }
    if let Some(shapes) = schema.get("anyOf").and_then(Json::as_array) {
        if !shapes.iter().any(|shape| check(shape, value, path).is_ok()) {
            return Err(format!("{path} is not one of its allowed shapes"));
        }
    }
    if let Some(options) = schema.get("enum").and_then(Json::as_array) {
        if !options.contains(value) {
            return Err(format!("{path} must be one of {}", options.iter().map(Json::to_string).collect::<Vec<_>>().join(", ")));
        }
    }
    if let Some(n) = value.as_f64() {
        if schema.get("minimum").and_then(Json::as_f64).is_some_and(|min| n < min) || schema.get("maximum").and_then(Json::as_f64).is_some_and(|max| n > max) {
            return Err(format!("{path} is out of range"));
        }
    }
    if let Some(object) = value.as_object() {
        let properties = schema.get("properties").and_then(Json::as_object).cloned().unwrap_or_else(Map::new);
        for name in schema.get("required").and_then(Json::as_array).into_iter().flatten().filter_map(Json::as_str) {
            if !object.contains_key(name) {
                return Err(format!("{path}.{name} is required"));
            }
        }
        for (key, item) in object {
            match properties.get(key) {
                Some(property) => check(property, item, &format!("{path}.{key}"))?,
                None if schema.get("additionalProperties") == Some(&Json::Bool(false)) => {
                    // Sorted, as the TypeScript check lists them, whatever order serde_json keeps.
                    let mut known = properties.keys().map(String::as_str).collect::<Vec<_>>();
                    known.sort_unstable();
                    let known = known.join(", ");
                    return Err(if known.is_empty() { format!("{path}.{key} is not a parameter") } else { format!("{path}.{key} is not a parameter (parameters: {known})") });
                }
                None => {}
            }
        }
    }
    if let Some(list) = value.as_array() {
        let len = list.len() as u64;
        if schema.get("minItems").and_then(Json::as_u64).is_some_and(|min| len < min) || schema.get("maxItems").and_then(Json::as_u64).is_some_and(|max| len > max) {
            return Err(format!("{path} has the wrong number of items"));
        }
        // The leading items each have their own schema (`prefixItems`); `items` covers the rest.
        let prefix = schema.get("prefixItems").and_then(Json::as_array).map_or(&[][..], Vec::as_slice);
        for (i, item) in list.iter().enumerate() {
            match prefix.get(i) {
                Some(shape) => check(shape, item, &format!("{path}[{i}]"))?,
                None => {
                    if let Some(items) = schema.get("items") {
                        check(items, item, &format!("{path}[{i}]"))?;
                    }
                }
            }
        }
    }
    Ok(())
}

/// A host command's argument: `arg::<T>(args, "name")`, absent as `null`.
pub fn arg<T: serde::de::DeserializeOwned>(args: &Json, name: &str) -> Result<T, String> {
    serde_json::from_value(args.get(name).cloned().unwrap_or(Json::Null)).map_err(|e| format!("{name}: {e}"))
}

/// Writes `pub fn plugin() -> key_plugin::NativePlugin` for a package's crate.
///
/// ```ignore
/// key_plugin::register! {
///     id: "org.key.feeds",
///     manifest: "../../../manifest.json",
///     commands: ["feeds_"],
///     start: Feeds::start,
///     actions: { "feeds.poll" => "feeds_poll" },
/// }
/// ```
///
/// An optional `workspace: ["<action>", …]` after `actions` lists the actions whose command also
/// gets the caller's workspace (`callerWorkspaceId`).
/// The full form adds `helper: Some(fn)`, after `workspace: [...]`, for a package that runs a
/// helper process from the host's executable (org.key.pdf's engine).
#[macro_export]
macro_rules! register {
    (id: $id:literal, manifest: $manifest:literal, commands: [$($command:literal),* $(,)?], start: $start:path, actions: { $($action:literal => $runs:literal),* $(,)? } $(, workspace: [$($keep:literal),* $(,)?])? $(,)?) => {
        $crate::register! { id: $id, manifest: $manifest, commands: [$($command),*], start: $start, actions: { $($action => $runs),* }, workspace: [$($($keep),*)?], helper: None }
    };
    (id: $id:literal, manifest: $manifest:literal, commands: [$($command:literal),* $(,)?], start: $start:path, actions: { $($action:literal => $runs:literal),* $(,)? }, workspace: [$($keep:literal),* $(,)?], helper: $helper:expr $(,)?) => {
        /// This package, for the host's generated registration list.
        pub fn plugin() -> $crate::NativePlugin {
            $crate::NativePlugin {
                id: $id,
                manifest: include_str!($manifest),
                actions: &[$(($action, $runs)),*],
                commands: &[$($command),*],
                start: $start,
                helper: $helper,
                keep_workspace: &[$($keep),*],
            }
        }
    };
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Echo;
    impl Instance for Echo {
        fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
            (command == "echo_say").then(|| Ok(json!({ "said": args["words"] })))
        }
    }
    fn start(_: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Echo))
    }
    const MANIFEST: &str = r#"{"id":"org.key.echo","name":"Echo","contributes":{"actions":[{"name":"echo.say","title":"Say","description":"Say it.","mutates":false,
        "params":{"type":"object","properties":{"workspaceId":{"type":"string"},"words":{"type":"string"}},"required":["workspaceId","words"],"additionalProperties":false},"result":{"type":"object"}}]}}"#;

    fn plugins() -> (tempfile::TempDir, Plugins) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let plugin = NativePlugin { id: "org.key.echo", manifest: MANIFEST, actions: &[("echo.say", "echo_say")], commands: &["echo_"], start, helper: None, keep_workspace: &[] };
        (dir, Plugins::new(vec![plugin], Host::new(store)))
    }

    #[test]
    fn prepares_typed_actions_from_the_manifest_and_refuses_them_when_off() {
        let (_dir, plugins) = plugins();
        let prepared = plugins.prepare("echo.say", json!({ "workspaceId": "w1", "words": "hi" })).unwrap().unwrap();
        assert_eq!((prepared.workspace_id.as_str(), prepared.command, &prepared.args), ("w1", "echo_say", &json!({ "words": "hi" })));
        assert!(matches!(plugins.prepare("echo.say", json!({ "workspaceId": "w1", "words": 3 })), Some(Err(_))));
        assert!(matches!(plugins.prepare("echo.say", json!({ "workspaceId": "w1", "words": "a", "extra": 1 })), Some(Err(_))));
        assert!(plugins.prepare("library.source.get", json!({})).is_none());
        assert_eq!(plugins.specs()[0]["target"], "desktop");
        assert_eq!(plugins.dispatch("echo_say", &json!({ "words": "hi" })), Some(Ok(json!({ "said": "hi" }))));
        plugins.set_disabled(&["org.key.echo".into()]);
        assert_eq!(plugins.dispatch("echo_say", &json!({})), Some(Err("Echo is turned off in Settings › Plugins".into())));
        assert!(matches!(plugins.prepare("echo.say", json!({ "workspaceId": "w1", "words": "hi" })), Some(Err(_))));
        // Off, it still claims its commands (they are refused, not sent elsewhere).
        assert!(plugins.claims("echo_say") && !plugins.answers("echo_say") && !plugins.claims("other_x"));
        plugins.set_disabled(&[]);
        assert_eq!(plugins.dispatch("echo_say", &json!({ "words": "again" })), Some(Ok(json!({ "said": "again" }))));
        assert_eq!(plugins.dispatch("other_x", &json!({})), None);
        // Bytes in and out go through `call`; a JSON command answers JSON there too.
        assert_eq!(plugins.call("echo_say", &json!({ "words": "b" }), b"x"), Some(Ok(Payload::Json(json!({ "said": "b" })))));
        plugins.set_disabled(&["org.key.echo".into()]);
        assert!(matches!(plugins.call("echo_say", &json!({}), &[]), Some(Err(_))));
    }

    /// Pairs (`prefixItems` with a fixed length) and nested shapes by `$ref`, as the library's
    /// tag-to-property values and query filters declare them.
    #[test]
    fn checks_pairs_and_refs() {
        let pairs = json!({"type":"array","items":{"type":"array","minItems":2,"maxItems":2,"prefixItems":[{"type":"string"},{}]}});
        assert!(check(&pairs, &json!([["a", 1], ["b", null]]), "values").is_ok());
        for bad in [json!([["a"]]), json!([["a", 1, 2]]), json!([[1, "a"]])] {
            assert!(check(&pairs, &bad, "values").is_err(), "{bad}");
        }
        let tree = json!({"$defs":{"node":{"type":"object","properties":{"kids":{"type":"array","items":{"$ref":"#/$defs/node"}}},"additionalProperties":false}},"$ref":"#/$defs/node"});
        assert!(check(&tree, &json!({"kids":[{"kids":[]}]}), "tree").is_ok());
        assert!(check(&tree, &json!({"kids":[{"other":1}]}), "tree").is_err());
    }
}
