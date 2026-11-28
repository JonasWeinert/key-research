# key-docx-host protocol

The host is a native binary (`crates/key-host`, package `key-docx-host`) that Key's Electron main
process starts with stdio pipes, exactly like `key-desktop-host`
(`apps/key-office/apps/key/src/main/rust-bridge.ts` in Key).

## Framing

Each frame: `u32` little-endian length of a JSON header, the header, then `binaryLength` bytes.

- Request header: `{ "id": n, "command": "doc.open", "args": {…}, "headers": {…}, "binaryLength": n }`
- Response header: `{ "id": n, "ok": true, "result": …, "binaryLength": n }` or
  `{ "id": n, "ok": false, "error": "message", "binaryLength": 0 }`
- Events: `id: 0`, `result: HostEvent`.
- Control frames are at most 1 MiB; larger JSON results set `"json": true` and travel as the binary body.

Requests for one document are handled in order; tile renders may run on worker threads and answer
out of order (match by `id`). A newer `render.tile` for the same `(doc, page, scale, tx, ty)`
supersedes a waiting one.

## Commands

The commands, their arguments and results are defined in
[`packages/key-docx-ui/src/engine/protocol.ts`](../../packages/key-docx-ui/src/engine/protocol.ts);
the host's serde types mirror it. `--dev-ws <port>` (debug builds) serves the same frames over a
WebSocket for the UI's dev harness, one binary WebSocket message per frame.
