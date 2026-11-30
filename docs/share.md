# Share

Key has one way to send, export and copy any content: a **Share** button in the same place on
every tab, the same popover behind it, and a provider per content type that decides what goes in
the popover. Code: `apps/key-office/apps/key/src/renderer/share/` (registry, providers,
popover) and `src/main/share.ts` (the macOS share sheet and the temporary copies it shares).

## Inventory: what existed before

| Where | What it offered | Now |
| --- | --- | --- |
| File menu | Print Document…, Print Presentation ›, Export Document ›, Export Presentation › | Kept: they run the same main functions that Share runs. **Share… (⌥⌘S)** added |
| Go menu | Copy Link ⌘L, Copy Reference ⌘⇧C, Copy In-Text Citation ⌘⇧A, Send To… ⌘⇧S | Kept: they act on the selection. Share's Copy section shows the same shortcuts |
| Tab menu (main) | Documents: Export As ›, Save As…, Print…, Show in Finder, Copy Link. Browser tabs: Open in Default Browser, Copy Link | **Share…** first. Only Save As… (documents) and Open in Default Browser (web) are left beside it |
| Office ribbon, strip end | Primary "Share" pill → `ui.backstage {page:"export"}` → a native menu of formats | Dropped inside Key (`HostIntegration.shareInChrome`). Any File › Export request from the engine opens Key's Share popover |
| Item context menu (`item-ui.tsx itemMenuEntries`: library rows, sidebar items, links, cards, multi-selection) | Copy link(s), Copy reference, Copy in-text citation, Export highlights…, Rename files…, Send to canvas or note… | **Share…** added in the Copy group. Export highlights… moved into Share. The quick copies stay, with their shortcuts |
| Collection menu (`CollectionTree.tsx`) | Copy bibliography, Export highlights… | Export highlights… replaced by **Share…** (references, highlights, bibliography). Copy bibliography stays |
| Library multi-selection panel (`SelectionPanel.tsx`) | Copy references, Copy in-text, Copy BibTeX, Export… | Unchanged. It is the selection's own panel, and its actions are the ones Share runs |
| Inbox selection, Inspector, web results, search popup | Copy reference/citation/BibTeX buttons | Unchanged: in-place shortcuts on items that aren't library tabs |
| Source page, linked file view, linked folders | Show/Reveal in Finder buttons | Unchanged. Share's More section has Show in Finder too |
| Reader selection toolbars (PDF, web page, reading mode) | Copy, Cite (quote with its source) | Unchanged: these act on a text selection, not the content |
| Export references sheet (`BiblioSheets.tsx`) | BibTeX, BibLaTeX, RIS, EndNote XML, EndNote (.enw), CSL-JSON, CSV, TSV, Keep exported | Share › Export as › References… opens it |
| Export highlights sheet (`markdown-export.tsx`) | Markdown for a selection or collection | Share › Export as › Highlights… opens it |
| Feeds (OPML), database search strategy/report, review exports (review file, CSV, PRISMA, plots, bundle) | Their own Export buttons | Unchanged: these belong to their tools and are not content a tab shares |
| macOS share sheet | Not used anywhere | Share › Send a copy (Electron `ShareMenu`) |
| Annotated PDF export | Doesn't exist: highlights live in Key's sidecar store | Gap (see below) |
| Printing a library PDF | No way | Share › More › Print… (the system print panel, `document-print.ts`) |

## Placement: the tab strip, beside Split Right

Every editor group's tab strip ends with its layout controls. Share sits first in that cluster,
immediately left of Split Right: `[tabs …] [Share] [Split]`.

Why there:

- It is the only chrome every content type has. A PDF and a web page are native views with
  their own toolbars. A document has the ribbon. A note, a source, an entity page, the library
  and a canvas each have a different header, and some have none. A Share button inside each view
  would sit in a different place for each type. The tab strip looks the same for all of them.
- It is where macOS puts Share: the toolbar's trailing end, as in Safari, Finder, Preview and Pages.
- It belongs to a group, so with groups side by side each one shares its own tab.
- It doesn't crowd any view's own controls. c-fix's Citations entry stays in the bottom bar,
  ribbon2's compact/full toggle stays at the ribbon's end, and the ribbon's own Share pill is
  dropped inside Key, so office tabs don't show two Share buttons.

The button is dimmed when the tab has nothing to share (Home, search, a review). Its tooltip
then says so.

## Opening it

- **Button**: the popover opens under it, right-aligned to the button.
- **⌥⌘S / File › Share…**: Share for the focused tab, or for the focused list's selection. It
  opens under that tab's button. ⌘⇧S was already taken twice (Save As and Send To). ⌥⌘S is free
  in Key, in the office editors (the ribbon's command catalogues and the engines' keymaps), in the
  PDF reader and in Word's defaults.
- **Context menus**: Share… in a tab's menu, an item's menu (one item or many) and a
  collection's menu. The popover opens where the menu was.
- **Office engine**: File › Export from the editor (`host.file({ page: "export" })`) opens the
  same popover for the document.

## Anatomy

```
┌──────────────────────────────────┐
│ [icon] Title                      │  what is shared: kind icon, title, kind · file or host
│        PDF · interaction.pdf      │
├──────────────────────────────────┤
│ Send a copy                       │  tiles: the macOS share sheet (Mail, Messages, AirDrop…)
│  [PDF file] [Link to the PDF]     │
├──────────────────────────────────┤
│ Export as                         │  rows: a copy in another format, saved where you choose
│  PDF…   Word Document…  Markdown… │
│  › More formats (4)               │  progressive disclosure: the rest of the list
├──────────────────────────────────┤
│ Copy                              │  rows with their shortcuts
│  Copy link              ⌘L        │
│  Copy reference         ⌘⇧C       │
├──────────────────────────────────┤
│ More                              │  Print…, Show in Finder, Open in Default Browser
└──────────────────────────────────┘
```

- The sections always appear in the same order, and an empty one is left out.
- The first action takes the focus. Arrow keys, Home and End move between actions, Return runs
  one, and Escape or a click outside closes the popover.
- The popover closes before its action runs, so a save panel, a sheet or the share sheet takes
  over cleanly.
- It looks like Key's menus: an opaque raised panel, 12px corners, the pop shadow and the deeper
  accent highlight. Colours come only from `--kx-*` tokens, so light and dark both work.
- Over native views (PDF, web) it uses the global-overlay frames, as the status bar's popovers do.

## Per type

| Kind | Send a copy | Export as | Copy | More |
| --- | --- | --- | --- | --- |
| PDF (reader) | PDF file. For a web PDF: link to the PDF | References…, Highlights… | Link, reference, in-text citation, BibTeX | Print…, Show in Finder, Open in Default Browser (web PDF) |
| Source page / one source | Original file, web address | References…, Highlights… | Link, reference, in-text, BibTeX | Print… (PDF), Show in Finder |
| Several items (library rows, selection) | Their files | References…, Highlights… | N links, references, in-text, BibTeX | |
| Note | Markdown file | Markdown… | Link, Copy as Markdown | |
| Word document | Word file (the saved file, or a copy of a new one), PDF | Every File › Export format (PDF, Word, Markdown first; ODT, RTF, Web Page, Text behind More formats), then Export for Zotero / Word / Plain citations when listed | Link (its source or linked file) | Print…, Show in Finder |
| Presentation | PowerPoint file, PDF | Every File › Export Presentation format (PDF and PowerPoint first) | Link | Print… (slides; notes pages and handouts behind More), Show in Finder |
| Web page (browser tab) | Link | | Copy address | Open in Default Browser |
| Linked file | The file | | Link | Show in Finder |
| Collection | | References…, Highlights… | Bibliography | |
| Library (nothing selected) | | References… (the whole library) | | |
| Canvas, person, venue, topic, tag | | | Link | |

Copies made only to be shared (a document's PDF, a note's Markdown) are written to
`$TMPDIR/key-share/share-*`. Each one is removed 10 minutes after its share sheet closes, since
Mail and AirDrop read the file after the sheet is gone. Whatever is left is removed when Key quits,
and older leftovers are swept when Key starts. Files that already exist (a PDF, a saved document)
are shared as they are. A document's typed changes are saved first.

## Adding a type

```ts
import { registerShareProvider } from "renderer/share/registry";
registerShareProvider("my-kind", (target) => ({
  export: [{ id: "csv", label: "CSV…", icon: "table", run: () => bridge().tabAction("my-export", { id: target.viewId }) }],
  copy: [{ id: "link", label: "Copy link", icon: "link", run: () => copyItemLink(target.items!) }],
}));
```

- `"*"` registers for every kind. A kind's own providers come first, and a repeated action id is
  dropped.
- Providers only describe actions. Each action runs an existing command (a main tab action, an
  office action, a store command or a sheet), and the exporting itself stays in Rust or main.
- Teach `targetForView` (share.ts) which views are the new kind. If main or the library knows
  more about the target (a file, formats), mark it `unresolved` and complete it in `resolveTarget`.
- Office actions that export show up through `share-info`'s `exportActions`. Today that is
  `document.exportFor` (target zotero, word or plain), unless File › Export already lists that
  variant.

## Verification

- `src/renderer/share/share.test.ts`: registry order, de-duplication, error isolation, targets
  for every view kind, and each provider's sections.
- `src/main/share.test.ts`: safe names and links, copy lifetime, sweep and clear, and the share
  sheet's test recording.
- `scripts/smoke-share.cjs` covers:
  - PDF: Share from the tab strip, then Copy link.
  - Note: File › Share… (⌥⌘S), then the Markdown file to the share sheet.
  - Word document: no ribbon Share, More formats, then the PDF copy to the share sheet.
  - The tab menu's Share….
  - Light and dark screenshots go to `KEY_SHARE_SHOTS`.

## Gaps

- **Annotated PDF**: there is no Rust export that writes highlights into a PDF copy. When one
  exists (for example a `library_export_annotated_pdf` command), it becomes a Send a copy tile
  and an Export as row in `pdfProvider`.
- **Reviews, databases, search and Home**: no Share yet. Reviews keep their own export menu
  (review file, CSV, PRISMA and plots). A review provider could list those exports once they are
  reachable without the review page mounted.
- **Linked-folder menus** (the files agent's area) don't offer Share… yet. One `openShare` line
  per menu would add it.
- **Outside macOS**, Send a copy reveals the file in its folder instead of showing a share sheet.
