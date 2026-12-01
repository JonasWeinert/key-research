//! Errors and exit codes. Every failure belongs to one class, and each class has its own exit
//! code, so scripts and agents can branch on the code without parsing messages.

use serde_json::{Value, json};
use std::fmt;

/// The error classes, each with a stable exit code (docs/cli.md, "Exit codes").
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Class {
    /// The action ran and failed, or something unexpected happened.
    Failure,
    /// The command line itself is wrong (unknown flag, missing argument).
    Usage,
    /// Key isn't running, or its local API is off or unreachable.
    NotRunning,
    /// No token, or Key no longer accepts it.
    Unauthorized,
    /// The client's grant refuses the call, or the person declined it in Key.
    Forbidden,
    /// Parameters don't match the action's schema.
    Validation,
    /// No such action, source, collection, note or database.
    NotFound,
    /// The target is busy or gone (closed window, stale revision, a pairing already waiting).
    Conflict,
    /// Interrupted (Ctrl-C).
    Interrupted,
}

impl Class {
    pub const ALL: [Class; 9] = [
        Class::Failure,
        Class::Usage,
        Class::NotRunning,
        Class::Unauthorized,
        Class::Forbidden,
        Class::Validation,
        Class::NotFound,
        Class::Conflict,
        Class::Interrupted,
    ];
    pub fn exit_code(self) -> u8 {
        match self {
            Class::Failure => 1,
            Class::Usage => 2,
            Class::NotRunning => 3,
            Class::Unauthorized => 4,
            Class::Forbidden => 5,
            Class::Validation => 6,
            Class::NotFound => 7,
            Class::Conflict => 8,
            Class::Interrupted => 130,
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Class::Failure => "failure",
            Class::Usage => "usage",
            Class::NotRunning => "not_running",
            Class::Unauthorized => "unauthorized",
            Class::Forbidden => "forbidden",
            Class::Validation => "validation",
            Class::NotFound => "not_found",
            Class::Conflict => "conflict",
            Class::Interrupted => "interrupted",
        }
    }
}

#[derive(Clone, Debug)]
pub struct CliError {
    pub class: Class,
    /// A machine code: Key's own (`invalid_params`, `scope_denied`, …) or the CLI's.
    pub code: String,
    pub message: String,
    /// What to do about it, for people.
    pub hint: Option<String>,
    /// Structured details, such as schema issues.
    pub details: Option<Value>,
}

pub type Result<T> = std::result::Result<T, CliError>;

impl CliError {
    pub fn new(class: Class, code: impl Into<String>, message: impl Into<String>) -> Self {
        CliError {
            class,
            code: code.into(),
            message: message.into(),
            hint: None,
            details: None,
        }
    }
    pub fn hint(mut self, hint: impl Into<String>) -> Self {
        self.hint = Some(hint.into());
        self
    }
    pub fn details(mut self, details: Value) -> Self {
        self.details = Some(details);
        self
    }
    pub fn usage(message: impl Into<String>) -> Self {
        Self::new(Class::Usage, "usage", message)
    }
    pub fn failure(message: impl Into<String>) -> Self {
        Self::new(Class::Failure, "failure", message)
    }
    pub fn not_found(code: &str, message: impl Into<String>) -> Self {
        Self::new(Class::NotFound, code, message)
    }
    pub fn validation(message: impl Into<String>) -> Self {
        Self::new(Class::Validation, "invalid_params", message)
    }
    pub fn exit_code(&self) -> u8 {
        self.class.exit_code()
    }
    /// The stable `--json` shape: `{"error":{class,code,message,hint?,details?,exitCode}}`.
    pub fn to_json(&self) -> Value {
        let mut error = json!({
            "class": self.class.name(),
            "code": self.code,
            "message": self.message,
            "exitCode": self.exit_code(),
        });
        if let Some(hint) = &self.hint {
            error["hint"] = json!(hint);
        }
        if let Some(details) = &self.details {
            error["details"] = details.clone();
        }
        json!({ "error": error })
    }
}

impl fmt::Display for CliError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl From<std::io::Error> for CliError {
    fn from(error: std::io::Error) -> Self {
        CliError::failure(error.to_string())
    }
}

/// Maps a transport error (`{error:{code,message}}`) or an action failure
/// (`{ok:false,error:{action,code,message}}`) from Key to a class.
pub fn from_api(status: u16, code: &str, message: &str) -> CliError {
    let class = match (status, code) {
        (_, "invalid_params") => Class::Validation,
        (_, "unknown_action") | (_, "not_found") => Class::NotFound,
        (_, "target_unavailable") | (_, "replay_unavailable") | (_, "pairing_pending") => {
            Class::Conflict
        }
        (_, "execution_failed") => Class::Failure,
        (401, _) | (_, "unauthorized") => Class::Unauthorized,
        (403, _) => Class::Forbidden,
        (400, _) | (413, _) | (415, _) => Class::Validation,
        (404, _) => Class::NotFound,
        (409, _) => Class::Conflict,
        _ => Class::Failure,
    };
    let mut error = CliError::new(class, code, message);
    error.hint = match (class, code) {
        (Class::Unauthorized, _) => {
            Some("Run `key login` to pair this command line with Key again.".into())
        }
        (_, "confirmation_required") => Some("Key asked, and the action was not allowed.".into()),
        (_, "scope_denied") => Some(
            "Change this client's grants in Key Settings → Local API, or run `key login` again."
                .into(),
        ),
        (_, "unknown_action") => {
            Some("`key actions` lists the actions this client may use.".into())
        }
        _ => None,
    };
    error
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exit_codes_are_distinct_and_stable() {
        let codes: Vec<u8> = Class::ALL.iter().map(|c| c.exit_code()).collect();
        assert_eq!(codes, vec![1, 2, 3, 4, 5, 6, 7, 8, 130]);
        let mut unique = codes.clone();
        unique.sort();
        unique.dedup();
        assert_eq!(unique.len(), codes.len());
    }

    #[test]
    fn api_errors_map_to_classes() {
        assert_eq!(
            from_api(400, "invalid_params", "x").class,
            Class::Validation
        );
        assert_eq!(from_api(404, "unknown_action", "x").class, Class::NotFound);
        assert_eq!(
            from_api(409, "target_unavailable", "x").class,
            Class::Conflict
        );
        assert_eq!(from_api(422, "execution_failed", "x").class, Class::Failure);
        assert_eq!(
            from_api(401, "unauthorized", "x").class,
            Class::Unauthorized
        );
        assert_eq!(from_api(403, "scope_denied", "x").class, Class::Forbidden);
        assert_eq!(
            from_api(403, "confirmation_required", "x").class,
            Class::Forbidden
        );
        assert_eq!(
            from_api(409, "replay_unavailable", "x").class,
            Class::Conflict
        );
        assert_eq!(
            from_api(413, "body_too_large", "x").class,
            Class::Validation
        );
        assert_eq!(from_api(500, "internal_error", "x").class, Class::Failure);
    }

    #[test]
    fn json_shape_is_stable() {
        let error = from_api(403, "scope_denied", "This API client is read-only");
        assert_eq!(
            error.to_json(),
            json!({"error": {
                "class": "forbidden", "code": "scope_denied", "message": "This API client is read-only", "exitCode": 5,
                "hint": "Change this client's grants in Key Settings → Local API, or run `key login` again."
            }})
        );
    }
}
