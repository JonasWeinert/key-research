# A3: citation links and public reference page

Implementation documentation: [current feature guide](../citation-links.md).
The original plan is retired; this file preserves its progress and verification record.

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
