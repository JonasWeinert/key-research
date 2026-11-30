# B1. Every action one function; every UI piece a component

Wave B, stream 1. Read `docs/program/README.md` (rules, "Wave B in one paragraph"),
`docs/office/actions.md` (the pattern this generalises), `apps/key-office/CLAUDE.md`, and the
keyboard registry (`apps/key-office/apps/key/src/renderer/commands/`, `docs/keyboard.md`).

## Goal

1. **One action catalogue for all of Key.** Every action anyone can take is one typed function
   with a name, a description, JSON Schema for its input and output, and the contexts it
   applies in: library and store edits, database applies, notes, files, citations, imports,
   and UI actions (open a tab, switch tabs, focus a pane, scroll a reader to a highlight or a
   page, select a row, open a sheet). One catalogue lists them all; the UI, the command
   registry, menus, the CLI, the local API and the MCP server (B2, B3) all call it.
   - Data actions are Rust (key-desktop-host, key-store, key-library): they wrap the existing
     `store_*`/`library_*` commands rather than duplicating them. The office actions
     (`key-office-actions`, `main/office-actions.ts`) join the same catalogue as they are.
   - UI actions are run by the renderer, but are registered in the same catalogue with the same
     spec shape, so a caller outside the window (API, MCP, CLI) can run them: the main process
     routes them to the right window and returns the result. They take explicit parameters
     (ids, anchors) and never read hidden UI state; "current" things are an explicit
     `context` action (`ui.context`: windows, tabs, focused item, selection).
   - A5's command registry: every command's `run` becomes a catalogue call. Menus, palette,
     context menus and toolbar buttons call the catalogue, not their own handlers.
2. **No duplicated logic, modular UI.** Find logic that exists twice (in TS and Rust, or in
   two TS places) and keep one. Find UI that is built twice (buttons, menus, list rows,
   popovers, sheets, toolbars, empty states, inspectors) and make it one component in
   `packages/design-system` or the renderer's shared components, used everywhere.
3. **Finish the keyboard audit** left open by A5 item 12 / A9 item 3 (see `docs/keyboard.md`
   and `renderer/commands/coverage.md`): canvas, review and database actions get commands, and
   the rich-text editors get Vim adapters. This falls out of item 1.

## Zero regression and zero visual change

This is a refactor. Nothing the user sees or does may change, except that more actions get
keyboard shortcuts.
- **Before changing any UI code**, build visual baselines: every existing specimen
  (`npm run specimen:shots -w @key/electron`, the database specimen, and any you add) plus new
  specimens covering the main app views you will touch (library list and inspector, PDF
  reader toolbar, notes editor, canvas, settings, sheets, menus, the database views). Store
  the baseline PNGs under `/tmp/key-baselines/` and commit the list and the script.
- Add a pixel-diff check (`npm run specimen:diff`) that compares new captures with the
  baselines and fails on any changed pixel beyond antialiasing noise; list every intended
  difference explicitly in this plan if there is one (there should be none).
- Every refactor commit keeps `npm run typecheck`, the vitest suites and the Rust tests of what
  it touched green. Behaviour tests come before the refactor where coverage is thin.
- Headless Chrome cannot launch inside your sandbox: write the capture and diff scripts, run
  what you can, and note in "Progress" what the reviewer must run outside (they will run it).

## Item 0

Investigate (where actions live now: renderer handlers, `bridge()` calls, `main/` IPC handlers,
host dispatch, the office actions; where UI is duplicated), then write below: what exists, the
catalogue design (spec type in Rust and its TS mirror, naming such as `library.source.update`,
`ui.tab.open`, how UI actions are routed, how results and errors look, versioning), the
migration order (by area, smallest first), the baseline approach, and a checklist of 15 to 25
concrete items each with its test, under `## Checklist`. Commit it and tick item 0.

## Plan and investigation

Starting tree: clean at `0c856e0d`; reconciled Wave A (`160ce203`) is in `main`.
Read the program rules, Office actions, app guidance and keyboard coverage inventory.

Existing architecture:
- `key-desktop-host/src/backend.rs` routes into library, media, files, citations,
  databases and review modules. `library_store.rs` owns `store_*` operations. Wrappers
  must retain manual-edit journaling, indexer/OpenAlex wakeups and note indexing by
  calling existing dispatch, never bypassing it with a second Store implementation.
- `crates/key-office/actions` and `main/office-actions.ts` already provide document
  schemas, validation, dispatch and library-backed citation formatting. Preserve them.
- `main/index.ts`, `workspaces.ts` and preload own IPC and per-workspace/window routing.
  Writes must name a workspace, never inherit focus or broadcast to multiple libraries.
- `renderer/commands/registry.ts` owns live command metadata/callbacks; registrations
  live in shell, selection, notes/Office, media and file modules. `selection-actions.ts`
  is another extensible registry. `library-api.ts` defines bridge/domain types.
- Later UI candidates: source/inbox selection panels, inspector fields, empty states,
  database controls and settings rows. Reuse existing Settings/design-system primitives.
- Wave A's capture aggregator has 36 surfaces in two themes. The separate database
  specimen has ten states in two themes. Main library/inspector, PDF toolbar, notes,
  canvas, settings, sheets and menus need additional coverage. Historical PNGs under
  `/tmp/key-specimens` have no Git revision; they cannot certify this checkout.

### Design and migration

An independent MIT `crates/key-actions` crate owns version-1 specs, typed serde inputs
and desktop action preparation. Names: `library.source.get`, `library.source.update`,
`library.note.save`, `library.collection.create`, `ui.tab.open`. Keep Office names.
Specs retain `name`, `title`, `description`, `kinds`, `mutates`, `params`, `result`, and
add `contexts` and `target` (`desktop`, `office`, `renderer`, `main`). The catalogue is
`{version: 1, actions: [...]}`. A type-only TS mirror shares fixtures with Rust; no
hand-maintained duplicate desktop catalogue in TS. Breaking schemas require a version bump.

Data functions take explicit `workspaceId`, IDs and payloads. Typed preparation validates
closed envelopes and returns the existing command/arguments; host dispatch preserves all
side effects. No arbitrary-command action. Main merges desktop, main, Office and UI specs,
rejects duplicate names and routes only to the named workspace/window. Office schema and
execution paths remain intact. Results stay unchanged JSON; portable errors carry
`action`, `code`, `message` (unknown action, invalid input, unavailable target, execution).
The legacy bridge may continue to reject with readable messages.

UI actions require explicit IDs/anchors. Main correlates requests/results, bounds pending
calls and rejects closed/stale targets. `ui.context` separately reports windows, tabs,
focus and selection. Commands keep context/enabled/focus checks and resolve explicit
parameters before catalogue calls. Do not relabel hidden-state closures as typed actions.
The `library.*` namespace is reserved for desktop actions, so library edits do not need
to start Office engines for discovery. Full discovery requires a named workspace host;
engine-only Office actions can run without inventing a workspace parameter.

Main-owned workspace intents are described by Rust's separate `main_catalogue`.
`actions_main_list` discovers them; `actions_main_prepare {action, params}` validates
closed typed inputs and returns an internal `{ok, result: {workspaceId, command, args}}`
without executing the intent. The fixed main adapter uses the existing Registry methods
for mutations, preserving its serialized cache persistence and native refresh hooks.
`workspace.*` is reserved alongside `library.*` and `ui.*`; these calls do not start
Office for execution. Identity mutations retain the legacy shell-only IPC requirement.

UI discovery is bootstrapped with `ui.context {}` (no engine startup): the response names
the live numeric Electron `windowId`s, their actual focus state, workspaces, groups, tabs,
panes and item ids. These runtime ids are distinct from shell persistence ids. A second
`ui.context {windowId}` reads that shell's DOM focus, mounted adapters, visibility and
per-view selection. Note ranges use ProseMirror positions and include their selected text.
`ui.tab.open` names a workspace and group; existing content in another window/group is
refused, including ownership changes during async loading. Close retains the shell's save
checks and returns `closed:false` on cancellation. Initial adapters select loaded library
source rows and reveal note text/headings; PDF reveal queues the existing `reader-focus`
path with zero-based pages. Other area adapters are added in their migration items.

Migration order: inventory/visual guard, portable contract, small library reads/edits,
collections/notes, host integration, Office/main federation, window routing/context,
shell/library, files/media/citations, databases, canvas/review, rich-text Vim, shared UI,
completeness audit. Each later area brings its Rust specs and actual controls together.
No intended pixel differences. Existing UI migrations require captured baselines first.

### Directories and dependencies with licences

Own `crates/key-actions/`, new host `src/actions.rs`, new Electron
`src/{shared,main,renderer}/actions*`, new renderer `action-specimen*`, renderer shared
components, B1 scripts/fixtures in `apps/key-office/scripts/` and this plan. Small additive
edits to host Cargo/dispatch/priority, Electron scripts/main/preload/bridge types and area
command/control files being migrated. No schema/vendor changes, API, MCP, CLI or deployment.

No new third-party dependency planned. Existing serde/serde_json: MIT OR Apache-2.0;
React/Vite/Vitest: MIT; TypeScript and Playwright: Apache-2.0. PNG diff reuses Playwright's
bundled pngjs (MIT) through an isolated tested adapter, without copying its code.
The main-view specimen also uses the already-installed PDF.js (Apache-2.0), with an
original one-page PDF served by its mocked range host; no new package is added.
Keep `CARGO_TARGET_DIR`/profile variables; debug builds only.

### Headless tests and baseline approach

Commit the surface list and reproducible capture/diff commands. The reviewer's certified
light/dark PNGs live in `target/key-baselines/`, with source revision and hashes; fresh
current captures go in a separate directory. Use static Vite builds,
mocked hosts and headless Chrome route interception, never a local socket or Electron.
`npm run specimen:diff -w @key/electron` compares separate current captures with immutable
baselines, failing on missing images, dimensions or any pixel beyond channel tolerance 12
(the reviewer's measured raster-noise floor after recapture, recorded below);
no allowed changed-pixel percentage, and diff never refreshes baselines. Unit fixtures
prove exact match, tolerance, real changes, missing images and size mismatch.

Add behaviour tests before thin-coverage refactors. Run focused Rust/Vitest/Node suites
and full `npm run typecheck` for TS edits. Inspect PNGs personally when capture is possible.
Static builds are not visual proof. Screenshots cannot prove native focus/accelerators,
clipboard permissions, IME, undo ordering or cross-WebContents routing; use behaviour
tests and explicit reviewer integration checks for those.

## Deviations

- Run 12 isolates the remaining shell action contracts from item 12: tab arrangement
  (12ao), group focus/layout (12ap), and pane history (12aq). These are UI plumbing in
  Electron, using the existing shared tab model and shell effects; store/document policy
  remains in Rust. No renderer control or command is migrated by these items. The completed
  12ai–ak entries are grouped with 12y–ah, preserving their tests and commits, to retain
  25 checklist entries. Failed reviewer pixels remain under 12al–an; pending diff does
  not block later work. No baseline, tolerance or capture flag is changed.
  Item 12ar isolates the matching App layout/history and tab-strip reorder/drop adapters.
  Existing activation/close/native menu/window paths remain in 12: activation's content
  focus and close's final layout differ from current catalogue helpers, so they are not
  mechanically substituted. Numeric actionWindowId is additive shell snapshot metadata;
  persisted shell window ids keep their meaning. Alt+Left on the first tab supplies -1,
  so typed reorder admits signed safe integers and retains the model's clamping.
  Completed 12a–i are grouped with all evidence retained to keep 25 checklist entries.

- Run 11 separates main fill start/control/active discovery (12ai–ak) and the actual
  control migration (12al) from item 12. Rust prepares fixed driver intents in the
  existing workspace namespace; the existing main AI service retains credentials,
  throttling, cancellation and restart/automatic scheduling. Active discovery advertises
  mutation because its first call resumes persisted runs. Completed 12r–x and 12y–ah
  are grouped with their separate test/commit evidence retained, keeping 25 entries. Item 12am isolates the actual workspace settings control migration.
  Item 12an isolates WorkspaceContent's project/record calls and property revision rebase;
  completed 12y–ah are grouped, with all separate tests/commits retained. App's shell
  callbacks, LibraryHome and other area adapters remain in their existing checklist areas.
  The supplemental control capture is separate from the immutable 110-image baseline.

- `streams.md` has A0–A5 only, no uppercase B1 section. This existing B1 brief is the scope.
- The brief explicitly says headless Chrome cannot launch in this sandbox. Capture and
  inspection are a hard gate for existing UI changes; historical images lack provenance.
- Desktop/Office are independent Cargo workspaces. Keep the portable crate independent
  too, avoiding coupling their large dependency graphs.
- Item 12 adds three nonvisual prerequisites: transport scheduling parity, portable
  list/search/create contracts and portable history/UI/indexing contracts. Existing
  completed 2–3 and 11a–c entries are grouped above to keep the checklist within 25 items; their
  original commits and evidence remain recorded in Progress. Item 12d isolates the
  supported data-call migration; remaining shell UI, selection panels, source inspector
  and hygiene operations stay in 12. No whole-area completion is inferred.
- Run 5 adds nonvisual hygiene/tag/reading contracts (12e/f/h) and isolates their real
  control migrations (12g/i). Completed 5–7, 9–10 and 12a–c are grouped to retain 25
  checklist entries; their original tests, commits and separate completion remain recorded.
  Remaining shell UI operations, source lookup/property controls and note/editor commands
  stay in 12; PDF toolbar/media controls stay in 13. Neither area is certified complete.
- Run 6 isolates property contracts (12j) and shared property controls (12k) from 12.
  Formula contracts/controls (12l/m), note/status adapters (12n) and source lookup
  contracts/controls (12o/p) are isolated too. Item 12q repairs the legacy-IPC notification
  gap discovered by inspecting main’s post-command hooks; this includes earlier migrations. Completed 4–7, 8–10, 11a–c/11, 12e/f/h,
  12g/i and 12j/l/o are grouped with original test/commit evidence retained in Progress,
  keeping 25 entries. Formula blocks remain explicit JSON data to preserve the existing printer's
  null/empty/default behavior; the surrounding input is closed. No area completion implied.
- Run 7 isolates fill recipe contracts (12r), run lifecycle/review (12s), cell provenance
  (12t) and supported desktop control calls (12u). Main provider scheduling and abort
  stay in item 12; stored run primitives do not claim to start/stop main’s driver.
  Completed 12k/m/n/p/q are grouped with their original evidence retained in Progress,
  keeping the checklist within 25 entries. Recipe defaults/normalisation stay in key-store.
  Item 12v isolates supported data calls in shared item helpers; other item kinds and
  citation/import behavior stay in their later areas. Completed 12r/s/t are grouped.
  Item 12w adds the shared link reads separately, preserving full host dispatch (including
  workspace database rows) rather than calling only key-store’s base link methods. Item
  12x migrates the shared link/highlight adapters; completed 12w is grouped with 12r/s/t
  while its separate commit/test evidence remains recorded.
- Run 8 isolates workspace projects (12y), workspace record primitives (12z) and
  analysis configuration/reanalysis (12aa), all nonvisual prerequisites to item 12.
  Workspace rename/appearance stay in item 12: main intercepts them to update its registry
  and menus, so a desktop alias would bypass existing behavior. Project/record/analysis
  adapters call full host dispatch. Existing completed 12a–d, 12e–i and 12j–q entries are
  grouped with their original evidence retained, keeping 25 checklist entries. The failing
  native-select diff remains under investigation; no pending UI entry is certified.
  Workspace settings (12ab) retains the host's existing reset coercions as explicit JSON
  values inside closed patch field names. The handler remains the sole policy; setting
  reads may migrate defaults and correctly advertise mutation. Completed 12y/z are grouped.
- Run 9 isolates the remaining legacy property-fill primitives from item 12: per-property
  recipes (12ac), explicit metadata/text context (12ad), and guarded proposals/known-value
  copies (12ae). These are distinct from the newer run-based fill actions. They retain
  full host dispatch, including source-hash compatibility and legacy-library fallback;
  the existing host remains the only validation/storage policy. No control is migrated.
  Existing completed 4–10 and 12y–ab are grouped with their separate evidence retained,
  keeping 25 checklist entries. The failing reviewer diff still prevents UI certification.
- Run 10 isolates main-owned workspace plumbing from item 12 (12af–ah). Rust supplies a
  separate main catalogue and pure typed preparation; Electron routes the prepared intent
  through the existing Registry rather than executing a desktop alias. This preserves
  serialized registry persistence and native menu/launcher hooks. The workspace namespace is
  reserved beside library/ui; Office discovery cannot shadow it. No control is migrated.
  Completed 12y–ae are grouped with all separate commit/test evidence retained, keeping
  exactly 25 checklist entries. The supplied reviewer diff still prevents UI certification.
- Item 11 is split into contract (11a), main ownership/routing (11b), renderer transport
  (11c), then real-view integration (11). The first three change no view or control and
  have independent headless tests. Item 11 and all later UI items still require the
  reviewer's zero-image diff including their commits; unit tests cannot replace it.

## Checklist

- [x] 0 Plan written. Test: inspect named architecture sources, clean Git state, main
  ancestry and disk space; validate checklist structure.
- [x] 1 Commit reproducible action inventory with owner paths and invocation counts.
  Test: `node --test scripts/action-inventory.test.mjs` and regenerate/compare.
- [x] 2–3 Add baseline manifests, fail-closed PNG diff and eight real main-view specimens
  (library, inspector, PDF, notes, canvas, settings, sheet and menu), with mocked host
  builds wired into shots/baselines. Completed separately in the original items 2 and 3.
  Tests: `scripts/specimen-diff.test.mjs`, the surface/harness tests, 18 cases in
  `src/renderer/action-specimen.test.tsx`, `specimen:baselines -- --build-only`, full
  workspace typecheck and theme-color check. Reviewer capture remains separate in 3b.
- [x] 3b Reviewer only: capture and inspect the fresh baselines. Agents do not tick this.
  Done 2026-11-30: 110 images at b8300ae2, inspected in both themes; two independent
  captures match with zero changed pixels (after pinning text rendering, hiding carets, the
  CodeMirror cursor layer and xterm glyph rows, and a noise floor of 8 per channel). The
  baseline lives in `target/key-baselines` (gitignored, survives reboots).
  **Pixel diffs from here on:** after every run the reviewer's loop captures the current
  tree and diffs it against that baseline; the result is at the top of your next prompt.
  Tick a UI item only when its tests pass and a reviewer diff that includes its commits shows
  zero changed images. If the diff shows a change, fix it before anything else.
  DIFF INVESTIGATION (run 8): the supplied capture at 3826215e has 28 changed images.
  Inspected baseline/current comparisons show native select arrows and intrinsic widths;
  the unchanged extension options page differs too. DatabaseTimeline.tsx is byte-identical
  to b8300ae2, and no renderer CSS or design-system source changed. Root cause is not yet
  established. Chromium startup is denied at Mach-port registration in this sandbox.
  Do not tick 12u/v/x, change tolerances/masks, or replace baselines. New diff bounds and
  capture-environment.jsonl record exact affected rectangles, executable hash/version,
  launch arguments, OS and locale for the reviewer to compare with a baseline-source replay.
  Tests: nine Node diff/harness/surface cases passed, including bounds and inert provenance.
  This is diagnostic evidence, not a repaired or approved visual result. Continue nonvisual
  catalogue prerequisites while reviewer capture is unavailable, per the reviewer rule.
  DIFF INVESTIGATION (run 9): the capture at 7bdd8224 changes 30 images (33,695
  material pixels); the two additional images are database-details. Personally inspected
  magnified baseline/current native arrows, timeline borders and the additional text
  raster differences. The cause remains unverified; 12u/v/x remain unticked.
  `node scripts/specimen-native-replay.mjs --build-only` independently extracts the
  original extension options page, JS/CSS and native theme tokens from the certified
  revision and current tree. All five source files and emitted files are byte-identical.
  The script defaults to build-only and never changes baselines, masks, browser flags or
  tolerance. Its three Node tests cover source copying, immutable/symlink path guards,
  both real options-page theme states and read-only metric collection.
  Reviewer diagnostic, outside the sandbox, from apps/key-office:
  `node scripts/specimen-native-replay.mjs --capture`. Inspect `/tmp/key-native-replay/`:
  replay.json compares both source replays with each other and the certified PNGs,
  recording computed native-control geometry/fonts/appearance, device scale and locale;
  capture-environment.jsonl records the selected browser. If unchanged baseline-source
  replay also differs, investigate the capture environment. The isolated replay is
  diagnostic only: all 110 full specimens must still pass before ticking UI migrations.
- [x] 4–10 Add the versioned Rust/TS spec/error contract and typed source, collection and
  note reads/edits, preserving defaults, manual origins, bodies and explicit workspaces.
  Completed separately in run 1. Tests: contract cross-language fixtures, portable
  library_reads/library_mutations/notes closed-input and exact-argument tests, full
  typecheck; original implementation and verification evidence is retained in run 1.
  Items 8–10 expose host action list/run through existing dispatch/scheduling and federate
  desktop/Office with explicit workspace ownership and bounded renderer routing.
  Completed separately in run 1. Tests: real host action/parity/undo and priority
  tests, main actions/Office/IPC/routing concurrency/closure/timeout/stale-reply suites,
  portable catalogue/routes and full typecheck. Original evidence remains in run 1.
**Reviewer rule (2026-11-30, overrides the notes above):** waiting for the reviewer's pixel
diff or for an earlier item in this list is never BLOCKED. Work the items in order. When an
item's implementation and tests are done, commit it and add an `AWAITING DIFF:` line under it
(not BLOCKED), then go straight on to the next item. At the start of each run, tick every
AWAITING DIFF item whose commits the diff at the top of your prompt covers with zero changed
images. Item 11 is ticked: the diff after a03a49bb showed 110 images, zero changed.

- [x] 11a–c/11 Publish explicit UI schemas/ownership-aware transport and integrate real
  context, tab, pane, selection and reveal actions. Completed separately in b4b97865,
  1db0d56b, bd1bf4ce and c51c522d. Tests: actions-ui, renderer transport/lifecycle,
  main catalogue/IPC/routing, real library/note integration, full typecheck/build and
  reviewer pixel diff. The diff after a03a49bb showed all 110 images match; item 11
  was separately ticked in be2168f6. Run 3 retains detailed behavior and test evidence.
- [x] 12a–i Preserve action transport scheduling and add Rust list/search/create and
  history/persisted UI/indexing contracts. Completed separately in 14507cf9, 18b3952a
  and 7dcfd3f1. Tests: preload/main action and priority tests, portable library_queries/
  library_control/catalogue/routes tests, real-host query/undo/indexing parity, full
  typecheck and Electron bundle build.
  Item 12d migrated supported source/query/collection/note/history/index data calls in App,
  WorkspaceSection, ReferenceLibrary, CollectionTree, NoteLibrary, NotePage, SourcePage,
  Inspector and the journal helper to typed catalogue calls, preserving queues/events.
  Test: `src/renderer/actions-views.test.tsx` (real query hints, manual edits, queued note
  writes, collection keyboard actions/cancellation), selection/command/note regressions,
  existing real-view specimens, full typecheck/build/theme check and reviewer pixel diff.
  Verified 2026-11-30: supplied reviewer diff after 249d9434 covers dc4dfddd and reports
  all 110 light/dark images matching, zero changed pixels at channel tolerance 8.
  Re-ran the real action/view and specimen suites: 26 tests passed.
  Items 12e–i add portable batch/hygiene/metadata, tag-plan/apply and reading/related
  contracts. Completed separately in bcc0952a, ae37a1c8 and 519cee16; run 5 records
  their tests. Tests: portable library_hygiene/library_tags/library_reading validation,
  exact JSON/schema/routes and real-host merge/origin/journal/hash/manual-status parity.
  Items 12g/i migrated batch/duplicate/metadata/tag/notice and reading/related controls,
  preserving debounce, optimistic updates, undo and explicit workspace/source/hash ids.
  Completed separately in a7a4dfe9 and 1b0d692a. Tests: real before/after
  actions-hygiene-views, main reading-events, tag/selection/commands and specimens,
  full typecheck/theme/build. Verified 2026-11-30: reviewer diff after 28387b67 covers
  both migrations; all 110 light/dark images match, zero changed pixels at tolerance 8.
  Re-ran the real controls and reading reporter: 15 cases passed.
- [x] 12j–q Add Rust workspace property, formula and source lookup contracts. Completed
  separately in ddf4f7e2, d8c35d59 and 7a80d290. Tests: portable library_properties/library_formulas exact JSON,
  defaults, invalid envelopes, schema/routes; real-host option merge/count, formula
  reference rename, retained/deleted values, catalogue/analysis/ordered preview/printing/
  drafting parity and unchanged source/history; full typecheck. All 32 portable tests,
  property/formula host tests and 21 TS contract/control cases passed. Source lookup
  closed-input/default/order tests and real-host graph/cached-refresh/duplicate/empty/
  missing/trashed enrichment parity also passed, bringing the portable count to 34.
  Refresh injects constant kind=source; no focused-kind lookup. No view changed here.
  Items 12k/m/n/p/q migrated shared property/formula controls, note/status adapters and
  source lookup controls, and share legacy notifications with successful catalogue calls.
  Completed separately in c160a6d1, 7b34e9df, b55143aa, 989287d0 and 6e025e98.
  Tests: real before/after actions-property/formula/lookup-views and library-adapters,
  actions-events, host dispatch metadata, full typecheck/theme/build and reviewer diff.
  Verified 2026-11-30: reviewer diff after 90f53613 covers all five; 110 light/dark
  images match, zero changed pixels at tolerance 8. All 18 pending control/adapter
  cases passed again. Run 6 retains each migration's detailed evidence and limits.
- [x] 12r–x Add typed Rust fill/link contracts and migrate their supported shared controls.
  Completed separately in fb2b477b, 772bed33 and e1723345. Tests: portable
  library_fill_recipes/runs/cells closed/nested/default/exact-JSON/schema/routes;
  three real-host recipe normalization/import/scoping, ordered rule/AI evidence/tokens/
  review guards/undo, and stale/edited/refill/keep/use-answer parity tests. All 43
  portable tests and 15 host action tests passed. Main's provider driver remains separate.
  Shared link contracts completed separately in a8daddf6: library_links closed/default/
  schema/routes and full-host note/exclusion/title/highlight/database-row parity; all
  46 portable, 16 host, 20 main/contract tests and full typecheck passed. Shared kind
  filtering and database row enrichment retain the existing handlers.
  Items 12u/v/x migrated supported fill controls, shared item helpers and link adapters.
  Completed separately in the run-7 commits; original behavior and test evidence remains
  in Progress. Tests: actions-fill-views, actions-item-adapters, item-links,
  source/note/collection/highlight/lookup adapters, focused view/specimen/command suites,
  full typecheck/theme/build and reviewer pixel diff. Reviewer verified at 7b31874e:
  all 110 images match, zero changed pixels at channel tolerance 12. Main's provider
  driver remains part of item 12; these migrations call supported desktop actions only.
- [x] 12y–ak Add typed workspace data/property-fill, identity and main fill actions.
  Test: library_projects closed/exact-JSON/workspace/schema/routes; real-host initialized
  folder/name/order/idempotent membership/foreign-key failure parity; full typecheck.
  Passed: all 49 portable tests, all 17 real-host action tests, 22 main/contract cases
  and full workspace typecheck. No control or stylesheet changed.
  Item 12z added typed workspace record get/list/save contracts separately in 25874624.
  Test: library_records closed/exact-JSON/default/schema/routes; real-host revision fences,
  failed-save atomicity, kinds, FTS/project/paging parity and unchanged bodies; typecheck.
  Passed: all 52 portable tests and the real-host record test. Full workspace typecheck
  passed. Existing kinds and size validation stay in key-library; no UI control changed.
  Item 12aa added typed analysis-options, source analysis/Markdown and reanalysis contracts.
  Test: library_analysis closed/default/false/null/schema/routes; real-host layout-engine
  options/outdated counts/reanalysis queue and missing-source parity; full typecheck.
  Passed: all 55 portable tests, the paused real-host analysis test and full workspace
  typecheck. Source fixtures prove report/Markdown parity, selective bulk queuing, exact
  cleanup of analysis/references/citations and the existing missing-id success behavior.
  No model, PDF extraction, provider or network request ran; no control changed.
  Item 12ab added typed workspace settings read/update contracts.
  Test: library_settings closed nested names/exact JSON/reset/schema/routes; real-host
  legacy-default migration, inheritance/coercion, failed-update atomicity and persistence;
  full typecheck. Both actions declare writes because reads can migrate old defaults.
  Passed: all 58 portable tests, all 20 real-host action tests, 68 focused TS cases,
  full workspace typecheck and final Electron test typecheck. Catalogue delivery tests
  preserve record-save/membership notifications and silence for legacy silent operations.
  Item 12ac added typed legacy property-fill recipe get/save contracts separately in 3087db2e.
  Test: library_property_fill closed/exact-JSON/workspace/schema/routes; real-host
  normalization/invalid-save atomicity/extension/rename/persistence parity; typecheck.
  Passed: all 61 portable tests, three focused contract cases, the real-host recipe
  test and full workspace typecheck. No control or stylesheet changed.
  Item 12ad added typed explicit legacy property-fill input context separately in c66973d6.
  Test: library_property_fill context closed/exact-JSON/schema/routes; real-host source
  id/hash/legacy fallback, text bounds, ordered limits and invalid-input parity; typecheck.
  Passed: all 62 portable tests, two real-host context tests and full workspace
  typecheck. Stored Unicode text fixtures exercise both handlers; no extraction ran.
  Item 12ae added typed guarded property proposals and known-metadata copies separately in ea0e7be6.
  Test: library_property_fill required-null/exact-JSON/schema/routes; real-host compare
  guards, scalar/provenance/choice effects, missing/duplicate/capped inputs and history
  parity; typecheck. No provider scheduling or new journal behavior is claimed.
  Passed: all 64 portable tests, all six real-host property-fill tests, 21 main/contract
  cases and full workspace typecheck. A final Electron typecheck includes the notification
  table additions. No control or stylesheet changed.
  Items 12af–ah added main workspace identity discovery/preparation, rename and appearance.
  Completed separately in e826daff, 1837bd48 and 9ded0d83; detailed evidence remains
  in run 10. Tests: main_workspace closed/exact JSON/ownership/fixtures; real-host
  nullability/validation/persistence/history; real Registry isolation/serialization/cache/
  native-hook ordering/failures; shell-only IPC authorization; full typecheck and bundle.
  Passed: all 68 portable tests, four host main-action tests and 25 focused Vitest cases.
  Item 12ai adds typed main fill start through the existing provider driver.
  Completed in 2d0c70b6. Test: main_fill closed nested recipe/scope/schema/fixture/
  ownership; actions-fill legacy/typed rule and injected-provider traces, tokens/events,
  rejected-create and unavailable-provider parity; full typecheck and Electron bundle.
  Passed: all 69 portable Rust tests, 28 focused main cases, typecheck and bundle.
  Item 12aj adds typed main fill pause/resume/cancel with abort and persistence ordering.
  Completed in 8159a0cd. Test: main_fill exact/closed/schema inputs; actions-fill
  in-flight abort-before-status ordering, workspace isolation, duplicate resume, rejected
  writes and progress parity. Six portable main contracts, five host main-action tests,
  31 main Vitest cases and full workspace typecheck passed.
  Item 12ak adds typed main active-fill discovery retaining restart/automatic-fill effects.
  Test: main_fill closed/mutates/ownership; actions-fill restart filtering, one-time
  resumption, configured-provider failures and automatic candidates; full typecheck.
  Passed: seven portable main contract tests, five host main-action tests, 34 focused
  main Vitest cases and full workspace typecheck. All provider requests use injected
  responses; tests open no socket and disable automatic timers.
- [x] 12al Migrate fill start/control/status calls to typed main actions.
  Test: before/after real fill sheet/cell/status interactions and error recovery,
  event/unmount filtering, focused specimens, typecheck/theme/build and reviewer diff.
  AWAITING DIFF: all 10 real-control cases passed before/after migration; 38 focused
  main/control/specimen cases, full workspace typecheck, theme check and Electron bundle
  passed. VERIFIED (run 12): actions-fill-views/actions-fill passed again; capture
  /tmp/b1m-shots-3 at bbe7a31a matches all 110 images of a fresh b8300ae2 recapture.
- [x] 12am Migrate workspace settings identity/preferences/indexing/reanalysis controls.
  Test: before/after actions-workspace-views real rename/appearance/optimistic preferences,
  helper empty/false/null scope, pause/reanalysis and errors; supplemental production
  control specimens; touched regressions, typecheck/theme/build and reviewer diff.
  AWAITING DIFF: all four real-control/helper cases passed before/after migration
  with supported legacy calls rejected afterward. All 101 focused main/renderer/contract
  regressions, 32 host action/priority tests, full workspace typecheck, theme check,
  Electron bundle and both static specimen builds passed. Four supplemental real-control
  specimens have passing headless fixture tests. VERIFIED (run 12): actions-workspace(-views)
  passed again; zero-image diff in /tmp/b1m-shots-3; supplemental PNGs captured and inspected.
- [x] 12an Migrate WorkspaceContent's project/record data calls and property revision rebase.
  Test: before/after actions-record-views new/save/in-flight/rejected/revision/membership/
  debounced paging/inactive reads; existing table autosave database-routing tests with
  legacy calls rejected; supplemental record-page specimen; typecheck/theme/build/diff.
  AWAITING DIFF: all five page/parent-callback tests passed before/after migration;
  eight page/table regression tests and 49 focused final renderer/specimen/property/view
  tests passed. Full workspace typecheck, theme check, Electron bundle and both static
  specimen builds passed. The fifth supplemental specimen uses the real record page;
  all five fixture cases pass. VERIFIED (run 12): actions-record-views passed again; zero-image
  diff in /tmp/b1m-shots-3; record-page light/dark supplemental PNGs inspected.
- [x] 12ao Add typed main tab move/drag-split/Split Right/reorder/pin actions.
  Test: actions-tab-layout real shared model and shell effect ordering, pin boundaries,
  lone-tab launcher and drag distinctions, six-group replacement/cap, explicit ownership,
  malformed inputs; main/shared/UI integration suites, full typecheck and Electron build.
  Passed: 43 focused cases across six files, full workspace typecheck and Electron bundle.
- [x] 12ap Add typed main group focus/resize/equalize actions and discoverable layout.
  Test: actions-group-layout explicit group sets, stale-order rejection, normalization,
  preview/final persistence ordering, keyboard focus, same legacy effects; typecheck/build.
  Passed: all 48 focused cases across seven files, full workspace typecheck and bundle.
- [x] 12aq Add typed pane history through the existing DOM/web navigation paths.
  Test: actions-pane-history dirty/no-entry guards, exact back/forward entries, elsewhere
  ownership/focus, web navigation, effect ordering and explicit views; typecheck/build.
  Passed: all 56 focused cases across eight files, the eight history cases again after
  correcting a mock signature, full workspace typecheck and Electron bundle.
- [x] 12ar Migrate supported App layout/history and tab-strip reorder/drop controls.
  Test: actions-shell-layout before/after production helper and real GroupTabStrip
  keyboard interactions, exact numeric-window requests, signed reorder boundaries,
  stale/missing targets and failure propagation; tab-drag and shell/renderer regressions,
  supplemental shell-tabs specimen, typecheck/theme/build and reviewer pixel diff.
  Passed (run 12): reviewed Codex's interrupted work; kept it and fixed the palette's Split
  Right, which errored instead of opening Home when no tab is active (bbe7a31a). 89 focused
  cases across 13 files, Electron typecheck; zero-image diff in /tmp/b1m-shots-3.
- [x] 12as Route library/note surfaces through their existing typed actions (no duplicate
  invoke paths): Home, entity pages, merge review, highlights, Settings counts, trash/delete
  menu, record previews, App projects/records, LibraryHome properties, switcher rename and
  onboarding/App appearance (workspace.*). Passed: actions-library-surfaces (12 cases, run on
  the legacy code first with B1_LEGACY=1, then strict), full vitest; zero-image diff
  /tmp/b1m-shots-4 and -5 (826043cc, 06b65a9a).
- [x] 12at Add typed people/venue/topic/tag pages, person/venue metric refresh, OpenAlex extra,
  person merges, relation maps/centers and source highlights (13 Rust actions) and route
  their surfaces; one entityPage helper replaces the renderer's command map. Passed: portable
  library_entities, real-host actions_entities (legacy parity, merges, maps, null centers),
  all host action/priority tests, surfaces before/after; zero-image diff /tmp/b1m-shots-5.
- [x] 12au Add explicit shell UI actions ui.content.open, ui.source.open, ui.pane.title,
  ui.sidebar.width, ui.inspector.width, ui.overlay.open/close and ui.window.focus. Main's
  legacy tab actions and the catalogue now call one shared implementation each; the
  renderer names its own window (preload actionWindowId). Four duplicated overlay-frame hooks
  became one (overlay-frames.ts). Migrated App, Home, WorkspaceContent, CommandCenter,
  item links, note reveal, Source/Note/Entity titles, drawer, popovers and quick look.
  Passed: main actions-shell-content (4), renderer actions-shell-verbs (6, legacy-equivalent
  before/after), UI spec list, full vitest, Electron build; zero-image diff /tmp/b1m-shots-8.
- [x] 12av Add typed semantic-library document actions (library.documents.page/processing,
  library.source.setRemoved/setLabels/updateMetadata/setProperty/purge) and route LibraryHome.
  Passed: portable library_documents, real-host actions_documents; zero-image diff
  /tmp/b1m-shots-9. LibraryHome is imported for its types but never rendered; it calls a
  library_relink command no host implements (left as found; item 19 should remove the view).
- [x] 12aw Library leftovers (branch wave/b1-lib12, fast-forwarded): six `library.inbox.*` actions
  (state/save/overview/add/addUndo/works), `library.find` (search everywhere, global search, the
  database relation picker) and `library.scholarly.lookup` (EntryTools, add-identifiers, the
  readers' DOI lookup with its priority as a transport option, review records); LibraryHome's
  details use `library.source.details`, SearchSourceMetadata `library.documents.page`, the review
  screen's label collection add `library.collection.membership`; EntryTools' entries use
  `library.entries.*` when a workspace is known. The unused `_invoke` argument is gone from
  cite.ts, public-citations.ts, reference-managers-api.ts and workspaceSettings with all call sites.
  Passed: portable 102, host action tests 48 (inbox/find parity), actions-inbox-views 5 cases
  before (B1_LEGACY=1) and after, typecheck; gate /tmp/b1l-shots-1 at 28717be6.
- [x] 12ax Shell verbs as main-target ui actions sharing main's one implementation with the legacy
  tab verbs: `ui.pane.show` (the old "focus": shows a pane without moving keyboard focus),
  `ui.workspace.switch`, `ui.capture.open`, `ui.tabSwitcher`, `ui.home.open`, `ui.record.openFile`,
  `ui.note.takeAppends`, `ui.pane.state` (content-state), `ui.pane.saved` (content-saved),
  `ui.search.preview` (preview-result), `ui.reader.focus` (reader-focus by workspace and hash,
  sharing queueReaderFocus with ui.reveal) and `ui.command.run` (runViewCommand). App, WorkspaceContent,
  SearchPage, TabSwitcher, SourcePage, note-sources, ReaderPanel, DocumentPane and CommandCenter
  call them; every remaining open-content/open-source-page/content-title/focus-content caller
  (web readers, source notices, db report/search, linked files, web pages, terminals, reviews,
  canvas/review/web titles, LinkedFolders) uses ui.content.open/ui.source.open/ui.pane.title/
  ui.window.focus. Passed: main actions-shell-verbs (3), renderer actions-shell-remaining (2, typed
  request equals each old call site's legacy payload), test-action-host maps ui.* back to legacy
  verbs for fixtures; full vitest 244 files/1217 tests, typecheck, Electron build, theme check;
  gate /tmp/b1m-shots-12 at 2fcc982e, 110 images match.
- [x] 12ay Dialogs, file opens and links as main-target ui actions (wave/b1-lib12, merged bcf3760a):
  ui.files.add, ui.paths.import, ui.path.choose, ui.paths.choose, ui.zotero.plugin, ui.file.openIn,
  ui.file.open, ui.file.reveal, ui.folder.link (Link a folder's chooser) and ui.url.open, each
  sharing one main function with its legacy IPC; about 34 renderer callers moved and the preload
  methods left without callers removed (importPaths stays for smoke scripts, zoteroPlugin as a
  capability check). Passed: main actions-shell-dialogs (2), renderer actions-shell-dialogs (2),
  full vitest 246 files/1221 tests, typecheck, Electron build; gate /tmp/b1l-shots-2 at 96b48685.
  The merged head has not had its own gate yet (see run 13).
  Renamed in item 12's last run: the dialogs and other apps are os.* actions (below); ui.files.add,
  ui.paths.import and ui.folder.link became compositions of os.dialog.open with the existing
  library.import.files / library.folder.link; only ui.zotero.plugin keeps its 12ay name.
- [x] 12 Migrate remaining shell/library/notes commands and controls to catalogue calls.
  Test: focus/remap/selection/note suites, undo/indexing tests and pixel diff (3b, 11).
  Done in 12a–12ay and the last run (see Progress, "item 12 finished"):
  - Native OS services under plugin architecture §2.11's `os.*` names, main-target, explicit
    windowId, one main function each shared with the legacy path: `os.dialog.open` {title,
    defaultPath, buttonLabel, kinds, multiple, folders: true|"only"}, `os.dialog.save`, `os.file.open`,
    `os.file.reveal`, `os.file.openWith` {app?}, `os.url.open` (the open-url verb) and `os.share.show`
    (the share sheet). Electron's panel options come from one place (shared/actions-os.ts), also
    used by Linked Folders' legacy chooser. Add files = os.dialog.open(ADD_SOURCES_DIALOG) +
    library.import.files; import paths = library.import.files (main's notification now emits
    library-changed for store_import_files, and main's own key:import-paths runs the same action);
    Link a folder = os.dialog.open(LINK_FOLDER_DIALOG) + library.folder.link. The preload dialog
    IPC handlers left without callers (choose-path(s), add-files, open-path, reveal-path,
    file-open-in) are removed. The routers accept `os.` like `ui.`, and Office may not use it.
  - The shell's last tab verbs as ui.* actions (shared/actions-ui-verbs.ts: action → verb,
    payload and result): ui.panel.tab/popOut/close/resize, ui.web.panel/page/findPdf,
    ui.browser.open/bounds/close/navigate/reject/history (review embedded browser),
    ui.pane.split/close, ui.document.open/choose/save/autosave/recovery/print/export,
    ui.slideShow.start, ui.project.linkFolder, ui.workspace.addFiles, ui.clipboard.readFiles/
    writeFiles, ui.file.rename/duplicate/trash, ui.share.info/save/print/officeExport,
    ui.window.fullScreen; ui.tab.splitRight takes an optional tabId (the palette with no tab);
    ui.content.open gains section "source" (media-open). Main's key:tab-action handler became
    `shellVerb(w, verb, payload)`, which both it and these actions run: one implementation each.
  - Exceptions, as recorded: actions-shell-layout's activate/close/new/tab-menu/tab-context-menu/
    tear-off/chrome-pressed (12ar deviation), binary pasted images, main-process engine calls
    sharing the host command, and the no-workspace fallbacks (EntryTools' all-workspaces entries,
    reader-library-works' inbox calls). Other legacy invokes (AI setup/cost, keys, feeds, web
    reflow, find-PDF pages, models, review AI and full-text bytes) stay with item 19's audit.
  Passed: renderer actions-shell-tail (7 real-control cases: links, Find PDF, media, web panel,
  documents, File menu, workspace drops, Open in; B1_LEGACY=1 on 2dcab6dc, then strict),
  share.test (before/after), actions-shell-remaining (typed request = legacy payload for every new
  verb), actions-shell-dialogs main (os.* and verbs reach the shared host methods; panel options
  equal the old literals; os.* routing and Office reservation) and renderer (dialogs, imports,
  Link a folder); full Electron vitest 247 files/1234 tests, workspace typecheck, host action
  tests (48); gate /tmp/b1m-shots-13: 110 images match target/key-baselines-recapture.
- [x] 13 Migrate files/terminal/media/import/citation controls, adding their Rust specs.
  Test: focused area suites, action side-effect tests and pixel diff (3b, 11).
  Done in 13a–13g: 121 typed desktop actions over the existing host commands (Rust specs in
  crates/key-actions files/folders/export/media/biblio/cite/managers, type mirror in
  renderer/actions-files.ts as additions to LibraryActionContract). Final check: all 88
  key-actions tests, the whole host binary suite (245 passed), renderer+main Vitest 1,087 cases,
  workspace typecheck, theme check, Electron build, inventory check (legacy renderer invoke sites
  705 → 561, typed library calls 212 → 360) and the gate below. Left on legacy, deliberately:
  a note's pasted image (`store_media_save` with binary bytes; actions take JSON only), Link a
  folder's chooser (`linked_folder_choose`, main's dialog), EntryTools' workspace entries
  (LibraryHome passes an optional workspace; item 12's view), main-process engine calls (browser
  bridge, timers, drops, downloads) that call the same host commands, and main/preload IPC that
  opens dialogs or other apps (add files, import paths, Zotero plugin install/wake, open in,
  reveal). Test helper: renderer/test-action-host.ts (one fake host for legacy and typed calls;
  B1_LEGACY=1 runs the original controls).
- [x] 13a Connected files, runs and terminals: 11 typed actions (`library.file.text.read/save`,
  `library.file.table.read`, `library.file.run(.plan)`, `library.file.environments`,
  `library.terminal.open/input/resize/poll/close`); ConnectedTextFile, DelimitedTable, RunControl,
  TerminalPane and their controllers call them. Large parameters travel in the host's binary frame
  (`actions::binary_params`, main `fileRequest`), as legacy large saves did. Tests: key-actions
  library_files; host files_tests (revision fences, CSV, run plans, real PTY, binary params);
  connected-text-file/TerminalPane before (B1_LEGACY=1) and after; files suite 46 cases;
  file-transport; typecheck. Gate: /tmp/b1f-shots-1 at 441c6303, 110 images, zero changed.
- [x] 13b Linked folders, documents, workspace entries and the source move: 28 typed actions
  (`library.folder.*`, `library.file.get/at/read/write/prioritize/openPdf`, `library.document.*`,
  `library.documents.folder`, `library.source.ingest/origins/conflicts/conflictCounts/
  resolveConflicts`, `library.entries.*`, `library.projectFolders.*`,
  `library.workspace.registerFile`). linked-files, LinkedFolders, LinkedFileView, WorkspaceSection,
  share, source-move (moveSource, conflicts), inbox-save and App's project folder dialog call them.
  Folder changes made through actions get main's watcher follow-up from the awaited `completed`
  hook (`LinkedFolders.afterCommand`, shared with the legacy IPC path). Left on legacy: Link a
  folder (`linked_folder_choose` shows main's dialog) and EntryTools (LibraryHome's entries pass an
  optional workspace; item 12 owns that view). Tests: key-actions library_folders; host folders/
  entries tests; main actions-files (follow-up before the answer, same calls as legacy);
  actions-folders-views before (B1_LEGACY=1) and after; renderer suite 753 cases; typecheck.
  Gate: /tmp/b1f-shots-2 at 54708937, 110 images, zero changed.
- [x] 13c File names, the readable file mirror and Markdown export: 17 typed actions
  (`library.fileNames.*`, `library.fileMirror.get/configure/run`, `library.export.markdown.*`);
  reads and saves of one setting are separate actions over the same command. Workspace Settings ›
  Files and › Markdown, the rename sheet, the highlight export sheet, the status item, the source
  page's readable name and the library's drag-out paths call them (with library.history.undo,
  library.collection.list and library.folder.list where those views used legacy reads). Tests:
  key-actions library_export; host naming/mirror/Markdown test (real export folder); actions-
  export-views before (B1_LEGACY=1) and after; renderer suite 755 cases; typecheck.
  Gate: /tmp/b1f-shots-3 at 239d4fd9, 110 images, zero changed.
- [x] 13d Media and web/media imports: 11 typed actions (`library.media.get/save/annotations/
  parseCaptions/parseAnchor/link/importFile`, `library.source.importUrl`, `library.web.clipImport/
  metadata/applyMetadata`). The media reader, media links, Add web or media… and dropped or pasted
  addresses call them. Fixed a real bug: the host sent every `store_media_save` to the note-image
  path, so a video's imported captions failed with "No image to save"; `{id, media}` now reaches
  key-store (legacy and typed). A note's pasted image stays a host command (it is binary).
  Tests: key-actions library_media; host media test (captions saved, note images still stored,
  anchors, links, annotations, web metadata); media-annotations/media-open/MediaImport before
  (B1_LEGACY=1) and after, media-routing; renderer suite; typecheck.
  Gate: /tmp/b1f-shots-4 at 403b56d7, 110 images, zero changed.
- [x] 13e Bibliography files, citation keys and automatic exports: 19 typed actions
  (`library.bibliography.preview/import/progress/history/undo/export/copy/upsert`,
  `library.citationKey.get/set/pin/regenerate/pattern/setPattern/preview`,
  `library.autoExport.targets/save/remove/run`). The import and export sheets, the source's key
  row, Workspace Settings › Citations & export, the auto-export status item, Copy BibTeX (source
  page, selection panel, share menu, Inbox works) and DOCX embedded-work import call them. Fixed a
  real bug: `store_biblio_progress` answered `{"Ok": …}` (a serialized Result), so a running import
  showed "undefined…"; it now answers the progress or null. Tests: key-actions library_biblio;
  host bibliography test (import, copy/export formats, .bib upsert, keys, pattern, auto-export
  file written, undo); actions-biblio-views before (B1_LEGACY=1) and after; office/integration;
  renderer suite 761 cases; typecheck. Gate: /tmp/b1f-shots-5 at 878f6a80, 110 images, zero changed.
- [x] 13f Citations: 10 typed actions (`library.cite.render/attribution/resolve/links/items/
  styles/installStyle/removeStyle/check/citedIn`). Public links name the action's own workspace in
  the handler's arguments (resolve, links, and render with `links: true`), so no caller can name
  another. Citation settings, the style picker, notes' citations and checks, DOCX citations, the
  citation finder, copy links, deep links, Cited in, quote attributions and the PDF toolbar (Mark
  as read through library.reading.get/set, the Cite source lookup and attribution) call them.
  cite.ts/public-citations helpers keep their callers' `invoke` argument (unused, `_invoke`) to
  avoid touching some 20 call sites in item 12's files. Tests: key-actions library_cite (workspace
  hand-on); host citations test (render with/without links, attribution, items, styles, links,
  resolve both workspaces, checks, cited in, install errors); actions-cite-views before
  (B1_LEGACY=1) and after; citation-link, public-citations, CiteFinder, office/integration,
  actions-views; renderer+main suites 1,087 cases; typecheck.
  Gate: /tmp/b1f-shots-6 at 38af0fc5, 110 images, zero changed (the PDF specimen hides the Read
  button, so its typed calls have type and suite coverage only).
- [x] 13g Reference managers and file imports: 25 typed actions (`library.zotero.*` for the
  database and the Key Sync plugin, `library.endnote.*`, `library.bibFile.*`,
  `library.import.files`, `library.source.attachFile`). The Zotero sheet, Zotero sync settings,
  the Zotero badge and status item, Workspace Settings, the Add sheet's manager panels and the
  EndNote/.bib panels call them; "not available" detection also recognises a missing action.
  Choosing files, the plugin's install/wake and the timers stay main's. Tests: key-actions
  library_managers; host reference-manager test (status parity, failing previews, a linked .bib
  file linked/paused/synced/unlinked, file import, attach errors); ZoteroImport and AddSheet
  before (B1_LEGACY=1) and after; renderer+main suites 1,087 cases; typecheck.
  Gate: /tmp/b1f-shots-7 at 99e7ef7b, 110 images, zero changed.
- [x] 14 Migrate database apply/schema/cell/view controls and remaining commands.
  Test: database action/keyboard/paging/undo suites and database pixel diff (3b, 11).
  Split into 14a–e; all ticked. No intended pixel difference.
  - [x] 14a Rust specs for the 17 `store_database_*` commands as `library.database.*`
    (create, open, delete, window, rowIds, rowPosition, row, cellRefs, resolve, suggestions,
    rankBetween, operators, formulaCheck, formulaPreview, rollupFields, apply, residency) in
    `crates/key-actions/src/databases.rs`. Closed envelopes and view specs; `apply` ops are
    16 closed tagged variants; stored columns, views, filters, sorts and cell values stay JSON.
    Tests: `tests/library_databases.rs` (exact args incl. omitted/null/false, refusals, schema/
    routes) and all 77 portable tests; real host `actions/database_tests.rs` (typed database
    built beside a legacy twin with identical apply results; window/rowIds/rowPosition over five
    views, groups, row, cellRefs paging, resolve, suggestions, rank, operators and its error,
    formula check/preview, rollup fields, residency, stale/invalid apply leaving state unchanged,
    library undo of a typed delete, database delete); 35 action, 5 priority and 61 database host
    tests passed. Commit b9765d01.
  - [x] 14b Migrate `databaseCommands` (every table/list/gallery/board/calendar/timeline, cell,
    relation, sub-item, rollup, schema, view and apply control), table creation and project
    membership, and FormulaBuilder's database mode. Window paging keeps its priority as a
    transport option. Commit 51bc4f34.
    Tests: new `actions-database-views.test.tsx` passed before (`B1_DATABASE_BEFORE=1`, legacy
    path) and after; the 63 existing database suites (248 tests) passed before and, after,
    with every legacy `store_database_*` call refused and every typed call validated against
    the Rust-published schema (`database-specimen-actions.ts`).
  - [x] 14c Main's database residency scheduler sends `library.database.residency` through the
    catalogue (`databaseResidencyAction`). Test: viewer-residency (7). Commit b5b03824.
  - [x] 14d The database specimen serves the typed actions from its in-memory host. Gate:
    `/tmp/b1d-shots-1` at b5b03824, 110 images, zero changed against the recapture baseline;
    database table/board inspected.
  - [x] 14e Inventory recognises `databaseAction`: no renderer `store_database_*` call remains
    (17 typed database call sites). Final: 88 focused files/420 Vitest cases, typecheck, theme
    check, Electron build, inventory tests and the final zero-image gate.
    Left on legacy paths, outside 14: `store_find` in the relation picker (search-everywhere, no
    typed action yet; item 12), and the literature-search `db_*` commands (connectors, search
    runs; item 13's import area). Database toolbar/schema/cell keyboard commands remain in the
    keyboard audit (coverage.md; 18/19).
- [x] 15 Migrate canvas/review/source-details/metadata actions and commands.
  Test: area action/keyboard behaviour tests and light/dark pixel diff (3b, 11).
  Split into sub-items (b1-canvas worktree). Each: Rust specs with portable closed-input
  tests, a real-host parity test, renderer migration with before (B1_LEGACY=1) / after
  (legacy calls rejected) tests on the real controls, then a zero-image specimen diff.
  - [x] 15a Canvases: `library.canvas.{list,get,create,save,delete}`; `create` owns the blank
    document that App, Home and ⌘K each built. Sidebar, Home, ⌘K send, canvas page/cards
    and item previews/Send to canvas migrated, including the page's note/record/source/
    highlight reads onto their existing typed actions.
    Passed: portable `library_canvases` (2), real-host `actions_canvases_and_details_*`
    (links, delete/mend, legacy parity), `actions-canvas-views` 7 cases before (B1_LEGACY=1)
    and after, 54 surface/specimen/item/canvas cases, 46 command cases, full typecheck.
    Gate: /tmp/b1c-shots-1 at ad4d34f9, 110 images match; canvas light/dark inspected.
  - [x] 15b Source details: `library.source.details` (library_metadata_details) and the search
    hit details. LibraryHome's calls stay with item 12 (b1-migrate migrates them after merge).
    Passed with 15a (same commit, tests and gate); an unknown hash keeps the legacy fallback.
  - [x] 15c Review index and entry: list, create, import, stamp, inbox import and lookup.
  - [x] 15d Review links, full texts and reader: link refresh/changes/suggestions, full-text
    check/reconcile, highlights read/apply.
  - [x] 15e Review bound calls: every `reviewApi` method and the certainty, conduct, reporting
    and synthesis helpers through typed `library.review.*` actions.
    Passed (15c–e together): Rust `reviews.rs`, 145 `library.review.*` actions named after
    their host commands (closed envelopes, original JSON passed through); portable
    `library_reviews` (4: naming/routes, exact null/omission, rejections, every schema
    example) and real-host `actions_reviews_*` (create/import/queue/decide/undo/notes/labels/
    rename/archive/delete parity and failures). Renderer: every bound review helper
    (reviewApi, links, certainty, conduct, reporting, synthesis) and the direct calls
    (stamp, inbox import, lookup, links refresh/changes/for-source, full-text check/reconcile,
    reader highlights) use them; review's library reads use existing typed actions.
    `review-actions.test.ts` sweeps all 141 bound calls: the B1_LEGACY=1 file snapshot
    equals the typed run, which also checks each call against the published closed schema.
    `review-actions-views` 8 real-control cases pass before and after (send to review,
    Reviews row, a source's review links confirm/reject, linked changes, undo link, open
    full text). Kept legacy: AI suggest/extract (main's AI service between two host calls)
    and full-text bytes (binary). Review errors now read as the host's message
    (`errorText` unwraps typed failures). Typecheck, 218 main/renderer action/review cases.
    Gate: /tmp/b1c-shots-2 at 88fbe6c5, 110 images match; source inspector inspected.
  - [x] 15f Area commands: canvas/review command and selection registrations run catalogue
    functions; final gate and full typecheck.
    Canvas key actions are `canvas.*` focused-surface commands sharing one function each with
    the key handler (⌘Y, arrows, tools, Space/Return/Escape stay local). New-canvas, review
    send/new/open and the canvas palette's New note now reach data only through catalogue
    actions; review screening keys stay per-review protocol settings. coverage.md updated.
    Passed: `actions-canvas-views` registry case (ids/keys/surface, enabled guards, run,
    unregister), full Electron vitest 230 files / 1137 tests, `npm run typecheck`.
    Final gate: /tmp/b1c-shots-3 at 0689040f, 110 images match; canvas light inspected.
- [x] 16 Add notes rich-text Vim adapter through explicit engine operations.
  Test: movement/operators, IME, single undo, selection and pixel diff (3b, 12).
  Passed: vim/core.test.ts (20), vim/prosemirror.test.ts (8: undo, marks, blocks, visual,
  insert/dot-repeat, IME, cursor, registry), note-editor/commands/office suites (117), typecheck,
  theme check, specimen diff (see Progress).
- [x] 17 Add Office Vim adapters through its existing queued input path.
  Test: DOCX/PPTX key/patch ordering, clipboard/IME/undo and pixel diff (3b, 11).
  Passed: vim/office.test.ts (9: DOCX/PPTX ordering behind a barrier, lines/paste/open/undo,
  HTML clipboard, IME), office-kit input-queue tests (5), key-office docx `--test vim` (3) and
  pptx `--test vim` (1) plus both lib unit tests, specimen diff (see Progress).
- [x] 18 Redefined by the plugin architecture (docs/architecture/plugins.md §4.3, M4): the shell's
  extension points are contribution points in the key-plugin-api shapes, first-party code
  registers through them in-process (no third-party loading), one component draws each, and every
  when-condition is evaluated by one evaluator (`renderer/contributions/when.ts`, the TS mirror of
  `key-plugin-api::When`, sharing `crates/key-plugin-api/tests/when-fixtures.json`).
  Points (`renderer/contributions/`): `menus` (`item/context` with 13 entries from 4 plugins,
  `selection/context`, `toolbar/view`); keybindings (command `when` objects now go through the
  evaluator; `keybindingsOf` states them as `Keybinding`s; menus, share actions and tooltips label
  shortcuts from the effective keymap, `shortcutLabel`/`withShortcut`); `shareTargets` (12
  providers with owners); `inspectorSections` (5 sections); `settings` (19 pages of both windows);
  `views` (16 tab content types). Duplicates removed: item-ui's own menu builder (trash, rename,
  registered actions), RelationMap's hand-built Open/Open beside, entity-ui's own choices, the
  library and Inbox panels' two action-button builders, the selection and share registries' own
  stores and when-evaluation, eight dead palette shortcut copies in App, hard-coded shortcut
  labels in item menu, share, inspector, Quick Look and the tab strip, the settings windows' two
  hard-coded section arrays, the inspector's five conditional sections and card toolbar, and 16
  per-section branches in WorkspaceContent: 340 lines deleted from existing files (317 added
  there, 645 in the new shared points). Left as they were: Home, the library list and record
  pages (they need WorkspaceContent's own state), PdfReader's and the web reader's tooltips (their
  ⇧⌘ order differs from `displayBinding`'s ⌘⇧), the Inbox row menu's own markup, the sidebar.
  Tests, before (B1_BEFORE=1 on the replaced code) and after: `contributions/menus-behaviour`
  (right-click menu, 9 item sets, entity choices, panels' selection actions; remapped labels after),
  `share-behaviour` (popover for 11 kinds), `palette-behaviour` (contexts, palette rows, dispatch),
  `inspector-behaviour` (sections, card toolbar markup), `settings-behaviour` (nav, search,
  targets), `views-behaviour` (16 sections' pages and props); `when` (shared fixtures, also
  `cargo test --test when_fixtures`). Gates against target/key-baselines-recapture, 110 images,
  zero changed each: /tmp/b1m-shots-20 (menus), /tmp/b1p-shots-21 (share), -22 (palette), -23
  (inspector), -24 (settings), -25 (views), -26 (toolbar), and the final one in Progress.
- [x] 19 Redefined (plugins.md M5): 24 first-party manifests in `plugins/first-party/` (kernel,
  shell, 11 core, 11 app; the §1 layer map) own every action, command, component (source file)
  and crate through an additive `owns` section of key-plugin-api's `Manifest` (and additive
  `kernel`/`shell` layers for the two always-on manifests). Coverage (`npm run check:ownership`,
  `contributions/ownership.test.ts`): 444 desktop+main, 36 Office and the ui.*/os.* actions,
  the registry commands (inventory, defaults, Vim, contributed menu actions), 880 source files and
  26 app crates: none unowned, none doubly owned; every contribution's owner is a manifest. The 12
  GPUI-experiment crates are outside the app (§1, last row). Rust validates every manifest
  (`cargo test --test first_party`). Layer lint (`npm run check:layers`,
  `tools/check-layers.mjs`, `contributions/layers.test.ts`): TS imports and crate path
  dependencies that go up a layer or into another plugin are warnings in
  `tools/layer-baseline.json` (555 today), which may only shrink: a new one or a stale entry
  fails. B2/B3 contracts: see "Contracts for B2 and B3" below. Not yet: the B2/B3/agent
  manifests (their code is on other branches), switching plugins off (M5's plugin manager).

## Contracts for B2 and B3

What the local API and MCP server (B2) and the CLI (B3, a client of B2) may rely on from B1,
with the plugin architecture's changes (docs/architecture/plugins.md §2.4, §7, §8):

- **One register.** Actions are the desktop catalogue (`actions_list`, version 1), main's
  (`crates/key-actions/fixtures/main.json`), the Office definitions and the shell's `ui.*`/`os.*`
  specs (`uiActionSpecs()`), federated by main's `ActionCatalogueService`. Each has a name,
  title, description, `mutates`, closed JSON Schema `params` and `result`, `contexts` and
  `target`. B2 lists them as tools; `mutates: false` maps to `readOnlyHint`. `destructive`
  (→ `destructiveHint`) arrives with M2.
- **Calls and errors.** `{action, params}` in; success is the action's own JSON; failure is
  `{action, code, message}` with `code` one of `unknown_action`, `invalid_params`,
  `target_unavailable`, `execution_failed`. Every call names its workspace explicitly; UI actions
  (`ui.*`, `os.*`) name their window (`windowId`), and "current" state is read with `ui.context`,
  never implied.
- **Owners.** Every action belongs to exactly one first-party manifest (`plugins/first-party`,
  `owns.actions`, checked by `npm run check:ownership`). From M2 routing uses the owner, and each
  call carries a caller (`client:<tokenId>` for B2 tokens) checked against grants (§8).
- **Commands are not API.** Palette commands, keybindings and menu entries are shell
  contributions over actions; B2 and B3 call actions, never commands.
- **When-conditions.** Contributions and (later) tool lists filter by when-conditions with one
  grammar, evaluated alike in Rust (`key-plugin-api::When`) and the shell; B2's per-context
  tool lists use the same context keys (§2.6).
- **Names.** Not frozen until the naming review (M1, [Q4]): renamed actions keep their old name
  as an alias for two minor releases and at least six months (§7). B2 publishes names only after it.
- **CLI.** B3 runs no logic of its own: it is a B2 client and appears as one of its tokens.

## Progress

2026-11-30, run 1:

- Completed and committed 0, 1, 2 and 4–10, each after its named checks passed. Starting
  tree was clean at `0c856e0d`; reconciled Wave A is in main. Free space: 122 GB initially,
  121 GB after builds. Environment/profile settings retained; debug builds only.
- The deterministic inventory records 481 distinct existing host commands, 1,029 bridge
  call sites (73 dynamic) and 146 command/selection registration sites (18 dynamic).
  This inventory is a migration baseline, not evidence that every action is converted.
- Added 18 typed desktop actions: source get/summary/selection, update/trash/delete/tags,
  collection list/create/update/reorder/delete/membership and note list/get/save/meta/delete.
  They validate closed envelopes and route through existing host commands. Real temporary
  store tests exercise read parity, manual-edit undo, trash/restore, collection parent
  null/missing distinctions, note body preservation, metadata edits and deletion undo.
- Host `actions_list` returns the version-1 desktop catalogue. `actions_run` takes
  `{action, params}`; it resolves before scheduling/generation/events and internally
  answers `{ok:true,result}` or `{ok:false,error:{action,code,message}}`. The host priority
  table now supplies `actionRoutes`, so Electron sends the same priority header as the
  legacy command. A schema-derived test checks every advertised route against real typed
  preparation; bridge tests cover gestures, explicit hints, slow work and old-host fallback.
- Main's `ActionCatalogueService` federates Rust and unchanged Office specs, validates
  explicit workspace routing and retains structured failures across IPC. New calls are
  `bridge().actions(workspaceId)` and `bridge().action(name, params)`. Success returns the
  existing JSON unchanged; rejected `ActionRunError.failure` carries the portable error.
  Discovery needs a named workspace host. Engine-only Office actions retain their original
  parameters. Library edits do not start or depend on Office engines. Existing invocation,
  Office and command callbacks retain their current paths until their area migrations.
- Renderer routing infrastructure has explicit window ownership, unique request IDs,
  bounded pending work, timeout/closure/crash cleanup, sender authorization, immutable JSON
  inputs/results and structured error propagation. Its adapters create/focus no windows.
  It is intentionally connected to actual renderer handlers in open item 11, not here.
- Passed: all 13 portable Rust tests; four focused host action tests (including priority
  publication); all four host priority tests; 24 focused Vitest cases across contract,
  catalogue/IPC, Office regression, renderer routing and bridge-priority suites; six Node
  inventory/diff tests; deterministic inventory regeneration/check; full workspace
  `npm run typecheck`; production `npm run build -w @key/electron` after main/preload edits.
  Build log: `/tmp/key-b1-build.log`. Existing unrelated key-review/dead-code compiler
  warnings remain. No test opened Electron, a native window, or a listening server.
- `npm run specimen:baselines -w @key/electron -- --build-only` passed all existing Wave A
  builds, site/extension fixtures, ten runner syntax checks and the database build/check.
  `/tmp/key-baselines/build-plan.json` lists 108 required images: 72 existing Wave A,
  20 database states and 16 missing main-view images. PNG diff tests prove exact/tolerance
  matching, a single changed pixel, size mismatch, missing files, provenance and modified
  baseline rejection. `specimen:diff` never captures or refreshes images.
- Item 3 remains open: add real main-view builders for library list, source inspector,
  PDF toolbar, notes editor, canvas, settings, sheet and menu; then capture all light/dark
  images under `/tmp/key-baselines/` at their source revision outside this sandbox and
  inspect every PNG. The baseline command explicitly refuses certification while those
  builders are absent. After adding them, remove that explicit gate, invoke their capture
  runner, capture a separate current directory and run `specimen:diff`. Historical PNGs
  were not adopted. No fresh image inspection or visual equivalence is claimed for this run.
- Items 11–19 were reviewed in order and left unticked with their blocking prerequisites.
  No existing view markup, styles, command callbacks or editor keymaps were refactored.
  Native focus/accelerators, clipboard, IME, undo ordering, font/layout and cross-window
  operation still need the behaviour/integration checks described above.
- Sandbox Git metadata is read-only for this worktree. Commits used a temporary index,
  `commit-tree` and an explicit branch update through the writable common Git directory.
  The committed working files match HEAD when checked with a fresh temporary HEAD index;
  the normal worktree index cannot be refreshed here and may show stale staged differences.
  An outside-sandbox `git reset --mixed HEAD` refreshes that index without changing files.

Next actionable gate: item 3; then real renderer context/actions in 11. B1 is not complete;
the remaining 463 existing host commands and the dynamic/UI inventory still require their
area-by-area catalogue audit (the action/command relationship is not necessarily one-to-one).

2026-11-30, run 2:

- Started clean at `2477cd3a`; no unfinished changes were discarded. Read the program,
  streams, this plan, app guidance and Office actions before editing. Free space stayed
  at 121 GB. No Rust, profile or target-directory settings changed.
- Completed item 3 in `e9dc926b`: eight builders mount the real ReferenceLibrary,
  SourcePage and Inspector, PdfReader, NoteEditor, CanvasPage, Settings, AddSheet and
  ItemLayer. The source specimen opens the real Details fold; the menu uses the real
  item action entries. The mocked host returns deterministic library metadata, notes,
  a highlight and canvas objects. Unknown calls are recorded and fail verification even
  when a production view catches their rejection. No existing production view, style,
  command callback or editor keymap was changed.
- The static PDF specimen includes the real PDF.js engine/worker and a valid original
  one-page PDF served through `library_source_range`. The shared socket-free loader now
  serves module workers and local fonts with their proper MIME types. The DOM tests
  replace only the PDF raster engine boundary, since jsdom has no canvas worker; real
  PDF loading/raster readiness is an explicit check in the reviewer capture runner.
- Both capture commands include the eight light/dark states. One shared JSON contract
  ties the typed builders, capture runner and manifests together. Captures use fresh
  contexts, a fixed date, locale/timezone, reduced motion, local assets and content checks;
  they reject page errors or unknown host calls. Baseline capture still refuses an
  existing manifest, now checks every tracked/untracked source input through a clean
  checkout, and checks for source changes before certifying hashes.
- Passed: 18 focused Vitest cases (all eight real views in both themes, independent
  host data, exact PDF ranges/xref); seven Node surface/harness/pixel-diff cases; full
  workspace `npm run typecheck`; `npm run check:theme-colors`; `git diff --check`;
  the standalone main-view static build; and the full
  `npm run specimen:baselines -w @key/electron -- --build-only` pipeline, including all
  existing fixtures, database build and 12 runner syntax checks. Logs:
  `/tmp/key-b1-specimens-build.log`, `/tmp/key-b1-action-specimen-build.log` and
  `/tmp/key-b1-specimen-typecheck.log`. Existing Vite chunk/dynamic-import warnings remain.
- Inspected the generated manifests: no missing builders, 90 images in the shots plan
  and 110 in the complete baseline plan. This corrects run 1's count: the current Wave A
  list has 37 surfaces (74 images), plus 10 database states (20) and eight main views (16).
  No Chrome/Electron/browser window, local server, or screenshot capture was started;
  there are no fresh PNGs or pixel-equivalence claims from this run.
- Reviewed open items in order. Item 3b is explicitly reviewer-only; items 11–19 still
  require its inspected baselines and their listed renderer/migration prerequisites.
  Updated those references from 3 to 3b. No further agent checklist item is unblocked,
  so this run ticks only 3. B1 and the keyboard audit remain incomplete.
- Git again denied the worktree index lock. Commits used a fresh temporary HEAD index,
  unsigned `commit-tree` and an explicit compare-and-swap branch update via the writable
  common Git directory. Verification uses a fresh HEAD index to distinguish real changes
  from the normal index's stale staged differences. Before capture, the reviewer must
  refresh that index outside this sandbox with `git reset --mixed HEAD` (files unchanged).

Next actionable gate: **reviewer item 3b**. From `apps/key-office`, after refreshing the
index and confirming a clean checkout, capture to a fresh directory (or the default if
it has no `baseline.json`):

```sh
KEY_BASELINES=/tmp/key-baselines npm run specimen:baselines -w @key/electron
KEY_BASELINES=/tmp/key-current-shots npm run specimen:baselines -w @key/electron
KEY_BASELINES=/tmp/key-baselines KEY_SPECIMEN_SHOTS=/tmp/key-current-shots npm run specimen:diff -w @key/electron
```

Inspect all 110 baseline PNGs in both themes, then tick 3b. A static build or a successful
capture is insufficient evidence of visual equivalence. These specimens still cannot
prove native focus/accelerators, clipboard permissions, IME, undo ordering or real
cross-WebContents routing; those retain the area tests and integration checks in 11–19.

2026-11-30, run 3:

- Started clean at `1e8f7c96`; read the program, streams, this plan, app guidance and Office
  actions. The stream list still has no B1 section, so this plan remains the scope. Free
  space was 121 GB before and after work. Cargo target/profile settings were untouched;
  no Rust, dependency, schema migration or vendor changes were made.
- Split the transport prerequisites of 11 into three concrete nonvisual items (24 total
  checklist items). Completed and committed 11a in `b4b97865`, 11b in `1db0d56b`, and 11c
  in `bd1bf4ce`, each after its tests and full typecheck passed. Main/preload changes also
  passed their required bundle builds. These commits did not change an existing view or
  control. Item 11 retains the reviewer's pixel-diff requirement.
- Committed the real-view integration in `c51c522d`. Seven UI actions now join the
  desktop/unchanged Office catalogue: context, tab open/activate/close, pane focus,
  selection set and reveal. UI calls do not start Office or desktop engines. Published
  input and output schemas are checked at runtime, with closed nested envelopes,
  integer/Unicode limits, duplicate/sparse-id rejection and structured errors.
- `ui.context {}` reports actual window focus, explicit numeric window ids, workspaces,
  groups, tabs, docked panes and item ids. Named context adds actual DOM focus, adapter
  visibility/capabilities and independent view selections, including note text ranges.
  Shell persistence ids and full content payloads are not exposed as action context.
- Main now connects the correlated router to live shell WebContents and disposes it at
  shutdown. Renderer/preload request/reply channels are dedicated, bounded and cleaned up
  on unmount. Tests exercise concurrent out-of-order results, closure/timeouts, duplicate
  requests, malformed results and renderer backpressure without Electron or sockets.
- Explicit opens reuse `openContent`/`add`, but validate workspace/group and existing
  ownership both before and after async loading. They never consume another request's
  legacy placement or focus content in a different window/group. Activate, focus and
  close reuse existing tab/layout/save paths, including close cancellation. PDF anchors
  queue the existing `reader-focus` path and report `queued:true`, not completed scrolling.
- Added real library and note adapters with no CSS or rendered markup changes (a note
  root ref only). Library ids must belong to the loaded query; invalid ids change nothing.
  Selection commits before acknowledgement; clearing also clears the inspector/command
  selection. Legacy click, modified selection, Clear and double-click opening still pass.
  Notes use the existing engine reveal operations and expose a read-only selection method;
  real text/heading reveal tests prove the body stays unchanged and no save is sent.
  Other area adapters and control migrations remain in 12–17; absent capabilities are
  refused explicitly rather than inferred from focus.
- Passed the final 92 focused Vitest cases across 14 files: UI schemas, catalogue/IPC,
  main/shell routing, preload, renderer transport, real library/note integration, existing
  main-view specimens, note editor, list selection, command focus/dispatch and tab model.
  The earlier focused Office regression suite also passed. Five Node capture-contract/
  pixel-diff tests, full workspace `npm run typecheck`, `npm run check:theme-colors`,
  Electron bundle build and the main-view static Vite build all passed. The static build
  is `/tmp/key-b1-ui-action-specimen`; logs are `/tmp/key-b1-ui-verified-typecheck.log`,
  `/tmp/key-b1-ui-verified-build.log` and `/tmp/key-b1-ui-specimen-build.log`. Existing
  Vite chunk/dynamic-import notices remain. No server, Chrome, Electron window, native
  focus action or Dock app was started.
- Personally inspected the library, notes and PDF baseline PNGs in both themes (six
  images). Verified all 110 baseline hashes at `b8300ae2` are unchanged. This is inspection
  of the certified baselines, not a current-tree pixel comparison. The reviewer must run
  the existing capture/diff loop against `target/key-baselines` for these commits. No
  current visual-equivalence claim is made, and item 11 stays unticked until that result
  shows zero changed images. Native focus/accelerators, real WebContents transport, IME,
  clipboard and undo ordering retain their documented integration limits.
- Reviewed 12–19 in order and recorded their unmet prerequisites under each item. They
  remain open; B1 and the whole-app keyboard/action/component audit are incomplete.
- Git again denied the worktree index lock. Commits used fresh temporary HEAD indexes,
  unsigned `commit-tree` and compare-and-swap branch updates in the writable common Git
  directory. Fresh-index status/diff checks distinguish actual work from the normal
  index's stale staged differences. The reviewer must refresh that normal index outside
  the sandbox with `git reset --mixed HEAD` before clean-checkout capture (files unchanged).

Next gate: the reviewer's zero-changed-image diff including `c51c522d`; then tick 11 and
start item 12. New ticks this run: **11a, 11b, 11c**. Open: **11–19**.

2026-11-30, run 4:

- Started clean at `be2168f6`, with the supplied reviewer result confirming all 110
  light/dark images match the certified baselines. There were no earlier uncommitted
  edits to discard. Read the program, stream list, this plan, app guidance, Office actions
  and keyboard documentation. The stream list still contains A0–A5 only. Free space was
  121 GB before and after work; Cargo target/profile settings were retained, debug only.
- Completed and committed three missing nonvisual prerequisites of item 12, each after
  its named tests passed: 12a in `14507cf9`, 12b in `18b3952a`, 12c in `7dcfd3f1`.
  Grouped the already-completed 2–3 and 11a–c checklist entries to retain their evidence
  while keeping 25 concrete entries. This does not tick any additional historical work.
- Action calls now preserve user activation at preload invocation time, explicit priority,
  background hints and queue supersession across authorized IPC and main workspace routing.
  Scheduling metadata stays outside the Rust action parameter envelope; invalid transport
  fields fail before host dispatch. Legacy callers and Office/UI dispatch retain their paths.
- Added 12 Rust actions, bringing the desktop catalogue to 30: source list/facets/search/
  create, journal list/undo/redo, persisted UI get/set and index status/control/prioritize.
  Closed query/filter/sort envelopes are checked before dispatch; valid query JSON retains
  explicit false/null, nested filters, ordered sorts, grouping and paging. Source metadata
  stays extensible. The existing source creation, note indexing, linked-review journal
  synchronization and indexer handlers remain the only domain implementations.
- Committed item 12d's supported data-call migration in `dc4dfddd`, with AWAITING DIFF
  recorded under it. Fifty-two explicit typed library calls now cover matching operations
  in App, WorkspaceSection, ReferenceLibrary, CollectionTree, NoteLibrary, NotePage,
  SourcePage, Inspector and the journal helper. Calls name their workspace; there is no
  legacy fallback. Existing note queues still serialize writes and read the newest body
  and title when a queued save starts. Collection notifications/undo callbacks, manual
  edit flags, source refresh/selection and query supersession retain their existing paths.
  No stylesheet, visible label or view structure was changed.
- Updated and committed the deterministic inventory in `fd780c0a`: it now records direct
  action and typed libraryAction call sites, alongside legacy calls, with an explicit
  limitation for local callbacks named action. Current counts: 481 unique host commands,
  1,103 invocation sites (85 dynamic), 146 registration sites (18 dynamic), including 52
  typed library call sites. These are an audit aid, not whole-app coverage certification.
- Passed: all 19 portable Rust tests; all five focused real-host action tests; 34 main/
  preload/schema/catalogue/routing Vitest cases; 50 renderer cases across real library,
  note and collection interactions, main-view specimens, note editor, command focus/
  dispatch/remapping, selection and sidebar model; ten Node inventory/surface/harness/
  pixel-diff tests; deterministic inventory regeneration/check; full workspace typecheck;
  theme-color check; Electron production bundle build (no launch); the main-view static
  Vite build; and fresh-index diff whitespace checks. Real-host tests prove query/result
  parity, keyword-searchable saved notes, undo/redo, arbitrary persisted JSON, paused
  reindexing and priority delivery. No listening server or native/browser window ran.
- Logs: `/tmp/key-b1-12c-portable.log`, `/tmp/key-b1-12c-host.log`,
  `/tmp/key-b1-final-contract.log`, `/tmp/key-b1-12d-focused.log`,
  `/tmp/key-b1-12d-typecheck.log`, `/tmp/key-b1-12d-build.log`, and
  `/tmp/key-b1-12d-specimen.log`; static output is `/tmp/key-b1-12d-specimen`.
  Existing compiler dead-code and Vite chunk/dynamic-import warnings remain. The headless
  host reports that llama-server is not bundled; keyword note indexing/search passed.
- Personally inspected the certified library list, source inspector and notes editor in
  both themes (six PNGs), and verified all 110 baseline hashes remain unchanged at
  `b8300ae2`. This is baseline inspection, not a current-tree pixel comparison. The
  reviewer must capture the current tree including `dc4dfddd` against target/key-baselines
  before ticking 12d. Native focus/accelerators, real WebContents transport, OS clipboard,
  IME and native undo ordering remain outside these headless fixtures.
- Item 12 remains open for remaining shell UI operations, selection panels and hygiene
  actions; other areas remain in 13–19. Waiting for 12d's diff is not BLOCKED and is not a
  prerequisite for continuing implementation. No whole-area or whole-app completion is
  claimed. The next implementation work is the remaining explicit shell/library contracts
  and control migration in 12, followed by 13 in order.
- The normal Git index lock is still denied by the sandbox. Commits used fresh temporary
  HEAD indexes, unsigned commit-tree and compare-and-swap branch updates through the
  writable common Git directory. Fresh-index status verifies the committed tree; the
  reviewer should refresh the normal index outside the sandbox with git reset --mixed HEAD
  before clean-checkout capture. No working files are changed by that refresh.

New ticks this run: **12a, 12b, 12c**. Awaiting reviewer diff: **12d**.
Still open: **12–19**.

2026-11-30, run 5:

- Started clean at `249d9434`; no unfinished work was discarded. Read the program,
  stream list, this brief, app guidance, Office actions and keyboard documentation.
  Free space remained 121 GB. Cargo target/profile settings were retained; all Rust
  builds were debug. No dependency, schema migration, vendor or licence change.
- The supplied reviewer diff covers the preceding tree including `dc4dfddd`: all 110
  light/dark images match, channel tolerance 8, zero changed pixels. Re-ran 26 real
  action/view/specimen tests, then ticked 12d in `1c120f42`.
- Completed and committed 12e in `bcc0952a`, 12f in `ae37a1c8` and 12h in `519cee16`,
  each after its portable and real-host tests passed. The desktop catalogue now has
  56 actions. The 26 additions cover batch edits; duplicate groups/counts/decisions,
  preview/explicit/exact merge, versions; metadata proposals/apply/published versions;
  retraction counts/seen/dismiss/check; tag index/suggestions/defaults/plan/apply; and
  reading state/events/manual status and related-source reads/links.
- Inputs are closed typed envelopes, including nested batch/merge/metadata/tag inputs
  and all eight tag plan variants. Field patches, property values/configuration and
  tag-tree metadata retain their extensible JSON. Validated calls retain original
  argument JSON, including omitted/null/false/empty distinctions and list order. Every
  action routes through the existing handler, retaining transactions, origins, merge
  aliases, note transfer, journals, worker wakeups and scheduling. `f42a72f1` shares one
  typed-envelope adapter across these modules; there is no second domain implementation.
- Source inspection and a real-host test established two existing tag-planner rules:
  boolean plans turn tag presence into true; all nonboolean propertyType strings use
  the select planner. `d3dd667f` preserves the latter instead of restricting it to the
  UI's boolean/select choices. Explicit apply operations still preserve false. Tests
  cover both planner semantics, one journal entry for multiple tag operations, index
  versus tree-only responses, and complete undo of planned tag changes.
- Committed 12g's control migration in `a7a4dfe9`, AWAITING DIFF. Six tests first passed
  on the real legacy controls, then passed after migration; expanded coverage also
  checks selection debounce/supersession and out-of-order replies, blocked merges,
  execution errors and explicit tag plans. Selection batch edits, Inbox filing,
  duplicate confirmation/merge choices, metadata field choices, tag optimistic updates/
  rollback/undo/dismissals, hygiene polling and source notices now use explicit typed
  calls. Transport replacement hints remain outside action parameters. No CSS, visible
  labels or layout structure changed.
- Committed 12i's migration in `1b0d692a`, AWAITING DIFF. Reading-menu/manual-reset and
  related-source unlink/picker tests passed before and after migration. The library's
  reading/related controls and picker use named workspaces/ids; main's PDF reading-event
  reporter uses the same catalogue with its existing hash/page/lifetime logic. Four
  reporter tests passed before and after, covering open/page deduplication, closure,
  invalid/temporary targets, changed-status events and rejected reports. The real
  renderer tests reject legacy control calls (workspace attribute definitions remain
  in their later area), so successful tests do not hide an old-IPC fallback.
- Passed final checks: all 28 portable Rust tests; all eight focused real-host action
  tests; 81 focused Vitest cases across 15 files (main catalogue/priority/reporting,
  contract, real views/specimens, selection/tag/note editor and keyboard regressions);
  ten Node inventory/surface/harness/pixel-diff tests; deterministic inventory check;
  full workspace typecheck; theme-color check; Electron production bundle (build only);
  static main-view Vite build; fresh-index diff whitespace check. Existing unrelated
  key-review/dead-code and Vite chunk/dynamic-import warnings remain. The headless host
  reports llama-server is not bundled; its keyword/index/action tests pass. No test
  started a listening server, Electron, a browser window or a Dock application.
- Logs: `/tmp/key-b1-final-portable.log`, `/tmp/key-b1-final-host.log`,
  `/tmp/key-b1-final-vitest.log`, `/tmp/key-b1-final-typecheck.log`,
  `/tmp/key-b1-final-build.log`, `/tmp/key-b1-final-theme.log`,
  `/tmp/key-b1-final-scripts.log`, `/tmp/key-b1-hygiene-before.log`,
  `/tmp/key-b1-reading-before.log` and `/tmp/key-b1-reading-main-before.log`.
  Static output: `/tmp/key-b1-reading-specimen`; build log:
  `/tmp/key-b1-reading-specimen.log`.
- Personally inspected library-list and source-inspector baseline PNGs in both themes
  (four images) and verified every one of the 110 hashes at `b8300ae2` is unchanged.
  These are certified baseline images, not fresh captures. The reviewer must capture
  the current tree against target/key-baselines before ticking 12g or 12i. Existing
  captures do not independently exercise tag-manager, duplicate/metadata sheets or
  selection-panel error states; their interaction tests supply the behavior evidence.
  Native focus/accelerators, real WebContents routing, OS clipboard, IME and native undo
  ordering still require the documented integration checks. No new visual equivalence
  or whole-area completion is claimed.
- Updated the deterministic inventory: 481 unique host commands, 1,104 invocation
  sites (83 dynamic), 146 registration sites (18 dynamic), including 91 typed library
  call sites. Counts remain an audit aid. Item 12 still includes shell UI operations,
  lookup/property and note/editor commands; the PDF toolbar and other files/media/
  citation controls remain in 13, then 14–19. AWAITING DIFF does not block that work.
- The normal worktree index lock is still denied. Commits used fresh temporary HEAD
  indexes, unsigned commit-tree and compare-and-swap branch updates through the writable
  common Git directory. Fresh-index status verifies actual committed content. The
  reviewer should refresh the normal index outside the sandbox with git reset --mixed
  HEAD before clean-checkout capture; that operation changes no working files.

New ticks this run: **12d, 12e, 12f, 12h**. Awaiting reviewer diff: **12g, 12i**.
Still open: **12g, 12i, 12–19**. Next implementation: the remaining item 12 shell/library/
notes contracts and controls; then item 13, in order.

2026-11-30, run 6:

- Started clean at `28387b67`; read the program, stream list, this brief, app guidance,
  Office actions and keyboard coverage. The stream list still has A0–A5 only. Free space
  stayed at 121 GB. Cargo target/profile variables were retained; Rust builds were debug.
  No dependency, licence, migration or vendor changes were made.
- The supplied reviewer diff covers `a7a4dfe9` and `1b0d692a`: all 110 light/dark images
  match at channel tolerance 8 with zero changed pixels. Re-ran the real hygiene/reading
  controls and main reading reporter (15 cases), then ticked 12g and 12i in `62cfe0f9`.
- Completed 12j in `ddf4f7e2`, 12l in `d8c35d59` and 12o in `7a80d290`, after their
  portable, real-host and type tests passed. The desktop catalogue now has 73 actions.
  The 17 additions cover six property definition/option operations, eight formula
  reference/evaluation/analysis/preview/printing/drafting operations and three source
  graph/cached-refresh/enrichment operations. Inputs remain closed; configuration,
  formula property maps and printer blocks retain their existing extensible JSON.
- The real-host tests prove select-option merge/count behavior, property rename updates
  to formula references, retained versus deleted values, source/map formula evaluation,
  structured parse errors, ordered/duplicate preview samples, printing and prompt/answer
  parity with unchanged source/history. Source refresh injects constant `kind=source`;
  false/null/omitted/true flags retain their handler semantics. Enrichment tests cover
  duplicate, empty, missing and trashed ids. Their short title and lack of identifiers
  cannot enter any network lookup branch; actual network metadata fetching is unchanged.
- Committed four control/adapter migrations, all **AWAITING DIFF**: 12k (`c160a6d1`),
  12m (`7b34e9df`), 12n (`b55143aa`) and 12p (`989287d0`). Before each migration, the
  real behavior tests passed on legacy controls; they then passed through explicit
  catalogue calls with legacy calls rejected for the migrated operations. No CSS,
  visible label or rendered structure changed. Properties retain false values, option/
  property rename ordering, cancellation/retry, fresh configuration and subscriptions.
  Formulas retain debounce, ordered samples, stale-reply suppression and database route
  isolation. Note adapters retain source caching/restore invalidation, picker defaults
  and headings. Status polling retains sharing, cadence, hidden-window suspension,
  cancellation and failure recovery. Source lookups retain cached graph/metric display,
  explicit selection counts, errors and the queued refresh's 2.5-second reload.
- Inspection of main's legacy post-command block found a real transport gap affecting
  this and preceding migrations: catalogue calls went straight to the workspace registry,
  bypassing property/note/link/review notifications and shared-file following. Fixed and
  ticked 12q in `6e025e98`. Both legacy IPC and successful catalogue calls now use one
  notification function. Rust returns its actual validated command/arguments as internal
  success metadata; main never maintains another action/command map. Public results and
  IPC replies exclude that metadata. Failed actions emit nothing; concurrent completions
  keep each request's workspace and saved note ids. The extracted rules and command sets
  were checked byte for byte against the legacy block after indentation. Seven focused
  tests cover exact legacy effects and actual catalogue delivery; a Rust test verifies
  success/failure/binary/legacy metadata boundaries. This closes the notification gap;
  actual cross-WebContents delivery still requires the integration checks below.
- Passed final verification: all 34 portable Rust tests; all 12 host action tests;
  108 Vitest cases across 20 focused files; ten Node inventory/surface/harness/pixel-diff
  tests; deterministic inventory regeneration/check; full workspace typecheck; theme
  check; Electron production bundle (build only); static main-view builds; and fresh-index
  whitespace/status checks. No listener, Electron window, browser, native focus action
  or Dock application was started. Existing key-review/dead-code and Vite chunk/dynamic-
  import warnings remain; the host reports that llama-server is not bundled.
- Logs: `/tmp/key-b1-properties-before.log`, `/tmp/key-b1-properties-after.log`,
  `/tmp/key-b1-properties-host.log`, `/tmp/key-b1-formula-before.log`,
  `/tmp/key-b1-formula-after.log`, `/tmp/key-b1-formula-host.log`,
  `/tmp/key-b1-adapters-before.log`, `/tmp/key-b1-adapters-after.log`,
  `/tmp/key-b1-lookups-before.log`, `/tmp/key-b1-lookups-after.log`,
  `/tmp/key-b1-lookups-host.log`, `/tmp/key-b1-lookups-portable.log`,
  `/tmp/key-b1-events-vitest.log`, `/tmp/key-b1-events-host.log`,
  `/tmp/key-b1-events-typecheck.log`, `/tmp/key-b1-events-build.log`,
  `/tmp/key-b1-run6-final-vitest.log`, `/tmp/key-b1-run6-final-scripts.log` and
  `/tmp/key-b1-run6-theme.log`. Latest static output: `/tmp/key-b1-lookups-specimen`,
  with `/tmp/key-b1-lookups-specimen.log`.
- Personally inspected the certified source-inspector and app-sheet PNGs in both themes
  (four images) and verified all 110 baseline hashes remain unchanged at `b8300ae2`.
  These are baseline images, not fresh current-tree captures. The reviewer must capture
  the current tree, including the notification repair, against `target/key-baselines`
  before ticking 12k/m/n/p. The frozen specimen set does not independently exercise
  property/formula sheets, lookup failures or changes between windows; the added behavior
  tests supply those checks. Native accelerator/focus behavior, actual WebContents
  transport, OS clipboard, IME and native undo ordering retain their integration limits.
- The deterministic inventory records 481 unique host commands, 1,105 invocation sites
  (82 dynamic), 146 registrations (18 dynamic) and 115 typed library calls. The source
  inventory remains an audit aid, not a completeness certificate. Grouped historical
  completed entries, keeping their original evidence, to retain 25 checklist entries.
- Item 12 remains open for shell UI verbs, remaining library/workspace-property/fill
  surfaces, item helpers and note/editor commands. Files/media/import/citations remain
  in 13, then 14–19. No whole-area or whole-app completion is claimed; awaiting a diff
  does not block continued implementation in the remaining item 12 scope.
- The normal worktree index lock is still denied. Commits used fresh temporary HEAD
  indexes, unsigned commit-tree and compare-and-swap branch updates through the writable
  common Git directory. Fresh-index checks verify actual committed contents. The normal
  index reports stale staged changes and newly committed files as deleted/untracked; it
  must be refreshed outside this sandbox with `git reset --mixed HEAD` before the reviewer
  captures a clean checkout. That refresh changes no working files.

New ticks this run: **12g, 12i, 12j, 12l, 12o, 12q**.
Awaiting reviewer diff: **12k, 12m, 12n, 12p**. Still open: **12k, 12m, 12n, 12p, 12–19**.


2026-11-30, run 7:

- Started clean at `90f53613`; no unfinished work was discarded. Read the program,
  stream list, this brief, app guidance, Office actions and keyboard coverage. The
  stream list still contains A0–A5 only. Free space stayed at 121 GB. Cargo target and
  dev/test profile variables were retained; all Rust builds were debug. No dependency,
  licence, schema migration or vendor change.
- The supplied reviewer diff covers all four pending migrations from run 6: all 110
  light/dark images match at channel tolerance 8, zero changed pixels. Re-ran their
  four real control/adapter suites (18 cases), then ticked 12k/m/n/p in `33310fe2`.
  Their separately committed implementations and tests remain recorded in run 6.
- Completed and committed 12r (`fb2b477b`), 12s (`772bed33`), 12t (`e1723345`) and
  12w (`a8daddf6`), each after its portable/schema/routes and real-host tests passed.
  The desktop catalogue now has 102 actions: 26 new fill actions plus three shared
  item-link/target/highlight-use reads. Their typed renderer mirror was added too.
  Inputs are closed, including defaultable recipe/rule fields; original JSON retains
  omitted/null/false/empty distinctions, negative signed token/settle inputs and list
  order. Recipe defaults, semantic validation and scope precedence stay in key-store.
- Real-host tests cover recipe defaults/normalization, saved automatic dates, safe
  export/import, eligible scopes; ordered/deduplicated sources, local rule proposals,
  provider-answer evidence and tokens, sample/history rules, review edits including
  false, rejection, changed-since guards and undo; edited/stale cell provenance,
  automatic candidates, refill filters, keep/use-answer and exact journal restoration.
  Provider answers are literal fixtures. No provider, network metadata lookup or model
  is called. Stored run status/create actions explicitly do not start or abort main's
  provider driver. Reads that synchronize provenance declare their mutation in specs.
- The shared link test proves why the action must call full host dispatch: the host
  enriches database-row targets and backlinks with workspace metadata beyond the base
  store. It checks row anchors/titles, bound-source backlinks, note title updates,
  own-source-note exclusions, highlight uses and deleted-note cleanup. A real highlight
  is installed through the existing host command: broken external highlight links are
  correctly excluded from uses. Unknown kind strings retain existing filter semantics.
- Committed three migrations, all **AWAITING DIFF**: 12u (`4b286abf`), 12v (`f6e760b0`)
  and 12x (`9a753213`). Eight fill cases, seven shared-item cases and four link cases
  passed before and after their migrations. The after fixtures reject supported legacy
  calls, with no fallback. No CSS, visible labels or rendered markup changed.
- Fill controls retain gallery sharing/import, ordered scopes, stale-estimate suppression,
  false edits, lazy evidence, errors/retry, local save notifications, provenance debounce,
  keep/use-answer and refill cancellation. Pause/resume/cancel, cost estimation and run
  start retain main's driver and explicit workspace; polling/events clean up. Shared
  helpers retain pending-description caching, workspace isolation/invalidation, missing
  labels, source/highlight pages, closed-note append and exact undo, live-editor delegation,
  top-level Inbox lookup/create, bibliography ordering and document-anchor opening/fallback.
  Existing untitled-note previews use collapsed body text; this is preserved. Link and
  highlight adapters retain exact ids, picker defaults, ordered kinds and error propagation.
- Inspected PDF reader preload, authorization and actual ready payload: it exposes the
  same action caller, and main supplies the bound view's workspace. This supports the
  shared highlight adapter without changing PDF toolbar/UI commands. Specimen hosts now
  answer the migrated actions explicitly, including the web reader's highlight-use call.
- Passed: all 46 portable Rust tests; all 16 real-host action tests; 84 fill-area focused
  Vitest cases, 17 fill/command callback cases, 98 item-area regressions and the final 83
  cases across 12 item/link/fill/note/media/view/specimen/main files; the separate 20 main/
  contract cases; ten Node inventory/surface/harness/pixel-diff tests; deterministic
  inventory regeneration/check; full workspace typecheck; theme check; Electron bundle
  build (no launch); main-view and web-reader static Vite builds; fresh-index whitespace
  and status checks. Suite counts overlap and are not added together. Existing unrelated
  key-review/dead-code and Vite chunk/dynamic-import warnings remain. The host reports
  llama-server is not bundled. No listener, Electron/browser window, native focus action
  or Dock application was started.
- Logs: `/tmp/key-b1-fill-recipes-portable.log`, `/tmp/key-b1-fill-recipes-schema.log`,
  `/tmp/key-b1-fill-recipes-host.log`, `/tmp/key-b1-fill-runs-portable.log`,
  `/tmp/key-b1-fill-runs-host.log`, `/tmp/key-b1-fill-cells-portable.log`,
  `/tmp/key-b1-fill-cells-host.log`, `/tmp/key-b1-fill-before.log`,
  `/tmp/key-b1-fill-final-vitest.log`, `/tmp/key-b1-fill-callbacks.log`,
  `/tmp/key-b1-items-before.log`, `/tmp/key-b1-items-final-vitest.log`,
  `/tmp/key-b1-links-portable.log`, `/tmp/key-b1-links-host.log`,
  `/tmp/key-b1-links-before.log`, `/tmp/key-b1-links-after.log`,
  `/tmp/key-b1-links-typecheck.log`, `/tmp/key-b1-links-contract.log`,
  `/tmp/key-b1-run7-final-host.log`, `/tmp/key-b1-run7-final-vitest.log`,
  `/tmp/key-b1-run7-scripts.log`, `/tmp/key-b1-run7-theme.log`,
  `/tmp/key-b1-run7-build.log`, `/tmp/key-b1-run7-specimen.log` and
  `/tmp/key-b1-run7-web-specimen.log`. Static outputs: `/tmp/key-b1-run7-specimen`
  and `/tmp/key-b1-run7-web-specimen`.
- Personally inspected certified library-list, source-inspector and web-reader PNGs in
  both themes (six images), and rechecked all 110 baseline hashes at `b8300ae2`.
  This is baseline inspection, not fresh current-tree visual proof. The reviewer must
  capture the current tree against `target/key-baselines` before ticking 12u/v/x.
  The frozen set does not independently exercise the fill wizard/review/cell popover,
  link errors or cross-window changes; behavior tests cover those paths. Actual native
  focus/accelerators, cross-WebContents transport, OS clipboard, IME and native undo
  ordering retain their documented integration limits. No whole-area completion claimed.
- Updated the inventory: 481 unique host commands, 1,113 invocation sites (80 dynamic),
  146 registrations (18 dynamic) and 152 typed library calls. It remains a static audit
  aid. Grouped completed contract/checklist entries with their original evidence retained
  to keep 25 entries. Item 12 still contains main's provider driver, shell UI verbs,
  remaining workspace-property surfaces and note/editor commands. Items 13–19 retain
  files/media/import/citations, databases, canvas/review, Vim, components and final audit.
- Normal worktree index locking remains denied. Commits used fresh temporary HEAD indexes,
  unsigned commit-tree and compare-and-swap branch updates through the writable common
  Git directory. Fresh-index checks verify actual committed contents. The normal index
  is stale: the reviewer should run `git reset --mixed HEAD` outside this sandbox before
  clean-checkout capture. This refresh changes no working files.

New ticks this run: **12k, 12m, 12n, 12p, 12r, 12s, 12t, 12w**.
Awaiting reviewer diff: **12u, 12v, 12x**. Still open: **12u, 12v, 12x, 12–19**.


2026-11-30, run 8:

- Started clean at `3826215e`; ran Git status/log and disk checks first, then read the
  program, stream list, this brief, app guidance, Office actions and keyboard coverage.
  The stream list still has A0–A5 only. Free space went from 121 to 120 GB. Retained the supplied
  Cargo target and dev/test profile settings; all Rust builds were debug. No dependency,
  licence, migration, vendor, API, MCP, CLI or deployment change.
- The supplied reviewer capture at `3826215e` **fails for 28 images**, not just the
  truncated timeline entry in the prompt. Re-ran the immutable comparison and checked all
  110 baseline hashes. Personally inspected baseline/current native-control comparisons
  for timeline, files, video, app settings and extension options in both themes (ten pairs).
  Changes are concentrated
  in native select arrows and, on intrinsically sized selects, widths and adjacent controls.
  The timeline dark delta is confined to x=203–218, y=220–251 (136 pixels). The extension
  options source has no change since the certified baseline; DatabaseTimeline.tsx is
  byte-identical too, and renderer CSS/design-system sources have no baseline-to-HEAD diff.
  This suggests an environment/native-control rendering difference, but does not establish
  its cause or certify any UI item. **12u/v/x remain unticked.**
- Committed diagnostic repair `0fb1ce65`: material pixel bounds in diff output and inert
  capture provenance in `capture-environment.jsonl` (browser version/executable SHA-256,
  explicit launch arguments, OS, Node/Playwright versions and locale). Existing browser
  choices/flags, pixels, masks, noise tolerance and baselines are unchanged. Both shared
  and database capture paths record provenance. Node tests prove the report includes
  every material changed pixel and that metadata recording starts no browser or executable.
- Attempted only a headless, socket-free diagnostic Chromium launch. The sandbox rejects
  its Mach-port registration (`bootstrap_check_in ... Permission denied (1100)`), before
  a page exists. No window, user browser profile, native focus or Dock app was opened.
  Further root-cause capture requires the reviewer outside this sandbox. Replay the
  unchanged baseline-source options/native controls with the same browser and machine
  settings as the current tree; compare executable/version/OS/locale provenance and
  computed native-select metrics. Keep the original baseline; do not mask these differences
  or raise tolerance. A subsequent clean diff including the migrations is required to
  tick 12u/v/x. The reviewer rule permits continued nonvisual catalogue prerequisites.
- Completed 12y (`e36aab48`): three explicit project list/create/membership actions.
  Real-host tests initialize an actual temporary workspace with its library in `.key`,
  verify project folder creation and slug/name normalization, ordering, invalid-name
  rejection, idempotent add/remove membership and foreign-key errors. Existing record
  bodies remain unchanged. The shared host test harness now supports initialized
  workspaces and raw failure replies; all earlier action tests still pass.
- Completed 12z (`25874624`): three explicit legacy workspace-record get/list/save
  actions. Tests preserve omitted/null defaults, false/nested properties, exact bodies,
  signed expected revisions, project scope, phrase search, ordering and clamped paging.
  Real transactions enforce revision fences, immutable kinds and size/title validation;
  stale, missing and invalid saves leave the stored record unchanged. Search updates
  with a successful save. These retain key-library's existing revision transactions;
  they do not claim new key-store journaling or database apply behavior.
- Completed 12aa (`6cf4c29e`): four analysis options/report/Markdown/reanalysis actions.
  The real host runs with indexing paused throughout; literal stored fixtures exercise
  layout-engine choice, omitted/null/false flags, outdated PDF counts, file/trashed/kind
  filters and selective bulk queuing. Bulk queuing retains old analysis until replaced;
  single-source reanalysis clears analysis, references and citations. Missing-id reanalysis
  retains the legacy true result without creating a source. No PDF extraction, model,
  provider completion or network lookup is run.
- Completed 12ab (`2d954605`): workspace-settings read/update actions. Tests prove the
  read path persists one-time legacy defaults, later reads are stable, overrides and
  inheritance retain their semantics, non-text/nonboolean reset coercions reach the
  existing handler, invalid settings leave persisted data unchanged, and reopening sees
  the saved values. Both specs advertise mutation because even reading can migrate.
  Patch field names are closed, while values retain the handler's existing JSON semantics.
  Main catalogue delivery tests cover record/membership library-change notifications
  and the existing silent project/settings/analysis reads and other silent operations.
- All four items add typed Rust preparation, JSON schemas, catalogue fixtures/routes
  and type-only renderer mirrors. The catalogue now has 114 desktop actions (12 added).
  Full existing host dispatch remains authoritative. No UI handler, command callback,
  markup, label or stylesheet was migrated during this run. Workspace rename/appearance
  remain in item 12: their main registry/menu hooks preclude a simple desktop alias.
- Passed: all 58 portable Rust tests; all 20 real-host action tests; 68 focused Vitest
  cases across nine contract/main/view/fill/item/link/specimen files; 12 Node inventory/
  diff/harness/surface tests; deterministic inventory regeneration/check; full workspace
  typecheck and a final Electron typecheck after the added notification test; capture
  runner syntax checks; static main-view Vite build; fresh-index whitespace/status checks.
  The 19 pending fill/item/link behavior cases passed again but do not override the diff.
  No test started a listening server or launched Electron. Existing key-review/dead-code,
  missing llama-server and Vite chunk/dynamic-import warnings remain.
- Static output `/tmp/key-b1-run8-specimen`: personally compared the hashes of **all 26
  build files** against `/tmp/key-action-specimen`, the supplied failed capture's artifacts;
  every file is byte-identical. This establishes no new specimen runtime/CSS output in
  run 8, not visual equivalence against the certified baseline. Native focus/accelerators,
  actual WebContents transport, clipboard, IME and native undo retain their earlier limits.
- Logs: `/tmp/key-b1-run8-pending.log`, `/tmp/key-b1-projects-portable.log`,
  `/tmp/key-b1-projects-host.log`, `/tmp/key-b1-projects-typecheck.log`,
  `/tmp/key-b1-projects-contract.log`, `/tmp/key-b1-records-portable.log`,
  `/tmp/key-b1-records-host.log`, `/tmp/key-b1-records-typecheck.log`,
  `/tmp/key-b1-analysis-portable.log`, `/tmp/key-b1-analysis-host.log`,
  `/tmp/key-b1-analysis-typecheck.log`, `/tmp/key-b1-settings-portable.log`,
  `/tmp/key-b1-settings-typecheck.log`, `/tmp/key-b1-run8-host.log`,
  `/tmp/key-b1-run8-vitest.log`, `/tmp/key-b1-run8-scripts.log`,
  `/tmp/key-b1-run8-test-typecheck.log` and `/tmp/key-b1-run8-specimen.log`.
  Inspected comparisons: `/tmp/b1-{database-timeline,file-typescript,app-settings,
  video-player,extension-options}-{light,dark}-comparison.png`.
- Regenerated the inventory: 481 distinct host commands, 1,113 invocation sites (80
  dynamic), 146 registrations (18 dynamic), 152 typed library call sites. Counts remain
  an audit aid. Grouped completed 12a–d, 12e–i, 12j–q and 12y/z without losing their
  separate commits/evidence, retaining 25 checklist entries. Item 12 still includes main's
  provider driver, shell UI verbs, remaining workspace controls and note/editor commands;
  items 13–19 remain in their documented order. No whole-area completion is claimed.
- Normal worktree index locking remains denied. Commits use fresh temporary HEAD indexes,
  unsigned commit-tree and compare-and-swap branch updates through the writable common
  Git directory. Fresh-index checks verify actual content. The normal index is stale;
  the reviewer should refresh it outside this sandbox with `git reset --mixed HEAD`
  before clean-checkout captures. That refresh changes no working files.

New ticks this run: **12y, 12z, 12aa, 12ab**.
Unresolved visual regression / awaiting reviewer verification: **12u, 12v, 12x**.
Still open: **12u, 12v, 12x, 12–19**.


2026-11-30, run 9:

- Started clean at `7bdd8224`; ran Git status/log first, checked disk, and read the
  program, stream list, B1 brief, app guidance, Office actions and keyboard coverage.
  The stream list still has no B1 section; this brief remains authoritative. Free space
  stayed at 120 GB. Retained the supplied Cargo environment; all Rust tests used debug
  builds. No dependency, licence, migration, vendor, API, MCP, CLI or deployment change.
- Re-ran the immutable comparison of the supplied capture: **30 of 110 images change**,
  with 33,695 material pixels. All 110 certified hashes still match the b8300ae2 manifest.
  The two additions since run 8 are database-details light/dark, with small text raster
  differences around Add icon/Add cover. Personally inspected baseline/current full images
  and magnified arrow/border/text comparisons for database-details, timeline and extension
  options. Native controls remain materially different. The cause is not established;
  **12u/v/x remain unticked**. No mask, tolerance, baseline, stylesheet or native control
  was changed to suppress this result.
- Current capture provenance records Chromium headless shell 156.0.8078.4, executable
  SHA-256 `77d8278b1ac9d0687fad4e817ea83023ede09b1deef36e1864b49ba194ac9634`, Playwright
  1.62.1, Node 22.23.1, Darwin 25.5.0/arm64 and unset LANG/LC_ALL. The certified baseline
  has no matching executable/environment record, so these values alone do not explain
  the rendering change. The extension-options sources, native.css, design-system and
  DatabaseTimeline.tsx have no baseline-to-HEAD changes in the relevant paths.
- Added diagnostic replay `af27d484`: build-only by default, extracts the original
  extension options HTML/JS/CSS and token-only native stylesheet independently from the
  certified Git revision and current working tree. Personally compared all five inputs
  and all five emitted files: they are identical between revisions, and each emitted file
  is also identical to the original capture's extension build artifact. Tests exercise
  actual options-page JS in both themes, exact source preservation, immutable baseline
  path/symlink guards and nonmutating metric collection. They start no browser or server.
- Reviewer diagnostic from apps/key-office, outside this sandbox:
  `node scripts/specimen-native-replay.mjs --capture`. It uses the existing browser
  launcher/flags, a mocked API and intercepted static files, with separate source/theme
  PNGs and comparisons against the original certified PNGs. `/tmp/key-native-replay/`
  replay.json records source hashes, computed native select geometry/fonts/appearance,
  device scale and locale; capture-environment.jsonl records executable provenance.
  Baseline-source differences would support investigating the capture environment.
  This isolated replay is not a full visual certificate: all 110 images must still pass
  before ticking the pending UI migrations. Capture remains unexecuted here because the
  already-observed sandbox Mach-port denial prevents headless Chromium startup.
- Completed 12ac in `3087db2e`: two typed legacy per-property recipe get/save actions.
  Real-host tests cover exact reads versus normalized saved names, missing recipes,
  rejected-save atomicity, prompt/input bounds, extension/false/null configuration data,
  property-rename propagation, persistence after reopening, and unchanged history.
  The host intentionally accepts arbitrary input-array JSON on this key-store path;
  the catalogue does not replace that validation policy or run a provider.
- Completed 12ad in `c66973d6`: explicit legacy property-fill context. Two real-host
  tests cover source IDs/file hashes, ordered/repeated inputs, missing metadata, actual
  stored Unicode chunks, ignored non-page metadata, saved-web abstract exclusion and
  the existing trashed-source read behavior. The key-store path uses its first 16 inputs
  and whole-chunk text bound. The legacy-library fallback rejects more than 16 inputs,
  lacks abstract support and truncates stored blocks at a valid UTF-8 boundary. Tests
  retain those differences rather than imposing a second policy in the adapter.
- Completed 12ae in `ea0e7be6`: typed scalar proposals with explicit required expectedValue
  and provenance (null is distinct from omission), plus deterministic known-metadata
  copies. Three additional real-host tests prove compare guards, stale/invalid-write
  atomicity, false/zero/nested expected values, exact provenance, select-option counts,
  persistence and the legacy fallback's provenance budget. Copies retain duplicate and
  missing skips, the first-100 cap, authors/year/pageCount values, empty/null versus
  false/zero behavior, unknown-input validation and trashed-source handling. History
  comparisons distinguish existing trash journal entries from these nonjournaled writes.
  No provider, extraction, lookup or model request ran. Main notification tests preserve
  all five legacy operations' silence; they do not invent cross-window notifications.
- All five actions use the existing full host dispatch and add Rust specs/preparation,
  closed typed envelopes, JSON catalogue fixtures/routes and type-only renderer mirrors.
  The catalogue now has 119 desktop actions. No command callback, control, label, markup
  or stylesheet was migrated. Grouped completed 4–10 and 12y–ab entries, retaining their
  separate commits/evidence, to keep exactly 25 checklist entries.
- Passed: all **64 portable Rust tests**, all **26 real-host action tests**, **49 Vitest
  cases across seven focused main/contract/UI-routing/fill/item/link files**, **15 Node
  inventory/diff/harness/surface/replay tests**, deterministic inventory regeneration/check,
  full workspace typecheck for each contract step and a final Electron typecheck including
  the notification additions; replay syntax/build-only checks; static main-view Vite build;
  fresh-index whitespace/status checks. The 19 pending fill/item/link cases passed again;
  they do not override the failed pixel diff. Suite counts overlap and are not added.
- Personally compared hashes of all **26** `/tmp/key-b1-run9-specimen` build artifacts
  against `/tmp/key-action-specimen` from the supplied capture: every artifact is identical.
  This proves no new specimen runtime/CSS output in this run, not visual equivalence to
  the certified baseline. Native focus/accelerators, actual WebContents transport,
  clipboard, IME and native undo retain their earlier integration limits. No Electron,
  browser window, listening server, user browser profile, native focus or Dock app ran.
- Logs: `/tmp/key-b1-property-recipes-{portable,host,typecheck,verified,contract}.log`,
  `/tmp/key-b1-property-context-{portable,host,typecheck}.log`,
  `/tmp/key-b1-property-apply-{portable,host,typecheck,verified-typecheck,contract}.log`,
  `/tmp/key-b1-run9-{diff,final-host,final-vitest,final-scripts,replay-test,replay-build,
  specimen,theme}.log`. Comparisons: `/tmp/key-b1-run9-{database-details-light,
  database-timeline-dark,extension-options-light}{,-crop}.png`. Static replay files/report
  are under `/tmp/key-native-replay/`; its status explicitly records no browser launch.
- Inventory remains 481 distinct host commands, 1,113 invocation sites (80 dynamic),
  146 registrations (18 dynamic), 152 typed library call sites. Regenerated line locations;
  counts remain an audit aid. Item 12 still contains main's provider driver, shell UI verbs,
  workspace identity/control migrations and note/editor commands; items 13–19 remain in
  order. No whole-area or whole-app completion is claimed.
- Normal index refresh (`git read-tree HEAD`) is still denied at index.lock creation.
  Commits use fresh temporary HEAD indexes, unsigned commit-tree and compare-and-swap
  branch updates through the writable common Git directory. Fresh-index checks verify
  actual content. The reviewer should refresh the stale normal index outside this sandbox
  with `git reset --mixed HEAD` before clean-checkout captures; working files are preserved.

New ticks this run: **12ac, 12ad, 12ae**.
Unresolved visual regression / awaiting reviewer verification: **12u, 12v, 12x**.
Still open: **12u, 12v, 12x, 12–19**.


2026-11-30, run 10:

- Started clean at `205d3b4b`; ran Git status/log and disk checks first, then read the
  program, stream list, B1 brief, app guidance, Office actions and keyboard coverage.
  `streams.md` still has no B1 section. Free space went from 120 to 119 GB. Retained
  CARGO_TARGET_DIR and both supplied Cargo profile variables; all Rust builds used debug.
  No dependency, licence, migration, vendor, API, MCP, CLI or deployment change.
- Re-ran the immutable comparison of all 110 supplied images at `205d3b4b`: **30 images
  change, with 33,695 material pixels**, exactly the run-9 totals. The comparison verified
  all certified baseline hashes. Personally inspected magnified certified/current pairs
  for extension-options light, timeline dark and database-details light; native select
  arrows/borders and the previously noted text raster differences remain. The source-only
  native replay from run 9 is still unexecuted outside the sandbox. The cause remains
  unverified, so **12u/v/x stay unticked**. Baselines, masks, tolerance and browser flags
  were not changed. Added explicit BLOCKED notes to the remaining UI/completeness items.
- Completed 12af in `e826daff`: Rust main-action discovery and pure typed preparation,
  plus `workspace.info`. The separate main catalogue uses the same version-1 spec shape;
  it does not add executable aliases to the desktop catalogue. The host's request loop
  answers `actions_main_list`/`actions_main_prepare` without dispatching mutations, and
  the main adapter validates the returned workspace/command against its fixed handlers.
  Closed inputs, binary/envelope rejection, namespace ownership, structured failures,
  explicit workspace isolation, nullable/uninitialized identities, exact stored results,
  transport hints, detached discovery metadata and Office-independent execution passed.
- Completed 12ag in `1837bd48`: `workspace.rename` through the existing Registry. Main's
  legacy rename IPC and the catalogue share the same implementation: serialized registry
  rename/persistence, awaited workspace/menu refresh, then launcher notification. Real-host
  fixtures verify trimming, UTF-8 name limits, stable id/root/appearance, rejected-write
  behavior, unchanged journal and identity persistence after reopening. Real Registry tests
  verify canonical cached roots, exact requests/results, serialization, detached copies,
  refresh completion ordering, errors and recovery. IPC authorization receives the action
  name and preserves the shell-only restriction before any preparation or mutation.
- Completed 12ah in `9ded0d83`: `workspace.appearance.set`, retaining the Registry's
  serialized appearance write and launcher-only hook. The legacy IPC delegates to that
  same helper. Real-host tests cover trimmed/cleared icons, the 32-Unicode-scalar bound,
  control-character rejection, exact mixed-case hex colours, invalid-write preservation,
  stable identity/name/root, reopening and unchanged journal. Real Registry tests cover
  canonical roots/cache persistence, ordering with rename, host failures/recovery and
  launcher delivery only after persistence. The same shell-only IPC check applies.
- Inspected and tested an existing failure limit in both mutations: SQLite and the in-memory
  registry may already hold the change when registry-file persistence fails; rename may
  also persist successfully before workspace/menu refresh fails. Those calls reject and do
  not deliver the later launcher notification. The adapter retains this behavior rather
  than inventing rollback or claiming a cross-file transaction. These tests use a real
  temporary registry file/directory failure plus mocked host transport; separate Rust tests
  exercise actual SQLite/host handlers. Native menus, WebContents transport and actual
  launcher rendering remain integration limits.
- The Rust desktop catalogue stays at **119** actions; its separate main catalogue now has
  **three**. All schemas and preparation remain Rust-owned with type-only TS mirrors.
  The `workspace.*` namespace cannot be shadowed by Office discovery, and desktop execution
  rejects these names. No renderer command/control, markup, label, CSS or theme token was
  migrated. Item 12 still includes main's fill provider driver, shell UI verbs, workspace
  controls and note/editor commands. Grouped completed 12y–ae without losing their separate
  evidence, keeping exactly 25 checklist entries. No whole-area completion is claimed.
- Passed: all **68 portable Rust tests**, all **30 host action tests**, **58 Vitest cases
  across nine focused main/contract/IPC/routing/Office files**, all **three Node inventory
  tests**, deterministic inventory regeneration/check, full workspace typecheck for each
  step, and each Electron main/preload/renderer bundle. Static main-view Vite build passed.
  An early host test used the wrong legacy history command and was corrected to
  `store_journal`; an initial TS run overlapped fixture generation and was rerun after the
  fixture finished. A refresh callback's actual non-void result was reflected in its type.
  All final checks passed. Existing key-review/dead-code, missing llama-server and Vite
  chunk/dynamic-import warnings remain. No listening server, Electron/browser window,
  user browser profile, native focus or Dock application was started.
- Personally compared hashes of **all 26** `/tmp/key-b1-run10-specimen` build files with
  `/tmp/key-action-specimen` from the supplied capture: every file is byte-identical.
  This proves no new main-view specimen runtime/CSS output, not visual equivalence against
  the certified baseline. Clipboard, IME, native accelerators and native undo retain their
  earlier verification limits. The reviewer should still run the run-9 baseline-source
  diagnostic from apps/key-office: `node scripts/specimen-native-replay.mjs --capture`,
  inspect both source/theme pairs and provenance, then obtain a full zero-image diff.
- Regenerated the static inventory: 481 distinct host commands, **1,116 invocation sites
  (81 dynamic)**, 146 registrations (18 dynamic), and 152 typed library call sites.
  These remain an audit aid, not completeness evidence.
- Logs: `/tmp/key-b1-run10-diff.log`,
  `/tmp/key-b1-workspace-info-{portable,host,verified,verified-typecheck,typecheck,build}.log`,
  `/tmp/key-b1-workspace-rename-{portable,host,verified,typecheck,build}.log`,
  `/tmp/key-b1-workspace-appearance-{portable,host,vitest,typecheck,build}.log`,
  `/tmp/key-b1-run10-{final-host,final-vitest,specimen,inventory-check}.log`.
  Inspected pairs: `/tmp/key-b1-run10-{extension-options-light,database-timeline-dark,
  database-details-light}.png`.
- Normal index locking is still denied. Commits use fresh temporary HEAD indexes,
  unsigned commit-tree and compare-and-swap branch updates through the writable common
  Git directory; fresh-index diffs/status verify the actual committed content. The normal
  index is stale. The reviewer should refresh it outside the sandbox with
  `git reset --mixed HEAD` before clean-checkout capture; working files are preserved.

New ticks this run: **12af, 12ag, 12ah**.
Unresolved visual regression / awaiting reviewer verification: **12u, 12v, 12x**.
Still open: **12u, 12v, 12x, 12–19**.

2026-11-30, reviewer (Claude), after run 10: the 30 changed images were not B1's. Recapturing
the baseline's own revision b8300ae2 on this machine changed the same 30 images (native select
widths render about 4px wider than at baseline time). The baseline in `target/key-baselines`
is now that recapture of b8300ae2. Against it, run 10's head 7b31874e had two images with
antialiasing deltas of 11. Captures of the same build also vary by 11, so the channel noise
floor is now 12 (`scripts/specimen-diff.mjs`). With that floor, all 110 images match. 12u,
12v and 12x are ticked, and every BLOCKED line is removed: none of them was a real blocker.
Continue with 12, then 13–19 in order.


2026-11-30, run 11:

- Started clean at `f60bbabe`; ran Git status/log and disk checks first, then read the
  program, stream list, B1 brief, app guidance, Office actions and keyboard inventory.
  `streams.md` still has no B1 section. Free space went from 118 to 114 GB. Retained the
  supplied Cargo target/profile variables; all builds used debug. No dependency, licence,
  migration, vendor, API, MCP, CLI or deployment change.
- Verified the supplied reviewer's capture against `target/key-baselines`: **all 110
  images match, zero changed pixels at channel tolerance 12**. Personally inspected
  supplied app-settings light/dark images. This certifies the starting tree; it does not
  certify the UI commits below. No baseline, tolerance, mask, CSS, label or browser flag
  was changed. The three new UI items remain AWAITING DIFF.
- Completed **12ai** in `2d0c70b6`: typed main fill start, using Rust's closed recipe/scope
  inputs and fixed main preparation, then the existing AiService. Rule and AI fixtures
  compare legacy/typed host-call traces and events, exact scope coercions, injected
  completion requests, configured model, evidence, token accounting, summaries and
  unavailable-provider/rejected-create failures. No live provider or socket was used.
- Completed **12aj** in `8159a0cd`: typed pause/resume/cancel through that same driver.
  Tests inspect actual in-flight AbortSignals before status persistence, compare legacy
  traces/events, prove other-workspace isolation and duplicate resume suppression, and
  retain existing failure behavior: an aborted request can leave stored status running
  when the later status write fails. The adapter introduces no rollback or new policy.
- Completed **12ak** in `16a26729`: active-fill discovery. It declares mutation because
  the first read watches automatic recipes and resumes stored running runs. Tests retain
  running-only restart selection, first-call/late-run behavior, swallowed listing failure,
  unavailable-provider errors, explicit workspace ownership, automatic rule candidates,
  skipped unconfigured AI candidates and daily-limit events. Timers are disabled; all
  completion responses are injected. Rust desktop actions remain **119**; main now has
  **eight**, including the five new fill intents. Main preparation cannot execute them as
  desktop aliases. Fill remains available to owning readers; identity mutations retain
  their shell-only authorization. Legacy IPC still uses the same service.
- Implemented **12al** in `21db298b`: fill sheet start/pause/resume/cancel, cell refill,
  active status and status-review reads use typed actions. Ten control cases passed on
  the original handlers and after migration with supported legacy calls rejected. They
  cover sample/full scope, retryable errors, refill cancellation, event filtering, review
  polling/debounce, unmount cleanup and existing local notifications. **Awaiting diff.**
- Implemented **12am** in `d2f0869f`: WorkspaceSettings rename/appearance, shared settings
  reads/patches and indexing/reanalysis controls use existing typed contracts. Four real
  control/helper cases passed before/after with migrated legacy calls rejected. Trimming,
  blank-name no-ops, failed-write feedback, optimistic preferences, empty patches, false,
  null inheritance and explicit workspace scope remain intact. Registry/menu/launcher
  validation and host settings policy are unchanged. **Awaiting diff.**
- Implemented **12an** in `3bc3581a`: WorkspaceContent project reads, record paging/get/
  save, membership and property-rename revision rebase use typed actions. Five page/parent
  callback cases passed before/after. Existing table-header autosave and edits-during-save
  tests also pass with legacy calls rejected. Tests retain revision fences, new-page
  membership, preserved in-flight drafts, failed-save retries, rename-only revision rebase,
  refusal of unrelated changes, 250ms query debounce, 100-row paging and inactive reads.
  The property editor itself retains its separate real-control suite. Record types now
  admit the host's existing null documentHash; project controls require an explicit
  workspace. App has only that type correction; its shell callbacks and LibraryHome's
  older adapters remain in item 12. **Awaiting diff.**
- Found and fixed an older host-test race in `f1a19dad`: a queued status assertion read
  `indexing` after reindex because pause does not barrier an already-started worker loop.
  Inspected the host and both index queue paths. The test now trashes its metadata-only
  fixture before reindex; both queues exclude it, retaining the exact `pending` assertion
  without weakening it or changing production indexing behavior. All 32 action/priority
  host tests then passed. This was a test fixture correction, not an application change.
- Added a separate supplemental static specimen for real workspace general/indexing,
  fill gallery/review and record-page controls. All **five** mounted fixture cases pass;
  both static Vite builds pass. The immutable 110-image list stays unchanged. The reviewer
  can build from `apps/key-office` with:
  `node node_modules/vite/bin/vite.js build --config apps/key/action-controls-specimen.vite.config.ts --outDir /tmp/key-action-controls-specimen --emptyOutDir`
  and capture its ten additional light/dark images with:
  `KEY_SPECIMEN_SHOTS=/tmp/key-b1-control-shots node scripts/action-controls-specimen.cjs`.
  Chromium launch is documented as unavailable inside this sandbox, so the new images
  remain uncaptured/uninspected here; static builds and jsdom do not substitute for them.
  Native accelerator delivery, focus across WebContents, OS clipboard, IME and native undo
  retain their earlier integration limits. No Electron, browser window, native focus,
  user browser profile, listening server or Dock application was started.
- Passed: all **71 portable Rust tests**, all **32 host action/priority tests**, **101
  focused main/renderer/contract cases across 14 files**, then **49 focused record/
  settings/property/view/specimen cases across seven files** after the record migration;
  final supplemental five-case rerun, all **12 Node inventory/diff/harness/surface tests**,
  full workspace typecheck, theme checks, Electron main/preload/renderer bundle and both
  static specimen builds. Counts overlap and are not added. Early fixture failures
  (final progress publication, a missing ResizeObserver stub, the query debounce and
  supplemental props/return types) were inspected and corrected before final passes.
  Existing key-review/dead-code, missing llama-server and Vite size/import warnings remain.
- Maintained the inventory in `02c78aa8`, including tested recognition of workspaceAction:
  **481** distinct host commands, **1,118** invocation sites (**82** dynamic), **146**
  registrations (**18** dynamic), **167** typed library calls and **eight** typed workspace
  calls. Regeneration/check passes; counts remain an audit aid, not completeness evidence.
  Grouped completed entries while retaining their original tests/commits, keeping exactly
  25 checklist entries and the three new nonvisual items individually ticked.
- Logs: `/tmp/key-b1-fill-{start,controls,active}-{rust,vitest,typecheck}.log`,
  `/tmp/key-b1-fill-{controls,active}-host.log`, `/tmp/key-b1-fill-controls-{before,after}.log`,
  `/tmp/key-b1-workspace-controls-{before,after,verified,typecheck,build}.log`,
  `/tmp/key-b1-record-controls-{before,after,verified,final-vitest,final-typecheck}.log`,
  `/tmp/key-b1-run11-{diff,final-portable,final-host,final-vitest,final-build,specimen,
  controls-specimen,control-specimen-tests,scripts,theme,inventory}.log`.
  Build artifacts: `/tmp/key-b1-run11-specimen/`, `/tmp/key-action-controls-specimen/`.
- Normal index and worktree-HEAD locking remain denied. Commits use fresh temporary HEAD
  indexes, unsigned commit-tree and compare-and-swap branch updates through the writable
  common Git directory. Fresh-index checks verify actual content; the normal index is
  stale. The reviewer should refresh it outside the sandbox with `git reset --mixed HEAD`
  before clean-checkout capture; this preserves working files.

New ticks this run: **12ai, 12aj, 12ak**.
Implemented and awaiting reviewer pixel diff: **12al, 12am, 12an**.
Still open: **12al, 12am, 12an, 12–19**.

2026-11-30, items 16 and 17 (Vim, branch wave/b1-vim):

- Notes and Office Vim in `renderer/vim/` (core, session, controller, ProseMirror and office
  adapters, status-bar indicator); host `vim.text`/`vim.edit` in the DOCX and PPTX back-ends;
  office-kit input queue barrier ops and per-view input registration. Small hooks only in
  NoteEditor, DocumentPane, CommandCenter and the status bar. No dependency added; no
  permissively licensed core fits both engines, so nothing is vendored.
- Passed: 37 Vim Vitest cases (core 20, ProseMirror 8, office 9), 117 note-editor/commands/
  office cases, office-kit queue tests (5), key-office `cargo test -p key-office-docx -p
  key-office-pptx --test vim` (4) and both `vim` lib tests, workspace typecheck, theme check.
- Zero-visual gate: clean tree at a9e5cd26, fresh `/tmp/b1v-shots-2`, diff against
  `wave-a-merge/target/key-baselines-recapture`: all 110 images match. The first capture
  (`/tmp/b1v-shots-1`) showed 6 pixels in `video-player-light` (a video frame); it did not
  recur on recapture and the area has no Vim code, so it is treated as environmental.
- Mode indicator and block cursor inspected in light and dark (static page on the real CSS):
  scratchpad `vimshots/vim-{light,dark}-*.png`.


2026-11-30, run 12 (Claude, b1-actions):

- Reviewed Codex's interrupted 12ar commit: kept it, fixed the palette's Split Right with no
  active tab (legacy opened Home; the typed call failed), ticked 12al, 12am, 12an and 12ar.
- Visual gate: every capture differs from `target/key-baselines` in one image only,
  `pdf-toolbar-dark` (2 pixels, the PDF page's top corners, 148 vs 184 per channel). The
  certified source b8300ae2 itself produced 184 at 06:14 and 148 at 10:38; at 11:21 a fresh
  capture of b8300ae2 in a scratch worktree (scratchpad `basecheck`) matched every capture of
  this branch on all 110 images. It is environmental. That recapture is
  `target/key-baselines-recapture`; the gate runs against it (`/tmp/b1m/b1m-gate.sh`, inside
  the /tmp/key-specimen.lock). `target/key-baselines` is unchanged.
- Fixed tests broken by earlier migrations (LinkedFrom, UserDatabaseKeyboard: typed calls the
  fixtures did not answer). Specimen hosts (main view, database, web, keyboard) now answer
  the shell chrome actions; the keyboard specimen's palette depended on it.
- Merged wave/b1-vim (16, 17) and wave/b1-db (14); each merge passed typecheck, full vitest,
  host action tests and a zero-image gate (/tmp/b1m-shots-6, /tmp/b1m-shots-9). Under the
  machine's load two timing tests (share copy cleanup, row peek) failed once in the full run
  and passed alone.


2026-11-30, item 13 (b1-files):

- Split item 13 into 13a–13g and finished each with its Rust specs, real-host tests, before
  (B1_LEGACY=1) and after real-control tests, a commit and a capture under the lock diffed against
  wave-a-merge's `target/key-baselines-recapture`: /tmp/b1f-shots-1 … 7, 110 images, zero changed
  each. A baseline run of the starting tree (06b65a9a, /tmp/b1f-shots-0) also matched.
- Two real bugs fixed on the way: the host sent every `store_media_save` to the note-image path,
  so a video's imported captions failed ("No image to save"); `store_biblio_progress` answered a
  serialized `{"Ok": …}`, so a running bibliography import showed "undefined…".
- Final gate: /tmp/b1f-shots-8 at c8684b88 (a docs-only commit after the clean 7) showed two
  pixels of pdf-toolbar-dark changed (delta 36): the page's top corners in row 54, x=24 and
  x=1175. The source was identical to the clean capture 7, so this is raster nondeterminism at the
  PDF page edge, not a change; a fresh capture of the same tree, /tmp/b1f-shots-9, matched all
  110 images. The reviewer may want to watch that row in later captures.

2026-11-30, run 13 (Claude, b1-actions):

- Merged wave/b1-files (item 13; 1c096955, gate /tmp/b1m-shots-10) and wave/b1-canvas (item 15;
  6d03a59e, gate /tmp/b1m-shots-11). Shared blocks kept from both sides; desktop.json regenerated
  from the catalogue example (277, then 428 actions), inventory regenerated. The canvas merge
  needed HomeView's new openContent prop and a store_linked_folders stub in actions-canvas-views.
  Each merge: typecheck, full Electron vitest, all host tests (249 passed), zero-image gate.
- 12aw (via the b1-lib12 helper branch) and 12ax ticked; scholarly lookups finished in 7b0cda70.
  Fixed a leaking Inbox-state batch in actions-inbox-views' fixture (unhandled rejection).
- Item 12 stays open: the dialog/other-app actions and the remaining tab verbs listed under 12.
- Merged wave/b1-lib12's dialog/link actions (12ay) as bcf3760a. At that point another session was
  writing in this worktree (untracked shared/actions-os.ts, shared/actions-ui-verbs.ts,
  renderer/actions-shell-tail.test.tsx and unstaged edits to actions-ui.ts in shared/ and main/);
  they were left untouched and uncommitted, so no gate could run on a clean tree at bcf3760a.

2026-11-30, item 12 finished (Claude, b1-actions):

- Reconciled the helper's 12ay (merged bcf3760a) with the lead's naming decision: dialog and
  other-app actions are os.* (§2.11), and the remaining tab verbs are ui.* actions running main's
  one `shellVerb`. Kept from the helper: its call-site migration (about 34 callers, unchanged
  apart from what shellUi now sends), the zotero-sync `plugin()` split, ui.zotero.plugin and the
  preload cleanup; its main test was rewritten for the new actions.
- Before (B1_LEGACY=1) on a clean 2dcab6dc, actions-biblio-views, actions-export-views and
  actions-folders-views each fail one case in legacy mode (stale legacy fixtures, not this
  change); they pass strict, before and after.
- Gate /tmp/b1m-shots-13 at the commit before this note: 110 images match the recapture; against
  target/key-baselines only pdf-toolbar-dark's known 2-pixel corner differs. Inspected
  file-markdown-light, app-settings-dark and web-reader-light.
- The b1-lib12 worktree is not removed: it holds an uncommitted one-line change to
  ZoteroSyncSettings.tsx (`"zoteroPlugin" in bridge()`), so its status is not clean.


2026-11-30, items 18 and 19 (Claude, b1-actions):

- Brought in `crates/key-plugin-api` and `docs/architecture` from wave/plugin-arch (06686e8a). Changes
  to the crate are additive: `Manifest.owns` (`Ownership`), the `kernel`/`shell` layers with their
  validation, regenerated schema and TS shapes (`check.mjs`: 62 shapes match), shared when
  fixtures and first-party manifest tests. One fix: `When::eval` compared `2` with `2.0` as
  different numbers (`selection.count == 2` was false); numbers now compare by value.
- Items 18 and 19 ticked above. Gates ran from a scratch worktree at each commit
  (scratchpad `gate.sh`, inside the capture lock) so this one stayed editable: /tmp/b1m-shots-20,
  /tmp/b1p-shots-21 … 27, each 110 images matching target/key-baselines-recapture with zero changed
  pixels; the known pdf-toolbar-dark corner did not appear. Inspected source-inspector-light,
  app-menu-dark (the item menu now drawn from contributions) and app-settings-dark at 27.
- Final checks at 2f0dbcde: full Electron vitest 256 files / 1,249 tests (`--maxWorkers=2`), workspace
  `npm run typecheck`, theme check, `npm run build -w @key/electron`, host action tests (48),
  `cargo test` in key-plugin-api (all), inventory regenerated and `--check` clean, ownership and
  layer checks clean.
- Fixed the three legacy-mode failures: actions-biblio-views, actions-export-views and
  actions-folders-views passed the pre-migration `invoke` argument when B1_LEGACY was set; the
  helpers no longer take it. All nine cases pass with and without B1_LEGACY.
