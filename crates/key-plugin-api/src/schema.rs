//! JSON Schema export. The committed copy (docs/architecture/plugin-interfaces/schema/
//! key-plugin.schema.json) is what the TS types are checked against; a test keeps the two
//! equal (`KEY_PLUGIN_API_BLESS=1 cargo test` rewrites it).
use crate::{ui::Node, Manifest, PluginRecord, UninstallChoice};
use schemars::generate::SchemaSettings;
use serde_json::{Value, json};

pub const SCHEMA_ID: &str = "https://key.app/schemas/plugin/0.1/key-plugin.schema.json";

/// One document: the manifest at the root, the other public shapes under `$defs`.
pub fn plugin_schema() -> Value {
    let mut generator = SchemaSettings::draft2020_12().into_generator();
    generator.subschema_for::<Manifest>();
    generator.subschema_for::<Node>();
    generator.subschema_for::<PluginRecord>();
    generator.subschema_for::<UninstallChoice>();
    let defs = generator.take_definitions(true);
    json!({
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "$id": SCHEMA_ID,
        "title": "Key plugin manifest",
        "$ref": "#/$defs/Manifest",
        "$defs": defs,
    })
}
