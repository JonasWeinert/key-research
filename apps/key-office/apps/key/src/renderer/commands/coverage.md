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

- Rich-text Vim in notes, DOCX and PPTX is done (`renderer/vim/`, docs/keyboard.md): the
  office adapter uses the canvas's input queue (barrier ops), with ordering, IME, undo and
  clipboard tests. Real-keyboard, non-US-layout and native-focus checks remain manual.
- Canvas keyboard actions are focused-surface commands (`canvas.*`: undo/redo, select
  all, group/ungroup, duplicate, zoom, delete, copy cards, unfold a source, add), run by
  the same functions as the canvas's own key handler, so they are in the palette and
  remappable. ⌘Y redo, arrows, tool letters, Space, Return and Escape stay local (⌘Y
  would clash with Quick Look; the rest are gestures and modes). Review screening keys
  are each review's own (its protocol's shortcuts and label keys) and stay there; review
  data calls are typed `library.review.*` actions. Source details/import/metadata
  actions, database toolbar, schema and cell actions, and remaining application
  tab/window/file menu verbs still need explicit stable specs. Their existing keyboard
  behavior remains, but those actions are not yet all remappable. Do not claim complete
  “every action” coverage.
- Context-menu and toolbar labels still have legacy shortcut strings. Each should use
  the registry's effective binding as it is converted; only the palette, keyboard sheet,
  hints and migrated native menus are currently derived from it.
- Reconciled A1/A2/A4 registrations now use A5's registry: focused media/image/video,
  file editor, folder-terminal/run command intents, note citation insertion and browser
  worker clip/citation commands. The worker bundles the exact registry and shared browser
  descriptors; native browser accelerators remain browser-owned. Focus-scoped registrations
  preserve owning-tab routing and palette targets. Domain operations stay in Rust or the
  existing bridge. Concrete terminal/run UI is tracked in A9 item 4.

Screenshots cannot establish native menu accelerator delivery, cross-WebContents focus,
real-system clipboard permissions, IME composition, or behavior on non-US keyboards.
These remain explicit integration checks; the headless tests exercise grammar,
platform matching, execution guards, adapters and mocked menu/reader routing.
