//! The when-condition cases the shell's TS mirror runs too (renderer/contributions/when.ts).
use key_plugin_api::When;
use serde_json::Value;
use std::collections::BTreeMap;

const FIXTURES: &str = include_str!("when-fixtures.json");

#[test]
fn shared_when_fixtures_evaluate_the_same_in_rust() {
    let fixtures: Value = serde_json::from_str(FIXTURES).unwrap();
    for case in fixtures["cases"].as_array().unwrap() {
        let when = When(case["when"].as_str().unwrap().into());
        if case["error"] == Value::Bool(true) {
            assert!(when.parse().is_err(), "{} should not parse", when.0);
            continue;
        }
        let context: BTreeMap<String, Value> =
            serde_json::from_value(case["context"].clone()).unwrap();
        assert_eq!(
            when.eval(&context).unwrap(),
            case["result"].as_bool().unwrap(),
            "{} with {}",
            when.0,
            case["context"]
        );
    }
    for case in fixtures["equalities"].as_array().unwrap() {
        let object: BTreeMap<String, Value> =
            serde_json::from_value(case["object"].clone()).unwrap();
        assert_eq!(
            When::from_equalities(&object).0,
            case["when"].as_str().unwrap()
        );
    }
}
