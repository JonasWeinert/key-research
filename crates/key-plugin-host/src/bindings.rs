//! Host bindings for Key's plugin worlds (`wit/plugin.wit`, `wit/deps/api`).

pub mod plugin {
    wasmtime::component::bindgen!({
        path: "wit",
        world: "key:plugin/plugin",
    });
}

pub mod extractor {
    wasmtime::component::bindgen!({
        path: "wit",
        world: "key:plugin/extractor",
        with: {
            "key:plugin/secrets": super::plugin::key::plugin::secrets,
            "key:plugin/net": super::plugin::key::plugin::net,
            "key:plugin/log": super::plugin::key::plugin::log,
            "key:api/types": super::plugin::key::api::types,
        },
    });
}

pub mod listener {
    wasmtime::component::bindgen!({
        path: "wit",
        world: "key:plugin/listener",
        with: {
            "key:plugin/secrets": super::plugin::key::plugin::secrets,
            "key:plugin/net": super::plugin::key::plugin::net,
            "key:plugin/log": super::plugin::key::plugin::log,
            "key:api/types": super::plugin::key::api::types,
            "key:api/actions": super::plugin::key::api::actions,
        },
    });
}
