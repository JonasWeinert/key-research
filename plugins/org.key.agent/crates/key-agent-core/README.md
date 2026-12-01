# Key agent boundary

This is Key's own Rust foundation for the local `vendor/key-agent` fork. It provides
session metadata, context-based tool discovery, one-shot approvals and a framed
stdio host. It does not run a model, start an agent CLI or execute catalogue actions.
`agent.capabilities` reports `engineAvailable: false` and an empty provider list.
The stream plan records the runtime and B2 prerequisites.

Build and test headlessly, keeping the existing Cargo target/profile environment:

```
cargo test --offline --locked --manifest-path plugins/org.key.agent/crates/key-agent-core/Cargo.toml
cargo build --offline --locked --manifest-path plugins/org.key.agent/crates/key-agent-core/Cargo.toml
node tools/key-agent/rust-notices.mjs --check
```

`key-agent-host --data-dir <absolute Key data directory>` starts the foundation
process. It reads only framed JSON on stdin and writes only framed JSON on stdout;
diagnostics go to stderr. It exits cleanly on EOF. The explicit data directory gets
a private `key-agent` child directory with atomically replaced `sessions.json` and
an advisory writer lock released on process exit. Corrupt state fails closed.

The main-process `AgentHost` wrapper uses the existing RustHost transport. It is
opt-in and not registered in the app. Pass catalogue discovery from trusted main
code with `catalogue.set`, or as a restart prelude; this transient cache is absent
after a crash. Session grants are fixed at creation. Moving across workspaces
requires a different session. B1/B2 `target` and scope `contexts` are supported and tested against captured
fixtures; an optional `requiresSelection` relevance flag is also accepted.

The catalogue is the sole source of action metadata and schemas. Tool visibility
intersects a session grant and current context. An approval snapshots a concrete
call and its action specification. Changing the context revokes pending/allowed
decisions. Restart revokes them too. `approvals.consume` persists consumption
before returning an authorization receipt; B2 must recheck context, authoritative
permissions, arguments and resource scope at execution. It does not execute a
tool, and a dispatch failure must not reuse the receipt. All host commands are
trusted main-process IPC, not an interface directly exposed to a model.

Tests cover the actual child process, malformed frames, metadata recovery, writer
isolation, private permissions, symlink boundaries and approval revocation. No
socket, window or external account is used. There is no interface to capture yet.

`THIRD-PARTY-NOTICES.txt` includes published licence texts for every normal/build
dependency of this crate; upstream fork attribution and MIT text are retained in
`vendor/key-agent`. Packaging must include both before enabling any agent UI.
