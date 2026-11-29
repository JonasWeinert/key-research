//! Discovery (what this host can do), the engines' own commands and queries (the escape hatch
//! to everything the editors' ribbons do: WordCraft's and DeckCraft's registries), and batches
//! of actions.

use serde_json::{Value, json};

use crate::schema::{any, array, boolean, doc, integer, object, one_of, open_object, string};
use crate::{BOTH, Ctx, Spec, doc_of, str_of};

pub fn discovery() -> Vec<Spec> {
    vec![Spec {
        name: "host.capabilities",
        title: "Capabilities",
        description: "What this host does: its engines and the files they open, and the actions that work on a kind of document (or on `doc`'s), with how many engine commands it has (engine.commands lists them).",
        kinds: BOTH,
        mutates: false,
        params: || object(json!({"doc": doc(), "kind": one_of(&["docx", "pptx"], "")}), &[]),
        result: || {
            open_object(
                json!({"engines": array(object(json!({"kind": string(""), "extensions": array(string(""), "")}), &["kind", "extensions"]), ""), "kind": string(""), "actions": array(string(""), "Action names"), "commands": integer("The engine's commands")}),
                "",
            )
        },
        run: capabilities,
    }]
}

pub fn specs() -> Vec<Spec> {
    vec![
        Spec {
            name: "engine.commands",
            title: "Engine commands",
            description: "The engine's own commands (WordCraft's for Word documents, DeckCraft's for decks): id, label, ribbon place, shortcut, parameters and whether it changes the document. `filter` matches id, label or place.",
            kinds: BOTH,
            mutates: false,
            params: || {
                object(
                    json!({"doc": doc(), "kind": one_of(&["docx", "pptx"], "Without `doc`"), "filter": string("A part of the id, label or place")}),
                    &[],
                )
            },
            result: || {
                object(
                    json!({"commands": array(open_object(json!({"id": string(""), "label": string(""), "location": string(""), "shortcut": string(""), "params": string(""), "mutates": boolean("")}), ""), "")}),
                    &["commands"],
                )
            },
            run: commands,
        },
        Spec {
            name: "engine.command",
            title: "Run engine command",
            description: "Runs one of the engine's commands on the document, as the ribbon would (engine.commands lists them, e.g. format.bold, insert.table {rows, cols}, slide.layout {layout}). It works where the editor's selection is: put it somewhere first (text.find, anchors) or use the commands that take ids.",
            kinds: BOTH,
            mutates: true,
            params: || {
                object(json!({"doc": doc(), "id": string("The command's id"), "params": open_object(json!({}), "Its parameters")}), &["doc", "id"])
            },
            result: || object(json!({"value": any("What the command answers")}), &["value"]),
            run: |c, p| {
                c.cmd(doc_of(p)?, str_of(p, "id").unwrap_or(""), p.get("params").cloned().filter(Value::is_object).unwrap_or_else(|| json!({})))
                    .map(|v| json!({"value": v}))
            },
        },
        Spec {
            name: "engine.query",
            title: "Engine query",
            description: "Asks the engine something without changing the document: a host query (styles.get, bookmarks.list, fields.list, doc.props, …) or any of the engine's commands that change nothing (document.inspect, slide.inspect, styles.list, …), its selection put back. `query {name: \"names\"}` lists them.",
            kinds: BOTH,
            mutates: false,
            params: || {
                object(json!({"doc": doc(), "name": string("The query"), "params": open_object(json!({}), "Its parameters")}), &["doc", "name"])
            },
            result: || object(json!({"value": any("The engine's answer")}), &["value"]),
            run: |c, p| {
                c.query(doc_of(p)?, str_of(p, "name").unwrap_or(""), p.get("params").cloned().unwrap_or(Value::Null)).map(|v| json!({"value": v}))
            },
        },
        Spec {
            name: "actions.batch",
            title: "Run several actions",
            description: "Runs actions in order, stopping at the first that fails unless `keepGoing`. With `doc`, every step works on it; a step that opens or makes a document (document.open, document.new) makes it the one the steps after it work on.",
            kinds: BOTH,
            mutates: true,
            params: || {
                object(
                    json!({"doc": doc(), "steps": array(object(json!({"action": string(""), "params": open_object(json!({}), "")}), &["action"]), ""), "keepGoing": boolean("")}),
                    &["steps"],
                )
            },
            result: || {
                object(
                    json!({"doc": integer("The document the last steps worked on"), "results": array(open_object(json!({"action": string(""), "ok": boolean(""), "result": any(""), "error": string("")}), ""), "")}),
                    &["results"],
                )
            },
            run: batch,
        },
    ]
}

fn capabilities(c: &Ctx, p: &Value) -> Result<Value, String> {
    let engines: Vec<Value> = c.host.engines().into_iter().map(|(kind, ext)| json!({"kind": kind, "extensions": ext})).collect();
    let kind = match p.get("doc").and_then(Value::as_u64) {
        Some(d) => Some(c.kind(d)?),
        None => str_of(p, "kind").map(str::to_string),
    };
    let mut out = json!({"engines": engines});
    if let Some(kind) = kind {
        let actions: Vec<&str> = crate::specs().iter().filter(|s| s.kinds.contains(&kind.as_str())).map(|s| s.name).collect();
        let args = match p.get("doc").and_then(Value::as_u64) {
            Some(d) => json!({"doc": d}),
            None => json!({"format": kind}),
        };
        let commands = c.call("commands.list", args)?.as_array().map_or(0, Vec::len);
        out["kind"] = json!(kind);
        out["actions"] = json!(actions);
        out["commands"] = json!(commands);
    } else {
        out["actions"] = json!(crate::specs().iter().map(|s| s.name).collect::<Vec<_>>());
    }
    Ok(out)
}

fn commands(c: &Ctx, p: &Value) -> Result<Value, String> {
    let args = match p.get("doc").and_then(Value::as_u64) {
        Some(d) => json!({"doc": d}),
        None => json!({"format": str_of(p, "kind").unwrap_or("docx")}),
    };
    let filter = str_of(p, "filter").unwrap_or("").to_lowercase();
    let all = c.call("commands.list", args)?;
    let list: Vec<Value> = all
        .as_array()
        .into_iter()
        .flatten()
        .filter(|cmd| {
            filter.is_empty() || ["id", "label", "location"].iter().any(|k| cmd[*k].as_str().is_some_and(|s| s.to_lowercase().contains(&filter)))
        })
        .cloned()
        .collect();
    Ok(json!({"commands": list}))
}

fn batch(c: &Ctx, p: &Value) -> Result<Value, String> {
    let keep_going = p["keepGoing"].as_bool().unwrap_or(false);
    let mut doc = p.get("doc").and_then(Value::as_u64);
    let mut results = Vec::new();
    for step in p["steps"].as_array().into_iter().flatten() {
        let action = step["action"].as_str().unwrap_or("");
        if action == "actions.batch" {
            return Err("a batch can't hold a batch".into());
        }
        let mut params = step.get("params").cloned().filter(Value::is_object).unwrap_or_else(|| json!({}));
        if let Some(d) = doc.filter(|_| crate::takes_doc(action) && params.get("doc").is_none()) {
            params["doc"] = json!(d);
        }
        match crate::run(c.host, action, params) {
            Ok(v) => {
                if let Some(d) = v.get("doc").and_then(Value::as_u64) {
                    doc = Some(d);
                }
                results.push(json!({"action": action, "ok": true, "result": v}));
            }
            Err(e) => {
                results.push(json!({"action": action, "ok": false, "error": e}));
                if !keep_going {
                    return Err(format!("step {} ({action}) failed: {e}", results.len()));
                }
            }
        }
    }
    Ok(json!({"doc": doc, "results": results}))
}
