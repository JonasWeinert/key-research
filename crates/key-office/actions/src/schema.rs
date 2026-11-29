//! JSON Schema for the actions' parameters and results (the subset MCP tool schemas and the
//! CLI need), and the check every call's parameters go through before an action runs.

use serde_json::{Map, Value, json};

pub fn string(desc: &str) -> Value {
    json!({"type": "string", "description": desc})
}
pub fn integer(desc: &str) -> Value {
    json!({"type": "integer", "description": desc})
}
pub fn number(desc: &str) -> Value {
    json!({"type": "number", "description": desc})
}
pub fn boolean(desc: &str) -> Value {
    json!({"type": "boolean", "description": desc})
}
pub fn one_of(values: &[&str], desc: &str) -> Value {
    json!({"type": "string", "enum": values, "description": desc})
}
pub fn array(items: Value, desc: &str) -> Value {
    json!({"type": "array", "items": items, "description": desc})
}
/// Anything (an engine's own JSON).
pub fn any(desc: &str) -> Value {
    json!({"description": desc})
}
/// An object of exactly these properties.
pub fn object(props: Value, required: &[&str]) -> Value {
    json!({"type": "object", "properties": props, "required": required, "additionalProperties": false})
}
/// An object that may carry more than these properties (an engine's parameters, results).
pub fn open_object(props: Value, desc: &str) -> Value {
    json!({"type": "object", "properties": props, "description": desc})
}

/// The open document an action works on.
pub fn doc() -> Value {
    json!({"type": "integer", "minimum": 1, "description": "The open document (`document.open` / `document.new` answer it as `doc`)"})
}

/// A slide: its 0-based index, or its anchor (`slide:<key>`, as `document.outline` lists it).
pub fn slide() -> Value {
    json!({"type": ["integer", "string"], "description": "The slide: its 0-based index, or its anchor `slide:<key>` (document.outline)"})
}

/// A work as a Key citation cites it (Key's note `CiteItem`).
pub fn cite_item() -> Value {
    object(
        json!({
            "id": string("The work's Key library id (or a document-only id)"),
            "locator": string("\"12\", \"12–14\""),
            "label": string("page (default), chapter, section, paragraph, figure, table, line, volume, note"),
            "prefix": string("Text before the work (\"see \")"),
            "suffix": string("Text after it"),
            "suppressAuthor": boolean("Leave the author out (\"(2020)\")"),
            "authorOnly": boolean("Only the author"),
            "narrative": boolean("In the running text (\"Doe (2020)\")"),
        }),
        &["id"],
    )
}

/// The first place where `v` breaks `schema`, as a message naming the parameter.
pub fn check(schema: &Value, v: &Value, at: &str) -> Result<(), String> {
    let name = if at.is_empty() { "the parameters".to_string() } else { format!("`{at}`") };
    if let Some(t) = schema.get("type") {
        let types: Vec<&str> = match t {
            Value::String(s) => vec![s.as_str()],
            Value::Array(a) => a.iter().filter_map(Value::as_str).collect(),
            _ => vec![],
        };
        if !types.is_empty() && !types.iter().any(|t| is_type(v, t)) {
            return Err(format!("{name} must be {}", types.join(" or ")));
        }
    }
    if let Some(list) = schema.get("enum").and_then(Value::as_array)
        && !list.contains(v)
    {
        let names: Vec<String> = list.iter().map(|x| x.as_str().map_or_else(|| x.to_string(), str::to_string)).collect();
        return Err(format!("{name} must be one of {}", names.join(", ")));
    }
    if let Some(min) = schema.get("minimum").and_then(Value::as_f64)
        && v.as_f64().is_some_and(|n| n < min)
    {
        return Err(format!("{name} must be at least {min}"));
    }
    if let Value::Object(o) = v {
        let props = schema.get("properties").and_then(Value::as_object);
        for r in schema.get("required").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str) {
            if o.get(r).is_none_or(Value::is_null) {
                return Err(format!("`{}` is required", join(at, r)));
            }
        }
        let closed = schema.get("additionalProperties") == Some(&Value::Bool(false));
        for (k, x) in o {
            match props.and_then(|p| p.get(k)) {
                Some(s) if !x.is_null() => check(s, x, &join(at, k))?,
                Some(_) => {}
                None if closed => {
                    let known: Vec<&String> = props.map(Map::keys).into_iter().flatten().collect();
                    let known: Vec<&str> = known.iter().map(|s| s.as_str()).collect();
                    return Err(format!("`{}` is not a parameter here (known: {})", join(at, k), known.join(", ")));
                }
                None => {}
            }
        }
    }
    if let (Value::Array(a), Some(items)) = (v, schema.get("items")) {
        for (i, x) in a.iter().enumerate() {
            check(items, x, &format!("{at}[{i}]"))?;
        }
    }
    Ok(())
}

fn join(at: &str, k: &str) -> String {
    if at.is_empty() { k.to_string() } else { format!("{at}.{k}") }
}

fn is_type(v: &Value, t: &str) -> bool {
    match t {
        "string" => v.is_string(),
        "integer" => v.is_i64() || v.is_u64(),
        "number" => v.is_number(),
        "boolean" => v.is_boolean(),
        "object" => v.is_object(),
        "array" => v.is_array(),
        "null" => v.is_null(),
        _ => true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parameters_are_checked_against_their_schema() {
        let s = object(json!({"doc": doc(), "mode": one_of(&["a", "b"], ""), "items": array(cite_item(), "")}), &["doc"]);
        assert!(check(&s, &json!({"doc": 3}), "").is_ok());
        assert_eq!(check(&s, &json!({}), "").unwrap_err(), "`doc` is required");
        assert_eq!(check(&s, &json!({"doc": "x"}), "").unwrap_err(), "`doc` must be integer");
        assert!(check(&s, &json!({"doc": 1, "mode": "c"}), "").unwrap_err().contains("one of a, b"));
        assert!(check(&s, &json!({"doc": 1, "oops": 1}), "").unwrap_err().starts_with("`oops` is not a parameter here"));
        assert_eq!(check(&s, &json!({"doc": 1, "items": [{"locator": "2"}]}), "").unwrap_err(), "`items[0].id` is required");
        assert_eq!(check(&s, &json!({"doc": 0}), "").unwrap_err(), "`doc` must be at least 1");
    }
}
