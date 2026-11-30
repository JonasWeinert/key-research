# A2: text files, editors and terminals

Implementation documentation: [current feature guide](../files-and-terminal.md).
The original plan is retired; this file preserves its progress and verification record.

## Progress

2026-11-30, this run:

- Inspected the clean starting worktree, program decisions D1–D3, linked-folder store/host/
  renderer and office autosaves. Wrote and committed the plan first.
- Ticked 0–4, 6–9, 11 and 13 in order, with a passing named test before each item commit.
  Items 5, 10, 12 and 14 remain open with BLOCKED explanations above. All implementation
  and verification work is committed; no dependency or screenshot blocker was marked done.
- Implemented content-based UTF-8/UTF-16 detection; bounded large-file reads; atomic,
  revision/hash/permission guarded text saves; scoped host commands; core CodeMirror with
  cached JS/TS/HTML/CSS modes; retained citation-aware formatted Markdown; CSV/TSV preview;
  Open-in discovery/preferences; PTY lifecycle and bounded I/O; cached environment detection;
  backend run planning/preferences; and the D2 command-registration seam.
- The final review caught and fixed the host routing prefix, the 1 MiB control-frame limit
  for saves, StrictMode effect replay, mixed-newline preservation, queued save coalescing,
  read-only permissions, nonblocking terminal input, active job cleanup, and host suspension
  while terminals are open. The Rmd runner's argument ordering was verified with installed
  `Rscript --vanilla`; see the [official Rscript invocation reference](https://www.stat.ethz.ch/R-manual/R-devel/library/utils/html/Rscript.html).
- Passing checks personally inspected: 22 tests in the complete `key-files` suite, plus the
  added active-job cleanup/input responsiveness test (23 Rust core tests total); one real
  desktop-host dispatch test (large binary-framed save, PTY input/output/exit/close and
  workspace suspension); 16 focused renderer/main Vitest tests across eight files, including
  actual CodeMirror state under React StrictMode in jsdom; desktop-host debug compile;
  static specimen build; theme-color check; and git whitespace check.
- Commands: `cargo test --offline --manifest-path crates/key-files/Cargo.toml`;
  `cargo test --offline --manifest-path crates/key-desktop-host/Cargo.toml file_host_dispatch_round_trip -- --nocapture`;
  from `apps/key-office/apps/key`, `../../node_modules/.bin/vitest run src/renderer/files src/main/file-open-in.test.ts src/main/file-transport.test.ts`
  and `../../node_modules/.bin/vite build --config files-specimen.vite.config.ts`.
- The static specimen is built under `/tmp/key-a2-files-specimen`; its browser check is
  `node apps/key-office/apps/key/scripts/check-files-specimen.cjs` (optional
  `KEY_HEADLESS_CHROME` chooses a headless executable). Chromium failed at sandbox startup,
  so no screenshots exist and none were claimed inspected. Visual layout, real browser
  keyboard/IME behavior, Open-in launches and the missing terminal UI remain unverified.
- Ran the required normal Electron build after main/preload changes: those bundles pass;
  the renderer then cannot resolve the sibling reader's `pdfjs-dist`. Full app typecheck
  reports sibling reader imports/types, with no A2 diagnostics. Logs are in
  `/tmp/key-a2-build.log`, `/tmp/key-a2-typecheck.log`, `/tmp/key-a2-host-test.log` and
  `/tmp/key-a2-specimen-build.log`. No window, server, installed editor or user's Chrome
  profile was opened. Cargo target/profile variables were preserved; debug builds only.
- Disk space at the final check: 93 GB free.
- Git's private worktree metadata is sandbox read-only. Commits were made on `wave/a2-files`
  using `GIT_DIR=/tmp/key-a2-git`, `GIT_INDEX_FILE=/tmp/key-a2-index` and the common git
  object/ref store. The ordinary worktree index is consequently stale, not uncommitted
  implementation work. Use `GIT_INDEX_FILE=/tmp/key-a2-index git diff HEAD` (or reconstruct a fresh temporary
  index from HEAD) to inspect a later run;
  do not discard working files based on the stale ordinary index. The temporary index's
  status is clean after these commits.

2026-11-30, A9 reconciliation: items 5, 10 and 12 now pass with the installed language
packages and real themed xterm pane. Fifty focused renderer tests, 23 Rust file tests,
host file dispatch, typecheck, full app build and extended specimen build passed. Folder
and file terminal entry points, environment choice/refresh, save-before-run and exit status
are implemented. A9's visual rule defers screenshot capture/inspection to the reviewer;
item 14 remains associated with that external visual verification.

2026-11-30 A9 visual handoff: item 14 is complete under the explicit A9 rule to build the
specimen and capture script here and let the reviewer run Chrome outside the sandbox.
The unified build-only command passes and lists all light/dark outputs under
/tmp/key-specimens/manifest.json. No integrated screenshot or extension-loading run was
performed here; those remain documented visual/live integration checks.
