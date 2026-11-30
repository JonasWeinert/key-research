# Extensions

`key-reference` holds Key's scholarly metadata providers and their scheduling. It is a Rust
crate compiled into the desktop host, not an installable package.

Installable plugins live under [`plugins/`](../plugins/) and follow
[`docs/architecture/plugins.md`](../docs/architecture/plugins.md): a `manifest.json` from
`key-plugin-api`, and for sandboxed logic a WebAssembly component run by `key-plugin-host`.
The GPUI-era `manifest.toml` packages and their reference samples were retired with the GPUI
reader experiment (Q3); they remain in git history before the K8 track.
