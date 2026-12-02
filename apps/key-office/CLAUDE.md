# CLAUDE.md

Guidance for AI agents and human contributors working on Key's Electron app
(`apps/key`, `@key/electron`) and its packages in this npm workspace.

## Theming rules (mandatory)

Key supports light, dark and system themes. Colors are CSS custom properties
defined once in `apps/key/src/renderer/native.css`: the `--kx-*` tokens, with
light values in `:root`, dark values in `:root[data-theme="dark"]` and the same
dark values under `@media (prefers-color-scheme: dark)` for system mode.
`chrome-tokens.css` aliases a few short names (`--surface`, `--text`,
`--danger`, …) to them for older stylesheets; `packages/design-system` maps its
`--key-ui-*` variables onto them.

1. **UI colors use tokens.** Never write raw `#hex`, `rgb()`, `hsl()` or
   `oklch()` values in renderer CSS rules or inline styles: use `var(--kx-…)`.
   Raw values are allowed only on lines that define a custom property
   (`--x: #…;`). `npm run check:theme-colors` checks changed renderer CSS.
2. **A new token gets every value.** Add it to all three blocks in
   `native.css` (light, dark, system dark).
3. **Document content is never re-themed.** PDF pages, note and canvas
   content colors chosen by the user, highlight colors, exports and printed
   output are document data: they keep their real colors in both themes.
4. **Canvas-drawn UI reads its colors from the theme** (computed token
   values), never from inline hex in draw calls.

## Build gotchas

- Main-process and preload code is bundled by electron-vite: after changing it,
  run `npm run build -w @key/electron` again, or the app runs the old code. A
  stale preload leaves the renderer blank.
- The app's main and preload bundles include their dependencies
  (`externalizeDeps: false`) and the package ships no `node_modules`, so a new
  runtime dependency must be importable by the bundler; native modules are
  not supported.
- `npm run notices` regenerates `apps/key/build/THIRD-PARTY-NOTICES.txt` from
  what the sources import; packaging (`dist:mac`) runs it.

## Documents (Office: the DOCX and PPTX editors)

Documents are the core plugin package `plugins/org.key.office` (docs/architecture/plugin-packages.md
§30); it can be turned off in Settings › Plugins, and its tabs then say so and offer to turn it on.
Word, OpenDocument and RTF files and PowerPoint decks open in a document tab (content section
`document`) with `@key/docx-ui` and `@key/pptx-ui` over the shared `@key/office-kit`
(`plugins/org.key.office/ui/{docx-ui,pptx-ui,office-kit}`, aliased in `electron.vite.config.ts`;
they use the app's React). Its engine is `key-office-host` (`plugins/org.key.office/crates/key-office`:
one process for DOCX, through the `vendor/key-docx` WordCraft fork, and PPTX, through the
`vendor/key-pptx` DeckCraft fork, on one renderer and tile budget; docs in `docs/office/`), built by
`scripts/build-backend.mjs` and run by Office's main half (`plugins/org.key.office/main`:
`office-host.ts`'s `OfficeHost` on `RustHost`, started by `plugin.ts` from what the app lends it,
`org.key.shell.documents`, and reached by `main/index.ts` through `org.key.office.main`); each
window's renderer talks to it over a MessagePort of its own (`ui/transport.ts`). Which files are
documents is Key's own (the kernel's `src/shared/document-kinds.ts`, the shell's `renderer/open-file.ts`). Files are
Key's, like notes: the editor shows no File tab (`HostIntegration.file`; Export, Save As and
Show in Finder are in Key's File menu and the tab's menu), documents autosave in the
background and guard against other apps' changes (`main/document-files.ts`), new ones go to
the workspace's built-in `Documents` linked folder, and documents in linked folders are
indexed by heading (`key-office-host --extract`, key-index) so search hits and `[[` links open
them at a section (`key://file/<id>#heading:<slug>`, `ui/reveal.ts`). A library
source whose file is a document is that source in its tab (`key://source/<id>#heading:<slug>`,
indexed by heading by key-index and read again once the writing pauses). A new document is
named after its first line and its file follows it until the user names it. The editor's status
items (page, words, proofing, view buttons, zoom) are in the window's status bar, not under the
document (`HostIntegration.statusBar`, `useStatusSlot` in `renderer/status-bar.tsx`). Print goes
through the system's print panel (the kernel's `src/main/document-print.ts`), Info is the
inspector's Document section (`ui/DocumentInfo.tsx`). Quitting ends key-office-host cleanly
(`OfficeHost.shutdown`, from the plugin's stop); a crashed engine restarts and each tab reopens
its document (from its recovery copy when it had unsaved changes). Citations are the notes' own
pieces (`ui/integration.ts`), through the citations' seams. The host and UI are Key's code:
change them here (`npm run dev:docx -w @key/electron` and `dev:pptx` are the browser harnesses,
`cargo test --manifest-path plugins/org.key.office/crates/key-office/Cargo.toml --workspace` the
host's tests). Engine changes go to the forks as small commits with a test, never into the
submodule checkouts here (`vendor/README.md`); both forks pin one craft-libs revision. Excel
files are listed and linked, preview with Quick Look and open in their default app
(docs/office/office-architecture.md).
