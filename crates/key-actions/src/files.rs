//! The compact definition the library's action groups share. Connected files, their runs and
//! terminals, and linked folders (`library.file.*`, `library.folder.*`, `library.terminal.*`)
//! are org.key.files', in its manifest (plugins/org.key.files).
use crate::desktop::{Definition, spec};
use serde_json::Value;

/// A compact definition: the spec plus the existing command it adapts.
#[allow(clippy::too_many_arguments)]
pub(crate) fn def(
    name: &str,
    title: &str,
    description: &str,
    mutates: bool,
    properties: Value,
    required: &[&str],
    result: Value,
    command: &'static str,
    prepare: fn(Value) -> Result<crate::PreparedCall, String>,
) -> Definition {
    Definition {
        spec: spec(name, title, description, mutates, properties, required, result),
        command,
        prepare,
    }
}
