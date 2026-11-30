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

## Now (2026-11-30, evening)

| Item | Status | Where |
|---|---|---|
| K3 scheduler and activity monitor (see below) | active | `wave/k3-sched` |
| Plugin architecture, the whole implementation (see `kernel.md`): kernel, shell, every area rebuilt as a plugin package, runtimes, themes, data, scheduler, extension contributions | active | `wave/k*` |
| CLI and MCP bugs from the live test (MCP tool names `.`→`_`, MCP default workspace, hybrid search for unembedded sources, `key open` not found, null result line) | done | merged from `wave/b3-fixes` |
| Agent UI and UX polish | done | merged from `wave/agent-ux` |
| Push main to origin (everything since af2b1831; held until the user tested) | open | main |

## K1 kernel authority (wave/k1-kernel)

Done: `crates/key-kernel` and `key-kernel-host` (docs/architecture/kernel-api.md): lifecycle over the first-party manifests with dependency order and Cordis-style unwinding; the action register as the one authority (owners, routes, facts, aliases with parameter mapping, destructive and confirmation policy, sealed seams); callers stamped by main (`ui`, `main`, `api`, `cli`, `agent`, `plugin`); grants for workspaces, action patterns, read-only, `os` services, `openExternalUrl`, file folders and Office documents; the append-only audit log; the seam registry; `kernel.secrets` (AES-GCM, key in the Keychain or a local file, migrated from main's store); `os.file.open/reveal/openWith/apps` through NSWorkspace; supervision (fail closed with a notice, restart with backoff, agent callers and action facts replayed). Main's `actions.ts`, the IPC, B2's dispatcher, MCP, the CLI and agent sessions are thin clients; `grantRefusal`, `needsConfirmation`, `workspaceAllowed`, `sessionGrant`, `confinePath` and the alias parameter mapping are gone from TypeScript.

| Item | Status |
|---|---|
| API client grants are still stored by B2's credential store in main and attached to each call; move the store into `kernel.permissions` (K9) | open (K9) |
| Share sheet, notifications, open and save panels, drag-out and mail: the kernel decides and audits them as actions, but they are still drawn by main's existing code (`share.ts`, `app-notices.ts`, `dialog.show*`, `startDrag`). `os.mail.compose` (`NSSharingService`) and `os.notification.post` (`UNUserNotificationCenter`) need an app bundle identity and a run loop in the kernel host; not built | open |
| `os.services` (Services menu) not built | open |
| Per-workspace data grants for plugins (Q13): plugin callers see every workspace | open (K7/K9) |
| `action.run` interceptors are listed by the kernel (`actions.owner` → `interceptors`) but not called yet; hooks dispatch is K6 | open (K6) |
| Settings › Plugins: main answers `key:kernel-status`, `key:kernel-plugins`, `key:kernel-plugin-set`; the preload bridge and the page are K4's. Main's app plugins start and stop with `plugin.stateChanged` | open (K4) |
| The renderer's catalogue (`key:actions`) still lists a disabled plugin's actions (calls are refused); filter discovery through `actions.visible` for the UI too | open |
| Plugin runtime executor: `KernelGate.useRuntime` takes K5's worker pool; WASM (K8) next | open (K5, K8) |
| The Keychain path of `kernel.secrets` is untested headless (tests use the local backend); verify a signed build asks at most once, after the migration from Electron's safeStorage | verify |
| The packaged app ships `key-kernel-host` and `plugins/*.json` (package.json extraResources); a `dist:mac` run has not been done | verify |

## K3 scheduler and activity (wave/k3-sched)

Done: `crates/key-scheduler` (ledger, shares, preemption, idle borrowing on the Mac's HID idle, power, thermal and memory signals, on-demand activation, idle unload, resident grants, scheduled jobs, budgets, limits); `scheduler.*` actions (kernel-owned); host commands, feed polls, metadata lookups, fill tokens, database residency and the indexer hold on the ledger; Settings › Plugin activity.

| Item | Status |
|---|---|
| One app-wide ledger: `key-kernel-host` now holds it (registered on enable, unregistered on disable, `invoke` per approved call, idle unload by tick, served as `scheduler.activity.list`). The workspace hosts still keep their own ledgers for in-process permits and CPU metering, and main's monitor (`scheduler-activity.ts`, `PluginActivity.tsx`) still merges the hosts'. Left: hosts report usage to the kernel's ledger and take permits from it (cross-process), then the monitor reads only the kernel | active (K1 part done, wave/k1-kernel) |
| K1 adapter: the registry calls `register`/`unregister` and `invoke(action)`; `kernel.activity.list` is an alias of `scheduler.activity.list` | done (wave/k1-kernel) |
| Indexing CPU is not metered (key-index threads); idle borrowing does not yet widen key-index's own concurrency (pause and pressure hold it) | open |
| Main's PDF and document viewer residency is not reported to the ledger (databases are) | open |
| Network bytes are not booked (needs the `net` service, K1); tokens only for fill runs, not the AI assistant or agent | open |
| Per-instance memory and the unload and job callbacks act only for sandboxed runtimes (K5, K8); compiled-in plugins are measured | open (K5, K8) |
| Feed polling keeps its own tick, gated by the ledger; it becomes a declared scheduled job when feeds is a package. Jobs' `when` conditions are not evaluated (K6) | open |
| Uninstall in the monitor is disabled for built-in plugins and not wired for installed ones (K7). The page sits in Key Settings as "Plugin activity"; K4 nests it under Settings › Plugins. A resident grant uses the default budget (no budget editor yet) | open (K4, K7) |

## Verify with the user (signed in, real Chrome or real app)

| Item | Status |
|---|---|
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

- Agent: model lists are defaults plus typed or used names (a real list needs a runtime command in the fork). Provider slash commands are not forwarded (only Key's /new /retry /stop /window). Edit-and-resend can't rewind the provider conversation. Per-file revert is impossible after the provider writes (Copy patch instead). "Allow for thread" on a Key action allows that action for the rest of the thread.

- key-index: `a_pdf_without_a_doi_is_looked_up_by_its_title_only_when_its_metadata_is_thin` and `older_pdfs_are_identified_in_the_background_once_and_looked_up_last` fail on `enrichStatus` (already failing on main 336c703d).
- Re-run the CLI live test after the fixes: the null-result line on a real terminal, and Claude Code with Key tools through MCP.

- `key bib export` for read-only clients falls back to the copy action (bibtex, biblatex, ris and csl-json only).
- `key add` with an ISBN probably fails the lookup; the ids it reports for URLs and files come from guessed result shapes.
- Library data: duplicate sources (for example Sato & Takasaki 2019 three times); malformed issue fields ("Volume 6, 2014"). A dedupe and cleanup pass, in-app.
- Search filter syntax in the extension's Cite (plain text only).
- The floating pill's settings are not mirrored in Key's Library access settings.
- Title-only search results (links, records) show type icons, not favicons.
- The favicon store is never swept (icons are small).
- Database: "add all that match" into a single relation cell is not built. Undo of cell links and mirrored two-way writes is untested separately.
- The db-ux link picker's tab row clips its last tab at 1280px.
- Vim: `cw` plus typing is two undo steps; `j`/`k` move by paragraph; Office reaches at most 5,000 paragraphs either side; no block caret in Office.
- Review screening: AI suggestions and full-text bytes still on legacy calls (they need main-side actions).
- The PDF and web reader tooltips hard-code shortcuts (⇧⌘ order differs from the formatter).
- Save card: no columns for news section, software/dataset version or chapter editors (needs store fields).
- The Springer book page yields "SpringerLink" as its container.
- The extension's "Add" for a missing citation opens Cite with the key rather than importing from the document's `.bib`. A bot-check page can't save from the DOI in the URL.
- 12 GPUI-era crates sit outside ownership coverage (to retire with Q3).
- `tree_performance_50000_rows` RSS budget is tight under parallel load (passes alone).
- B1's recaptured visual baseline (`target/key-baselines-recapture`) was deleted with the wave-a-merge worktree. Recapture at a known commit before the next zero-pixel gate.
- The T3 Code upstream clone was deleted with the c-key-agent worktree. Reclone from github.com/JonasWeinert/key-agent when the fork needs updating.
- `host.test.ts` (agent) needs `key-agent-host` built first; the test should build or skip clearly.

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
- The host prelude's declarations are stamped by main for the kernel's lifecycle without a
  per-call kernel decision (the prelude is synchronous); calls after start go through `runAs`.
- K4: the uninstall sheet (Keep / Export, then delete / Delete) in Settings › Plugins, a plugin
  field column type in the library table (`plugin.data.columns`, `plugin.data.columnValues`,
  sort `plugin:<key>`) and an inspector section for queryable fields (writes with `undoable`).
- B1 databases: a plugin-field column type in `databases/column_types.rs` (database views run on
  snapshots, not on the library filter SQL).
- Search: free-text search does not read plugin fields (only the field syntax `replication:failed`
  does); adding text fields to `sources_fts` needs a declared `searchable` flag.
- Sync: Key has no sync engine yet; scopes `item` and `plugin` are what it must carry, `cache` never.
- Library backup: there is no library backup feature; the `key.pluginData` bundle
  (`plugin.data.export`) is the format it should include.
- Item kinds other than sources (notes, canvases, files, database rows) lose their plugin data
  through `plugin.data.sweep`, not at deletion.

## Structural UI (after B1 item 18)

The 11 TSX items in `docs/design/ui-audit.md`:
- adopt the List, ListRow, SectionHeader, Toolbar and FieldRow primitives;
- the palette's "Nothing matches" appearing under the full list;
- the inspector notes preview's heading running into the body;
- Settings' initial focus;
- Tags chip and date column alignment;
- add sheet drop-zone sizing;
- split `canvas.css`;
- new specimens for the uncovered surfaces.

Plus:
- a sidebar contribution point;
- Home, the library list and record pages built through contribution points, not inline in WorkspaceContent;
- a style check run across all files, not only changed ones (730 violations, 469 of them in database files before db-ux).

## Decisions on record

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

## Parked

- The plugin directory: public submissions, review and signing (manifest fields are designed for it).
- Fonts beyond local and bundled files; remote assets in themes (never).
- GitHub fork stripping of upstream apps (keep the full upstream; vendor only audited files).
- Zotero two-way sync plugin, EndNote, .bib and the reference-manager plan (memory `reference-manager-sync-plan`).
- Citation portability plan (memory `citation-portability-plan`).
- Phone passkey (memory `phone-passkey-set-aside`).
