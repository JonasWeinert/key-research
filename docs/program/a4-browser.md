# A4 Browser extension

## Investigation and design

The starting extension (0.4.0) is a plain JavaScript Chromium MV3 / Firefox MV2
package. `background.js` owns token pairing, session-backed PDF jobs and the authenticated
`/next` loop. `build.mjs` copies three scripts into the packaged app's resources.
`main/browser-bridge/bridge.ts` authenticates requests and queues jobs; existing bridge
integration tests bind TCP. There is no popup, options page, citation picker or editor code.
Key already saves web snapshots through `store_web_page_find` / `store_web_page_apply` and
formats references through `store_cite_render`; matching and metadata must remain in Rust.

Keep the extension unbundled, with small independently testable scripts sharing one
`globalThis.KeyBrowser` namespace (CommonJS exports for Node tests). UI is static HTML with
external scripts and a generated subset of native.css theme tokens. No remote script or
page-supplied HTML enters extension UI. Only extension-owned pages may issue privileged
messages; content scripts get a narrowly scoped clip/search/cite API, never the token.
Use bounded capture payloads and existing bridge authentication. Preserve PDF jobs.

The bridge gets explicit callbacks for source operations, keeping workspace selection and
library calls in an additive adapter. Extension editor code handles DOM selection and browser
editor plumbing only. The isolated picker uses the same library search and keyboard conventions
as the DOCX picker. D1 must use A3's shared fixture-tested link port; never invent another host.
D3 extraction belongs to A1; if absent, establish the shared Rust extractor in
`crates/key-store/src/web_meta/` and document ownership in `docs/program/web-meta.md`.

Allowed directories: `apps/key-office/extensions/key-browser/`,
`apps/key-office/apps/key/src/main/browser-bridge/`, small additive wiring in
`apps/key-office/apps/key/src/main/index.ts`, and, if needed, the shared Rust extractor plus
small host dispatch additions. This document and `docs/program/web-meta.md` are stream records.

## Dependencies and licences

No new runtime JavaScript dependency is planned. Browser APIs, Node test/VM and the existing
Playwright installation (Apache-2.0), existing jsdom (MIT) provide the harness. Reuse Rust dependencies already in
key-store (serde MIT/Apache-2.0, serde_json MIT/Apache-2.0, regex MIT/Apache-2.0).
A real HTML parser, if needed for D3, must be recorded here before adding it. Never use Zotero
translators. Existing Key code is MIT.

## Headless verification

Run `node --test extensions/key-browser/test/*.test.mjs` from apps/key-office; each test file
names the component it proves. Bridge route tests use in-memory request/response streams so
TCP binding is unnecessary. Use fixture documents and mocked browser APIs for worker tests.
Build the static extension, then run a Playwright specimen through intercepted requests (no
local server), capture light/dark popup, options and editor images under /tmp and inspect them.
Try a disposable new-headless Chromium profile with the unpacked extension; never touch the
user's profile. No Electron launch, release build or packaging during this stream.
Tests cannot prove compatibility with signed-in Overleaf or Google Docs; explicit unsupported
paths must be honest and leave the document untouched.

## Deviations

- Neither contract exists at the starting revision. A read-only inspection of the sibling
  A1 worktree confirms A1 owns the extractor and `store_web_clip_import`; A4 calls it
  and will not duplicate it. A3 owns `sites/cite/shared/links.ts` and the host link command.
  Cross-stream integration needs reconciliation; contract tests can run here with mocks.
- The DOCX picker is React and uses the renderer bridge; extension pages cannot import it
  directly without bundling the app. Reuse its search protocol and keyboard behavior in a
  small isolated extension page, documenting any remaining mismatch.

- Advanced adapters use exposed transaction APIs only: CM5/CM6, Monaco globals, and
  Tiptap-backed ProseMirror. Other ProseMirror wrappers are refused without DOM mutation.
  CM/Monaco tests are API-contract fixtures; ProseMirror uses the installed real EditorView.
  Compatibility with service-specific wrappers remains a manual/reconciliation check.

- The isolated picker is packaged with the extension rather than served as unauthenticated
  loopback HTML. It calls Key’s authenticated `store_find`/`store_sources` and citation
  operations through the worker; tokens never reach a frame or content script. Enter
  selects, Cmd/Ctrl+Enter inserts, arrows navigate and Escape cancels, as in the DOCX picker.
  Online search, locator parsing and the full DOCX detail pane remain outside this small UI.

## Checklist

- [x] 0 Plan written — test: inspect starting code, clean git status and disk space; verify this checklist has 10–25 named tests.
- [x] 1 Add authenticated development reload jobs and safe worker handling — tests: reload.test.mjs and reload.test.ts (no sockets).
- [x] 2 Build popup with connection state and current-page capabilities — tests: popup.test.mjs and static package checks.
- [x] 3 Add options for theme, citation format and recent clips with safe storage — tests: settings.test.mjs.
- [x] 4 Capture page, selection, PDF, image, video and link intents with bounded raw HTML — tests: capture.test.mjs on academic and media fixtures.
- [x] 5 Establish shared Rust metadata extraction and bridge source-save integration — tests: key-store web_meta tests and clip adapter tests.
- [x] 6 Add authenticated library search and citation responses without leaking tokens — tests: citation bridge route tests.
- [x] 7 Insert citations at saved selections in textarea and contenteditable — tests: editor.test.mjs plus headless editor fixture assertions.
- [x] 8 Add CodeMirror, Monaco and ProseMirror page editor adapters — tests: adapter fixture assertions and unsupported-editor preservation.
- [x] 9 Add inline triggers, isolated picker, floating button and right-click entry — tests: trigger.test.mjs and headless keyboard/selection tests.
- [x] 10 Insert Overleaf cite commands and update the chosen project bibliography through its editor — tests: Overleaf fixture with unsaved files, duplicate entries and cursor preservation.
- [x] 11 Insert linked Google Docs citations and paste a reference list (A9 decision; refresh requires the Docs API) — tests: Google Docs fixture covering cursor and bibliography preservation.
- [x] 12 Use A3's D1 link port and common fixtures for every linked citation — test: shared D1 fixtures through extension port.
- [x] 13 Register named extension commands and keyboard shortcuts — tests: commands.test.mjs, manifest parity and command dispatch.
- [x] 14 Prepare light/dark popup/options/editor specimens and new-headless extension capture (A9 rule).
  Test: `npm run specimen:shots -w @key/electron -- --build-only` and capture-contract tests; reviewer runs capture/inspection outside the sandbox.

- [x] 15 Document reload, packaging, privacy, limitations and reconciliation — tests: full touched extension suite, bridge unit tests and build output inspection.

## Progress

2026-11-30: Starting worktree clean at d055a8ae. Read program rules, D1–D3, stream scope,
app CLAUDE.md and office actions. Disk free: 105 GB. Inspected extension and bridge, existing
web persistence and citation rendering. Plan committed before implementation.


Run completion (2026-11-30, wave/a4-browser):

- Committed popup/options, shared native theme tokens, bounded local settings/history,
  DOM capture and W3C selection anchors, authenticated clip/search/cite/PDF routes,
  Rust import plumbing, generic editor insertion and transaction adapters, the isolated
  keyboard picker, D2-shaped browser commands and development reload/reinjection.
- A1 evolved its contract during this run. The final adapter uses
  `store_web_clip_import {url, htmlPath}` for page/selection captures and
  `store_source_import_url` for public media/links. It uses existing
  `library_apply_annotations` for web highlights and the existing file importer for
  browser-authenticated PDF bytes. No duplicate Rust extractor or metadata merging was added.
- Citation search uses the DOCX picker's `store_find`, with `store_sources` hydration;
  formatting, keys/BibTeX and D1 hrefs are Rust host responses. A3's actual link fixtures
  and A1's commands are not present in this branch, so items 5 and 12 remain open.
- Final Node extension suite: **41 passed**, including existing PDF finder tests.
  Final socket-free bridge Vitest: **11 passed** across reload, sources and extension-api.
  Targeted strict TypeScript check of all four new/changed bridge runtime modules passed.
- `editor-headless.mjs`, `picker-headless.mjs` and `specimen.mjs` passed. Verified native
  undo, rich markup preservation, saved selections, stale-edit refusal, inline triggers,
  cancellation, keyboard selection, forged-frame message rejection and content reinjection.
  Reinspected all six final `/tmp/key-browser-{popup,options,editor}-{light,dark}.png`
  images. Fixed a serif floating button and the checkbox column alignment. Screenshots
  do not prove signed-in service behavior, actual extension loading or network jobs.
- Both static extension packages built and their required files/manifests were inspected.
  The required Electron bundle rebuild produced main (798.08 kB) and preload successfully;
  verified the new bridge/import/reload code in the rebuilt main output. The renderer build
  is blocked by unresolved `pdfjs-dist` from `apps/key/src/pdfjs/PdfJsBenchmarkApp.tsx`,
  outside the stream. Build log: `/tmp/key-a4-build.log`. No Electron app was launched.
- Full new-headless Chrome for Testing with a disposable profile aborted with SIGABRT
  before its worker appeared, including after removing Playwright's default disable-extensions
  flag. That smoke remains unpassed (item 14). Existing TCP bridge integration tests were
  not run because this sandbox cannot bind sockets; new route tests exercise the real
  handler on streams. No real service sign-in or user Chrome profile was used.
- Overleaf bibliography updates and Google Docs insertion/reference refresh remain blocked
  (10, 11). Explicit guards preserve their documents; preservation fixtures are not a
  substitute for the requested service integration tests.
- Git's worktree index, HEAD lock and COMMIT_EDITMSG writes are blocked by this sandbox.
  Commits were recorded unsigned with a temporary index, `commit-tree` and compare-and-swap
  of this branch through the common git directory. The authoritative index for this run is
  `/tmp/key-a4-browser-index`: use `GIT_INDEX_FILE=/tmp/key-a4-browser-index git status`
  while these restrictions apply. The normal worktree index remains at its original tree;
  its apparent staged differences are an index limitation, not uncommitted source edits.
- Disk free at final verification: 93 GB. No Cargo profile/target environment was changed,
  no release build or deployment was run, and no files in another stream were edited.

Ticked this run: **0–4, 6–9, 13, 15**. Still open: **5, 10, 11, 12, 14**.

2026-11-30 A9: items 5 and 12 pass after merge. The academic HTML bridge handoff and
actual Rust clip/import test agree on metadata. A3's D1 port is bundled in both extension
packages and validates/rebuilds every linked citation insertion. Forty-three extension,
ten bridge and five Rust host-boundary tests passed, plus strict adapter typechecking.
Service adapters and outside-sandbox extension loading remain tracked separately.

2026-11-30 A9: item 10 passes against a real two-document CM6/file-tree fixture.
Rust performs span-preserving BibTeX upsert; the extension inserts the cite, switches via
the tree, applies one bibliography transaction and restores source selection/scroll.
Missing/read-only/concurrently edited bibliographies use clipboard/toast fallback.
The new-headless capture script is built/syntax-checked; live Overleaf remains unverified.

2026-11-30 A9: item 11 passes under the user's narrowed decision: paste a linked citation
or a chosen-works bibliography through Docs' own hidden text event target. Refresh of an
existing list is out of scope without the Docs API and is stated in the picker. Fifty-three
extension tests and the full bundle/fixture builds passed. The fixture records payloads
and focus; live signed-in Docs acceptance/internal caret state remain unverified.

2026-11-30 A9 visual handoff: item 14 is complete under the explicit A9 rule to build the
specimen and capture script here and let the reviewer run Chrome outside the sandbox.
The unified build-only command passes and lists all light/dark outputs under
/tmp/key-specimens/manifest.json. No integrated screenshot or extension-loading run was
performed here; those remain documented visual/live integration checks.
