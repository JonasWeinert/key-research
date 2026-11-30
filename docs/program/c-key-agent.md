# C. key-agent: an agent engine from a T3 Code fork

The user's brief: "Fork T3code and watch upstream, strip all of its electron, unnecessary
ui, etc in our fork so we only keep the engine. We use that as our agent engine and user
like in t3 code can just connect their own agent and run from there. The agent integration
should be across the app but expose tools dynamically based on what the agent needs eg
based on what user views. Generally we want an app wide sidebar for it (in places where we
have one, add as tab), in other places add just so. And a typical agent window (like T3's
main layout)." Decision: "lets call it key-agent. and adhere to theo's trademark and so on."

## Licence and trademark (mandatory)

- T3 Code (github.com/pingdotgg/t3code) is MIT. Keep its copyright notice and the licence
  text in the fork and in Key's third-party notices.
- Its TRADEMARK.md protects the names "T3 Code", "T3 Connect" and "T3 Tools", the T3
  wordmark, logos, app icons and **visual trade dress**. The fork must therefore:
  - use the name key-agent;
  - remove every T3 name, logo, icon and brand asset from shipped code and UI;
  - carry only a plain-text factual attribution in its README and in Key's About and
    notices, without logos: "key-agent is an unofficial fork based on the T3 Code source
    code; it is not affiliated with, endorsed by, or maintained by T3 Tools, Inc.";
  - not copy T3's visual design. Key's agent window may use the same kind of layout
    (thread list, conversation, composer, diff and terminal panes), but drawn in Key's own
    design language and components.
- Check that every dependency we keep is permissively licensed and listed in the notices.

## Upstream tracking

An upstream clone is at `target/t3code-upstream` (gitignored), at its current `main`. Set up
the fork the way `vendor/README.md` requires for vendored code:
- a version record (the upstream commit);
- our changes as a patch series, or a fork branch, that can be rebased;
- an update script that fetches upstream, reapplies our patches and reports conflicts.

The GitHub fork exists: https://github.com/JonasWeinert/key-agent (public, as GitHub
requires for forks).
- Its `main` branch mirrors upstream.
- Key's changes go on its `key` branch, which is the default. The `key` branch already has a
  README notice that the fork is unofficial.
- The upstream clone in `target/t3code-upstream` has the remote `fork` and the `key` branch
  locally.
- Your sandbox cannot push. Prepare the fork's changes as commits on a local `key` branch,
  or as a patch series in this repo. The lead pushes them.
- Choose how Key consumes the fork: a git submodule at `vendor/key-agent` pointing at the
  fork's `key` branch, like `vendor/key-docx`, is the likely fit. Say in the Plan which you
  chose and why.

## What to build

1. **Analysis.** Map T3 Code's architecture: `apps/server`, `apps/web`, `apps/desktop` and
   `packages/*` (provider adapters for Codex, Claude Code, ACP, Cursor, OpenCode and others,
   contracts, client-runtime, source-control and secret providers).
   - Decide what the engine is: the provider and session orchestration, event stream,
     tool and approval flow, and the contracts.
   - Decide what goes: Electron, the marketing, mobile and web UI, branding, issue
     trackers, and source-control hosts we do not need.
   - Write this as the Plan.
2. **Stripped engine.** Build the stripped engine as a headless process Key starts and
   supervises, like its other hosts:
   - a typed protocol to Key's main process;
   - the user connects their own agent (Codex, Claude Code, any ACP agent) as in T3 Code;
   - session persistence in Key's data directory;
   - no UI of its own.
3. **Dynamic tools.** Tools are Key's action catalogue (B1), exposed over MCP (B2), filtered
   by the user's current context (the active view, selection and workspace).
   - B2 is being built in parallel. Define the context→tool-set selection as a pure,
     tested function now, against the catalogue's discovery shape.
   - Leave the MCP wiring as an item that waits for B2.
4. **UI.**
   - An app-wide agent sidebar: a tab where a sidebar already exists, its own sidebar
     elsewhere.
   - An agent window with a thread list, conversation, composer, approvals, and diff and
     terminal panes.
   - Both in Key's design language with Key's components. Do the UI after the engine
     works; B1 is consolidating components in parallel, so reuse them rather than adding
     new ones.

## Boundaries

Other streams are working in parallel (B1 in wave/b1-actions, B2 in wave/b2-api, A10 in
wave/a10-*). Keep app edits small and additive; new code goes in new files and directories.
No network access may be needed at test time. Your sandbox cannot bind sockets: test
in-process and mark socket tests for the lead.

## Plan

### Investigation and engine boundary

Inspected upstream `452355aa87990bd78d99dcedb2d61d1a75128fa5` in
`target/t3code-upstream`, including its LICENSE, TRADEMARK.md, package manifests,
ProviderAdapterV2, ProviderSessionTransitionPolicy, CodexAdapterV2, ClaudeAdapterV2,
ACP adapter/clientPolicy, OrchestrationEventStore, and Key's RustHost/OfficeHost.

- `apps/server/src/orchestration-v2` owns sessions, transitions, adapter event
  normalization, recovery and replay. Codex and Claude adapters live here, not in
  independent packages. They depend on server provider services and Effect layers.
- `packages/provider-core` defines the provider driver/adapter contract, runtime
  policies, MCP sessions, model selection and process helpers. `provider-acp` and
  `effect-acp` implement generic ACP; `effect-codex-app-server` implements Codex's
  native stdio protocol. Cursor, OpenCode, Pi and the other provider packages are
  optional drivers, not a prerequisite for the first three providers.
- `packages/contracts` holds Effect schemas for sessions, turns, messages,
  approvals, tools and discovery. `packages/shared` includes both engine helpers
  and app-specific code: it cannot all be imported blindly.
- `apps/server/src/persistence` stores events, command receipts and provider
  continuation handles in SQLite. It needs server migrations and projection layers;
  copying the adapters alone would not produce a runnable engine.
- `packages/client-runtime` is predominantly UI state, labels and client RPC
  helpers. Key uses its own rendering and transport. `apps/web`, `apps/desktop`,
  mobile, marketing, assets, issue trackers, source-control hosting, remote access,
  speech, browser automation and secret-provider integrations are excluded. Native
  git/diff/terminal output can later be presented using Key's existing components.

Keep upstream orchestration/provider behavior behind a headless boundary. Key-owned
context selection, session metadata, tool authorization and host protocol belong in
Rust (`crates/key-agent-core`, an isolated workspace like key-files). Electron only
supervises and forwards intents. Do not rewrite the third-party adapters as ad hoc
TypeScript CLI wrappers. First establish the extraction and testable Rust boundary;
then assemble the upstream runtime with an audited dependency closure. Until that
assembly passes replay tests, capabilities must report no connected providers.

### Local fork and update path

Use a plain `vendor/key-agent` directory, with `vendor/key-agent/upstream.json`,
`vendor/patches/key-agent/series` and `tools/key-agent/update.mjs`. No GitHub
repository is created in this stream. Start with a small, independently executable
upstream kernel (provider selection and process helpers), preserving exact source
paths. The runtime assembly item expands this explicit file allowlist and its
patches; the kernel alone is not claimed to be the complete engine.

Export the recorded files from the local git clone at the recorded commit, verify
SHA-256 digests, apply the ordered patch series in a temporary tree, then replace
only the generated tree. `verify` rebuilds and compares; `check` reports local upstream
movement, and `check --fetch` refreshes origin/main without moving the fork; `update --fetch --ref <commit>` fetches explicitly, reapplies patches and
leaves the old tree intact on conflict. All tests use temporary local git fixtures,
no network. A small additive entry in `vendor/upstream.json` points to this workflow.

### Protocol, state and tools

The Rust sidecar uses Key's existing four-byte little-endian JSON length prefix,
1 MiB maximum control frame, `{id, command, args, binaryLength: 0}` requests,
`{id, ok, result|error, binaryLength: 0}` replies and id-zero events. Versioned typed
commands cover capabilities, session metadata, context updates, tool discovery and
approval decisions. Unknown commands/fields and unsupported binary payloads fail.
Session data lives only beneath the explicit Key data directory; persist before
acknowledging a mutation, use opaque validated IDs, private permissions and atomic
replacement. Recovered active work/approvals must never silently resume or approve.

Tool selection is a pure Rust function against the Office discovery shape and
B1/B2's federated extension (`target`, scope `contexts`). Inspected the live B2
branch and captured an unmodified subset of its fixtures with commit provenance.
Recognize `workspace`, `window`, `document` and explicit view scopes; only Office
kinds are compared to the active document kind. A `library` kind is workspace
metadata, not a document kind. Preserve the actual schemas and mutation metadata.
Optional `requiresSelection` is Key relevance metadata, not a new B1 requirement. A missing workspace, unsupported
context, unknown action or missing required selection denies exposure. Do not infer capabilities from titles.
Context controls relevance, not authority: a session's allowed actions and workspace
must also match, and dispatch must recheck after a view/selection change. Live wiring
waits for B2 reconciliation; no second action catalogue.
Approvals bind a concrete action and arguments to the session/context revision and
are one-shot. Switching context revokes pending approvals. B2 supplies actual MCP
discovery and dispatch; this branch must not invent socket endpoints.

### Dependencies and licences

- Retained upstream kernel: MIT, Copyright (c) 2026 T3 Tools Inc.; Node built-ins
  only at runtime. Type-only upstream imports are removed or localized by patches.
- Rust foundation: existing cached `serde` / `serde_derive` (MIT OR Apache-2.0),
  `serde_json` (MIT OR Apache-2.0), and their permissive transitive dependencies.
  `tempfile` (MIT OR Apache-2.0) is test-only. Record the resolved closure in notices.
- Runtime candidates, **not approved or installed dependencies yet**: upstream pins
  Effect 4.1.6 and @effect/platform-node, diff 8.0.3, ACP protocol packages and provider
  SDKs. Check actual package licence files and the entire resolved runtime graph
  before retaining them. In particular do not assume the Claude SDK is MIT because
  the surrounding project is MIT. User-installed agent CLIs are external programs.
- Renderer/main additions use the app's existing React (MIT), TypeScript (Apache-2.0),
  Vitest (MIT) and RustHost; no new UI library or native Node module.

Keep upstream LICENSE verbatim. README and Key's About/notices carry the required
plain-text unofficial-fork attribution. An allowlist-based build audit excludes all
upstream assets and UI, and rejects upstream package names, marks and domains in
runtime sources. No copied visual trade dress. No interface is shipped until its
light/dark specimens are inspected and required notices are included.

### Directories and headless verification

Own `vendor/key-agent`, `vendor/patches/key-agent`, `tools/key-agent`,
`crates/key-agent-core`, new `apps/key-office/apps/key/src/main/agent-*` files and new
`apps/key-office/apps/key/src/renderer/agent/` files. Shared edits are restricted to
additive vendor metadata/notices, main/preload/renderer registration and packaging
entries when their prerequisites work. Leave B1/B2/A10 files alone.

`node --test tools/key-agent/*.test.mjs` exercises deterministic export, hashes,
patches, conflicts, licence/brand audit and actual imported upstream kernel behavior.
`cargo test --offline --manifest-path crates/key-agent-core/Cargo.toml` exercises
selection, framed IO, persistence, revocation and the real headless child process.
Focused Vitest tests exercise supervisor lifecycle using the real RustHost transport
and fake engines. Provider integration uses upstream saved replay fixtures and
injected transports; no login, agent execution against real accounts, network or
socket binding. UI work follows working provider replay: static mocked-host specimen,
headless Chrome screenshots under `/tmp`, inspect both themes, list the behavioral
limits of screenshots. Never launch Electron or headed Chrome. Keep Cargo target and
profile environment unchanged; debug builds only. Recheck disk before large builds.

### Deviations

- B2's current branch already has a federated schema and an external dispatcher;
  neither is in this branch's baseline. The initial Office-only selector was
  expanded and retested against actual B2 fixtures before integration. B2's scopes
  are broader than view names. Full live wiring still requires B2 reconciliation
  and a provider runtime; it must keep B2's authority/schema/resource checks.
- The shared README says C begins after B2; the stream-specific brief and this run
  explicitly authorize work in parallel with B2. Implement independent boundaries
  now; leave live MCP integration blocked until B2 is available.
- Upstream is a large Effect-based Node server, not an embeddable engine package.
  Extraction is staged and explicit; the initial pure kernel plus Rust foundation
  is not the working provider engine. This avoids claiming an untested server copy
  is stripped and operational.
- Use the repository's local git clone as the source of truth for this pinned
  revision. No test needs an upstream fetch. Retained source changes are patches,
  never hand edits to the generated vendor tree.

## Checklist

- [x] 0 Plan written — test: inspect pinned source and host patterns; validate plan
  sections, pinned commit and checklist count with the item-0 Python check.
- [x] 1 Extract a reproducible upstream kernel and localize its contracts/imports;
  test: `node --test tools/key-agent/kernel.test.mjs` executes real transition,
  environment-path and process-group behavior without Effect or UI dependencies.
- [x] 2 Add version/checksum records and safe upstream check/update/verify commands;
  test: `node --test tools/key-agent/update.test.mjs` covers reproducibility,
  upstream movement, a clean rebase, conflict preservation and drift rejection.
- [x] 3 Audit the retained kernel's licences and branding, publish its notices and
  add the vendor registry entry; test: `node --test tools/key-agent/audit.test.mjs`
  rejects injected branding/dependencies and verifies verbatim copyright/licence.
- [x] 4 Implement pure context-to-tool selection against discovery-shaped fixtures;
  test: `cargo test --offline --manifest-path crates/key-agent-core/Cargo.toml tools`
  covers all supported views, selection, grants, workspace isolation and schema fidelity.
- [x] 5 Define typed, bounded framed host commands and errors; test: the same Cargo
  command with filter `protocol` covers fragmented IO, EOF, malformed/oversize frames,
  unknown fields/commands and real JSON round trips.
- [x] 6 Persist session metadata and context revisions in Key's explicit data root;
  test: Cargo filter `sessions` covers reopen/replay, corruption, invalid IDs,
  workspace changes, private permissions and interrupted-write behavior.
- [ ] 7 Assemble the headless upstream provider runtime and audit its full installed
  runtime dependency closure; test: `node --test tools/key-agent/runtime.test.mjs`
  boots it with injected providers and no sockets/UI, lists capabilities and replays
  session lifecycle. Do not tick for an unavailable-provider placeholder.
  BLOCKED: No upstream node_modules; the local pnpm cache has Effect platform 4.1.5,
  not the pinned 4.1.6, and its package index has no Effect 4.1.6. Offline install
  reports ENOTCACHED; an explicit pinned fetch also fails with DNS ENOTFOUND for
  registry.npmjs.org. `node tools/key-agent/runtime-preflight.mjs` reports missing
  pinned packages. The cached Claude SDK 0.3.321 LICENSE.md says “All rights reserved”
  and refers to external legal agreements; it is not an approved permissive dependency.
  Do not bundle that SDK. An external agent/ACP route needs a separately tested adapter.
  Prerequisite-report tests pass; provider runtime/replay tests do not yet exist or pass.
- [x] 8 Bind one-shot approvals to session, action, arguments and context revision;
  test: Cargo filter `approvals` covers deny, allow once, duplicate decisions,
  cross-session/context revocation, stale dispatch and recovery after restart.
- [x] 9 Add an opt-in main-process supervisor using RustHost and the foundation host;
  test: focused `agent-host.test.ts` checks real framed calls, crash/restart, events
  and shutdown without Electron. Do not register a nonworking agent UI.
- [ ] 10 Connect Codex through the retained upstream native adapter; test: offline
  Codex replay covers prompt, streamed response, cancel, approval and resume.
  BLOCKED: Depends on item 7's assembled/pinned Effect runtime. The retained kernel
  is not CodexAdapterV2; no provider execution or replay is claimed for this run.
- [ ] 11 Connect Claude Code through the audited upstream adapter; test: offline
  Claude replay covers prompt, response, permission denial, cancel and resume.
  BLOCKED: Item 7 and the non-permissive cached SDK licence. A user-installed Claude
  CLI or ACP bridge is a possible future boundary, but the current upstream adapter
  imports the SDK. Do not silently bundle it or claim an external bridge is tested.
- [ ] 12 Connect configurable ACP agents through the upstream adapter; test: offline
  ACP replay covers negotiation, capabilities, permissions, prompt and reconnect.
  BLOCKED: Item 7. Generic ACP still requires the upstream Effect transport/runtime
  and its audited dependency closure; selection-policy tests are not ACP replay.
- [ ] 13 Wire B2 catalogue discovery/calls and context-change notifications to MCP;
  test: in-process B2 integration proves stale/hidden tools cannot execute and
  selection/schema changes are reflected without a second catalogue.
  BLOCKED: B2 has committed its catalogue/ExternalActions/MCP code on wave/b2-api
  but it is not merged into this worktree, and item 7 has no provider endpoint yet.
  The pure selector is aligned to B2 fixtures. Reconcile through ExternalActions,
  retain its live credential/schema/resource checks and final context revalidation;
  do not route agent calls straight to the unauthenticated catalogue or present
  approvals.consume as action execution. B2 owns MCP result wrapping/annotations.
- [ ] 14 Add app-wide sidebar placement and provider/session controls with B1 components;
  test: focused renderer tests cover existing-sidebar tab, standalone sidebar,
  active-view/selection intents, thread persistence and unavailable-provider states.
  BLOCKED: The brief explicitly puts UI after a working engine. Items 7 and 10–13
  are not runnable; B1 component reconciliation is also pending. No fake chat UI
  or unregistered duplicate components are added to stand in for that integration.
- [ ] 15 Add the dedicated agent window, approvals, diff and terminal presentations;
  test: focused renderer tests cover thread/composer flow, approval decisions,
  keyboard focus and provider error/recovery, using mocked host events.
  BLOCKED: Requires the working provider engine and item 14's shared UI integration.
- [ ] 16 Build and inspect static light/dark specimens for sidebar and agent window;
  test: headless screenshot assertions and manual image inspection of both themes,
  narrow layout, long conversation and approval state; list screenshot limitations.
  BLOCKED: No interface is implemented before items 14–15. No screenshots were taken
  or claimed. Screenshots would not prove provider execution, correct approval
  delivery, persistence, keyboard focus behavior or actual MCP scope enforcement.
- [ ] 17 Package the headless runtime and licences with Key, add factual About attribution;
  test: packaging manifest/notices checks and headless packaged-runtime protocol
  smoke; no production packaging or Electron launch in this sandbox.
  BLOCKED: No assembled provider runtime to package (item 7). The fork's MIT text,
  attribution and Rust dependency notices are ready and tested; the existing notices
  generator includes the fork. About/packaging await the real engine and UI. The
  GitHub fork remains the lead's explicitly reserved action after user approval.

## Progress

### 2026-11-30 — initial extraction and headless foundation

Started clean at 3271a8cd with 107 GB free; last disk check showed 99 GB free.
Completed and committed items 0–6, 8 and 9, each after its named test passed.

- Wrote the plan from the pinned upstream source and Key's real host patterns.
- Extracted three independently executable upstream provider kernel files, with
  verbatim MIT copyright/licence, factual unofficial-fork README attribution and
  an ordered patch series. This is explicitly a kernel, not the assembled engine.
- Added reproducible source hashes, drift verification, safe staged updates and an
  explicit upstream watch (`check --fetch`). A local remote fixture proves that a
  watch does not move the installed fork; conflict tests preserve the prior tree.
- Added a licence/brand allowlist audit, vendor registry entry and the additive
  Key notices-generator section. Audited all 11 normal/build Rust dependencies and
  retained their published licence texts in the crate's THIRD-PARTY-NOTICES.txt.
- Implemented Rust context/tool selection, typed bounded stdio frames, private
  atomic session metadata with writer isolation and revision history, and one-shot
  approvals tied to the exact action, arguments, catalogue spec and context revision.
  Context changes and restart revoke pending/allowed decisions. Aggregate `all`
  workspace grants, symlinked state and nonregular state/lock files are refused.
- Added the opt-in main AgentHost supervisor and the real foundation host binary;
  no app registration, model execution, action dispatch or UI is implied. Capabilities
  report engineAvailable=false and providers=[]. The catalogue cache must be supplied
  again after restart; persisted approvals cannot silently become executable again.
- Inspected wave/b2-api read-only and captured its real federated discovery fixtures
  with commit provenance. Corrected the selector for target and scope contexts,
  library kinds and concrete window context. No files in other worktrees were edited.

Observed passing verification:

- `node --test tools/key-agent/*.test.mjs`: 13 tests, including actual imported
  upstream functions, source hashes, clean update, conflict preservation, drift,
  explicit upstream watch and injected licence/brand/dependency rejection.
- `node tools/key-agent/update.mjs verify`: exact recorded upstream + both patches.
- `cargo test --offline --manifest-path crates/key-agent-core/Cargo.toml`: 18 unit
  tests and 3 integration tests, including actual headless child-process framing.
- Focused Vitest `src/main/agent-host.test.ts`: 3 tests against real RustHost/Rust
  process plus a deliberate child crash/restart fixture, events, approvals and EOF.
- Focused strict TypeScript check of agent-host/protocol/tests: passed.
- Cargo Clippy `--all-targets -- -D warnings`, formatting and `git diff --check`:
  passed. `node tools/key-agent/rust-notices.mjs --check`: 11 dependencies verified.
- The runtime preflight correctly reports missing dependencies. An offline install
  returns ENOTCACHED and an explicit pinned fetch returns DNS ENOTFOUND. Inspected
  the cached Claude SDK 0.3.321 licence itself; it is not a permissive licence grant.
  No proprietary SDK was copied or added as a dependency.

Remaining items 7 and 10–17 each have a BLOCKED line above. Provider assembly is
blocked on unavailable pinned dependencies and the SDK licence boundary; live B2
wiring needs branch reconciliation plus provider integration. UI and its light/dark
specimens follow a working engine as the brief requires. No interface screenshots,
provider replays, socket tests, production package, GitHub fork or deployment are
claimed. Every process run was headless; no Electron app or browser was launched.

Git's canonical worktree index and COMMIT_EDITMSG were read-only in this sandbox.
Commits succeeded through a temporary git directory/index sharing the real object
store and branch refs, as authorized by the brief. The canonical index still reflects
starting HEAD, so ordinary git status can misleadingly show staged deletions and
untracked copies. For this run, use
`GIT_INDEX_FILE=/tmp/key-agent-git-7viucuc1/index git status` for the actual committed
state. The lead can refresh the canonical index outside this sandbox; no source
files were discarded and no user work existed at the start.
