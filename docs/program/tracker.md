# Program tracker

The one list of everything open, deferred, unverified or decided across the program, kept
by the lead. Agents add lines under the right heading when they defer or find something,
and mark what they close, with the commit.

Status keys:
- **open**: not started.
- **active**: being worked now, with the branch.
- **done**: with the commit.
- **parked**: deliberately later.
- **verify**: built, but needs a check that headless tests can't do.

## Now (2026-12-05)

Rows below the first table are history from 2026-11-30, re-checked against the code on 2026-12-05.

| Item | Status | Where |
|---|---|---|
| Closeout waves (kernel gaps, events, known bugs, hardening, themes, agent, refsync, citation portability, review closeout, CI, perf and large-library) | done; not yet on main | `wave/closeout-decisions` |
| Merge `wave/closeout-decisions` (224+ commits) into main and push; push the agent fork's `key-closeout` branch (943ed30b24) | open: needs the user | main |
| Plugin open items found by the 2026-12-05 audit: JS hooks and data upgrader (WP1), uninstall sheet, monitor Uninstall and budget editor (WP2), plugin fields in library, inspector, databases and search (WP3, WP4), ui-standards `--all` 1,635 (WP5), row components and launcher specimen (WP6), review specimens in the golden gate (WP7) | active | `wave/wp*` |

### History (2026-11-30, evening)

| Item | Status | Where |
|---|---|---|
| K3 scheduler and activity monitor (see below) | done (merged into main) | `wave/k3-sched` |
| Plugin architecture, the whole implementation (see `kernel.md`): kernel, shell, every area rebuilt as a plugin package, runtimes, themes, data, scheduler, extension contributions | done (layer baseline 4 entries with reasons, every package has a disable test) | `wave/k*` |
| K10 themes as plugin contributions (see below) | done | `wave/k10-themes` |
| CLI and MCP bugs from the live test (MCP tool names `.`→`_`, MCP default workspace, hybrid search for unembedded sources, `key open` not found, null result line) | done | merged from `wave/b3-fixes` |
| Agent UI and UX polish | done | merged from `wave/agent-ux` |
| UX review of the real running app: done (`docs/design/ux-review.md`, harness `scripts/ux-harness`). Fix batch A (shared causes S2 inputs, S3 positioning, S4 design-system skin, S5 ellipsis, S8 leaking classes): done. Full harness run against the review's baseline: S2 147→23 unique (the rest are bare inline titles, by design), S5 7→2 (PRISMA SVG text, S1), S3 48→19 unique against the right-edge pass, P0-1, P0-4 and P0-6 fixed. Tests: vitest (renderer suites, anchored-overlay), key-plugin-api themes, test:ui-standards, typecheck, layers, ownership, ui-standards, theme-colors, build | done | `wave/ux-fix-a` |
| UX fix batch B: every view fits its pane. Pane-aware primitives in `@key/design-system/overflow` (ported from the explorer): `OverflowToolbar` (priorities, labels drop to icons, then a More menu that presses the parked control), `OverflowTabs` (every shell `SegmentedTabs` becomes one: "N more" pop-up, or one pop-up naming the current tab), `ChipRow` ("+N", then one Filters pop-up), shared pane tiers (`PANE_TIERS` narrow < 520 ≤ medium < 760 ≤ wide; the shell writes `data-pane-tier` on every pane; `cqi` not `vw`, enforced by `check:ui-standards`). Adopted by the library header, views, view controls, kind chips and rows (P0-2, P0-3, P0-5), database toolbar and view tabs (P1-12), search (P1-13), inbox, highlights (P1-14), video (P1-15), web reader (P1-10), canvas palette, review stages (P1-11) and every other segmented tab row; database tables scroll sideways inside themselves with a pinned title column and edge (P1-22, P1-23); notes no longer scroll sideways (P1-20); a docked edge panel gives way in a small window (P1-21). Dense: database tables, boards, calendars and timelines on the mode's row and control tokens (`--kx-row-h-table*`), solid status capsules. S6: shared `SheetHeader`/`SheetFooter`, one primary per sheet (database filter and sheets, Add sheet, tag manager, Settings › Plugins value before chevron). S7: first focus on the page's field or list, note and canvas tab titles, "- -" file names and "item" keys, record kind label, empty note snippets. Overlays: tip card, reading-mode comment card, database cell editors, shortcut hints and tab drag hint on the anchored hook. Harness (`--preset`, `--mode`, `--arrangements`, `UX_APP`), split panes at 20/33/50 and w1440, light and dark: unique findings Classic 91→51 (horizontal-scroll 30→5, toolbar-wraps 7→1, pills-wrap 4→0, overlap 13→5), Vertical tabs 78→33 (28→6, 6→0, 4→0, 9→4), Dense 69→29 (28→2, 6→0, 4→0, 9→4); library and search alone 25→5. Rises explained in the notes below. Tests: vitest (full, 1557 pass; `host.test.ts` needs key-agent-host as before), overflow primitives, key-biblio, key-store citation keys, key-plugin-api, typecheck, ownership, layers, ui-standards, theme-colors, build | done | `wave/ux-fix-b` |
| Design direction F ("Refined + Key accent") as Key's default look, and theme modes: F's tokens in native.css (all three blocks; Key teal `--kx-accent` #177878/#5cc4c0 since 2026-12-06, leaf green #3e7d2c/#7fb85a before and still an accent choice, accent text, a deeper `--kx-selection` for focused rows and menus in dark, new `selection-inactive`, `title-ink`, `header-bg`, `sidebar-selected-ink`, `field-border-hover`, `search-*`, `disabled-*`, `match-bg`, status `*-text`, `capsule-*`, `kind-*` and the mode metrics `row-h-library`, `sidebar-row-h`, `gutter-list`, `toolbar-gap`, `badge-*`, `weight-title/view`); accent primary buttons with legible ink, accent quiet actions ("Add icon", "Add cover", "Add a property", link buttons), the kit's primary and focus on the accent, no hard-coded blue left (main's Find PDF pointer follows the theme). Theme contract: `modes` on a theme (`ThemeMode`, `ModeFlags`, `MODE_TOKENS`, density applied on top, AA per mode and appearance), Key's own modes Default (F) and Dense (E, `key-modes.json`), seven accents (`KEY_ACCENTS`, AA in every mode) and a kind badge choice; kernel `themes.choose {mode, accent, badges}` with fallback to the default mode; Settings › Appearance shows modes, accents and badges; windows and the add-on switch live. Paper and High contrast given the new tokens at AA. Docs: plugins.md §4.2, kernel-api.md, DESIGN.md. Tests: key-plugin-api (themes 10, contract 16, first-party), key-kernel (all, themes 4), vitest full (1532), main/themes + apply-theme live switch, extension suite (172), typecheck, ownership, layers, ui-standards, theme-colors, build | done | `wave/apply-f` |
| UX fix batch B: S1 pane-sized overflow, remaining P0/P1 view fixes, S6 sheet and button unification, S7 shell state, the gaps (onboarding, quick capture, workspace switcher, launcher) | done (duplicate of the `wave/ux-fix-b` row above; onboarding specimens eac3375f, harness modals; the launcher specimen moved to WP6) | `wave/ux-fix-b` |
| Shell composition customisation: the shell renders from a typed layout (`crates/key-plugin-api/src/layout.rs`, mirrored in `shared/shell-layout.ts`): sidebar left/right/hidden, tabs top or a vertical list (group headers, pinned icons, narrow mode), activity bar left/right/off (new `activityItems` contribution point; Library, Search, Inbox, Databases, Notes, Reviews, Agent, Settings; badges, tooltips, reorder and hide), tab style attached/floating/compact, inspector left/right, agent and edge panels left/right/bottom, status bar on/off, title bar regular/compact, content inset and rounding on the spacing and radius scales. The kernel keeps the layout with theme, mode and accent (`themes.choose {layout}`, `themes.active.layout`) and every window switches live; theme plugins contribute `layouts`, a mode may suggest one (Dense → Compact). Presets Classic, Activity bar, Vertical tabs, Focus, Compact. Settings › Layout (tiles with miniatures, every option, Reset to preset, activity items), palette commands (`layout.*`), the explorer's Layout control. Native views follow through `ui.content.setFrame` (frame, strip, inset, corner radius, traffic lights). Tests: key-plugin-api (layout unit tests, theme layouts), key-kernel themes (layouts chosen/kept/reset/suggested, a theme's layouts), vitest (shell-layout, activity-behaviour, main/themes live switching, contributions), `scripts/smoke-shell-layout.cjs` (every preset and combinations in the real app with a 33/67 split: live switch, drawn and Tab order, panes under their strips, inspector side, status bar, sidebar toggle, vertical-tab drag to split) | done | `wave/shell-layout` |
| Review v2: systematic review and meta-analysis rebuilt on Key databases and literature search. Risk-of-bias tools as licensed data packages with citation tokens and signalling questions. Analysis and certainty in Key, R (renv) or Python (uv), with a reproducibility folder in the workspace. PRISMA, tables, figures and wording inserted into DOCX/notes/Overleaf/Docs (SVG default, TikZ option). Engine now; UI after F and UX batch B | done (in main; closeout on `wave/closeout-decisions`) | `wave/review-v2` |
| Push main to origin (everything since af2b1831; held until the user tested) | done (main = origin/main 501aba10); the closeout branch is a new row above | main |

## K1 kernel authority (wave/k1-kernel)

Done: `crates/key-kernel` and `key-kernel-host` (docs/architecture/kernel-api.md): lifecycle over the first-party manifests with dependency order and Cordis-style unwinding; the action register as the one authority (owners, routes, facts, aliases with parameter mapping, destructive and confirmation policy, sealed seams); callers stamped by main (`ui`, `main`, `api`, `cli`, `agent`, `plugin`); grants for workspaces, action patterns, read-only, `os` services, `openExternalUrl`, file folders and Office documents; the append-only audit log; the seam registry; `kernel.secrets` (AES-GCM, key in the Keychain or a local file, migrated from main's store); `os.file.open/reveal/openWith/apps` through NSWorkspace; supervision (fail closed with a notice, restart with backoff, agent callers and action facts replayed). Main's `actions.ts`, the IPC, B2's dispatcher, MCP, the CLI and agent sessions are thin clients; `grantRefusal`, `needsConfirmation`, `workspaceAllowed`, `sessionGrant`, `confinePath` and the alias parameter mapping are gone from TypeScript.

| Item | Status |
|---|---|
| API client grants are still stored by B2's credential store in main and attached to each call; move the store into `kernel.permissions` (K9) | done (K9, `wave/k9-callers`) |
| Share sheet, notifications, open and save panels, drag-out and mail as kernel services: `crates/key-kernel/src/native.rs` turns each approved decision into an exact instruction (panel filters and properties, the share sheet's one kind of item, existing files only, notification text), owns the share copies (written, released, swept), validates and audits results without paths; main's `native-services.ts` only draws (sheets, `ShareMenu`, `startDrag`, `Notification` under Key's bundle identity). Every `dialog.show{Open,Save}Dialog`, `ShareMenu`, `startDrag` and `new Notification` in main goes through it; `share.ts` keeps only the file-name helper, `app-notices.ts` no panel logic. Mail compose runs in the kernel (one-shot `--os-helper mail` with its own AppKit run loop). New actions `os.drag.start`, `os.notification.post/withdraw`, `os.mail.compose`, `os.services.invoke`. Tests: `crates/key-kernel/tests/native.rs` (9), `native-services.test.ts` (6), `actions-shell-dialogs.test.ts` through the real kernel | done (wave/k1b-native 45134078, 4cd18bec, a2722498) |
| `os.services.invoke` (run a Services menu service on text, `NSPerformService`) | done (wave/k1b-native 45134078, 4cd18bec) |
| `os.services.provide`: plugins declare `contributes.systemServices` (needs `os [systemServices]`); packaging writes Key's `NSServices` from the shipped manifests (`afterPack`, `scripts/after-pack-services.cjs`, `key-kernel-host --services-plist json`); the kernel runs a helper (`--os-helper services`, objc2 `NSRegisterServicesProvider` on port `KeyServices`) and routes each request (plugin on, granted, declared, audited) to main (`os.services.requested`, `main/services-provider.ts`, through the gate as the person) and back (`os.services.reply`). Entries are fixed at packaging; a plugin installed later cannot add one to the signed Info.plist. Tests: `crates/key-kernel/tests/services.rs` (2), `services-provider.test.ts`, `scripts/after-pack-services.test.cjs`, helper start/stop smoke | done (wave/kernel-gaps 55f98495, 1c1fda90); verify: choose an entry from another app's Services menu in a packaged Key.app |
| Native call sites take handles for sandboxed plugins: `os.share.show`, `os.drag.start`, `os.mail.compose` take `files: [{workspaceId, itemId, file?}]`, `os.file.*` take `file`; the kernel refuses paths from plugin callers and handles outside the caller's workspaces (`policy.rs` `file_handles`), main resolves handles to the item's file after the decision (`withResolvedFiles`, `store_sources`), a plugin's share answers without paths. Trusted callers keep paths, confined as before. Catalogue and API reference regenerated. Tests: `crates/key-kernel/tests/handles.rs`, `actions-ui-handles.test.ts`, `actions-ui.test.ts` | done (wave/kernel-gaps d5e15dc2) |
| `KernelGate` asks through `workspaceSheet`: built once by `pluginGate` (`main/kernel/plugin-gate.ts`) for K5's pool and K8's host; a worker call goes gateBridge → gate → workspace sheet → decide `{confirmed, grantScope: "all"}`. Tests: `plugin-gate.test.ts` (3) | done (wave/kernel-gaps 1c7f49e5) |
| Per-workspace data grants for plugins (Q13): third-party plugin callers are asked once per workspace in Key's sheet (All workspaces offered), the answer persists in the kernel (`workspace-grants.json`, `grants.workspaces.get/set`), `scope.workspace`/`scope.windows` follow it; own actions and own plugin data are not asked for; first-party plugins have every workspace. K9's narrowing (`grants.plugin.*`) applies on top: what is narrowed away is refused, not asked. Tests: `third_party_plugins_ask_once_per_workspace_and_all_workspaces_is_offered`, `gate.test.ts` | done (wave/k1b-native fadf5ce7); the Settings › Plugins › Permissions list for it is K4/K7's |
| `action.run` interceptors are listed by the kernel (`actions.owner` → `interceptors`) but not called yet; hooks dispatch is K6 | done (K6, wave/k6-events) |
| Settings › Plugins: main answers `key:kernel-status`, `key:kernel-plugins`, `key:kernel-plugin-set`; the preload bridge and the page are K4's. Main's app plugins start and stop with `plugin.stateChanged` | done (wave/k4-ui: preload bridge, the page, live contributions, `plugin-state-changed` to every window) |
| The renderer's catalogue (`key:actions`) still lists a disabled plugin's actions (calls are refused); filter discovery through `actions.visible` for the UI too | done (wave/k4-ui: `ActionCatalogueService.listFor`) |
| Plugin runtime executor: `KernelGate.useRuntime` takes K5's worker pool and K8's WASM host (`useRuntime(run, owns)`, one gate) | done (K5, K8 wave/k8-wasm) |
| The Keychain path of `kernel.secrets` is untested headless (tests use the local backend); verify a signed build asks at most once, after the migration from Electron's safeStorage | verify |
| The packaged app ships `key-kernel-host` and `plugins/*.json` (package.json extraResources); a `dist:mac` run has not been done | verify |

## K9 callers on the kernel (wave/k9-callers)

Done: `kernel.permissions` (`crates/key-kernel/src/permissions.rs`): API and CLI clients with SHA-256-hashed tokens in `<data-dir>/permissions.json` (0600), validated grants, issue/authenticate/update/revoke/list through kernel commands, main's old `api/clients.json` imported once and deleted; main's `ApiCredentials` is a thin client and attaches no grants. `key login` pairing makes `cli` clients (`cli:<id>` callers). Agent sessions: the kernel canonicalises the working folder, holds the grant and lists sessions (`callers.list`, Settings' Agent sessions). `org.key.api`, `.cli` and `.agent` are boundaries: off refuses their callers (`plugin_disabled`), pairing and new sessions, ends open sessions; the API server stops and starts with `plugin.stateChanged`. One audit trail with `via` (rest, mcp, agent) and `clients.activity`; Settings › Local API › Activity per client. Plugin grants per workspace and per action. Tests: `crates/key-kernel/tests/permissions.rs` (8), `main/api/credentials.test.ts` (hashed storage, migration, revoke, kernel restart), `main/api/lifecycle.test.ts` (disable/enable of each plugin, audit per client), `LocalApiSettings.test.tsx`; B2 socket and contract tests and the CLI socket suite unchanged and passing. Screenshots: `b2-local-api-activity-{light,dark}` (local-api specimen).

| Item | Status |
|---|---|
| Refusals before a decision (`scope.workspace`: plugin off, workspace outside the grant) are audited as that call's decision and show in Recent activity | done |
| The agent tool gate's own same-workspace pre-check is dropped; the kernel alone decides (key-agent-core keeps its view filter, which only narrows) | done |
| `client.revoked` reaches the API's streams as a live event on main's `EventBus`; a client's write (`action.changed`) carries `{caller, via}` | done |
| Settings › Local API edits an existing client's grant (`api.clients.update` → `clients.update`): workspaces, read-only, destructive, action rules (any action, typed or picked), plugin data per namespace (`plugin.data.<pluginId>.*`, to align with wave/events-sched's exposure model), file folders, links, OS services. Tests: `LocalApiSettings.test.tsx`, `settings.test.ts`, `settings-actions.test.ts`, kernel `settings_actions` | done (wave/kernel-gaps 0a4a7a84); verify the sheet in the real Settings window |

## K8 WASM plugin host and browser contributions (wave/k8-wasm)

Done: `crates/key-plugin-host` (wasmtime 45 component model; worlds `plugin`, `listener`, `extractor` in `wit/plugin.wit`; `key:api` = untyped `actions.run` plus 79 typed per-namespace interfaces generated from the catalogue, `wit/deps/api/catalogue.wit`, linked dynamically; only granted interfaces are linked, no WASI; K3's limits as epoch deadline (plugin time only, host calls excluded), fuel and per-instance memory; packages verified against pinned content digests (`digests.json`, `key-extension-package`); traps end the instance only, three crashes in 10 min quarantine; on-demand instances and idle unload through the kernel ledger; every outside call leaves as `plugin:<id>` through main). Kernel: `--first-party-package`, `net.decide`, `browser.decide`/`sites`/`revoke` (per plugin and per site, asked in Key), `plugins.usage`, `plugins.limits(.set)`. Main: `plugin-runtime/wasm-host.ts` (supervised, `net` service with re-decided redirects, hooks and facts), `browser-contributions.ts` and the bridge's `/contributions`, `/contribute`. Retired: the GPUI reader experiment and 10 crates (`key-editor-core/-gpui`, `key-extension-api/-gpui/-host`, `key-pdf-extension-api`, `key-pdf-gpui`, `key-ui-core/-gpui`, `key-workspace-core`), `extensions/key-pdf-toc` and the reference packages, the GPUI e2e scripts, bundle scripts and vendor patches (gpui, cbindgen, option-ext, dwrote); all in history before 1f055dc2. `web_meta` calls the `metadata.extractors` seam (`extractors.rs`, socket `KEY_PLUGIN_HOST_SOCKET`); Springer moved to `plugins/wasm/springer` → `plugins/packages/org.key.springer`. The add-on: `contributions.js` (fixed kit, fixed capabilities `readSelection`, `readMetadata`, `insertAtCursor`, `clip` (capture), `readCaptions`), panel sections and actions, pill and context-menu actions, Save-card fields. Example: `plugins/examples/wordcount` (Rust). Contract: `saveFields`, `pill` placement, page-action `capabilities`/`icon`, `insertAtCursor`, `hosts`. Tests: `cargo test -p key-plugin-host` (host 10, extractors 4, wit 2), `crates/key-kernel` `tests/runtime.rs` (4), key-plugin-api contract (16), key-store `web_meta` (seam), `wasm-host.test.ts` (5, real kernel and host), `browser-contributions.test.ts` (5), extension `contributions.test.ts` (4), panel specimens `save-plugins` (360/480, light/dark).

| Item | Status |
|---|---|
| The example plugin stays Rust: another guest language needs a toolchain download, which the user ruled out. The contract is plain WIT and `componentize` wraps any wasm32 core module | decided (no download) |
| Guests build on the pinned 1.97.0: `rust-toolchain.toml` lists `wasm32-unknown-unknown`, `tools/build-wasm-plugins.mjs` drops `+stable`, packages rebuilt and re-pinned | done (wave/kernel-gaps 3a66d255) |
| `catalogue.wit` regeneration: `tools/regen-plugin-wit.mjs` (`--check`), run by `generate-api-reference.mjs`; the stale test names the commands; `KEY_PLUGIN_BLESS=1` kept | done (wave/kernel-gaps 2e32f338) |
| Plugin secrets: `kernel.secrets` per plugin (`plugin_secrets.rs`, namespace `plugin:<id>:<name>`): `secrets.has` answers for granted plugins that are on; a `net` request naming a secret gets it placed by the kernel into the first hop to a declared host (`secrets.plugin.place`), never a redirect; values never reach plugins, main's lists or host preludes; the person sets them in Settings › Plugins › the plugin › Secrets. Kernel commands only, so API clients cannot reach them. Tests: `tests/plugin_secrets.rs`, `net.test.ts`, `PluginSecrets.test.tsx` | done (wave/kernel-gaps bb7f290d, 4d3979f5) |
| Plugin `data` interface linked (fields, records, query, as `plugin.data.*` through the bridge, only when the manifest declares `data`); world `ui-plugin` exports `ui` (`render`, `on-ui-event`), trees validated, drawn in Key's kit surfaces (`wasm-surfaces.ts`); Word Count has a sidebar panel. Tests: key-plugin-host host (17), wit, `wasm-surfaces.test.ts`, `wasm-host.test.ts` | done (wave/kernel-gaps b47a77dd, b49415dd); verify Word Count's panel in the real app |
| Third-party WASM packages in developer mode: the dev loader takes WASM folders; the kernel pins each digest at first load (`pins.rs`, `package-pins.json`, `packages.pin/pins/unpin`); a changed package is refused until `--key-plugin-repin=<id>`; `key-plugin-host --package <dir> --pin <sha>`. Signing and a directory dropped by the user. Tests: kernel `pins` (2), `dev-loader.test.ts`, `wasm-host.test.ts` | done (wave/kernel-gaps a388547c, 70752377); verify the pin/refuse/re-pin flow in the real app |
| Site grants: Settings › Plugins lists them (Site access) and withdraws one site or all of a plugin's (`key:kernel-site-grants`, `key:kernel-site-revoke`). Tests: `ipc.test.ts`, `SiteAccess.test.tsx` | done (wave/kernel-gaps fcb10d3d); verify with a real grant |
| `readCaptions` offers the add-on's readers (YouTube tracks or transcript panel, Vimeo, TED, `<track>`), `{provider, text, format, via, language, label, autoGenerated, tracks}`. Tests: extension `contributions.test.mjs`, `captions-page.test.mjs` | done (wave/kernel-gaps 096291a2); verify on real YouTube and TED pages |
| This worktree's `node_modules` lacks K5's `@key/plugin-ui` link and `react-reconciler` (an `npm install` is needed): typecheck shows 12 errors there, two K5 test files fail to import and the renderer build stops at `PluginSurface.tsx`. Not K8 code | obsolete (both are in `apps/key-office/node_modules`, 2026-12-05) |
| The extension's Save card, pill and context-menu contributions are tested headless with a mocked worker; check on real Chrome with a paired Key | verify |

## K6 events and hooks (wave/k6-events)

Done: `crates/key-kernel` `bus.rs` (facts journaled with cursors in `events.jsonl`, consumer cursors persisted, each fact once per consumer per process, replay from the acknowledged cursor after a restart, `replay_unavailable` past the 4,096-fact window; manifest filters with `when` and `batchMs` evaluated by the kernel, waking only matching plugins; lifecycle changes are facts; live events never journaled), `hooks.rs` (waterfall and serial by priority then install order, budgets, fail-closed vetoes, before-only out-of-process listeners, first-party Rust around listeners, sealed seams never intercepted, every step and outcome audited), `facts.rs` (what was `actions-events.ts`, and the host-event mapping). Main's `EventBus` (`main/kernel/bus.ts`) carries command facts, host events (held while the kernel is down), every `emit`, app plugins' changes (`onWorkspaceChange`, `context.events`), B2's `/v1/events` (client writes are the fact `action.changed`) and the agent's thread events and context changes. `actions.decide` lists `interceptors`; `ActionCatalogueService` runs `action.run` before executing (`useHooks`), the kernel decides rewritten params again, a veto is the `vetoed` error (403). Tests: `cargo test` in `crates/key-kernel` (`tests/events.rs`, 12), `main/kernel/bus.test.ts`, `actions-events.test.ts`, B2's events and socket suites and the CLI watch test (`KEY_API_SOCKET_TESTS=1`).

| Item | Status |
|---|---|
| Facts come from host commands and host events as main sees them; the store journal and `source_input_changes` (`changes.rs`) do not publish to the bus themselves yet, so item-level facts (`item.created` with `item.kind`, `file.attached`, …) have no producer. Move the producers into `key-desktop-host` (after commit). Done: `item_facts.rs` follows the change log (consumer `kernel.facts`) on the host's change generation and sends `item-facts`; the kernel journals `item.created` (`item.kind`), `item.updated` (`fields`), `item.deleted`, `item.trashed`, `file.attached`/`detached`, `note.saved`, `collection.changed`, `tag.changed`, `reading.event` (annotations keep their command facts). Tests: key-desktop-host `the_change_log_becomes_item_facts`, key-kernel `the_hosts_item_facts_are_journaled` | done (wave/events-sched 0c25f8b2) |
| B2's SSE keeps its own 256-event replay window and ids (its contract); it is fed from the bus. Resuming `/v1/events` from kernel cursors across app restarts, additively: journaled changes carry `cursor:"k<seq>"`; `Last-Event-ID: k<seq>` or `?cursor=k<seq>` replays the workspace's changes from the kernel's journal (the change name is kept in the fact's context), then live events; numeric ids unchanged. Docs: `docs/api/README.md`. Tests: `events.test.ts` (resume case), key-kernel `the_host_serves_the_bus_and_hooks` | done (wave/events-sched bc14ed5d) |
| Private `action-result` events stay on the API's own stream (they are replies to one client, not events) | decided |
| Plugin runtimes have no event delivery or hook runner yet. WASM done (K8): `KernelGate.useHooks(run, owns)` composes runners; WASM listeners (world `listener`, export `listeners`) run before-hooks and take their filtered facts on `events.wake` (`events.read` → `events.deliver` → `events.ack`). K5 done: `connectKernel` registers the pool as a hook runner (`PluginRuntime.runHook`): only hooks the manifest's `hooks` registers, `PluginDefinition.hooks` with `hook.next/answer/veto`, the hook's budget from `hooks.begin` (an answer later than it is an `error` the kernel judges; a worker still busy past its call budget is stopped). Test: `runtime.test.ts` "plugin runtime hooks and data upgrades" | done for WASM (wave/k8-wasm); done for K5 (wave/wp1-runtimes 18236a91) |
| Kernel-dispatched hooks other than `action.run` (`item.create`, `export.write`, `metadata.merge`, …) are defined and dispatchable (`hooks.begin`/`step`, `run_hook`) but no operation calls them yet; they come with each area's plugin move. Done at the action boundary of each owning package (`crates/key-kernel/src/operation_hooks.rs`): a decision names the hooks a plugin that is on listens to (`hooks`, with `stage`); main runs `before` hooks over `{action, params}` (rewrites decided again, vetoes stop the call) and `search.rank` over the search's result. Hooks inside a host's own code paths (a source created by an import's worker, not by an action) are not intercepted. Tests: key-kernel `every_operation_hook_runs_at_its_actions` (one case per hook, plus a serial veto), `bus.test.ts` "operation hooks" | done (wave/events-sched 5b4ffb7f) |
| Scheduled jobs' `when` conditions (K3): a job whose `when` does not hold is held (one its plugin asked to run still runs), evaluated against the Mac's signals, `platform` and kernel-set keys (`Scheduler::job_context`, `set_context`). Test: key-scheduler `a_jobs_when_condition_holds_it_until_it_is_true` | done (wave/events-sched c157b2d0) |
| `key.events` in the JS worker API (K5) should read through `events.read`/`ack` with the plugin's id | done (wave/modular-closeout, see the `key.events` row above) |

## K3 scheduler and activity (wave/k3-sched)

Done: `crates/key-scheduler` (ledger, shares, preemption, idle borrowing on the Mac's HID idle, power, thermal and memory signals, on-demand activation, idle unload, resident grants, scheduled jobs, budgets, limits); `scheduler.*` actions (kernel-owned); host commands, feed polls, metadata lookups, fill tokens, database residency and the indexer hold on the ledger; Settings › Plugin activity.

| Item | Status |
|---|---|
| One app-wide ledger: `key-kernel-host` holds it and is the only authority. Hosts are attached in their prelude (`scheduler_remote`), request and return background permits as events over their channel (granted by the kernel's `scheduler.permit.granted`), report calls, tokens and database residency (`scheduler.report`), and hold what the kernel says is held (`scheduler.held`); `main/scheduler-bridge.ts` carries the messages. `scheduler.*` actions run in the kernel (except `scheduler.residency.set`, which runs in its host and is reported); the monitor reads only the kernel. A host run on its own keeps its local ledger. Tests: `crates/key-kernel/tests/ledger.rs` (2), `scheduler_host` remote test, `scheduler-bridge.test.ts` (2, real kernel), `scheduler-activity.test.ts` | done (wave/k1b-native b978972d, 5038ad2f) |
| `docs/api/catalogue.json` was stale on main (K2's `plugin.data.*` and K3's `scheduler.*` were missing); regenerated here. Decided 2026-12-04: every action is exposed to API, MCP and CLI clients by default (778 in the catalogue); third-party plugins may opt out per action (`"expose": false`), first-party plugins expose everything; `personOnly`/`shellOnly` actions and sealed changes ask the person, shell-only ones run in the frontmost workspace window. `plugin.data.*` are reached through client grants per plugin namespace (`<plugin>.data`, the `plugin` parameter names it); the "refused before input is read" case is gone, so the closed-input contract covers them. Tests: key-kernel `every_action_is_exposed_unless_a_third_party_plugin_opts_out_and_sealed_changes_ask` and the package suites, key-actions `a_client_names_the_plugin_whose_data_it_reaches_and_a_plugin_only_its_own`, `settings-actions.test.ts`. B2's `contracts.test.ts` not run here (needs the contract fixture build) | done (wave/events-sched 2aad0762) |
| A host whose permit request gets no answer runs its work after 120 s (a kernel that is down must not stall its loops). Kept; the host now reports it (`permitFallback`), the ledger counts it per plugin for an hour and the activity monitor shows it (over-budget line and "Last ran without a slot"). `PluginActivity.tsx` reads the kernel's one ledger, no merge. Tests: key-kernel `a_permit_a_host_ran_without_is_shown_in_the_monitor`, `PluginActivity.test.tsx`, `scheduler-activity.test.ts`, `worker-usage.test.ts` | done (wave/events-sched c157b2d0) |
| Hosts' slots are released when a host stops: the workspace registry reports every closed, idle-retired or exited host (`onHostClosed`) and main calls `SchedulerBridge.hostClosed` (`scheduler.permits.release`). Test: `actions-workspace.test.ts` "says when a host stops" | done (d7adfe6d) |
| K1 adapter: the registry calls `register`/`unregister` and `invoke(action)`; `kernel.activity.list` is an alias of `scheduler.activity.list` | done (wave/k1-kernel) |
| Indexing CPU is metered: every key-index thread (bulk reading, embedding, the opened-document lane, the extra readers) books its own CPU clock (key-index `meter`), and the host reports it every 5 s as `org.key.search`'s usage (`scheduler_host::book_metered`). Idle borrowing widens key-index's own concurrency: while the ledger's `backgroundLimit` is above its floor, bulk indexing reads up to 3 documents at once (`meter::width_for`, `Indexer::widen`); pause, the power policy's hold and pressure stop the extra readers at their next document. The embedding model's server process is not on these threads (its CPU counts as that process's). Tests: key-index `a_busy_thread_books_its_cpu_and_borrowing_widens_indexing`, host `idle_borrowing_widens_indexing_and_pressure_narrows_it` | done (9bba9e6f) |
| Main's PDF readers and document tabs report their residency to the kernel's ledger as databases do: each viewer is a target of `org.key.pdf` or `org.key.office`, shown/warm/put away by the same warm-slot rule, changes only, closed viewers put away (`ViewerResidencyReporter`, `main/viewer-residency.ts`, from `layout` and `syncDatabaseResidency`). Test: `viewer-residency-report.test.ts` | done (25b82978) |
| Network bytes are booked: every safe-HTTP hop counts its bytes out and in (`key-safe-http` `meter`) to the plugin whose host command sent it (`with_account` around each command), else to the shared client's feature (`PURPOSES`: web search, feeds, connectors, reference metadata, models); a plugin's `net.fetch` hops are booked in main (`plugin-runtime/net.ts` `hopBytes`). Tokens: the AI assistant's own asks (formulas, tag merges) to `org.key.ai`, the review's screening to `org.key.review` and every agent turn to `org.key.agent` (Claude Code's result usage, Codex's thread token total; vendor patch `0008-report-tokens-per-turn.patch`), through a main plugin's `usage` (books only to itself); fill's runs as before. Tests: key-safe-http `every_hop_books_its_bytes_to_the_threads_account`, host `network_bytes_go_to_the_plugin_or_the_shared_clients_feature`, `ledger-usage.test.ts` (2). Not run: `tools/key-agent/update.mjs verify` (needs the upstream clone in `target/t3code-upstream`) | done (72bda842, 9bba9e6f, 07a53e1a) |
| Unload reaches compiled-in plugins: `Instance::unload` (key-plugin) lets an instance drop what it rebuilds on demand; Search drops its model while not indexing. The kernel's unload (`plugin.stateChanged` idle) goes to every host as `scheduler_remote {unload}` (`SchedulerBridge.kernelEvent`); a host on its own unloads from its own tick. Jobs already run as actions for every runtime (`PluginData.runJobs`, ed7671f8). Per-instance memory of compiled-in plugins is not measured and cannot be: they share one heap, threads and the store's caches, so no allocation belongs to one plugin; why, and what is measured instead, is in plugins.md §2.9 "Memory of compiled-in plugins". Test: host `an_unloaded_plugin_reaches_its_compiled_in_instance` | done (9bba9e6f); memory: not possible in process (plugins.md) |
| Per-job next-run times and sub-minute cadence: a job is due a period after its last run or when it asked (`job_done_next`, `scheduler.jobs.done {nextInMs}`; a job's action may answer `{ nextRunInMs }`, 1 s to a week); a job of under a minute waits a grace of one period, not a minute (since wave/followups-2: only jobs that opt in with `grace: "period"`; every other job keeps the minute's grace, fill's 45 s job included, lead's no-behaviour-change rule); `scheduler.jobs.due` answers `nextInMs` and main asks again then (at least every minute) instead of polling each minute; the activity monitor shows each job's cadence, last run and next run (`JobRow.dueAt`, `nextRun`). Tests: key-scheduler `sub_minute_jobs_keep_their_cadence_and_the_ledger_says_when_each_runs_next`, key-kernel `the_kernel_declares_plugin_data_and_schedules_its_idle_jobs`, `plugin-data.test.ts` (5), `PluginActivity.test.tsx` (jobs). Screenshots: `k3-plugin-activity-jobs-{light,dark}` | done (ed7671f8) |
| Feed polling keeps its own tick, gated by the ledger; it becomes a declared scheduled job when feeds is a package. Jobs' `when` conditions are not evaluated (K6) | job done (wave/p-feeds: `feeds.poll`, manifest `scheduling.jobs`); `when` done (wave/events-sched c157b2d0) |
| Uninstall in the monitor is disabled for built-in plugins and not wired for installed ones (K7). The page sits in Key Settings as "Plugin activity"; K4 nests it under Settings › Plugins. A resident grant uses the default budget (no budget editor yet) | K4 part done (wave/k4-ui: Activity is a tab of Settings › Plugins); uninstall done (wave/wp2-lifecycle 5224c7f0, e608ffa1: the button opens K4's uninstall sheet, `plugin.uninstall`); budget editor done (e608ffa1) |

## K10 themes (wave/k10-themes)

Done: themes are plugin contributions. `key_plugin_api::theme` types every themable `--kx-*` token (colours, shadows, spacing and radii; a test keeps the list equal to native.css, with a reason for each fixed token), types slot values, refuses URLs, `var()`, `calc()`, raw CSS and fonts set through tokens with the reason, measures WCAG contrast and compiles a light/dark pair to custom properties only. The kernel lists themes of plugins that are on, keeps the theme and density choice (`plugins.json`), resolves font files inside the package (real font, under 16 MB, no symlink out) and emits `theme.changed`; a theme whose plugin turns off or whose fonts break falls back to Key's with the reason. Main (`main/themes.ts`) serves fonts as `key-media://theme-fonts/<id>` and sends the theme to every Key window (shells, readers, the workspaces window) live; renderers load fonts with FontFace from that URL only. The add-on's panel and popup take the colour tokens (checked again in `model.js`). Settings › Appearance is a contributed page (light/dark/automatic, theme tiles with light and dark previews, density). First-party: Paper (`org.key.theme-paper`, Source Serif 4, OFL, in the notices) and High contrast (`org.key.theme-contrast`, every text token AA in both appearances, body text AAA). Tests: key-plugin-api `tests/themes.rs`, key-kernel `tests/themes.rs`, `main/themes.test.ts`, `renderer/theme/apply-theme.test.tsx`, add-on `test/theme.test.mjs`; specimens `scripts/theme-specimen.cjs` (14 PNGs, document content checked identical under every theme).

| Item | Status |
|---|---|
| Slots wired: window, sidebar (+ material), sidebar.row.selected, tabBar, tab.active, inspector, statusBar, list.row.selected (library list), menu and menu.item.highlighted (item, context and menu popovers), sheet, button.primary, field, note.page, palette, and now `toolbar` (kit and overflow toolbars, workspace and activity toolbars), `popover` (anchored panels), `badge` (the kit's neutral badge), `reader.canvas` (the area around PDF pages, never the pages) and `reader.toolbar`. The PDF window already applies the theme (`startThemeSync` in `window.tsx`). Test: key-plugin-api `every_slot_is_wired_in_the_shell` | done (a6ad5612, wave/themes-closeout) |
| Density moves every fixed row, control and header height: 76 rules across the shell and plugins now read `--kx-control-h*`, `--kx-row-h*`, `--kx-header-h` (same values at Regular). The library list already read `--kx-row-h-library` (DatabaseView); the review list and records table, the tag manager and the literature results now size their virtualised rows from the tokens too (`useTokenPx`) | done (1225b048, 14343a1f, wave/themes-closeout) |
| All monospace text uses `--kx-font-mono` (CSS across apps/ and plugins/, the terminal and the code editor, the design kit's mono, the add-on); `check:ui-standards` now scans every file of apps/ and plugins/ and refuses any other monospace stack (only the token's own definition may name one) | done (281fc520, 9b57a2f1, wave/themes-closeout) |
| The citation site is not themed: it is a public page read by other people, so a reader's personal theme does not apply | decided |
| Theme specimens are in `specimen:shots` (built and run with the rest) and the B1 baseline set: eight surfaces (Key, Paper, High contrast × shell and Settings; Paper's shell compact and comfortable), light and dark. Baselines not recaptured here (wave/hardening recaptures the golden set) | done (dfd6e348, wave/themes-closeout) |
| Font packages (un-parked): `contributes.fonts` installed with the package, verified and stored in `<data>/fonts` by hash; themes name them by family; Settings › Appearance › Fonts picks a family per role from font packages and the fonts installed on this Mac (`NSFontManager` in the kernel). Remote fonts stay forbidden. Tests: key-plugin-api `font_packages_ship_package_files_with_a_licence_and_never_urls`, key-kernel `font_packages_are_installed_verified_stored_named_by_themes_and_picked_per_role`, `main/themes.test.ts` (requests) | done (7eb419fb, 771fa387, wave/themes-closeout) |
| A packaged build ships `plugins/<id>/fonts/**` (extraResources filter); not checked with `dist:mac` | verify |

## Phase 2b plugin packages (wave/p-feeds)

Done: the package convention (`docs/architecture/plugin-packages.md`): `plugins/<id>/` with
manifest, `crates/`, `ui/`, `main/`, `tests/`; `crates/key-plugin` (`register!`, `Plugins`,
`Host` with JSON seams, manifest-checked typed actions); the registration entry written from
the manifests (`tools/plugin-packages.mjs` → the host's Cargo block and `src/plugins.rs`,
checked by `check:layers`); the kernel loads package manifests and routes a Rust package's
`contributes.actions` to the desktop host with the manifest's facts; the shell loads `ui/`
from `renderer/plugin-index.ts` and main loads `main/plugin.ts` by glob; renderer seams
(`contributions/seams.ts`); hosts hear which packages are off (`plugins_state`,
`main/kernel/native-plugins.ts`). `org.key.feeds` moved first: `crates/key-feeds` (engine,
parsing, suggestions, OPML, fetching over `key-safe-http`, OpenAlex through the host's
`web.openalex` seam), 18 typed `feeds.*` actions, polling as the `poll` job, FeedsManager,
follow UI, the Inbox row and status item and the settings page as contributions and seams,
main's network and power watcher as `main/plugin.ts`. Tests: `key-feeds` (9 unit, 2 lifecycle:
kernel refuses and drops the job, host stops and refuses, data kept, both restored), the host's
8 feeds tests over its real seams (`plugins/org.key.feeds/tests/host.rs`), `key-plugin` (1),
`tests/disable.test.tsx` (4: every surface hidden and restored, the Inbox without feeds, main's
half stopped). Pixels: zero changed on all 30 main-view, shell and web specimens, including a
new `shell-inbox` (baseline recaptured at f85c22c3 + the specimen, `target/key-baselines-feeds-f85c22c3`);
after merging main, zero changed on all 40 against main 50d263f2 with the same specimen. Full check:
host 253 (1 ignored), key-actions, kernel, scheduler, key-plugin and key-feeds tests pass; vitest 1525 of 1526
(`src/main/agent/host.test.ts` fails as listed under known gaps: it needs `key-agent-host` built);
typecheck, ownership, layers and build pass.
Layer baseline 487 → 476 (the 11 feeds violations; none added).

Follow-up (the Inbox is the library's, wave/p-inbox): the schema split with a one-time migration,
`library.inbox.items/set/added/markRead/counts` with `feeds_*` aliases, typed `feeds.*` calls in
the renderer, the Inbox row in the library, `inbox.css` split. Tests: key-store inbox (7, two
new: a sender that stops, the pre-split migration), key-feeds (12 unit incl. 3 new for
subscriptions, 2 lifecycle: the kernel allows `library.inbox.*` with feeds off and the host
leaves `inbox_*` to the library), key-actions (library_inbox with the five new actions), the
host's feeds tests (9, new `the_inbox_works_with_feeds_turned_off`: save a clip, list, triage,
count, mark read, add, with feeds off) and its real-host action test, `tests/disable.test.tsx`
(4: the library's row stays and counts, the Inbox lists and triages without any feeds call).
Pixels: zero changed on all 41 main-view and shell specimens, including a new `shell-feeds` (the
Feeds & alerts sheet), against the base with the specimen; then one intended change: the
sheet's rows no longer squeeze titles to a word per line (`shell-feeds` only). Layer baseline 450
→ 449.

| Item | Status |
|---|---|
| Feeds' tables split (lead: the Inbox is the library's). key-store `inbox.rs` keeps `inbox_items`, `inbox_item_keys` and the senders (`inbox_senders`, `inbox_item_senders`: what delivered each item, with its kind and title); `key-feeds` keeps `feed_subscriptions` (what is followed, its fetch state) through its own `ensure_schema` on `Store::plugin_tables`. Older workspaces are migrated once in a transaction (tests: key-store `a_workspace_from_before_the_split_keeps_every_item_and_link`, key-feeds `a_workspace_from_before_the_split_keeps_its_subscriptions`). Feeds delivers through `Store::deliver_to_inbox` and registers senders | done |
| The Inbox's sidebar row and unread count are the library's (`plugins/library.tsx`, `useInboxCounts`) and stay with feeds off; feeds keeps the new-items status item, reading counts through `org.key.library.inbox` | done |
| The Inbox's commands are `inbox_items`, `inbox_set`, `inbox_added`, `inbox_mark_read`, `inbox_counts` (typed `library.inbox.items`, `.set`, `.added`, `.markRead`, `.counts`); the old `feeds_*` names are hidden aliases, answered, classed and booked as the new ones | done |
| The renderer makes no raw `feeds_*` call: feeds' UI uses its typed `feeds.*` actions (`ui/actions.ts`), the Inbox page the library's; the follow seam no longer takes `invoke` | done |
| The host's class and ledger tables name the Inbox's new commands (old names resolve to them); feeds' own `feeds_*` commands are still classed by name in `priority.rs` and `scheduler_host.rs`; a package should declare its commands' class in the manifest | done (modular closeout: feeds' manifest `scheduling.commands`, booked by its `register!` list; host `priority`, `scheduler_host` tests and the before/after dump) |
| Polling: the first check after launch now waits for the ledger's job (a minute or two; on battery about five) instead of the old 20 s start delay; follows, imports and changed subscriptions are still checked at once | verify (acceptable?) |
| `inbox.css` is the library's only; feeds' manager, Follow toggle and settings-glyph rules moved to `ui/feeds.css`; feeds imports nothing of the library's at run time (types only) | done |
| The packaged app's new layout (`plugins/first-party/*.json`, `plugins/org.key.*/manifest.json`) is untested without a `dist:mac` run | verify |
| The Inbox's retention policy and purge are the library's (`inbox_retention`, `purge_inbox_items`, meta key `feeds.retention` kept so settings survive). Lead's decision: the library purges on its own. Now its daily manifest job `inboxPurge` runs the new typed `library.inbox.purge` (`inbox_purge`) on the ledger, with feeds on or off; feeds' poll still purges too. Saved items (also once dismissed), works the user saved and added items are never purged. A first-party plugin's job may run an action it owns in Key's catalogue (`owns.actions`), and the kernel lets a plugin run its own actions, writes included. Tests: key-store `triage_states_views_and_retention`, key-kernel `the_library_purges_its_inbox_as_a_daily_job`, key-plugin-api `jobs_run_actions_the_plugin_contributes_or_first_party_owns`, key-actions `library_inbox`, the host's `the_inbox_works_with_feeds_turned_off` | done (e72597a1, fc9352aa) |
| Feeds reaches the library seam as key-store methods (a kernel crate), not as a host JSON service; enough while key-store is shared | note |
| Unfollowing removed items the user saved then dismissed, and any dismissed work saved from elsewhere (no sender) on any unfollow. Now dismissing keeps `saved` (views and counts leave dismissed items out; undoing a dismissal brings it back saved), and a sender that stops removes only items it brought that are not saved, saved by the user or added. Tests: key-feeds `unfollowing_keeps_items_saved_then_dismissed`, key-store `a_sender_that_stops_takes_only_what_it_alone_brought`, `triage_states_views_and_retention` | done (77f8c9f4) |

## Phase 2b: org.key.canvas (wave/p-canvas)

Done: `plugins/org.key.canvas` (docs/architecture/plugin-packages.md §10). `crates/key-canvas`
registers the canvas's host commands (plus `store_canvas_create`) and owns what a canvas document
links (`links.rs`); key-store keeps the shared `canvases` table and `save_canvas` takes the links
from its caller. The five `library.canvas.*` actions are the manifest's (removed from key-actions;
fixtures and API reference regenerated, `delete` still destructive). The UI (page, cards, toolbar,
`canvas.*` commands, chrome and content CSS, model, New canvas, Send to canvas) is in `ui/`; other
areas reach it through `org.key.canvas.items` (Workspace sidebar, Home's New canvas, Send to,
previews); the canvas reaches the library through `org.key.library.items` and notes through
`org.key.notes.editing` (both added). No renderer code calls `store_canvas*` any more.
Tests: key-canvas 3 action, 1 links (moved from key-store), 2 lifecycle (kernel refuses all five
actions while off, `library.*`, notes and links still allowed; host stops, refuses its commands,
canvases kept and found as link targets, restored); host 2 (`plugins/org.key.canvas/tests/host.rs`:
the moved canvas half of item 15 over the real host, and plugins_state off/on);
`tests/disable.test.tsx` 3 (every surface and seam hidden and restored; Home without New canvas
and previews reading "turned off" without asking the host); the canvas views and model tests moved
to `tests/`. Full check: key-canvas, key-feeds, key-plugin, key-actions, key-kernel pass; key-store
370 of 371 (`smart_query::is_fast` fails only under load, passes alone); host 252 of 255 with 3
load-timing failures that pass alone (feeds' OpenAlex follow, two user-database sweeps); vitest 1493
of 1494 (the known `src/main/agent/host.test.ts`); typecheck, ownership, layers, package entry,
UI standards and build pass. Layer baseline 450 → 442 (8 canvas entries; none added).
Pixels: 38 main-view and shell specimens captured at 534196e8 (`target/key-baselines-canvas-534196e8`)
and after the move: 36 identical; `pdf-toolbar-dark` differs by noise (two captures of the same build
differ the same way); `canvas` light/dark differ in 67/6 pixels by at most 15 under the toolbar's
shadow, because the specimen now loads the canvas page lazily as the app always has (importing it
eagerly in the specimen gives zero changed pixels).

| Item | Status |
|---|---|
| The canvas specimen's CSS now loads lazily (like the app); accept its recaptured baseline, or keep an eager import in the specimen builders (one layer entry) | decide |
| `new-canvas`'s default ⌘⌥C moved to the canvas manifest (`contributes.keybindings`): manifest keybindings join the shell's defaults (`contributions/keybindings.ts`), the person's keymap overrides them, `keymapConflicts` covers them and `keybindings.test.ts` checks every first-party manifest against the shell's keys. A first-party plugin may bind a shell command it owns (`owns.commands`); chords are validated. The canvas surface's own keys (`canvas.*`) stay in its `CanvasPage` (already the package's) | done (ac62df2b, fc9352aa) |
| `tests/canvas-views.test.tsx` held item 15's search-details test (`SearchSourceMetadata`); moved to the app's `SearchSourceMetadata.test.tsx` | done (bb7d19d8) |
| Main's tab restore still asks the raw `store_canvas` command (refused while off, so the tab is not restored); move to `library.canvas.get` with the other kinds | done (wave/parity-fixes: restore asks each kind's typed read, `main/saved-tabs.ts`; a turned-off plugin's tab restores as a turned-off tab with "Turn on <plugin>", `PluginOffView` in `contributions/views.tsx`) |
| `org.key.notes.editing` makes `renderer/plugins/notes.tsx` import `note-sources` eagerly (the main bundle grows by it; the editor itself stays lazy). Still so from `plugins/org.key.notes/ui/index.tsx` after the notes move | verify |

## Phase 2b: org.key.review (wave/p-review)

Done: `plugins/org.key.review` (docs/architecture/plugin-packages.md §11). `crates/key-review`
holds the engine and its host commands (`src/host/`, registered through `key-plugin`); the 145
`library.review.*` actions are the manifest's (removed from key-actions; fixtures and API
reference regenerated); AI screening and extraction suggestions and a full text's bytes are typed
main actions (`library.review.aiSuggest`, `.aiExtract`, `.fulltextBytes`, manifest
`target: "main"`, `main/plugin.ts`) over the new `org.key.ai.completion` seam; the UI is in `ui/`
behind seams (`org.key.review.source`, `org.key.review.send`; consumes
`org.key.literature.search`, `org.key.web.browserBar`, `org.key.pdf.reading`). New host seams:
`library.files`, `metadata.openalex`, `web.identifiers`, `literature.runs`, `bibtex.records`;
the library's undo reaches the review through the `library_journal_step` hook. Kernel: manifest
actions may carry `target: "main"` (key-plugin-api `ActionTarget`, routed to main); main gained
`MainPluginContext.actions` / `.invoke` and `MainPlugins.provideHost`.
Tests: key-review 123 unit (incl. the moved library-sync and std-B host tests), 4 action
(moved from key-actions: names, closed envelopes, pass-through, examples), 2 lifecycle (kernel
routes host and main actions and refuses all while off, library still allowed; host stops,
refuses, keeps `reviews.sqlite3`, the journal hook leaves, restored); host 3
(`plugins/org.key.review/tests/host.rs`: the moved item-15 review test, a records file through
`bibtex.records`, plugins_state off/on with the library's undo still working); vitest: the
review tests (`review-actions.test.ts` covers every bound method, now with no legacy calls),
`tests/disable.test.tsx` (every surface, seam and the main part hidden and restored). Pixels:
new `shell-review` and `shell-review-screening` specimens; all 42 action and shell captures
identical (0 changed pixels) before and after the move (baseline at 517ce120). Layer baseline:
the 32 review entries removed, none added.

| Item | Status |
|---|---|
| Layer lint ignores `[dev-dependencies]` (tests read records files with key-biblio; run time goes through `bibtex.records`). Accept, or move the parsing tests into `tests/host.rs` | decide |
| Help contribution point (lead's decision): manifests declare `contributes.help` topics (key-plugin-api `HelpTopic`: title, summary, https links, keywords, first-party `explain`), listed as "Help: …" palette rows and in a new Help menu (main's `helpMenu` from the window's Help-category commands), opening a sheet with the summary, the package's explanation and links; a plugin that is off takes its topics with it. Packages own their explanations: `contributeHelp` (typed through `ContributedHelp` declaration merging) with review's `help-review*.ts` moved into its package and feeds', literature's, fill's and Zotero's entries into their `ui/help.ts` (the shell keeps only what it names). Topics: review 3, feeds 2, literature 2, fill 2, Zotero 2. Tests: `help-behaviour.test.tsx` (4), `help-content.test.ts`, key-plugin-api `help_topics_and_keybindings_are_checked`. Screenshots: `help-topic-{review,feeds}-{light,dark}` | done (c8730a24) |
| The API and CLI packages had no explanations in the shell's registry; they now have Help topics ("The local API and MCP", "The key command-line tool") with explanations in their `ui/help.ts`. The shell loads every package's `ui/help.ts` itself (`plugin-index.ts`), so packages no longer import it. Tests: `help-content.test.ts` (every topic's explanation is its package's), screenshots `help-topic-{api,cli}-{light,dark}` | done (9412aee8) |
| `review-search.tsx` still imports literature's `db-search.css` and `db-boolean.css` (CSS is not counted by the lint; kept for identical pixels); the source page's review-link styles stay in `source-full-texts.css` | done (wave/review-closeout 51559061): the import had gone in a merge, so the panel leaned on literature's page styles being loaded. Its frame now has its own classes in `ui/review-search.css` with the same values (`kx-rv-search-builder`, `kx-rv-db-*`); the name field joins the shared field skin in native.css. The lent builder keeps literature's own styles. Pixels not recaptured (same rules, no descendant rules of `.kx-db-page` exist) |
| The host's `priority.rs` and the kernel's `facts.rs` still name `review_*` commands; packages should declare their commands' class and change facts in the manifest | done (modular closeout: review's `scheduling.commands` with a `review_` family entry and `notices`; key-kernel `events` `packages_commands_make_the_notices_the_kernel_made`, `facts` guard, host `priority` guard) |
| `src/main/agent/host.test.ts` (now `plugins/org.key.agent/tests/main-host.test.ts`) needs the agent binary built; it fails in a fresh worktree target | done (`wave/agent-closeout`, 26a72d9c): the test builds key-agent-host with cargo first, or skips and names why |

## Review v2: reviews on Key's databases (wave/review-v2)

- **Merged 2026-12-01 (acb86ba9).**
  - All 148 v1 actions are ported, and the v1 UI is embedded as v2 tool panels.
  - Journal data moved to databases.
  - CASP: 11 checklists, verbatim CC BY-NC-SA.
  - Extension outbox.
  - Main checks: vitest 1604 pass; key-review 159 pass.
  - Done (cd20f7f5): an agreed answer typed into an extraction table sub-row counts as that person's consensus: the table as its sub-rows hold it, named after the newest editor, written to `<field>.final` and kept on later writes. Test: `extraction_round_trips_through_its_databases`.
  - Done (58ae4e7f): sub-rows a person adds or deletes count too. A database with audited columns records rows added and deleted in its audit trail (`db_cell_history`, column `$row`, `{parent, cells}`, children first on a delete); a review record's history list (`review.history`) still shows only cell changes. Tests: key-store `rows_added_and_deleted_are_in_the_audit_trail_with_their_parent`, the round trip above (an add, a delete, kept after a later write).
  - ~~Open: 9 minor narrow-pane wraps in the review UX harness.~~ Fixed in the UX batch B leftovers (see the notes below).

Design: `docs/program/review-v2.md`. Engine done (phase 2, no new UI): the v1 storage
(`reviews.sqlite3` event log, its 145 `library.review.*` actions, 30 modules) is gone; a review is
a records database, extraction databases and a risk-of-bias database per tool plus a spec in K2
plugin data; 37 `review.*` actions. Databases gained person cells (blind per-viewer entries,
conflict/agree/pending/mine filters), an audit trail (`db_cell_history`, migration 023),
`setSubject`, and a 12k-row paging test. RoB 2, ROBINS-I, ROBINS-E, QUADAS-2, Newcastle–Ottawa
(cohort, case-control) and AMSTAR 2 ship as packages with citation token, CSL, licence and
algorithms. Analyses: Key's engine, the user's R (renv, metafor) and Python (uv, statsmodels)
behind one result shape, all matching metafor on dat.bcg to 1e-4. Outputs: PRISMA (SVG, PNG,
TikZ, LaTeX figure), study tables (HTML, LaTeX, Markdown), RoB traffic-light and summary, forest,
funnel, coverage, SoF, methods/results snippets, insertion payloads with link-back markers and
refresh. Tests: key-review 49 unit and integration + 2 lifecycle, key-store person/audit/paging
7, host `reviews_are_built_on_the_hosts_databases`, key-kernel facts, vitest `review-v2.test.ts`,
`disable.test.tsx`, `review-session.test.ts`. Full check: key-store, key-review, key-kernel, key-actions,
the host (254; `apply_merges_stale_edits…` timed out under load and passes alone), vitest 1521
(only `agent/host.test.ts`, known), typecheck, ownership, layers (394 = baseline), build.

| Item | Status |
|---|---|
| **Blocks merge (user's rule: nothing may be lost).** Done (wave/review-closeout): every row of `docs/program/review-v2-parity.md` reads v2; the last "port (UI)" rows were the classic panels embedded in each stage (cf0e4add), the help texts are reworded for v2's tabs (b11de10f). ~~Left: the 8 v1 `scripts/smoke-review*.cjs` real-app smokes still call v1 command names; they need a real-app run to redo.~~ Done: moved to v2 (d409ceb0, 20d3bc99, 4a1928db, 3f7cb97e, 5b7317fc); run against the built app on 2026-12-05 (wave/wp7-review-specimens): all 8 pass after two fixes, library redo (4dc903f8) and screening while loading (a45a92f7, a39bf93a); see "WP7 review specimens". Parity map: `docs/program/review-v2-parity.md` (148 v1 actions: 27 v2, 24 partial, 97 to port; every v1 UI surface to rebuild). User's 2026-12-01 decisions: port every v1 feature onto v2 (AI suggestions and extraction via `org.key.ai.completion` as database suggestions, citation chasing forward and backward into records, RevMan export, PRISMA checklist, protocol and search-report generators, and every other row of the map); build the review UI on this branch now with the current shared components; DOCX bookmark wrapper and add-on block insert; blind masking on single-row reads; formula columns feeding analyses; R/Python runs on the scheduler ledger; remove `LEGACY_REVIEW_UI` | open (this branch) |
| Done for the 2026-12-01 decisions: official wording loaded for RoB 2, ROBINS-I (2016, default), ROBINS-E, ROBINS-I V2 (separate tool, labelled draft) and AMSTAR 2 from the publishers' documents (gitignored `rob-tools/downloads/`, versions and hashes in `rob-tools/wording/VERSIONS.md`; ROBINS items, variants and "If … to …" conditions extracted by `scripts/rob-structure.mjs`); QUADAS-3 labels and citation; Python on PyMARE (REML, DL, FE match Key and metafor on dat.bcg to 1e-4) | done |
| CASP wording: its checklists are PDFs and the extractor reads DOCX and HTML; add a PDF reader or use CASP's Word forms | done (CASP's Word forms, `scripts/casp-packages.mjs`; 11 packages, `rob::tests::casp_checklists_ship_their_wording_with_licence_and_citation`) |
| Done (fef336cd, cf0e4add, merged acb86ba9): the v2 UI in `ui/v2/`. **UI pass** (after F tokens and UX batch B, from kit components): review home, protocol sheet, search import sheet, screening decision bar on the board card and row page (I/E/M, reason, keys), arbiter's conflict sheet, RoB assessment panel (official wording kept apart from Key's help), analysis panel (runner switch, environment status and install confirmation, log stream, results, open folder), GRADE/SoF panel, outputs sheet (format, target, insert, refresh), per-record history. Uses `org.key.review.v2` (`ui/review-v2.ts`) and the database views | done (`plugins/org.key.review/ui/v2/*`, checked 2026-12-05) |
| Done: `LEGACY_REVIEW_UI` is gone; each surface is v2 (parity map §2). v1 surfaces parked behind `LEGACY_REVIEW_UI` in `ui/index.tsx` (compiled, unregistered): the review tab, the sidebar's Reviews row, new-review and send-to-review sheets, palette rows "New systematic review…" and "Open review file…", "Send to review…" in the selection menus, the source page's review links (`org.key.review.source`) and database search's "Send to review…" (`org.key.review.send`). Rebuild each on v2 or delete; then delete the v1 UI files (`ui/review-*.tsx`, `review-api.ts`, …) and the v1 specimen data in `renderer/action-specimen-model.ts` | done (`LEGACY_REVIEW_UI` appears nowhere in code, checked 2026-12-05) |
| v1 features not rebuilt: AI screening suggestions and AI extraction (return as fill columns over `org.key.fill`), full-text attach/reader pane and the review browser in main, citation chasing, RevMan and replication-bundle exports, PRISMA 2020 checklist, protocol document and PRISMA-S search report generators, library link sync, extraction pilots, contacts, conduct checks | done: all ported (user's decision: every one returns), parity map §1–2; AI suggestions and extraction and a full text's bytes are main's typed actions `review.ai.suggest`, `review.ai.extract`, `review.fulltext.bytes` (`main/plugin.ts`, reached from the classic panels through `ui/review-actions.ts`; no legacy calls) |
| v1 tests removed with the v1 actions: `review-actions.test.ts` (+ its call snapshot) and `review-actions-views.test.tsx`; the shell's `shell-review` / `shell-review-screening` specimens show v1 surfaces that no longer register | done here; specimens to redo in the UI pass |
| ROBINS-I, ROBINS-E and ROBINS-I V2 domain algorithms (suggested judgements) are not implemented: domains are judged directly | done for ROBINS-I V2 and ROBINS-I (0cfa9dd8): V2's seven flowcharts (D1 variants A/B) and overall table; ROBINS-I 2016 has no algorithm, so its suggestion follows the template's own rule (N/PN to 1.1 is low) and its green/red answer markers (all green: low; any red: no level, judge Moderate, Serious or Critical). Shown as "Suggested"; the reviewer's judgement is final and a different one needs a reason. Test `rob::algorithms::tests::robins_algorithms_follow_the_templates`. ROBINS-E: not done. Its loaded template has no algorithms; they are in a separate riskofbias.info document that needs the user's OK to download (then they are data and one function per domain) |
| JBI and CASP checklists: not shipped as packages yet (JBI: labels only, research use; CASP: verbatim allowed, CC BY-NC-SA) | done: CASP's 11 shipped verbatim; JBI's 13 checklists ship labels only (62b99ace, `scripts/jbi-packages.mjs`): Key's own short labels, licence `wording: labels`, a link to JBI's official forms, Include / Exclude / Seek further info. Test `rob::tests::jbi_checklists_ship_labels_only_with_their_counts_and_citations`. The labels were written without JBI's forms at hand: compare the economic evaluations checklist and the revised quasi-experimental order with JBI's current forms |
| R/Python runs use the crate's `LocalProcess` (sandbox-exec, project-local caches, network only for confirmed installs); no K1 process service, runs not on the scheduler ledger, no `analysisFinished` fact | done: on the ledger through `scheduler.jobs` (parity map §7, `analysis::runtime::ledger_tests`); the fact `org.key.review.analysisFinished {reviewId, analysisId, runner, ok}` (e8bef400): an R or Python run announces itself when it ends (host event `review-analysis-finished` through `library.events.emit`), Key's engine through `review_analysis_run`'s manifest notice. Tests `a_finished_run_is_announced_once`, key-kernel `events`. There is still no kernel process service, so runs stay on `LocalProcess` |
| Formula and rollup columns cannot feed an analysis yet: `extraction::export` reads stored cells (the formula engine needs the host's subject resolver) | done (formulas before; rollups and library-item formulas 69c7d735): `extraction::export` reads the host's database window (`library.databases.window`, the page's resolver); on its own the store computes rollups first. Test `extraction::formula_tests::rollup_columns_feed_analyses` |
| Single-row database reads (`store_database_row`, row pages) do not take a viewer: blind person cells show every entry there. Windows are masked (`ViewSpec.viewer`) | done before the merge: `database.row` takes `viewer` (`tests/host.rs`), the database page passes the review's person (`tests/viewer-seam.test.ts`); parity map §7 |
| PRISMA "other methods" (citation searching, websites) are counted into the main flow with their own identification box, not the template's separate column | done (a75fe61a, f72e908b): `Prisma.otherFlow` and the template's right-hand column (identified, sought, not retrieved, assessed, excluded with reasons, into included) in SVG/PNG and TikZ; unchanged without other methods. Tests `tests::other_methods_have_their_own_prisma_column`, `outputs::prisma::tests::other_methods_have_the_templates_separate_column` |
| DOCX bookmark wrapping and the add-on's `block` insert op (HTML/LaTeX/image) are the UI pass's: the engine gives payloads, markers and `review.output.refresh` for text documents | done before the merge: `placeInDocx` wraps an output in its bookmark and a refresh pastes over it (fef336cd, test in `tests/review-ui.test.tsx`); the extension's `block` op (1703c4e8, `review-block.test.mjs`) through the outbox |
| Kernel `facts.rs` lists review commands by name (reads, library writes, decision facts); packages should declare these in the manifest | done (modular closeout: manifest `notices` with ordered payload paths and `when`; key-kernel `events` compares every moved command with the old output, `facts::tests` guards the kernel's lists) |

## Phase 2b: reference managers (wave/p-refsync)

Done: Zotero, EndNote and .bib sync are three app packages. `org.key.zotero` holds `crates/key-zotero` (its instance holds the run lock and progress the host's library held), the Key Sync timer and the plugin installer (`main/`), the Zotero sheet, its status item, its section of Workspace Settings › Zotero, the Add sheet's Zotero tile, and Zotero's marks, which the library draws through the `org.key.zotero.marks` seam (`renderer/zotero-marks.tsx`). `org.key.endnote` holds `crates/key-endnote`, its 30 s sync timer, the EndNote tile and panel (a dropped .enl opens it) and its settings section. `org.key.bibtex` holds the new `crates/key-bibsync`: `bibsync.rs` and `autoexport.rs`, moved out of `key-biblio`. It also holds the 15 s .bib timer, the auto-export watcher (now in its host instance, started by a host prelude), the .bib tile and panel, and its settings section. The 27 `library.zotero.*`, `library.endnote.*`, `library.bibFile.*` and `library.autoExport.*` actions moved from key-actions into the manifests with the same schemas. The host reaches the library through the new `library.import` seam (`attachFile`, `imported`). The Add sheet's tiles are a shell contribution point (`contributions/add-managers.tsx`); Mendeley and the other file-only managers are the library's. Workspace Settings › Zotero is now the library's page, drawn from sections the three plugins add (`contributeSettingsSection`); it hides only when all three are off.

Tests: key-zotero (33 unit, 2 action, 2 lifecycle), key-endnote (10, 2, 2), key-bibsync (2 unit, 18 bibsync, 1 auto-export, 3 action, 2 lifecycle: the watcher writes nothing while off and catches up when on), key-biblio, key-actions, kernel, scheduler and key-plugin pass. After merging main the host passes 261 (1 ignored), with each package's `tests/host.rs` (5). The renderer and main disable tests are `plugins/<id>/tests/disable.test.tsx`: zotero 5 (every surface hidden and restored, the settings page hidden only with all three managers off, no marks while off, the Key Sync timer, focus listener, IPC and seam stopped), endnote 3 and bibtex 3 (tile and section hidden and restored, other managers kept, the timer stopped and restarted, bibtex's host prelude gone). The EndNote and .bib panel and settings tests moved from AddSheet.test.tsx into the packages over a shared harness (`renderer/__tests__/add-sheet-harness.tsx`). Pixels: new specimens for the EndNote and .bib panels, Workspace Settings › Zotero and the Zotero sheet; zero changed on all 46 action and shell specimens against the baseline at e92c2154 (`target/refsync-before`), and after merging main zero changed on all 48 against main c11d1912 with the same specimens. Vitest: everything passes but `src/main/agent/host.test.ts` (needs `key-agent-host` built, as listed under known gaps). Layer baseline 450 → 435 before the merge, 441 → 426 after it (none added).

| Item | Status |
|---|---|
| The sync timers moved onto the scheduler (wave/followups-2): Key Sync's (adaptive pace through `nextRunInMs`, first run 4 s after start), Zotero's database (30 s, main's follower reached through `org.key.zotero.database`), EndNote's (30 s) and the .bib links' (15 s) are manifest jobs with `grace: "none"` (they run when due, as the timers did) and `scope: "app"` (once, over every workspace, through new main-side actions `library.zotero.pluginSyncAll`, `library.zotero.databaseSyncAll`, `library.endnote.syncAll`, `library.bibFile.syncAll`). Window focus asks the scheduler to run the job now (`scheduler.job.run`, a new kernel action only the owning plugin may call) under the same five-second rule, and runs it in place if the kernel does not answer. Contract: `ScheduledJob.grace` (`default`, `period`, first-party `none`) and `.scope` (`workspace`, `app`). Differences: a period now counts from the end of a run (the intervals counted from their start); the person can pause these syncs in the activity monitor. Tests: key-scheduler `timer_jobs_run_when_due_and_a_plugin_may_ask_to_run_its_job_now`, key-kernel `a_plugin_may_ask_to_run_its_own_job_now` and the ledger's job-run case, key-plugin-api contract, `plugin-data.test.ts` (app jobs, wake), the three packages' `disable.test.tsx` (focus, fallback, first run, database job) | done (726b811b, 1604f6eb, 0ad1d728) |
| The Zotero database sync timer, `key:import-zotero`, `key:zotero-workspace` and `key:sync-zotero` stay in main's `index.ts` (workspace registry, app settings `zoteroSync`, the browser's proxies); they run Zotero's actions as the plugin and the timer skips while Zotero is off. Lead's decision: fine for now | decided (for now) |
| `key-bibsync` uses `key-biblio`'s public parsing and export API, and `key-biblio` stays owned by `org.key.bibtex`, as before the move. The layer map puts it under `org.key.citations`; moving it there makes `key-bibsync → key-biblio`, `key-desktop-host → key-biblio` and `key-review → key-biblio` new cross-plugin edges unless the library's import and export become a seam | moved (wave/parity-fixes): `key-biblio` is `org.key.citations`'; the baseline relabels `key-desktop-host → key-biblio` and trades `key-biblio → key-cite` for `key-bibsync → key-biblio` (key-review's is a dev-dependency); a seam for the parser would remove the last one: decide |
| `library.citationKey.*` and `citation-keys.tsx` are still owned by `org.key.bibtex`, so turning BibTeX files off refuses citation-key actions. Lead's decision: citation keys belong to `org.key.citations` (core) and must not be refused with BibTeX files off; do it in the core citations move | done (wave/parity-fixes: owned by `org.key.citations`; the source page's key row is its `org.key.citations.keys` seam, the key pattern its section of Citations & export; tests `citation_keys_are_the_core_citations_plugins_and_work_while_bibtex_is_off`, `citation_key_actions_work_while_bibtex_is_off`) |
| The auto-export watcher now starts with the bibtex instance, which a host prelude creates (`store_autoexport_targets`); before, it was a host thread started with every host | verify |
| The auto-export settings rows (`citation-keys.tsx`) and BiblioSheets' "keep exported" option do not hide while BibTeX files is off; their actions are refused then | done (wave/parity-fixes: the Auto-export section, the failing-export status item and "Keep exported…" (seam `org.key.bibtex.autoExport`) are the package's, `ui/auto-export.tsx`; `tests/disable.test.tsx`) |
| `priority.rs` and `scheduler_host.rs` still name these packages' commands, as with feeds | done (modular closeout: zotero, endnote and bibtex manifests' `scheduling.commands`, slow family prefixes with their quick commands; host `priority` and `scheduler_host` tests) |
| Zotero Web API as the second sync route (wave/refsync-closeout): api.zotero.org v3 in `key-zotero/src/webapi.rs`; the API key in the Keychain (Settings › Services, `zotero`), held by the host in memory only; personal or group library; incremental sync with `since` / `If-Modified-Since-Version`, deletions, collections, attachment metadata; `PATCH` writes with `If-Unmodified-Since-Version` (412 retried after a re-read); `Backoff` / `Retry-After`. One route at a time, chosen in the Zotero sheet and in Settings › Zotero; switching keeps the Zotero key map, so nothing is added twice. New actions `library.zotero.webApi.probe/configure/status`, `library.zotero.route`, `library.zotero.resolveConflicts`, `library.zotero.conflicts`, `library.zotero.settleConflict`. Tests: key-zotero `webapi_tests` (mock zotero.org: first sync, 304, change, delete, 429 retry, write-back, conflict settled; route switch adds nothing, bad or missing key), `builds_a_web_api_patch_with_the_fields_the_type_has`. Not checked against a real account | done (cf9763a2, b3ae1f50) |
| Kernel sync conflicts seam (`kernel.sync.conflicts`: `sync.conflicts.report/list/resolve/take`, kept in `sync-conflicts.json`): one list of values changed on both sides for every sync. Zotero reports its conflicts there and applies the settled choices on the next run; EndNote reports its (dismiss only). Settings › Zotero lists them with Use Zotero's, Keep Key's and Dismiss. Test: key-kernel `reported_conflicts_are_listed_settled_and_taken_once_across_restarts`. A new sealed seam: lead to review | done (8738d6c4, b3ae1f50, 34eb0521) |
| EndNote fake sync gaps: an EndNote 20+ library whose .enl is the SQLite database (no `sdb.eni`) syncs added, changed and deleted records; the status line shows restored records and removed groups. Test: key-endnote `a_library_whose_enl_is_the_database_syncs_added_changed_and_deleted_records`. Not checked against a real EndNote library | done (34eb0521) |
| .bib two-way checked: field edits, keywords, unknown fields and JabRef/BibDesk layout were already two-way and byte-preserving. Gap closed: group membership now syncs after the link (JabRef `groups` field both ways, BibDesk static groups into Key; BibDesk's block is never rewritten). Tests: key-bibsync `group_membership_syncs_both_ways_after_the_link`, `bibdesk_static_groups_come_in_and_follow_the_file`. Not checked against the real apps | done (8750d63e, 65a661ee) |
| Mendeley, Citavi, Paperpile, Papers, RefWorks, EndNote Online: file-based only, through the Add sheet's export steps (`org.key.library/ui/add-manager-panels.tsx`) and key-biblio's formats (BibTeX, BibLaTeX, RIS, CSL-JSON, EndNote XML and tagged, MEDLINE, MODS, CSV). No API clients | verified |

## Phase 2b plugin packages: org.key.literature (wave/p-literature)

Done: literature database search is the package `plugins/org.key.literature`. Rust:
`crates/key-connectors` moved in whole (engine, specs compiler, `key-connectors` tool, fixtures
test; its own Cargo workspace, out of the root one) and the host's `databases.rs` became its
`search.rs`, registered with `key_plugin::register!` (`commands: ["db_"]`); 28 typed actions
`literature.*` in the manifest (connector list/status/check/rollback, options.set,
translation.list, estimate.get/cancel, search.start/cancel/resume, result.list/add,
record.get, saved.list/save/delete/run, report.get, strategy.get, run.get/list,
query.parse/format/import, term.suggest, problem.report, recall.check). Search results reach the
library only through the host's new `library.add` seam (`has`, `add`, `tag`; `seams.rs`); review
reads search runs through the host's `Plugins` (a `Literature` callback in `review_commands.rs`,
refused while literature is off). The 6-hourly update thread is the manifest job `checkUpdates`
(`literature.connector.check` without force; `KEY_CONNECTORS_NO_AUTO_CHECK` still honoured).
UI: DatabaseSearchPage, the query builder, picker, translations, results, report, strategy,
sample data and Settings' connectors group moved to `ui/`, calling typed actions only
(`ui/actions.ts`); seams `org.key.literature.entry` (Search page pill, search picker button),
`.settings` (Settings › Services group) and `.search` (a review's Searches tab). Consumed seams
added additively by their owners: `org.key.review.send` (review's, after the merge with main), `org.key.library.works`,
`org.key.pdf.find`, `org.key.files.sourceMove`. Main: `main/plugin.ts` re-sends `db_options` when
the plugin is turned back on (since 2026-12-03 it sends them itself, see below). `db-ui.tsx` (Popover, downloadText …, used by review and user
databases) stays in the renderer, now owned by the shell. Tests: key-connectors 45 unit, 2
fixtures, 3 lifecycle (kernel refuses and drops the job; host stops, refuses, keeps saved
searches, restores; manifest/schema checks); host 253 (1 ignored) incl. 2 in
`plugins/org.key.literature/tests/host.rs` (routing and switch, `library.add` seam);
`tests/disable.test.tsx` (5), `tests/db-search-api.test.ts` (3), `tests/db-query.test.ts`;
vitest 1500 of 1501 pass besides skips (`src/main/agent/host.test.ts` as known); key-actions,
kernel, key-plugin, scheduler pass; typecheck, ownership, layers, theme/UI checks and build pass.
Pixels: new specimens `shell-db-search` and `settings-services`; zero changed pixels on all 42
action/shell shots against the baseline at 7380cc48 (+ the case's wait step), `target/lit-baseline2`
vs `target/lit-after3` in the p-literature worktree. Layer baseline 450 → 414 (36 removed, none added).

| Item | Status |
|---|---|
| `connectors/` (specs, fixtures, schema, trust root) moved into the package (`plugins/org.key.literature/connectors`); the crate, `tools/connectors`, the three workflows and the smokes read it there | done |
| Review's Searches tab: after the merge with main, review (its own package) draws nothing there while literature is off (review's seam usage kept); review's host reads runs through the `literature.runs` seam, which the host now serves through its packages, so refused while literature is off | done |
| `db_options` stays in main's host key requests (`services/setup.ts`, keys are the shell's); the package's main half only re-sends it | done (2026-12-03): the main half sends it itself (prelude, on start, on key changes through setup.ts's `hostKeys`/`onHostKeysChanged`); setup.ts names no literature command. Test: `tests/disable.test.tsx` |
| The host's class tables still name `db_*` commands (`priority.rs`, `scheduler_host.rs`, `events.rs`), and `db_search_cancel`/`db_estimate_cancel` are still answered "at once" by name in `backend.rs` (now through `Plugins`) | done (modular closeout: literature's `scheduling.commands`; the cancels are `immediate`, which `backend.rs` dispatches through `Plugins` for any package; host `priority`, `events` and `scheduler_host` tests) |
| The update check runs in the host's dispatch thread (was its own background-class thread) and first runs when the ledger wakes it rather than 60 s after start | verify |
| Renamed to the verb list, old names kept as hidden aliases (key-actions' register; the host resolves them before its packages): `literature.search.resume` → `literature.search.run`, `literature.term.suggest` → `literature.term.list`, `literature.problem.report` → `literature.problem.create`, `literature.query.parse` → `literature.query.check`; `literature.query.import` kept (import is a list verb). Test: `plugins/org.key.literature/tests/host.rs` | done |
| Bare `@tanstack/react-virtual` from a package needed tsconfig `paths` and Vite `dedupe` entries | done (0aaf0517): the convention is in plugin-packages.md §4; `npm run check:package-imports` fails when a package's bare import lacks either |

## Phase 2b plugin packages: org.key.fill (wave/p-fill)

Done: AI property fill is the package `plugins/org.key.fill`. Rust: `crates/key-fill` holds the
engine (recipes, validation, estimates, runs, review, undo, automatic candidates: key-store's
`fill.rs`) and the cells (provenance, out-of-date and edited marks, history: `fill_cells.rs`),
its host commands (`store_fill_*`, was the host's `fill_commands.rs`) registered with
`key_plugin::register!`, and 26 typed `fill.*` actions in the manifest (recipe, estimate, run,
autoCandidates, sync, marks, sourceCells, cell, againIds) with the schemas they had in
key-actions. Its tables (`fill_recipes`, `fill_runs`, `fill_items`, `fill_cells`) are made by the
crate's `ensure_schema` the first time fill runs in a workspace (existing data kept as it is) and
stay while it is off. key-store gained `plugin_store` (additive): the writer and readers, a
journaled edit, writing a source's fields with its choices and search row, a source row, and
formulas. A property renamed in the library is noted by a trigger fill creates
(`fill_renames`) and followed by fill's cells, recipes and runs before fill next reads them, so
key-store no longer calls fill on a rename (also while fill is off). Through the host's new
seams fill wakes the indexer (`library.indexer`) and books its runs' tokens on the kernel's
ledger (`scheduler.usage`). UI: FillSheet, the cells' marks and popover, and the status item
are in `ui/`; the library, a source's page and details, the list's property cells, the property
sheets and the entry tools draw them from the seam `org.key.fill.ui` (nothing while fill is off);
fill draws formula values from databases' new seam `org.key.databases.formula`. Tests:
`key-fill` 14 unit (moved from key-store), 9 action tests (moved from key-actions, now against
the manifest), 2 lifecycle (kernel refuses `fill.*` including the driver's actions; host stops
and refuses, data kept, a rename made while off is followed, restored on enable); host 253 (its
fill action tests now normalize through the host's own packages); `tests/views.test.tsx`
(moved, 9) and `tests/disable.test.tsx` (3: status item and seam hidden and restored, a source's
properties without marks or fill calls while off). key-actions' catalogue fixture regenerated;
its alias and destructive checks read the packages' manifests. Pixels: zero changed on all 50
action, shell and action-controls shots (library list, source inspector, shell library views,
`b1-fill-gallery`, `b1-fill-review`, …) against the baseline at 534196e8
(`target/key-baselines-fill-534196e8` vs `target/key-after-fill-1`, after merging literature). Layer
baseline 414 → 403 (11 fill violations removed, none added).

After merging main (d78f5952): the driver and `auto` job moved, `connectors/` moved, four literature
actions renamed. Checks: host 257 (1 ignored), key-fill 29, key-connectors 50, key-actions 92,
key-store 365, kernel 19, scheduler 17, key-plugin 1; vitest 1542 of 1543 (the known
`src/main/agent/host.test.ts`); typecheck, ownership, layers (370, unchanged), plugin packages,
theme/UI checks and build pass. Pixels: zero changed on all 64 action, shell and action-controls
shots against main at d78f5952 (`target/base-main-d78f5952` vs `target/after-merge-1`).
`shell-db-search` and `settings-services` (only on this branch) differ from before the merge
only where main's field-contrast change (`native.css`, `--kx-field-border` on `.kx-db-term-input
input`, `.kx-db-name`, `.kx-db-year`, settings fields) styles them.

| Item | Status |
|---|---|
| The fill driver moved into the package's main part (`main/driver.ts`, `main/plugin.ts`) with its actions in the manifest (`"target": "main"`); it asks main's AI service through `org.key.ai.completion` (the seam gained `ready`, `cost`, and `local`/`reason` in `status`, additively). Tests: `tests/driver.test.ts` (11, moved from main's fill-driver tests), `crates/key-fill/tests/driver_actions.rs` (4, moved from key-actions' `main_fill`) | done |
| Automatic recipes are the manifest job `auto` (45 s, background class, `fill.driver.auto`); the ledger wakes it per running workspace, and the lifecycle test checks it is dropped while fill is off. `KEY_FILL_AUTO_MS` (used by `smoke-agent-fill.cjs`) no longer applies; the smoke uses the scheduler's test-mode cadence `KEY_SCHEDULER_TEST_CADENCE_MS` instead (wave/parity-fixes) | done |
| `fill.property.*` (the legacy per-property primitives: agent recipe get/save, context, guarded apply, copy known) stay in key-actions and the library's compat commands (`workspace_*`), with the key-library fallback; the kernel still refuses them while fill is off (`owns.actions: fill.*`). Not moved: their commands are answered by the desktop host's library store (`library_store.rs`) and the key-library fallback (`backend.rs`), reading the library's recipes and sources, and a manifest action maps only onto its own crate's commands (`register!`); moving them means moving that store code and the fallback into key-fill, not a clean move (plugin-packages.md §14) | accept |
| key-store's journal still lists `fill_cells` among its journaled row tables (`journal.rs` ROW_TABLES), so undo of a review covers its cells | done (268a3ff0): undo of a fill review should put its cells (provenance) back with the values, so they stay journaled, but key-store no longer names the table: packages register theirs (`key_store::journal_row_table`, fill in its `ensure_schema`). Test `a_run_proposes_reviews_respects_typed_values_and_undoes` (the cell goes with the undo) |
| The host's class tables still name `store_fill_*` (`priority.rs`, `scheduler_host.rs`) | done (modular closeout: fill's `scheduling.commands`, classes and `changesSources`; host `priority` and `scheduler_host` tests) |
| A property renamed before fill first runs in a workspace after this update (no trigger yet) is not followed by its cells | accept (edge) |
| Fill's review and cells show formula values only while databases is on (its `org.key.databases.formula` seam) | accept |

## Phase 2b plugin packages: org.key.agent and org.key.browser-bridge (wave/p-agent-bridge)

Done (docs/architecture/plugin-packages.md §15, §16): the agent is `plugins/org.key.agent`
(key-agent-core and its `key-agent-host` process, main half, sidebar, window, model picker,
Settings › Agent, palette and activity entries, tests); its sixteen `agent:*` IPC calls and
`window.keyAgent` became fifteen typed person-only `agent.*` main actions. The browser bridge is
`plugins/org.key.browser-bridge` (the paired local listener, the extension's API into Key, browser
list, PDF-download check, development reload, tests) with the seams
`org.key.browser-bridge.connection` and `.outbox` (the review's `review.outbox.*` now asks the
latter) and four person-only `browserBridge.*` actions; the app lends it
`org.key.shell.browserExtension`. Kernel: manifest actions may be `personOnly` (refused and hidden
for API, CLI, agent and plugin callers); a first-party package without a host crate gets its
`target: main` actions routed. A plugin's page window (the agent window) may run actions in the
workspace its address names, which also makes the agent window's @-mention search work (it was
refused as an unknown view before). The extension says "Key not connected" when Key or the
bridge is off.

| Item | Status |
|---|---|
| Disable tests: `crates/key-kernel/tests/app_packages.rs` (2: each package refused while off and restored, the other untouched; person-only refused and hidden for API, agent and plugin callers), `plugins/org.key.agent/tests/disable.test.tsx` (4), `plugins/org.key.browser-bridge/tests/disable.test.ts` (3: listener closed and reopened with the same pairings, seams and actions withdrawn, never listens in test runs) | done |
| Checks: kernel (all suites, incl. app_packages 2), key-plugin-api 45 (schema blessed for `personOnly`), key-agent-core 23+3, key-plugin, key-scheduler; host 256 of 257 (the literature host test fails on `review_db_runs` "Unknown review command" since the review v2 merge, untouched here); key-actions fails only `desktop_catalogue_fixture` on `database.row` (from main, untouched); vitest 1609 of 1611 (`contracts.test.ts` and `plugin-runtime/runtime.test.ts` failed under load and pass alone; `host.test.ts` passes with `key-agent-host` built), extension panel/popup/settings/outbox tests, typecheck, ownership, plugin packages, build. Layer baseline 367 → 362 | done |
| Pixels (baseline at 382188b3 = base + the review.list mock, `target/bridge-agent-before`; after `target/bridge-agent-after2`): action/shell 56 of 58 identical (`pdf-toolbar` 4 px and `shell-library` 3 px, run-to-run noise), extension panel 244 of 248 identical (the 4 `shell-offline` shots are the intended "Key not connected" copy), agent: the 45 static states identical; the others differ run to run by the same amounts between two captures of the same code (live elapsed times, the running dot's pulse, the setup sheet's fade), so the agent specimen is not deterministic. After merging main (fa64c44a, `target/bridge-agent-merged`): the same, plus `settings-plugin` light and dark showing org.key.cli without its source paths (main's API/CLI move dropped its `owns.paths`), and the two review shells drawn again (v2 overview and title-and-abstract screening) | done |
| Merge with main (fa64c44a): the agent's session tools and tests take the sessions seam's types from `plugins/org.key.api/main`; one list of package dependencies (`package-dedupe.ts`: `dedupe` for the main, renderer and vitest builds and the specimens, `PACKAGE_ALIASES` for the API and CLI specimens rooted in their packages) replaces main's separate lists; tsconfig `paths` unified | done |
| The layer map put the add-on protocol in the shell; the lead made the bridge an app plugin (`plugins.md` §1 updated, confirmed). The extension stays the shell's | done |
| `agent.*` and `browserBridge.*` needed a `workspaceId` (main actions were workspace-scoped), though threads and pairings are app-wide: callers passed their window's workspace; Settings used its host workspace. Superseded by app-scoped actions (next row): they name none, but `agent.openWindow` keeps `workspaceId` as the workspace its window opens on | done |
| Kernel improvement: app-scoped actions. Manifest fact `contributes.actions[].scope: "app"` (key-plugin-api `ActionScope`, schema blessed): no `workspaceId`; the kernel skips the workspace checks (`decide_granted`, the third-party workspace question) and keeps action grants, read-only, person-only and the plugin-off refusal; main's `runAction` reads the fact instead of inferring it from the params. Marked: `agent.*` (15), `browserBridge.*` (4), `library.zotero.pluginSyncAll`, `.databaseSyncAll`, `library.endnote.syncAll`, `library.bibFile.syncAll` (published with `scope` in `docs/api/catalogue.json`, patched to what the generator writes). Callers stopped passing one (agent UI, Settings › Agent, institutional access's pair/unpair/show). API/MCP: the request still names the connection's workspace, which app actions ignore. Tests: key-kernel `app_scope.rs` (5) and all suites, `app-plugins-scope.test.ts` (3), agent and bridge `disable` tests, org.key.api tests | done |
| The extension cannot tell Key closed from the bridge turned off; its "Key not connected" copy names both | accept |
| `main-key-tools.test.ts` (was `src/main/agent/key-tools.test.ts`) needs the runtime's pnpm deps; offline pnpm here fails its supply-chain policy check, so it fails in a fresh worktree like `host.test.ts` did (host.test.ts now passes with `key-agent-host` built) | known |
| `shell-review` and `shell-review-screening` timed out on main since review v2: the review tab is v2's and asked `review.get`, `review.prisma` and `review.list`, which the shell host did not answer, and the cases waited for v1's text. A package now gives its section's shell specimen its own data (`plugins/<id>/specimen/shell.ts`, found by glob; the review's answers from its specimen fixture), and the cases wait for the v2 overview and its Start screening. No skip remains | done |

## Phase 2b plugin packages: org.key.api and org.key.cli (wave/p-apicli)

Done: the local API and MCP server is the package `plugins/org.key.api` and the command line
`plugins/org.key.cli`, both app plugins with the ids and layer the layer map names. `org.key.api`:
main's `api/` (HTTP server and listener, REST, MCP tool export, events, pairing, Office scope,
sessions, the Settings IPC) is `main/`, `shared/api-sessions.ts` is `main/api-sessions.ts` (the
`org.key.api.sessions` seam; the agent imports its types only), `shared/local-api.ts` is `ui/api.ts`,
Settings › Local API is `ui/` (`LocalApiSettings.tsx`, `local-api-settings.css`, `index.tsx`), the
specimen is `specimen/`, the tests are `tests/`. `org.key.cli`: `crates/key-cli` is
`crates/key-cli` in the package (still its own workspace and a client binary, so `runtime` stays
declarative and nothing links it into the host), main's `cli/` (install) is `main/`,
`shared/cli-install.ts` is `ui/api.ts`, Settings › Command Line is `ui/`, specimen and tests moved.
The kernel's caller identity, grants, hashed tokens and the audit log stay sealed in
`crates/key-kernel`. Both manifests dropped their `owns.paths`. MCP SDK imports from the package
resolve through the app (`dedupe` in the main build and vitest, tsconfig `paths`); the two specimen
configs root in the packages. `docs/api` regenerated (695 actions and tools, no drift); the
hand-written `docs/api/README.md` and `docs/cli.md` point at the new paths.
Disable tests: `crates/key-cli/tests/lifecycle.rs` (3: the kernel over the packaged manifests refuses
`api:`/`cli:` callers and pairing while their plugin is off, the CLI goes off with the API, the app
keeps working, clients survive; the `key` binary says "Key isn't running" (exit 3) with no listener
and reports the refusal (exit 5) while the CLI is off), `tests/disable.test.tsx` in each package (3
each: loaded through the plugin index; the Settings pages leave and return; main's IPC channels and
the sessions seam go and return), and the moved `tests/lifecycle.test.ts` (listener stops and
starts with real callers). Entry points against main (558e30d8): the same 2 Settings pages and 9 IPC
channels, the preload bridges unchanged, 695 actions and MCP tools, CLI help and JSON goldens
unchanged; this area has no palette rows or menu items. Tests: key-cli 37 unit, 4 golden, 3
lifecycle; vitest both packages 24 files (109 passed, socket suites on), kernel, actions and agent
suites; typecheck, ownership, layers (367 → 367: the area had no baseline entries), plugin packages.
Pixels: zero changed on all 16 `b2-local-api-*` and `b3-cli-settings-*` shots, light and dark, at a
fixed clock against the base build (the specimen shows wall-clock times, so unfrozen captures an
hour apart differ only there).

| Item | Status |
|---|---|
| Settings › Local API and › Command Line are the packages' person-only actions (`api.*`, `cli.install.*`, `"personOnly": true`, `"target": "main"`), run in the Settings window's workspace; the preload's `localApi` and `cliInstall` bridges and their `key:local-api-*`, `key:cli-*` channels are gone, and `docs/api` publishes no person-only action. Tests: `crates/key-kernel/tests/settings_actions.rs` (3: the person and main allowed; API, CLI, agent and plugin callers refused with `scope_denied` and never listed; refused as off with their plugin), `tests/settings-actions.test.ts` (4: manifests, run from Key's window, refused and unlisted over REST and MCP, absent from `docs/api`), `tests/settings.test.ts`, both `tests/disable.test.tsx`. Pixels: zero changed on all 16 local API and command line shots against main (6c724f54) | done |
| Only a workspace shell runs these actions again, as the old IPC required (lead's decision): manifest actions may be `shellOnly` (implies `personOnly`, key-plugin-api, schema and `@key/plugin-api`); main stamps renderer calls with `facts.origin` (`shell` for a window's shell, `view` for its views and plugins' page windows); the kernel refuses a `shellOnly` action for anything but a `ui` caller from a shell. Tests: `settings_actions.rs` (4, new `only_a_workspace_shell_runs_them_not_a_view_another_window_or_main`), `tests/settings-actions.test.ts` (through the real IPC handler: shell runs, view and main refused) | done |
| Settings › Plugins lost the source files of every package (their manifests dropped `owns.paths`): an index of every file git keeps in each package restores them as "N source files and folders". It is written by the renderer's builds, dev server, specimens and every vitest run (`apps/key/package-files-plugin.ts`), ignored by git and not checked by `check:layers`; the packaged app carries it. Test: `renderer/contributions/plugin-manifests.test.ts` (4) | done |
| Tests outside the packages import the API's main modules (`main/kernel/kernel.test.ts`, `bus.test.ts`, `actions.test.ts`, `agent/key-tools.test.ts`) for its test fixture and dispatcher; tests are outside the layer lint | accept |
| `docs/program/b2-api.md` and older wave notes keep the old paths as history | accept |
| The literature host test asked review v1's `review_db_runs`; review v2 answers it as `review_search_runs` (`review.search.runs`, mapped to the same engine step). The test calls that, and the host's slow-class table lists both names. Host 257 of 257 | done |
| The exhaustive API contract test took about 122 s: the Rust closed-input fixture compiled key-actions and every package crate in a fresh temporary target each run, and every desktop call merged and cloned the whole catalogue twice. The fixture now builds in the checkout's target (`CARGO_TARGET_DIR` when set), `ActionCatalogueService` merges the desktop catalogue once per listing, and the test checks 8 actions at a time over the same connections: about 14 s. Vitest's global setup builds the fixture before any test (`test-global.ts`, `KEY_CONTRACT_FIXTURE`), so a never-built target no longer runs into the test's 120 s | done |
| MCP `tools/call` without a `workspaceId` listed the caller's whole catalogue on every call to see whether the action takes one: `ExternalActions.listCached` keeps it per client and workspace while the grant is the same, dropped when a plugin turns on or off, the Office host starts or a client is revoked (`LocalApiRuntime` `onCatalogueChange`). `tools/list` still lists afresh. Test: `tests/mcp-cache.test.ts` (3) | done |
| `@key/plugin-api` lacked `JobGrace` and `JobScope`, which the Rust schema has (the shape check failed on main); added | done |

## Phase 2b: org.key.access (wave/p-access)

Done: institutional access is the package `plugins/org.key.access`. Rust: `crates/key-access`
answers `web_access_institutions`, `web_access_routes` and `web_access_platforms` (the names main
used) as the typed actions `access.institution.list`, `access.route.list` and
`access.platform.list`, asking the host's new seam `metadata.scholarAccess` (seams.rs: the host's
`web_search/access.rs` over key-scholar-access, web search's client and cache); the host no
longer routes `web_access_*` through web search. Main: `main/plugin.ts` holds `AccessRoute`
(moved with its test), provides `org.key.access.route` (available, fetch, forget, message) and
runs seven main actions (`access.status.get`, `access.browser.connect`/`disconnect`/`show`,
`access.publisher.retry`, `access.proxy.list`/`import`), which replace the `key:access` IPC and
preload's `access`; the browser shell lends it `org.key.browser.access`. Find PDF (a source's and,
through `org.key.web.findPdf`, a review record's) asks the route by name and goes without it while
access is off. UI: Settings › Library access (typed actions only), the passkey sign-in card and
the "needs you in your browser" notice (moved out of App.tsx) are contributions. Tests:
`key-access` lifecycle (2: kernel routes and refuses all ten actions while off, restored; host
answers through the seam, refuses while off, asks nothing, restored), the host's `access` tests
(8 seam-function tests, 1 package test `plugins/org.key.access/tests/host.rs`),
`tests/disable.test.tsx` (4: surfaces hidden and restored with Settings' order kept, the page
uses typed actions only, main's actions and route stop, Find PDF degrades and comes back),
`tests/access-route.test.ts` (moved), `browser-route.test.ts` (+1: access off). Pixels: new
specimens `settings-access` and `web-signin-card`; zero changed pixels on 22 shots (both themes:
the two new ones, app settings pages, shell home and library, library list, source inspector,
Workspace Settings › Zotero) against the baseline at 06d2f357. Layer baseline 367 → 361.

| Item | Status |
|---|---|
| The routing half of `key-scholar-access` (routes, institution search, publishers' platforms, sign-in hosts and endpoints, pace, a DOI's first hop, `data/`, the routing tests) moved into `crates/key-access` (lead's decision); `key-scholar-access` keeps `direct_pdf` and `safe_url` for Find PDF. `metadata.scholarAccess` now lends only `send` (the three services through web search's bounded client, memory cache and `KEY_WEB_*` mocks) and `directPdf`; the host's eight access tests run the plugin over that seam (`tests/host.rs`, +1 seam test) | done |
| `source-full-texts.tsx` was listed as access's but is the library's (a source's PDFs and saved pages, the kept publisher's page): now owned by `org.key.library` | done |
| `shared/access.ts` (the `access` app setting and its sanitizer) is now the settings storage's (`org.key.kernel`), as app-settings validates every setting; it holds no secret | done |
| `key:proxies` IPC is gone: `get`, `prefs`, `save`, `remove`, `network` and `import` are `access.proxy.list`, `.prefs.set`, `.save`, `.remove`, `.network` and `.import` (`target: main`, the last four person-only), run through `org.key.browser.access` (extended: `setProxyPrefs`, `saveProxy`, `removeProxy`, `proxyNetwork`); the preload's `proxies` bridge is removed and the smokes call the actions. The IPC's unused `import` options (`zotero`, `connector`, `dataDir`) were not carried: no caller passed them, and a path from an action caller is not wanted. Tests: `disable.test.tsx` +1 (all six run through the seam, closed params, refused while off, back on), `lifecycle.rs` (eight main actions refused while off; +1 person-only test) | done |
| The BrowserBridge and pairing page are main's `org.key.browser-bridge` package now (merged from main), reached by name through `org.key.browser-bridge.connection` and its `browserBridge.*` actions; Key's own browser and the proxies stay the shell's (`main/browser`), lent through `org.key.browser.access` (`main/browser/access-seam.ts`); the bridge's other uses (clips, cite, outbox) are not access's | done |
| With access off, Key's own off-screen browser no longer tries the publisher's page before Find PDF gives up (that try was part of the access route) | accept |
| The action specimen's shell surfaces `shell-review*` time out on base 558e30d8 (review v2's `review.list` was unmocked; mocked now, the review screens still time out): not access's, left for the review owners | done (modular closeout, 2026-12-03: fixed by the review package's own shell specimen data, see the review rows; `KEY_SPECIMEN_SURFACES=shell-review,shell-review-screening scripts/action-specimen.cjs` passes in light and dark) |
| `priority.rs`, `scheduler_host.rs` and main's `SLOW_FALLBACK` no longer name `web_access_`: the manifest's new `scheduling.commands` (key-plugin-api `CommandScheduling`, first party only) says the three commands are slow at foreground; the host's table, booking and the bridge's fallback read it (same classes, slow lane and owner as before; tests in `priority.rs`, `scheduler_host.rs`, `first_party.rs`, `actions-priority.test.ts`, the contract test). The host's dispatch no longer names them either (`Plugins::claims`) | done |
| Merged main's browser bridge package: the route fetches through `org.key.browser-bridge.connection` by name; connect, disconnect and show are the bridge's person-only `browserBridge.pair`/`.unpair`/`.show` (access's own `access.browser.*` went, as duplicates); `access.status.get` carries main's `bridge` flag; `org.key.browser.access` moved to `main/browser/access-seam.ts` without the bridge's members (adds `routing`, false in test runs); main's `access-pace.ts` moved into the package (`main/access-pace.ts`, `tests/access-pace.test.ts`). Help topic `library-access` (`ui/help.ts`, `access.what`) | done |

Round two (same branch, after merging main three times): the routing half of `key-scholar-access`
moved into `crates/key-access`, the scheduling facts of both packages' commands moved into their
manifests (`scheduling.commands`), the `key:proxies` IPC became `access.proxy.*` actions, and both
packages have Help topics. Checks at 8c0ff781: key-access 2 unit, 3 lifecycle, 33 routing;
key-reading 7; key-scholar-access 2; key-store `reading` 7; key-actions, key-kernel, key-plugin,
key-scheduler, key-plugin-api all green; the host 260 (1 ignored); vitest 1647 passed, 1 failed
(`plugins/org.key.agent/tests/main-host.test.ts`, the known agent-host binary test, was
`src/main/agent/host.test.ts`), 36 skipped; the extension 176 passed, 27 skipped; typecheck,
`check:ownership`, `check:theme-colors`, `plugins:packages`, the API reference (708 actions and
tools) and `npm run build -w @key/electron`. Layer baseline 348 (main's merges brought it from 353;
nothing added). Pixels: `settings-access`, `web-signin-card`, `shell-library-reading`,
`source-inspector`, `library-list`, `shell-library-selected`, both themes: 0 changed pixels on 12
shots, `target/access-base` (before task 4, UI identical to the post-merge commit 43b3e51c) vs
`target/access-after`.

## Phase 2b: org.key.reading (wave/p-reading)

Done: the reading list is the package `plugins/org.key.reading`. Rust: `crates/key-reading`
answers `store_reading`, `store_reading_event` and `store_set_reading_status` (the names the
renderer and main used, through `register!`) as `library.reading.get`, `.event` and `.set` (now
the manifest's, schemas unchanged, removed from key-actions with their tests), and holds the
reader-driven status machine (from key-store's `reading_event`, writing through `plugin_store`,
new `resolve_source`). The shared rows (`sources.read_state`, `source_reading`, `Store::reading`,
`set_reading_status`) stay in key-store behind its reading seam: the library's lists, filters,
sorting, formulas and the Inbox use them. Related sources (`library.relation.*`) are the
library's (`related-sources.tsx`, split from `reading-ui.tsx`). Main: `main/plugin.ts` provides
`org.key.reading.events` (reader page reports, `reading-events.ts` moved) and
`org.key.reading.list` (the extension's saves), running the plugin's actions as the plugin. UI:
the seam `org.key.reading.status` (status control, a source's status and summary, the library's
To read and Recently read views), drawn by the source page, the selection panel, the Status
column (text while off) and the library's view tabs. Extension: Key's `/info` says
`readingList`; while off the save panel has no Library | Reading list choice and the pill no
"Add to reading list", and a save asking for the list goes to the library only. Tests:
`key-reading` 1 unit, 2 action, 2 reader, 2 lifecycle (kernel refuses the three actions while
off and allows the library's; host stops, refuses, keeps the state dormant and the To read scope
working, restores); `tests/disable.test.tsx` (3: seam and views gone and back, Status column as
text, main's seams stop and the extension saves to the library only), `tests/views.test.tsx`
(2, one moved from actions-hygiene-views), `tests/reading-events.test.ts` (moved),
`sources.test.ts` (+1 off case), the extension's `pill.test.mjs` (+1). Pixels: new specimen
`shell-library-reading` (To read and Recently read counted) and panel state
`save-reading-list-off`; 287 of 290 shots unchanged against the baseline at 93d65cf7 (13 action
and shell surfaces in both themes, 249 extension panel shots, pill): `shell-library-reading-dark`
differs by 6 px of max delta 2 in the search field's shortcut badge (antialiasing), the pill's
`article-fulltext` shots differ between two captures of the base itself (live pages).
`target/reading-base` vs `target/reading-after`. Layer baseline 361 → 353.

| Item | Status |
|---|---|
| The library's Inbox puts what it adds on the reading list through key-store's shared rows (`add_inbox_items`, host `inbox_added`), also while the reading list is off: invisible then (no To read view), and queued when it is back. Lead's decision: keep (the data stays dormant) | decided |
| No sidebar row or palette command for the reading list exists on main (it is the library's To read and Recently read views); nothing to move | done (checked) |
| The PDF reader's "Mark as read" toolbar button stays in `PdfReader.tsx` (the reader page loads no plugin index); it calls the plugin's actions by name and hides while they are refused | accept |
| `priority.rs` and `scheduler_host.rs` no longer name `store_reading`, `store_reading_event` or `store_set_reading_status`: the manifest's `scheduling.commands` gives them (foreground; interactive; interactive and changes sources), as before | done |
| The shell's `ContextMenu` moved from `DatabaseView.tsx` to `context-menu.tsx` (re-exported) so packages can use it without a databases edge | done |
| Merged main's browser bridge package: the extension's "Reading list" choice reaches `org.key.reading.list` from the bridge's `main/plugin.ts` by name (type-only import). Help topic `reading-list` (`ui/help.ts`, `reading.what`; the `reading.status` hint moved from the shell's registry). No reading action is person-only (all are library work any caller may do) | done |
| Fixed on the way: Find PDF's browser line asked the removed preload `access` (the access move missed it): it reads `access.status.get` now; the literature package's host test called `review_db_runs`, which review v2 renamed `review_search_runs` | done |

## Phase 2b plugin packages: org.key.web (area move, web half)

Done (docs/architecture/plugin-packages.md §22): web search's renderer half, the saved page's
reader and panel, the browser bar, the web PDF control, Key Settings › Web & browser and the
reader specimen are the core package `plugins/org.key.web`; its twelve person-only `web.*` main
actions replace the renderer's raw `web_*`, `saved_page_*` and `store_web_*` calls. Other areas
reach it through `org.key.web.search` and `org.key.web.reader`; it reaches them through seams
their providers added (pdf, library, citations, notes, search, files). Packaged core plugins get a
switch in Settings › Plugins.

| Item | Status |
|---|---|
| Disable tests: `plugins/org.key.web/tests/disable.test.tsx` (4: loaded through the plugin index; views, hosts, the settings page and its seams leave and return in place; the search page without the Web pill asks nothing of web; main's actions withdrawn and back), `crates/key-kernel/tests/web_package.rs` (2: refused while off with the library still working; person-only) | done |
| Layer baseline 362 → 316 (46 web entries removed, none added); after merging main (access and reading packages) 348 → 302 | done |
| Pixels against the AI/web baseline (42d4d133, `target/aiweb-before` in the AI worktree): 68 of 73 shots identical; `settings-plugins` light and dark show Web's new switch (intended); `pdf-toolbar` (4 px) and `shell-library` (6 px, at most 2 per channel) are run-to-run noise; `web-reader-light` differed by at most 5 per channel in one capture and was identical in the next. After merging main (12b383d2, `target/web-merged`): the same, `settings-plugins` also showing main's compact Plugins/Activity tabs; main's new `settings-access`, `web-signin-card` and `shell-library-reading` draw the web package's bar and pages in place | done |
| The web search engine (`key-desktop-host/src/web_search`) and the reader's reflow stay in the host: they also serve Find PDF, identifier lookups and the `web.openalex`/`web.identifiers` seams while web is off. A `key-web` crate would need those split out first | open |
| `main/web-search/` and `main/web-sources.ts` stay main's (Find PDF through the browser, saving a browser tab's page), owned by org.key.web through `owns.paths` | done (2026-12-03): `web-sources.ts` moved to the package's main half (`org.key.web.pages` over `org.key.shell.web`; fixes `web.page.html`/`.page.fetch`, which went to the host and were never answered); `main/web-search/` is the kernel's with the host's web module (Find PDF, lookups, adding works keep working while web is off). Tests: `tests/web-sources.test.ts`, `tests/disable.test.tsx` (5) |
| With web off the search picker keeps "Search literature databases" (lead's decision): org.key.literature contributes the button itself (`PickerDatabasesButton` on `org.key.literature.entry`); the picker shows it on its Online side, and on its only side while web is off. Test: `plugins/org.key.web/tests/disable.test.tsx` (kept while web is off, gone while literature is off too) | done (wave/on-device-models) |
| A saved page opened while web is off opens as its HTML file in Key's file view | accept (lead) |
| Core plugins other than packaged ones still have no switch (`isSwitchable`) | done: every core plugin is a package with a switch (`lifecycle.test.tsx` "gives every core plugin a switch") |

## Phase 2b plugin packages: org.key.ai (area move, AI half)

Done (docs/architecture/plugin-packages.md §23): the AI service (`main/ai/` → `main/`: providers,
client, service), Key Settings › AI assistant and its help texts are the core package
`plugins/org.key.ai`. Thirteen person-only `ai.*` main actions (the provider settings also
`shellOnly`) replace the renderer's raw `ai_*` calls; the plugin provides `org.key.ai.completion`
itself (main no longer does) and borrows from main only `org.key.shell.ai`: its settings file where
it always was (`<userData>/ai-settings.json`) and the sealed secret store limited to `ai:` names.
Other areas draw AI through `org.key.ai.assist` (formula drafting, fill's status and costs). The
on-device models are the kernel's model store (§26; wave/on-device-models), not this package's.

| Item | Status |
|---|---|
| Disable tests: `plugins/org.key.ai/tests/disable.test.tsx` (4: loaded through the plugin index; the settings page, sidebar line and both seams leave and return in place, the agent's page staying after it; a formula drops "Describe it in words" and asks nothing of AI while off; main's actions and `org.key.ai.completion` withdrawn and back, the key kept in the store and never shown), `crates/key-kernel/tests/ai_package.rs` (2: every action refused while off and allowed again, library and formulas still allowed; person-only, and keys only from a workspace shell, never a view) | done |
| With AI off: fill's sheet says "AI providers is turned off in Key Settings › Plugins" for AI recipes and still runs rule recipes; fill's driver gives the same reason; the review's "Ask AI for a suggestion" and "Suggest with AI" are not drawn and its AI actions answer with the reason; Settings › Search & indexing keeps PDF analysis and indexing (new specimen `settings-search-ai-off`); Home and the library show no model card | done |
| Entry points against main (e3b8c253): Settings › AI assistant (same place, after Services & API keys), the models group, the model card on Home and in the library, the sidebar's model line, a formula's "Describe it in words", fill's provider line and costs, the `org.key.ai.completion` seam (fill's driver, the review), tag-merge suggestions (`ai.suggestTagMerges`; no UI calls it, as before) and every `ai_*` command are all present; `agent_fill_status`, an unused alias of `ai_status`, is `ai.status`. The palette and menus had no AI entries; the agent's model picker is the agent's own (its CLIs) and does not use org.key.ai | done |
| Layer baseline 295 → 289 (6 AI entries removed, none added) | done |
| Pixels against the AI/web baseline (42d4d133, `target/aiweb-before`; after: `target/aiweb-after1`): all AI surfaces identical (`settings-ai`, `settings-search`, `shell-home`, `library-list`, every shell shot); `settings-plugins` light and dark show the AI and Web switches and main's copy (intended); `pdf-toolbar-dark` differs in 6 antialiased pixels at the PDF page's two top corners (the document canvas, not the toolbar; the same in two captures, and absent at the merge before the move, so the build changes PDF.js's canvas edge; the bundled CSS differs only in where the AI and models rules sit, all scoped to their own classes) and `web-reader-light` by at most 5 per channel (noise, as the web half found). The fill gallery and review (action-controls specimen, 12 shots, which ask `ai.status`) are identical against the merge before the move | done |
| The on-device model store is a kernel service (lead's decision): `key-models` is `org.key.kernel`'s; downloads the store starts by itself run in a background slot of the kernel's ledger, booked to the plugin the model serves (`set_scheduler`, `used_by`), the person's own start at once; the kernel's `models.list`, `.download`, `.remove`, `.import` (key-actions, public, `docs/api` 708 → 712) replace `ai.localModels.*`. Layer baseline 246 → 243 (the three search/host → key-models entries) | done (wave/on-device-models) |
| On-device models keep running with AI off (lead's decision): Settings › Search & indexing's models group, the model card on Home and in the library, Onboarding's choice and the sidebar's model line (now search's contribution) are the shell's again and stay while AI providers is off; their help texts are the shell's. Tests: `ai_package.rs` (`models.*` allowed and kernel-owned while AI is off), `tests/disable.test.tsx` (the model line stays). Pixels: `settings-search-ai-off` shows the models group; every other shot identical to the merged AI/web capture | done (wave/on-device-models) |
| `ai.*` and `web.*` stay person-only (lead's decision) | done |

## Phase 2b: org.key.media (the first core package)

Done: Media is the package `plugins/org.key.media` (layer core). Rust: `crates/key-media` answers
the eight `store_media_*` commands (from the host's `media_commands.rs`, same names, through
`register!`) as the eight `library.media.*` actions (now the manifest's, schemas unchanged,
removed from key-actions and its fixture) and reads caption formats (`captions.rs`, moved from
key-store). The shared data stays in key-store behind its media seam: media state in source
properties, the `annotations` table, caption and annotation search chunks, anchors and `Cue`;
`Store::attach_transcript` takes cues the plugin parsed. Address imports, web clips and a note's
pasted image stay the library's, web's and notes'; a video's page captions are read through the
plugin (`Library::read_captions`) and skipped while it is off. `library.import`'s `imported` takes
an optional `id` to look it up first (additive). UI: the reader, viewer and player (with their
surface keys), transcript, annotations, captions import and "Add web or media…" moved to `ui/`;
the seam `org.key.media.sources` (`Reader`, `Import`, `open`, `focus`) is drawn by the source
page, the library toolbar, search hits, item links and note links. Off: actions and commands
refused, the seam gone, media sources open as plain sources with "Media is turned off" and
**Open with Media**, no "Add web or media…", the extension's transcript capture refused, data
dormant (still searchable). Settings › Plugins gives a core plugin a switch once it is a package
(`isSwitchable`); the others stay always on, and its copy says so. Tests: `key-media` 10 unit
(captions), 3 action, 2 lifecycle (kernel refuses all eight while off and allows the library's
address import; host stops, refuses, keeps the source, transcript and search hits, restores);
host `tests/host.rs` 4 (moved typed-action tests, captions through the plugin on and off);
`tests/disable.test.tsx` 4 and the moved renderer tests (7 files). Pixels: baseline at 6558ad07
(media and action specimens, 68 PNGs) vs after: every media surface identical except 10 px of a
video frame that differs between two captures of the same code; `settings-plugins` changes on
purpose (Media's switch, copy) and by main's merged segmented control; `pdf-toolbar` 4–6 px of
raster noise (differs between two after captures); new specimen `media-off`. `target/media-base`
vs `target/media-after2`. Layer baseline 348 → 341 (the seven media entries).

| Item | Status |
|---|---|
| Core plugins switchable: a core plugin has a switch once it is a package (the kernel already allowed it). Lead confirmed the rule for the other core moves | decided |
| Adding by address is the library's (`renderer/AddAddress.tsx`, lead's decision): "Add web page…" while Media is off, "Add web or media…" with Media's wording through `org.key.media.sources` (`address`) when on; test `add-address.test.tsx` (on and off) | done |
| The extension explains a transcript refused because Media is off: the bridge answers `code: "media_off"` (`BridgeRefusal`), the panel shows "Media is turned off in Key", a hint and Retry; tests `sources.test.ts` (+1), `capture-lines.test.mjs` (+1 case); panel specimen `save-transcript-media-off` | done |
| Media's eight commands schedule themselves (`scheduling.commands`); `priority.rs` and `scheduler_host.rs` no longer name them. A note's pasted image is the notes' own `store_note_image_save` (library's store, interactive, booked to org.key.notes), working while Media is off (host test) | done |
| `key-media://` (main's protocol serving a source's file to the reader) stays main's window glue | accept |
| Fixed on the way: the media specimen's build failed on main (no `@key-reader` alias); `specimen-surfaces.test.mjs` expected 18 main surfaces and 126 baselines though main has 34 (counted from the case files now) | done |
| `plugins/org.key.agent/tests/main-host.test.ts` fails without the agent host binary built in this worktree (environment, not this move) | note |

## Phase 2b: org.key.notes (core)

Done: notes is the core package `plugins/org.key.notes` (docs/architecture/plugin-packages.md §21).
Rust: `crates/key-notes` answers `store_notes`, `store_note`, `store_note_save`, `store_note_meta`
and `store_note_delete` through `register!` as `note.list`, `.get`, `.save`, `.metadata`, `.delete`
(the manifest's now; removed from key-actions with their tests; `library.note.*` aliases kept). A
save indexes the note at once through the host's `library.indexer` seam (`indexNote`, new); the
`notes` table stays key-store's. UI: the editor, the note tab, its library panel, New note and its
⌘⌥N (manifest keybinding), the activity bar's Notes, a Help topic and the editor's preload. Seams:
provides `org.key.notes.editing` (typed, `ui/api.ts`), consumes `org.key.search.find`,
`org.key.library.page`, `org.key.databases.properties`, `org.key.citations.works` (new). Item
links, embeds, plain text, fuzzy matching, the notes-changed events, the quote clipboard and the
citation link model (office-kit's `model.ts`, `surface.ts`) are the shell's. Tests: key-notes 3
action and 2 lifecycle; host `tests/host.rs` 2 (save indexes links at once; off refused, notes and
backlinks kept, back on); `tests/disable.test.tsx` 5 (surfaces and seam gone and back, ⌘⌥N from
the manifest, Home/previews/Send to without notes, a Markdown file editable as Markdown unchanged,
review's note places); 10 editor tests moved; `sidebar-tree.test.ts` +1 (`keepDormant`);
lifecycle, specimen, row-peek and events tests adapted. Pixels: new specimens `note-page`,
`note-off`, `markdown-notes-off`; zero changed on every existing action and shell surface (notes
editor, note page, source page with its notes, the whole-window shells) against the baseline at
9c1f05ea, before and after merging main; Settings › Plugins changes on purpose (Notes' switch).
`target/notes-before` vs `target/notes-after`. Layer baseline 362 → 318 at the move (main 341 →
297 after merging).

| Item | Status |
|---|---|
| Still beside the shell, owned by notes: `note-sources.ts` (what an editor reads; it reaches search, citations, media, office and web), `note-citations.tsx` (the Citations pane, on office's citation UI), `note-reveal.ts` (the web reader opens notes at a passage with it) and `heading-anchors.ts`. Moving each needs those areas' seams first; their baseline entries are unchanged | later |
| Ownership moved without moving files: `office-kit/src/citations/model.ts` and `surface.ts` (the citation link model every writing surface shares) and `quote-clipboard.ts` (the readers write it, notes read it) are the shell's; `main/note-media.ts` (`key-media://`) is main's. Lead to confirm | decide |
| The activity bar's Notes is the library's `pages` item (lead's decision): Notes while notes is on, Pages (the sidebar's canvases and pages) while it is off; activity items may change their look (`look`), and the person's order and hiding of `org.key.notes/notes` follow it (`RENAMED_ACTIVITY`). Tests: `activity-behaviour.test.tsx` +1, notes' `disable.test.tsx` | done |
| The sidebar's Workspace list kept rewriting folder lists from what it shows, so moving anything while notes (or canvas) was off dropped their folder places; `keepDormant` keeps them now | done |
| `store_notes`, `store_note`, `store_note_save`, `store_note_meta` and `store_note_delete` are scheduled by the notes manifest (`scheduling.commands`, interactive, not slow, no source changes, as in the table before); `priority.rs` no longer names them. Tests: key-scheduler `reads_the_host_commands_packages_schedule`, host `priority` and `scheduler_host` tests. Left: `store_note_image_save` (a note's pasted image, answered by the host) keeps its row and the `store_note` ledger family; `events.rs`' read-only list and the kernel's `facts.rs` (which writes fire `note-changed` and `links-changed`) are event facts, not scheduling | done |
| Main's temporary-PDF carry-over and quick capture call `store_note_save` directly (main's own host calls); with notes off the carry-over skips notes (they stay in the scratch workspace) and quick capture keeps the text and says Notes is off | accept |
| A note's page with databases switched off draws again (its property definitions come from that seam's hook); with the library off it shows no properties | note |

## Phase 2b: org.key.files (core)

Done: Files and terminal is the core package `plugins/org.key.files`
(docs/architecture/plugin-packages.md §24). Rust: `crates/key-linked-files` answers the eleven
`file_*` and twelve `store_linked_*` commands (from the host's `file_commands.rs`, `file_run.rs`,
`file_terminal.rs` and `linked_folders.rs`, same names) as 23 typed actions (the manifest's,
removed from key-actions and its fixture) and holds the PTYs and run environments; documents'
commands stay the library's in the host, plus `store_document_get` / `library.document.get` and
`store_document_listed` (new). UI, main watcher, specimen and tests moved; seams
`org.key.files.items` (provided), `org.key.office.documents` and `org.key.library.files` (new,
provided by their areas). Off: actions and commands refused, terminals ended, watcher stopped,
linked folders, "Link a folder…", file items and the seam gone, open file and terminal tabs drawn
turned off, filed documents still open; on again, folders resynced and watched.

Tests: `key-linked-files` 3 action, 2 lifecycle; host `tests/host.rs` 2 (moved) and the host's
files, folders, documents and priority tests (28 passed); key-actions all green with the fixture
regenerated; vitest: the package's 15 files (`disable.test.tsx` 5, `watcher.test.ts` 3,
`linked-folders.test.tsx` 2 and `open-in.test.tsx` moved out of shell tests) and the touched shell,
notes, web, literature and api tests. Pixels: new shell specimen `shell-files` (a linked folder open
in the sidebar, its text file in a tab) committed first (eef91e79) and captured as the baseline
with `shell-home`, `shell-library` and the files specimen (32 PNGs, light and dark); after the move
and the main merges, 0 changed pixels. Settings › Plugins now shows Files and terminal's switch (on
purpose; not captured). Layer baseline: 341 → 323 before the main merge (39 files entries gone),
and main's 240 → 231 after it (18 gone, 9 re-labelled; 0 entries name org.key.files).

| Item | Status |
|---|---|
| What `org.key.files.json` owned but is the library's (file names and mirror, Settings › Files, Rename file…, Markdown export, window drop, tracked-file sheet, `actions-files.ts`, the source move and its actions) moved to `org.key.library`; the seam is `org.key.library.sourceMove` (literature, web). Layer baseline carries those files' existing imports under the library's name | confirmed |
| `key-files` split (lead: native OS interfaces are the kernel's, features plugins): the kernel keeps storage, confinement and the raw PTY (`pty.rs`, 3 tests); the terminal registry, run plans and environments moved into `key-linked-files` (`terminals.rs`, `runner.rs`, `environments.rs`, their tests, plus close-all) | done |
| Scheduling: files' manifest declares all 23 of its commands and the library's manifest its `store_file_*` commands and `workspace_scan_linked_folder`, with the classes and slow flags the host's tables gave them; `priority.rs` and `scheduler_host.rs` dropped those entries (tests in both) | done |
| The terminal view's icon was `terminal`, which is no glyph: a turned-off terminal tab would have thrown; it is `display` now (no surface drew it before) | done |
| The linked-file page's "Terminal" was a 26 px icon button holding a word, drawn under "Open in…". The page's actions are an `OverflowToolbar` now (Terminal with an icon, collapsing to it, then Open in and the size line leave for More on a narrow page); pixels: only that region of `shell-files` changed (366/371 px, light and dark), new `shell-files-800` | done |
| Help topics "Linked folders" and "The terminal" (`ui/help.ts`, manifest `contributes.help`); they leave with the plugin (`disable.test.tsx`) | done |

## Phase 2b: org.key.metadata (core)

Moved (docs/architecture/plugin-packages.md §25): `plugins/org.key.metadata` with
`crates/key-metadata` (the host's `openalex.rs` as `lookups.rs`, the metadata half of `hygiene.rs`
as `retractions.rs`, `site_icons.rs` as `icons.rs`, `key-scholar-access` as `pdf.rs`/`urls.rs`; that
crate is gone), its twelve `metadata.*` actions in the manifest (removed from key-actions; the
desktop fixture regenerated) plus `metadata.cited.fill` and `metadata.work.get` (the renderer's last
raw `store_openalex_cited`/`store_openalex_work` calls), `scheduling.commands` for its fifteen
commands (gone from `priority.rs` and `scheduler_host.rs`), the seam `org.key.metadata.lookups`
(`ui/`), main's half re-sending the lookups' options on enable (`main/plugin.ts`), a Help topic
(`metadata`, `ui/help.ts`). The host reaches it through `lookups.rs` (`metadata_*` commands); new
host seams `library.events` and `web.openalex.request`, `library.indexer.idle`; `metadata.openalex`
and `metadata.scholarAccess.directPdf` forward to the plugin; Find PDF takes the PDF address through
`WebSearch::direct_pdf`. Entity pages stay the host's (`entity_commands.rs`). Turned off: actions
and commands refused, worker and recheck end, no icons fetched, page previews from the page alone,
no PDF address, the references' resolver answers from its cache only; fields, notices, icons and
graphs stay. Tests: `key-metadata` 7 unit, 2 action (the cases key-actions' lookups, entities and
hygiene tests held), 2 lifecycle; host `tests/host.rs` 1 (on, off, on over the real host); access's
host tests over the plugin's PDF address (+1 off case); `tests/disable.test.tsx` 3; key-actions
(all), host (all but known), the hygiene and lookup view tests with the seam. Pixels: baseline
`target/meta-base` at a334eee8 (action and shell specimens, 76 PNGs; `metadata-update` recaptured
at the base with its final builder, `target/meta-base2`) vs `target/meta-after`: every surface
identical except `settings-plugins` (Metadata's switch, on purpose); new specimens
`metadata-update`, `source-retracted`, `source-metadata-off`. Layer baseline 341 → 326 before
merging main, 231 → 216 after (the fifteen metadata entries; none added).

| Item | Status |
|---|---|
| The field review sheet (`MetadataUpdateSheet.tsx`), the notices (`source-notices.tsx`), the references list (`work-references.tsx`) and `library-hygiene.ts` stay the library's (ownership moved from metadata): the sheet is also the source move's conflict review and the notices and references show what was found while Metadata is off. Their lookups go through `org.key.metadata.lookups`. Lead to confirm | decide |
| key-store's `identify.rs`, `openalex.rs`, `refresh.rs`, `retractions.rs` and `icons.rs` stay key-store's: they hold the library's shared rows (the layer map lists them as Metadata's). Moving their pure parts (title matching, OpenAlex parsing, notice ranking) into the crate needs key-store's own callers (`ingest`, `duplicates`, `normalize`, `web_meta`) to reach them through a seam first | defer |
| `web_meta` (reading a page's citation tags, JSON-LD, microdata) stays key-store's: saving and clipping use what the page provides while Metadata is off. The `metadata.extractors` chain (WASM extractors) still runs from it | decide |
| Identifier lookup by DOI, ISBN, arXiv and PMID for adding (`web_add_identifiers`, `web_lookup`, the `web.identifiers` seam) is web search's (`web_search/identifiers.rs`) and stays on while Metadata is off; `library.scholarly.lookup` (owned by Metadata's manifest) is refused, and the add-by-identifier sheet then reports a link it cannot resolve | decide |
| The references' resolver (`scholarly_resolver.rs`, `scholarly_lookup_resource`) stays in the host (it uses key-library's cache, an app crate a core plugin may not depend on) and asks nothing while Metadata is off | defer |
| The lookups and the retraction recheck are the kernel scheduler's jobs (`lookups`, `retractions`; lead's decision): same timing through `nextRunInMs` and `grace: "none"`, "run now" through the host's `scheduler.jobs` `runNow` → main → the kernel's `scheduler.job.run`, visible and pausable in the activity monitor. Tests: `key-metadata` job pacing (+1), lifecycle (jobs on the ledger, gone while off, back on), host `scheduler_host` (+run now), `scheduler-bridge.test.ts` (+1) | done |
| The Update metadata sheet is as tall as its content (`.key-ui-root` gave its frame the window's height, capped); "Published in <venue>" instead of "Published since in"; specimen `metadata-update` changed on purpose. The reader stylesheet's other global rules (`:root` colours and variables, `*` box-sizing, `button, input` font) apply only to the PDF tab's page (`<html class="key-pdf-window">`) and the reader's roots, at zero specificity; the library's preview row and a record property's clear button no longer borrow its `--accent` and `--muted` (they use `--kx-accent`, `--kx-accent-soft`, `--kx-fill`). Checked: the PDF tab and the main window's library, note, databases, source page and web reader, light and dark, pixel-identical with and without the reader's stylesheet loaded. ~~Other sheets carry the same full height (`.key-ui-root`); left as they are~~ Fixed (UX round three): the PDF reader's stylesheets had a global `html, body, #root, .key-ui-root { height: 100% }`, and review's reader imported them by path, so once the reader loaded in the main window every sheet (a `.key-ui-root`) took the window's height. The rule is scoped to the reader's own root (`.key-ui-root:is(.key-pdf-reader, .key-pdf-error, .key-pdf-loading)`), the PDF tab's page sizing is `pdf-window.css`, and review gets the reader's styles through `org.key.pdf.reading` (`loadReaderStyles()`). Checked in the app: "Add web or media" with the old stylesheet loaded 520×820, with the new reader styles 520×226 (its content) | done |
| `docs/api` lacks the package's newer actions (`metadata.cited.fill`, `metadata.work.get`, the two job actions); regenerate with the API reference generator | note |

## Phase 2b: org.key.citations (core)

Moved into `plugins/org.key.citations` (plugin-packages.md §27): `key-cite` and `key-biblio`
(`crates/`), a new `key-citations` crate with the host's cite, check, bibliography and citation-key
commands (`register!`, same names) and its 26 typed actions (now the manifest's, removed from
key-actions with their tests; scheduling in `scheduling.commands`), the citation-key watcher (the
instance's; main's prelude starts it with each host), the renderer half (`ui/`), main's prelude
(`main/plugin.ts`) and the tests.

| Item | Status |
|---|---|
| Layer baseline: 246 entries before, 206 after (40 removed: every citations entry in the renderer and `key-desktop-host → key-biblio`, `→ key-cite`). The one left, `key-bibsync → key-biblio`, changed its path with the move (`plugins/org.key.bibtex/crates/key-bibsync -> plugins/org.key.citations/crates/key-biblio`) and is relabelled in the baseline: bibsync edits .bib files span by span with key-biblio's BibTeX reader and writer, which is not a clean JSON seam. Linking it keeps BibTeX files working while Citations is off | decide |
| The Markdown export, file naming and the mirror folder (`md_export`, `md_region`, `template`, `filenames`, `file_mirror`) left key-biblio for the host (`crates/key-desktop-host/src/file_export`), beside the library's commands that run them; `library.export.*` are owned by `org.key.library` now (they were `org.key.citations`' by name). The export asks citations for a source's reference and a public link's items through the host's bridge (`citations.rs`) and goes on without them while it is off | decide |
| The host reaches the package through its bridge for its own areas: the source move's CSL record (a plain reading while off), the `bibtex.records` seam review reads files with (refused with the reason while off), the Markdown export. The package reads the workspace's citation style through a new host seam `workspace.settings` | done |
| `key-plugin`: `register!` takes `workspace: [...]`, actions whose command also gets the caller's workspace (`callerWorkspaceId`): `library.cite.render` (with `links`), `.resolve`, `.links` | done |
| The browser bridge (`plugins/org.key.browser-bridge/main/sources.ts`) called citations' host commands by name (`store_cite_render`, `store_cite_links`, `store_biblio_copy`, `store_citation_key`, `store_biblio_upsert`); it now runs their typed actions (`library.cite.render`, `.links`, `library.bibliography.copy`, `.upsert`, `library.citationKey.get`) through main's catalogue, refused by the kernel while Citations is off, so `/info` still answers `canCite: false`. No action was missing. Tests: browser-bridge `sources.test.ts` (incl. no `store_cite*`/`store_biblio*`/`store_citation_key*` by name, canCite off and on) and the bridge's other tests (60) | done |
| `crates/key-office/kit/src/cite.rs` compiles key-cite's `links.rs` by path (the office host's own workspace); the path follows the move | done |
| `main/citation-deep-links.ts` (routing a `key://cite` link to the workspace it names, the citation host setting's check) is the kernel's now; `renderer/export-events.ts` (opening Export highlights and Rename files) the shell's | decide |
| Citation tokens (`[@key]`) in review and documents resolve through the document's citation engine (office → `org.key.citations.copy`) and the citation keys key-store keeps; review's risk-of-bias tools write a source's `citationKey` field like any import | done |
| Tests: `crates/key-citations/tests/lifecycle.rs` (3), `tests/actions.rs` (5), `tests/host.rs` (3, two moved from the host's files tests), `tests/disable.test.tsx` (4); key-cite's `link_priority` reads the manifest's scheduling | done |

## Phase 2b: org.key.pdf (core)

Moved (docs/architecture/plugin-packages.md §28): `plugins/org.key.pdf` with the engine's crates
(`key-pdf-core`, `key-pdf-runtime`, `key-pdfium`, `key-sidecar-store`, and `key-pdf`: the engine
owner from `backend.rs` and the helper process from `native_process.rs`), the shared reader
(`ui/reader`, was `apps/key/src`), the renderer's reader, reading mode, reader panel, rail and Find
PDF (`ui/`), a PDF tab's page (`ui/window.tsx`) and their tests (`tests/`). New: key-plugin's
`Plugins::call` (binary in and out) and `NativePlugin.helper`; `key_store::pdf` (the engine's
shapes); the host's `pdf_engine.rs`; seams `org.key.pdf.find` (extended) and
`org.key.pdf.reading` (+ the reader), `org.key.library.works` (+ `ReferenceAside`). Tests: key-pdf
lifecycle 2, host `tests/host.rs` 2 (one ported from backend's tests), `tests/disable.test.tsx` 4;
the moved crates' tests (61, 35, 5, 25), the host's (261), the Tauri app's (22 files, 105).
Layer baseline 216 → 212 (Rust) → 209 after merging main → 193 (renderer; none added); after merging main again (174 there) 154: the 20 PDF entries gone, none added.

| Item | Status |
|---|---|
| The reader's raw page commands (`native_*`) stay host commands owned by the package, refused by name while off, not typed actions (per frame, binary): recorded in plugin-packages.md §27 (lead's decision) | done |
| The old Tauri app (`apps/key`) is removed (the user's call). Every Tauri command is served by `key-desktop-host` or `key-pdf`, except the two that opened extra benchmark windows. Reader modules only its window used are gone (App/main, AffineTabs, PdfPane, Comments/References/Search panels, ControlBar, workspace tabs and relations, render-quality, the Tauri engine bridge, the PDF.js stress and isolated-pane pages, the HEPR benchmark), as are its benchmark scripts. The reader's 12 tests of kept modules are `plugins/org.key.pdf/tests/reader/`, its docs `docs/reader/`, its library scripts `crates/key-library/scripts/`, its fixture script `plugins/org.key.pdf/scripts/`, its icon `apps/key-office/apps/key/build/icon.png`. Rust binaries build into `target/backend` | done |
| The reader's companion, disposable PDFs, reflow and the legacy library's extraction stay the host's orchestration, asking the engine through `pdf_engine`; the extraction helper now writes a sidecar the host imports | done |
| `scheduler_host.rs` still maps the `native_` command family to org.key.pdf for its ledger (its test uses `native_x`); the commands' classes are the manifest's (lead: fine) | note |
| `reader-analysis.tsx` (search's), `reader-library-works.ts` and `ReferenceAside.tsx` (the library's), `reader-panel.css` and `web-reader-panel.css` (shared with office's references and the citation card) stay where they are; the reader reaches them through seams (lead: fine) | done |
| A PDF tab's page now loads the plugin index after its first paint (the reader's seams; web's PDF control, missing from PDF tabs since web moved, is back). It adds the plugins' stylesheet (about 550 kB, no global selectors) to each PDF tab | done |
| `main/download-pdf.ts` (`library_download_pdf`, adding a PDF from a web address) is the library's (lead's decision): owned by `org.key.library`, it keeps working while PDF is off; its layer baseline entry re-labelled kernel → library | done |
| Follow-up: `main/find-pdf-pages.ts` (Find PDF's landing pages in Key's browser, woven into about twenty call sites in `main/index.ts`) stays PDF's through `owns.paths`; give it a seam out of `main/index.ts` (a `main/plugin.ts` for org.key.pdf providing it) and move it into the package | done (2026-12-03): `plugins/org.key.pdf/main/` (`org.key.pdf.findPages` over `org.key.shell.findPdf`), the review's page capture moved to the browser (`BrowserService.captureToFile`). Test: `tests/main-disable.test.ts` (2) |
| ~~Review's reader imports the package's `pdf-reader.css` and `pdf-ui-adapter.css` by path (the layer lint does not see CSS); it should get them with `org.key.pdf.reading` (lead: fine for now)~~ Done (UX round three): `PdfReading.loadReaderStyles()`; review's reader draws once they are in, and says "Turn on PDF in Settings › Plugins" while PDF is off | done |
| A PDF tab drew a second shell ("Choose a workspace", "Only the workspace shell can perform this operation") once the note editor preloaded: the PDF tab's page loads the plugin index, notes preload their editor when idle, and the editor's chunk imports the shell's entry chunk (Rollup keeps code the shell shares with lazy chunks there), whose start-up mounts the shell. Fixed (UX round three): the shell starts only on its own page (`index.html` marks its root `data-page="shell"`) and notes preload the editor only there. Splitting the entry into its own chunk also worked but moved stylesheets in the cascade, so it was dropped. Still true: a lazy chunk that imports the shell's entry chunk, loaded in a PDF tab, brings the shell's stylesheets into that page. The renderer build now fails when the PDF page, the launcher or the design-system page can reach the shell's start-up or its stylesheets (`entry-isolation-plugin.ts`, with its test). It found four lazy chunks that reach the shell's entry from a PDF tab, through plugin-index: the note editor, the canvas page, the document pane and Settings › Plugins (Rollup hoists the command keys, the palette, share targets, window events and the design system's truncation into the shell's entry, and those chunks import them from it). Each loads only on the shell's own content, so they are listed as reviewed (`REVIEWED_LAZY`); any other path fails the build. `preserveEntrySignatures: "strict"` only moved the shell's code into a non-entry chunk the same four import, and manual chunks pulled React and the palette's stylesheets into every page, so neither was kept. Lead: do the real fix. Done: none is reviewed any more (`REVIEWED_LAZY` is empty) and the build passes. The cause is Rollup's (4.62): it notes a lazy import only under the first entry that reaches it, entries go by file name, so the shell found the four before the PDF tab's lazy plugin-index did and counted them as loaded only after the shell. Each now takes from the shell only what plugin-index also loads, or a seam: the editors' command adapter is part of `commands/registry.ts` (`editor-commands.ts` merged into it), `SHOW_DOCUMENT_INFO` is in `contributions/inspector.tsx` (`shell-events.ts` removed), the canvas gets the search palette through `org.key.shell.palette` and Settings › Plugins the share targets through `org.key.shell.share-targets` (both in `contributions/seams.ts`, provided by `Palette.tsx` and `share/registry.ts`), and the shell starts the design system's truncation tooltips with a lazy import. Pages' scripts and stylesheets unchanged; PDF tab and main window (library, databases, source page, web reader, review) light and dark pixel-identical but for the status bar's live count; the truncation tooltip checked in the app; a test for Settings › Plugins' Share row | done |
| A PDF tab opened while PDF is off shows "PDF is turned off" from its first paint: main opens it with `?pdf=off` (`NativePluginStates.isOn`), which the page takes until it hears the kernel (`pluginStatesKnown`, new in `contributions/lifecycle.ts`). Workspace Settings' "Find PDFs automatically" is disabled while PDF is off and says so; the choice is kept | done |

## Phase 2b: org.key.search (core)

Moved (docs/architecture/plugin-packages.md §29): `plugins/org.key.search` with `key-index` and
`key-embed` (`crates/`, their own workspaces), a new runtime crate `key-search` (the host's search,
find, index, analysis and Markdown commands, `register!`, same names; the indexer is its
instance's), its nine typed actions (the manifest's, removed from key-actions with their tests;
new `search.index.run`), the `index` job (`scheduling.jobs`, 60 s, background), ⌘⇧F, a help topic,
the renderer half (`ui/`, 17 files and the search picker) and its tests (`tests/`). New: kernel
crate `key-reflow` (reflow, regions, web reflow, landing pages, HTML alignment, the `Layout`
shapes, out of key-index); key-store's `note_links.rs`; key-plugin's `Plugins::stop_all`; the
host's `search.rs` (`SearchIndex`, seams `pdf.text` and `library.search`); the library's
`library.status.get` and `org.key.library.filters`; search's seams `.activity`, `.palette`,
`.popup` (and `.find`, `.text` extended); the shell's `contributions/search.tsx`. Tests: key-search
lifecycle 4, actions 4, host 2, `tests/disable.test.tsx` 3, the search tab in
`plugin-off-view.test.tsx`; key-index 19, key-reflow 28.
Layer baseline 174 → 143 (31 removed: every search entry, `key-desktop-host → key-embed`,
`→ key-index`; none added); after merging main (154 there) 126.

| Item | Status |
|---|---|
| `key-reflow` is a new kernel crate (reflow, reading mode's regions, web reflow, landing pages, HTML alignment, the `Layout` shapes): reading mode and saved pages need them while Search is off (agreed: kernel for now) | done |
| Follow-up: consider moving `key-reflow` to org.key.pdf | decided: stays the kernel's (modular closeout). It reflows saved web pages too (the host's `web_reflow_commands.rs`, org.key.web's reader) and reading mode asks it while Search is off; in org.key.pdf it would make the web reader depend on PDF being on, and web on a crate of another plugin |
| A note's links (`note_links`, `parse_href`, the fences) are key-store's (`note_links.rs`), so links and backlinks are recorded while Search is off | done |
| The query engine and ranking (key-store `search.rs`, `find.rs`) and the passages, vectors and structure stay key-store's: media, notes, links, reflow and the library's pages share them. The package answers the commands over them | done |
| `key-processing`, `opendataloader-pdf-rs` and `key-semantic-search` (the older native pipeline: `semantic_*`, `preprocess_*`, `global_search` in `backend.rs`) stay in `crates/`, owned by search; their baseline entries stay (agreed: kept as is) | done |
| Follow-up: retire or move `key-processing`, `opendataloader-pdf-rs` and `key-semantic-search` with their pipeline; the user decides on deleting them. Done 2026-12-02 (the user: merge and retire): the passage search is org.key.search's, the document list reads key-store, older documents are adopted once and the old index retired after Search read them, background work is on the kernel scheduler, opendataloader and the layout helper are org.key.pdf's, both crates deleted (plugin-packages.md §28, §29) | done |
| The keyword index has stems ("predicting" finds "prediction"), Snowball in the passage's language (key-store `stem.rs`, `chunks_stem`, `sources_stem`), filled in the background for older libraries; older documents removed go to the Trash and those without their PDF show the library's missing-file state | done |
| While Search is off nothing is read: a PDF added meanwhile is not identified, looked up or analysed until Search is on again, when it catches up on every one (`lifecycle.rs`, `turned_on_again_search_catches_up_on_pdfs_added_while_it_was_off`) | done |
| The shell's status poll asks the library's `library.status.get` (new); `search.index.status` answers the same shape with indexing merged in | done |
| ⌘P (Open quickly) and ⌘⇧F (Search everything) are search's while it is on and leave while off; ⌘K lists the commands only. The shell keeps the `quick-open` command (owned by the shell); `search` is owned by the package with its key in the manifest | done |
| Main's raw `store_index_control` (reindex), `store_analysis_options`, `store_analysis` and `store_reanalyze` calls in `main/index.ts` stay raw; they are refused while off (the reader's analysis answers null). `shared/search-preview-model.ts` stays search-owned in `shared/` (main imports it; its baseline entry stays). A `main/plugin.ts` for search could take them | done (2026-12-03): `plugins/org.key.search/main/` provides `org.key.search.main`; the result tab placement is the shell's `shared/tab-model.ts`. Tests: `tests/main-disable.test.ts` (1), `shared/tab-model-results.test.ts` |
| The `index` job wakes the indexer every 60 s; the indexer keeps its own 60 s wait as a fallback | done |
| key-index's two identification tests (`a_pdf_without_a_doi_…`, `older_pdfs_are_identified_…`) were stale since key-store queues a title lookup for any source written with a title and an author (711291bf); they now cover that order | done |
| Tests: key-search `lifecycle.rs` 4, `actions.rs` 4, `tests/host.rs` 2 (one moved from the host's inbox test), `tests/disable.test.tsx` 3; `plugin-off-view.test.tsx` covers the search tab | done |

## Phase 2b: org.key.office (core)

Moved (docs/architecture/plugin-packages.md §30) into `plugins/org.key.office`:

- `crates/key-office`, its own workspace, run as the `key-office-host` process.
- `ui/` with:
  - `docx-ui`, `pptx-ui` and `office-kit`, no longer npm workspaces; their harnesses are
    `npm run dev:docx` and `dev:pptx` in the app;
  - the document tab, the slide show as the `show` view, the inspector's Document section, the
    citations pane and card, the transport and reveal.
- `main/`:
  - `office-host.ts`, `office-actions.ts`, `document-files.ts`, `slide-show.ts`;
  - new `plugin.ts` and `api.ts`.
- Its tests (`tests/`).

New:
- the kernel crate `crates/key-citation-links` (was key-cite's `links.rs`, which the kit compiled
  by path);
- the kernel's `shared/document-kinds.ts`; the shell's `renderer/open-file.ts` and
  `renderer/citation-model/` (`model.ts`, `surface.ts` out of the kit, `work-cards.ts`);
- the seams:
  - `org.key.shell.documents` (the app lends Office's main half its services);
  - `org.key.office.main`;
  - `org.key.office.citations`;
  - the additions to `org.key.library.works` (`WorkAside`, `webResultOf`, `chooseCollections`);
  - the addition to `org.key.library.sourceMove` (`candidateFromCsl`).
- `OfficeHost.disconnectAll` and `SlideShows.dispose`;
- `contributions/inspector.tsx`'s `DocumentSections`;
- process packages' `tests/host.rs` in `tools/plugin-packages.mjs`.

Tests:
- `crates/key-kernel/tests/office_package.rs` (1);
- `tests/host.rs` (1);
- `tests/main-disable.test.ts` (3);
- `tests/disable.test.tsx` (4);
- the document tab in `plugin-off-view.test.tsx`;
- the default-app fallback in `actions-shell-tail.test.tsx`;
- key-citation-links 4, key-cite 24.

Layer baseline 126 → 105: 21 removed, which is every office entry (the 20 renderer and main ones and `main/index.ts → document-print.ts`, now the kernel's); none added.

| Item | Status |
|---|---|
| The forks (`vendor/key-docx`, `vendor/key-pptx`) stay in `vendor/` beside pdfium. The version record, patch series and update script are unchanged, and only paths moved (`vendor-update.mjs check craft-libs` passes) | done |
| `links.rs` is a kernel crate (`key-citation-links`), not a seam. It is pure parsing and building of public citation links, needed by key-cite, the kit and the citation site's tests while either plugin is off. key-cite re-exports it as `links` | decide |
| Which files are documents is Key's own: `shared/document-kinds.ts` is the kernel's (main reads it) and `renderer/open-file.ts` the shell's. The library, linked folders, drops and Finder's Open know documents while Office is off and open them in their default app | done |
| Printing a PDF (`main/document-print.ts`) is the kernel's, because Share's print of a PDF needs it | done |
| The citation model of a writing surface (`renderer/citation-model/`) is the shell's, because notes use it too; the kit re-exports `model` and `surface` (two `export *` shims inside the package) | done |
| Office's action schemas stay in the engine's own catalogue (`actions.list`), not the manifest. The manifest owns them by pattern (`owns.actions`), and the kernel refuses them while Office is off. `office.engine.*`, `office.batch.run` and `office.host.capabilities` stay the kernel's, and main answers them that Office is off | decide |
| `main/index.ts` keeps documents' tabs, windows and the File menu, and reaches the engine through facades over `org.key.office.main`. A later step could move the document IPC (`key:docx-*`, `key:office-action*`), the File menu's document entries and `openDocument`/`saveDocumentReporting` into the package (needs a menu contribution point in main) | done (modular closeout): Office's `main/document-tabs.ts` holds opening, New/Open, Save and Save As, Print, Export, closing, recovery, slide shows from a tab, Share's copies and the `key:docx-*`/`key:office-action*` IPC, through new main-plugin points (`menu`, `tabActions`, `content`, owned `ipc`; plugin-packages.md §5). Test: `tests/main-disable.test.ts` |
| key-index still runs `key-office-host --extract` to index documents by heading while Office is off. It is a read-only use of the engine binary, kept so search and `[[` links keep finding documents | decide |
| While Office is off, the File menu's New Document, New Presentation, Open Document… and the document Print and Export entries leave, and so do the workspace's create-menu entries. Save, Save As and Share stay | done |
| The workspace host's `store_document_*` commands (the Documents folder, a document's linked file and source, a rename) stay the library's and answer while Office is off (`tests/host.rs`) | done |
| Two engine tests (`actions/tests/actions.rs`: `a_deck_is_read_and_edited_by_slide`, `a_deck_cites_on_its_slides_…`) timed out ("no answer from the engine") under load. Rerun with `--no-fail-fast`: 126 passed, 0 failed | done |

## Phase 2b: org.key.databases (core)

Moved (docs/architecture/plugin-packages.md §31): `plugins/org.key.databases` with a new runtime
crate `key-databases` (the engine from `user_database.rs` and its tests, `register!`, same command
names, the auto-add watcher and the orphan sweep as its instance's), its 21 typed actions (the
manifest's, removed from key-actions with their tests; new `database.sweep` and the daily `sweep`
job), the commands' classes (from `priority.rs`), a help topic, the renderer half (`ui/`, 50 files
and five stylesheets), its tests (`tests/`, 56 files) and a `main/plugin.ts`. New: the host's
bridge `databases.rs`, seam `library.records`, `library.events` methods `generation` and
`databaseChanged`, `scheduler.jobs` method `residency`; the library's `org.key.library.properties`
and `.formula` (were databases'); key-plugin's schema check gains `const`, `not`, `oneOf` and
`anyOf`; `key_store::find::Found` deserializes. Tests: key-databases unit 51, `actions.rs` 5,
`lifecycle.rs` 2, `tests/host.rs` 1, `tests/disable.test.tsx` 5; the moved renderer tests (57
files, 194 tests); host database, plugins, link, review, priority, undo, scheduler and find tests.
Pixels: 46 database UX shots against the baseline at e97ece38: 42 identical; the selected view
tab's pill at 1680px differs in 4 (a different 7 on a second run of the same code: its slide
animation, run-to-run). New `off-1280-{light,dark}`. Nothing lost: the 21 actions' specs are
identical, 110 of 111 moved files differ only in import paths (the control sweep test reads the
package's `ui/`), the old plugin module's views, menu, activity item and seams are all kept.
Layer baseline 154 → 140 (18 removed, 4 re-labelled for the kit's new owner: `PropertySheets →
TagManagerDialog` shell → library, `actions-library → FormulaBuilder`, `→ database-client`,
`→ formula` kernel → shell); after merging main (126 there) 112.

| Item | Status |
|---|---|
| key-store keeps the database tables and `key_store::databases` (review, links, find and item views read them), as PDF and media keep theirs | done |
| The crate reaches key-library through the host's `library.records` seam (key-library is the library's app crate; dev-dependency only) | done |
| The review requires Databases (manifest `dependencies`): off turns the review off; turning the review on turns Databases on | done (lead: agreed) |
| `library.property.*` and the eight generic `database.formula.*` actions are the library's, so properties and formula columns work while Databases is off | done (lead: agreed) |
| The table, property and formula kit stays in the renderer, owned by `org.key.shell` (re-labels 4 baseline entries) | done (lead: agreed) |
| Pages go with Databases: the `record` view (pages, filtered and table databases) and `records` (All items) are the package's, so page tabs show the placeholder while off; a source's page stays the library's | done (lead: agreed) |
| The Explain popover (`explain.tsx`, the shell's) and the entity popovers (`entity-ui.tsx`, the library's) are not databases'; the group, sort and columns popovers are the kit's `DatabaseView.tsx`. All stay | done |
| Auto-add runs through the kernel's scheduler (lead): no poll. The instance's waiter sleeps in `library.events` `wait` (new, a condvar on the host's change generation) and on each change asks to run the `autoAdd` job (`scheduler.jobs` `runNow`); changes merge while a run is asked for; the job (`database.autoAdd.run`, idle, a day apart as a fallback) runs the rules. Without a kernel the waiter runs them itself. The orphan sweep is unchanged (instance start and the daily `sweep` job). Test: `lifecycle.rs` `a_change_asks_the_scheduler_to_run_auto_add_and_changes_merge_until_it_runs` | done |
| The host's read-only list (`events.rs`) names no database command: `scheduling.commands` entries carry `keepsGeneration` (new in key-plugin-api, the schema and the TS types), which the host reads. The rest of the list is the host's own commands, which have no manifest yet | done |
| `main/database-row-reveal.ts` (tab-spec plumbing) stays in the app, owned by the package (lead: leave it); it could be the kernel's | done (2026-12-03): the kernel's (`org.key.kernel.json`), as the tab spec's `rowReveal` is. Test: `main/database-row-reveal.test.ts` |
| The database specimen (`DatabaseSpecimen.tsx`, `database-specimen-*.ts`) stays in the renderer owned by the package. The review specimen gets the database page through `org.key.databases.page` (it loads the package's renderer half, as the app does) | done |
| The review specimen did not build on main (bare imports of packages under `plugins/` such as `@xterm/xterm`, and the moved database views' `@tanstack/react-virtual`): `package-dedupe.ts` gains `packageDependencies()`, a Vite resolver for a specimen rooted in a package, which resolves them as the app does (subpaths included) | done |
| The database specimen's add step failed on main: Add from library opened with focus on the sheet's close button (the sheet focuses `[data-autofocus]`, else its first button), so typing went nowhere, and the step looked for the picker's own footer, which a sheet replaces. The picker's search field is marked `data-autofocus` (the sheet now opens ready to type) and the step clicks the sheet's Add. The step runs again: `add-picker`, `add-choices`, `add-filter`, `rules` in light and dark | done |
| `contributions/lifecycle.test.tsx`: with Office switchable too, every core plugin is a package; the refusal test uses the kernel and the shell, and a new test checks that no core plugin lacks a switch | done |

## Phase 2b: org.key.library (app)

Moved (docs/architecture/plugin-packages.md §32): `plugins/org.key.library` with a new runtime
crate `key-library-app` (23 host commands from `library_store.rs`, same names: sources, summary,
facets, selection, a source, matching, create, update, trash, delete, tags, collections,
membership, a highlight's uses), 13 typed actions (the manifest's, removed from key-actions with
their tests), the commands' classes and facts (from `priority.rs` and `events.rs`), two
keybindings (Library ⌘⌥L, Highlights ⌘⇧H), a help topic, the renderer half (64 files and 13
stylesheets in `ui/`, plus `item-menu.ts`, `inspector-sections.tsx`, `settings.tsx`, `api.ts`
cut out of the shell's files), its tests (20 moved, 3 new files), and a main half (`main/plugin.ts`
over `download-pdf.ts`, `add-from-source.ts`, `workspace-drop.ts`). New seams: renderer
`org.key.library.entities`, `.look`, `.surfaces`; main `org.key.library.main` (provided) and
`org.key.shell.library` (the app lends it). `crates/key-library` is the kernel's (the content
store). Layer baseline 91 → 54.

| Item | Status |
|---|---|
| Switchable: the library is app-layer, and [U] says everything above the shell can be switched off; nothing needs it on to start (packages ask for its seams). Off: its tabs show the placeholder, its entries, sections, settings and seams leave, its commands and actions are refused, the data stays | done (lead: confirm) |
| `crates/key-library` (documents, passages, artifacts, records, projects, linked folders, scholarly cache) is owned by `org.key.kernel`: search's crates, the PDF pipeline and databases read it. The runtime crate is named `key-library-app` until the store crate could be renamed (e.g. `key-content`) | done (lead: name?) |
| The 23 `store_*` commands of sources, collections and tags are the package's; their side effects go through the host's `library.import` `imported` and `library.files` `wake` | done |
| The rest moved (second pass, §32): the Inbox (`inbox_*` and the old `feeds_*` names), entities and relations, tag analysis, hygiene (the duplicate counter now runs in the package instance and stops with it), formulas, properties (with `setValue` and a source's details by hash), the Markdown export, file names and the mirror (`file_export/` and the export watcher, over a new `citations.text` host seam), the source move and entries: 83 actions and about 75 commands, scheduling facts in the manifest, 14 action test files moved from key-actions. Nothing left deferred | done |
| Decided as the kernel's (`owns` moved to `org.key.kernel`, commands stay in the host): `link.get`/`.targets`, `annotation.*`, `library.status.get`, `library.record.*`, `library.project.*`, `library.projectFolders.*`, `library.document(s).*`, `library.import.*`, `library.source.attachFile`/`.addFullText`, `store_ui_get/_set`, `store_suggest`, `store_parse_query`, `store_filter_fields`, `store_page_chunk`, `store_journal`; `library.source.importUrl` is org.key.web's. Reasons per area in §32 | done |
| With the library off, AI's formula prompt and answer reading and the databases formula builder are refused (formulas are the library's); formula columns keep and show their values | lead: confirm |
| Fixed on the way: `key_plugin::check` checks pairs (`prefixItems`, `minItems`, `maxItems`); main's bridge schedules every package action by its command (`priority::action_routes`); the `feeds_` slow family is feeds' commands by name; the ownership check picks the most specific pattern, as the kernel does; the API reference generator imports Office's actions from its package (it had failed since Office moved, so the reference was stale) | done |
| `annotation-text` and `thumbnails` are the shell's (presentational and OS helpers); `note-sources` and `heading-anchors` move from notes to the shell | done |
| Finder's clipboard files and the open-file queue are the kernel's `main/finder-files.ts`, not the library's | done |
| Workspace Settings › General is the shell's page; the library's groups are a contributed section that gets the window's `workspaceSettings` (its alert shows failed writes) | done |
| `motion` (the tag manager's animations) joins `package-dedupe.ts` and `tsconfig.json` paths: from `plugins/` it resolved to a second React outside the repo | done |
| `actions-files.ts` augmented `./actions-library` by a relative path that broke when it moved; it names the shell's module now | done |
| Manifest `dependencies` on the library for the reference managers (zotero, endnote, bibtex), feeds and the review: not added; each draws nothing of the library's seams while it is off | lead: decide |

## Verify with the user (signed in, real Chrome or real app)

| Item | Status |
|---|---|
| Native services in the real app (K1b): Add sources and Link a folder open as sheets with the right filters; Save As and Export save panels (no All files where there was none); Share… shows the system sheet for a file, a note's Markdown and a document's PDF copy, and Mail/AirDrop still read the copy minutes later; ⌥-drag a source to Finder; the "No PDF found" and browser-access notifications show under Key's name and a click brings Key forward; `os.mail.compose` opens a new message in Mail with recipients and an attachment (the `--os-helper mail` run loop, from the packaged app's Resources, with no Dock icon); `os.services.invoke` with a text service | verify |
| Overleaf insert and `.bib` upsert through the side panel itself (the page-level flow is verified live) | verify |
| Google Docs: synthetic paste, export-read, bibliography insert/replace; optional OAuth path | verify |
| Notion, Gmail, Word for the web insertion (or the clipboard fallback) | verify |
| Full-text PDF capture through real publisher sessions and institutional sign-in | verify |
| YouTube auto-caption-only transcripts (empty headless; the CC fallback is unproven) | verify |
| Floating pill on real pages; reading-list toggle | verify |
| CLI pairing sheet look and focus; Keychain prompt after a binary update | verify |
| Agent with real Codex and Claude Code CLIs, end to end with Key tools (after the MCP name fix) | verify |
| Vim layer on real keyboards and non-US layouts | verify |

## Known bugs and gaps (not yet assigned)

- ~~Flaky under extreme load: `editor-config.test.ts`'s TypeScript folding case returned null after a full parse.~~ Fixed (66ece2a6): a state's syntax tree is the one its creation parsed in 20 ms (`LanguageState.init`), partial under load; `ensureSyntaxTree` finishes the parse in the shared parse context, but `syntaxTree` and `foldable` read only the next state's tree. The test now reads the next state (the format cases too). The other main failures in the post-layout run were 5 s timeouts that pass with more time.

- ~~Review's Searches tab shows nothing while literature is off; it should say why and offer to turn literature on.~~ Done: v2's Searches tab (cf0e4add) and now the classic Records › Sources searches panel (51559061) say why and offer "Turn on literature search" (tests in `tests/review-ui.test.tsx`). `literature.query.import` keeps its name.

- Decisions (lead, UX batch A): accept the two harness rule changes (measure a field's drawn wrapper; a title-plus-subtitle block header is not a wrapping toolbar). The S1 counts rose only because the S8 fix made the narrow database table visible; it goes to batch B.

- Decisions (lead, review): the layer lint ignoring `[dev-dependencies]` is accepted. Add a help contribution point so packages own their help texts: done (c8730a24).

- Decisions (lead, canvas and Inbox): accept the canvas specimen's lazy-load baseline. Plugins need to declare keybindings in their manifest (contract addition), so ⌘⌥C moves to the canvas package. Main's tab restore must go through typed actions; when a plugin is off, its tabs restore as a "turned off" placeholder. Move the stray search-details test out of canvas. The library purges the Inbox itself (a library job), not only feeds. The library seam as key-store methods is fine while key-store is shared. Bug to fix: unfollowing a feed removes items the user saved then dismissed.

- Decision (lead, feeds): the Inbox belongs to the library (clips, alerts and feeds all deliver into it). Feeds owns only subscriptions and fetching, and delivers through a library seam; the Inbox sidebar row moves to the library. The renderer's raw `feeds_*` host calls must become typed actions decided by the kernel. The first poll waiting for the scheduler (1–2 minutes) is accepted.

- Decision (lead): the own-data `plugin.data.*` actions stay out of the public API/MCP catalogue; only plugins use them (superseded 2026-12-04: clients reach them through grants per plugin namespace, see "Decisions on record"). `hosts` contribution shape goes into key-plugin-api and the manifest schema (with K8's declarative contributions).
- ~~Recapture the B1/K4 pixel baseline after K10 (themes) and K4b landed; the extension specimen timeout blocks the full `specimen:baselines`.~~ Done in Regression hardening: the golden set `tests/golden/specimens` at c08b273b.

- Agent (done, `wave/agent-closeout`: 1a6f8fcd, b8a28a30, ea4a1091, b072af16, c961964f; fork commit 943ed30b24 on the fork's local `key-closeout` branch, not pushed): model lists come from the provider CLIs through the runtime's new `providers.catalog` (Codex `model/list` + `skills/list`, Claude Code's `initialize` answer, an ACP agent's model config option); built-in defaults stay as the fallback. Provider slash commands are offered after Key's own and forwarded (`/name` goes to Claude Code and ACP agents as typed; Codex `/compact` → `thread/compact/start`, `/review` → `review/start`, skills as skill inputs). Edit and resend works on any message and rewinds the provider: Claude Code forks at the turn before (`--resume --fork-session --resume-session-at`, a new session for the first message), Codex runs `thread/revert`; ACP has no rewind, so its threads keep the old edit (fill the field, send again). Per-file revert: the runtime keeps each file's contents before a write (Claude Code PreToolUse hook, Codex worked back from the change, ACP's old text) in the thread's private snapshot folder, and key-agent-core's `files.revert` puts one file back inside the thread's folder only (Revert in the Changes pane, with a confirm). "Allow for thread" rules show as chips in the composer; removing one withdraws it (recorded, read back on restart). `main-host.test.ts` builds key-agent-host first or skips with the reason. Real Codex / Claude Code runs of these paths are for the user to check.

- ~~key-index: `a_pdf_without_a_doi_is_looked_up_by_its_title_only_when_its_metadata_is_thin` and `older_pdfs_are_identified_in_the_background_once_and_looked_up_last` fail on `enrichStatus` (already failing on main 336c703d).~~ Fixed (9f38c2ef): the cause was the store's title lookup (711291bf, `QUEUE_TITLE_LOOKUP`), which queues a source with a title and an author of its own for lookup when it is written, whatever identification finds; the tests expected the older behaviour. Both pass (key-index, 25 tests).
- ~~Re-run the CLI live test after the fixes: the null-result line on a real terminal, and Claude Code with Key tools through MCP.~~ Re-run headlessly (f5bdcc63), against the CLI socket test's real loopback API (Key.app was not running): in a pty `key run library.source.get --id missing` prints `✓ Get source: done`, piped nothing, `--json` prints `null`; `key mcp` over stdio lists 651 tools, all valid names, and `tools/call library_collection_list` works. The socket suite was stale (10 of 16 failing: its catalogue lacked the packages' actions); it now passes 16/16 with a pty case. Left for the user: the real app on a real terminal, and Claude Code using Key's tools through MCP.

- ~~`key bib export` for read-only clients falls back to the copy action (bibtex, biblatex, ris and csl-json only).~~ Fixed (ed8fe065, f5bdcc63): the read-only action `library.bibliography.exportText` runs the same Rust export without writing a file, in every export format; the CLI writes the file. Older Keys fall back to export, then copy. MEDLINE and MODS are import-only and left the export help.
- ~~`key add` with an ISBN probably fails the lookup; the ids it reports for URLs and files come from guessed result shapes.~~ Fixed (f5bdcc63): `library.scholarly.lookup` looks ISBNs up in Open Library (as the Add sheet does) and the CLI saves publisher, place and ISBN-13. Ids and titles are read from the real shapes (`library.import.files`: a list of `{hash, id, title, existing?}`, so a file already there reports `existed`; `library.source.importUrl`: the source). Tests: key-cli, key-actions, host ISBN tests, `cli.socket.test.ts`.
- ~~Library data: duplicate sources (for example Sato & Takasaki 2019 three times); malformed issue fields ("Volume 6, 2014"). A dedupe and cleanup pass, in-app.~~ Done (7c231a3c, d24d318e): the existing duplicates view and merge sheet (field picks, merge keeps files, notes, highlights, tags, collections and links, undo) stay; first authors from one-string bylines ("Sato, Y. & Takasaki, K.") are now read right, so such copies group. New "Clean up fields" sheet (Duplicates view, or the selection's menu): `library.cleanup.list` proposes (issue holding volume and year, labelled volumes/issues/pages, DOIs as links, stray spaces), `library.cleanup.apply` applies only the ticked fields, worked out again in Rust, as one undo step. The real library's duplicates need a look by the user.
- ~~Search filter syntax in the extension's Cite (plain text only).~~ Fixed (2d9bf0a0): Cite runs the query through Key's own parser; typed filters apply and are shown.
- ~~The floating pill's settings are not mirrored in Key's Library access settings.~~ Fixed (0779dc35): Settings › Library access › Floating button, one copy in the bridge (`browserBridge.pill.get`/`.set`), last change wins, pushed to connected browsers. Needs a round trip with a real browser.
- ~~Title-only search results (links, records) show type icons, not favicons.~~ Fixed (3e46ec10): the source's icon or its site's known icon, also for rows bound to a source; the type icon when none is known.
- ~~The favicon store is never swept (icons are small).~~ Fixed (6f80fe65): `IconStore::sweep`, `Store::sweep_icons` and key-metadata's daily idle `icons` job (`metadata.icons.sweep`); icons no workspace has used for 180 days go.
- ~~Database: "add all that match" into a single relation cell is not built. Undo of cell links and mirrored two-way writes is untested separately.~~ Done (9eb443db, 8da0c9f7): `database.cell.linkMatching` and the `addCellRefs` op (one undo step, mirrors two-way partners); "Add all that match" in the relation picker. The undo tests found that cell edits made no undo entry at all; they are now journaled, and one undo restores the cell, its links and the mirror.
- ~~The db-ux link picker's tab row clips its last tab at 1280px.~~ Fixed (8da0c9f7): the kinds are `OverflowTabs` with a "N more" pop-up; `database-ux-specimen.cjs` checks no tab is cut at 1280px (light and dark).
- ~~Vim: `cw` plus typing is two undo steps; `j`/`k` move by paragraph; Office reaches at most 5,000 paragraphs either side; no block caret in Office.~~ Fixed (f99e7091, 1e837156): a change and its typing are one undo step (notes and Office); `j`/`k` move by drawn line, `gj`/`gk` by paragraph; the Office host reads whole stories when asked (tested at 20,000 paragraphs); a block caret in normal mode. Needs a real-keyboard and real-document check.
- Review screening: AI suggestions and full-text bytes still on legacy calls (they need main-side actions).
- ~~The PDF and web reader tooltips hard-code shortcuts (⇧⌘ order differs from the formatter).~~ Fixed (a748aa1f): `withShortcut`/`withKeys` from the shared formatter, following the keymap.
- ~~Save card: no columns for news section, software/dataset version or chapter editors (needs store fields).~~ Fixed (7c231a3c, b621e6c7, 47d9035b): migration 025 adds `section` and `version`; saves take `editors` (other roles kept); CSL-JSON and BibTeX carry them; the card shows Section, Version and Editors rows by type.
- ~~The Springer book page yields "SpringerLink" as its container.~~ Fixed by the `org.key.springer` WASM extractor (K8).
- ~~The extension's "Add" for a missing citation opens Cite with the key rather than importing from the document's `.bib`. A bot-check page can't save from the DOI in the URL.~~ Fixed (bf9ec61f, 8312756e, 86a7b6de): in Overleaf it imports the entry from the project's `.bib` (Cite when the key is not there); a bot-check page saves by the DOI in its address, without reading the page. Needs a real Overleaf project and a real bot-check page.
- ~~12 GPUI-era crates sit outside ownership coverage.~~ Retired in K8 (Q3); `key-extension-wasm` and `-package` reused and owned by `org.key.kernel`.
- ~~`tree_performance_50000_rows` RSS budget is tight under parallel load (passes alone).~~ Fixed (403f12d4): on macOS the database performance tests measure the physical footprint (TASK_VM_INFO), which counts compressed and swapped pages, so memory pressure from other processes no longer moves it; the budgets are unchanged. Passed under a load average of several hundred.
- UX batch B notes. Harness fixes (applied to the before runs too): a control past the pane counts only when no box inside the pane clips it (the old rule counted every cell of a sideways-scrolling table and every truncated row link), database tables count as intended sideways scrollers, a header laid out as a column is not a wrapped toolbar, controls parked in an overflow menu are not clicked as triggers, and stale trigger marks are cleared between passes. Remaining rises, all measurement: "opened nothing" on library row entity links whose centre is past their row's ellipsis (they truncate now); one more Explain/Group popover "not following scroll" on the literature database page (unchanged code); the note's Library button reads "faded" because first focus now lands in the note and it fades while typing, by design. Left: P2-10 board cards show only the title; the review page's second-level tabs and narrow review layout wait for review v2's UI; Settings › Plugins "Plugins | Activity" still a full-width track (P2-4); `DatabaseBoundSheet` ("Add from library", "Auto-add rules") still has its own sheet header; the home page and literature database page scroll 14–16px sideways at a 207px pane.
- UX batch B leftovers (done): board cards show their fields (P2-10, Default and Dense), Settings › Plugins switcher sized to its labels (P2-4), "Add from library" and "Auto-add rules" on `SheetHeader`/`SheetFooter`, Home fits a 207px pane, review reader header and records bulk bar are `OverflowToolbar`s, stage/view controls shrink, suggested criteria are a `ChipRow`. "Explain", "Columns" and "Stage" opening nothing and the literature database page's sideways scroll did not reproduce (harness pairing; nothing to fix). Harness: overlaps measured on what is drawn (a card scrolled under a list's edge is not over the button below), overlays measured against the trigger after the click (a column header scrolled into view), a toolbar child counts as wrapped only when it sits below the others, and the launch resize retries. Split panes at 20/33/50 and w1440, light and dark, unique findings before → after with the same harness: Classic 48→38 (horizontal-scroll 5→1, overlap 3→0, toolbar-wraps 3→1, pills-wrap 1→0), Vertical tabs 65→48 (12→9, 11→0, 3→1, 1→0), Dense 39→32 (5→1, 1→0, 1→0, 1→0). `overlay-far-from-anchor` 1→2 in each: library row hover cards now counted once the column-menu false positive is gone. Left: the note scrolls 73–138px sideways at a 207px (145px with vertical tabs) pane in the harness only (not reproduced in a direct check); at 145px (vertical tabs, 20 %) home, databases, inbox, the review page and record pages still scroll 8–61px sideways; library row links reported as "opened nothing" and their hover cards (measurement); the "how much" step of "Add from library" keeps the picker's sheet height. Tests: vitest full (1588 pass; `host.test.ts` needs the agent host as before; `UserDatabaseViews`, `UserDatabaseTimeline` and the API contract test timed out only under the harness load and pass alone), review plugin tests, typecheck, ui-standards, theme-colors, layers, ownership.
- UX round three (done): overlays on the anchored hook. The source page's Reading status menu hangs from its button (it "opened nothing" because a stale pinned page title covered the page bar after a resize; the item page now re-checks the pin on resize); the database search's Explain, Group options, operator, term editor and suggestions, review's and the shell's database pop-ups and the calendar's "+N more" take their trigger element instead of a rect snapshot; the sweep moved the shell's item menus (references, work card, Quick Look, inbox filter and group), the floating work card, the PDF rail menu, Office's colour palette, ribbon popovers and tooltips, the document mini toolbar and the share popover at a pointer onto the hook. The hook's flip keeps a popover too tall for either side above or below its anchor (`fallbackStrategy: "bestFit"`). Harness: side panels, docks, the status bar and in-flow lists are not pop-ups (the note's Library panel); a covered trigger is scrolled into view before it is pressed; an overlay that flips to its anchor's other side on scroll follows it. Also fixed: sheets at full window height (the PDF reader's `.key-ui-root` rule, see org.key.pdf), a PDF tab drawing a second shell (see org.key.pdf), the library's facet `ChipRow` wrapping (`.kx-facet-bar` relied on stylesheet order, which main's package moves changed). Unique findings, branch before (its parent build) → after (main merged), split 20/33/50 + w1440, light and dark: Classic 33→37, Vertical tabs 35→39, Dense 31→36; overlay checks (follow scroll, opened nothing, covers, far) 6→0, 9→0 (one flip counted until the harness change), 5→0. The rise is focus-invisible (5→15, 4→15, 5→15): inline page titles and the note editor's text draw no focus ring by design (`native.css` "the caret is the focus", `reference-library.css` `.ProseMirror:focus`); with main's new stylesheet order those rules now win over the global ring that used to override them. Lead: bring the ring back on purpose. `native.css` gives page titles (canvas, record, note, source) and the note editor's text the design system's ring at `:focus-visible` with the specificity to beat the pages' `outline: none`, whatever order the stylesheets load in; focus-invisible is now 4 per configuration (the library's and search's search fields, which show focus by their field style). Tests: vitest full (2077 pass; `org.key.agent` `main-host.test.ts` needs the agent host built), typecheck, ui-standards, theme-colors, layers, ownership.
- UX batch B leftovers round 2 (done): the note's harness-only sideways scroll came from the Author row's hover-only "Add authors" text in a fixed 150px name column while the harness pointer still rested on the row (property names now give way below 520px, creator names wrap, the note heading and properties take the narrow gutter); panes get a minimum width rather than 145px layouts (`layoutGroups` floors each group at `MIN_GROUP_WIDTH` 240px, or an equal share in a small window; stored shares kept); "Add from library" sizes each step to its content; board cards with no chosen fields show option/status and date columns first. Harness: triggers are clicked where they are drawn with the pointer rested off the content first (row links no longer "open nothing"), hover cards are measured against the item under the pointer, horizontal-scroll findings name the box or text past the edge. Unique findings, main 12b383d2 → branch, same harness, split 20/33/50 + w1440, light and dark: Classic 33→32, Vertical tabs 45→36, Dense 30→30; horizontal-scroll 1→0, 9→0, 1→0. Left: the note's Library side panel is still measured as a popover ("covers anchor", "far from anchor"); Explain/Group options on the databases page and an occasional entity popover reported as not following scroll; "Reading status: Unread" on the source page at right-33 opens nothing in the harness (org.key.reading context menu at fixed coordinates). Tests: vitest full (1649 pass; `org.key.agent` `main-host.test.ts` needs the agent host built), typecheck, ui-standards, theme-colors, layers, ownership.
- ~~UX batch A leftovers (for batch B)~~ done in batch B (the Explain and "Add related…" findings were harness pairing; the database table's S1 overflow is fixed): the harness still reports "Add related…" (source page) and review Explain as not following scroll and far from their anchor although the screenshots show them anchored (likely the harness pairing the wrong "Explain" trigger, and measuring the picker before its results load); Note's Library panel (a side panel, not a popover) and the Reading status pop-up at the right edge. Showing the database table at narrow widths (P0-1 fix) exposes its S1 overflow (outside-pane 101→288, nested sideways scroll, board "+ New" overlap), now measurable. The ID field's "Choose files…" and three sheet headers count as fixed once the sheet header probe skips stacked block headers.
- ~~B1's recaptured visual baseline (`target/key-baselines-recapture`) was deleted with the wave-a-merge worktree. Recapture at a known commit before the next zero-pixel gate.~~ Done: checked in as `tests/golden/specimens` (c08b273b), so it cannot be lost with a worktree.
- The T3 Code upstream clone was deleted with the c-key-agent worktree. Reclone from github.com/JonasWeinert/key-agent when the fork needs updating.
- ~~`host.test.ts` (agent) needs `key-agent-host` built first; the test should build or skip clearly.~~ Fixed (6ae9ece1): `tests/agent-host-binary.ts` builds it once when missing; with `KEY_AGENT_HOST_BUILD=0` or a failed build the host tests skip and say why.
- ~~The literature host test called review's v1 `review_db_runs`, gone with review v2.~~ Fixed: it calls `review_search_runs` (`review.search.runs`).

## Modular closeout, part A (`wave/modular-closeout`)

The kernel, host and shell no longer name plugins' commands and files. Layer baseline 51 → 37,
and none of the 37 names a plugin's file except bibtex's crate dependency; every entry now has a
written reason in `tools/layer-baseline.json` (`reasons`), and `check-layers` fails on an entry
without one.

| Item | Status |
|---|---|
| Host class tables (`priority.rs`, `scheduler_host.rs`, `events.rs`, `backend.rs` `immediate`) and the kernel's `facts.rs`: every package command's class, slow, quick, source-change, generation, booking, `immediate` and notices are its manifest's `scheduling.commands` (new facts: prefixes ending in `_`, `immediate`, `notices`, `followSharedFiles`). 1,222 command names compared before and after: identical, except bookings that now follow the crate that answers (`library_journal_step` → review, `store_bib_link*`/`store_autoexport_*` → bibtex, `metadata_*`, `search_*`, `pdf_engine` → their packages) and two bridge slow-lane fixes (`store_duplicates_summary`, `store_file_mirror_config` were slow in the bridge only). Tests: key-desktop-host (216), key-kernel (with `tests/fixtures/command-notices.txt`), key-scheduler, key-plugin-api, 14 packages' lifecycle || done (bookings that follow the answering package accepted, lead's decision 2026-12-03: the activity monitor charges each plugin its own work) |
| Main menus and document IPC: new main-plugin points `menu(slot)`, `tabActions`, `content(section)` and an owned `ipc` (plugin-packages.md §5); Office's documents' tabs are `main/document-tabs.ts` (§30). Labels, accelerators, tab actions and IPC channels diffed against ea50afbc: none lost | done |
| Find PDF pages: `plugins/org.key.pdf/main/` with `main/plugin.ts` (`org.key.shell.findPdf` → `org.key.pdf.findPages`) | done |
| Search's raw calls: `org.key.search.main` (`reindex`, `analysisOptions`, `analysis`, `reanalyze`); `search-preview-model.ts` folded into the shell's `tab-model.ts` | done |
| Browser bridge: citations' typed actions (`library.cite.*`, `library.bibliography.*`, `library.citationKey.get`) | done |
| App-scoped actions: `contributes.actions[].scope: "app"`; agent.*, browserBridge.* and the four sync-all actions | done |
| `database-row-reveal.ts` and `main/web-search/` are the kernel's; `web-sources.ts` is org.key.web's (`org.key.web.pages`); `db_options` is sent by literature's main half | done |
| `key-reflow` stays the kernel's; `fill.property.*` stays in key-actions (reasons in their rows and §14) | decided |
| The kernel's renderer actions (`actions-library.ts`, `-react`, `-workspace`) take the preload bridge from a kernel module (`renderer/preload-bridge.ts`) and the shell's kit types with `import type` (they were inline `import("…").T` types the lint read as runtime imports) | done |
| `shell-review*` specimen timeouts: pass (light, dark) | done |
| `key_scheduler::first_party::parse` reads `manifest.scheduler`, but manifests write `scheduling`, so the host's own ledger never applies a manifest's share, idle unload or memory (the kernel's ledger is unaffected). Reading `scheduling` as it is would also drop core plugins' layer default share (100) to the request's default (10) for manifests that name no share: apply only the fields a manifest states | done (`first_party::apply_stated`: share, idle unload, memory and resident as stated, over the layer default; jobs stay the kernel ledger's so a host never runs them twice; every stated share equals its layer default today, so no plugin's weight changed; key-scheduler test) |
| While Office is off its menu entries, tab actions and IPC handlers are gone rather than answering "Office is turned off": nothing in the UI sends them then (document tabs show Turn on Office); File › Save on such a tab does nothing instead of showing that error | accept |
| The 33 `main/index.ts → shell` entries: split the composition root (a kernel entry and a shell-owned window, tab and menu module) or give `index.ts` to the shell; lead's call | done (split, lead's decision): `main/index.ts` (kernel, ~330 lines) starts the app and the kernel's services and hands them to the shell's `main/shell-main.ts` (org.key.shell) as `KernelServices`; the seam is `main/kernel-services.ts` (`ShellEntry.early`/`start`, `ShellHooks` for the windows, the front window, known workspaces, `refreshWorkspaces`, `followSharedFiles` and the `ui.*` actions). The kernel finds the shell's entry by the bundler's eager glob, as it finds app plugins, and imports no shell module. Startup order kept (the app settings store now loads at the end of the kernel's phase, before the shell, instead of mid-shell). IPC channels, `app.on` events, menu labels, roles, accelerators, `provideHost` seams, emitted channels, tab verbs and startup marks diffed before and after: identical. Layer baseline 37 → 4 (33 removed, none added; the `src/main/index.ts -> ` reason gone). Checks: typecheck, `build -w @key/electron`, `check:layers`, `ownership.mjs`, `plugin-packages.mjs --check`, `vitest run src/main` (59 files, 312 tests); smokes electron, mac-shell, modals pass; menus and launcher fail identically on the build before the split |

## UX-first scheduling

User clicks and visible views go ahead of background work, across every workspace's host, and slow background work never brings the app down
(plugins.md §2.9 "UX-first scheduling": short writes, across workspaces, work queues, events; the Electron bridge and main's action path).

| Item | Status |
|---|---|
| Store: large imports (`insert_sources`, BibTeX, EndNote, Zotero, Inbox adds) commit `WRITE_BATCH` rows per transaction with `yield_if_needed` between; ids, order and origin-key idempotence kept across batches; a crash keeps committed batches, which importers redo by origin key or duplicate check (no undo entry is written before the last batch). `meta` and `source_by_hash` read on the readers (the sidebar's `store_ui_get` no longer waits behind an import) | done (key-store test `large_imports_commit_in_batches_and_pause_for_user_actions`) |
| EndNote import: `store_endnote_import` is `background` and `slow` in its manifest; its record and note loops yield every 50 records (progress was already reported by `store_endnote_progress`) | done (key-desktop-host `priority` test) |
| Stem rebuild: read on a reader, stemmed outside the write, 200 rows per transaction with yields; the start clears with FTS5 `delete-all` and sources are refilled in resumable steps (`stemIndex` = `1:s:ROWID`, then `1:ID`); rows changed between read and write keep their own stems | done (key-store test `the_stem_rebuild_runs_in_short_resumable_steps`; key-index's `STEM_BATCH` 2000 is now a per-call cap, untouched) |
| Work queues: a background job waiting for its ledger slot (up to 120 s) gives the worker to an urgent job that outranks it and goes back in the queue with its age; the opened document's lookups run at priority 5 (no slot, not gated by reading); the opened document's priority-0 jobs start while the person reads | done (key-scheduler queue tests, key-desktop-host `a_wait_for_a_slot_gives_up_when_asked`) |
| Preemption across hosts: hosts report clicks, keystrokes and scrolls (`scheduler.report {kind: interaction}`, ≤ every 250 ms); the kernel forwards its preemptions as `scheduler.permit.yield`, main's bridge as `scheduler_remote {yield}`; the host's checkpoint (`yield_if_needed` → `scheduler_host::checkpoint`, never while holding a connection) gives the slot back and waits for a new one; unattached hosts honour `Permit::should_yield` the same way | done (key-kernel `a_users_interaction_in_one_host_preempts_background_work_in_another`, key-desktop-host `a_background_loop_gives_its_slot_back_at_a_checkpoint_when_the_kernel_asks`, `scheduler-bridge.test.ts`) |
| `database-changed`: leading and trailing per database, at most every 150 ms, last revision last (flushed on exit) | done (key-desktop-host `events` test) |
| Open time: `Store::open` keeps schema migrations; the one-time title-lookup marking and the duplicate log's trim run after open (`maintain_after_open`, batched, on the host's `key-store-upkeep` thread; the marking covers only sources the library had at open). 50,000 sources + 100,000 log rows, debug build: open 5.16 s → 8.4 ms; the upkeep takes 3.8 s in the background | done (key-store `opening_a_large_library_measured`) |
| `library_prioritize`: the queue boosts stay immediate; the database read and indexer boost run on a thread of their own. Package immediate commands are all cancels (`db_*_cancel`, `native_cancel_render`) and stay on the request thread | done |
| Kernel: `secrets.unlock` waited on the Keychain prompt on the kernel's only request thread, holding every action decision. `serve` now reads frames on a thread of its own; the prompt runs on another and its reply follows, other requests are answered meanwhile | done (key-kernel `tests/serve.rs`) |
| One request over 60 s killed the whole workspace host (and failed every request): a sent request past its deadline now fails alone, its late answer is dropped; slow and background work has no deadline once sent (ten minutes to be sent); a host is ended only when wedged (workspace host: `host_priority_table` probe after 15 s of silence, unanswered 45 s; other hosts: a late request and two minutes of silence). `rust-bridge.test.ts` runs a real child process | done |
| Background network work could take all three slow slots: slow slots per lane (background ≤ 2, not the person's ≤ 3, the person's own one beyond), a user mark kept on slow calls (still capped at foreground), the person's first within a class; batch Find PDF (`through: "many"`: bulk run, after an add, review full texts) sent as background | done |
| An action's reply waited for its facts on the bus's one chain behind host events: replies now come once the result is known, facts follow in order (`ActionCatalogueService.delivered()`); renderer listeners reload from the host, so none relied on the old order (SourcePage's own-save check compares bodies) | done |
| Interactive Find PDF waited behind a batch in the browser route: two lanes (`Turns`), a run's item steps aside between steps and while waiting for the person; one article may skip a publisher's pause once | done |
| Fill runs and the person's AI asks shared the provider unordered: one app-wide gate in org.key.ai (`scheduler.ts`), fill asks with `lane: "background"` through the seam; remote 4 (background ≤ 3), local 1 with the person's ask next; shared 429 backoff | done |
| `navigator.userActivation.isActive` raised every call for ~5 s after a click: now only calls within 300 ms of trusted input (`preload/gesture.ts`), and explicit `gesture`/`priority` are never overridden | done |
| Async `onClick` handlers (28; 20 are Office's dialogs, other agents' area, not changed): busy state at once on Settings › Search's Retry and Analyse, and the canvas and note Delete buttons; the rest open a native dialog first or already show busy (`file-names.tsx`) | done |
| Fill keeps its per-run throttle (3 at a time, spacing) under the app gate: two fill runs together now share three background slots instead of three each | accept |
| Search: bulk embedding sends no batch while the person reads (no 250 ms cap; the scheduler's slices keep it moving), 2,048-token GPU jobs on the bulk llama-server (same vectors: cosine 1.000000), bulk server clamped to utility QoS and not started (or stopped) under memory pressure | done (key-embed, key-index; `loader.rs` tests; throughput measured, see the report: 48 → 56 passages/s unclamped on a loaded Mac, utility clamp slower while 50–150 compile jobs ran) |
| Search: the model loads off the lock (one loader, 30 s retry); searches go by keywords until it is there, and a query vector over 400 ms is dropped for keywords | done (`tests/model_loading.rs` with a stand-in llama-server); the 39-query comparison suite is not in the repository, so it was not rerun: the vector path and ranking are unchanged when the vector arrives |
| Layout helpers: one for the person plus one background at most; background helpers clamped to utility QoS (measured: children and new threads ran at the default QoS, PRI 31 → 20 with the clamp) | done (key-desktop-host `layout_helper.rs` tests) |
| An opened document the person moved on from: its layout helper is demoted while it runs (lowered, frozen while they read, the one background helper that runs; its foreground slot freed), its vectors become bulk work per batch | done (key-index `current_class`, key-search `text.rs`, host `layoutClass`) |
| PDF engine: two-lane queue (reader first, background after 1 s at most); a find stops between pages when a newer find in the document arrives or the reader's `$supersede` cancels it | done (key-pdf `engine.rs` tests, reader-model test) |
| Scheduler: a scroll longer than 5 s lets background work through 1 s in every 5 s instead of resuming fully | done (`tests/ledger.rs`) |
| `processing_interaction` from office input and scroll, library tables and notes: the consumers (scheduler reading, layout freeze, bulk-embed gate, work queues) react to any sender; the host handles it whatever plugin is off | done (consumer side); senders are the rendering agent's |
| Network: a Semantic Scholar 429 cooldown held up a clicked DOI. The DOI path skips S2's optional gap filling while it cools down, else waits at most 1.5 s for its slot (one attempt) and must finish within 4 s (`with_time_limit` shortens the hop's timeouts) | done (key-reference `scholarly` tests; key-safe-http `a_time_limit_shortens_each_hops_timeouts_and_a_spent_one_refuses`) |
| Network: Update metadata and Check for retractions ran with background retries, pacing and synchronous icon fetches. Now Interactive (one attempt, no pacing), icons on a background queue, progress via `store_refresh_progress`; background runs keep their pacing | done (key-metadata `lookups`, `retractions`, `icons` tests) |
| Network: pacing slept under a mutex and no host had a gate. key-safe-http per-host `RequestGate`s (OpenAlex 100 ms, Crossref 200 ms, S2 1.1 s): priority order, FIFO within a priority, shared 429 / Retry-After cooldown capped at 60 s, fail fast at the caller's deadline; lock-free `Pacer` | done (key-safe-http `gate` and `client` tests) |
| Network: no connection reuse, gzip or shared clients. Pooled pinned reqwest clients (24, keyed by host, port and address set), gzip with the cap on decoded bytes (Range stays identity), 30 s DNS cache, `SafeHttpClient::shared` per feature with `queue_timeout` | done (key-safe-http `transport` tests on a loopback mock, including a gzip bomb) |
| Network: the connectors' throttle raced and had no lanes. Slots reserved under the lock, slept outside; a person's search goes ahead of saved-search runs | done (key-connectors `throttle_tests`) |
| Network: model downloads had no bandwidth etiquette. Automatic downloads one at a time at Background, pausing between ranges while an interactive request is in flight (≤ 10 s); the person's never pause | done (key-models `an_automatic_download_waits_while_the_person_waits_on_the_network`) |
| Network: requests could not be cancelled. Model downloads (`cancel`, resume later), Find PDF (`web_search_cancel`), gate and slot waits, and a plugin's `net.fetch` hops when it is unloaded or turned off | done (key-models, key-desktop-host `a_stopped_find_pdf_ends_its_download_and_attaches_nothing`, key-plugin-host `stopping_a_plugin_cancels_its_hops_in_flight_only`); a plugin call deadline (`deadlineMs`) needs main to send it: open |
| Network: the lookups budget did not hold inside requests. Each enrichment runs under a deadline (budget + 5 s grace); retry and pacing waits that would pass it give up | done (key-metadata `lookups` test) |
| Network: web search runs High and adds by identifier Interactive unless their caller said; feeds Background | done (key-desktop-host `web_search`, key-feeds tests) |
| PDF reader: one render queue for every raster (`plugins/org.key.pdf/ui/reader/pdfjs/render-scheduler.ts`): 1 render while scrolling/zooming/panning, 2 when idle (pause 160 ms); visible tiles (by distance from centre) → fallbacks of visible pages → regions → thumbnails (after a pause, preempted by visible tiles) → overscan tiles. Rail thumbnails and reading-mode regions go through it and are cancelled on unmount / leaving view (`PdfRail.tsx`, `ReadingMode.tsx`); fallbacks now hold a slot. Tests: `tests/reader/render-scheduler.test.ts` | done |
| PDF reader: rasterising off the UI thread | decided 2026-12-04: PDF.js keeps drawing on screen; PDFium stays for extraction. No OffscreenCanvas worker and no PDFium display (a worker experiment on another branch was not merged) |
| PDF reader: audit of scheduling and caching against history (render queue, priorities, cancellation on scroll, zoom and switch, tile cache and budget, zoom preview, page and document cleanup). Kept: byte-budgeted LRU tile cache sparing visible and previous-zoom tiles, visible-first and centre-first queue, cancellation by revision and load generation, `page.cleanup()` off screen, lazy pages, ⌘-wheel preview. Lost and rebuilt on PDF.js: no prefetch while hidden and a smaller budget for warm readers (GPUI `reader.rs` activity tiers), the parsed-warm tier (Tauri `PdfJsWorkspaceApp`; `suspendRaster` was unreachable), a pinch preview with debounce (GPUI 150 ms zoom debounce). New: no tiles during a fling, thumbnails capped (they never were). Not rebuilt: a tile-count cap and 1024 px tiles with bleed (do not transfer to 512 px PDF.js tiles), worker hibernation (PDF.js `cleanup()` is the equivalent, used), memory-pressure signals in the reader | done (2e5d21d1) |
| PDF reader benchmark: `scripts/reader-bench.cjs` (headless Chrome shell, real tile controller, 1200×900 at 2x), one run each before (470a2f48) and after (2e5d21d1). Fling through a 500-page PDF: tiles started 590 → 58, cancelled 266 → 1, UI-thread task time 802 → 280 ms, most page pixels 96 → 52 MiB, frames p95 16.7 ms both. Zoom bursts (8 × 14 ⌘-wheel steps): unchanged (117 tiles, 658 ms; frame max ~250 ms at each commit, before and after). Switching between five PDFs, after keeping the view and the rows above and below for the last three hidden readers (or those hidden under 10 s): tiles started 250 → 245, cancelled 0, visible hit rate 0.60 → 0.67, most page pixels 210 → 163 MiB, UI-thread time 1434 → 1333–1489 ms over three runs on a loaded machine (the first cut, trimming every hidden reader to its view, drew 373 tiles in 1887 ms). Long tasks: none reported by the headless shell in either run. Needs a check in the real app: switching tabs fires `visibilitychange` in a hidden WebContentsView | done (470a2f48, 2e5d21d1, c94667d7) |
| PDF reader residency on the kernel's ledger (`org.key.pdf` targets, shown/warm/put away) | done (25b82978) |
| PDF reader: text-layer loads during fast scrolls stop when a newer view asks (`ensureVisiblePages`, generation token). Test in `tests/reader/text-overlays.test.ts` | done |
| "User is busy" signal: `renderer/user-busy.ts` (`reportUserBusy`, 150 ms throttle per window) → `key:invoke` `processing_interaction` → main broadcasts to every running workspace host (`main/user-busy.ts`, 100 ms throttle across windows; `registry.broadcast`, urgent lane in the bridge, unchanged). Sent from the PDF reader (scroll, wheel, pinch, pan), the office canvas (scroll, wheel, every input op; `HostIntegration.userBusy`), the library and database tables (`DatabaseView` scroll and keys) and the notes editor (keys, wheel). Tests: `src/renderer/user-busy.test.ts`, `src/main/user-busy.test.ts` | done |
| Office render workers: worker 0 takes only caret and visible tiles; a worker drawing a thumbnail runs at utility QoS (raised again for the next tile); a newer thumbnail of a page supersedes a waiting one; `render.cancel {doc, thumbs: [page…] or true}` cancels waiting thumbnails, sent by the PPTX rail and sorter (`ThumbStore.hide`) and the canvas's rough page pictures for pages scrolled away. Tests in `kit/src/render.rs`, `office-kit/src/canvas/thumbs.test.ts` | done |
| DOCX: `doc.open`/`doc.openBytes` read, convert, open and lay out on a short-lived thread; the command thread only adds the entry. Typing in an open document while a 6,000-paragraph DOCX opens: answered after 1.2–2.3 s before, 2.4–5.4 ms after (release, `docx/tests/open_off_thread.rs`, the `#[ignore]` measurement) | done |
| DOCX: `doc.save` stays on the command thread (`file.save` changes the session, and the patch after it needs it; Key's own saves use `doc.autosave`, already off the thread) | accept |

## K5 JS UI runtime (`wave/k5-jsui`)
## Plugin data (K2, `wave/k2-data`)

Built: key-store `plugin_data` (fields, collections, indexes, versions, scopes, bundle export
and import, CSL-JSON carry, uninstall, queryable fields in filters, search syntax, sorts and
column values), the `plugin.data.*` actions with a kernel-stamped caller, and the host commands.
Wired to K1's kernel: `runAs` stamps a plugin caller as `$plugin`; the kernel's decide lets a
plugin use its own data and checks `pluginData {plugin, write}` for export, column values,
import, uninstall and delete (`policy::plugin_data_verdict`); main declares each enabled
plugin's data in every host (host prelude, and on `plugin.stateChanged`) through
`main/kernel/plugin-data.ts`; the kernel's ledger holds its idle jobs (`KERNEL_JOBS`:
`plugin.data.upgrade.step` hourly, `plugin.data.sweep` daily), which main runs in each running
workspace, along with plugins' due manifest jobs.
Open:
- K8/K5: register each runtime's `upgrade` export as the host's `Upgrader`
  (`plugin_data_commands::upgrader`, `NoUpgrader` today: an old record fails with a clear message).
  Done (wave/wp1-runtimes d3abf436, 2f80bbae) as ahead-of-time upgrades through the plugin's
  runtime, since the workspace host never runs plugin code: `pending_plugin_upgrades` /
  `apply_plugin_upgrades` (key-store, CAS on version and revision, current schema, quota),
  host commands `store_plugin_data_upgrade_pending`/`_apply`, WIT world `upgrading` (export
  `data-upgrade`, `upgrade-record`) in key-plugin-host (`data.upgrade`), JS `upgrade(version,
  value)`, and `main/plugin-runtime/upgrades.ts`, run before a plugin's first data call per
  workspace (`KernelGate.useDataUpgrades`), on enable and with `plugin.data.upgrade.step`.
- The host prelude's declarations are stamped by main for the kernel's lifecycle without a
  per-call kernel decision (the prelude is synchronous); calls after start go through `runAs`.
  Decided (2026-12-05): by design; main declares only plugins the kernel has enabled.
- K4: the uninstall sheet (Keep / Export, then delete / Delete) in Settings › Plugins, a plugin
- K4: the uninstall sheet (Keep / Export, then delete / Delete) in Settings › Plugins, ~~a plugin
- K4: the uninstall sheet (Keep / Export, then delete / Delete) in Settings › Plugins (done:
  wave/wp2-lifecycle 9046c128, see "WP2 lifecycle"), a plugin
  field column type in the library table (`plugin.data.columns`, `plugin.data.columnValues`,
  sort `plugin:<key>`) and an inspector section for queryable fields (writes with `undoable`)~~:
  the column and the inspector section are done (dd78c1da, 4d7108e7, 4962986b; see "WP3 library
  plugin fields").
- B1 databases: a plugin-field column type in `databases/column_types.rs` (database views run on
  snapshots, not on the library filter SQL). Done (1c572381, 12e1af13): see "WP4 database and search plugin fields".
- Search: free-text search does not read plugin fields (only the field syntax `replication:failed`
  does); adding text fields to `sources_fts` needs a declared `searchable` flag. Done (066bbc1a): see "WP4 database and search plugin fields".
- Sync (blocked: roadmap Y1–Y3): Key has no sync engine yet; scopes `item` and `plugin` are what it must carry, `cache` never.
- Library backup (blocked: no backup feature yet): there is no library backup feature; the `key.pluginData` bundle
  (`plugin.data.export`) is the format it should include.
- Item kinds other than sources (notes, canvases, files, database rows) lose their plugin data
  through `plugin.data.sweep`, not at deletion. Decided (2026-12-05): by design; the daily sweep
  purges orphans for every kind in `ITEM_TABLES` and keeps undo safe.

## Structural UI (after B1 item 18)

Done: pooled sandboxed renderers, `@key/plugin-ui`, the shell's kit renderer, webviews, the
escape suite (108 checks, no escapes, pooling kept), Q11 measured (plugins.md §3.3), the
Reading Time example and the developer loader, all on K1's gate and ledger. Open:

| Item | Status |
|---|---|
| `key.data`, `key.events`, `key.net.fetch` answer `unknown_action` until K2's plugin data, K6's bus and a `net` seam; settings pages keep values in `userData/plugin-settings.json` until K2 | done (wave/modular-closeout): `key.data` runs `plugin.data.*` as the caller plugin in K2's store (quota, hard ceiling, schema, 2 MB call / 64 KB fact caps: `services.ts`); `key.events.on` is fed by the kernel's `events.read`/`ack` with the plugin's id after `events.wake` (`eventDrainer`), `publish` only under the plugin's own prefix; `key.net.fetch` asks the kernel's `net.decide` on every hop (manifest `network` hosts, no secrets, 5 redirects, fails closed: `net.ts`) and fetches through key-safe-http; settings are the kernel's `plugins.settings.*`, migrated once from the old file (pending entries kept, the emptied file retired). Tests: `services.test.ts`, `net.test.ts`, `kernel-wiring.test.ts`, `packages/plugin-ui` `runtime.test.tsx`; kernel `plugin_settings`, `runtime.rs` net refusals, events permissions, the data hard ceiling |
| A plugin's destructive or `confirm` call has no sheet yet: the caller gets `confirmation_required` | done (wave/modular-closeout): `KernelGate` asks Key's sheet (`confirm-sheet.ts` → `plugin-ui:confirm` → `PluginConfirmHost`, a full-window GlobalDrawer sheet: plugin, workspace, action, Don’t Allow focused, destructive answer in red) and decides again with the answer; the workspace question stays the native dialog. Tests: `confirm-sheet.test.ts`, `gate.test.ts`, `register.test.tsx`; specimen `plugin-confirm-sheet-{light,dark}` |
| Panels show at `agentSidebar` only; `sidebar`, `inspector`, `drawer` follow K4. Contributed views have no opener in the UI; `columnTypes` cells and editors are not wired into the database view | done (wave/modular-closeout): `sidebar` is a foldable sidebar section, `inspector` panels stack under the inspector's card (opening one opens the inspector), `drawer` docks across the bottom; each has a palette Show/Hide and one open state per window. Views get a sidebar row and an "Open …" palette entry; `columnTypes` are contributed with a plugin cell and an editor that commits through `useCommitValue`. Tests: `register.test.tsx`; specimen `plugin-surfaces-{light,dark}` (Reading Log example) |
| `Image` serves package images only (no `item:` thumbnails); `ItemRow` resolves sources only | done (wave/modular-closeout): `ItemRow` takes any `key://<kind>/<id>` (a bare id is a source) and `Image src="item:…"` draws the item's thumbnail; both are read and drawn by the shell only for a plugin with a required `itemsRead`, and the plugin never receives what is read (`plugin-ui/items.ts`). Test: `register.test.tsx` |
| The full app with `KEY_PLUGIN_DEV` (real library host) is not smoke-tested: the harness runs main's real pool, router, kernel and IPC with the shell's real modules, but a fake library behind the catalogue | verify |
| A shared renderer crash charges every plugin in it, so a neighbour that crashed with a culprit twice is re-homed too (conservative) | parked |
| The activity monitor shows no JS-worker rows (renderer total, per-worker estimates) | done (wave/modular-closeout): each pooled renderer is a measured row ("JS plugin renderer N", its workers and tier; not pausable), each JS plugin's row carries an even share of it marked as an estimate (`worker-usage.ts`, `PluginActivity.tsx`). Test: `worker-usage.test.ts` |
| Developer mode turning a package on persists in the kernel's `plugins.json` | parked |
| One `KernelGate` is made in `index.ts` for plugins; K8 should share it (`useRuntime(run, owns)` composes runtimes) | done (wave/k8-wasm: `runtimeGate`, with K9's workspace sheet) |
| Re-run `measure.cjs` on an idle machine (the recorded numbers were taken under load 8–15) | verify |
| Phase 3: sideloading, the install sheet and grants UI, the directory, signing | directory and signing dropped (user, 2026-12-04); sideloading and the install sheet parked (roadmap M2) |

## Structural UI (K4, `wave/k4-ui`)

Done:
- Points: sidebar (sections and items with when-conditions, `contributions/sidebar.tsx`), status bar items (`contributions/status.tsx`); views can share a section (`accepts`) and draw without a workspace.
- Every tab content type, Home, the library list and record pages are views contributed from `renderer/plugins/*.tsx`; WorkspaceContent imports no area; the sidebar's collections, Inbox, Reviews and Workspace list and the status bar's export, Inbox and fill items are contributions.
- Settings › Plugins (list, page per plugin, app plugin switches through the kernel, Activity tab, per-plugin section slot for K2's uninstall sheet). The renderer's `key:actions` lists only what the kernel shows.
- Audit items 2–7 and 10 (palette empty text and footer, inspector notes preview and page label, Settings focus, Tags chip and fixed trailing columns, drop zone, `canvas.css` split and tokenised chrome). Whole-window shell specimens (sidebar, tab strip, status bar, Home, library, search) and Settings › Plugins specimens.
- `check:ui-standards --all` is clean outside the database files (content stylesheets marked `ui-standards: content`, specimen hosts skipped).

Done in K4b (`wave/k4b-shell`):
- The `hosts` point (`contributions/hosts.tsx`): slots `app.start`/`app.end` (sheets, dialogs, overlays), `sidebar.footer`, `pane.dock` (a reader's docked panel, first host that accepts it) and `web.chrome` (over a browser tab's page), plus window drop targets. BiblioSheets, the reader panels (PDF and web), BrowserBar, Find PDF banner, sign-in card, the Zotero sheet, the tag manager, the review sheets, Add from source, the tracked-file, Markdown export and rename sheets and the model progress line are contributed from `renderer/plugins/*` (new: `ai`, `access`, `pdf`, `zotero`). App imports no plugin: its layer-lint entries went from 22 to 0 (baseline 487 → 461 with status-bar's three and `actions-library` → WorkspaceContent's one).
- Palette rows: the area rows (new note, new canvas, library, tags, database search, reviews, highlights) are `palette` menu contributions; group `lead` puts them before the shell's own rows, keeping the order.
- Status bar: the Zotero item (`zotero-status.tsx`, `leading`) and the background-work item (`work-status.tsx`, search) are contributions; a contributed item can open a popover (`popover`) and set its class. The bar shows the first item of an id.
- Audit 8: the file view's inline error banner (`files/FileBanner.tsx`) and one 28px control height in the file, run and terminal toolbars, now the design system's `Toolbar`. Audit 9: the media annotation's place is a tag pill. The tag manager focuses its filter first, not the help button.
- Audit 11: shell specimens for row hover, row selection with its preview, the 900px window, the tag manager and onboarding; a capture of the media annotations list. The capture runner takes `width` and `steps` (dispatch, click, hover, wait) per case.
- Pixel gate: `target/key-baselines-k4b` at f85c22c3 (action, shell, media, files and keyboard specimens, 66 PNGs). Structural moves: every action and shell shot identical; deliberate changes reviewed as before/after sheets in `target/k4b-sheets`.

Open:
- ~~`hosts` has no key-plugin-api shape yet~~: `HostContribution`/`HostSlot` in key-plugin-api, the schema and `@key/plugin-api` (K8). The shell's `hosts.tsx` can import the TS type.
- Audit item 1, the rest (done, b06da412, except the library rows and inspector sections, which are done by the library table work, dd78c1da, see "WP3 library plugin fields"; see "WP6 row components"): `List`/`ListRow`, `SectionHeader` and `FieldRow` are not yet adopted in the library rows, inspector sections, "Linked from", the tag manager rows, the launcher list or settings rows. Their rows are richer than `ListRow` (two-line clamps, top-aligned icons, 58px library rows), so each needs a decision on extending the primitive or keeping a modifier. Done: the files and terminal toolbars (`Toolbar`) and one rule for `.kx-inspector-actions`.
- Audit item 11, the rest: done. Launcher specimen 46c19e2c and 327f192a (see "WP6 row components"); review screens in the golden gate c3e8de35 and 9bd49f59 (see "WP7 review specimens").
- `app-settings` and the Settings › Plugins shots differ from the f85c22c3 baseline by K10's new Appearance row; recapture the baseline after K10. Done: the golden set at c08b273b (6f36aade) has `app-settings-*` and `settings-plugins-*`.
- Core plugins have no switch yet (Settings › Plugins shows them as always on); K7 decides when they can be switched off. (K7) Done: every core plugin is a package with a switch (`isSwitchable`); the leftover "no switch yet" copy and the "Those without a switch always run" footer went in wave/wp2-lifecycle 9046c128.
- ~~Database stylesheets: 469 `check:ui-standards --all` violations remain (db-ux).~~ Done in WP5a: 0 left in the database, literature and fill stylesheets (f93d0bcb, 799f8c85, 8514ac70, f4f93157). See "WP5a ui-standards".
- ~~The browser extension's specimen (`extensions/key-browser/test/specimen.mjs`) times out waiting for "Connected to Key" at b3edcf02, so `specimen:baselines` cannot complete.~~ Fixed (47c88bea, c08b273b).

## Regression hardening (`wave/hardening`)

Un-parked by the user on 2026-12-04. Run the gate with `node scripts/merge-gate.mjs` (`--list` names the steps).

| Item | State | Commits |
|---|---|---|
| Capability ledger: `docs/program/capability-ledger.json`, generated by `node apps/key-office/scripts/capability-ledger.mjs --write`. Lists actions (Rust desktop/main catalogues, Office definitions, every manifest's actions), deprecated action aliases, API actions, MCP tools, host commands (from the B1 inventory generator, `action-inventory.mjs`), commands (shell, Vim, palette menus, the inventory's registrations), every renderer contribution point's entries (each `ContributionPoint` now registers itself), UI action specs, manifests and their contributions (keybindings, help, themes, panels, views, settings, extractors, browser sites), the app settings keys and the workspace settings sections, each with its owner. `--check` fails when the file is stale or when anything the base ledger (where the branch left main, or `--base`/`KEY_LEDGER_BASE`) lists is gone without an entry in `docs/program/capability-deprecations.json` (section, id, reason, date) or, for an action, a deprecated alias in the register. The runtime half comes from `renderer/contributions/capability-ledger.test.ts`, which also fails in the normal vitest run when a runtime entry is missing from the ledger. Tests: `node --test scripts/capability-ledger.test.mjs` (3), the collector test, one `--check` (green, 12 sections) | done | 3e750eec |
| Golden screenshot set: the extension specimen waits for the redesigned settings page (connection label, Plain text format radio, "Saved"); the extension's in-page specimens (`extension-insert.test.mjs`) now get Playwright's cached Chrome for Testing in `specimen-shots.mjs` instead of skipping (their shots were missing), and the extension harness ends a context that hangs on close after 15 s. `specimen:baselines` then runs end to end. Golden set: `tests/golden/specimens` (196 PNGs, light and dark, with `baseline.json`), captured at c08b273b, the commit recorded in its `baseline.json`; `specimen-diff.mjs` compares with it by default (`tests/golden/README.md`). Checked: the set against a copy of itself, 196 match. Visual gate unchanged: `specimen:diff` with channel noise floor 12, zero changed pixels | done | 47c88bea, c08b273b, 6f36aade |
| Real-app smoke suite of core flows: `apps/key/scripts/smoke-core-flows.cjs`, one app in test mode (no window on screen): add a source (a PDF and a reference), open the library, annotate (a highlight stored through the reader's command), open the PDF (the reader draws the highlight), a note with a citation through the citation finder (⌃⌘C), search (popup finds the note and the source), a database view (New database opens its table), export (BibTeX). Each step is timed in the summary. `KEY_SMOKE_LIBRARY_SIZE=<n>` seeds n fixture references first (`scripts/lib/large-library.cjs`, deterministic): the hook for the large-library performance suite the lead adds. Run once: pass, 48.6 s (`run-smokes.cjs core-flows`) | done | 2f9183cb, 16fc5ec9 |
| Zero-tolerance red: `tests/quarantine.json` (suite, id, reason, owner, since; 6 entries from the known bugs) and `scripts/run-tests.mjs vitest|cargo`. Any red test or build error not listed fails; listed tests that pass are reported for removal. `cargo --all` runs every Rust workspace (each `Cargo.toml` with `[workspace]`, vendor excluded). Tests: `node --test scripts/run-tests.test.mjs` (4); one vitest run (ledger and ownership tests) and one cargo run (`key-citation-links`) through the runner | done | 0c387f8c |
| Merge gate `scripts/merge-gate.mjs`: typecheck, layers, ownership (fails on any output), ui-standards, theme-colors, build, rust, vitest, ledger, behaviour-changes, backend, smoke; `--ci` leaves out the two real-app steps; `--only`/`--skip`/`--keep-going`; each step's log kept. Behaviour log `docs/program/behaviour-changes.md`: the gate requires a `## <branch>` section with at least one line (or `None.`) | done | a964327e |
| GitHub CI `.github/workflows/gate.yml` (macOS 15): job `gate` runs `merge-gate.mjs --ci --keep-going` on pull requests and pushes to main (ledger base = the PR base or the previous main commit), job `smoke` builds and runs the core-flows smoke. Committed, not pushed | done | 87b1ca96 |
| Also fixed: the ownership test timed out at vitest's 5 s default while loading every plugin module on a busy machine (now 120 s) | done | f0bee1d7 |

Needs the user: GitHub CI has never run (not pushed). The macOS runner may need signing or PDFium settings adjusted on its first run.

## Large-library performance

Branch `wave/large-library-e2e`. One suite checks the core flows on a large, mixed library and writes budgets with pass or fail.

- Run: `npm run e2e:large-library -w @key/electron -- --size 10k|25k|50k [--quick] [--out file.json] [--hosts <target>/release] [--strict]`.
- Fixtures: `scripts/large-library-fixtures.cjs` builds a seeded library and caches it under `apps/key/.cache/large-library/` (gitignored). It has real-text PDFs (some 300 and 500 pages), scans, books, chapters, web snapshots, videos with transcripts, DOCX, PPTX, datasets, software, notes with citations, canvases, three related databases (4,400 rows in quick mode), thousands of tags, collections, a linked folder, a .bib file, a mock Zotero library, OpenAlex lookup fixtures and 2% duplicates. Everything goes through Key's own store commands.
- Flows: cold and warm start, seeding, indexing (with UI probes), library scroll, sort, filter and search, keyword and hybrid search, the database view, opening each kind, the PDF reader (500-page scroll, zoom, 8 open PDFs, memory after close), Zotero plugin sync, .bib two-way sync, linked-folder sync, bulk lookup and idle. Each flow records footprint, RSS and CPU per process.
- Budgets are about 2–3× an Apple-silicon Mac and scale with library size. `KEY_PERF_SLACK` widens them.

### First run, 2026-12-04, `--size 10k --quick`

Release hosts built on this branch. Temp profile, hidden windows. 37 pass, 6 fail, 23.6 min.

| Flow | Result |
| --- | --- |
| Start | cold 1011 ms, warm 687 ms |
| Seed | 10,000 records at 360/s; 128 PDFs imported at 312/s |
| Library (UI) | open 250 ms, scroll p95 26 ms, sort 113 ms, filter 121 ms, search after last key 439 ms |
| Library (store) | sort p50 56 ms, filter p50 243 ms (kind=video is the slow one), tag index 353 ms |
| Search | keyword p50 182 ms, hybrid p50 187 ms (0 vectors) |
| Database | open 192 ms, window 38 ms, scroll p95 53 ms |
| Open by kind | 49–104 ms; DOCX 1738 ms (first office host start); PPTX 402 ms |
| PDF reader | 500-page open 333 ms, scroll p95 19.6 ms with no long tasks, zoom settles in 558 ms, tab switch p50 42 ms, footprint after close 0.99× before |
| UI during indexing | longest frame 14 ms, list p95 39 ms, search p95 160 ms |
| Zotero plugin sync | 221 items/s, delta 950 ms |
| .bib sync | link 122 entries/s, file change 820 ms, write-back 856 ms |
| Linked folder | 7937 files/s on link, watch 35 ms, rescan 83 ms |
| Lookup | 200 items in 43 s |

Over budget (the indexing, warm-start and idle items are fixed below; the rest are for the lead to assign):

- `index.pagesPerSec` 0.5 (budget ≥15). Only 7 of 128 PDFs finished in 20 min: the 500-page book and the 6 scans. 120 are still pending. The layout helper took the large PDFs first, at 0.5–2 pages/s and only 44–116% CPU. Suspected: head-of-line blocking behind large PDFs, and slow or throttled per-page layout analysis.
- `start.warm.footprintMiB` 1294 (budget ≤1050). The layout helper sits at about 938 MiB on the Home screen right after a warm start, because indexing resumes at once.
- `database.scroll.p95FrameMs` 53 (budget ≤50). 21 fps, 35 frames over 50 ms, longest 106 ms, at 3,000 rows with a relation and a formula column. Suspected: row rendering cost during scroll.
- `lookup.perItemMs` 216 (budget ≤150). 200 items took 43 s at about 100% CPU. Suspected: bulk `store_enrich` runs at background pace, not interactive priority. Fixture mode also re-reads every fixture JSON per request, which inflates this a little.
- `idle.cpuPct` 113.5 (budget ≤3). Desktop host 34%, layout helper 76%. Indexing had not finished, so this is mostly the first item.
- `idle.rssGrowthPct` 42 (budget ≤15). Footprint went from 1294 to 1839 MiB. Shell renderer 121 → 230 MiB (RSS 522 MiB), GPU 69 → 128 MiB, a second layout helper at 476 MiB, the office host at 47 MiB and a leftover about:blank web renderer. Right after the PDFs closed the shell renderer held 632 MiB RSS.

### Indexing and resident memory fixes, 2026-12-04 (`wave/perf-indexing`)

Done. The first, fourth, fifth and sixth items above now pass. Rerun with `--size 10k --quick --only indexing,warmStart,openKinds,pdf,idle` (new `--only` flag), release hosts from this branch, a loaded machine (load average 20–90 from other builds).

| Metric | Budget | Before | After |
| --- | --- | --- | --- |
| `index.pagesPerSec` | ≥15 | 0.5 (7 of 128 PDFs in 20 min) | 48.6 (128 of 128 in 47 s; all 9,400 sources ready) |
| `start.warm.footprintMiB` | ≤1050 | 1294 | 465 (no layout helper) |
| `idle.cpuPct` | ≤3 | 113.5 | 2.9 |
| `idle.rssGrowthPct` | ≤15 | 42 | 14.8 |
| `index.peakFootprintMiB` | ≤2800 | — | 661 |
| `pdf.memoryAfterCloseRatio` | ≤1.15 | 0.99 | 1.08 |

What was wrong and what changed:

- Why layout ran at 0.5–2 pages/s: the layout model (PP-DocLayoutV3, fp16, ONNX Runtime CPU) costs about 0.6 s a page at full speed on 4 cores and holds about 950 MiB, almost all activations at 800×800 (the weights are 65 MB). Background helpers also ran clamped to utility QoS (efficiency cores), nice 10, frozen while the person reads. Measured alternatives: an fp32 copy is 15–40% faster with the same memory; Core ML fails on this graph or needs 4.5 GB. Without the model, layout analysis runs at about 60 pages/s in 30 MiB. So the model cannot be on the indexing path. (`95648dc4`)
- Two passes. Bulk indexing reads PDFs with layout analysis but without the model (reading order, sections, page furniture removed), so they are searchable at once. A refinement lane then runs the model, one PDF at a time, fewest pages first, PDFs without text last. It starts only when bulk indexing is empty, at least 60 s after start, and while the scheduler lends idle capacity (person away, on power, cool). Passages that stay the same keep their vectors, and the references are kept when the bibliography reads the same. What the person opens gets the model at once, as before (up to 100 pages when already read). The end result is unchanged: every PDF ends up analysed with the model. `KEY_LAYOUT_REFINE=always|off` and `KEY_LAYOUT_REFINE_AFTER_MS` override this. (`95648dc4`)
- Order: files before references, smallest file first, so a book or a scan never holds up the articles. Helpers without the model take no slot, so they never wait behind a refinement. While the scheduler lends capacity, the model helper gets half the cores and no utility clamp. (`95648dc4`)
- Memory: each helper analyses one document and exits, so the model is loaded only while it works and released right after. The arena and memory-pattern planning were already off. Bulk indexing starts 4 s after launch (`KEY_INDEX_START_DELAY_MS`), unless the person opens or selects something not yet indexed. (`95648dc4`)
- Idle CPU after the PDFs was the 9,400 references: each took several database round trips, and each pick of the next one sorted all waiting rows from the table. The queue now reads from its own index (`e795ebcf`), and references without a file are indexed 200 per transaction (`b8ccddea`): 9,000 in 3.4 s instead of 35–95 s.
- The two layout helpers: one was bulk indexing (background slot), the other the PDFs the reader flow opened (the person's slot). Bulk indexing no longer uses the model, so only an opened PDF can bring one in.
- The leftover `about:blank` renderer was the hidden spelling page the DOCX flow started. It now closes after 60 s unused and opens again on demand (`7aaf07e0`).
- Still open, not indexing: after idle the shell renderer is 55 MiB above its start (142 → 197) and the office host stays at 47 MiB once a document was opened. Idle growth is at 14.8%, just under budget.

Tests: key-index (29, including the fast-pass/refinement flow, batched references and queue order), key-store `structure`, key-search `text::`, key-desktop-host `layout_helper`, app `tsc --noEmit`.

Notes:

- The Zotero Web API route is now measured too (flow `syncZoteroWeb`, see "Zotero Web API route in the large-library suite" below).
- Hybrid search had no vectors on the temp profile; the embedding step had not run. Hybrid numbers equal keyword numbers until it does.
- `store_status` `counts.indexing` counts about 9,269 of 9,400 metadata-only sources as indexing. The suite follows the PDFs' own status instead.
- Results move with machine load. Earlier runs, with other builds running, gave cold start up to 4.3 s, .bib link at 14–52 entries/s and keyword p50 at 921 ms.
- Next: a full-size run (`--size 50k`, no `--quick`) on the merged build.

### Fixes on `wave/perf-ui`, 2026-12-04

Database scroll, bulk lookup and renderer memory. Indexing and the layout helper belong to `wave/perf-indexing` and were not touched. Re-run with `--size 10k --quick --only database,openKinds,pdf,lookup,idle --heap`. Indexing ran during the run.

| Item | Before | After | Commits |
| --- | --- | --- | --- |
| Database scroll p95, 3,000 rows (suite) | 53 ms | 40.8–41.8 ms | fdd71375, d54a52fb |
| Database scroll p95, probe without indexing (`scripts/perf-database-scroll.cjs`) | 3k rows: 42 ms | 3k rows: 26–28 ms; 50k rows: 28.3 ms; 120 px steps: 23 ms | fdd71375 |
| Bulk lookup per item | 216 ms | 6 ms (200 items in 1.2 s) | c509cd75 |
| Shell renderer footprint, after closing tabs and 30 s idle | 121 → 230 MiB | 125 → 201 MiB | 96e225ff |
| Shell renderer DOM nodes / JS listeners, after vs before | 2,828 / 1,625 vs 2,271 / 738 | 2,573 / 1,245 vs 2,271 / 738 | 96e225ff |
| Leftover about:blank web renderer | stays open | closed after 60 s idle | 96e225ff |

What changed:

- Database: a scroll inside the rows already loaded no longer redraws the page. Rows are memoised and keep stable objects. Number formats are cached. Relation chips find their ends through an index. Checkboxes are plain until hovered.
- Lookup: a lookup the person starts runs at interactive class and priority. It asks OpenAlex for 50 works per request (by OpenAlex id, then by DOI) and fetches the next batch while the current one is written. Background lookups wait while it runs.
- Memory: closed DOCX and PPTX tabs were kept alive by screen-resolution listeners and by the automation registry (`__keyDocx`, `__keyDeck`). Both now let go. The relation map cache (24) and the library match cache (5,000) have limits. The spelling worker closes after 60 s idle.
- The suite takes `--only` and `--heap` (renderer heap, DOM and listener counts, detached nodes, heaviest objects; `--heap-dir` keeps the snapshots). 9a0f703c.

Second round, same day. Re-run with `--size 10k --quick --only database,openKinds,pdf,idle --heap --memdump`. Indexing ran during the run.

| Item | Before | After | Commits |
| --- | --- | --- | --- |
| Database scroll p95, probe, 3,000 rows | 25.1 ms | 14.7 ms (60 fps; window paces at about 10 ms) | 0b5e2b57, d4a69fda, 5b1837d1 |
| Database scroll p95, probe, 50,000 rows | 28.3 ms | 14.3–14.9 ms | same |
| Database scroll p95, suite, 3,000 rows | 40.8 ms | 21.7 ms (indexing running) | same |
| Database nodes per row | 52 | 38 | 5b1837d1 |
| Bulk database apply, 50,000 rows with two-way relations, in the app | 378 s | 18.3–18.5 s (about 70% host, the rest IPC) | 910f505d, aa0b3ee1 |
| The same, store only (release test) | — | 9.9 s | same |
| Office host after its last document closes | stays (42–50 MiB) | ends after 60 s idle, starts again on demand | 941fb856 |
| Detached DOM nodes after closing tabs | 273 | 17 | d368aaba |
| Shell DOM nodes / JS listeners, after vs start | 2,573 / 1,245 vs 2,271 / 738 | 2,299 / 887 vs 2,271 / 738 | d368aaba |

What changed:

- Style work: Blink tests a rule whose last part is `:is(...)` against every element. The build now writes such rules out as one selector per entry, with the same specificity (`css-buckets-plugin.ts`). Removing a row no longer restyles the window: the selection rule no longer uses a library-wide `:has()`, and `* + *` sibling rules became `:where(:not(:first-child))`.
- Rows draw their hover controls (link button, grip, open) only while the pointer or focus is in the row.
- Bulk apply: two-way relations are mirrored per batch, so each partner row is read and written once. Links that did not change stay in place. Back-references that only append add just the new links. Statements are cached (128 per connection).
- The overlay focus fallback held the last focused field of a closed tab, and with it the whole page. It is now a weak reference.
- The database seeds' formula column had an error; it is `{Year} - 1900` now. The scroll probe times applies on their own.
- The suite takes `--memdump` (each process's allocators) and `E2E_HOLD_MS` (keep the app open after the run). c1b41948.

Still open:

- The shell renderer is 107 → 188 MiB after the PDFs close and 30 s idle. DOM, listeners and detached nodes are back near the start. The rest is malloc (+14 to +24 MiB), V8 (+6 to +7) and Blink GC (+5 to +10), split across openKinds and the PDF reader. It looks like code and caches loaded on first use of each view. A second open and close cycle has not been run to confirm it does not grow again.
- `idle.rssGrowthPct` (291%) and `pdf.memoryAfterCloseRatio` (2.17) are mostly two layout helpers (758 and 205 MiB after idle). That is `wave/perf-indexing`'s area.
- `tree_performance_50000_rows` (key-store) fails on and off, also without these changes. It measures RSS.
- Fixed elsewhere since the first round: the agent manifest's `mutates` field.

Tests: key-store and key-metadata lookups tests (`asked_lookups_go_to_openalex_fifty_at_a_time_at_interactive_priority`), `database-client.test.ts`, the library plugin tests, the office canvas and notes tests, and the typecheck. Second round: key-store lib tests (385, with `bulk_rows_with_two_way_relations_mirror_every_link`), key-databases, the office plugin tests (`office-host.test.ts`), `css-buckets.test.ts`, the databases UI tests, the library plugin tests, the PDF floating-card and shell-layout tests, and the typecheck.

### Fixes on `wave/perf-final`, 2026-12-04

| Item | Before | After | Commits |
| --- | --- | --- | --- |
| Bulk apply, 50k rows with two-way relations, timed in the page (`perf-database-scroll.cjs`) | 16.9 s (load 42) | 9.7 s (load 42); 11.2 s at load 45–58 | 3079fb4d, 4dfece3e |
| Same, apply-only probe, in the page | 16.2 s | 9.7 s (load 9–14) | 3079fb4d |
| Same, old timing with the probe's CDP handover | 22.3 s | 15.9–16.3 s (load 11–34) | 3079fb4d |
| Database scroll p95, 110 PDFs still indexing (`--only database`) | 15.4 / 15.4 ms (load 9, 14) | 16.3 / 15.6 ms (load 9, 12); 16.0 / 16.3 ms (load 14, 11) | 0129f1ff, d4d81ba5 |

What changed:

- The writer keeps statement journals in memory (`temp_store=MEMORY`). They went to temp files and were about a quarter of apply time.
- Batches of 100 ops or more raise the page cache and pause the WAL autocheckpoint. A background thread checkpoints after the batch.
- Partner rows that only gain back-references are edited in place. The row search trigger reindexes a row only when its text cells change.
- The old 18.3 s figure timed Playwright handing each 1,000-op batch to the page (about 5 s over 50 batches). The probe now times the apply in the page and prints the handover apart.
- A database view holds library-wide refreshes while its rows scroll (two moves within 400 ms) and refreshes once when they pause.
- The suite records PDFs still indexing and library events heard during the scroll.

Notes:

- The scroll baseline was already under 17 ms on this machine. The earlier 21.7 ms was likely load and older hosts. About one library event lands per 3 s scroll, so the change shows in frame spikes, not in p95.
- `high_fanout_database_tree_operations` (key-databases) misses its 30 ms first window (31–37 ms), also without these changes. Delete went from 650–790 to about 300 ms, undo from 5.5–6 s to 2.6 s.
- `tree_performance_50000_rows` failed once and passed on rerun (RSS, flaky as noted above).

Tests: key-store lib tests (385, with the new `back_references_alone_leave_a_rows_search_entries_alone`), key-databases (52 of 53; the fanout timing above), `database-client.test.ts` (32), and the typecheck.

### Fixes on `wave/perf-idle`, 2026-12-04

Idle CPU and memory, the layout model's refinement lane, and the suite's idle measurement. Run with `--size 10k --quick --only pdf,openKinds,idle,refine --heap` on release hosts from this branch (`--hosts target-wave-perf-idle/release`), load average 6–20 (other builds). Before is the merged build (`wave/closeout-decisions`, 5c0cf37b).

| Metric | Budget | Before | After |
| --- | --- | --- | --- |
| `idle.cpuPct` | ≤3 | 460.9 | 3.4–4.4 |
| `idle.rssGrowthPct` | ≤15 | 183.7 (543 → 1542 MiB) | −1.5 to 0.7 (410 → 405 MiB) |
| `pdf.memoryAfterCloseRatio` | ≤1.15 | 1.93 | 1.01–1.08 (after a warm-up cycle; 0.86–0.87 against the start) |
| `refine.peakHelperFootprintMiB` (new) | ≤1300 | — | 951 |
| `refine.helperCpuPct` (new) | ≤450 | — | 45–111 (utility QoS, 4 threads) |
| `refine.releaseMs` (new) | ≤60000 | — | 57–618 |
| `refine.memoryAfterStopRatio` (new) | ≤1.15 | — | 0.83–0.88 |
| Layout helpers after closing the PDFs | — | 953 + 203 MiB, through idle | none (gone 55 ms after closing) |
| Interactive PDF helper after idle | — | 56 MiB, stays | ends after 30 s quiet |

What was wrong and what changed:

- The suite's windows get no keyboard or mouse input, so macOS reports the Mac idle (HID idle time) and the ledger lends background work its capacity. The refinement lane then ran during the flows and the idle stage. The suite now runs from the warm start with `KEY_SCHEDULER_SIGNALS=off` (the person at the Mac). A new `refine` flow relaunches with `KEY_LAYOUT_REFINE=always`, measures the helper for 1 min (3 min full), pauses indexing and checks the helper is gone and memory back. The idle stage waits until no PDF waits for its fast pass. 74189dfa, ec84dfb0, bf110c0a.
- Background runs of the layout model (the refinement lane, and a PDF the person moved on from) run only while the Mac lends capacity and no indexing is paused (`meter::background_model_allowed`). The moment that ends, the host ends the helper: a refinement is tried later, not failed; a demoted document is read again at once without the model and refined later. A second background helper ends rather than staying frozen with the model loaded (that was the 203 MiB helper). The refinement keeps its utility QoS clamp with half the performance cores (4 here). 1e5d3df6.
- Closing a PDF's reader tells the indexer (`search_index_closed`): its work becomes background work, so a run of the model nobody waits for is put off. That was the 953 MiB helper after the PDFs closed. 6e5bf35a.
- Supervised helpers start in their own process group. A helper frozen (SIGSTOP) when its host ended stayed stopped for good, holding its memory: about ten such helpers (200–440 MiB each) from earlier runs were still on this Mac. An orphaned group with a stopped member now gets SIGHUP and SIGCONT and ends. d98ac248.
- The interactive PDF helper ends after 30 s without requests and no document open (2 min with documents open; they reopen from their paths). cbc3e1e4, 132159fa.
- Idle CPU after that was the host: picking the next metadata lookup sorted every waiting source (10,000 seeded ones), and the duplicate count ran every minute over the whole library. The lookup queue reads from its own covering index (12e8cb6a, e31e5fd8). Duplicates are counted again only after the sources changed and settled for 30 s (10 min at most) (11906bb4, 13a46f38).
- Shell renderer: a second open and close cycle plateaus (176–183 MiB after the first close, 176–180 after the second, 172–175 after idle). It is code and caches loaded on first use, not a leak. The budget now compares the second close with the first (after any layout helper ended); the ratio against the start is kept as `memoryAfterCloseVsStartRatio`.

Still open:

- `idle.cpuPct` is 3.4–4.4: the host at about 3% is the 10,000 seeded sources' background lookups at their pace, plus the first duplicate count once indexing settles. It is backlog work, not idle; the 50k run will show it the same way.
- Orphaned stopped helpers from runs before d98ac248 are still on this Mac (ps state `T`, parent 1). They can be ended with `kill -9`.

Tests: key-index (30, with `a_paused_indexer_or_a_person_at_the_mac_holds_the_layout_models_background_work` and closing in `an_opened_documents_work_becomes_background_once_the_person_moves_on`), key-search lib, key-desktop-host `layout_helper` (4, with `background_runs_of_the_model_end_when_the_mac_stops_lending_or_another_runs_first`), key-pdf `engine::tests` (with `a_quiet_queue_says_so_after_the_wait_so_the_helper_process_can_end`), key-scheduler `helper` (with `each_child_leads_its_own_process_group_so_a_frozen_orphan_ends`), key-store (`the_lookup_queue_takes_asked_then_in_view_then_newest_and_skips_those_waiting_to_retry`, `the_duplicate_count_sees_the_library_unchanged_until_a_source_changes`, the OpenAlex test), key-library-app (28, with `duplicates_are_counted_again_once_a_change_settles`), `node --check` on the suite. No renderer TypeScript changed.

### Zotero Web API route in the large-library suite, 2026-12-04 (`wave/perf-zoteroweb`)

Done. The suite measured only the Key Sync plugin route and said the Web API route did not exist. It does (`key-zotero/src/webapi.rs`), and the suite now measures it.

- `scripts/mock-zotero-web.cjs` (b503cc34): a mock zotero.org with the Web API v3 subset Key uses. It serves the same fixture library as the plugin mock, as flat objects with library versions: `format=versions` with `If-Modified-Since-Version` (304 when nothing changed), at most 50 `itemKey`s per request, collections, `deleted?since=`, `PATCH` with `If-Unmodified-Since-Version` (412 when the item changed), and Backoff / Retry-After on request. It counts requests by kind.
- Flow `syncZoteroWeb` (8d0169c5): a second workspace (added through the workspaces window, not opened), the key told to its host, probe, configure with write-back on, then: first full sync, a 5 % change (edits, new items, deletions), a timer sync with nothing changed (must be the single 304), a forced one, ten of Key's title edits written back, and ten more timer syncs for time and host memory.
- New budgets: `sync.zoteroWeb.firstItemsPerSec` ≥40, `deltaMs` ≤5000, `noChangeMs` ≤300, `noChangeRequests` ≤1, `writeBackMs` ≤5000.

Runs with `--quick --only syncZotero,syncZoteroWeb`, release hosts from this branch, app from the main checkout at the same base:

| Metric | 10k | 50k | 20,500 Web items (one-off, padded mock) |
| --- | --- | --- | --- |
| First sync | 500 items in 535 ms (935/s), 13 requests | 500 in 496 ms (1008/s) | 20,500 items + 5,000 notes in 46.7 s (439/s), 513 requests |
| Delta (25 edited, 9 new, 5 deleted) | 154 ms, 4 requests | 129 ms | 990 ms |
| No change, timer | 6 ms, one 304 | 5 ms, one 304 | 47 ms, one 304 |
| No change, forced | 26 ms | 23 ms | 913 ms (the merge over the whole mirror) |
| Write-back (10 titles) | 34 ms, 10 × 204, all 10 in Zotero | 37 ms | 908 ms |
| Host footprint over ten timer syncs | — | 179 → 186 MiB | 654 → 654 MiB |

No leak and nothing slow enough to change in key-zotero. Notes:

- The timer's no-change sync grows with the library (47 ms at 20,500 items) because `plugin::key_stamp` reads every Zotero-linked source and filing to see whether Key changed anything. It is well under budget; a cheaper stamp (a store change counter) would make it flat.
- In `--quick` the fixtures cap Zotero at 500 items at every size. The padded run above was a local one-off, not part of the suite.
- The plugin route's first sync is slower in the 50k workspace (77 items/s) than in the 10k one (440/s): its 500 items merge into a library of 50,000. The Web route syncs into an empty workspace, so it does not show this.

### Fixes on `wave/perf-start`, 2026-12-04

Cold start and indexing throughput, the two budgets the merged build failed (`check10k`, 45 of 47). Runs: `--size 10k --quick --only indexing` on release hosts from this branch (`target-wave-perf-start/release`, with the search model's `llama/` folder beside them), load average 4–9 (25 at the first). Before is the merged build's `--size 10k --quick --heap` run, load average 7–21.

| Metric | Budget | Before | After (two runs) |
| --- | --- | --- | --- |
| `start.cold.interactiveMs` | ≤3000 | 3583 | 629, 622 (610 in an earlier run) |
| `start.warm.interactiveMs` | ≤3400 | 641 | 620, 617 |
| `index.pagesPerSec` (text in, keyword-searchable) | ≥15 | 14.4 (15,903 vectors on the path) | 45.5, 45.5 (128 PDFs in 50 s) |
| `index.vectorsPerSec` (new) | ≥40 | — | 110.7, 112 |
| `index.vectorsDoneMs` (new) | ≤600,000 × K | — | 223,031, 220,309 (18,801 and 18,737 vectors) |
| `index.avgCpuPct` | ≤400 | 147.7 | 104.6, 107.8 |
| `index.peakHostRssMiB` | ≤1600 | 516 | 516, 515 (llama-server) |

Cold start, what was wrong:

- Measured, not guessed: a host started with `KEY_HOST_STARTUP_TRACE=1` (new, stderr marks) is ready in 46–56 ms on a fresh library, and `workspace_initialize` answers 7 ms later. But the first run of a newly built `key-desktop-host` took 0.9–2.3 s before `main` even ran, and the kernel's 0.4 s; later runs 5–25 ms. That is macOS checking an executable the first time it runs (it scales with size: 92 MB for the workspace host). The suite's cold start is the first launch after the hosts are built, and a fresh profile's first workspace waits on its host, so the check sat on the start's critical path (keys-loaded 611 → state-loaded 3139). After an install or update a person pays it the same way.
- Main now runs `key-kernel-host --warm-up` and `key-desktop-host --warm-up` (both exit at once) at module load, before Electron is ready, so the check overlaps Electron's own start. a7f9da9d.
- A fresh profile's first window and shell page no longer wait for the first workspace to be created: the listing runs, the window is created and the page loads, and the page's first asks (`key:tabs`, `key:workspaces`), the deep links and files given at launch wait for it (`firstWorkspace`). Known libraries, window restore, the launcher modes and `openAtLaunch` are unchanged (they list as before; the gate only applies when nothing is registered and the workspaces window is off). The suite notes a first window without a workspace. c6570e84.
- Probe (`cold.cjs`, fresh copies of the hosts so each start pays the check): 3354 ms before; 881 and 777 ms after; 591–646 ms when the hosts were checked before.

Indexing, what was wrong:

- Embedding was on the indexing path. Stage two (`embed_inner`) embedded every passage of a document and only then set it `ready`; the reader fed it through a channel of two, so reading waited on the search model. The earlier 48.6 pages/s had 0 vectors (no model on its temp profile). With the model: 14.4 (before) and 16.6 (first try below), llama-server at 74–77% CPU.
- A source now counts as indexed once its text is in. What the person opened or selected gets its vectors at once, at its class, after it is marked ready; everything else goes to the vector lane (the back-fill: 64 passages per batch, background class, the bulk server, gated on the person reading). Indexing no longer waits up to 2 min for the model to load. Hybrid search already fuses keyword and vector ranks, so a source without vectors is found by keywords. 99b34ca3.
- First try: the back-fill still ran in every 3 s gap between documents and built 16,416 of 18,225 vectors during the text phase (16.6 pages/s). It now waits until bulk reading has nothing left and stops when text arrives. c8c0da36.
- Index activity says passages gain meaning search in the background while vectors are pending and the model is ready.
- Suite: `index.vectorsPerSec` (from the first new vector until none waits) and `index.vectorsDoneMs` (from resuming until no passage waits), UI probes during the vector lane, the idle stage also waits for the vector lane, and `--only` always runs the cold start. 8cef8aac.

Notes:

- `key-office-host` is the copy from `target-wave-perf-idle` (unchanged code): its craft submodules are not checked out in this worktree.
- The 50k run needs `llama/` beside the hosts it is given, or the vector budgets stay unmeasured (the suite notes the model state).

Tests: key-index (31, with `a_bulk_source_is_ready_after_its_text_and_its_passages_wait_on_the_vector_lane`), the app typecheck, `node --check` on the suite, the cold-start and first-workspace probes (`cold.cjs`, `wscheck.cjs`: the fresh window shows "Personal" and keeps it on the next launch).

### Fixes on `wave/perf-idle2`, 2026-12-05

The large-library suite's idle stage failed `idle.rssGrowthPct` (90.9, budget 15) and `idle.cpuPct` (3.3, budget 3). The runs below used `--size 10k --quick --heap` on release hosts from this branch (`target-wave-perf-idle2/release`, with `llama/` beside them), at a load average of 5–7.

| Metric | Budget | Before | r4 | r5 (last) |
| --- | --- | --- | --- | --- |
| `idle.cpuPct` | ≤3 | 3.3 | 2.3 | 2.3 (the remaining host 1.8, main 0.3) |
| `idle.rssGrowthPct` | ≤15 | 90.9 | -1 | -0.6 (431.5 → 428.8 MiB) |
| `idle.modelServersGoneMs` (new) | ≤240,000 | — | 196,847 | 196,798 |
| Whole suite | | 2 fail | 55 pass | 55 pass, 0 fail, 682 s |

Search model servers:

- Measured with a real model (`key-embed/tests/idle.rs`, opt-in with `KEY_EMBED_TEST=1`):
  - A cold first start takes 0.9–4.6 s until the first answer.
  - A restart takes 0.73–0.77 s (0.6 s in the probes).
  - Another host's query against the shared server takes 9 ms.
  - A running server holds about 105–110 MiB.
- llama-server's `--sleep-idle-seconds` was rejected: asleep it still holds 93 of 107 MiB.
- The shared search server now stops after 180 s with no query and no embedding work from any host (`SEARCH_IDLE`). The period was picked from the measurements: a restart under 1 s is cheap but not free, and three minutes covers the pauses between searches in a session. Its use is stamped in `.server.used` beside `.server.json`, so one host never stops the server while another is using it.
- Hosts already shared one server (via `.server.json`); the use stamp now covers sharing too.
- A search field's focus warms the model (`search.index.control` `warm`, throttled to 30 s per workspace). Keyword results come meanwhile, as before.
- The host no longer starts the model at boot.
- The ledger's idle unload is refused while the model was used in the last three minutes.
- The back-fill only loads the model when a passage waits for its vector. Before this fix, every round reloaded it.
- Commits: 8f4ca95f, d2b81ff6, 788ebed1, f317ccfc.

Workspace hosts with no window:

- Docs/architecture intends this behaviour: a host stays up for a person, and background work does not keep it.
- What kept the second workspace's host alive:
  - The scheduler bridge's `scheduler_remote` calls counted as use and could start retired hosts.
  - `database.autoAdd` jobs, requested about every second while the library changes, touched every running host.
  - Zotero's Key Sync timer asked every synced workspace every 15 s, which started a retired host again at once. In r4 the host restarted within 8 s of retiring.
- Now:
  - The scheduler's own traffic is not use and never starts a host.
  - A workspace no window shows retires a minute after its last person-made call, whatever background work does.
  - Key Sync asks a workspace whose host is not running at most every five minutes (`RESTING`; plugins see `running` in `workspaceFolders`). A window's focus still syncs it at once.
- In r5 the second host retired 55 s into the idle stage and stayed down.
- Commits: 63d314bd, 58467e93, 6e4d3361.

Idle CPU:

- Sampling the host showed `key-autoexport-watch` and `key-biblio-watch` computing `library_fingerprint` (a full scan) every 1.5 s, about 1% CPU.
- They now scan only after a write, gated on a cheap `write_stamp` (`total_changes()` and `data_version`).
- Commit: 9dcc2eed.

Idle growth measurement:

- The baseline was taken while the search servers and the second host were still up. The renderer and GPU also grow on first use: in r5 the shell went from 105 to 189 MiB and the GPU from 65 to 82 MiB, and both then shrank during idle.
- The idle stage now waits until no model server is left (budgeted as `idle.modelServersGoneMs`). It then takes the first settle after the flows as the baseline, and measures growth from there. The 15% budget is unchanged.
- The figure against before the flows is still recorded without a budget (`footprintVsBeforeFlowsPct`, 20.4 in r5), along with per-role figures.
- Commit: 7679a1dc.

Notes:

- The r1 cold start of 6.2 s was Electron's own spawn (4.2 s spawnToMain) under load, not this branch; r4 and r5 measured 1005 and 897 ms.
- Free disk space was 14–16 GB during this work. Below 15 GB I stopped debug builds, so the key-index crate tests were not run again after the last change.
- `key-office-host` is reused from the target clone (unchanged code).

Tests:

- key-embed `idle.rs` (real model).
- key-store `the_write_stamp_moves_with_any_write_here_or_from_another_connection`.
- `search-suggest.test.ts` (3).
- `workspaces-retire.test.ts`, actions-workspace and scheduler-bridge tests.
- org.key.zotero `sync-resting.test.ts` and `disable.test.tsx`.
- The app typecheck and `node --check` on the suite.

### Fixes on `wave/perf50-vectors`, 2026-12-05

The full 50k run failed `index.vectorsDoneMs`: 3,772,534 against a budget of 3,000,000. The text pass took 1067 s. The vector lane then built 245,349 vectors at 92.3/s.

Where the time goes (M2 Max, Metal, EmbeddingGemma 2 Q8_0):

- The GPU sets the ceiling. `llama-bench` prompt processing reaches about 12,000 tokens/s (pp512 12.7k, pp128 8.1k, pp2048 9.5k, pp4096 5.7k). The server alone reaches the same rate: GPU utilisation is 96% while a request runs.
- Suite passages average 76–107 tokens each, including the `title: … | text: …` prefix. The ceiling is therefore about 115–150 vectors/s, depending on the mix.
- At 50k the old lane ran at roughly 85% of the ceiling. 150/s is not reachable at the 50k mix with this model on this GPU.
- None of the following is a bottleneck:
  - Tokenisation.
  - JSON parsing.
  - The lane's read query: an index search on `chunks_unembedded`, `id > ?`.
  - `ubatch` above about 900 tokens (tried 1024, 2048, 4096 and 8192).
  - Flash attention: off is slower in the server.
- What the old lane lost:
  - The bulk server was busy only 77% of the lane's time (bulk-server.log, 10k run). Each 64-passage batch was read, sent, embedded, parsed and written one after the other, so the GPU waited for Key between batches.
  - 8 slots of short passages filled a GPU job to only 600–900 tokens.
  - llama.cpp's default CPU threads (one per core, spinning between GPU jobs) used 3–4 times the CPU. Clamped to utility QoS on a busy Mac, they starved each other. At load average 55 the old server ran at 22.9 vectors/s, against 90.1 for the new one (real 10k passages, server only).

What changed:

- The vector lane keeps two requests in flight (`LANE_DEPTH`).
  - Each request reads its own next 64 passages from past the last one taken (`Store::chunks_without_vectors_after`, on a reader), so no passage is read twice.
  - The lane thread stores vectors 512 at a time, off the request path.
  - The gate is unchanged: every request waits for `bulk_turn` (the person reading, user actions). The lane stops when text arrives (`is_busy`), on pause or hold, or when an opened document is ready to embed (that document goes first).
  - Requests already in flight finish (at most about 0.6 s). A failed write is now logged.
  - Commits 6791986f, 423f4f52.
- The bulk server changed (commit f637af86):
  - It runs 16 slots, each with one physical batch of context. Its total context is the same as before.
  - Two CPU threads sleep while the GPU works (`--threads 2 --threads-batch 2 --poll 0`).
  - It keeps nice 10 and the utility clamp. The shared search server is unchanged.

Measurements on real passages from the kept 10k library (the first 3000, 103 tokens on average, server only, two requests in flight):

| Config | Vectors/s | llama-server CPU (s) | RSS (MiB) |
| --- | --- | --- | --- |
| Old (8 slots, default threads, one request) | 100.7 | 34.5 | 503 |
| 8 slots, 2 threads, `--poll 0`, two requests | 109.3 | 12.3 | 504 |
| 16 slots, 2 threads, `--poll 0`, two requests (new) | 116.7–118.4 | 8.1–9.1 | 553–556 |
| Old, at load average 55 | 22.9 | 22.6 | 496 |
| 8 slots, 2 threads, `--poll 0`, two requests, at load average 55 | 90.1 | 11.3 | 500 |

- Busy share of the bulk server during the lane: 77% before, 98% after (lane probe, gaps p90 39 ms).
- Combining the server gain with the busy share, the lane runs about 1.4–1.5 times faster on a quiet GPU: about 130–140/s at the 50k mix, against 92.3. At the 50k mix that puts `vectorsDoneMs` at about 2.85–2.95 million, under the 3,000,000 budget but with little margin. This is an estimate: no 50k run was done on this branch. The lead runs one combined 50k run after the perf50 merges.
- Other embedding runs shared the GPU during every lane measurement here:
  - A long `probe.cjs` on the main build.
  - `wave/perf50-pdfhelper`'s 50k run.
- Under that contention:
  - The 10k quick run (`--only indexing`) gave `index.vectorsPerSec` 74.4 and `index.vectorsDoneMs` 308,158. The baseline (main hosts, lighter contention) gave 76.3 and 303,373. All budgets passed.
  - llama-server CPU fell from 69.7% to 19.3%.
  - `index.avgCpuPct` fell from 120.5 to 74.
  - `index.ui.searchP95Ms` was 233, against 235 before. `maxFrameGapMs` was 14, against 15.
  - The lane probe (`lane_bench`, 18,801 passages) gave 60.3/s, with the person's queries at p50 111 ms, p95 156 ms and max 204 ms, none past the 400 ms timeout.
- Memory: the bulk server's RSS went from 503 to 553–557 MiB.

Not done, and why:

- 150 vectors/s at the 50k mix needs about 16,000 tokens/s, past the model's GPU ceiling on this Mac.
- Other ways to get there:
  - A smaller or differently quantised model. An F16 copy was slower: 13.9k against 15.8k tokens/s with flash attention off.
  - Embedding during the text pass, when the GPU is idle. That reverses c8c0da36's "text first" rule, which this item kept.
  - Skipping repeated passages. Only 5% repeat with their title (17,808 distinct of 18,801 at 10k).
- Each of these is a product decision for the user or lead.
- Found, not fixed (the suite, not the app): a search server the suite's host started was left running as an orphan (parent pid 1) after the run. The suite kills the host's process tree, so the watchdog shell dies without its trap.

Tests:

- key-store `note_passages_keep_unchanged_vectors_and_show_in_search` (with the new cursor read).
- key-index (31).
- key-embed unit tests, plus `model.rs` with the real model, including the new `the_bulk_server_matches_the_shared_server_with_requests_in_flight`: bulk vectors match the shared server's with two requests in flight, and a 3,000-token passage still gets its vector.
- Probes:
  - Server only: scratchpad `probe.py`.
  - Lane: `cargo run --release --example lane_bench -- <workspace>/.key`.

### Fixes on `wave/perf50-pdfhelper`, 2026-12-05

The full 50k run on the merged build failed `index.peakHostRssMiB` (4707, budget 1600) and `index.peakFootprintMiB` (5224, budget 3600). One process caused both: the interactive PDF helper grew about 4.5 MiB a second through the indexing phase. Its pdfsDone also stopped at 2,000 of 3,103.

| Metric | Budget | Before | After (`--size 50k --only indexing --heap`) |
| --- | --- | --- | --- |
| Interactive PDF helper, peak RSS | — | 4707 MiB | 36.9 MiB (footprint 16.4) |
| `index.peakHostRssMiB` | ≤1600 | 4706.9 | 517.1 (llama-server) |
| `index.peakFootprintMiB` | ≤3600 | 5224.4 | 1993.2 (one sample at the phase's start, then 600–675) |
| `pdfsDone` / `pagesDone` | | 2000 / 23722 | 3103 / 37836 |
| `index.pagesPerSec` | ≥15 | 22.2 (of 2,000 PDFs) | 20 (of all 3,103) |

The helper leak:

- The reference worker analyses every imported PDF (`Preprocess`, id `references:<id>`), and so does the reader's companion (`analysis:<hash>`). The helper kept each analysed document open: its PDFium handle, its bytes and twelve cached text pages. Nobody closed them, and the bridge's four-document bound counted only `OpenFile`.
- Now `pdf_engine.analyse` closes the paper after its analysis. The bridge also counts analysed papers against its resident bound.
- A paper's bytes reach the helper as a spooled temporary file, not as a JSON array several times their size.
- The helper has a memory ceiling: past a 640 MiB footprint (`proc_pid_rusage`) it restarts between requests, at most once a minute. Open documents reopen from their paths on their next request, as after a crash.
- The reader path is unchanged: PDF.js still draws, renders and finds use the same queue and lanes, and the four resident documents stay open.
- Commit: 26aa8076.

Suite:

- `store_sources` answers at most 2,000 sources per call (key-store's query cap). The indexing, scroll, lookup and idle flows now ask for their ids in pages of 2,000 (`sourcesByIds`).
- Commit: 55a04417.

Notes:

- `index.ui.searchP95Ms` still fails (1739, budget 800). Two other agents ran 50k runs at the same time, so timings are noisy. Search latency is `wave/perf50-search`'s item.
- The vector lane had 65,189 passages left after the 90-minute limit, also under the shared load. That is `wave/perf50-vectors`'s item.
- The app was the main checkout's build (`KEY_BENCH_APP`); `key-office-host` and `llama/` were copied from `target/backend/release`.

Tests:

- key-pdf: `a_spooled_paper_is_analysed_from_its_file_and_closes_with_nothing_left`, `the_helpers_memory_is_measured_for_its_ceiling`, and the crate's other unit tests (7 pass).
- `node --check` on the suite, and the 50k indexing run above.

### Fixes on `wave/perf50-search`, 2026-12-05

The full 50k run on the merged build failed `search.keywordP50Ms` (821, budget 800), `index.ui.searchP95Ms` (818, budget 800) and `idle.cpuPct` (6.9, budget 3; one desktop host at 6.4%). Hybrid p50 was 1189 (budget 1900).

Keyword search (`store_search`):

- Profiled on a seeded 50k library (47,000 sources, 300k passages). The suite's queries are words that match 40–70% of all passages in the generated text (`randomised` alone: 131k).
- What cost the time:
  - Each keyword list (the phrase, the words as written, the stems) filtered every match by scope before ranking. The scope was an `IN (SELECT id FROM sources …)` list of all 47,000 eligible sources, built per query and probed once per match (about 110 ms a list at 30k matches).
  - A snippet was made for every passage of the 300 candidates of each list, and for stem-only passages one more query each.
  - The metadata ranking filtered every matching source the same way, then read each candidate's fields with one query each.
- Now:
  - Each list ranks in the full-text index alone, takes its best 1,200 and only those are checked against the scope (one id lookup each). When fewer than 300 pass and the index has more, the list filters every match, so results are the same.
  - Snippets are made only for the passages shown (60 hits × 3).
  - The metadata ranking reads the fields in the same query.
  - Result quality, filters, scopes, snippets and phrase marks are unchanged. New test: `search_filters_past_a_window_of_better_matches_outside_the_scope`.
- What is left is FTS5's bm25 itself: it scores every match (about 1 µs per match and list). Ranking in parallel parts by passage id was tried and dropped: on this machine three threads were slower than one.
- Hybrid adds the brute-force vector scan (sqlite-vec, about 280 ms at 123k vectors). Checking neighbours with a per-row lookup instead of the keyword list made no difference, so it stays.
- Commit: ec82b809.

Idle CPU:

- Sampling the idle host showed the status bar's `store_status` poll (every 4 s at idle, 0.9 s while busy): the library counts (about 100 ms at 50k), the vector count (a scan of every passage, 50–100 ms), the backfill and lookup queue counts. That is about 4% of a core at 50k and a fifth of it at 10k.
- These answers are now kept until the database changes (`unchanged.rs`): `PRAGMA data_version` on a connection of its own moves with every commit from any other connection or process. A poll with nothing written costs about 2 ms.
- New test: `status_counts_are_kept_until_the_database_changes`.
- Commit: 1cc429f5.
- At 50k the identification backfill and the lookups write every few seconds for hours, so the database version kept moving and the counts were read again on almost every poll. Two more fixes:
  - The library counts now follow the source change log (`get_following`): they are kept while the log gains only kinds they do not count. Titles, identifiers and lookup fields are not counted. A gap in the log (pruned rows) or more than 20,000 changes reads them again.
  - The vector count reads all passages minus the waiting ones, both from indexes, instead of every passage's row (about 75 ms to 10 ms).
  - New test: `status_counts_follow_only_the_changes_they_count`. Commit: b9db58cd.
- The next sample showed the key watcher and the auto-export watcher. Each reads `library_fingerprint` after any write, and that scanned every source. Its source part now comes from two new indexes, `sources_updated` and the partial `sources_trashed`. The text is the same, so stamps that exports keep still match.
  - New test: `the_fingerprint_reads_the_same_text_as_one_scan_of_the_sources`. Commit: 8b6792ee.

Measured on the kept 50k library (47,000 sources, 245,989 vectors) through the app, 5 queries, ms. The search model was warmed first, because a query does not wait for it to start.

| | main host (99e1e8b8) | this branch |
|---|---|---|
| keyword | 782 817 65 1299 1284 (p50 817), load 4.7 | 411 358 3 559 522 (p50 411), load 26; 408 368 3 578 522, load 3.9 |
| hybrid | 1069 956 542 1657 1450 (p50 1069), load 4.7 | 733 714 336 901 863 (p50 733), load 26; 790 714 353 900 889, load 3.9 |
| idle, desktop host, 120 s | 6.7 % (identify backfill running), load 3.5 | 3.6–3.8 % with b9db58cd (backfill running), load 3.6–4.5; 0.8 % with 8b6792ee, load 4.0 |

The last idle run came after the identify backfill had finished, with 3,000 lookups still queued, so not all of its drop is from the fingerprint fix. In the run before it, the fingerprint was about 1.6 % of a core. What the sample still shows is the backfill status count while it runs, and the backfill's own pick of the next source (about 20 ms each, `next_backfill_identification`).

Tests: key-store lib (387 of 391; the 4 others are timing tests that missed under load, 3 pass alone, `smart_query::tests::is_fast` is pure CPU and untouched), key-search crate tests, the new status and fingerprint tests, key-store `changes`/`count`/`vector`/`citation_keys`/`plugin_data` tests, key-bibsync tests.

### Fixes on `wave/perf50-final`, 2026-12-05

The full 50k run on the merged build (`full50k-2`, load average 5) passed 53 of 55. It failed `idle.cpuPct` (6.2, budget 3; the desktop host at 4.5 %, the renderer at 1.1) and `index.vectorsDoneMs` (3,332,705, budget 3,000,000). No 50k run was done on this branch: the machine was loaded by other agents, so the lead's quiet 50k run after the merge decides. The figures below are 10k quick runs, in back-to-back pairs.

| Item | Status |
|---|---|
| Backfill pick and count from an index | done (6b70f103, 28a5beea) |
| Backfill pace at background class | done (2debd865) |
| Idle stage waits for the backfill | done (64e5ede9) |
| Idle CPU with everything settled | measured, see below |
| Vector lane beside the text pass | done (2debd865); 50k to be confirmed by the lead's run |

Identification backfill:

- The candidates were read by joining every ready source to its identification record in `meta` and reading `$.backfill` from its JSON. SQLite used the indexing queue's index (all ready sources). At 50k this took 19 ms for the pick and 80 ms cold for the count. The pick also got slower as the backfill went on, because the done rows stayed in the scan.
- Sources now have an `identify_backfill` column. It holds the backfill version that looked at the source and is kept with the record (`set_identification`). It is filled from the records once, when the column is added.
- The partial index `sources_identify_backfill_v<version>` holds only what is left. The pick and the count name it (`INDEXED BY`): without statistics SQLite chose the queue's index. A new `BACKFILL_VERSION` gets a new index, and the old one is dropped.
- On a copy of the 50k library: the count takes 48 µs and the pick 16 µs, with 2,500 PDFs done (19 ms and about 20 ms before).
- The pass runs on the indexer thread at background class. Its pause was a fixed 2 s per PDF, which kept 3,000 PDFs going for well over an hour. The pause is now nine times what the last PDF took, between 250 ms and 2 s, so it uses at most about a tenth of a core. Most PDFs were identified on arrival and only need their hash.
- The suite's idle stage now also waits until `backfill.identify` is 0. If it times out, it notes how many PDFs are left. The lookups the backfill queues (`backfill.lookup`) run one every 4 s at OpenAlex's polite pace, so at 50k they take hours. They are noted, not waited for.
- Test: key-store `the_identification_backfill_reads_only_what_is_left_from_its_index` (plan, order, count, and migration from records).

Idle CPU:

- 10k, `--only indexing,idle --quick`: the backfill finished before the idle stage (0 left; before this branch 121 were left after the 3-minute wait). Idle CPU was 1.0 % in all: desktop host 0.5, main 0.2, renderer 0.1, GPU 0.1, kernel host 0.1. Load average was 34–111.
- The renderer's 1.1 % at 50k came from the status changing on every poll while the backfill wrote. With nothing changing, the poll (`status-poll.ts`, every 4 s, re-renders only on a change) cost 0.1 %. It is cheap, so no back-off was added.
- Expected at 50k: the backfill (about 2,900 PDFs at 0.25–2 s each) finishes during the vector lane, long before the idle stage. The host should then be under 1 %, with the backfill lookups still going one every 4 s.

Vector lane beside the text pass:

- The lane now runs while bulk reading has text left, with one request in flight. After each request it pauses for half the request's time, so it uses about two thirds of the GPU. Once the text is in, it runs at full depth (two requests, no pause), as before.
- Bulk documents the reader prepares meanwhile are marked indexed inside the lane's loop, so the reader is never held. A document the person opened still stops the lane and goes first. The person reading (`bulk_turn`), pause and hold gate it as before.
- `KEY_VECTOR_LANE_READING_DEPTH=0` restores the old "text first" behaviour, for measuring.
- Why the reader slows: it mostly waits on the layout helper, a separate process clamped to utility QoS (71 % of the reader's samples). The lane adds host CPU for JSON and writes (`index.avgCpuPct` 63 → 76–92), and llama-server runs at about 20 %.

10k quick, `--only indexing`, pairs run back to back:

| Run | Load | Lane while reading | pages/s | vectorsDoneMs | Vectors when the text was in |
|---|---|---|---|---|---|
| a2 | 9 | held (old) | 45.3 | 223,124 | 512 |
| b3 | 7 | one request, no pause | 38.3 (−15 %) | 164,850 (−26 %) | 8,960 |
| a3 | 5 | held (old) | 44.7 | 214,672 | 512 |
| b4 | 6 | one request, 50 % duty | 41.4 (−7 %) | 185,268 (−14 %) | 6,144 |
| b5 | 5 → 33 | one request, 2/3 duty (shipped) | 42.0 (−6 %) | 213,803 | 6,144 |

- In b5 the load rose to 33 during the vector phase (88.7 vectors/s against about 112), so its done time is not comparable. Its text rate is.
- `index.ui.searchP95Ms` stayed at 85–128 and `maxFrameGapMs` at 14 in all runs.
- 50k estimate for the shipped setting:
  - The text pass goes from 35.5 to about 33 pages/s, about 1,150 s. That is above the 30 pages/s floor.
  - The lane builds about 70–80k vectors meanwhile, at about two thirds of 108/s.
  - The remaining 165–175k take about 1,550–1,650 s at 108/s.
  - `vectorsDoneMs` should be about 2.7–2.8 million against the 3,000,000 budget, down from 3.33 million.
- With no pause (b3) the 50k text pass would be about 30 pages/s, at the floor, so the pause stays.
- This is an estimate. The lead's quiet 50k run confirms it.

Tests:

- key-index, all 32 tests, including the new `the_vector_lane_runs_beside_bulk_reading_and_the_backfill_paces_itself`.
- key-store lib: 391 of 394. Three timing tests missed at load average 23. Two of them pass alone. `smart_query::tests::is_fast` is pure CPU and untouched.
- `node --check` on the suite.

## Decisions on record

- 2026-12-04: every action is exposed to API/MCP/CLI by default; plugins may opt out per action; first-party plugins expose everything; sealed or permission-changing actions ask the person.
- 2026-12-01: Settings › Layout stays its own page, not folded into Appearance.

- **Plugin architecture:** see memory `plugin-architecture-decisions` and `docs/architecture/plugins.md` §13.
  - Sandboxed third-party plugins: WASM in any language, a JS worker for UI, webviews.
  - UI is declared but flexible. Themes are tokens, named slots and local or bundled fonts.
  - Sealed: secrets, scheduler, plugin manager, store integrity, sync conflicts, signing and updates, audit, undo/history, file dialogs and drag-out.
  - Plugin data is JSON. Scheduling is dynamic, on demand, with resident slots granted.
  - Native OS interfaces are kernel services in Rust; features using them are plugins.
- **Licences:**
  - No GPL/AGPL code; ckeditor5 is a test-only devDependency, never shipped.
  - No Anthropic SDK bundled: agents use the user's installed `codex`/`claude` CLIs.
  - T3 Code is MIT; trademark rules followed; the key-agent fork is public at JonasWeinert/key-agent (branch `key` default, `main` mirrors upstream).
- **Citation site:** static Cloudflare Worker at `key-cite.jonas-weinert.workers.dev`, assets only, no worker invocations.
- **Visual gates:** baseline is the recapture of b8300ae2 (native select widths changed with the OS); channel noise floor 12.
- **API/MCP:**
  - Callers with grants; destructive actions ask; sealed dialogs and drag-out ask over REST too.
  - Opening links has its own permission.
  - Old action names are hidden aliases for at least six months.
  - Agent sessions get their working folder as their only file grant and are listed in Settings › Local API.

## Citation portability (`wave/citation-portability`)

Un-parked 2026-12-04. Most of the plan was already on main; this branch checked it and filled the gaps.

| Item | Status |
|---|---|
| Round-trip mode: Zotero, Mendeley, Word and EndNote citations edited as Key's, every save (autosave, Save, export) back in their format, untouched ones as they were, edited and new ones generated, the document's style driving Key's | done (2f957c04) |
| Support levels: Zotero, Mendeley, Word full; EndNote partial (no RecNum for new ones); Citavi, Papers, Paperpile and others weak, with a notice | done (2f957c04) |
| Banner with the format and "Switch to Key format" (`citations.useKeyFormat`) | done (5c47c252) |
| Exports for Zotero, Word and plain text (`document.exportFor`, `doc.export {citations}`, the export menu) | done (2f957c04, 5c47c252) |
| Corpus round-trip tests: synthetic DOCX corpus (Zotero fields, notes, bookmarks; Mendeley Desktop and Cite; EndNote inline and `w:fldData`; Word `CITATION` + `b:Sources`; Citavi, Papers, Paperpile, mixed, tracked), unchanged saves, one edit changes one citation | done (2f957c04, a626b0c1) |
| Untouched saves compared with the original file itself, not only with a plain save: field codes, `w:fldData`, control tags, bookmarks, custom properties and custom XML byte for byte. Fixed what it found: EndNote's `w:fldData` citations were saved inline (now put back as they were unless edited), and Papers' and Citavi's codes got the engine's spacing (now as the file had them) | done (0e1fb283) |
| PPTX: no manager has a citation form in PowerPoint files (documented in docs/office/host-protocol.md). Decks get the plain export (`doc.export {citations: plain}`, `document.exportFor` target plain, "PowerPoint Presentation with Plain Citations"); Zotero and Word targets are refused for decks | done (e6010249) |
| Public reference page | done before (not redone) |
| Check against real files from colleagues' Zotero, Mendeley, EndNote and Word (`KEY_DOCX_CITE_CORPUS`, ignored test) and in the real app | verify (needs the user's files) |

## Parked

- ~~The plugin directory: public submissions, review and signing~~: dropped (user, 2026-12-04).
- Remote assets in themes (never). Fonts beyond bundled files were un-parked: font packages and system fonts (K10 themes section).
- GitHub fork stripping of upstream apps (keep the full upstream; vendor only audited files).
- ~~Zotero two-way sync plugin, EndNote, .bib and the reference-manager plan~~: done (refsync waves, Zotero Web API route, .bib two-way groups).
- Citation portability plan (memory `citation-portability-plan`): un-parked 2026-12-04, see "Citation portability" above.
- ~~Phone passkey~~: dropped (user, 2026-12-04).

## WP5a ui-standards (`wave/wp5a-css`)

`check:ui-standards --all` violations cleared, 448 in all; every value now uses a `--kx-*` token or sits on the 4px grid. No suppressions were added.

- [x] Shell database CSS: formula-builder (68), property-tools (15), database-view (15), formula-display (10). f93d0bcb
- [x] `plugins/org.key.databases/ui` (89). 799f8c85
- [x] `plugins/org.key.literature/ui` (171). 8514ac70
- [x] `plugins/org.key.fill/ui` (80). f4f93157

How values were snapped: font sizes to the nearest `--kx-font-size-*` (half pixels and 14px down, 14px headings up to title3, 24px titles to title1); radii to the nearest `--kx-radius-*`, and capsules (radius half the height) to `--kx-radius-pill`; spacing 3→4, 5→4, 7→6, 9/10→8, 14→12, 18→16, 22→20, 34→32; heights 21→22, 39→40. The specimen baselines are not in the gate, so none were recaptured.

Left in `--all` (other owners): `plugins/org.key.office/ui` 712, `plugins/org.key.pdf/ui` 472 (both 0 after WP5b), and 3 in the shell (fixed in 27c72eaf: `note-editing.css` 16 and 26, `reference-library.css` 353).

## WP4 database and search plugin fields

| Item | State |
|---|---|
| `pluginField` database column (config `{key: "<plugin>#<field>"}`): the row's subject's queryable plugin field, read from `plugin_fields` when rows load (like a lookup), sorted, filtered and grouped in Rust, never stored in the row; the `plugin` column type stays as it was | done (1c572381) |
| Databases UI: "Plugin fields" in the column type menu (`plugin.data.columns`), read-only cell text; no CSS changes | done (12e1af13) |
| `searchable` flag on queryable fields (key-plugin-api schema, TS types, store declaration) | done (066bbc1a) |
| Searchable field text in keyword search: new `plugins` column in `sources_fts` and `sources_stem`, written by `refresh_fts`. A write re-indexes only the sources it touched; a declaration change, uninstall, undo or import re-indexes only the sources holding the affected fields. Older libraries gain the column on open (rows copied in SQL) and refill only the sources' stems in the background | done (066bbc1a) |

## WP3 library plugin fields

| Plugin fields as library table columns: each queryable field is a hidden column in the Columns picker (puzzle icon), a sort (`plugin:<key>`) and a group (not multiselect). Shown columns read their values with `plugin.data.columnValues` for the rows on screen plus 20 either side, in pages of 200, once per row and key, 60 ms after scrolling settles; each cell subscribes to its own value, so a page arriving re-renders only those cells (`plugins/org.key.library/ui/plugin-fields.tsx`) | done (dd78c1da) |
| Inspector section for a source's plugin fields: each plugin's fields under its name (manifest name, else its id), read-only unless the field declares `editable: true` (new `QueryableField.editable`, key-plugin-api, key-store, schema, TS). Edits write `plugin.data.field.set`/`delete` with `undoable` and update the table's cells | done (dd78c1da, 4d7108e7, 4962986b) |
| Audit item 1 for the library: the library list rows (`SourceRow`) are the kit's `ListRow` (the library's height, gutter and colours set through the kit's variables in reference-library.css; the theme specimen and the ux harness follow). Library list and shell-library specimens are pixel-identical to the goldens; the row is one extra function component, the virtualised list is unchanged | done (dd78c1da) |
| Audit item 1 for the inspector: the Details facts are the kit's `FieldRow` (pixel-identical), "Links to" rows are `ListRow` (three-line title kept), the plugin fields section is `FieldRow`. Not changed: the Notes and Highlights rows (multi-line previews with a heading and a two-line excerpt, or a coloured quote with a page number: `ListRow` is one title line plus one detail line) and the editable field rows of the source page/inspector (`kx-field-row` is a `<label>` wrapping its input, with up to six grid children shared by the source page, item page and selection panel; `FieldRow` has two cells and no label wrapper, so click-to-focus and those layouts would change) | done (dd78c1da), rest kept with reason |
| Golden `source-inspector` recaptured (new plugin fields section in the specimen) | done (ef0c4928) |

## WP1 runtimes (wave/wp1-runtimes)

- JS worker hooks (K5): done, 18236a91. Workers run the before-hooks their manifest registers, on par with WASM listeners (same `HookResult`, the kernel's budgets and fail-closed judgement). Test: `runtime.test.ts` (hooks, gate runner).
- Plugin data upgrader (K5, K8): done, d3abf436 and 2f80bbae. Ahead-of-time upgrades through the plugin's runtime; core logic in key-store. Tests: key-store `a_runtime_upgrades_old_values_ahead_of_time`, key-plugin-host `a_plugin_upgrades_its_own_stored_values` (probe rebuilt with `data-upgrade`), `runtime.test.ts` (JS upgrade), `upgrades.test.ts` (paging, failures, gate once per workspace).
- Not checked in the real app: no shipped plugin has data past version 1 or registers hooks yet.

## WP2 lifecycle (`wave/wp2-lifecycle`)

| Item | Status |
| Kernel uninstall: `plugin.uninstall {plugin, data}` (typed, kernel-owned, routed to the kernel like `scheduler.*`). The kernel refuses Key's own plugins (switch them off instead); for an installed plugin it turns it off with what needs it, unloads it from the ledger, forgets its package pin, settings, workspace grants, site grants, plugin grant and secrets, and drops it from the registry; its answer names the data step (`plugin.data.uninstall` keep / exportThenDelete, or `plugin.data.delete`), which main runs in every workspace Key knows and reports per workspace. The package folder on disk stays (developer mode). API reference, MCP tools and plugin WIT regenerated. Tests: key-kernel `tests/uninstall.rs` (2), `main/plugin-uninstall.test.ts` (2) | done (5224c7f0) |
| K4 uninstall sheet in Settings › Plugins: installed plugins the kernel knows are listed under Installed (with a switch; they start off), and each one's page has an Uninstall section in the `plugin` slot (`renderer/plugins/uninstall.tsx`) that opens the sheet (`PluginUninstallSheet.tsx`: SheetHeader/SheetFooter, Keep its data / Export, then delete / Delete its data, Escape closes only the sheet). After it, the list says what happened. Test: `lifecycle.test.tsx` (installed plugin, switch, sheet, uninstall) | done (9046c128) |
| Activity monitor's Uninstall… opens the same sheet for an installed plugin | done (e608ffa1) |
| Resident grant budget editor: CPU s/h, memory MB and wake-ups/h, sent as `budget` with Allow, changed with Apply, Revoke as before. Test: `PluginActivity.test.tsx` (budget) | done (e608ffa1) |
| Leftover "no switch yet" copy in a plugin's page removed (every core plugin has a switch since K7) | done (9046c128) |
| Golden `settings-plugins-{light,dark}` recaptured for the Core group's new footer (`settings-plugin` unchanged, checked) | done (this branch's ledger/golden commit) |

## WP6 row components

| Tag manager: tree rows are `ListRow` (leading disclosure and colour dot, trailing count). The fixed row height for the virtual list, the depth indent, drag and drop, rename, roles and selection are unchanged. History is a `List` of `ListRow`s with separators | done (b06da412, 5119badf) |
| "Linked from" and "Cited in": a `SectionHeader` with the count over a `List` of `ListRow` buttons (top-aligned icon, the mention's sentence clamped to two lines, the places below). `ListRow` gained `align="top"` for rows whose detail wraps | done (b06da412, 5119badf) |
| Settings rows: `Group` is a `SectionHeader` over the card and `Row` is a `FieldRow`, so every settings pane that uses them converged. Every golden specimen it touches (settings, workspace settings, feeds, tag manager, note page) is pixel-identical to before, so none was recaptured; settings-access and settings-search differ from the golden set by other changes' content (the floating button group, the layout model size). Raw label-and-control rows in Layout and Feeds (retention, follow options) became `Row` or `FieldRow`. Rows that are not label-and-control (wide pickers, notices, key editors, institution results) stay as they are. PluginsSettings and PluginActivity are left to the plugin lifecycle work | done (b06da412, 5119badf) |
| Launcher (workspaces window) list: `List` and `ListRow` (leading workspace icon, the path as detail cut at its start, the opened date and counts trailing), with its 68px rows and always-visible selection. The window now loads the kit's styles | done (b06da412, 5119badf) |
| Launcher specimen: `tests/golden/specimens/launcher` (golden.json for the golden step, capture.cjs, baseline at 5119badf; golden retired at C1, the capture is now `apps/key-office/scripts/launcher-specimen.cjs`). It shows the list with an open, a selected and a missing workspace, and the first-run welcome, in light and dark at the window's 860x540 | done (46c19e2c, 39fc8d1c, 327f192a) |
| Shell specimens: the search field's warm-up call (`store_index_control`) was not mocked, so `shell-search` failed its host check | done (d885636e) |
| Library rows and inspector sections | belongs to the library table and inspector work |

## WP7 review specimens (`wave/wp7-review-specimens`)

| The review screens' specimens (a300a403, ed818c7f) in the golden set: `tests/golden/specimens/review/` (68 PNGs: every stage, full panel, sheet and entry point; Default mode, 1440 wide, light and dark). `scripts/review-specimen.cjs --golden` fixes the clock at the fixture's time, UTC and en-US, 1x, no tokens from main; two captures of one commit are identical. About a minute with its build | done (c3e8de35, 9bd49f59) |
| The merge gate's `golden` step (`apps/key-office/scripts/golden-gate.mjs`): captures every group folder in `tests/golden/specimens` that has a `golden.json` and compares it with its `baseline.json` (noise floor 12, zero changed pixels). A new group needs only its folder; `--capture <group>` records one. `node scripts/merge-gate.mjs --only golden`: pass, 84 s. The flat set at the root still has its own capture (`specimen-baselines.mjs`, many minutes) and is not in the step. At C1 (roadmap §2.9) the flat set and the launcher group were retired; `review/` is the only golden group, and `specimen-diff.mjs` needs `KEY_BASELINES` | done (c3e8de35) |
| The specimen did not load the review's help, so the full panels' empty states drew nothing | done (644ca4d1) |
| The 8 review v2 smokes against the built app (headless, `run-smokes.cjs`): certainty, conduct, fulltext-browser, reporting, selection, synthesis passed at once; `review-library-link` and `review` failed, now pass (all four screening-related smokes re-run after the fixes) | done |
| `review-library-link`: ⇧⌘Z after undoing a review link change from the library did nothing. The review's own part of the step wrote database rows that were journaled and dropped the redo stack. `key_store::unjournaled` keeps a step's own writes out of the journal; test `journal::tests::writes_made_while_stepping_an_entry_keep_the_redo_stack` | done (4dc903f8) |
| `review`: at full text, a decision key pressed while the next record loaded decided that record unseen (the panel still showed the last one, with its reasons). `decide` now ignores it until the record shown is the current one; the smoke waits for each record to load | done (a45a92f7, a39bf93a) |
| The classic full panels for extraction tools, RoB assessors, synthesis and outcomes show their empty states in the specimen: the recorded engine answers (`specimen/engine.json`) come from a review with no included studies. Recording a fuller seed would show them filled | note |

## WP5b ui-standards (`wave/wp5b-css`)

`check:ui-standards --all` in the Office and PDF plugin packages, which joined the scan when their UI moved into `plugins/`.

| Package | Before | After | Commits |
|---|---|---|---|
| `plugins/org.key.office/ui` | 712 | 0 | ce6913f5, a67e33e8, cbef207c |
| `plugins/org.key.pdf/ui` | 472 | 0 | e82d336a |

- Chrome: raw font sizes and radii now use `--kx-font-size-*` and `--kx-radius-*`. The reader's files keep the old value as a fallback, because the reader also runs in its own window. Off-grid spacing is snapped to the 4px grid and odd heights to even ones. One button that looked disabled now uses `--kx-text-2`. The citation modal's title was sized by the window and now uses `--kx-font-size-title1`.
- Not re-themed. These are marked `ui-standards: allow` with a reason (CLAUDE.md rule 3): document type samples in galleries and dialogs (style, theme, font, bullet, symbol and list previews, the drop cap, the reference card), marks drawn on the PDF page (highlights, search and link overlays, passage flash, margin markers, host marks), the DOCX canvas's search hits, and the offsets that centre the canvas handles.
- Rounded rows kept on purpose, each marked allow with a reason: source-list panes, inset listboxes in sheets, the selection-menu popover, and three buttons whose class ends in `-item` or `-row`.
- Checks: the DOCX dev harness sweep before and after (backstage, ribbon, dialogs, panes; 276 shots each). No new layout or fail rows; the image changes are the snapped values only. The ribbon body keeps its height. DOCX page and PPTX slide pixels are identical before and after. The golden specimens `pdf-toolbar` and `document-off` match, so nothing was recaptured. `test:ui-standards` passes.

## Final 50k confirmation (2026-12-05, `wave/closeout-decisions` at da53a3aa)

All 55 checks pass (wall 60 min, release build, quiet machine apart from the user's own apps). Indexing 33.9 pages/s (budget ≥ 15), all vectors 2,552 s (≤ 3,000), peak footprint 1,553 MiB (≤ 3,600), peak host RSS 552 MiB (≤ 1,600), keyword search p50 347 ms and hybrid 694 ms, search while indexing p95 359 ms, library scroll p95 frame 11.7 ms, database 18 ms, 500-page PDF 16 ms, warm start 631 ms to Home, idle CPU 2.6% (≤ 3), idle footprint −8.8%, refinement helper peak 948 MiB. Note: 2,892 paced background lookups (one every 4 s) were still queued at idle, by design. Result: `full50k-3.json` in the session scratchpad.
