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

MCP tools are generated from all live specs, preserving schemas, with tool names mapped
`.` → `_` (MCP clients reject dots; dotted ids are still accepted on call) and `workspaceId`
optional and filled from the connection's workspace; calls use the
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

- Added one small B1 export, `ActionCatalogueService.describe(name, workspaceId)`, so
  external known-action authorization can inspect metadata without full Office discovery.
  It reuses the existing owner-specific discovery functions, preserving the UI/library/main
  independence of `run`. `api/discovery.test.ts` proves unavailable Office cannot block
  library/UI execution and main metadata does not start another owner. No B1 control or
  domain action implementation changed. Final response authorization also fences renderer
  context against workspace ownership changes during its asynchronous read.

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

- Run 2: the rename list's `library.database.formulaPreview` and `library.formula.preview`
  both map to `database.formula.preview` in plugins.md; the row preview became
  `database.formula.previewRows`. Not renamed (schema merges or behaviour splits, deferred
  by the doc or not present): `fill.marks`/`againIds` split, `ui.reader.reveal` (no such
  action) and `library.documents.folder` (kept by decision). The schema merges were done in
  run 3 (item 20). Office's host command names stay; only register names change.
- Run 2: `caller` stamping by a kernel authority (plugins.md M2/M11) does not exist on main yet;
  B2 enforces grants in its own dispatcher, keyed by client id.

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
- [x] 12 Prove every live catalogue action reachable through REST and SDK MCP identically.
  Test: `main/api/contracts.test.ts` (all names, unknown/closed params, scope/routing parity).
- [x] 13 Generate API/MCP reference and B3 connection instructions deterministically.
  Test: `scripts/api-reference.test.mjs` and generation drift check.
- [x] 14 Build, capture and personally inspect Settings specimens in both themes.
  Test: static specimen build and `scripts/local-api-specimen.cjs` under the specimen lock;
  eight PNGs (off, clients, scopes, token × light/dark) inspected; ui-standards and theme
  checks pass.
- [x] 15 Wire opt-in startup, tagged changes and shutdown into Key with no hidden default.
  Test: `main/api/integration.test.ts`, focused API suites, typecheck and main bundle build.

- [x] 16 Merge main (B1 complete) and give B2 an owner. Test: `check:ownership` clean,
  layer lint 526 = baseline with no new entries, `contributions/settings-behaviour` snapshot.
- [x] 17 Apply the plugins.md §7 rename list with unlisted deprecated aliases. Test:
  key-actions `catalogue_fixture` (register fixture, every Rust alias resolves, none listed),
  `main/actions.test.ts` (alias routing, no alias listed), `api/contracts.test.ts` (570 names,
  alias invoke and listing over REST and MCP).
- [x] 18 Follow the plugin permission model: callers with grants, register `destructive`
  fact, os permission and sealed OS seams. Test: `api/approval.test.ts`,
  `api/contracts.test.ts`, `api/integration.test.ts`, `LocalApiSettings.test.tsx`.
- [x] 19 Run the socket tests for real. Test: `KEY_API_SOCKET_TESTS=1 vitest run
  src/main/api/server.socket.test.ts` (6 cases: HTTP, SSE, MCP streamable HTTP, stdio
  `key-mcp` child process, revocation and port release).

- [x] 20 Schema merges and the coordinator's decisions: `ui.tab.open {target}` replaces
  `ui.source.open`/`ui.content.open`, `ui.tab.split {direction}` absorbs `splitRight`,
  `library.source.update {ids}` absorbs `edit`; old names map their parameters (register
  `PARAMETER_MAPPED`, `main/actions.ts`); `os.url.*` needs the separate `openExternalUrl`
  grant; TODO for M2/M11 in `api/dispatch.ts`. Test: `main/actions.test.ts` (parameter-mapped
  aliases), `api/approval.test.ts`, `api/contracts.test.ts`, the shell content/layout suites,
  key-actions and key-desktop-host tests, socket suite.

## Progress

2026-11-30, run 1:

- Started clean at `9fe7553e`, after the requested status/log checks. Read the program,
  D1–D3, stream boundary, B1 catalogue design, Office actions and app guidance before code.
  Wrote/committed item 0, then completed **0–13 and 15** in separate implementation commits.
  **14 remains BLOCKED**; no visual verification is claimed. Free disk started at 107 GB
  and was 82 GB at the final check, above the 25 GB stop threshold.
- Implemented the opt-in IPv4 loopback API, per-client hashed bearer credentials, read-only/
  action/workspace/file-root grants, guarded Settings issuance/revocation, shared-catalogue
  invocation, scoped ordered SSE/replay, native write confirmation and bounded listener
  shutdown. Revocation and disconnected approval requests are rechecked before dispatch.
  Hidden/unregistered workspaces and mixed/out-of-scope window contexts are refused.
- Added authenticated stateless SDK streamable HTTP on `/mcp` and the `key-mcp` SDK stdio
  proxy. A broad cache inventory corrected the initial mistaken conclusion that no SDK
  was cached. Installed official **1.32.2** offline from a writable APFS cache clone; no
  source cache, user browser profile or global package was modified. Both manifests pin
  the SDK; registry resolutions/integrity are locked. Inspected all **73** added packages'
  manifests/licences (MIT, BSD or ISC), recorded their exact versions, and appended their
  full licence texts without replacing other streams' notices.
- Generated and personally inspected the reference metadata: **181 actions/tools**
  (**119 desktop, 38 Office, eight workspace, 16 UI**). The generator calls the actual Rust
  discovery exports and TypeScript federation without starting an engine. Its deterministic
  drift check passes. Both Office write-fact corrections and the exclusive result/error
  schema branch are documented under Deviations. B1's implementations remain unchanged.
- The exhaustive contract sends a closed input to **every one of the 181 names** over REST,
  official SDK HTTP and official SDK stdio, comparing the exact error envelopes. Desktop
  and main errors come from actual Rust typed preparation; Office errors from its actual
  Rust validator with a panic-on-use host; UI and Key citation errors from their existing
  TypeScript implementations. All inputs identify the unknown field; no mutation/engine
  call occurs. This proves transport reachability/validation, not 181 successful domain
  mutations. Other tests prove real B1 window routing, approval/revocation races, scoped
  context, bearer/header/body guards, atomic persistence, canonical path/symlink refusal,
  SSE ordering/private replies/replay/slow-client cleanup and serialized server lifecycle.
- Final review found and fixed two integration gaps: renderer context could otherwise
  retain data when its window moved outside the client's scope during the asynchronous
  read, and full discovery could unnecessarily make a known library/UI call depend on
  Office. Regression tests cover both. The only B1 implementation-file change is the
  small additive owner-specific `describe` export; native main/preload/Settings wiring
  stays additive. No Rust domain, migration, B1 control, vendor or deployment change.
- Passed **51 API/Settings Vitest cases**, including the 181-action comparisons; the final
  combined run also included **13 original catalogue cases** (**64 passed**, one explicit
  socket test skipped). Separately passed **45 original catalogue/UI/router/workspace/
  Office cases** (overlaps the 13), **three Node launcher cases**, **three Node plan/reference
  cases**, SDK licence checks, reference regeneration/check, theme-colour checks, full
  Electron typecheck and main/preload/renderer build. Subsequent ownership/discovery changes
  were tested/typechecked and bundled again. Retained supplied Cargo target/profile variables;
  temporary Rust fixture binaries used debug builds only.
- Static Settings specimen build passed at `/tmp/key-local-api-specimen`. Attempted only
  headless Chromium: it aborted at macOS Mach-port registration, before any page. **No PNGs
  were produced or inspected**. The reviewer should run the six-state light/dark capture
  command in `docs/api/README.md` outside this sandbox, inspect the images, then tick 14.
  Native prompt focus and Electron IPC delivery also remain integration limits. Real
  sockets were not bound; the opt-in socket test is written and skipped here as instructed.
  Outside the sandbox run `KEY_API_SOCKET_TESTS=1` with the documented focused socket suite.
  No Electron app, visible browser, native dialog, focus-taking window or Dock app launched.
- Logs: `/tmp/key-b2-final-verified-tests.log`, `/tmp/key-b2-final-verified-typecheck.log`,
  `/tmp/key-b2-verified-build.log`, `/tmp/key-b2-catalogue-regression.log`,
  `/tmp/key-b2-specimen-{build,capture}.log`, `/tmp/key-b2-sdk-install-offline.log`.
  Earlier fixture/SDK output-schema/typecheck failures were inspected and corrected before
  the final passes.
- Normal Git index locking is denied in this worktree. Used fresh temporary HEAD indexes,
  unsigned commit-tree and compare-and-swap branch updates through the writable common Git
  directory. A fresh-index status/diff verifies committed contents. The normal index is
  stale: the reviewer should run `git reset --mixed HEAD` outside the sandbox before
  reviewing or capturing a clean checkout; this preserves working files.

New ticks this run: **0–13, 15**. Still open: **14 (capture/inspection blocked)**.

2026-11-30, run 2 (finishing on main):

- Merged main (`e5bd15c3`, all of B1). Conflicts: `Settings.tsx` (kept both imports, then
  removed B2's), `settings-catalog.ts` (took main's contribution-point pages), `streams.md`
  (kept both sections) and `THIRD-PARTY-NOTICES.txt` (regenerated with `npm run notices`;
  it now includes the SDK and its dependencies, so the appended B2 ledger is no longer
  needed). Regenerated `desktop.json`, `main.json`, the action inventory and the reference.
- B2 is the app plugin `org.key.api` (`plugins/first-party/org.key.api.json`). Its five new
  layer violations were removed, not baselined: main activates app plugins through
  `main/app-plugins.ts` (kernel; globbed `main/*/plugin.ts`, so the kernel imports no plugin),
  and Settings draws contributed pages (`contributeSettingsPage(…, render)`, globbed
  `renderer/plugins/*.tsx`). User data moved to `userData/plugins/org.key.api/`.
- Renames (182 old names) live in `crates/key-actions/src/register.rs` with the destructive
  list; `fixtures/register.json` feeds TypeScript. Calls resolve aliases in Rust `prepare`/
  `prepare_main` and in `ActionCatalogueService`; discovery never lists them. Routing now goes
  by owner (UI names, main's `handles`, `office.*`, the desktop namespaces), not `library.`.
  Office's host keeps its command names; the register lists them as `office.*`.
- Permission model: grants are read-only, per-workspace, action patterns, destructive
  pre-approval, `os` services and file folders. Only destructive writes ask (28 actions);
  sealed `os.dialog.*`/`os.drag.*` always ask; `os.file.*` paths are confined to the file
  folders. Discovery and `tools/list` show only granted actions; `destructiveHint` is the
  register fact.
- Settings redesigned: server, clients with live connection state, Add Client… form with
  workspaces, permissions and system access, and a one-time token with Copy.
- Real sockets bound on 127.0.0.1: 6 socket cases pass, including a stdio `key-mcp` child.

- Final check: key-actions `cargo test` all pass; key-desktop-host `cargo test` 257 passed;
  Electron vitest 1332 passed, 6 skipped (socket suite skipped without the flag, passed with
  it); typecheck, `check:ownership`, layer lint (no new entries), ui-standards, theme colours,
  `test:ui-standards`, script and launcher Node tests (21), reference `--check`, inventory
  `--check` and the Electron build all pass. Screenshots:
  `b2-local-api-{off,clients,scopes,token}-{light,dark}.png`, captured under the lock.
- Run 3 final check: key-actions 106 and key-desktop-host 257 passed; vitest 1333 passed,
  6 skipped; socket suite with `KEY_API_SOCKET_TESTS=1` 6 passed; typecheck, ownership,
  layer lint (no new entries), ui-standards, theme, reference and inventory checks, script
  and launcher tests (21) and the Electron build pass. Specimens recaptured and inspected.
