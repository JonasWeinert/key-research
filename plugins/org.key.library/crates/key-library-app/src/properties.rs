// The workspace's user properties (`library.property.*`, key-store properties.rs): their
// definitions (list, save, rename, delete), a value set on a source, and a source's labels and
// properties as the older reader asked for them by content hash. The commands keep their old
// `workspace_*` and `library_*` names. Fill's recipes (`workspace_*agent*`) are org.key.fill's.
use crate::{Library, arg, out};
use serde_json::Value as Json;

pub fn dispatch(library: &Library, command: &str, args: &Json) -> Option<Result<Json, String>> {
    let store = &library.store;
    let result = match command {
        "workspace_attributes" => store.property_definitions().and_then(out),
        "workspace_save_attribute" => (|| {
            store.save_property_definition(&arg::<String>(args, "name")?, &arg::<Json>(args, "config")?)?;
            out(())
        })(),
        "workspace_rename_attribute" => (|| out(store.rename_property(&arg::<String>(args, "name")?, &arg::<String>(args, "newName")?)?))(),
        "workspace_delete_attribute" => (|| out(store.delete_property(&arg::<String>(args, "name")?, arg::<Option<bool>>(args, "deleteValues")?.unwrap_or(false))?))(),
        _ => return None,
    };
    Some(result)
}

