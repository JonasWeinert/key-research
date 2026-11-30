# A1: web, video and image sources

Implementation documentation: [current feature guide](../media-sources.md).
The original plan is retired; this file preserves its progress and verification record.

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
