# Keyboard coverage audit (2026-11-30)

The registry contains shell/navigation/create/settings and selection actions, all note
slash-block actions and core inline formatting, the DOCX/PPTX engines' complete
`commandList` (labels, locations, portable shortcuts and live enabled checks), and PDF
find/reading/zoom/panel actions. Multiple editor tabs share stable ids and run only on
the last focused visible editor; native PDF catalogues are proxied into the shell
palette with an owning-view requirement. Changing an editor shortcut suppresses its
old local binding. No editor package keymap was rewritten.

Navigation adapters cover the library, Inbox, workspace/linked-folder tree, collection
tree, shared virtual list/table/grid, saved-page reader (including its sandbox frame),
and PDF/reflow readers. Arrow keys remain available with Vim disabled. Vim currently
supports j/k/h/l, counts, gg/G, v selection, / and colon palette; delete/copy operators
are implemented only on surfaces that explicitly provide those operations. It never
synthesizes text-editing defaults in a contenteditable field.

## Open coverage, requiring further implementation

- Rich-text Vim normal/insert modes and text operators in notes, DOCX/PPTX. The office
  input sink owns the queued key/patch path and clipboard fallback; an adapter must use
  that queue and prove ordering, IME, undo granularity and clipboard behavior headlessly.
- Canvas and review commands, source details/import/metadata actions, database toolbar,
  schema and cell actions, and remaining application tab/window/file menu verbs need
  explicit stable specs. Their existing keyboard behavior remains, but those actions
  are not yet all remappable. Do not claim complete “every action” coverage.
- Context-menu and toolbar labels still have legacy shortcut strings. Each should use
  the registry's effective binding as it is converted; only the palette, keyboard sheet,
  hints and migrated native menus are currently derived from it.
- A1/A2/A4's new surfaces are absent in this branch. They must register through
  `commands/registry.ts` (`registerCommand(spec)`, returning a disposer). The renderer
  catalogue is not the action catalogue: domain operations stay in Rust or their current
  library/office bridge functions.

Screenshots cannot establish native menu accelerator delivery, cross-WebContents focus,
real-system clipboard permissions, IME composition, or behavior on non-US keyboards.
These remain explicit integration checks; the headless tests exercise grammar,
platform matching, execution guards, adapters and mocked menu/reader routing.
