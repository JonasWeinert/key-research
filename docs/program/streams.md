# Wave A streams

Each stream starts with item 0: investigate, then write `docs/program/<stream>.md` with the
stream's plan (what exists, what to build, the design, dependencies with licences, the
headless test approach) and a checklist of 10 to 25 concrete items, each with the test that
proves it, under the heading `## Checklist`. Commit it and tick item 0. Later runs work that
checklist. Keep edits to files other streams also touch (App.tsx, WorkspaceContent.tsx,
backend.rs dispatch, priority.rs, preload, migrations numbering) to small additive blocks,
so the merge is easy; new code goes in new files.

Migrations: key-store migration numbers collide across parallel branches. Name new
migrations with your stream's letter (`0NN_a1_*.sql` is not enough: the loader is ordered
by index). Instead, add schema with `CREATE TABLE IF NOT EXISTS` blocks run at open, the way
`formula_values.rs`, `fill.rs` and `feeds.rs` already do, so no stream takes a migration
number. Reconciliation turns them into numbered migrations if wanted.

## A1. Web, video and image sources

First-class sources for web pages, videos and images: import, view, annotate.
- Import: from a URL, a file, a drop, a paste, the clipper (A4), with metadata (D3) and a
  stored copy (a readable snapshot of a web page; the image file; for video, the file when
  local, else the link plus its metadata and, where available, its transcript or captions).
- View: a web page reader (Key already has `WebPageReader`, `web-anchors.ts`,
  `source-web-page.tsx`: build on them), an image viewer (zoom, pan, fit, rotate), a video
  player (local files and the usual hosts through their embeds; playback speed,
  keyboard control, a transcript pane that follows playback when there is one).
- Annotate: highlights and comments on web text; regions with comments on images;
  timestamps and time ranges with comments on video (and on its transcript text). They
  show in the source's annotations, in notes as links (`key://source/<id>#t=…`,
  `#region=…`), in search, and are citable at their anchor.
- Directories: `crates/key-store` (new files), `crates/key-desktop-host` (new files plus
  dispatch lines), `apps/key-office/apps/key/src/renderer` (new files plus routing lines).

## A2. Text files, an editor and a terminal in connected folders

- Every text file in a connected (linked) folder opens in Key: JSON, YAML, TOML, Markdown,
  plain text, CSV/TSV (as text and as a table), Python, R, Rmd/qmd, Julia, JS/TS, shell,
  SQL, LaTeX, BibTeX, HTML/CSS, and anything else that is text (detected, not by
  extension only). Syntax highlighting, line numbers, folding, find and replace, multiple
  cursors, bracket matching, indentation by file type, soft wrap, a minimap only if it
  costs nothing. Edits save to disk with the same guard against other apps' changes that
  documents use (`main/document-files.ts`). Large files open lazily (100 MB log files do
  not freeze Key). Use CodeMirror 6 unless something in the repository already does this.
- "Open in" on any file in a connected folder: the system default, Finder, and installed
  editors and IDEs found on the machine (VS Code, Cursor, Zed, Sublime, RStudio, PyCharm,
  Xcode, TextEdit …), remembered per file type.
- A terminal: a terminal pane (xterm.js in the renderer; the PTY in the Rust host, e.g.
  `portable-pty`, never a native Node module) opened at a folder, as a tab or a bottom
  panel, with themes from the app's tokens.
- Run: a "play" control on runnable files (Python, R, Julia, shell, Node, Rscript on .R,
  quarto render on .qmd …) that detects the interpreters and environments that apply —
  `.venv`/`venv`, `uv`, Poetry, Pipenv, pyenv, conda/mamba environments (from
  `conda env list` and `environment.yml`), renv for R, the project's `package.json` — and
  lets the user choose, remembered per folder. Detection is Rust, fast (no interpreter
  start-up on the UI path), cached and refreshed in the background. Runs go to the
  terminal, with the exit status shown.
- Directories: a new crate or new files in `crates/key-desktop-host` for files, PTY and
  environments; new renderer files; `main/` only for "Open in" app discovery if it needs
  macOS APIs.

## A3. Citation links and the public citation page

- Build D1: the Rust link builder and parser with fixtures, the `key://cite/…` deep link
  in Key (open the source in that workspace, else offer to add it, using the existing
  source move), and the static site.
- The static site: a new top-level `sites/cite/` (static HTML, CSS and a little JS, no
  framework unless trivially small; builds to a folder that any static host can serve).
  It decodes the URL, tries `key://` and falls back to the web view described in D1; it
  works without JavaScript for the basic reference (render server-side is not available,
  so use `<noscript>` with the identifier link). Light and dark, accessible, fast, no
  trackers, no external fonts or scripts. Include a page explaining citation links.
  Deployment is not part of this stream: produce the folder, a wrangler config for a static
  Worker (static assets) and a README; Claude deploys it after review.
- Use the links everywhere Key inserts a citation as a hyperlink or exports one: notes,
  the DOCX editor's hyperlinks and exports, Markdown and HTML exports, copy as link, the
  extension (A4 uses the same builder through the TypeScript port).
- Directories: `sites/cite/`, `crates/key-cite` or `crates/key-store` (new files), the
  places that insert or export citations (small changes), `main/deep-links.ts`.

## A4. The browser extension

Builds on `apps/key-office/extensions/key-browser` (its pairing and `/next` job loop to
Key's browser bridge on 127.0.0.1:47615).
- A real interface: a popup and an options page in Key's look (light and dark): pairing
  state, what the extension can do on this page, recent clips, settings.
- Clipping: save the current page, a selection, a PDF, an image, a video, or any link as
  a Key source with metadata (D3, extraction in Rust: the extension sends the page's HTML
  and URL to Key, Key extracts). Academic pages must come out right: the extension may
  collect what only the page's DOM has, but matching and lookup are Key's.
- Citation insert in web editors, without leaving the page:
  - Overleaf: a citation inserts `\cite{key}` (or the user's chosen command) at the
    cursor, and the reference's BibTeX entry is added to the project's .bib file (chosen
    once per project) through Overleaf's own editor in the page, without a reload and
    without the user switching files.
  - Google Docs: a citation inserts a linked in-text citation (D1 link) at the cursor and
    can add or refresh a reference list.
  - Any other editor (contenteditable, textarea, CodeMirror, Monaco, ProseMirror): a
    linked citation, or a LaTeX/Markdown/Pandoc key when the editor is plain text.
  - Ways in: typing `@key/` or a LaTeX cite command (`\cite{`, `\citep{`, `\parencite{` …)
    opens the picker inline; a right-click "Insert citation from Key"; a small floating
    Key button at the side of a focused editor. The picker matches the DOCX editor's
    source picker (same search, same keyboard), served by Key and shown in the page in an
    isolated frame.
- Keyboard shortcuts for the extension's commands (A5's naming).
- Tests: unit tests for every content script part; headless Chrome with the extension
  loaded against saved fixture pages (an Overleaf-like CodeMirror 6 page, a Google
  Docs-like page, a contenteditable page, a textarea page, academic article pages).
  Never sign in to real services in tests.
- Directories: `apps/key-office/extensions/key-browser`, the browser bridge in `main/`,
  metadata extraction in Rust (coordinate with A1 through D3: A1 owns the extractor; A4
  calls it; if A1 has not built it yet, A4 builds it in `crates/key-store/src/web_meta/`
  and A1 uses that — whoever starts first writes `docs/program/web-meta.md` saying so).

## A5. Keybindings everywhere

- Build D2: the command registry, the keymap with user remapping and conflict display, the
  Cmd-hold hint overlay, the optional Vim layer, and a keyboard shortcuts sheet (search,
  remap, reset) in Settings.
- Go through every view and give every action a command and a sensible default binding,
  following macOS conventions first (and the existing shortcuts, which must keep working).
  Every list, table, tree and reader is fully usable from the keyboard with visible focus.
- Directories: new renderer files for the registry; small registration changes across the
  renderer; menus in `main/` built from the registry.

## A0. Database relation paging (small, finishes the databases work)

The databases work is in `docs/databases.md`; its one open item is high-fan-out relation
paging ("Open: phase 6c.7"). This stream's checklist is written already (no item 0 needed
beyond confirming it): see `docs/program/a0-db-paging.md`.

## A10. The browser extension, done properly

The whole brief is at the top of `docs/program/a10-extension.md` (sections "What to build", "Testing on real pages", "Boundaries"). Item 0 appends the plan and `## Checklist` below the brief in that same file; keep the brief.

## B2. Local API and MCP server

The whole brief is in `docs/program/b2-api.md`.

## C. key-agent

The whole brief is in `docs/program/c-key-agent.md`.
