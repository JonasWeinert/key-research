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
- [ ] 5 Establish shared Rust metadata extraction and bridge source-save integration — tests: key-store web_meta tests and clip adapter tests.
  BLOCKED: A1 owns and has started the extractor in its sibling worktree; its Rust command is absent here. Adapter contract tests now cover page/selection imports via temporary HTML files, public media/link imports, existing web annotations and browser-authenticated PDF uploads. Live Rust integration still requires A1 reconciliation. No duplicate extractor was written.
- [x] 6 Add authenticated library search and citation responses without leaking tokens — tests: citation bridge route tests.
- [x] 7 Insert citations at saved selections in textarea and contenteditable — tests: editor.test.mjs plus headless editor fixture assertions.
- [x] 8 Add CodeMirror, Monaco and ProseMirror page editor adapters — tests: adapter fixture assertions and unsupported-editor preservation.
- [x] 9 Add inline triggers, isolated picker, floating button and right-click entry — tests: trigger.test.mjs and headless keyboard/selection tests.
- [ ] 10 Insert Overleaf cite commands and update the chosen project bibliography through its editor — tests: Overleaf fixture with unsaved files, duplicate entries and cursor preservation.
  BLOCKED: the available CM6 transaction API edits only the active document. No validated project-wide bibliography editor API or saved Overleaf runtime fixture exists here. Cross-file updates without switching files cannot be tested; Overleaf is explicitly refused before any document edit. `services.test.mjs` proves preservation, not the requested feature.
- [ ] 11 Insert linked Google Docs citations and refresh a reference list — tests: Google Docs fixture covering cursor and bibliography preservation.
  BLOCKED: Google Docs uses a canvas and hidden input sinks, not a generic contenteditable document. No authenticated Docs integration or verified browser editor protocol is present. Generic insertion is explicitly refused; `services.test.mjs` proves document/reference-list preservation only. The supported Google add-on/API route would be a separate integration.
- [ ] 12 Use A3's D1 link port and common fixtures for every linked citation — test: shared D1 fixtures through extension port.
  BLOCKED: A3’s shared port and fixtures live in its sibling worktree and are absent from this branch. Browser citations already request `store_cite_links` in Rust; reconcile A3 and run common-fixture tests before ticking.
- [x] 13 Register named extension commands and keyboard shortcuts — tests: commands.test.mjs, manifest parity and command dispatch.
- [ ] 14 Inspect light/dark popup, options and editor specimens and load extension in new headless Chrome — tests: specimen.mjs, screenshot inspection and disposable-profile extension smoke.
  BLOCKED: light/dark popup, options and editor specimens pass and all six screenshots were personally inspected. The disposable full new-headless Chromium process aborts with SIGABRT before startup in this sandbox (also with Playwright’s disable-extensions default removed); headless shell passes but does not prove extension loading. No user profile was accessed.
- [ ] 15 Document reload, packaging, privacy, limitations and reconciliation — tests: full touched extension suite, bridge unit tests and build output inspection.

## Progress

2026-11-30: Starting worktree clean at d055a8ae. Read program rules, D1–D3, stream scope,
app CLAUDE.md and office actions. Disk free: 105 GB. Inspected extension and bridge, existing
web persistence and citation rendering. Plan committed before implementation.
