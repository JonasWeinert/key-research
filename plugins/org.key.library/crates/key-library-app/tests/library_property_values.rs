// The library's typed actions, moved with their commands from key-actions (whose tests these
// were): each is prepared against this package's manifest.
mod common;
use common::{exact, rejected};
use serde_json::json;

#[test]
fn setting_a_property_value_keeps_false_and_nested_values() {
    exact(&[
        ("library.property.setValue", "library_set_property", json!({"hash":"h","name":"Done","value":false})),
        ("library.property.setValue", "library_set_property", json!({"hash":"h","name":"Score","value":{"nested":[1]}})),
        ("library.source.details", "library_metadata_details", json!({"hash":"h"})),
    ]);
}

#[test]
fn setting_a_property_value_needs_its_value() {
    rejected(&[
        ("library.property.setValue", json!({"hash":"h","name":"Done"})),
        ("library.source.details", json!({})),
    ]);
}
