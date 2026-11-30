//! WIT generated from the action catalogue's JSON Schemas, so a WASM plugin in any language
//! gets typed bindings for every action it may call (wit-bindgen, componentize-py, jco, …).
//! One interface per namespace (`library.source.get` → interface `library-source`, func
//! `get`). Closed scalar properties become record fields; open shapes (stored rows, metadata,
//! results) stay `json` strings validated by the kernel against the same schema. Names map
//! camelCase → kebab-case and back deterministically, so the canonical-ABI adapter needs no table.
use serde_json::Value;
use std::collections::BTreeMap;
use std::fmt::Write;

pub fn kebab(name: &str) -> String {
    let mut out = String::new();
    for (i, ch) in name.chars().enumerate() {
        if ch.is_ascii_uppercase() {
            if i > 0 && !out.ends_with('-') {
                out.push('-');
            }
            out.push(ch.to_ascii_lowercase());
        } else if ch == '_' || ch == '.' {
            out.push('-');
        } else {
            out.push(ch);
        }
    }
    out
}

/// `%`-escaped so keywords such as `list`, `type` or `record` stay valid identifiers.
fn ident(name: &str) -> String {
    format!("%{}", kebab(name))
}

fn wit_type(schema: &Value) -> String {
    let scalar = |t: &str, schema: &Value| -> Option<String> {
        Some(match t {
            "string" => "string".into(),
            "integer" => "s64".into(),
            "number" => "f64".into(),
            "boolean" => "bool".into(),
            "array" => match schema
                .get("items")
                .and_then(|i| i.get("type"))
                .and_then(Value::as_str)
            {
                Some(inner @ ("string" | "integer" | "number" | "boolean")) => {
                    format!("list<{}>", scalar_name(inner))
                }
                _ => return None,
            },
            _ => return None,
        })
    };
    match schema.get("type") {
        Some(Value::String(t)) => scalar(t, schema).unwrap_or_else(|| "json".into()),
        Some(Value::Array(types)) => {
            let non_null: Vec<&str> = types
                .iter()
                .filter_map(Value::as_str)
                .filter(|t| *t != "null")
                .collect();
            match (non_null.as_slice(), types.len() - non_null.len()) {
                ([one], 1) => scalar(one, schema).map_or("json".into(), |t| format!("option<{t}>")),
                ([one], 0) => scalar(one, schema).unwrap_or_else(|| "json".into()),
                _ => "json".into(),
            }
        }
        _ => "json".into(),
    }
}

fn scalar_name(t: &str) -> &'static str {
    match t {
        "string" => "string",
        "integer" => "s64",
        "number" => "f64",
        _ => "bool",
    }
}

fn docs(out: &mut String, indent: &str, text: &str) {
    for line in text.lines() {
        let _ = writeln!(out, "{indent}/// {line}");
    }
}

/// Renders `{version, actions: [Spec]}` as a WIT package.
pub fn catalogue_wit(catalogue: &Value, package: &str) -> Result<String, String> {
    let actions = catalogue
        .get("actions")
        .and_then(Value::as_array)
        .ok_or("catalogue has no actions")?;
    let mut by_namespace: BTreeMap<String, Vec<&Value>> = BTreeMap::new();
    for action in actions {
        let name = action
            .get("name")
            .and_then(Value::as_str)
            .ok_or("action without a name")?;
        let (namespace, _) = name
            .rsplit_once('.')
            .ok_or_else(|| format!("{name} has no namespace"))?;
        by_namespace
            .entry(namespace.to_string())
            .or_default()
            .push(action);
    }
    let mut out = String::new();
    let _ = writeln!(out, "package {package};\n");
    out.push_str(
        "interface types {\n    /// A JSON document, validated by the kernel against the action's schema.\n    type json = string;\n    enum error-code { unknown-action, invalid-params, target-unavailable, execution-failed, permission-denied, timed-out }\n    record action-error { action: string, code: error-code, message: string }\n}\n",
    );
    for (namespace, actions) in &by_namespace {
        let _ = writeln!(
            out,
            "\ninterface {} {{\n    use types.{{json, action-error}};",
            ident(namespace)
        );
        for action in actions {
            let name = action["name"].as_str().unwrap_or_default();
            let verb = name.rsplit('.').next().unwrap_or_default();
            let params = &action["params"];
            let required: Vec<&str> = params
                .get("required")
                .and_then(Value::as_array)
                .map(|r| r.iter().filter_map(Value::as_str).collect())
                .unwrap_or_default();
            let props = params.get("properties").and_then(Value::as_object);
            let has_params = props.is_some_and(|p| !p.is_empty());
            if let Some(props) = props.filter(|p| !p.is_empty()) {
                let _ = writeln!(out, "\n    record {} {{", ident(&format!("{verb}-params")));
                for (field, schema) in props {
                    let mut ty = wit_type(schema);
                    if !required.contains(&field.as_str()) && !ty.starts_with("option<") {
                        ty = format!("option<{ty}>");
                    }
                    let _ = writeln!(out, "        {}: {ty},", ident(field));
                }
                out.push_str("    }\n");
            }
            out.push('\n');
            docs(
                &mut out,
                "    ",
                action
                    .get("description")
                    .and_then(Value::as_str)
                    .unwrap_or(""),
            );
            if action.get("mutates").and_then(Value::as_bool) == Some(true) {
                out.push_str("    /// Mutates.\n");
            }
            let args = if has_params {
                format!("params: {}", ident(&format!("{verb}-params")))
            } else {
                String::new()
            };
            let _ = writeln!(
                out,
                "    {}: func({args}) -> result<json, action-error>;",
                ident(verb)
            );
        }
        out.push_str("}\n");
    }
    let _ = writeln!(out, "\nworld catalogue {{");
    for namespace in by_namespace.keys() {
        let _ = writeln!(out, "    import {};", ident(namespace));
    }
    out.push_str("}\n");
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn names_map_to_kebab_case() {
        assert_eq!(kebab("setRemoved"), "set-removed");
        assert_eq!(kebab("library.fill.run"), "library-fill-run");
        assert_eq!(kebab("workspace_id"), "workspace-id");
        assert_eq!(kebab("workspaceId"), "workspace-id");
    }
}
