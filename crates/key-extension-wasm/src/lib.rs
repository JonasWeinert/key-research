//! Sandboxed execution of Key's WebAssembly plugin components (plugins.md §3.2): the engine,
//! the per-call and per-instance limits, and error mapping. `key-plugin-host` links the
//! WIT interfaces a plugin's grants allow and runs it.

#![forbid(unsafe_code)]

mod config;
mod diagnostic;
mod runtime;

pub use config::*;
pub use diagnostic::*;
pub use runtime::*;
pub use wasmtime;
