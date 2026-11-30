# A2: text files, editors and terminals

## Investigation and plan

The starting tree has linked folder manifests, stable file IDs, a recursive main-process
watcher and `LinkedFileView`. Markdown uses the note editor; known text extensions are
read-only. `key-store::read_linked_text` limits files to 8 MiB, decodes lossily, and its
write method accepts only Markdown with a millisecond mtime guard. Office autosaves in
`main/document-files.ts` check mtime and size and use atomic writes. There is no installed
CodeMirror, xterm or PTY dependency. The host dispatches workspace operations through
`linked_folders.rs`; renderer `invoke` already carries workspace identity.

Build core operations in a new, independently testable `crates/key-files` crate and expose
them through small additive desktop-host dispatch blocks. Resolve file/folder IDs using
the existing store; do not introduce parallel source tables (D3). Readers detect actual
content, preserve encoding/BOM/newlines, bound every read, and return a disk revision.
Small files edit as complete documents. Large files use explicit paged, read-only windows
and cannot accidentally save a partial document. Writes require an exact revision, retain
permissions, recheck immediately before atomic replacement, and refuse changed files.

Use CodeMirror 6 for source editing (Markdown retains an optional rendered note view),
xterm for terminal rendering, and portable-pty in Rust. Terminal sessions are scoped to
the workspace/folder, bounded, explicitly closed, and expose input/resize/output/exit.
Environment discovery and run argv construction live in Rust; no renderer shell quoting.
Detection inspects project markers and executable paths without starting interpreters on
the UI path. Expensive conda discovery runs only during background refresh. Open-in
discovery is main-process platform plumbing; selections persist by extension. Commands
use a stream-local D2-compatible registration shim until A5 is merged.

## Owned paths

- `crates/key-files/**` (including its independent manifest and lockfile).
- New `crates/key-desktop-host/src/file_*.rs`; small additions in `backend.rs`,
  `linked_folders.rs`, `library_store.rs`, `priority.rs` and its Cargo manifest/lockfile.
- New renderer `files/**`, file specimen/config/scripts; small additions in
  `LinkedFileView.tsx`, `linked-files.ts` and `WorkspaceContent.tsx` if required.
- New main `file-open-in.*` and `file-transport.*`; additive IPC/preload registration and bridge types.
- Electron package manifest/lockfile for the editor and terminal dependencies only.
- This plan. No migrations, source-kind redesign, deployment or other stream work.

## Dependencies and licences

Existing serde/serde_json (MIT OR Apache-2.0), sha2 (MIT OR Apache-2.0), tempfile
(MIT OR Apache-2.0) provide protocol types, revisions and atomic replacement.
CodeMirror 6 packages and language-data (MIT), @xterm/xterm and addon-fit (MIT),
portable-pty 0.9.0 (MIT, verified in its installed Cargo manifest) provide substantial editor and terminal functionality. Installed CodeMirror packages and @lezer/highlight declare MIT; versions are pinned in the npm lockfile. Use the existing
Rust csv crate (MIT OR Unlicense) for quoted CSV/TSV rather than inventing a parser.
libc (MIT OR Apache-2.0, existing host transitive dependency) supplies POSIX job-group cleanup. jsdom 28.1.0 (MIT, already installed as a Vitest peer) is now an explicit test dependency for headless DOM interaction checks. No vendoring or native Node module. Verify installed package licences before integration.

## Headless verification

Run focused debug Rust tests with `cargo test --manifest-path crates/key-files/Cargo.toml`
and filtered desktop-host tests. Preserve CARGO_TARGET_DIR/profile environment. Vitest
tests cover renderer/controller and main discovery using mocked host and process adapters.
Build a static specimen, load it with headless Chromium only, exercise editing, paging,
conflict, CSV and terminal controls and inspect light/dark screenshots in `/tmp` personally.
Never launch Electron, an installed editor or a real user's browser. Tests requiring a
listening server are recorded as sandbox limitations if socket binding is refused.
Dependency fetch failures are recorded per affected item; no substitute editor/PTY.

## Deviations

- File I/O lives in a new Rust crate rather than changing key-store's Markdown APIs.
  Existing note/indexing callers keep their behavior; file tabs gain the new APIs.
- Connected files retain the existing `key://file/<id>` identity and linked-file indexing rather than becoming new source-table rows; this follows the existing linked-folder model. No parallel file-source schema is introduced.
- Files larger than the existing 8 MiB editing budget open in bounded, read-only windows; partial windows cannot overwrite a whole file. Whole-file find/replace and editing across large-file windows are not implemented.
- Main also frames large text saves into the existing binary IPC transport: its control frame is limited to 1 MiB. All file validation and write logic stays in Rust.
- The minimap is omitted: CodeMirror does not provide one at zero cost.
- Arbitrary non-Unicode legacy text is refused rather than decoded lossily and corrupted.
  UTF-8 and BOM-marked UTF-16 are supported; binary detection is content-based.

## Checklist

- [x] 0 Plan written — test: inspected program rules, linked-folder read/write/view and document autosave code; clean git status and 107 GB free.
- [x] 1 Detect text content and preserve UTF-8/UTF-16 encodings — test: `content` Rust tests with extensionless, misleading extensions, BOMs and binary controls.
- [x] 2 Read bounded windows of large files with revision checks — test: `windows` Rust tests on a sparse 100 MB file and split Unicode characters.
- [x] 3 Save complete text atomically with disk conflict protection — test: `save` Rust tests for same-size external edits, permissions, BOM/newlines and partial-save refusal.
- [x] 4 Expose file operations through workspace-scoped host commands — test: file dispatch tests for unknown IDs, escaped paths and read/save round trips.
- [ ] 5 Add CodeMirror editing, language modes and themed controls — test: focused editor Vitest/headless editing tests for find/replace, folding, multicursor, indentation and wrap.
  BLOCKED: The offline cache contains CodeMirror core and JS/TS/HTML/CSS modes only. Python, R, Julia, Markdown, YAML, TOML, SQL, TeX and other language packages are unavailable and npm registry DNS fails. Core editing is implemented; three focused configuration tests pass. Find/replace and interaction now pass in jsdom; real Chromium interaction remains unverified in item 14. This item stays open until the remaining language modes and their tests are available.
- [x] 6 Integrate detected text and lazy paging in linked file tabs — test: file controller tests for stale loads, save queues, external reload and conflicts.
- [x] 7 Offer bounded CSV/TSV table views alongside source text — test: Rust delimited tests for quotes/newlines and limits; renderer table tests.
- [x] 8 Discover Open-in applications and remember choices by type — test: mocked discovery/launch tests, no installed application launched.
- [x] 9 Implement workspace-scoped Rust PTY lifecycle — test: headless shell input/output, resize, exit, close and session isolation tests.
- [ ] 10 Add themed xterm pane and folder terminal entry points — test: mocked terminal lifecycle tests and static headless specimen interaction.
  BLOCKED: @xterm/xterm and @xterm/addon-fit are absent from node_modules and the npm cache; registry lookup fails ENOTFOUND. The cached @xterm/headless is a parser without a browser renderer and cannot supply this pane. No terminal UI substitute is shipped.
- [x] 11 Detect cached project interpreters and environment candidates — test: Rust environment fixture tests for venv, uv, Poetry, Pipenv, pyenv, conda/mamba, renv and package.json.
- [ ] 12 Build run argv and persist per-folder environment choices — test: Rust run tests for filenames with shell metacharacters, unavailable tools and stored choices; renderer run/exit tests.
  BLOCKED: Rust argv planning, per-folder choices, PTY runs and renderer save-before-run controller are implemented and tested, but the visible play/environment chooser and terminal exit display depend on the unavailable xterm browser package in item 10. This item remains open.
- [x] 13 Register file and terminal commands using the D2 shim — test: registration tests for contexts/enabled/run and existing shortcut preservation. Terminal/run specs remain disabled in file views until their surface is available.
- [ ] 14 Inspect light/dark static specimens and complete targeted integration checks — test: headless Chromium screenshots personally inspected, focused build/theme checks and all touched-module tests.

  BLOCKED: Static specimen builds, but headless Chromium exits before loading it: macOS bootstrap_check_in returns Permission denied (1100) for MachPortRendezvousServer. No screenshots were produced or visually inspected. The normal Electron build bundles main/preload, then its existing sibling PDF reader cannot resolve pdfjs-dist; the app typecheck reports sibling reader dependency/type errors. No visible browser or Electron fallback was launched.

## Progress

2026-11-30: Initial investigation complete. No inherited uncommitted work. Plan committed
before implementation. Items 1–14 remain open.
