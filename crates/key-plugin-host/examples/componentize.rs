//! `cargo run -p key-plugin-host --example componentize -- <core.wasm> <component.wasm>`:
//! wraps a wasm32 core module built with wit-bindgen (its `component-type` section names the
//! world) into a WebAssembly component. plugins/build-wasm.mjs runs it for every guest.
fn main() {
    let mut args = std::env::args().skip(1);
    let (Some(input), Some(output)) = (args.next(), args.next()) else {
        eprintln!("usage: componentize <core.wasm> <component.wasm>");
        std::process::exit(2);
    };
    let module = std::fs::read(&input).unwrap_or_else(|e| panic!("{input}: {e}"));
    let component = wit_component::ComponentEncoder::default()
        .module(&module)
        .and_then(|e| e.validate(true).encode())
        .unwrap_or_else(|e| panic!("{input}: {e:#}"));
    std::fs::write(&output, component).unwrap_or_else(|e| panic!("{output}: {e}"));
}
