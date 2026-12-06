//! Key's office actions: what one can do with a Word document or a deck, as typed operations
//! with JSON Schema'd parameters and results and a description each, independent of any editor's
//! state. They are composed from the office host's own protocol (docs/office/host-protocol.md),
//! so an action does what the editors would, and an editor showing the document follows it (the
//! patches go out as `doc.patch` events).
//!
//! The same catalogue is reached three ways, with no logic of its own in any of them:
//! - the framed protocol: `actions.list {kind?}` and `actions.run {action, doc?, params}`
//!   ([`Actions`], the router's [`key_office_kit::host::Extension`]) — Key's editors and main
//!   process use these;
//! - the headless CLI: `key-office-host actions` and `key-office-host run <action> [file]
//!   --json '{…}'` ([`cli`]);
//! - later MCP tools or Key's local API: one tool or endpoint per [`Spec`], its `params` the
//!   input schema (docs/office/actions.md).
//!
//! Formatting citations is Key's (key-cite in key-desktop-host): citation actions take the
//! formatted text; Key's main process composes them with its library (`main/office-actions.ts`).
#![deny(clippy::unwrap_used, clippy::expect_used)]

mod citations;
pub mod cli;
mod document;
mod engine;
mod ext;
pub mod schema;
mod scan;
mod slides;
mod text;

use serde_json::{Value, json};

pub use ext::Actions;

/// What an action calls: the office host's protocol, answered in the process (the router's
/// [`key_office_kit::host::Client`]) or by anything else that speaks it.
pub trait Host: Send + Sync {
    /// One protocol request: its result, and its bytes when it has some.
    fn request(&self, command: &str, args: Value) -> Result<(Value, Option<Vec<u8>>), String>;
    /// The engine kind ("docx", "pptx") that owns an open document.
    fn kind_of(&self, doc: u64) -> Option<String>;
    /// The engines: their kinds and the extensions they open.
    fn engines(&self) -> Vec<(String, Vec<String>)>;
}

impl Host for key_office_kit::host::Client {
    fn request(&self, command: &str, args: Value) -> Result<(Value, Option<Vec<u8>>), String> {
        self.call(command, args, Vec::new()).map(|r| (r.result, r.binary))
    }
    fn kind_of(&self, doc: u64) -> Option<String> {
        key_office_kit::host::Client::kind_of(self, doc).map(str::to_string)
    }
    fn engines(&self) -> Vec<(String, Vec<String>)> {
        key_office_kit::host::Client::engines(self).into_iter().map(|(k, e)| (k.to_string(), e.iter().map(|x| x.to_string()).collect())).collect()
    }
}

/// The engines an action works in.
pub const BOTH: &[&str] = &["docx", "pptx"];
pub const DOCX: &[&str] = &["docx"];
pub const PPTX: &[&str] = &["pptx"];

/// One action: its name, what it does, the documents it works on, and its schemas.
pub struct Spec {
    /// `area.verb`: `document.open`, `slides.add`, `citations.insert`.
    pub name: &'static str,
    pub title: &'static str,
    pub description: &'static str,
    /// The engines whose documents it works on (an action without `doc` runs anywhere).
    pub kinds: &'static [&'static str],
    /// Whether it changes a document (or a file).
    pub mutates: bool,
    pub params: fn() -> Value,
    pub result: fn() -> Value,
    pub run: fn(&Ctx, &Value) -> Result<Value, String>,
}

impl Spec {
    pub fn describe(&self) -> Value {
        json!({
            "name": self.name,
            "title": self.title,
            "description": self.description,
            "kinds": self.kinds,
            "mutates": self.mutates,
            "params": (self.params)(),
            "result": (self.result)(),
        })
    }
}

/// Every action, in catalogue order.
pub fn specs() -> Vec<Spec> {
    let mut v = Vec::new();
    v.extend(engine::discovery());
    v.extend(document::specs());
    v.extend(text::specs());
    v.extend(slides::specs());
    v.extend(citations::specs());
    v.extend(scan::specs());
    v.extend(engine::specs());
    v
}

/// The catalogue (`actions.list`, `key-office-host actions`): every action, or those that work
/// on one engine's documents.
pub fn catalog(kind: Option<&str>) -> Value {
    let actions: Vec<Value> = specs().iter().filter(|s| kind.is_none_or(|k| s.kinds.contains(&k))).map(Spec::describe).collect();
    json!({"version": 1, "actions": actions})
}

/// Runs an action: its parameters are checked against its schema, and its document must be one
/// of an engine it works in.
pub fn run(host: &dyn Host, name: &str, params: Value) -> Result<Value, String> {
    let all = specs();
    let spec = all.iter().find(|s| s.name == name).ok_or_else(|| {
        let near: Vec<&str> = all.iter().map(|s| s.name).filter(|n| n.split('.').next() == name.split('.').next()).collect();
        if near.is_empty() {
            format!("no action `{name}` (actions.list lists them)")
        } else {
            format!("no action `{name}`; {} has {}", name.split('.').next().unwrap_or(""), near.join(", "))
        }
    })?;
    let params = if params.is_null() { json!({}) } else { params };
    schema::check(&(spec.params)(), &params, "").map_err(|e| format!("{name}: {e}"))?;
    let ctx = Ctx { host };
    if let Some(doc) = params.get("doc").and_then(Value::as_u64) {
        let kind = ctx.kind(doc)?;
        if !spec.kinds.contains(&kind.as_str()) {
            return Err(format!("{name} works on {} documents, and document {doc} is {kind}", spec.kinds.join(" and ")));
        }
    }
    (spec.run)(&ctx, &params).map_err(|e| if e.starts_with(name) { e } else { format!("{name}: {e}") })
}

/// What an action runs with: the host, and the protocol calls actions share.
pub struct Ctx<'a> {
    pub host: &'a dyn Host,
}

impl Ctx<'_> {
    pub fn call(&self, command: &str, args: Value) -> Result<Value, String> {
        self.host.request(command, args).map(|(v, _)| v)
    }

    pub fn kind(&self, doc: u64) -> Result<String, String> {
        self.host.kind_of(doc).ok_or_else(|| format!("no open document {doc}"))
    }

    /// An engine command (`cmd.run`): its value.
    pub fn cmd(&self, doc: u64, id: &str, params: Value) -> Result<Value, String> {
        let v = self.call("cmd.run", json!({"doc": doc, "id": id, "params": params}))?;
        Ok(v.get("value").cloned().unwrap_or(Value::Null))
    }

    /// Several engine commands as one undo step (`cmd.runSteps`): their values.
    pub fn steps(&self, doc: u64, steps: &[(&str, Value)]) -> Result<Vec<Value>, String> {
        let commands: Vec<Value> = steps.iter().map(|(id, p)| json!({"id": id, "params": p})).collect();
        let v = self.call("cmd.runSteps", json!({"doc": doc, "commands": commands}))?;
        Ok(v.get("values").and_then(Value::as_array).cloned().unwrap_or_default())
    }

    /// A read-only query (`query {name, params}`): a host query or a pure engine command.
    pub fn query(&self, doc: u64, name: &str, params: Value) -> Result<Value, String> {
        self.call("query", json!({"doc": doc, "name": name, "params": params}))
    }
}

/// Whether an action works on an open document (its parameters have `doc`).
pub fn takes_doc(action: &str) -> bool {
    specs().iter().find(|s| s.name == action).is_some_and(|s| (s.params)()["properties"].get("doc").is_some())
}

/// The parameters' `doc`.
pub(crate) fn doc_of(p: &Value) -> Result<u64, String> {
    p.get("doc").and_then(Value::as_u64).ok_or_else(|| "`doc` is required".to_string())
}

pub(crate) fn str_of<'a>(p: &'a Value, k: &str) -> Option<&'a str> {
    p.get(k).and_then(Value::as_str)
}

/// Copies the keys present in `from` into `to` (parameters passed through to the engine).
pub(crate) fn copy(from: &Value, to: &mut Value, keys: &[(&str, &str)]) {
    for (src, dst) in keys {
        if let Some(v) = from.get(*src).filter(|v| !v.is_null()) {
            to[*dst] = v.clone();
        }
    }
}

/// Words as Key's Info counts them: runs of letters and digits, with `'`, `’` and `-` inside.
pub fn count_words(text: &str) -> usize {
    let mut n = 0;
    let mut inside = false;
    for c in text.chars() {
        if c.is_alphanumeric() {
            if !inside {
                n += 1;
            }
            inside = true;
        } else if !(inside && matches!(c, '\'' | '’' | '-')) {
            inside = false;
        }
    }
    n
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn every_action_is_named_described_and_schemad() {
        let all = specs();
        let mut names: Vec<&str> = all.iter().map(|s| s.name).collect();
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), all.len(), "action names are unique");
        for s in &all {
            assert!(s.name.contains('.') && !s.description.is_empty() && !s.title.is_empty(), "{}", s.name);
            let p = (s.params)();
            assert_eq!(p["type"], "object", "{}: params are an object", s.name);
            assert_eq!(p["additionalProperties"], json!(false), "{}: params are closed", s.name);
            assert!(!s.kinds.is_empty(), "{}", s.name);
            // An action on a document takes it as `doc`.
            if s.kinds.len() == 1 {
                assert!(p["properties"].get("doc").is_some(), "{}: one engine's action takes `doc`", s.name);
            }
            assert!((s.result)().is_object(), "{}", s.name);
        }
        assert_eq!(catalog(Some("pptx"))["actions"].as_array().unwrap().iter().filter(|a| a["name"] == "style.apply").count(), 0);
    }

    #[test]
    fn words_are_counted_as_the_inspector_counts_them() {
        assert_eq!(count_words("Bed nets cut cases—in children’s homes; well-known 3.5"), 10);
        assert_eq!(count_words("  "), 0);
    }
}
