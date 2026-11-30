//! What a plugin reaches outside its sandbox goes through the bridge to main, which stamps
//! the caller (`plugin:<id>`) and asks the kernel: actions, the `net` service, secrets.
use serde_json::Value;
use std::time::Duration;

/// A refusal or failure from main or the kernel, as an action error.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CallError {
    /// The kernel's code: `unauthorized`, `scope_denied`, `invalid_params`, `timed_out`, …
    pub code: String,
    pub message: String,
}

impl CallError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self { code: code.into(), message: message.into() }
    }
}

/// Main, as the plugin host sees it.
pub trait Bridge: Send + Sync {
    /// One request a plugin made: `{kind: "action", action, params}`, `{kind: "net", request}`
    /// or `{kind: "secrets.has", name}`. Blocks until main answers or `timeout` passes.
    fn call(&self, plugin_id: &str, request: Value, timeout: Duration) -> Result<Value, CallError>;
    /// A one-way notice: `plugin.log`, `plugin.usage`, `plugin.crashed`.
    fn event(&self, name: &str, payload: Value);
}

/// A bridge that refuses everything: tests and a host started without main.
pub struct Closed;

impl Bridge for Closed {
    fn call(&self, _plugin_id: &str, _request: Value, _timeout: Duration) -> Result<Value, CallError> {
        Err(CallError::new("kernel_unavailable", "The plugin host is not connected to Key"))
    }
    fn event(&self, _name: &str, _payload: Value) {}
}
