# Connected files and terminal

Text in a connected folder opens in Key's source editor, which fills the file's tab: a slim path
bar (folder / directory / name, with Terminal, Open in, size, open and reveal), one toolbar row
(view switch, Run and environment, find and wrap), the editor, a status line, and "Linked from"
under it when anything links to the file. Binary, missing and office files keep the page layout
with a preview. Markdown also offers its existing
citation-aware formatted view; CSV/TSV offer a bounded table preview. File identity stays
`key://file/<id>` in the linked-folder model, so existing indexing and links keep working.

## Editing and disk safety

Rust's `key-files` crate detects content rather than relying only on extensions. It supports
UTF-8 and BOM-marked UTF-16, preserves BOM/newlines and refuses binary or unsupported legacy
encodings. Whole-document editing is bounded to 8 MiB. Larger files, including 100 MB logs,
open as explicit read-only byte windows; a window cannot overwrite the whole file.
Whole-file find/replace across those large windows is not implemented.

CodeMirror supplies line numbers, folding, find/replace, bracket matching, multiple cursors,
indentation and soft wrap. Installed modes cover JS/TS, HTML/CSS, Python, JSON, YAML, Markdown,
SQL and XML, plus R/Julia/TOML/shell/TeX legacy modes. Rmd/qmd fences select their code mode;
BibTeX and CSV/TSV use small format tokenizers. Unknown text remains plain. A minimap was
omitted because the installed editor does not provide one at zero cost.

Autosaves serialize and check the exact disk revision/hash before atomic replacement,
preserving permissions and refusing same-size external edits. A conflict keeps the draft
visible and read-only until reload. Run waits for pending saves and refuses a failed save.
Open-in controls offer the system default, Finder and discovered editors, with remembered
choices by extension; discovery/launch are main-process platform plumbing.

## Terminal and Run

Folder, nested-directory and file menus offer **Open terminal here**. Folder terminals open
as tabs; file runs show an xterm pane beneath the editor. Its colors come from theme tokens.
Input, resize, byte output, exit and close go to the workspace-scoped Rust PTY. Closing a
terminal/file or replacing a run releases its process group. Late replies and React effect
replay cannot create duplicate/orphan sessions. Output has a 1 MiB host ring and a 5,000-line
renderer scrollback; omitted output and process exit status are visible. Terminal tabs do
not reopen shells automatically on app restart.

The play control shows Rust-detected environment choices and refresh. Detection uses cached
filesystem markers, with expensive manager discovery in the background: venv/uv/Poetry/
Pipenv/pyenv/conda/mamba, renv and package.json. Choices are remembered per connected folder
and language. Rust builds argv for Python, R/Rmd, Julia, shell, Node/TypeScript and Quarto;
filenames never become renderer-constructed shell commands. A missing remembered interpreter
leaves available alternatives in the chooser. TypeScript uses Node's strip-types path.

Host intents: `file_text_read`, `file_text_save`, `file_table_read`, `file_environments`,
`file_run_plan`, `file_run`, and `file_terminal_open/input/resize/poll/close`. Core code is
`crates/key-files` and `crates/key-desktop-host/src/file_*.rs`; renderer surfaces are in
`renderer/files/`. File commands use the shared focused-surface registry. Defaults include
Mod+F find, Alt+Z wrap, Mod+Enter Run and Ctrl+backtick terminal.

## Verification and visual status

All 23 Rust file tests pass, including encoding, sparse-file windows, atomic conflict
protection, environment/run argv and PTY cleanup. Real host dispatch covers large framed
saves, terminal lifecycle and unavailable environment recovery. Fifty focused renderer tests
cover grammars, actual CodeMirror changes/search, folder menus, run/save/conflict handling,
PTY replay, late cleanup, theme and exit state. App typecheck and production build pass.

`npm run specimen:shots -w @key/electron -- --build-only` from `apps/key-office` builds
six language views, CSV, large-file, terminal, run chooser and exit specimens. The reviewer
runs without `--build-only` to capture `/tmp/key-specimens/*-{light,dark}.png`. Integrated
images, native focus/IME, installed-editor launches and macOS clipboard/menu delivery remain
unverified here. No visible application is launched by the tests.

CodeMirror, legacy modes, xterm and fit/web-links addons are MIT; portable-pty is MIT;
serde/sha2/tempfile are MIT OR Apache-2.0; csv is MIT OR Unlicense. Installed versions and
historical checks are recorded in [A2 progress](program/a2-files.md).
