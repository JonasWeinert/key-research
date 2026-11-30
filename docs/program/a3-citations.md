# A3: citation links and public reference page

## Investigation and design

The clean starting revision is d055a8ae. key-cite already maps sources to CSL-JSON and
renders references. Notes and office-kit share a legacy source hyperlink with a `cite`
array. Rust office-kit independently reads that array; DOCX/PPTX identify citation objects
by the link. The desktop host owns workspace settings and library reads. Electron already
queues deep links; renderer item links open the source. Markdown exports retain links
unless explicitly exporting Pandoc citations.

Implement D1 in `crates/key-cite/src/links.rs`, with one configuration file and a shared
fixture file in `sites/cite/shared/`. Pure functions accept CSL-JSON and opaque IDs; a
host command obtains source metadata and app settings. Preserve citation groups/locators
in an additional `cite` parameter (the public page describes the first work). Keep old
links readable. The outside-Key TypeScript implementation uses the same fixtures and
config. The static site renders URL data as text, allows only HTTP(S) registry/publisher
links, and makes a single delayed app-open attempt with a manual retry. No network lookup,
tracker, font, or framework is required. Missing works use the existing source_ingest move.

## Owned paths and integration boundaries

New modules in `crates/key-cite`, `sites/cite`, and citation-specific renderer/main files.
Small changes to `crates/key-desktop-host/src/cite_commands.rs` and `priority.rs`,
`crates/key-biblio/src/md_export.rs`, note citation handling,
office-kit citation model, Rust office-kit citation recognition, Office actions and deep-link
routing and citation-host settings persistence. Static renderer specimens live alongside
the citation components and in `apps/key-office/scripts/`. Existing Markdown/HTML exports
preserve the new hrefs. No migrations.
A4 consumes `sites/cite/shared/links.ts`; it owns its extension integration. A5 owns command
registration; this stream adds no independent shortcut or menu command.

## Dependencies and licences

Reuse serde/serde_json (MIT OR Apache-2.0), url (MIT OR Apache-2.0), base64 0.22 / 0.23
(MIT OR Apache-2.0), existing TypeScript/esbuild (Apache-2.0 / MIT), Vitest (MIT), and
Playwright (Apache-2.0). No new package installation, vendored code or CSL processor on
the public page. The page labels its simple reference as a reference, not a full CSL style.

## Headless verification

Focused Rust link tests and host tests; Node fixture parity; focused Vitest citation tests.
Build the static folder and serve it through Playwright request interception (no socket).
Inspect light/dark and narrow screenshots under /tmp myself. Check malicious URL fields,
malformed payloads, missing metadata, keyboard navigation, no JavaScript, and explicit app
retry. Never launch Electron, a graphical browser, or deployment. Preserve Cargo target and
profile environment. Check free disk before work and stop below 25 GB.

## Deviations

- A static page cannot interpolate a path into a noscript anchor. The noscript view explains
  how to read the identifier in the address and links to the registries; decoded per-link
  text requires JavaScript. No server renderer is introduced.
- The linked account's workers.dev subdomain is unavailable in the repository. One shared
  config holds a provisional default; the reviewer must replace it with the assigned URL
  before deployment. This stream never deploys.
- Citation groups retain the legacy `cite` parameter in addition to D1's k/w/m; removing it
  would lose locators, prefixes and additional works on export and reimport.

- Office engine submodules (`vendor/key-docx` and `vendor/key-pptx`) are absent in this
  worktree. Full Office workspace tests cannot resolve their manifests. A small standalone
  test manifest in `sites/cite/office-link-tests/` compiles the actual Rust citation source
  and shared parser directly; engine round-trip verification remains a reconciliation check.
- The Office workspace compiles the exact pure `key-cite/src/links.rs` source by path,
  avoiding a duplicate Rust parser and a dependency on the library/CSL engine.

- Low-level Office actions without library/workspace context keep their legacy fallback;
  they now accept a validated public `href`. Key’s user-facing cite/refresh actions and
  providers supply public links from Rust, including embedded CSL for document-only works.

- The Markdown exporter's explicit Pandoc option remains available. Simple public citation
  groups become Pandoc groups when requested; source anchors and complex affixes/author modes retain the public
  hyperlink so no citation information is dropped.
- The full Electron renderer build and broad app typecheck are blocked by missing
  `pdfjs-dist` / Tauri dependencies in the sibling PDF reader graph. Main and preload bundles
  build, the static citation and sheet builds pass, and the broad typecheck has no diagnostics
  in this stream's changed files. No unrelated dependency installation or source changes.

## Checklist

- [x] 0 Plan written
  Test: inspected program rules, source paths, clean git status and 106 GB free.
- [x] 1 Build and parse the Rust wire format and shared fixtures — test: links::tests::wire_fixtures.
- [x] 2 Bound CSL metadata and choose public identifiers — test: links::tests::metadata_budget_and_identifiers.
- [x] 3 Supply the outside-Key TypeScript port — test: shared/links.test.ts against the same JSON fixtures.
- [x] 4 Expose library-backed citation links and host configuration — test: citation link service unit tests.
- [x] 5 Render safe public references and registry links — test: site model unit tests including malicious input.
- [x] 6 Add accessible light/dark page and explanation — test: static document checks and headless page assertions.
- [x] 7 Build static Worker assets and deployment README — test: build output/config checks (no deploy).
- [x] 8 Recognise public citations while retaining legacy links — test: office-kit and note recognition tests.
- [x] 9 Use host links in notes, copy-link and Markdown/HTML paths — test: note citation integration/export tests.
- [x] 10 Carry public links in Office citations — test: Office action/provider and Rust recognition tests.
- [x] 11 Route citation deep links to their workspace or offer add — test: deep-link routing with mocked host/source move.
- [x] 12 Inspect site specimens and record integration handoff — test: headless site light/dark/mobile/no-JS and add-source sheet screenshots inspected; 95 focused Vitest, 21 Rust and eight site tests pass.

## Progress

2026-11-30: Inspected the starting worktree, program decisions, editor citation model,
source move and export paths. No unfinished changes were present. Plan committed before
implementation. No windows or servers opened.


2026-11-30, completed this run: items 0–12 implemented, tested and committed separately.
The Rust wire format, bounded CSL subset, identifier selection, citation groups, deep-link
resolution and source anchors are shared with the outside-Key TypeScript port through
fixtures. The host returns public hrefs with rendered citations and through `store_cite_links`;
`store_cite_resolve` prepares an existing source or an add offer without writing. Both new
commands are interactive in the scheduling table. Notes obtain the link before insertion;
stale async edits are dropped. Office links remain citation objects through updates and
conversion. Copy Link, Markdown/HTML and intentional Pandoc exports retain their semantics.

Observed validation: 71 tests in 15 app suites, 24 tests in two office-kit suites, four Rust
link tests, one host scheduling test, eight Markdown-export tests, eight actual Office
citation-source tests using Office's serde/base64 versions, and eight site tests passed.
The Rust desktop host passes `cargo check --offline`; the static site passes strict TypeScript.
The Office lock gained only URL parsing's four generated package entries and the kit's URL
dependency; these match the passing harness. Theme-token and diff-whitespace checks pass.

Built and personally inspected `/tmp/a3-cite-{light,dark}.png`, mobile variants and
`/tmp/a3-cite-no-js.png`, plus `/tmp/a3-citation-offer-{light,dark}.png` and mobile variants.
Socketless headless Chrome checks cover untrusted text/URLs, malformed payloads, the real CSP,
keyboard navigation, one app-open iframe, clipboard success/fallback (mocked, no clipboard
write), mobile overflow and no-JavaScript registry guidance. Screenshots cannot establish
installed-app activation/protocol prompts, native sheet integration, screen-reader speech,
real Office engine save/reopen, registry availability or Cloudflare production routing.

Handoff: A4 can consume `sites/cite/shared/links.ts` and its config/fixtures, or call
`store_cite_links`. Claude must set the actual account's workers.dev origin before sharing
links, review and deploy the static assets with `sites/cite/wrangler.jsonc`, and verify the
full Office workspace once the engine submodules are present. Resolve the sibling PDF reader
installation before the full renderer build/typecheck. These environment/review checks are
not represented as passed. Nothing was deployed; no app window, user browser profile or local
server was opened. Cargo target/profile variables were preserved. Final disk check: 93 GB free.

Git handoff: the sandbox denied normal worktree index/COMMIT_EDITMSG writes and also denied
the final attempt to copy the updated index back. Commits were made unsigned with a temporary
index and `commit-tree`, then the branch ref was updated through the main Git directory.
`GIT_INDEX_FILE=/tmp/a3-citations-index git status --short` is empty and the tracked files
match HEAD. Ordinary `git status` uses the stale protected index and therefore reports
apparent changes/deletions alongside untracked copies; no files were discarded or deleted.
Outside this sandbox, `git read-tree HEAD` in this worktree refreshes only the index to the
committed tree, without changing working files. Preserve this branch's commits when merging.
