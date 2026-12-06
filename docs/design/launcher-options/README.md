# Launcher, first-run setup and menu bar: options

Status, 6 December 2026: **launcher B and menu bar B are chosen. First-run setup is still open.**
Nothing here is built into the app.

Settled for setup so far: the browser gets its own screen, and skipping it is discouraged by
saying what it is for (Key fetches full texts through it). The AI screen says what Key's AI does
(extracts and classifies into your own fields) and how it differs from the Agent.

- [index.html](index.html): the clickable prototype. The bar at the top switches between the
  three surfaces, the options of each, a state, and light or dark. Notes and a recommendation
  sit under each mockup. All names, counts, release notes and copy are samples.
  Deep links: `index.html#surface=onboard&opt=a&step=5&theme=dark`,
  `#surface=tray&opt=b&state=work`, `#surface=launcher&opt=b&q=prereg`.

| Surface | A | B | C |
| --- | --- | --- | --- |
| Launcher | Workspaces and a detail pane | One field first | A briefing for one workspace |
| First-run setup | The full flow: 16 candidate screens in five chapters, with a step map under it | One page, any order | Three questions, then the real window with a corner card |
| Menu bar | A menu | A panel | A bar |

## How it is made

- `base.css` holds Key's `--kx-*` tokens (teal accent) copied from `native.css`, and the shared kit.
- `icons.js` is generated from `assets/icons/key-icons.json`; the logo is drawn from
  `assets/logo/README.md`.
- `engine.js` is the mini-demo player of `docs/design/help-options`, unchanged in behaviour.
  `demos.js` and `scenes.css` hold the loops: that prototype's scenes (highlight, cite, add,
  search, links, palette) plus new ones for Word, LibreOffice, the browser extension, Overleaf,
  Zotero, EndNote, following and quick capture. `checkDemos()` runs on load.
- The marks of other products are stand-ins drawn for this mock.

## What must survive (from today's code)

- **Launcher:** the workspace list with search, Open and Open in New Window, the row menu
  (Show in Finder, Rename, Customise, Move, Remove), Folder missing with Locate, New workspace,
  Open folder as workspace, Import from Zotero, the sheets, dropping a folder, the banner for
  files waiting for a workspace, Settings (when Key opens, appearance), Acknowledgements, version.
- **Setup:** library name, place and colour; Import from Zotero and Add files; the on-device
  models choice; appearance; Skip; running it again from Settings.
- **Menu bar:** Quick Capture, Search Everything, recent workspaces, Workspaces, Quit Key.

## Open questions

- GitHub and "What is the work?" have nothing behind them in Key today. Safari has no extension.
- The launcher's detail and the menu bar's status need a saved summary per workspace; today only
  the source and note counts are saved.
- Release notes do not exist yet; "What's new" depends on them.
- Setup forgets its step when Key quits; a longer flow has to resume.
