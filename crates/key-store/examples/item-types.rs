//! Writes the item-type table's copies: `crates/key-store/item-types.json` (the app) and the
//! browser extension's `src/item-types.js`.
fn main() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    std::fs::write(root.join("item-types.json"), key_store::item_types::registry_json()).unwrap();
    std::fs::write(root.join("../../apps/key-office/extensions/key-browser/src/item-types.js"), key_store::item_types::extension_js()).unwrap();
}
