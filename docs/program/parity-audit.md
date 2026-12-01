# Parity audit: af2b1831 (end of Wave A) → main 91c82082

Read-only audit of everything that existed at af2b1831 against main at 91c82082 (602 commits,
2,428 files changed). The question for every item: does it still exist, or is it replaced by a
typed action, alias or contribution with the same capability?

**Status: every finding below is fixed on wave/parity-fixes (commits noted under each).**

**Result: (a) Lost: 0. (b) Changed behaviour, not approved: 3, all already open in the
tracker, plus 1 test-tooling note. (c) Moved and fine: everything else. (d) Deleted tests
without equivalents: 0 whole files; 2 single cases and 1 group of runtime guarantees are
covered only partly.**

## How it was checked

Each check is a mechanical diff of the two trees (a detached worktree of af2b1831 against
main), and every difference was resolved by hand to its current location.

| Surface | Method | Old | Missing at main |
|---|---|---|---|
| Host commands (`store_*`, `library_*`, `review_*`, `feeds_*`, `db_*`, `fill_*`, `inbox_*`, `workspace_*`, `web_*`, `file_*`, `native_*` and the rest) | every `"name" =>` dispatch arm in `crates/key-desktop-host/src`, against the dispatch arms in `crates/` and `plugins/` | 566 | 0 (5 `feeds_*` names answer as aliases of `inbox_*`, `crates/key-desktop-host/src/inbox_commands.rs`) |
| Host special cases (`command == "…"`) | same | 14 | 0 (`review_fulltext_bytes` is now the main action `library.review.fulltextBytes`) |
| Commands main handled itself (`command === "…"` in main) | every name, against all strings in the TS and Rust sources | 47 | 0 |
| Commands the renderer called | every raw call at af2b1831, against raw calls and the typed actions the renderer uses now (mapped through the `action!`/`spec(…)` tables and the plugins' alias tables) | 521 | 0 (the last unmapped names are aliases or main-side lists; see (c)) |
| Main's change notices after commands (`library-changed`, `property-definitions-changed`, `links-changed`, `annotations-changed`, `note-changed`, `review-changed`, `source-metadata-changed`) | old lists in main's `index.ts` against `crates/key-kernel/src/facts.rs` | 8 lists | 0: the lists are copied entry for entry |
| Renderer event channels (`bridge().on`, `emit`, `emitTo`, `send`) | all channel names | all | 0 |
| IPC handlers (`ipcMain.handle/on`) | all channel names | 75 | 6, all replaced by `shellUi.*` typed UI actions (see (c)) |
| Preload API | method names in `src/preload` | 91 | 6, the same six |
| Tab verbs (`case "…"` in main) | all names | 110 | 0 |
| Visible labels (`label`, `title`, `aria-label`, `name`, `placeholder`) | all literal values, against the app and `plugins/*` | 2,261 | 11: shortcut hints now derived from the keymap, test-only strings, one tooltip (see (c)) |
| All capitalised UI strings and JSX text | all literal strings | 5,196 | 6: error texts moved into the kernel, one sheet replaced (see (c)) |
| Palette commands | old palette list against the shell's rows and `contributePalette` rows | 17 | 0 |
| Keyboard shortcuts | `commands/catalog.ts` and hard-coded shortcut strings | 13 commands | 0: catalog unchanged; hard-coded hints now come from the keymap |
| Settings pages and settings | page ids and labels; `app-settings.ts`, `workspace_settings.rs`, settings types | 19 pages | 0 pages; settings schemas unchanged |
| Status-bar items | old StatusBar props and items against `contributeStatusItem` | 6 | 0 |
| Sidebar rows | old rows against `contributeSidebarItem` | all | 0 |
| Rust tests | `#[test]` function names in the app crates, against `crates/` and `plugins/` | 889 | 1, renamed (see (d)) |
| JS tests | `it`/`test` names in `apps/key-office` against `apps/key-office` and `plugins/` | 1,164 | 19, all accounted for in (d) |

## (a) Lost: missing with no replacement

None found. Every host command, IPC channel, preload method, tab verb, event channel, menu
item, palette command, shortcut, settings page, status item, sidebar row and sheet that
existed at af2b1831 is on main, either where it was or behind a typed action, alias or
contribution with the same capability.

## (b) Changed behaviour, not approved

All three come from the area moves. They act only while a plugin is turned off, which was
not possible at af2b1831. Each is already listed as open in `docs/program/tracker.md`, but
none is on the lead's approved list, so they are flagged here.

1. **Citation keys are refused while BibTeX files (`org.key.bibtex`) is off.**
   - Evidence: `library.citationKey.*` and `citation-keys.tsx` are owned by
     `org.key.bibtex`, and the kernel refuses a plugin's actions while it is off
     (tracker line 257).
   - Removed by: 9a9de16d ("Move Zotero, EndNote and .bib sync into plugin packages…") and
     aeddb0b7.
   - The lead decided that citation keys belong to the core `org.key.citations`.
   - Fix: move `library.citationKey.*` and `citation-keys.tsx` to `org.key.citations`, and
     add a test that citation keys work with `org.key.bibtex` off.
   - **Fixed** in 87987dd4 (test fix 9ae9d2dc): `library.citationKey.*`, `citation-keys.tsx` and
     `key-biblio` are owned by `org.key.citations`; the source page's key row is the seam
     `org.key.citations.keys` and the key pattern a section of Citations & export. Tests:
     `citation_keys_are_the_core_citations_plugins_and_work_while_bibtex_is_off` (kernel, every
     `library.citationKey.*` action) and `citation_key_actions_work_while_bibtex_is_off` (host).
2. **The auto-export rows and BiblioSheets' "keep exported" option stay visible while
   BibTeX files is off, and their actions are then refused** (tracker line 259).
   - Before, they always worked.
   - Removed by: 9a9de16d.
   - Fix: hide them through `useSeam`/`when` on `org.key.bibtex` (as the Add sheet's tiles
     do), or move automatic export to `org.key.citations` together with item 1.
   - **Fixed** in 87987dd4: the Auto-export section, the failing-export status item and the
     export sheet's "Keep exported…" (seam `org.key.bibtex.autoExport`) are BibTeX files' own
     (`plugins/org.key.bibtex/ui/auto-export.tsx`) and leave and return with it; tested in
     `plugins/org.key.bibtex/tests/disable.test.tsx`. Every other plugin that can be turned off
     (feeds, canvas, review, fill, literature, zotero, endnote, api, cli, agent) was audited: their
     UI outside their packages already comes through contributions or seams and hides with them.
3. **Canvas tabs are not restored while canvas is off.**
   - Evidence: main's tab restore still asks the raw `store_canvas`, which is refused while
     the plugin is off, so the tab is dropped (tracker line 209).
   - The lead decided that such tabs restore as a "turned off" placeholder.
   - Removed by: 85d78948 and 49dc6877 (canvas moves).
   - Fix: restore through `library.canvas.get` with the other kinds, and draw the
     placeholder for a plugin that is off.
   - **Fixed** in 5a6bd599: restore asks each kind's typed read (`main/saved-tabs.ts`) and keeps
     a tab whose read is refused with `plugin_disabled`; any turned-off plugin's tab draws
     "<Plugin> is turned off" with "Turn on <Plugin>" (`kernel.plugins.setEnabled`) and its content
     returns when it is on (`PluginOffView`, `contributions/views.tsx`). Tests: `saved-tabs.test.ts`
     and `plugin-off-view.test.tsx` (canvas, systematic review, literature databases); specimen
     `canvas-off` (5f96ff48).

Test-tooling note (not user-facing):

- `KEY_FILL_AUTO_MS` (used by `scripts/smoke-agent-fill.cjs`), `KEY_FEEDS_TICK_MS` and
  `KEY_FEEDS_START_DELAY_MS` no longer shorten the timers. Fill's automatic recipes and the
  feeds poll are now scheduler jobs (`fill.driver.auto` every 45 s, `feeds.poll` every
  60 s).
- The cadence is unchanged. The feeds part follows from the approved "first poll waits for
  the scheduler".
- The fill smoke now waits up to 45 s per automatic run.
- Fix, if wanted: a test-only cadence override on the scheduler ledger.
- **Fixed** in e21a7ed3: `KEY_SCHEDULER_TEST_CADENCE_MS`, taken by the kernel only in test mode
  (`KEY_KERNEL_OS=fake`) and by main's due-jobs poll only with `KEY_TEST_MODE=1`: every job falls
  due at most that often and runs without the grace. `smoke-agent-fill.cjs` (1.5 s) and
  `smoke-inbox.cjs` (1 s) use it.

## (c) Moved and fine

- **GPUI experiment** (approved), retired in 1f055dc2. This covers:
  - `experiments/gpui-pdf-reader` and `vendor/gpui-0.2.2-display-fix`;
  - the GPUI-only crates `key-editor-core`, `key-ui-core`, `key-workspace-core`, the old
    extension API and host (`key-extension-api`, `key-extension-host`,
    `key-pdf-extension-api`) and `key-sidecar-store`'s extension storage;
  - the extensions `extensions/key-pdf-toc` and `extensions/reference-*`;
  - the compatibility vendors (`cbindgen`, `dwrote`, `option-ext`);
  - the GPUI bundle scripts (`package-macos-app.sh`, `verify-macos-app.sh`,
    `test-macos-bundle.sh`, `generate-bundle-notices.py`, `packaging/macos/Info.plist`,
    which named `gpui-pdf-reader`);
  - the 18 `tests/e2e/macos_*.sh` scripts that drove `gpui-pdf-reader`.

  None of these was used by the Electron app or `key-desktop-host`. The PDF outline lives in
  `PdfReader`/`PdfRail`. `key-extension-wasm` survives, smaller, as the engine of
  `key-plugin-host`.
- **Area moves into `plugins/*`.** These are renames at 50–99% similarity, with UI, main
  halves, crates and tests moved together:
  - feeds (8da2406c);
  - the Inbox, to the library (6e57e3ca; `key-store/src/feeds.rs` → `inbox.rs`; the sidebar
    row is now `contributeSidebarItem("inbox")` in `renderer/plugins/library.tsx`, with its
    unread count);
  - canvas (85d78948, 49dc6877);
  - review (`crates/key-review`, `review_commands*`, `renderer/review/*` →
    `plugins/org.key.review`);
  - fill (db85a4f6);
  - literature (`crates/key-connectors`, `connectors/`, `databases.rs`, `db-*` →
    `plugins/org.key.literature`; all 27 specs and 19 fixture sets present; CI workflows
    repointed);
  - Zotero, EndNote and BibTeX (9a9de16d, aeddb0b7: `zotero-sync.ts`, `zotero-install.ts`,
    `endnote-sync.ts`, `bib-sync.ts` → `plugins/*/main`).
- **Review v1 on main** is complete and not switched off. Present on main:
  - AI screening and extraction (`library.review.aiSuggest` and `library.review.aiExtract`,
    main actions in `plugins/org.key.review/main/plugin.ts` over `review_ai_request` and
    `review_ai_answer`);
  - citation chasing (`review-chasing.tsx`, `review_chase_*`);
  - RevMan export (`library.review.revmanExport`, with its problem sheet);
  - the PRISMA checklist (`review-checklist.tsx`);
  - the protocol and search-report generators (`review_protocol_doc`,
    `review_search_report`);
  - the R export.

  No v1/v2 flag exists on main.
- **Approved deliberate changes, checked.** Each is as described and goes no further:
  - feeds' first poll waits for the scheduler;
  - the Inbox's feed controls (follow, manage, filter by subscription) hide when feeds is
    off, through the `org.key.feeds.inbox` seam (`InboxPage.tsx`); the Inbox page, saved
    works and the sidebar row stay;
  - the "N new in Inbox" status item belongs to feeds. It only ever counted feed items, so
    it has nothing to show with feeds off.
- **IPC and preload.** `key:add-files`, `key:choose-path`, `key:choose-paths`,
  `key:file-open-in`, `key:open-path` and `key:reveal-path` (and the preload methods
  `addFiles`, `choosePath`, `choosePaths`, `fileOpenIn`, `openPath`, `revealPath`) are
  `shellUi.*` typed UI actions, for example `ui.workspace.addFiles`. Every call site in
  Settings, LinkedFolders, BiblioSheets, file-names, quick-look, citation-keys and
  markdown-export uses them. Open and save panels are built by `crates/key-kernel/src/native.rs`
  with the same properties as before (folder panels can still create folders; save panels
  still confirm overwrite).
- **Typed actions (B1).** Raw renderer calls became typed actions, for example:
  - `store_merge_people` → `library.person.merge`;
  - `store_tag_apply_many` → `library.tag.apply`;
  - `workspace_save_attribute` → `library.property.save`;
  - `store_journal` → `history.list`.

  Every legacy name still dispatches, and the host's `actions.rs` tests assert that each
  typed action equals its legacy call. The old renderer's call to `store_collection_add`
  (review-screen's "send a label's records to a collection") named a command the host never
  had. It is now `library.collection.setMembership`, which works.
- **Change notices.** Main's lists of which commands announce `library-changed`,
  `property-definitions-changed`, `links-changed`, `annotations-changed` and the rest moved
  verbatim into `crates/key-kernel/src/facts.rs`. Main's other side effects moved into the
  kernel too: the share-copy sweep (`Native::sweep`/`clear`), "There is nothing to share"
  and "The file is not where Key last saw it".
- **Shortcut hints.** Hard-coded hints such as "Close (⌘⇧I)", "Copy link (⌘L)",
  "Open beside (⌥↩)", the palette's `shortcut:` strings and the item menu's "Space" and
  "⌥⌘S" are now drawn from the effective keymap (`contributions/shortcuts.ts`:
  `withShortcut`, `shortcutLabel`, `NATIVE_ACCELERATORS.share`). The labels follow the
  user's remapping, and `commands/catalog.ts` is unchanged.
- **Palette.** All 17 old rows are present. The plugin rows come from `contributePalette`:
  New note, New canvas, Show library, Organise tags…, Search databases…, New systematic
  review…, Open review file…, All highlights. The shell's own rows are Inspector, Sidebar,
  Split right, Quick capture, Key Settings, Workspace settings…, Keyboard shortcuts and Show
  all tabs.
- **Hosts and sheets.** BiblioSheets, MarkdownExportHost, FileRenameHost and the Zotero
  sheet are now `contributeHost` contributions at `app.end`. Zotero's "offer tag cleanup
  after import" moved to an event (`key:offer-tag-cleanup`) that the library answers.
- **Database relation editor.** It was rebuilt on Key's search as a keyboard-first link
  picker (34c052a7). Workspace pages, row anchors, target-database rows and paging of long
  relations are all kept, and it adds "New row" creation. DatabaseBoundSheet ("Choose whole
  items to add as rows") was replaced by bulk add with auto-add rules (9e79ef83).
- **Browser extension.** The in-page `@key/` picker iframe was replaced by the panel
  inserting through real editor APIs (974dbb21). The `@key/` and `\cite{` triggers remain
  (`trigger.js`, `content.js`). Clip, cite, PDF jobs and pairing files are all present.
- **Small text changes.** The Inbox row's tooltip changed from "New works from the feeds and
  alerts you follow" to "Works you saved for later and new works from what you follow". The
  web-highlight error after saving a page beside an existing file is reworded and now
  explains the cause.
- **Settings.** All 19 pages are present, with new ones added (Plugins, Agent, Appearance,
  Command Line, Local API, Activity). Feeds & alerts, Zotero, Citations & export, Markdown
  export and Files are drawn from plugin sections. The settings schemas did not change.
- **New since Wave A, nothing removed.** The local API, CLI, kernel, WASM plugin host,
  `key-mcp` and the agent.

## (d) Deleted tests without equivalents

No deleted test file lacks a replacement. The details:

- **Extension.**
  - `docs-headless`, `editor-headless`, `extension-headless`, `generic-headless` and
    `overleaf-headless`, with their fixtures and `build-fixtures.mjs`, were replaced by
    `extension-insert.test.mjs`, `real-editors.test.mjs`, `document-api.test.mjs` and
    `test/editors/pages/*`. Those pages are real ace, CodeMirror 5 and 6, Monaco,
    ProseMirror, Tiptap, Lexical, Quill, Slate, Draft, CKEditor, native fields, Docs and
    Overleaf, in c22ec857.
  - `picker-headless.mjs` and `picker.test.mjs` went with the picker (974dbb21); the panel's
    insertion is covered by `panel-insert.test.mjs` and `extension-insert.test.mjs`.
  - The three cases dropped from `adapters.test.mjs` (CodeMirror, Monaco and ProseMirror
    transactions) are covered against the real editors in `real-editors.test.mjs`.
- **Moved files.**
  - `main/share.test.ts` (5 cases) → `crates/key-kernel/tests/native.rs`: share kinds,
    `key://` and web links only, nothing to share, copies released, stale copies swept,
    `clear` at quit. Also → `main/native-services.test.ts` (recording presenter in test
    mode).
  - `AddSheet.test.tsx` (10 cases) → `plugins/org.key.bibtex/tests/bib.test.tsx` and
    `plugins/org.key.endnote/tests/endnote.test.tsx`, with the same names.
  - `ai/client.test.ts` "drives a fill run" → `plugins/org.key.fill/tests/driver.test.ts`.
  - `key-biblio/tests/roundtrip.rs` `auto_export_rewrites_only_on_change` →
    `plugins/org.key.bibtex/crates/key-bibsync/tests/autoexport.rs`.
  - `key-store` `items_are_deduplicated_across_subscriptions_…` →
    `inbox.rs` `items_are_deduplicated_across_senders_…`.
  - `status-bar.test.ts` → `plugins/org.key.zotero/tests/zotero-status.test.ts`.
- **GPUI-only tests** (approved with the experiment): the `tests/e2e/macos_*.sh` scripts and
  the old extension API's contract tests.

Partly covered:

1. **`DatabaseRelationEditor.test.tsx`** (34c052a7) lost two cases:
   - "retries a failed save without losing refs fetched before the failure": the code still
     does this (`commit` refetches the unseen pages each time and keeps the state after a
     failure), but no test asserts it;
   - "keeps stored order and avoids duplicates when adding an unread selection": partly
     covered by "does not duplicate an existing link whose anchor is null" and the
     `relationSaveOrder` tests.

   Fix: add the retry case back against the new picker.
   **Fixed** in 417b92c7: "retries a failed save without losing links fetched before the
   failure" (the code held; no change needed).
2. **`key-extension-wasm/tests/runtime.rs`** (1f055dc2) tested the WASM runtime that
   `key-plugin-host` still uses.
   - Equivalents in `crates/key-plugin-host/tests/host.rs`: time and memory limits, crash
     isolation, no WASI, and output larger than linear memory refused.
   - No equivalent: "invalid and oversized components are rejected before instantiation"
     and "input is rejected before crossing the component boundary".

   Fix: add both cases to `key-plugin-host/tests/host.rs`.
   **Fixed** in fdfd53e9. Components: the package loader refuses an oversized one and an invalid
   one fails to compile, both before any instance, with no crash counted. Input did not hold:
   oversized input reached the guest and could count as its crash. The host now refuses input
   over the sandbox's limit (8 MiB + 64 KiB) for actions, hooks, events and extraction before
   the call, and the instance is untouched.
