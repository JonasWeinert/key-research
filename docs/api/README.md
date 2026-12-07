# Key local API

Enable **Key Settings → Local API → Allow local connections**, choose a port and Apply.
The default port is 47616; the API is off on first launch. This server binds only to
`127.0.0.1`, independently of the browser-extension bridge on port 47615.

Add a client in that same section (**Add Client…**). The local API is the app plugin
`org.key.api` (`plugins/org.key.api/manifest.json`, a plugin package); each client is a caller
`client:<id>` with grants from the plugin permission model
(`docs/architecture/plugins.md` §2.7 and §8):

| Grant | Effect |
|---|---|
| Read only | no action whose `mutates` fact is true |
| Workspaces | per-workspace grants, or all workspaces (including later ones) |
| Actions | the `actions {patterns}` permission: exact names or `namespace.*`; empty allows all |
| Destructive actions without asking | `destructive` actions (key-actions `register::DESTRUCTIVE`) otherwise ask in Key every time |
| System access | the `os {services}` permission; an `os.*` action needs its service |
| Open web links | the separate `openExternalUrl` permission, for `os.url.*` |
| File folders | folders that Office and `os.file.*` actions may use; empty allows no files |

Discovery and the MCP tool list show only the actions a client's grants allow. Open and save
dialogs (`os.dialog.*`) and drag-out (`os.drag.*`) are sealed seams: they need the `os`
service and ask in Key on every call, whatever the grant. Other writes run without a prompt.

The token is shown once; store it in the client's secret storage. Key persists only its
digest. Settings shows when each client was last seen and whether it has an open event
stream. Revoking the client closes its event streams and rejects future requests. Requests
already executing may have effects. Keep calls awaiting approval connected; closing a
connection cancels the pending call.

## Names and deprecated aliases

Action names follow the naming review in `docs/architecture/plugins.md` §7: the namespace
names the owning plugin (`note.*`, `database.*`, `fill.*`, `metadata.*`, `search.*`,
`office.*`, …). Renamed actions keep their old name as a deprecated alias for one
deprecation window (two minor releases and at least six months from 2026-11-30). An old
name is accepted on `POST /v1/actions/<old>` and MCP `tools/call` and runs the current
action; it is never listed by `GET /v1/actions` or `tools/list`. The table is
`crates/key-actions/src/register.rs` (generated to `crates/key-actions/fixtures/register.json`);
[reference.md](reference.md) lists every old name. Use current names in new clients.

Three merges change parameters as well as names, and their old names map the old
parameters for the same window: `ui.content.open {content}` and `ui.source.open {sourceId,
title, read, pdf}` become `ui.tab.open {target}` (a source with `read` or `pdf` opens as its
page and reader), and `ui.tab.splitRight` becomes `ui.tab.split {direction: "right"}`.
`library.source.edit` is now `library.source.update {ids, edit, label}` with unchanged
parameters; `library.source.update`'s earlier single-source shape `{id, patch, byHand}` was
never published and is gone (use `{ids: [id], edit: {patch, byHand}}`).

## B3 and other HTTP clients

Read the endpoint and workspace id from Settings/your connection configuration. Never derive
routing from the focused window. Set `KEY_API_TOKEN` in the client's environment; do not put
tokens in command-line arguments, URLs, logs or committed files. Every request needs:

```http
Authorization: Bearer <token>
Host: 127.0.0.1:<port>
```

The native client should omit Origin. Browser origins other than the exact loopback origin
are refused; CORS and browser token issuance are not provided. Redirects are not used.
Use one explicit `workspaceId` query parameter, including for Office calls whose own schema
has no workspace input. Pass action parameters unchanged in the JSON body:

```http
GET /v1/actions?workspaceId=<workspace-id>
POST /v1/actions/library.source.get?workspaceId=<workspace-id>
Content-Type: application/json

{"workspaceId":"<workspace-id>","id":"<source-id>"}
```

Discovery returns `{version:1, actions:[…]}` with input/result JSON Schemas. Successful
invocation returns `{ok:true,result:<the action result>}`. B1 action failures are preserved
as `{ok:false,error:{action,code,message}}`: `invalid_params` (400), `unknown_action` (404),
`not_found` (404: the action exists, the item it names doesn't), `target_unavailable` (409),
`execution_failed` (422). Transport/auth failures return
`{error:{code,message}}`: 401 for invalid/revoked tokens, 403 for scope/confirmation denial,
400 for malformed requests, 413 for bodies larger than 1 MiB, 415 for unsupported media.
No transport options or scheduling controls belong inside the closed action parameters.

Use `ui.context {}` to discover live numeric window ids, then supply the explicit window,
group, tab/view and workspace parameters required by the chosen UI action. Scoped context
omits windows containing views outside the client's workspaces. Closed/stale windows and
sibling targets retain B1's routing failures. UI changes run through Key's existing save
checks, shell and renderer adapters.

Office files require explicitly allowed canonical directories. Empty folder grants allow
no disk files. Existing documents must belong to the requested workspace; documents created
through the API are tracked until close/host restart. A generic `office.engine.command`,
`office.engine.query` or `office.batch.run` can hide arbitrary nested actions/paths, so it requires an
explicit all-workspace/all-action grant plus the filesystem root (`/`). Narrow clients can
use the specific actions. File checks reject traversal, dangling links and symlinks outside
the allowed roots. They cannot prevent another local process replacing a file between the
check and the engine opening it; fully eliminating that race needs a host file-handle API.
`office.document.exportFor` and `office.document.close` are conservatively classified as writes because
the original catalogue understates their file/recovery effects.

### Discovery, pairing and session (used by `key`, docs/cli.md)

- While the API listens, Key writes `<user data>/plugins/org.key.api/connection.json`
  (`{version:1,url,port,pid,appVersion}`, no secrets) and removes it when the API stops.
- `GET /v1/info` needs no token: `{name:"Key",version,api:1,pairing}`.
- `POST /v1/pair` needs no token: `{name, code:"123-456", readOnly?, workspace?, addin?}`. Key shows a
  sheet on that workspace's window (or the front window) with the name and code: Read and
  Write, Read Only or Don't Allow, and "every workspace" (otherwise only that window's). The
  request waits for the answer; then `{token, client, workspaces, workspaceId}`. Refusals:
  403 `pairing_denied`, 409 `pairing_pending` or `no_window`, 404 `unknown_workspace`, 429
  after ten requests a minute. Nothing is issued when the request has gone away. Pairing never
  pre-approves destructive actions, OS services, links or file folders. `addin: true` is an
  add-in in another app (Key Cite for Word and LibreOffice): the sheet offers Allow or Don't
  Allow, and the token reads only and calls only `office.citation.*`, `library.source.search`,
  `library.cite.items`, `library.cite.render` and `review.output.*` (`ADDIN_ACTIONS` in
  `plugins/org.key.api/main/pairing.ts`); Documents must be on.
- `GET /v1/session` (token, no `workspaceId`): `{client, workspaces:[{id,name}], app:{version}}`,
  the client's own grant and the workspaces it may use. `DELETE /v1/session` revokes the client.

## Clients

`packages/clients/` has thin clients in Python (`key_api`), R (`keyapi`) and JavaScript
(`@key/api-client`): finding Key, pairing, the workspace, `run(name, params)`, these events, and a
typed wrapper for every action by namespace (`client.library.source_search(...)`,
`key.library.sourceSearch({...})`, `key_library_source_search(key, ...)`). The wrappers are
generated from [catalogue.json](catalogue.json) by `node apps/key-office/scripts/api-clients.mjs`;
the merge gate regenerates the catalogue and fails when they are out of date. `openapi.json` is the
same API as OpenAPI 3.1, generated with this reference. Tutorials: [tutorials/](tutorials/).

## Events

`GET /v1/events?workspaceId=<id>` with the same bearer token opens SSE. Event types:

- `change`: `{workspaceId,name}` is a tagged invalidation, without raw host payloads.
- `action-result`: `{workspaceId,action,reply}` is private to the invoking client.

Ids are monotonic across the server lifetime; gaps are normal because other clients'
results and other workspaces are filtered. Tagged changes emitted during an action precede
its completion. This is not a durable change log. Reconnect with `Last-Event-ID`; the last
256 events are retained, with a 64 KiB per-event bound. A larger event says `omitted:true`:
query current state. HTTP 409 `replay_unavailable` also means query current state and open a
fresh stream.

A change Key's kernel journaled also carries its kernel cursor, `cursor:"k<seq>"`. Kernel
cursors outlive app restarts. Open the stream with `Last-Event-ID: k<seq>` or
`?cursor=k<seq>` to resume after that change, also after Key restarted. The workspace's
journaled changes are replayed first, then live events follow. On such a stream, change
frames carry `id: k<seq>`, and other frames (`action-result`, changes the kernel did not
journal) carry no id, so a reconnect resumes from the kernel's journal. `action-result`
events are not replayed from a kernel cursor. The kernel keeps its last 4,096 facts; an older
cursor answers HTTP 409 `replay_unavailable`. Numeric ids keep working as before.

Slow streams, revoked clients and shutdown are disconnected. Maximum 8 streams
per client and 64 overall. Untagged legacy notifications are not exposed across workspaces.

## MCP availability

`tools/list` gives the core set by default: `library.find`, `library.source.get`,
`library.source.text`, `annotation.highlight.list`, `note.list`, `note.get`, `note.save`,
`library.source.tag`, `library.tag.list`, `library.collection.list`, `library.collection.create`
and `library.collection.setMembership`, a document's own actions and the `os.*` file services,
plus `key_find_actions` (any action by words, with its parameters) and `key_run_action` (run one
by name). Every other action is still callable by its tool name. `?tools=all` lists every
action the grants allow instead (`key mcp --all-tools`). The server's MCP instructions say how
to read a source page by page and cite it with `key://source/<id>#page:<n>&quote=<words>`
(pages 0-based, as Key's anchors are). The list is `CORE_ACTIONS` in `plugins/org.key.api/main/tools.ts`.

Tool definitions are generated from every catalogue entry the client's grants allow, including UI actions, with exact
input schemas. Results use `structuredContent: {result:<original value>}` because MCP requires
an object even for scalar, array or null action results. Its output schema describes that
wrapper and an exclusive error branch; text content contains the original result JSON. Action failures preserve the error
in structured content and text, with `isError:true`. `readOnlyHint` is `!mutates` and
`destructiveHint` is the register's `destructive` fact.

Tool names are the action ids with each `.` replaced by `_` (`library.source.search` is the
tool `library_source_search`), because Claude's API, Claude Code, Claude Desktop and other
clients accept only names matching `^[a-zA-Z0-9_-]{1,64}$`. No action id contains `_`, so the
mapping is one-to-one; a catalogue test keeps it so. `tools/call` also accepts the dotted
action id for older clients, but `tools/list` never lists it.

Every MCP connection serves one workspace (`?workspaceId=`, or the workspace `key mcp` was
given; a client whose grant covers exactly one workspace may leave the query out). An action's `workspaceId` parameter is optional over MCP: when a call leaves it out,
Key fills in that workspace, as the `key` command line does. A `workspaceId` that names
another workspace is refused.

`POST /mcp?workspaceId=<id>` serves authenticated stateless streamable HTTP using the
official MIT TypeScript SDK 1.32.2. Send the same bearer header as REST; SDK clients negotiate
their protocol version. Standalone GET SSE and DELETE sessions are not supported (405);
use `/v1/events` for scoped change events. Each request is authenticated independently.

The stdio launcher is `apps/key-office/packages/key-mcp/bin/key-mcp.mjs`, also installed as
`apps/key-office/node_modules/.bin/key-mcp`. It requires Node 22 and connects to the running
app over that HTTP endpoint. Configure these environment variables in the MCP client:

```text
KEY_API_URL=http://127.0.0.1:47616/mcp
KEY_WORKSPACE_ID=<workspace-id>
KEY_API_TOKEN=<token-created-in-Key-Settings>
```

Launch with `node /absolute/path/to/packages/key-mcp/bin/key-mcp.mjs`. No command-line
arguments or new app/engine process are needed. Stdout carries only SDK protocol messages;
diagnostics are sanitized on stderr. Ending stdin or sending SIGINT/SIGTERM closes both
transports. The proxy forwards the running app's tool list, annotations, results and errors.

The inspected new dependency licences and exact versions are in
[sdk-dependencies.json](sdk-dependencies.json). Packaging regenerates third-party notices.

## Agent sessions

Key's own agent threads (`org.key.agent`) do not use these tokens. `org.key.api` provides the
`org.key.api.sessions` seam (`plugins/org.key.api/main/api-sessions.ts`): each running
thread gets an in-memory caller whose grant covers its one workspace and, as its only file
grant, the thread's working folder (Office and `os.file.*` actions inside it; refused elsewhere).
Destructive calls ask on the thread's approval card; dialogs and drag-out ask in Key. Its MCP
server lists the core set and has no instructions of its own (the agent gets Key's brief in its
prompt, `plugins/org.key.agent/main/brief.ts`). Its MCP
endpoint is a separate `127.0.0.1` listener on a random port that exists only while a thread runs,
whether or not Allow local connections is on. Settings › Local API lists running sessions under
Agent sessions (thread, workspace, start time); Stop revokes the caller and stops the thread.

## Generated reference and checks

[Action reference](reference.md), [catalogue schemas](catalogue.json),
[MCP tool definitions](mcp-tools.json).

From the repository root, using the supplied debug Cargo target/profile variables:

```sh
node apps/key-office/scripts/generate-api-reference.mjs
node apps/key-office/scripts/generate-api-reference.mjs --check
node --test apps/key-office/scripts/api-reference.test.mjs
```

The generator compiles a temporary MIT binary which calls Rust discovery exports only,
then federates the Office/main/UI TypeScript exports without starting an engine. No socket,
Electron process, native dialog or browser is needed. B1 catalogue additions update these
files on regeneration. The generator also regenerates (or with `--check`, checks) the typed
`key:api` WIT that WASM plugins import, `crates/key-plugin-host/wit/deps/api/catalogue.wit`,
through `node tools/regen-plugin-wit.mjs`; key-plugin-host's `wit` test fails with these
instructions when it is stale. Runtime discovery always uses the live exports.

Focused tests, from `apps/key-office/apps/key`:

```sh
../../node_modules/.bin/vitest run ../../../../plugins/org.key.api/tests
```

Real loopback sockets are opt-in, so sandboxes that cannot bind ports skip them:

```sh
KEY_API_SOCKET_TESTS=1 ../../node_modules/.bin/vitest run ../../../../plugins/org.key.api/tests/server.socket.test.ts
```

They run one composed runtime on `127.0.0.1` (`KEY_API_TEST_PORT`, default 47626): REST
auth, Origin and IPv6 refusal; discovery, alias invocation and scope refusals; ordered SSE;
MCP streamable HTTP parity with REST; and a stdio round trip through the `key-mcp` launcher
as a child process. No app window opens.

Settings specimen, from `apps/key-office`, builds without a server:

```sh
node node_modules/vite/bin/vite.js build --config apps/key/local-api-specimen.vite.config.ts --outDir /tmp/key-local-api-specimen --emptyOutDir
KEY_SPECIMEN_SHOTS=/tmp/key-b2-shots node scripts/local-api-specimen.cjs
```

Wrap both commands in the machine-wide specimen lock (`/tmp/key-specimen.lock`). They capture
eight PNGs: server off with no clients, the client list with connection states, the new-client
form with its grants, and a new token, each light and dark.
