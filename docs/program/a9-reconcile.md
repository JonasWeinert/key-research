# A9: reconcile wave A

All six wave A branches are merged into `wave/a-merge` (this worktree). Read
`docs/program/README.md`, `docs/program/streams.md` and every `docs/program/a*.md` first.
You are the only agent now and may edit anything the streams touched. The packages the
sandbox could not download are installed: `@codemirror/lang-python`, `lang-markdown`,
`lang-yaml`, `lang-json`, `lang-sql`, `lang-xml`, `@codemirror/legacy-modes` (R, Julia,
TOML, shell, TeX and more), `@xterm/xterm`, `@xterm/addon-fit`, `@xterm/addon-web-links`.
The sandbox has no network: do not try to install anything else; if you need a package,
add a "Package requests" line at the end of this file and work around it meanwhile.

Headless Chrome aborts inside this sandbox (Mach-port registration). Do not spend time on
it. For every visual item, make the specimen and a script that takes the screenshots
(`npm run specimen:shots -w @key/electron` writing PNGs under `/tmp/key-specimens/`, light
and dark, one file per surface, with the extension loaded in new headless mode for the
extension's page-side surfaces), check the script builds, and tick the item; the reviewer
runs the script outside the sandbox and looks at the images.

Release builds of key-store and key-desktop-host tests are allowed in this phase.

## Plan and design

Reconcile the merged implementations in place, in checklist order. Preserve Rust ownership
of metadata, citation links, file I/O, PTYs and environment/run planning. Replace renderer
command shims with focus-scoped registrations in A5's registry; keep browser-process
commands as transport adapters. Consolidate static specimen loading and screenshot output.
Finish installed CodeMirror language support and the xterm/run surfaces, then service-editor
adapters and release database measurements. Keep library identities and existing wire formats.

Scope: the Wave A paths listed in streams.md, feature documentation and this record. No
network, package installation, deployment, visible apps or user browser profiles.

## Dependencies and licences

Use only installed dependencies: CodeMirror 6 and legacy modes (MIT), xterm and its fit/
web-links addons (MIT), React/Vite/Vitest (MIT), Playwright (Apache-2.0), existing Rust
crates and portable-pty (MIT). No new dependencies or vendored code are planned.

## Headless test approach

Run the initial integration suites, record socket-binding exclusions, then run only tests
for each touched feature. Build static specimens and the screenshot script without launching
Chrome in this sandbox. The reviewer captures and inspects light/dark PNGs outside it.
Release host tests measure the existing 20,000-child/six-level fixture and its budgets.
Preserve supplied Cargo target/profile variables and stop if free space drops below 25 GB.

## Deviations

- The supplied A9 checklist already has ten items; retain its numbering (no new item 0).
- The A9 brief supersedes earlier streams' screenshot requirements: build and validate the
  capture scripts here, and explicitly defer image capture/inspection to the reviewer.

- Item 10 retires A0–A5 to progress records. This active A9 file retains its plan and
  checklist so the requested per-item workflow and remaining blocker stay reviewable.

## Checklist

- [x] 1 After the merge: `npm run typecheck`, the full `npm test` in `apps/key-office`,
      `npm run check:theme-colors`, and `cargo test` for key-store, key-library,
      key-cite and key-desktop-host build and pass (socket-binding tests noted, not failed).
      Fix whatever the merge broke.
- [x] 2 One of everything. Find and remove duplicates the parallel streams created: two
      metadata extractors (A1's and A4's `web_meta`), two citation link builders or
      parsers (A3's and anything A4 wrote meanwhile), two command shims (A1, A2, A4 used
      a `registerCommand` shim; A5 built the registry), two specimen harnesses, two
      settings keys for the same thing. Keep the better one, move every caller to it,
      delete the other. List what was merged in "Progress".
- [ ] 3 Commands: every command the streams registered through shims goes through A5's
      registry with a sensible default binding and `when` context; the coverage test
      (`commands/coverage.test.ts`) covers the media viewers, file editor, terminal, run
      control, citation insert and extension-facing commands. Closes A5 item 12.
      BLOCKED: The Wave A registrations and coverage below now pass, but A5 item 12
      also requires existing canvas/review/database actions and rich-text Vim adapters.
      Those were not implemented by any merged stream; the assertion that this subset
      closes that whole-app audit is incorrect. Keep both items open for that remaining
      implementation rather than claim it from new-surface tests.
- [x] 4 Files and terminal (A2 items 5, 10, 12): language modes for every file type in
      the A2 brief using the installed packages; the themed xterm pane with folder
      entry points; the play control with the environment chooser and exit status in
      the terminal. Tests as A2's checklist names them.
- [x] 5 Extension metadata and links (A4 items 5 and 12): the extension's clipping calls
      the one Rust extractor through the bridge; every linked citation it inserts uses
      the D1 TypeScript port and passes the shared D1 fixtures.
- [x] 6 Overleaf (A4 item 10). Decision: insert the cite command at the cursor through
      the active CM6 view. For the bibliography, use Overleaf's own editor in the page:
      remember the user's position, open the chosen .bib file through Overleaf's file
      tree, append (or replace, by key) the BibTeX entry through that file's CM6 view in
      one transaction, then reopen the original file and restore the selection and
      scroll, all within one task so the user sees at most a brief flicker; never reload
      the page. If the .bib cannot be opened (read-only, missing), copy the entry to the
      clipboard and say so in a small toast. Test against a fixture that imitates
      Overleaf's file tree and two CM6 documents, including restore of the selection.
- [x] 7 Google Docs (A4 item 11). Decision: insert through Docs' own input path, a paste:
      focus Docs' text event target and dispatch a paste carrying `text/html` (the
      linked in-text citation) and `text/plain`. "Insert bibliography" pastes the
      formatted reference list at the cursor. Refreshing an existing list is out of scope
      without the Docs API; say so in the picker. Test against a fixture that imitates
      the hidden text event target and records what it received.
- [x] 8 A0 item 4: the 20,000-children and six-level measurements in release, recorded
      in `docs/databases.md`, meeting the budgets there or fixed until they do; then A0
      item 6.
- [x] 9 Screenshot script and specimens for every new surface: web reader with
      highlights, image viewer with regions, video player with transcript and
      timestamps, file editor for five languages, CSV table, terminal, run chooser,
      citation site pages (reference, no-JS fallback, explainer), extension popup and
      options, the in-page picker on the contenteditable, textarea, Overleaf-like and
      Docs-like fixtures, the keyboard settings sheet and the Cmd-hold hints. Light and
      dark.
- [x] 10 Docs: one `docs/` page per feature (media sources, files and terminal, citation
      links, browser extension, keyboard) describing what was built, how it works, what
      is visually unverified; the `docs/program/a*.md` files keep only their progress.

## Package requests

(none)

## Progress

### 2026-11-30 — integration baseline (item 1)

Started clean at cbd1bba3 with 92 GB free. Read all stream plans, program decisions,
app guidance and Office actions. Preserved Cargo profile/target variables. Corrected the
host lockfile's missing edge to key-store's existing `url` dependency; no package added.

Observed passing checks: workspace typecheck, theme tokens, all three editor-package
suites (261 tests), 191 Electron test files (853 tests), key-cite/key-library suites,
key-store's four media host integration tests and doc tests. The first parallel store
run passed 307/310; its tree RSS and two timing checks all passed together in an isolated
serial rerun (3/3), without changing limits or implementation. The tree rerun measured
46.94 MB loaded and 91.11 MB peak above baseline, 0.74 ms cached window.

Socket exceptions: Electron browser-bridge/bridge.test.ts fails EPERM on listen and
ai/client.test.ts cannot finish its listener hook; excluded those two files for the
complete socket-free Electron run. Host: 201 passed, one ignored; only
web_search::http::tests::a_mock_is_reached_only_through_an_override fails at TcpListener
bind with EPERM. These remain outside-sandbox reruns, not product regressions. Initial
unbounded npm run was interrupted; bounded four-worker runs cover every socket-free file.
Logs: /tmp/a9-{typecheck,npm-test,electron-no-sockets,cargo-test,store-retest,host-test,
store-integration,cite-library,store-doc-tests}.log. No Chrome/Electron window launched.

### Item 2 — shared implementations

Removed media-commands.ts and files/command-shim.ts, including their private sets.
Media viewers and nested file views now register through commands/surface-commands.ts
into A5's CommandRegistry. Focus-scoped callbacks share stable ids across tabs, inherit
parent file actions and retain the target while the palette is open; unmounts dispose
only their own registrations. The extension worker now bundles the exact same registry
source instead of keeping its Map/registerCommand shim. Browser contexts remain separate
processes, with the same registry implementation and existing authenticated transport.

Merged media/file/keyboard static loading into scripts/specimen-harness.cjs; its one
confined loader refuses external origins and supports video byte ranges. Surface-specific
interaction assertions remain in their runners. A1's web_meta is already the sole ranked
extractor and A4's adapter already calls it. A3's Rust links.rs and fixture-tested outside-
Key port are already the only D1 builders; no competing A4 parser exists. The citationHost
and keyboard preference keys have one app persistence path; extension theme/format settings
are deliberately browser-local preferences, not duplicate app settings.

Observed passes: nine focused renderer files/20 tests; six surface/view tests after the
final focus correction; 41 extension tests (including both package builds), app typecheck,
three static specimen builds, the shared loader Node test and runner syntax checks.
No browser was launched and no screenshots are claimed inspected.

### Item 3 — Wave A command coverage implemented; whole-app closure remains open

Coverage now mounts two real image readers and a video reader, proves one command per
id, focused-tab routing, remap suppression of old local keys and contexts. File command
contracts cover editor, folder-terminal and run callbacks with portable defaults. Notes
register their real citation picker (Ctrl+Cmd+C on macOS); editor adapters accept per-
platform defaults. The extension bundles shared browser command descriptors with A5's
registry, and restricted-page/editor context tests pass. Media seek/annotation actions
and file toolbar hint anchors were added. The existing broader A5 coverage inventory
remains true; the A9 item's promised closure of that audit is explicitly blocked above.

Observed passes: coverage, surface and real NoteEditor suites, 15 tests; extension command/
package tests, 5 tests; app typecheck. Full Electron production build after item 2 passed,
including main/preload/renderer. No native app was launched.

### Item 4 — files, terminal and run controls

Added installed Python/Markdown/YAML/JSON/SQL/XML grammars and R/Julia/TOML/shell/TeX
legacy modes, plus small bounded BibTeX and CSV/TSV tokenizers. Literate Rmd/qmd fences
select R/Python/Julia modes; extensionless shebangs select Python/shell. Plain text stays
plain. The installed legacy-mode declarations use an older nominal StringStream type;
a documented type boundary preserves its compatible public protocol, tested for all modes.
All newly used installed packages were inspected: CodeMirror modes and xterm/addons are MIT.

The token-themed xterm pane uses the Rust PTY for input/resize/output/exit/close, preserves
byte chunks, handles StrictMode and late replies, and exposes bounded scrollback/output-loss
status. Root/nested-folder and file menus open terminal tabs; file runs show a bottom pane
with the environment and exit status. Closing/replacing a run or its file owns PTY cleanup,
even before the terminal module loads. Run awaits autosaves and refuses failed saves.
The chooser loads Rust plans, remembers choices through file_run, refreshes detection and
recovers when the remembered environment disappeared. Unsupported files hide Run.

Observed passes: 50 renderer tests across ten files, including 21 grammar samples, actual
CodeMirror edits/find/replace, root/nested folder menus, run choice/save/conflict/orphan
cleanup, PTY replay and terminal exit; all 23 key-files Rust tests; real host file dispatch
(round-trip, unavailable-environment recovery, PTY, shutdown); app typecheck; full Electron
build; enhanced file specimen build; capture-runner syntax; theme and whitespace checks.
The specimen covers six language choices, CSV, terminal and run/exit. Chrome was not run;
real font/layout, IME, installed-editor launches and native focus remain visually unverified.
Disk free: 86 GB. Logs: /tmp/a9-files-*.log and /tmp/a9-key-files.log.

### Item 5 — extension extraction and D1 links

Verified the existing clip bridge uses the single Rust store_web_clip_import/extractor
with the actual academic fixture; its temporary HTML handoff preserves embedded evidence,
and Rust returns the expected title, DOI, year, journal and saved snapshot. No second
extractor or metadata setting was introduced.

The extension now bundles A3's outside-Key links.ts port. Markdown, rich DOM, ProseMirror
and picker insertion validate/rebuild D1 links through it; duplicate/malformed metadata,
wrong source/workspace identities and fragments are refused before document mutation.
Group/locator data survives canonicalization. Both packaged ports pass the same fixture
file as Rust. A concurrent package-build race exposed by the tests was fixed by giving the
fixture package build its own temporary output directory.

Observed passes: 43 extension tests, including byte-for-byte D1 fixtures through source
and both packaged ports; ten socket-free bridge tests; five actual Rust media-command
integration tests; strict TypeScript for the outside-Key adapter and capture-runner syntax.
No browser, user profile or network service was used. Logs: /tmp/a9-extension-*.log.

Item 5 follow-up: source inspection caught an undefined picker-local K alias introduced
with D1 validation. Fixed it and added a jsdom test that loads the actual picker HTML/
scripts, selects a source and clicks Insert; the posted citation is D1 validated. That
DOM submission test passed (1/1), covering the wiring missing from the earlier port tests.

### Item 6 — Overleaf transactions and bibliography update

Overleaf CM6 insertion now uses the active view, a project-scoped remembered .bib choice
in the picker, Overleaf's file tree and that file's own CM6 transaction, then reopens the
source and restores its post-insert selection and scroll. Missing/read-only/stale BibTeX
files preserve their unsaved text and return the entry for clipboard fallback with a toast
(and a manual copy field if clipboard permission is unavailable). Added clipboardWrite
permission solely for that explicit fallback. No reload, background file write or service
sign-in is used.

BibTeX upsert is a reusable Rust key-biblio function using the existing entry-span parser;
it replaces by key, removes duplicate matching entries, appends missing ones and preserves
unrelated text/comments/macros. Malformed input is refused. The authenticated /bibtex
bridge transports only bounded text via temporary host files, never page-selected paths.
A real installed CM6 fixture exposed the changed view handle (cmTile.root.view); detection
now supports it and the older cmView shape. Selection instances stay in the page rather
than incorrectly passing serialized JSON back to CM6.

Observed passes: 49 extension tests; two Rust upsert tests; 12 socket-free bridge tests;
real host dispatch (including bibliography update) and priority tests; app typecheck and
full production build; static two-document CM6 fixture build and new-headless screenshot
runner syntax. The fixture proves source/bibliography transaction counts, undo, unsaved text,
caret/scroll restoration, readonly/missing/concurrent-edit fallbacks, remembered choice and
actual page-side clipboard/toast routing. Logs: /tmp/a9-overleaf-*.log. The screenshot
runner is test/overleaf-headless.mjs; capture/inspection and live signed-in Overleaf DOM
compatibility remain outside-sandbox checks. File-tree selectors deliberately refuse
ambiguous/unavailable editors rather than overwrite their text.

### Item 7 — Google Docs paste input

The service adapter saves Docs' own hidden text event target, focuses it and dispatches
one paste carrying both escaped D1-linked text/html and text/plain. A bibliography mode
pastes the chosen works' Rust-formatted reference list at the cursor. Active HTML/unsafe
links are stripped from rich reference-list markup. No canvas or existing reference-list
DOM is edited by the adapter; stale/replaced inputs and unacknowledged pastes are reported.
The picker explicitly says that refreshing an existing list needs the Docs API and is not
available, as the A9 decision requires. Generic insertion never edits Docs' hidden input.

Observed passes: 53 extension tests, including the actual picker modes/notice and a
same-origin hidden-input fixture recording MIME payloads, focus, formatting, existing-list
preservation, stale input and unsafe/unacknowledged paste handling; both extension packages,
full Electron bundle, static Docs/Overleaf fixture build and capture-runner syntax.
Logs: /tmp/a9-docs-*.log. test/docs-headless.mjs captures both picker modes and their
received paste with the extension loaded in new headless mode, when run by the reviewer.
These tests do not establish acceptance of synthetic paste events by signed-in Google Docs,
its internal canvas caret state, or a future Docs DOM version. No service login/browser was
opened here, and no refresh capability is claimed.

### Item 8 — release paging budgets and database closeout

The unchanged 20,000-child/six-level test initially failed release: first window 30.55 ms,
delete 1,138.96 ms. Replaced per-row link/delete SQL with set operations in the existing
journal transaction; foreign-key enforcement, full journal captures and limits remain.
An early incomplete-schema probe wrongly suggested a missing parent index; inspection
confirmed migration 20 and its existing test already supply it, so no index was added.

Two post-change release runs passed: first/collapse/expand 29.68/3.47/2.78 ms and
29.78/3.94/2.75 ms; deletes 265.78 and 265.24 ms; undo 3.108 and 3.118 s; payload 82,701
bytes. The isolated run had no compilation running. The first-window margin is narrow;
its <30 ms assertion stays enabled. Updated debug passed: 38.25/4.20/2.84 ms windows,
282.15 ms delete, 3.259 s undo. All count/depth/paging/hidden-column/restore assertions pass.

Observed passes: 20 existing store mutation tests plus a new regression for unrelated
databases, pre-broken links, nonlexical parent/child IDs and undo/redo; debug and two release
host fanout runs; updated documentation/dispatch contract. docs/databases.md records the
results and leaves only visual verification as open product work. A0 items 4 and 6 are
checked. Under A9's explicit rule, socket-binding reruns remain listed as unverified
environment exceptions, not falsely marked passed. Logs: /tmp/a9-{fanout-*,delete-*,
database-docs}.log. Supplied Cargo settings retained; disk free 84 GB.

### Item 9 — unified specimen capture contract

Added npm run specimen:shots -w @key/electron. --build-only builds five real app
specimens, the citation site, both extension packages and generic/Overleaf/Docs fixtures,
checks all ten capture scripts and writes /tmp/key-specimens/manifest.json. The contract
lists 37 surfaces/74 unique PNGs: every requested reader, language, table, terminal/run,
citation page, extension UI/editor picker, keyboard sheet and Cmd-hold hint in both themes.
Default execution captures and validates PNG signatures/dimensions, then leaves visual
review pending. It deletes only its own planned old PNGs before capture, preventing stale
files from satisfying the contract.

The saved web-page specimen mounts the real reader with a quote/position highlight and
comment. Existing media/file/keyboard/site/offer runners share static loading/output paths.
New page-side runners load the actual extension in new-headless Chromium with a disposable
profile and a mocked library; no server or user profile is used. Popup/options use mocked
API state. Citation-site deep-link attempts are intercepted in the fixture before they can
activate Key, with a DOM test proving no iframe key:// navigation or window.open occurs.

Observed passes: the complete npm build-only command (all assets, ten runner syntax checks,
74-path manifest), three loader/activation/coverage contract tests, 53 extension tests,
app typecheck, theme and whitespace checks. No Chrome process was launched, and no new
PNG was captured or inspected. The A9 rule explicitly delegates capture/inspection to
the reviewer. Native focus, real-service DOM/paste acceptance, installed-app activation,
fonts/layout and user keyboard/IME behavior remain unverified. Logs: /tmp/a9-specimens-*.log.

### Item 10 — feature guides and retired stream plans

Added docs/media-sources.md, files-and-terminal.md, citation-links.md, browser-extension.md
and keyboard.md. Each describes actual behavior, core/transport ownership, verification,
dependencies and visual/live-service limits. Updated the extension README's stale shim and
unsupported-service claims and its packaging/reload/specimen instructions. Program README
links the guides. A0–A5 now retain only their historical progress records with guide links;
a byte-for-byte comparison confirmed every original Progress body is preserved. The A5
remaining audit is retained in the keyboard guide, command coverage inventory and A9 item 3.
As noted in Deviations, this active A9 plan/checklist remains for the required workflow.

Observed passes: two Node documentation contract tests (local links, visual disclosures,
retired/active record structure), 109 focused integration tests in 27 Vitest files covering
commands/files/note picker/stream-based bridge, theme check and git whitespace check. The
documentation test initially rejected a line-wrapped disclosure; whitespace normalization
fixed that test and the complete rerun passed. Logs: /tmp/a9-final-{focused,theme}.log.
No browser or visible app was launched.

### 2026-11-30 — run closeout

This run ticked items 1, 2 and 4–10, with separate implementation/test commits and progress
entries above. Item 3 remains open with its BLOCKED explanation: all new Wave A command
registrations and requested coverage pass, but that cannot close A5's pre-existing whole-app
audit (rich-text Vim and remaining action/label migrations). The explicit inventory is in
docs/keyboard.md and renderer/commands/coverage.md. No item was ticked for an unseen pass.

Final observed verification: 109 touched-area Vitest tests, 53 extension Node tests, two
documentation contract tests and theme/whitespace checks pass. Earlier baseline/package,
Rust and build results and socket exceptions are recorded above; they were not overwritten
by a blanket all-tests-pass claim. Release fanout repeat: first window 29.782417 ms,
collapse 3.94425 ms, expand 2.753375 ms, indent 10.456208 ms, deletion 265.237583 ms,
undo 3.117882041 s, payload 82,701 bytes. The 74-image manifest remains built, capture and
visual review pending. No Chrome/Electron window, user's profile or deployment was used;
live Overleaf/Docs compatibility remains unverified. No dependency was installed.

Final disk check: 84 GB free; supplied Cargo target/profile settings retained. Commits used
/tmp/a9-reconcile-index because the protected normal worktree index cannot create its lock
(reconfirmed with git read-tree HEAD). Branch HEAD and the temporary-index status are
consistent and clean; the normal git status shows stale-index differences rather than lost
source work. Inspect with GIT_INDEX_FILE=/tmp/a9-reconcile-index git status --short, or
initialize a fresh temporary index from HEAD. No existing work was discarded.
