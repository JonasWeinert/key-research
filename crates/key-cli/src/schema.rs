//! The JSON Schema subset Key's catalogue uses: validating parameters before they are sent,
//! turning `--name value` pairs into typed JSON, and writing examples for `key describe`.
//! Key validates again; this only makes mistakes show up early, with the parameter's path.

use crate::error::{CliError, Result};
use regex::Regex;
use serde_json::{Map, Value, json};

#[derive(Clone, Debug, PartialEq)]
pub struct Issue {
    /// JSON pointer-like path: `/target/section`.
    pub path: String,
    pub message: String,
}

fn resolve<'a>(schema: &'a Value, root: &'a Value) -> &'a Value {
    let mut current = schema;
    for _ in 0..16 {
        let Some(reference) = current.get("$ref").and_then(Value::as_str) else {
            return current;
        };
        let Some(pointer) = reference.strip_prefix('#') else {
            return current;
        };
        match root.pointer(pointer) {
            Some(target) => current = target,
            None => return current,
        }
    }
    current
}

fn types(schema: &Value) -> Vec<&str> {
    match schema.get("type") {
        Some(Value::String(t)) => vec![t.as_str()],
        Some(Value::Array(list)) => list.iter().filter_map(Value::as_str).collect(),
        _ => Vec::new(),
    }
}

fn type_of(value: &Value) -> &'static str {
    match value {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::Number(n)
            if n.is_i64() || n.is_u64() || n.as_f64().is_some_and(|f| f.fract() == 0.0) =>
        {
            "integer"
        }
        Value::Number(_) => "number",
        Value::String(_) => "string",
        Value::Array(_) => "array",
        Value::Object(_) => "object",
    }
}

fn type_matches(expected: &str, value: &Value) -> bool {
    let actual = type_of(value);
    expected == actual || (expected == "number" && actual == "integer")
}

fn describe_value(value: &Value) -> String {
    let text = value.to_string();
    if text.chars().count() > 40 {
        format!("{}…", text.chars().take(40).collect::<String>())
    } else {
        text
    }
}

/// Validates `value` against `schema`; an empty list means it passes.
pub fn validate(schema: &Value, value: &Value) -> Vec<Issue> {
    let mut issues = Vec::new();
    check(schema, value, schema, "", &mut issues);
    issues
}

fn push(issues: &mut Vec<Issue>, path: &str, message: String) {
    issues.push(Issue {
        path: if path.is_empty() {
            "/".into()
        } else {
            path.to_string()
        },
        message,
    });
}

fn check(schema: &Value, value: &Value, root: &Value, path: &str, issues: &mut Vec<Issue>) {
    let schema = resolve(schema, root);
    if schema == &Value::Bool(false) {
        push(issues, path, "is not allowed".into());
        return;
    }
    if !schema.is_object() {
        return;
    }
    let allowed = types(schema);
    if !allowed.is_empty() && !allowed.iter().any(|t| type_matches(t, value)) {
        push(
            issues,
            path,
            format!("should be {}, not {}", allowed.join(" or "), type_of(value)),
        );
        return;
    }
    if let Some(expected) = schema.get("const")
        && expected != value
    {
        push(
            issues,
            path,
            format!("should be {}", describe_value(expected)),
        );
    }
    if let Some(Value::Array(options)) = schema.get("enum")
        && !options.contains(value)
    {
        let list: Vec<String> = options.iter().map(describe_value).collect();
        push(
            issues,
            path,
            format!("should be one of {}", list.join(", ")),
        );
    }
    if let Some(not) = schema.get("not")
        && validate_inner(not, value, root)
    {
        push(
            issues,
            path,
            format!("{} is not allowed here", describe_value(value)),
        );
    }
    for keyword in ["oneOf", "anyOf"] {
        if let Some(Value::Array(branches)) = schema.get(keyword) {
            let passing = branches
                .iter()
                .filter(|branch| validate_inner(branch, value, root))
                .count();
            if passing == 0 || (keyword == "oneOf" && passing > 1) {
                // Report the closest branch: the one with a matching const/enum discriminator.
                let closest = branches
                    .iter()
                    .map(|b| resolve(b, root))
                    .find(|b| discriminator_matches(b, value, root));
                match closest {
                    Some(branch) => check(branch, value, root, path, issues),
                    None => push(
                        issues,
                        path,
                        format!(
                            "doesn't match any allowed shape{}",
                            shapes_hint(branches, root)
                        ),
                    ),
                }
            }
        }
    }
    if let Some(Value::Array(all)) = schema.get("allOf") {
        for branch in all {
            check(branch, value, root, path, issues);
        }
    }
    match value {
        Value::Object(map) => check_object(schema, map, root, path, issues),
        Value::Array(items) => {
            if let Some(min) = schema.get("minItems").and_then(Value::as_u64)
                && (items.len() as u64) < min
            {
                push(
                    issues,
                    path,
                    format!(
                        "needs at least {min} item{}",
                        if min == 1 { "" } else { "s" }
                    ),
                );
            }
            if let Some(max) = schema.get("maxItems").and_then(Value::as_u64)
                && items.len() as u64 > max
            {
                push(issues, path, format!("takes at most {max} items"));
            }
            let prefix = schema.get("prefixItems").and_then(Value::as_array);
            for (index, item) in items.iter().enumerate() {
                let item_schema = prefix
                    .and_then(|p| p.get(index))
                    .or_else(|| schema.get("items"));
                if let Some(item_schema) = item_schema {
                    check(item_schema, item, root, &format!("{path}/{index}"), issues);
                }
            }
        }
        Value::String(text) => {
            let length = text.chars().count() as u64;
            if let Some(min) = schema.get("minLength").and_then(Value::as_u64)
                && length < min
            {
                push(issues, path, format!("needs at least {min} characters"));
            }
            if let Some(max) = schema.get("maxLength").and_then(Value::as_u64)
                && length > max
            {
                push(issues, path, format!("takes at most {max} characters"));
            }
            if let Some(pattern) = schema.get("pattern").and_then(Value::as_str)
                && let Ok(regex) = Regex::new(pattern)
                && !regex.is_match(text)
            {
                push(
                    issues,
                    path,
                    if pattern == "\\S" {
                        "can't be blank".into()
                    } else {
                        format!("should match {pattern}")
                    },
                );
            }
        }
        Value::Number(number) => {
            let n = number.as_f64().unwrap_or(0.0);
            if let Some(min) = schema.get("minimum").and_then(Value::as_f64)
                && n < min
            {
                push(issues, path, format!("should be at least {min}"));
            }
            if let Some(max) = schema.get("maximum").and_then(Value::as_f64)
                && n > max
            {
                push(issues, path, format!("should be at most {max}"));
            }
        }
        _ => {}
    }
}

fn discriminator_matches(branch: &Value, value: &Value, root: &Value) -> bool {
    let (Some(props), Some(map)) = (
        branch.get("properties").and_then(Value::as_object),
        value.as_object(),
    ) else {
        return false;
    };
    props.iter().any(|(key, prop)| {
        let prop = resolve(prop, root);
        let Some(actual) = map.get(key) else {
            return false;
        };
        prop.get("const") == Some(actual)
            || prop
                .get("enum")
                .and_then(Value::as_array)
                .is_some_and(|e| e.len() <= 8 && e.contains(actual))
    })
}

fn shapes_hint(branches: &[Value], root: &Value) -> String {
    let tags: Vec<String> = branches
        .iter()
        .filter_map(|b| {
            let props = resolve(b, root).get("properties")?.as_object()?;
            props.iter().find_map(|(key, prop)| {
                let prop = resolve(prop, root);
                prop.get("const")
                    .map(|c| format!("{key}={}", describe_value(c)))
                    .or_else(|| {
                        let e = prop.get("enum")?.as_array()?;
                        (e.len() <= 8).then(|| {
                            format!(
                                "{key}={}",
                                e.iter().map(describe_value).collect::<Vec<_>>().join("|")
                            )
                        })
                    })
            })
        })
        .collect();
    if tags.is_empty() {
        String::new()
    } else {
        format!(" ({})", tags.join("; "))
    }
}

fn validate_inner(schema: &Value, value: &Value, root: &Value) -> bool {
    let mut issues = Vec::new();
    check(schema, value, root, "", &mut issues);
    issues.is_empty()
}

fn check_object(
    schema: &Value,
    map: &Map<String, Value>,
    root: &Value,
    path: &str,
    issues: &mut Vec<Issue>,
) {
    let props = schema.get("properties").and_then(Value::as_object);
    if let Some(Value::Array(required)) = schema.get("required") {
        for key in required.iter().filter_map(Value::as_str) {
            if !map.contains_key(key) {
                push(issues, &format!("{path}/{key}"), "is required".into());
            }
        }
    }
    for (key, item) in map {
        let child = format!("{path}/{key}");
        match props.and_then(|p| p.get(key)) {
            Some(prop) => check(prop, item, root, &child, issues),
            None => match schema.get("additionalProperties") {
                Some(Value::Bool(false)) => {
                    let known: Vec<&str> = props
                        .map(|p| p.keys().map(String::as_str).collect())
                        .unwrap_or_default();
                    let suggestion = closest(key, &known)
                        .map(|s| format!("; did you mean `{s}`?"))
                        .unwrap_or_default();
                    push(
                        issues,
                        &child,
                        format!("isn't a parameter of this action{suggestion}"),
                    );
                }
                Some(extra @ Value::Object(_)) => check(extra, item, root, &child, issues),
                _ => {}
            },
        }
    }
}

/// The nearest name by edit distance, if it is close enough to be a typo.
pub fn closest<'a>(input: &str, candidates: &[&'a str]) -> Option<&'a str> {
    let input = input.to_lowercase();
    candidates
        .iter()
        .map(|c| (distance(&input, &c.to_lowercase()), *c))
        .filter(|(d, c)| *d <= 2.max(c.len() / 4))
        .min_by_key(|(d, _)| *d)
        .map(|(_, c)| c)
}

fn distance(a: &str, b: &str) -> usize {
    let b: Vec<char> = b.chars().collect();
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, ca) in a.chars().enumerate() {
        let mut previous = row[0];
        row[0] = i + 1;
        for (j, cb) in b.iter().enumerate() {
            let current = row[j + 1];
            row[j + 1] = (row[j + 1] + 1)
                .min(row[j] + 1)
                .min(previous + usize::from(ca != *cb));
            previous = current;
        }
    }
    row[b.len()]
}

/// Turns issues into one validation error.
pub fn into_error(action: &str, issues: Vec<Issue>) -> CliError {
    let lines: Vec<String> = issues
        .iter()
        .map(|i| format!("{} {}", display_path(&i.path), i.message))
        .collect();
    let details = json!(
        issues
            .iter()
            .map(|i| json!({"path": i.path, "message": i.message}))
            .collect::<Vec<_>>()
    );
    CliError::validation(format!(
        "Parameters for {action} don't match its schema:\n  {}",
        lines.join("\n  ")
    ))
    .hint(format!("`key describe {action}` shows the parameters."))
    .details(details)
}

fn display_path(path: &str) -> String {
    if path == "/" {
        "the parameters".into()
    } else {
        format!("`{}`", path.trim_start_matches('/').replace('/', "."))
    }
}

/// A short type label for a schema: `string`, `integer?`, `string[]`, `object`, `"a"|"b"`.
pub fn type_label(schema: &Value, root: &Value) -> String {
    let schema = resolve(schema, root);
    if let Some(c) = schema.get("const") {
        return c.to_string();
    }
    if let Some(Value::Array(options)) = schema.get("enum") {
        let labels: Vec<String> = options
            .iter()
            .map(|o| {
                if o.is_null() {
                    "null".into()
                } else {
                    o.to_string()
                }
            })
            .collect();
        return labels.join("|");
    }
    if let Some(Value::Array(branches)) = schema.get("oneOf").or_else(|| schema.get("anyOf")) {
        let labels: Vec<String> = branches.iter().map(|b| type_label(b, root)).collect();
        let mut unique: Vec<String> = Vec::new();
        for label in labels {
            if !unique.contains(&label) {
                unique.push(label);
            }
        }
        return unique.join(" | ");
    }
    let mut kinds = types(schema);
    let nullable = kinds.contains(&"null") && kinds.len() > 1;
    kinds.retain(|k| *k != "null");
    let base = match kinds.as_slice() {
        ["array"] => format!(
            "{}[]",
            schema
                .get("items")
                .map(|i| type_label(i, root))
                .filter(|l| !l.contains(' '))
                .unwrap_or_else(|| "any".into())
        ),
        [] => "any".into(),
        list => list.join("|"),
    };
    if nullable { format!("{base}?") } else { base }
}

/// An example value that satisfies the schema's required parts.
pub fn example(schema: &Value, root: &Value, name: &str, depth: usize) -> Value {
    let schema = resolve(schema, root);
    if depth > 6 {
        return Value::Null;
    }
    if let Some(c) = schema.get("const") {
        return c.clone();
    }
    if let Some(Value::Array(options)) = schema.get("enum") {
        return options
            .iter()
            .find(|o| !o.is_null())
            .cloned()
            .unwrap_or(Value::Null);
    }
    if let Some(Value::Array(branches)) = schema.get("oneOf").or_else(|| schema.get("anyOf")) {
        let first = branches.iter().find(|b| {
            !types(resolve(b, root)).contains(&"null") || types(resolve(b, root)).len() > 1
        });
        return first
            .map(|b| example(b, root, name, depth + 1))
            .unwrap_or(Value::Null);
    }
    let kinds = types(schema);
    let kind = kinds.iter().find(|k| **k != "null").copied().unwrap_or(
        if kinds.is_empty() && schema.get("properties").is_some() {
            "object"
        } else {
            "null"
        },
    );
    match kind {
        "object" => {
            let mut out = Map::new();
            let required: Vec<&str> = schema
                .get("required")
                .and_then(Value::as_array)
                .map(|r| r.iter().filter_map(Value::as_str).collect())
                .unwrap_or_default();
            if let Some(props) = schema.get("properties").and_then(Value::as_object) {
                for (key, prop) in props {
                    if required.contains(&key.as_str()) {
                        out.insert(key.clone(), example(prop, root, key, depth + 1));
                    }
                }
            }
            Value::Object(out)
        }
        "array" => match schema.get("items") {
            Some(items) => json!([example(items, root, name, depth + 1)]),
            None => json!([]),
        },
        "string" => json!(string_example(name)),
        "integer" => json!(
            schema
                .get("minimum")
                .and_then(Value::as_i64)
                .filter(|m| *m > 0)
                .unwrap_or(if name.ends_with("Id") { 1 } else { 10 })
        ),
        "number" => json!(1.0),
        "boolean" => json!(true),
        _ => Value::Null,
    }
}

fn string_example(name: &str) -> String {
    match name {
        "workspaceId" => "<workspace>".into(),
        "text" | "query" => "sleep and memory".into(),
        "title" | "name" => "Reading list".into(),
        "body" => "Notes in Markdown".into(),
        "url" => "https://example.org/article".into(),
        "doi" => "10.1000/xyz123".into(),
        "format" => "bibtex".into(),
        "style" => "apa".into(),
        "path" => "/Users/me/Documents/paper.pdf".into(),
        _ if name.ends_with("Id") || name == "id" => format!("<{name}>"),
        _ => format!("<{name}>"),
    }
}

/// Looks up the schema for a dotted parameter path such as `target.section`.
pub fn property<'a>(schema: &'a Value, root: &'a Value, path: &[&str]) -> Option<&'a Value> {
    let mut current = resolve(schema, root);
    for segment in path {
        let next = current
            .get("properties")
            .and_then(|p| p.get(*segment))
            .or_else(|| {
                // A segment inside a oneOf: take the first branch that has it.
                current
                    .get("oneOf")
                    .or_else(|| current.get("anyOf"))
                    .and_then(Value::as_array)?
                    .iter()
                    .find_map(|b| resolve(b, root).get("properties")?.get(*segment))
            })?;
        current = resolve(next, root);
    }
    Some(current)
}

/// Converts a command-line value to JSON, guided by the parameter's schema:
/// numbers and booleans are parsed, arrays split on commas (or take JSON), objects take JSON,
/// `null` is null where allowed, and strings stay as typed.
pub fn coerce(
    schema: Option<&Value>,
    root: &Value,
    raw: &str,
) -> std::result::Result<Value, String> {
    let Some(schema) = schema.map(|s| resolve(s, root)) else {
        return Ok(serde_json::from_str(raw).unwrap_or_else(|_| Value::String(raw.to_string())));
    };
    let mut kinds = types(schema);
    if kinds.is_empty() {
        if let Some(Value::Array(options)) = schema.get("enum") {
            kinds = options.iter().map(type_of).collect();
        } else if let Some(c) = schema.get("const") {
            kinds = vec![type_of(c)];
        } else if schema.get("oneOf").is_some()
            || schema.get("anyOf").is_some()
            || schema.get("properties").is_some()
        {
            kinds = vec!["object"];
        }
    }
    if raw == "null" && kinds.contains(&"null") {
        return Ok(Value::Null);
    }
    if kinds.is_empty() {
        return Ok(serde_json::from_str(raw).unwrap_or_else(|_| Value::String(raw.to_string())));
    }
    let wants = |k: &str| kinds.contains(&k);
    if wants("boolean") {
        match raw.to_ascii_lowercase().as_str() {
            "true" | "yes" | "on" | "1" => return Ok(json!(true)),
            "false" | "no" | "off" | "0" => return Ok(json!(false)),
            _ => {}
        }
    }
    if wants("integer")
        && let Ok(n) = raw.parse::<i64>()
    {
        return Ok(json!(n));
    }
    if wants("number")
        && let Ok(n) = raw.parse::<f64>()
    {
        return Ok(json!(n));
    }
    if (wants("object") || wants("array")) && (raw.starts_with('{') || raw.starts_with('[')) {
        return serde_json::from_str(raw).map_err(|e| format!("isn't valid JSON ({e})"));
    }
    if wants("array") {
        let items = schema.get("items");
        let parts: Vec<&str> = if raw.is_empty() {
            Vec::new()
        } else {
            raw.split(',').map(str::trim).collect()
        };
        return parts
            .into_iter()
            .map(|part| coerce(items, root, part))
            .collect::<std::result::Result<Vec<_>, _>>()
            .map(Value::Array);
    }
    if wants("string") {
        return Ok(Value::String(raw.to_string()));
    }
    if wants("object") {
        return Err("takes a JSON object, such as '{\"key\":\"value\"}'".into());
    }
    Err(format!("should be {}", kinds.join(" or ")))
}

/// Parses `--name value`, `--name=value`, `--flag`, `--no-flag` and dotted names into params.
pub fn params_from_args(schema: &Value, args: &[String]) -> Result<Map<String, Value>> {
    let mut out = Map::new();
    let mut index = 0;
    while index < args.len() {
        let arg = &args[index];
        let Some(name) = arg.strip_prefix("--") else {
            return Err(CliError::usage(format!(
                "Unexpected `{arg}`: give parameters as --name value"
            )));
        };
        let (name, inline) = match name.split_once('=') {
            Some((n, v)) => (n.to_string(), Some(v.to_string())),
            None => (name.to_string(), None),
        };
        let path: Vec<&str> = name.split('.').collect();
        let prop = property(schema, schema, &path);
        let is_bool = prop.is_some_and(|p| types(p).contains(&"boolean"));
        let (path, raw): (Vec<&str>, String) = match inline {
            Some(value) => (path, value),
            None if is_bool
                && args
                    .get(index + 1)
                    .is_none_or(|next| next.starts_with("--")) =>
            {
                (path, "true".into())
            }
            None if prop.is_none()
                && name.starts_with("no-")
                && property(schema, schema, &[&name[3..]])
                    .is_some_and(|p| types(p).contains(&"boolean")) =>
            {
                (vec![&name[3..]], "false".into())
            }
            None => {
                index += 1;
                let value = args
                    .get(index)
                    .ok_or_else(|| CliError::usage(format!("--{name} needs a value")))?;
                (path, value.clone())
            }
        };
        if prop.is_none() && property(schema, schema, &path).is_none() {
            let known: Vec<&str> = schema
                .get("properties")
                .and_then(Value::as_object)
                .map(|p| p.keys().map(String::as_str).collect())
                .unwrap_or_default();
            let suggestion = closest(path[0], &known)
                .map(|s| format!(" Did you mean --{s}?"))
                .unwrap_or_default();
            if schema.get("additionalProperties") == Some(&Value::Bool(false)) && path.len() == 1 {
                return Err(CliError::validation(format!(
                    "--{name} isn't a parameter of this action.{suggestion}"
                )));
            }
        }
        let value = coerce(property(schema, schema, &path), schema, &raw)
            .map_err(|message| CliError::validation(format!("--{name} {message}")))?;
        insert(&mut out, &path, value, &name)?;
        index += 1;
    }
    Ok(out)
}

fn insert(map: &mut Map<String, Value>, path: &[&str], value: Value, name: &str) -> Result<()> {
    if path.len() == 1 {
        match (map.get_mut(path[0]), value) {
            // Repeating an array parameter appends.
            (Some(Value::Array(existing)), Value::Array(more)) => existing.extend(more),
            (_, value) => {
                map.insert(path[0].to_string(), value);
            }
        }
        return Ok(());
    }
    let entry = map
        .entry(path[0].to_string())
        .or_insert_with(|| Value::Object(Map::new()));
    let Value::Object(child) = entry else {
        return Err(CliError::usage(format!(
            "--{name} conflicts with --{}",
            path[0]
        )));
    };
    insert(child, &path[1..], value, name)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn search_schema() -> Value {
        json!({
            "$defs": {"filter": {"type": "object", "additionalProperties": false, "required": ["field", "value"],
                "properties": {"field": {"type": "string"}, "value": {"type": "string"}, "any": {"type": "array", "items": {"$ref": "#/$defs/filter"}}}}},
            "type": "object", "additionalProperties": false, "required": ["workspaceId", "text"],
            "properties": {
                "workspaceId": {"type": "string", "pattern": "\\S", "not": {"const": "all"}},
                "text": {"type": "string"},
                "limit": {"type": ["integer", "null"], "minimum": 0},
                "ids": {"type": ["array", "null"], "items": {"type": "string"}},
                "tagExact": {"type": "boolean"},
                "filters": {"type": "array", "items": {"$ref": "#/$defs/filter"}},
                "target": {"oneOf": [
                    {"type": "object", "additionalProperties": false, "required": ["section"], "properties": {"section": {"enum": ["sources", "inbox"]}}},
                    {"type": "object", "additionalProperties": false, "required": ["section", "sourceId"], "properties": {"section": {"enum": ["source"]}, "sourceId": {"type": "string"}, "read": {"type": "boolean"}}}
                ]}
            }
        })
    }

    #[test]
    fn accepts_valid_params() {
        let schema = search_schema();
        let value = json!({"workspaceId": "w1", "text": "sleep", "limit": 5, "ids": null, "filters": [{"field": "creator", "value": "Ali"}], "target": {"section": "source", "sourceId": "s1"}});
        assert_eq!(validate(&schema, &value), vec![]);
    }

    #[test]
    fn reports_paths_and_suggestions() {
        let schema = search_schema();
        let issues = validate(
            &schema,
            &json!({"workspaceId": "all", "limt": 5, "filters": [{"field": 3, "value": "x"}]}),
        );
        let messages: Vec<String> = issues
            .iter()
            .map(|i| format!("{} {}", i.path, i.message))
            .collect();
        assert!(
            messages.contains(&"/text is required".to_string()),
            "{messages:?}"
        );
        assert!(
            messages.contains(&"/workspaceId \"all\" is not allowed here".to_string()),
            "{messages:?}"
        );
        assert!(
            messages.contains(
                &"/limt isn't a parameter of this action; did you mean `limit`?".to_string()
            ),
            "{messages:?}"
        );
        assert!(
            messages.contains(&"/filters/0/field should be string, not integer".to_string()),
            "{messages:?}"
        );
    }

    #[test]
    fn checks_one_of_by_discriminator() {
        let schema = search_schema();
        let issues = validate(
            &schema,
            &json!({"workspaceId": "w", "text": "x", "target": {"section": "source"}}),
        );
        assert_eq!(
            issues,
            vec![Issue {
                path: "/target/sourceId".into(),
                message: "is required".into()
            }]
        );
        let issues = validate(
            &schema,
            &json!({"workspaceId": "w", "text": "x", "target": {"section": "nowhere"}}),
        );
        assert_eq!(issues.len(), 1);
        assert!(
            issues[0].message.contains("section=\"sources\"|\"inbox\""),
            "{issues:?}"
        );
    }

    #[test]
    fn validates_numbers_and_lengths() {
        let schema = json!({"type": "object", "properties": {"n": {"type": "integer", "minimum": 1, "maximum": 3}, "s": {"type": "string", "maxLength": 2}, "a": {"type": "array", "minItems": 1}}});
        let issues = validate(&schema, &json!({"n": 0, "s": "abc", "a": []}));
        assert_eq!(issues.len(), 3);
        assert_eq!(validate(&schema, &json!({"n": 2.0})), vec![]);
        assert_eq!(validate(&schema, &json!({"n": 2.5})).len(), 1);
    }

    #[test]
    fn coerces_by_type() {
        let schema = search_schema();
        let root = &schema;
        let prop = |name: &str| property(&schema, root, &[name]);
        assert_eq!(coerce(prop("limit"), root, "20"), Ok(json!(20)));
        assert_eq!(coerce(prop("limit"), root, "null"), Ok(Value::Null));
        assert!(coerce(prop("limit"), root, "lots").is_err());
        assert_eq!(
            coerce(prop("ids"), root, "a, b,c"),
            Ok(json!(["a", "b", "c"]))
        );
        assert_eq!(coerce(prop("ids"), root, "[\"a\"]"), Ok(json!(["a"])));
        assert_eq!(coerce(prop("tagExact"), root, "yes"), Ok(json!(true)));
        assert_eq!(coerce(prop("text"), root, "42"), Ok(json!("42")));
        assert_eq!(coerce(None, root, "42"), Ok(json!(42)));
        assert_eq!(coerce(None, root, "hello"), Ok(json!("hello")));
    }

    #[test]
    fn parses_flag_lists() {
        let schema = search_schema();
        let args: Vec<String> = [
            "--text",
            "sleep",
            "--limit=5",
            "--tagExact",
            "--target.section",
            "source",
            "--target.sourceId",
            "s1",
            "--ids",
            "a",
            "--ids",
            "b,c",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        let params = params_from_args(&schema, &args).unwrap();
        assert_eq!(
            Value::Object(params),
            json!({"text": "sleep", "limit": 5, "tagExact": true, "target": {"section": "source", "sourceId": "s1"}, "ids": ["a", "b", "c"]})
        );
        let args = vec!["--no-tagExact".to_string()];
        assert_eq!(
            Value::Object(params_from_args(&schema, &args).unwrap()),
            json!({"tagExact": false})
        );
        let err = params_from_args(&schema, &["--limt".into(), "3".into()]).unwrap_err();
        assert_eq!(err.class, crate::error::Class::Validation);
        assert!(
            err.message.contains("Did you mean --limit?"),
            "{}",
            err.message
        );
        assert_eq!(
            params_from_args(&schema, &["--text".into()])
                .unwrap_err()
                .class,
            crate::error::Class::Usage
        );
    }

    #[test]
    fn writes_examples_and_labels() {
        let schema = search_schema();
        assert_eq!(
            example(&schema, &schema, "", 0),
            json!({"workspaceId": "<workspace>", "text": "sleep and memory"})
        );
        assert_eq!(
            type_label(property(&schema, &schema, &["limit"]).unwrap(), &schema),
            "integer?"
        );
        assert_eq!(
            type_label(property(&schema, &schema, &["ids"]).unwrap(), &schema),
            "string[]?"
        );
        assert_eq!(
            type_label(property(&schema, &schema, &["filters"]).unwrap(), &schema),
            "object[]"
        );
    }
}
