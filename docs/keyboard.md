# Keyboard commands

Migrated shell, selection, reader and editor actions share a renderer command registry:
`commands/registry.ts`. A spec has a stable id/title/category, platform defaults, a `when`
context, live enabled check and explicit callback. The palette, keyboard Settings, hints
and migrated native menu metadata read it. Domain logic stays in Rust/the existing bridges,
so a later action catalogue can replace callbacks mechanically.

## Preferences and focus

Settings → Keyboard searches, remaps, disables and resets bindings, shows overlapping-context
conflicts and edits a validated JSON keymap. An empty array disables a command. Mod means
Command on macOS and Control elsewhere; defaults remain separate per platform. Keyboard
preferences persist through the app settings store and update readers/windows.

The capture dispatcher protects text entry, IME/composition, AltGraph, modal scopes, repeat
and ambiguous shortcuts. Remapping/disable suppresses the former editor-local default.
Multiple note/Office/media/file tabs share ids and resolve callbacks to the focused owner;
nested file controls inherit parent Run/reload actions. Opening the palette retains that
target. Native PDF commands are proxied with an owning-view requirement.

Holding Command for about half a second shows effective shortcuts beside visible registered
actions, without moving layout; release/blur hides them. Note citation insertion uses
Ctrl+Cmd+C on macOS; file defaults include Mod+F, Alt+Z, Mod+Enter and Ctrl+backtick. Browser
shortcuts use the same registry implementation/descriptors in the extension process but
are remapped by the browser, which owns their accelerator delivery.

## Vim and remaining coverage

The optional Vim layer supports j/k/h/l, counts, gg/G, selection, search and registry colon
commands through explicit list/tree/table/reader adapters. Copy/delete operators execute
only where an adapter provides them.

Notes, documents and decks get a modal editing layer (`renderer/vim/`), off by default and
turned on by the same setting: normal, insert, visual and visual line modes; counts; h j k l,
gj gk, w b e (W B E), 0 ^ $, gg G, { }, f F t T ; ,; the d c y operators with motions and text
objects (iw aw iW aW ip ap, quotes, brackets); x X D C s S Y r, p P, u Ctrl-r, i a I A o O and
`.`. The core (`core.ts`, `session.ts`) is Key's own small TypeScript implementation, shared by
both adapters; no suitable permissively licensed core works over two engines (CodeMirror's
Vim needs CodeMirror), so nothing is vendored. Each command is explicit engine operations,
never synthesised keys, and one undo step. A change that enters insert mode (`cw`, `o`, `S`)
and what is typed until Escape are one undo step, as in Vim; a caret moved in insert mode (an
arrow key, a click) ends that step. j and k move by drawn (wrapped) line, as a writer expects;
gj and gk move by paragraph (Vim's logical lines; the two pairs are swapped from Vim's, the
usual mapping for prose). Operators (dj, yk) and visual line mode still work on paragraphs.
- notes: one ProseMirror transaction per command, closed off in the history (a change's insert
  joins it as one history event); marks stay with the text and a yanked note slice pastes with
  its marks; a block cursor in normal mode; j and k measure the drawn lines from the editor's
  layout (`display-lines.ts`), off screen too;
- documents and decks: one barrier op on the canvas's ordered input queue reads the lines
  around the caret (`vim.text`) and sends the host's steps (`vim.edit`: select, cut, copy,
  paste, insert, new paragraph) as one undo step; typing after it waits for it. The host
  folds a change's typing into its step when the insert ends (`vim.edit`'s `insert`), reads
  where j and k go off its layout (`vim.text`'s `display`), and reads the whole story for gg,
  G, a line number or a long count (a few hundred paragraphs either side otherwise; 20,000
  paragraphs read in milliseconds). In normal mode the caret is a block over the character
  after it (the host sends its width).
Insert mode and input-method composition belong to the editor: only Escape (or Ctrl-[) is
taken. Every Vim key is a `vim.*` registry command while the setting is on, so Settings ›
Keyboard remaps them and the palette lists them; the status bar shows the mode (and keys of
an unfinished command), with the way out of the mode as its Command-hold hint.

The whole-app audit remains open: remaining canvas/review/database/import/metadata/tab/window/file
actions and legacy context-menu/toolbar shortcut labels still need migration. See the
authoritative [coverage inventory](../apps/key-office/apps/key/src/renderer/commands/coverage.md).
A9 reconciled all new Wave A shims/surfaces, but that subset does not close the broader A5
item 12. [A9 item 3](program/a9-reconcile.md) records the remaining blocker explicitly.

## Verification and visual status

Registry lifecycle, key grammar/remapping/conflicts, focus dispatch, Vim, settings, native
menu descriptors and real editor/table adapters have focused passing suites. Reconciliation
coverage mounts two real image readers and a video reader, checks context/remap suppression,
exercises actual note citation insertion, file/terminal/run contracts and browser descriptors.
Full app typecheck/build and theme checks pass.

From `apps/key-office`, `npm run specimen:shots -w @key/electron -- --build-only` builds the
real keyboard sheet and command-hold hint specimens without Chrome. The reviewer captures
`keyboard-settings`, `command-hints` and associated light/dark states under
`/tmp/key-specimens/` by running without `--build-only`. A9's integrated images are not yet
captured/inspected. Native accelerator routing across WebContents, OS clipboard, IME,
non-US layouts, font/layout and accessibility speech cannot be established by these unit
fixtures. Historical image/test evidence is retained in [A5 progress](program/a5-keys.md).

No dependency was added: existing React/Vite/Vitest are MIT, TypeScript Apache-2.0 and
Playwright Apache-2.0.
