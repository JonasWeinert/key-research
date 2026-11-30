# B2. Local API and MCP server over the action catalogue

The user's brief: "We want to get this app ready for external interactions, eg by agents
using mcp but also through a cli. … Every action must be exposed as a function that the
engine, the ui bridge, etc use. We then expose them all as api as well (and mcp as well) -
later we will make the mcp a subset but for now everything. This also applies to UI actions
like navigating a tab, text highlights, etc - so an agent can also open something for me."
After B2, B3 builds a CLI on the same API. The lead tests the CLI end to end.

B1, the catalogue, is still being finished in another worktree (wave/b1-actions, migration
items 12–19). This branch was cut from it. Read docs/program/b1-actions.md (the catalogue
design and its "B2/B3 contracts" notes) and the catalogue code before planning.

## What to build

- **One local API process surface in Key's main process:**
  - HTTP on 127.0.0.1 only, on a configurable port.
  - Bearer tokens that Key issues and revokes from Settings, scoped per client, with an
    optional read-only scope and per-workspace limits. Reuse the browser bridge's
    authentication and pairing patterns where they fit.
  - `GET /v1/actions` returns the catalogue with JSON Schemas.
  - `POST /v1/actions/<id>` invokes an action, with the same validation, ownership and
    window routing the UI uses (no second code path).
  - `GET /v1/events` streams events (SSE) for changes and action results.
  - UI actions (open a tab, reveal a highlight, select) are routed to the right window,
    exactly as B1's UI routing does.
- **An MCP server exposing every catalogue action as a tool:**
  - Tool names, descriptions and input schemas are generated from the catalogue, so adding
    an action adds a tool. Use annotations (readOnlyHint, destructiveHint) from the
    catalogue's read/write facts.
  - Two transports:
    - **stdio**, through a small `key-mcp` launcher that connects to the running app with a
      token;
    - **streamable HTTP**, on the same local server.
  - Write actions that are destructive ask for confirmation in Key's UI unless the client
    has a pre-approved scope.
  - Use the official MCP TypeScript SDK (MIT) or a Rust SDK, after checking licences.
- **Generated reference docs** for the API and MCP tools, produced from the catalogue.
- **Contract tests:**
  - every catalogue action is reachable through both HTTP and MCP with identical
    validation errors;
  - token scopes are enforced;
  - unknown and closed inputs are refused;
  - UI-action routing works;
  - event ordering is correct.

## Boundaries

B1 is still changing renderer controls and adding catalogue entries. Do not edit B1's
migration targets. Consume the catalogue through its exported discovery and invocation
functions. If something you need is missing there, add a small, additive export and note it
in Deviations. New code goes in new files: for example `apps/key-office/apps/key/src/main/api/`,
`apps/key-office/packages/key-mcp/`, and a Rust crate if dispatch belongs in Rust.

Local sockets cannot be bound in your sandbox. Write the socket tests anyway, and test the
handlers in-process. Mark socket tests clearly, so the lead runs them outside.

## Plan

Investigated clean starting revision `9fe7553e`, the program decisions D1–D3,
B1's plan, `actions.ts`, `actions-ui.ts`, `actions-workspace.ts`,
`actions-ipc.ts`, `actions-events.ts`, `workspaces.ts`, `office-actions.ts`,
the browser bridge, Settings and the main bootstrap. Free space: 107 GB.
B1's exported `ActionCatalogueService.list/reply` already federates Rust desktop/main,
Office and UI specs and preserves structured action failures. B2 consumes it unchanged.
No action/domain implementation is copied into this stream.

### Design and directories

Own new files in `apps/key-office/apps/key/src/main/api/`,
`src/shared/local-api.ts`, new `src/renderer/LocalApiSettings*` and API specimen files,
`apps/key-office/packages/key-mcp/`, B2 scripts and generated reference under
`docs/api/`, and this plan. Small additive wiring only in main/index.ts, preload,
library-api.ts, Settings/settings-catalog and package/build configuration. Do not edit
B1 controls, catalogue definitions, Rust migrations or the browser bridge.

One opt-in Node HTTP listener in Electron main, bound only to `127.0.0.1` (default
port 47616, persisted configurable port). No implicit server on first launch.
Strict Host/Origin/peer checks, bearer authentication, bounded JSON bodies and
connection cleanup precede routing. No CORS or browser-based token issuance.
`GET /v1/actions?workspaceId=…` returns the live catalogue; POST
`/v1/actions/<id>?workspaceId=…` accepts the action's parameters directly and returns
B1's `{ok,result}` / `{ok:false,error}`. No transport controls inside action params.
Unknown names and closed inputs reach the original validator, preserving its errors.
The query workspace is explicit external routing context, never focused-window state.

Credentials are secret-management plumbing in main: random per-client tokens shown once,
only SHA-256 digests persisted atomically with owner-only permissions. Client metadata
has optional read-only, workspace and exact action limits and an explicit pre-approval
for writes. Revocation closes that client's streams and is rechecked after any await
before invoking. Settings is the only issuance/revocation entry point, guarded by sender
ownership. Invalid/corrupt persisted security state fails closed.

The external dispatcher adds authorization around the shared catalogue, not another action
execution path. UI targets resolve against B1's live window context and reject cross-workspace
windows/views. Scoped clients see only allowed windows. Office calls need explicit workspace
context and tracked document ownership for workspace-limited clients; generic engine/batch
escapes require unrestricted grants. File paths require explicit allowed canonical roots;
symlinks and new output parents are checked. Scope checks never confer additional host rights.
B1's existing main workspace functions and renderer router execute the authorized calls.

SSE `/v1/events` uses monotonic ids, bounded replay and backpressure/disconnect handling.
Workspace changes are explicitly tagged; action results are visible only to the invoking
client. Never broadcast unscoped payloads or tokens. Change events published during dispatch
precede its completion event. Revocation and shutdown detach subscribers.

MCP tools are generated from all live specs, preserving names and schemas; calls use the
same external dispatcher. Low-level official SDK handlers avoid a second schema validator
changing B1 errors. `readOnlyHint = !mutates`; because the current catalogue has no destructive
fact, `destructiveHint = mutates` conservatively. All mutating external actions ask in Key
unless the token explicitly pre-approves writes. The permission check is repeated after the
prompt. Streamable HTTP `/mcp` uses per-request authenticated stateless SDK transports;
`key-mcp` uses the SDK's stdio transport and connects to the running loopback API with an
environment token (no token in argv, logs or server startup). Generated docs consume exported
catalogues/fixtures; a deterministic drift check supports later B1 additions.

### Dependencies and licences

Existing Node built-ins for HTTP, crypto and filesystem; React/Vite/Vitest (MIT),
TypeScript and Playwright (Apache-2.0); existing esbuild (MIT) for the build-only
reference generator. No new dependency for REST/auth/SSE/Settings.
Official `@modelcontextprotocol/sdk` **1.32.2** is MIT, verified in its cached official
package manifest and full licence. Its 73 added packages use MIT, BSD-2-Clause,
BSD-3-Clause or ISC; the inspected names, exact versions and licences are recorded in
`docs/api/sdk-dependencies.json`. Both workspace manifests pin it and the npm lock includes
registry resolutions/integrity. Installed offline using an APFS-cloned writable npm cache
under `/tmp`; the original cache was not modified. No vendored SDK or protocol replacement.

### Headless verification

Focused Vitest tests call real handlers with in-memory Node request/response streams,
temporary credential files and the real B1 service/UI router with injected host transports.
Assert wire bodies, exact validator failures, no unauthorized host calls, ownership races,
revocation while awaiting approval, ordered events, bounded replay and slow-client cleanup.
No socket in these tests. Separately opt-in real-socket tests are written for the reviewer
and clearly skipped here. No Electron, browser window, native dialog or Dock process runs.
Settings tests mount with a mocked bridge; static specimen builds and light/dark captures
are separate, with actual PNG inspection required before ticking the visual item. Screenshots
cannot prove OS dialog focus, native IPC delivery, filesystem race freedom or real sockets.
Use focused typechecking/builds and preserve supplied Cargo target/profile variables.

## Deviations

- Whole third-party-notice regeneration also rewrote stale notices belonging to unrelated
  streams. Kept that shared file intact and appended only 73 exact SDK dependency versions'
  published licence texts with `scripts/sdk-notices.mjs`. The normal packaging command still
  regenerates the complete notice set. The additive ledger covers nested versions that the
  existing generator deduplicates by package name.

- SDK 1.32.2 validates any present structured content against outputSchema even when
  `isError:true`. Tool output schemas therefore describe an exclusive result/error object,
  preserving exact action results under `result` and original errors under `error`. The
  exhaustive SDK contract test caught this after `tools/list` cached the validators.

- Inspecting Office source found `document.exportFor` declares `mutates: false` despite
  writing a file, and `document.close` discards unsaved recovery with the same false fact.
  B2 conservatively upgrades those two external discovery facts to writes without changing
  their schemas/implementations. Read-only scopes and approval/tool hints use the corrected
  facts. B1 should correct the original metadata later. Generic Office commands/queries and
  batches require an explicit all-workspace/all-action/filesystem-root grant, because B1's
  escape hatches cannot safely constrain nested paths with a narrower grant.

- B1 is explicitly still in flight on this branch; B2 exposes its exported catalogue,
  without claiming catalogue completeness or waiting for its unrelated UI migrations.
- Current specs have `mutates` but no destructive annotation. Confirm every write and
  conservatively label writes destructive until B1 supplies more precise metadata.
- Main owns HTTP, secrets and routing policy per the B2 brief; domain logic/validation
  remains in the existing Rust/Office action implementations.
- The existing B2 file was a skeleton. Item 0 replaces its placeholder checklist.
- The first scoped npm-cache search missed existing entries. A broader inventory found an
  older global SDK and the current 1.32.2 cached tarball/installation metadata. Registry DNS
  still fails; cloning the cache to a writable temporary directory allowed a normal offline
  install. This resolved the SDK blocker in this same run, and items 10–12 were resumed.

## Checklist

- [x] 0 Plan written. Test: `node --test scripts/b2-plan.test.mjs` validates scope,
  required design sections and 10–25 concrete tested checklist entries.
- [x] 1 Add per-client bearer credentials with atomic hashed storage and revocation.
  Test: `main/api/credentials.test.ts` (reload, corruption, concurrent writes, permissions).
- [x] 2 Add strict loopback request gates and bounded JSON parsing.
  Test: `main/api/request.test.ts` (Host, Origin, peer, auth syntax, body limits).
- [x] 3 Authorize shared catalogue calls with read-only, action, workspace and window limits.
  Test: `main/api/dispatch.test.ts` (real B1 service, forbidden calls, live ownership).
- [x] 4 Add REST discovery/invocation over the same validation and error envelopes.
  Test: `main/api/http.test.ts` (unknown/closed inputs, routing and identical replies).
- [x] 5 Add ordered, scoped SSE events with replay, backpressure and revocation cleanup.
  Test: `main/api/events.test.ts` and REST event-order assertions.
- [x] 6 Add write confirmation and canonical Office file/document confinement.
  Test: `main/api/approval.test.ts` and `main/api/office-scope.test.ts`.
- [x] 7 Add opt-in loopback listener lifecycle, configurable port and bounded shutdown.
  Test: `main/api/server.test.ts`; write opt-in `server.socket.test.ts` for the reviewer.
- [x] 8 Add guarded Settings IPC and create/revoke/configure controls.
  Test: `main/api/settings.test.ts` and `renderer/LocalApiSettings.test.tsx`.
- [x] 9 Generate all MCP tool definitions and result/error adapters from the catalogue.
  Test: `main/api/tools.test.ts` (all fixtures, uniqueness, annotations, exact schemas).
- [x] 10 Install the official MIT MCP SDK and serve authenticated streamable HTTP.
  Test: `main/api/mcp.test.ts` using SDK clients and in-memory HTTP streams.
- [x] 11 Add the `key-mcp` stdio launcher connecting to the running app.
  Test: `packages/key-mcp` launcher tests (SDK stdio, token handling, shutdown and errors).
- [ ] 12 Prove every live catalogue action reachable through REST and SDK MCP identically.
  Test: `main/api/contracts.test.ts` (all names, unknown/closed params, scope/routing parity).
- [x] 13 Generate API/MCP reference and B3 connection instructions deterministically.
  Test: `scripts/api-reference.test.mjs` and generation drift check.
- [ ] 14 Build, capture and personally inspect Settings specimens in both themes.
  Test: static specimen build, headless capture and inspection of light/dark PNGs.
  BLOCKED: Static specimen build passed, but headless Chromium aborts before any page
  at Mach-port registration (`bootstrap_check_in … Permission denied (1100)`). No PNGs
  were captured or inspected. Reviewer commands are in `docs/api/README.md`.
- [x] 15 Wire opt-in startup, tagged changes and shutdown into Key with no hidden default.
  Test: `main/api/integration.test.ts`, focused API suites, typecheck and main bundle build.

## Progress

2026-11-30, run 1: inspected initial state and architecture, wrote the plan and named tests.
Starting tree clean at `9fe7553e`; disk 107 GB free. No app/window/server launched.
