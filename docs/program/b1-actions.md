# B1. Every action one function; every UI piece a component

Wave B, stream 1. Read `docs/program/README.md` (rules, "Wave B in one paragraph"),
`docs/office/actions.md` (the pattern this generalises), `apps/key-office/CLAUDE.md`, and the
keyboard registry (`apps/key-office/apps/key/src/renderer/commands/`, `docs/keyboard.md`).

## Goal

1. **One action catalogue for all of Key.** Every action anyone can take is one typed function
   with a name, a description, JSON Schema for its input and output, and the contexts it
   applies in: library and store edits, database applies, notes, files, citations, imports,
   and UI actions (open a tab, switch tabs, focus a pane, scroll a reader to a highlight or a
   page, select a row, open a sheet). One catalogue lists them all; the UI, the command
   registry, menus, the CLI, the local API and the MCP server (B2, B3) all call it.
   - Data actions are Rust (key-desktop-host, key-store, key-library): they wrap the existing
     `store_*`/`library_*` commands rather than duplicating them. The office actions
     (`key-office-actions`, `main/office-actions.ts`) join the same catalogue as they are.
   - UI actions are run by the renderer, but are registered in the same catalogue with the same
     spec shape, so a caller outside the window (API, MCP, CLI) can run them: the main process
     routes them to the right window and returns the result. They take explicit parameters
     (ids, anchors) and never read hidden UI state; "current" things are an explicit
     `context` action (`ui.context`: windows, tabs, focused item, selection).
   - A5's command registry: every command's `run` becomes a catalogue call. Menus, palette,
     context menus and toolbar buttons call the catalogue, not their own handlers.
2. **No duplicated logic, modular UI.** Find logic that exists twice (in TS and Rust, or in
   two TS places) and keep one. Find UI that is built twice (buttons, menus, list rows,
   popovers, sheets, toolbars, empty states, inspectors) and make it one component in
   `packages/design-system` or the renderer's shared components, used everywhere.
3. **Finish the keyboard audit** left open by A5 item 12 / A9 item 3 (see `docs/keyboard.md`
   and `renderer/commands/coverage.md`): canvas, review and database actions get commands, and
   the rich-text editors get Vim adapters. This falls out of item 1.

## Zero regression and zero visual change

This is a refactor. Nothing the user sees or does may change, except that more actions get
keyboard shortcuts.
- **Before changing any UI code**, build visual baselines: every existing specimen
  (`npm run specimen:shots -w @key/electron`, the database specimen, and any you add) plus new
  specimens covering the main app views you will touch (library list and inspector, PDF
  reader toolbar, notes editor, canvas, settings, sheets, menus, the database views). Store
  the baseline PNGs under `/tmp/key-baselines/` and commit the list and the script.
- Add a pixel-diff check (`npm run specimen:diff`) that compares new captures with the
  baselines and fails on any changed pixel beyond antialiasing noise; list every intended
  difference explicitly in this plan if there is one (there should be none).
- Every refactor commit keeps `npm run typecheck`, the vitest suites and the Rust tests of what
  it touched green. Behaviour tests come before the refactor where coverage is thin.
- Headless Chrome cannot launch inside your sandbox: write the capture and diff scripts, run
  what you can, and note in "Progress" what the reviewer must run outside (they will run it).

## Item 0

Investigate (where actions live now: renderer handlers, `bridge()` calls, `main/` IPC handlers,
host dispatch, the office actions; where UI is duplicated), then write below: what exists, the
catalogue design (spec type in Rust and its TS mirror, naming such as `library.source.update`,
`ui.tab.open`, how UI actions are routed, how results and errors look, versioning), the
migration order (by area, smallest first), the baseline approach, and a checklist of 15 to 25
concrete items each with its test, under `## Checklist`. Commit it and tick item 0.

## Checklist

- [ ] 0 Investigate and write the plan and checklist above this heading's replacement.
