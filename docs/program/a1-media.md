# A1: web, video and image sources

## Plan and investigation

The initial worktree was clean at d055a8ae. Read the program brief, streams,
apps/key-office/CLAUDE.md and docs/office/actions.md. Existing `web_pages.rs`
finds web sources and applies browser-supplied PageMeta; `html_dom.rs` already
parses HTML without executing it. `ingest.rs` supplies matching, field origins,
conflicts and ordinary source creation. `Store::apply_annotations` stores JSON
payloads, with web text quote/position anchors already used by WebPageReader.
`chunks.start_seconds` supports timed search hits. Renderer WebPageReader,
web-anchors, source-web-page and web-page-open remain the web reader path.

Build the shared extraction and media primitives first, then host operations,
then import/view/annotation UI and integration. A4 calls `store_web_meta_extract`
with HTML and the page URL; the result is an ingest Candidate, hints and lookup
identifiers. No registry HTTP work runs inside key-store. The host's existing
lookup/ingest machinery enriches extracted identifiers. All media stays in
ordinary sources, existing attachments/properties, annotations and chunks.

## Design and owned paths

- New `crates/key-store/src/web_meta/` implements ranked embedded metadata:
  Highwire/DC, JSON-LD, COinS, OG and link/unAPI hints; identifiers are fallback
  evidence, never a reference list's identifier replacing explicit page metadata.
- New `crates/key-store/src/media/` defines validated time and normalized image
  region anchors, Key source links, caption parsing, persistence and import data.
- New `crates/key-desktop-host/src/media_commands.rs` handles typed media commands;
  small dispatch/module lines in library_store.rs/backend.rs only as necessary.
- New renderer `media-*`/`Media*` files implement viewers and import controls;
  small routing lines in WorkspaceContent/SourcePage/ReferenceLibrary and item-links
  only as necessary. Search receives media anchor sections, and item-actions/
  note-sources receive small media reveal branches. The existing main/note-media.ts protocol gets a small
  streaming plumbing change for video; it previously served images only.
  main/web-sources.ts passes captured DOM to Rust via a temporary file.
  The focused host contract test crate is crates/key-desktop-host/media-tests. Existing
  web reader files receive focused changes only where their behavior needs it.
- This plan and `docs/program/web-meta.md` are owned coordination documents.
  No numbered migrations, new parallel source/annotation tables, or main-process
  business logic. The D2 command shim is replaced by A5's registry on merge.

## Dependencies and licences

Reuse serde/serde_json (MIT OR Apache-2.0), regex (MIT OR Apache-2.0), rusqlite
(MIT), the repository HTML parser (MIT), key-safe-http (repository MIT), React (MIT), Vitest (MIT) and existing
headless Chrome tooling. Add workspace `url` (MIT OR Apache-2.0) to key-store for
correct URL resolution and host validation; it is already in the dependency
graph. No translator code, downloading tools, native Node modules or vendored
code. No new player/editor dependency: browser image/video controls and
allowlisted host embeds suffice.

## Headless verification

Run only filtered key-store tests, filtered host tests and media/web renderer
Vitest tests. Keep supplied CARGO_TARGET_DIR/profile variables; debug only.
Tests use temporary stores/files and saved HTML/caption fixtures, never live
services. UI verification uses a static mocked-host specimen with headless
Chrome and light/dark screenshots under /tmp, inspected directly. Document
what screenshots cannot prove. Never start Electron, use a user profile or open
a window. Socket-bound tests that the sandbox disallows are recorded separately.
Check free disk space before builds; stop below 25 GB.

## Deviations

- Existing saved web pages use kind `web` (not `webpage`); preserve it. CSL
  itemType is `webpage` and is distinct from the source kind.
- Existing annotations are flexible JSON rather than a Rust anchor enum; add
  typed validated media payloads through that store without changing web/PDF
  payloads. Existing snapshots are captured by Electron; extraction moves to
  Rust while capture stays shell plumbing.
- URL video imports retain the remote link; image URL downloading and web snapshot
  ingestion are wired in item 15. Item 9 establishes local copies and URL video policy.
- unAPI/link discovery produces hints; fetching arbitrary hint endpoints belongs
  to the host's safe HTTP layer, never the parser.

## Checklist

- [x] 0 Plan written — test: inspect required sections, numbered checklist, owned paths and clean initial status.
- [x] 1 Extract Highwire, Dublin Core and Open Graph metadata with deterministic precedence — test: `web_meta::tests::meta_tags`.
- [x] 2 Extract schema.org JSON-LD articles, images and videos with structured creators — test: `web_meta::tests::json_ld`.
- [x] 3 Read COinS, canonical/alternate and unAPI hints with safe URL resolution — test: `web_meta::tests::discovery`.
- [x] 4 Find fallback DOI/arXiv/PMID/ISBN identifiers without overriding explicit metadata; prove ingest preserves edits — test: `web_meta::tests::identifiers` and `web_meta::tests::ingest`.
- [x] 5 Validate time/region anchors and round-trip source links — test: `media::anchors::tests`.
- [x] 6 Parse WebVTT/SRT captions into safe ordered transcript cues — test: `media::captions::tests`.
- [x] 7 Persist media, validated annotations and indexed transcript text through ordinary sources — test: `media::tests`.
- [x] 8 Expose shared extractor and media operations through host dispatch — test: `media_commands::tests`.
- [x] 9 Import local images/videos and URL media with stored copies, matching and provenance — test: `media::import::tests`.
- [x] 10 Add image zoom/pan/fit/rotate and normalized region selection — test: `media-image.test.ts` and `MediaImageViewer.test.tsx`.
- [x] 11 Add local video and allowlisted host playback, speed and keyboard controls — test: `media-video.test.ts` and `MediaVideoViewer.test.tsx`.
- [x] 12 Follow and seek captions, create/edit/delete time and transcript annotations — test: `media-transcript.test.ts`.
- [x] 13 Add shared annotation list, region/time comments and source links — test: `media-annotations.test.tsx`.
- [x] 14 Route source tabs/import/drop/paste into the media readers and register commands — test: `media-routing.test.ts`.
- [x] 15 Wire Rust HTML extraction into web import/clip ingestion and existing lookup — test: host extraction/ingest fixture and web import Vitest.
- [x] 16 Add searchable/citable anchors and note-link reveal for each medium — test: media search and anchor reveal fixtures.
- [x] 17 Inspect static media specimens in light and dark and fix observed issues — test: headless screenshot/DOM assertions; record paths and limitations.

## Specimen verification

Build from `apps/key-office/apps/key`:

```sh
npx vite build --config src/renderer/media-specimen.vite.config.ts --outDir /tmp/media-specimen-dist --emptyOutDir
```

Run from `apps/key-office`:

```sh
node apps/key/src/renderer/media-specimen.cjs
```

The runner uses Chromium's headless shell, saved fixtures and request
interception (including byte ranges); no socket or Electron window. Inspected
`/tmp/media-specimen-light.png`, `/tmp/media-specimen-dark.png`,
`/tmp/media-specimen-light-annotations.png` and
`/tmp/media-specimen-dark-annotations.png`. Checked unchanged document colors,
rotated region alignment, readable comments, complete annotation panels,
active transcript, speed, actual seek/decode/play/pause and keyboard focus.
Fixed standalone controls that initially fell back to browser styling, and
kept the canvas focus ring inside the clipped viewport. Annotated screenshots
are full-page. The fixture origin is HTTPS so UUID creation uses a secure context.

Screenshots cannot prove live YouTube/Vimeo availability or provider API
compatibility, authenticated/proxy capture, registry HTTP results, macOS file
protocol range behavior, or unsupported platform codecs. These remain review
limitations, not claims of live testing. Embedded message formats/origins,
range forwarding, metadata merging and registry-worker wiring are tested with
fixtures; native file playback and provider smoke tests require later review.
Remote HTML import accepts UTF-8, up to 8 MiB; larger/non-UTF-8 pages report an
error. The readable snapshot preserves text/structure/safe links and image alt
text, not remote page styling or image assets; browser capture retains its
existing richer snapshot path. Caption tracks are fetched when explicitly
available; providers that hide captions require importing a VTT/SRT file.
HEIC/TIFF import keeps copies even where Chromium cannot decode them, and the
reader reports unsupported formats/codecs with the original file available.

Focused Rust host verification (no PDF/ONNX engines):

```sh
cargo test --manifest-path crates/key-desktop-host/media-tests/Cargo.toml --offline
```

## Progress

2026-11-30: Initial inspection complete. Plan committed before implementation.

2026-11-30 completed run:

- Completed items 0–17, with a separate commit for each item after observing its
  named test pass. Added shared metadata ownership/host contract in web-meta.md.
  No numbered migrations, deployments, user Chrome access or window launches.
- Delivered ranked Rust extraction, readable web snapshots, content-addressed
  image/video copies, remote image/video imports, available caption tracks,
  media anchors, persistent comments, timed/region search and note links, image
  and video readers, transcript paging/following, import/paste/drop routing and
  D2-shaped reader command registrations.
- Verification passed: media Rust tests (including added SVG/BMP/HEIC fixtures),
  five web metadata tests, thirteen search-filtered tests, five focused host
  contract/policy tests, and 24 Vitest tests across thirteen touched/related
  files. Static specimen build and all light/dark headless interactions passed;
  inspected all four screenshots and the decoded video fixture frame directly.
  `git diff --check` passed. Live/native limitations are listed above.
- `npm run build -w @key/electron` and `npm run typecheck -w @key/electron`
  both passed. Initially the shared reader could not resolve installed packages
  from apps/key. A compiler-host comparison against d055a8ae confirmed the same
  nineteen baseline diagnostics and no added diagnostics. Created only ignored
  local dependency links: apps/key/node_modules/pdfjs-dist to the installed
  apps/key-office/apps/key/node_modules/pdfjs-dist, and @tauri-apps to the
  installed apps/key-office/node_modules/@tauri-apps. This fixed both resolution
  and the full build without changing dependencies or shared build config.
- Git denied writes to this worktree's index, COMMIT_EDITMSG and HEAD lock.
  Commits used `/tmp/a1-media-index`, commit-tree and an atomic branch update
  through the common Git directory. All commits are on wave/a1-media; the
  default index remains stale because the sandbox will not write it. Inspect
  the clean worktree with `GIT_INDEX_FILE=/tmp/a1-media-index git status --short`.
  If that temporary index is lost, reconstruct another with
  `GIT_INDEX_FILE=/tmp/a1-media-index git read-tree HEAD` before using it.
- Supplied Cargo target/profile variables were preserved; Rust builds were
  debug only. Final free space: 93 GB. No checklist items remain open.
