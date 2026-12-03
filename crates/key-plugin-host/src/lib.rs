//! `key-plugin-host`: Key's WebAssembly plugin host (docs/architecture/plugins.md §3.2).
//! Main supervises the process and routes `<pluginId>.*` actions to it
//! (`KernelGate.useRuntime`); desktop hosts reach the `metadata.extractors` seam through its
//! socket. Every call a plugin makes leaves through main as `plugin:<id>` and is decided by
//! the kernel.
pub mod bindings;
pub mod bridge;
pub mod catalogue;
pub mod frame;
pub mod host;
pub mod net;
pub mod serve;

pub use bridge::{Bridge, CallError, Closed};
pub use host::{Host, Limits, Package, Snapshot, discover, load_package};
