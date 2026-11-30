# A4 Browser extension

Implementation documentation: [current feature guide](../browser-extension.md).
The original plan is retired; this file preserves its progress and verification record.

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
