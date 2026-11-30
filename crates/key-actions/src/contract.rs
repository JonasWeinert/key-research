use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::BTreeSet, fmt};

pub const VERSION: u32 = 1;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Target {
    Desktop,
    Office,
    Renderer,
    Main,
}

/// Office's existing shape with explicit execution ownership and applicable contexts.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Spec {
    pub name: String,
    pub title: String,
    pub description: String,
    pub kinds: Vec<String>,
    pub mutates: bool,
    /// A write that loses or overwrites data beyond undo (`register::DESTRUCTIVE`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub destructive: bool,
    pub params: Value,
    pub result: Value,
    pub contexts: Vec<String>,
    pub target: Target,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Catalogue {
    pub version: u32,
    pub actions: Vec<Spec>,
}

impl Catalogue {
    pub fn new(actions: Vec<Spec>) -> Result<Self, String> {
        let catalogue = Self {
            version: VERSION,
            actions,
        };
        catalogue.validate()?;
        Ok(catalogue)
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.version != VERSION {
            return Err(format!(
                "Unsupported action catalogue version {}",
                self.version
            ));
        }
        let mut names = BTreeSet::new();
        for spec in &self.actions {
            if !valid_name(&spec.name)
                || spec.title.trim().is_empty()
                || spec.description.trim().is_empty()
                || spec.contexts.is_empty()
                || spec.contexts.iter().any(|c| c.trim().is_empty())
                || spec.params.get("type").and_then(Value::as_str) != Some("object")
                || !spec.result.is_object()
            {
                return Err(format!("Invalid action spec: {}", spec.name));
            }
            if !names.insert(&spec.name) {
                return Err(format!("Duplicate action: {}", spec.name));
            }
        }
        Ok(())
    }
}

fn valid_name(name: &str) -> bool {
    name.split('.').count() > 1
        && name.split('.').all(|part| {
            part.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
                && part
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'-')
        })
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    UnknownAction,
    InvalidParams,
    TargetUnavailable,
    ExecutionFailed,
    /// The action exists but what it names (a source, a note…) does not.
    NotFound,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct ActionError {
    pub action: String,
    pub code: ErrorCode,
    pub message: String,
}

impl ActionError {
    pub fn new(action: &str, code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            action: action.into(),
            code,
            message: message.into(),
        }
    }
}
impl fmt::Display for ActionError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.action, self.message)
    }
}
impl std::error::Error for ActionError {}

#[cfg(test)]
mod contract_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn contract_round_trips_the_cross_language_fixture() {
        let fixture: Value =
            serde_json::from_str(include_str!("../fixtures/contract.json")).unwrap();
        let catalogue: Catalogue = serde_json::from_value(fixture["catalogue"].clone()).unwrap();
        catalogue.validate().unwrap();
        assert_eq!(
            serde_json::to_value(catalogue).unwrap(),
            fixture["catalogue"]
        );
        for value in fixture["errors"].as_array().unwrap() {
            let error: ActionError = serde_json::from_value(value.clone()).unwrap();
            assert!(error.to_string().starts_with("ui.tab.open: "));
            assert_eq!(serde_json::to_value(error).unwrap(), *value);
        }
    }
    #[test]
    fn contract_rejects_duplicates_bad_names_versions_and_incomplete_schemas() {
        let value: Value = serde_json::from_str(include_str!("../fixtures/contract.json")).unwrap();
        let catalogue: Catalogue = serde_json::from_value(value["catalogue"].clone()).unwrap();
        assert!(
            Catalogue::new(vec![
                catalogue.actions[0].clone(),
                catalogue.actions[0].clone()
            ])
            .unwrap_err()
            .contains("Duplicate")
        );
        let mut bad = catalogue.clone();
        bad.version = 2;
        assert!(bad.validate().is_err());
        for name in ["", "one", ".open", "ui..open", "ui.3open", "ui.open!", "ui.open_tab"] {
            bad = catalogue.clone();
            bad.actions[0].name = name.into();
            assert!(bad.validate().is_err(), "{name}");
        }
        bad = catalogue;
        bad.actions[0].params = json!({});
        assert!(bad.validate().is_err());
    }
}
