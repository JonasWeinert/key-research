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

## Checklist

- [ ] 1 After the merge: `npm run typecheck`, the full `npm test` in `apps/key-office`,
      `npm run check:theme-colors`, and `cargo test` for key-store, key-library,
      key-cite and key-desktop-host build and pass (socket-binding tests noted, not failed).
      Fix whatever the merge broke.
- [ ] 2 One of everything. Find and remove duplicates the parallel streams created: two
      metadata extractors (A1's and A4's `web_meta`), two citation link builders or
      parsers (A3's and anything A4 wrote meanwhile), two command shims (A1, A2, A4 used
      a `registerCommand` shim; A5 built the registry), two specimen harnesses, two
      settings keys for the same thing. Keep the better one, move every caller to it,
      delete the other. List what was merged in "Progress".
- [ ] 3 Commands: every command the streams registered through shims goes through A5's
      registry with a sensible default binding and `when` context; the coverage test
      (`commands/coverage.test.ts`) covers the media viewers, file editor, terminal, run
      control, citation insert and extension-facing commands. Closes A5 item 12.
- [ ] 4 Files and terminal (A2 items 5, 10, 12): language modes for every file type in
      the A2 brief using the installed packages; the themed xterm pane with folder
      entry points; the play control with the environment chooser and exit status in
      the terminal. Tests as A2's checklist names them.
- [ ] 5 Extension metadata and links (A4 items 5 and 12): the extension's clipping calls
      the one Rust extractor through the bridge; every linked citation it inserts uses
      the D1 TypeScript port and passes the shared D1 fixtures.
- [ ] 6 Overleaf (A4 item 10). Decision: insert the cite command at the cursor through
      the active CM6 view. For the bibliography, use Overleaf's own editor in the page:
      remember the user's position, open the chosen .bib file through Overleaf's file
      tree, append (or replace, by key) the BibTeX entry through that file's CM6 view in
      one transaction, then reopen the original file and restore the selection and
      scroll, all within one task so the user sees at most a brief flicker; never reload
      the page. If the .bib cannot be opened (read-only, missing), copy the entry to the
      clipboard and say so in a small toast. Test against a fixture that imitates
      Overleaf's file tree and two CM6 documents, including restore of the selection.
- [ ] 7 Google Docs (A4 item 11). Decision: insert through Docs' own input path, a paste:
      focus Docs' text event target and dispatch a paste carrying `text/html` (the
      linked in-text citation) and `text/plain`. "Insert bibliography" pastes the
      formatted reference list at the cursor. Refreshing an existing list is out of scope
      without the Docs API; say so in the picker. Test against a fixture that imitates
      the hidden text event target and records what it received.
- [ ] 8 A0 item 4: the 20,000-children and six-level measurements in release, recorded
      in `docs/databases.md`, meeting the budgets there or fixed until they do; then A0
      item 6.
- [ ] 9 Screenshot script and specimens for every new surface: web reader with
      highlights, image viewer with regions, video player with transcript and
      timestamps, file editor for five languages, CSV table, terminal, run chooser,
      citation site pages (reference, no-JS fallback, explainer), extension popup and
      options, the in-page picker on the contenteditable, textarea, Overleaf-like and
      Docs-like fixtures, the keyboard settings sheet and the Cmd-hold hints. Light and
      dark.
- [ ] 10 Docs: one `docs/` page per feature (media sources, files and terminal, citation
      links, browser extension, keyboard) describing what was built, how it works, what
      is visually unverified; the `docs/program/a*.md` files keep only their progress.

## Package requests

(none)

## Progress
