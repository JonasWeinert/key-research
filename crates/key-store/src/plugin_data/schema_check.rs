//! The part of JSON Schema plugin data declarations use, checked on every write: `type`
//! (one or a list), `enum`, `const`, `properties`, `required`, `additionalProperties`
//! (false or a schema), `items`, `minLength`/`maxLength`, `minimum`/`maximum`,
//! `minItems`/`maxItems`. Other keywords (`format`, `description`, …) are accepted and ignored.
use serde_json::Value as Json;

/// Why `value` does not fit `schema`, naming where (`$.a.b`); `None` when it fits.
pub fn violation(schema: &Json, value: &Json) -> Option<String> {
    check(schema, value, "$")
}

fn type_name(value: &Json) -> &'static str {
    match value {
        Json::Null => "null",
        Json::Bool(_) => "boolean",
        Json::Number(n) if n.is_i64() || n.is_u64() => "integer",
        Json::Number(_) => "number",
        Json::String(_) => "string",
        Json::Array(_) => "array",
        Json::Object(_) => "object",
    }
}

fn is_type(value: &Json, ty: &str) -> bool {
    let actual = type_name(value);
    actual == ty || (ty == "number" && actual == "integer") || (ty == "integer" && value.as_f64().is_some_and(|f| f.fract() == 0.0))
}

fn check(schema: &Json, value: &Json, at: &str) -> Option<String> {
    let Some(schema) = schema.as_object() else {
        // `true` and `{}` allow anything; `false` nothing.
        return (schema == &Json::Bool(false)).then(|| format!("{at} is not allowed"));
    };
    if let Some(ty) = schema.get("type") {
        let types: Vec<&str> = match ty {
            Json::String(t) => vec![t.as_str()],
            Json::Array(list) => list.iter().filter_map(Json::as_str).collect(),
            _ => vec![],
        };
        if !types.is_empty() && !types.iter().any(|t| is_type(value, t)) {
            return Some(format!("{at} should be {}, not {}", types.join(" or "), type_name(value)));
        }
    }
    if let Some(options) = schema.get("enum").and_then(Json::as_array) {
        if !options.contains(value) {
            return Some(format!("{at} is not one of the allowed values"));
        }
    }
    if let Some(constant) = schema.get("const") {
        if constant != value {
            return Some(format!("{at} should be {constant}"));
        }
    }
    let number = |key: &str| schema.get(key).and_then(Json::as_f64);
    match value {
        Json::String(text) => {
            let length = text.chars().count() as f64;
            if number("minLength").is_some_and(|min| length < min) {
                return Some(format!("{at} is too short"));
            }
            if number("maxLength").is_some_and(|max| length > max) {
                return Some(format!("{at} is too long"));
            }
        }
        Json::Number(n) => {
            let n = n.as_f64().unwrap_or(0.0);
            if number("minimum").is_some_and(|min| n < min) {
                return Some(format!("{at} is below the minimum"));
            }
            if number("maximum").is_some_and(|max| n > max) {
                return Some(format!("{at} is above the maximum"));
            }
        }
        Json::Array(list) => {
            if number("minItems").is_some_and(|min| (list.len() as f64) < min) {
                return Some(format!("{at} has too few items"));
            }
            if number("maxItems").is_some_and(|max| (list.len() as f64) > max) {
                return Some(format!("{at} has too many items"));
            }
            if let Some(items) = schema.get("items") {
                for (index, item) in list.iter().enumerate() {
                    if let Some(problem) = check(items, item, &format!("{at}[{index}]")) {
                        return Some(problem);
                    }
                }
            }
        }
        Json::Object(object) => {
            for name in schema.get("required").and_then(Json::as_array).into_iter().flatten().filter_map(Json::as_str) {
                if !object.contains_key(name) {
                    return Some(format!("{at}.{name} is required"));
                }
            }
            let properties = schema.get("properties").and_then(Json::as_object);
            for (name, item) in object {
                let path = format!("{at}.{name}");
                match properties.and_then(|p| p.get(name)) {
                    Some(property) => {
                        if let Some(problem) = check(property, item, &path) {
                            return Some(problem);
                        }
                    }
                    None => {
                        if let Some(extra) = schema.get("additionalProperties") {
                            if let Some(problem) = check(extra, item, &path) {
                                return Some(problem);
                            }
                        }
                    }
                }
            }
        }
        _ => {}
    }
    None
}

#[cfg(test)]
mod tests {
    use super::violation;
    use serde_json::json;

    #[test]
    fn the_supported_keywords_accept_and_reject() {
        let schema = json!({
            "type": "object",
            "required": ["state"],
            "additionalProperties": false,
            "properties": {
                "state": { "type": "string", "enum": ["checked", "failed"] },
                "score": { "type": ["number", "null"], "minimum": 0, "maximum": 10 },
                "studies": { "type": "array", "items": { "type": "string", "maxLength": 3 }, "maxItems": 2 }
            }
        });
        assert_eq!(violation(&schema, &json!({"state": "checked", "score": 3.5, "studies": ["a"]})), None);
        assert_eq!(violation(&schema, &json!({"state": "checked", "score": null})), None);
        assert!(violation(&schema, &json!({})).unwrap().contains("$.state is required"));
        assert!(violation(&schema, &json!({"state": "other"})).unwrap().contains("allowed values"));
        assert!(violation(&schema, &json!({"state": "failed", "extra": 1})).unwrap().contains("$.extra is not allowed"));
        assert!(violation(&schema, &json!({"state": "failed", "score": 11})).unwrap().contains("maximum"));
        assert!(violation(&schema, &json!({"state": "failed", "studies": ["abcd"]})).unwrap().contains("$.studies[0] is too long"));
        assert!(violation(&schema, &json!({"state": 4})).unwrap().contains("should be string, not integer"));
        assert_eq!(violation(&json!({"type": "integer"}), &json!(4.0)), None);
        assert_eq!(violation(&json!({"format": "date-time"}), &json!("anything")), None);
    }
}
