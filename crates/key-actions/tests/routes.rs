use serde_json::{Value, json};
fn example(schema: &Value) -> Value {
    if let Some(value) = schema.get("const") {
        return value.clone();
    }
    if let Some(variant) = schema["oneOf"].as_array().and_then(|a| a.first()) {
        return example(variant);
    }
    if let Some(value) = schema["enum"].as_array().and_then(|a| a.first()) {
        return value.clone();
    }
    if schema.get("type").is_none() {
        return Value::Null;
    }
    match schema["type"]
        .as_str()
        .or_else(|| schema["type"].as_array().and_then(|a| a[0].as_str()))
        .unwrap()
    {
        "object" => {
            let mut result = json!({});
            for key in schema["required"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
            {
                result[key] = if key == "workspaceId" {
                    json!("one")
                } else if key == "plugin" {
                    // A plugin id as a target (plugin data's uninstall and delete).
                    json!("org.example.plugin")
                } else {
                    example(&schema["properties"][key])
                };
            }
            result
        }
        "string" => json!(""),
        "array" => json!([]),
        "integer" | "number" => schema.get("minimum").cloned().unwrap_or(json!(0)),
        "boolean" => json!(false),
        "null" => Value::Null,
        other => panic!("Unhandled schema type {other}"),
    }
}
#[test]
fn scheduling_routes_match_real_typed_preparation_for_every_action() {
    let routes = key_actions::desktop_routes();
    let catalogue = key_actions::desktop_catalogue();
    assert_eq!(routes.len(), catalogue.actions.len());
    for spec in catalogue.actions {
        // Plugin data's own actions run as a plugin the kernel stamps.
        let caller = key_actions::plugin_data::PluginCaller::new("org.example.plugin").unwrap();
        let call = key_actions::prepare_as(&spec.name, example(&spec.params), Some(&caller)).unwrap();
        assert_eq!(routes[&spec.name], call.command, "{}", spec.name);
    }
}
