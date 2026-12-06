// Exercise the actual host command boundary without linking unrelated PDF/ONNX engines.
#[path = "../../key-desktop-host/src/media_commands.rs"]
mod media_commands;

/// media_commands.rs reaches the desktop host's workspace settings through `super::`; here an
/// import goes only to the collection it names (the default collection is tested in key-desktop-host).
mod workspace_settings {
    pub fn import_collection(_store: &key_store::Store, given: Option<String>) -> Option<String> {
        given
    }
}
