// Exercise the actual host command boundary without linking unrelated PDF/ONNX engines.
#[path = "../../key-desktop-host/src/media_commands.rs"]
mod media_commands;

/// media_commands.rs reaches the import's default collection through `super::`, as in the host.
#[path = "../../key-desktop-host/src/import_collection.rs"]
mod import_collection;
