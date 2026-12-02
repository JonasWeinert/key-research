# @key/office-kit and @key/docx-ui: module map

The office editors share one frame, `@key/office-kit` (`plugins/org.key.office/ui/office-kit/src`);
`@key/docx-ui` (`plugins/org.key.office/ui/docx-ui/src`) and `@key/pptx-ui` (`plugins/org.key.office/ui/pptx-ui/src`) are what is
Word's and PowerPoint's on top of it. The seams are the kit's `engine/protocol.ts` (the shared
host contract; each editor adds its own commands to `HostCommands` by declaration merging, as
docx-ui's `engine/protocol.ts` does), `engine/client.ts`, `host/integration.ts` (what Key
supplies) and `state/editor.ts` (`EditorController`, its snapshot and hooks, and
`EditorRegistry`). Change those additively.

Each editor kind has a registry (`new EditorRegistry(kitRegistry)`: docx-ui's `docxRegistry` in
`state/editor.ts`) that its dialogs, panes, `ui.*` commands, ribbon groups and input dialogs go
into, and that names its ribbon (`registry.ribbon`, a `RibbonSpec`: tabs, contextual tabs, Quick
Access Toolbar, the strip's buttons), its citation target (`registry.citationTarget`) and the
pane column's accessory. Lookups fall back to `kitRegistry`, which holds the kit's own `ui.*`
commands (the ribbon's, the canvas's). docx-ui's `state/editor.ts`, `dialogs/shared`,
`dialogs/b/kit` and `panes/kit` bind the kit's helpers to `docxRegistry`.

A host can draw panes itself (`HostIntegration.panes`, by pane id, in the editor's pane column)
and the card over cited works (`CitationProvider.showWork`); both read and drive the document's
citations through `citationsApi(editor)` (`citations/api.ts`). Key draws the Citations pane and
the card with its readers' reference list and citation card; the built-in ones stay for the dev
harness and hosts without them.

A host that manages files itself (Key) sets `HostIntegration.file`: no File tab, and every File
page request goes to it first (`backstage/host-file.ts`); a page it hands back shows alone.

| Package › folder | What |
|---|---|
| kit `engine/` | Shared protocol types, client, WebSocket transport (dev) |
| kit `state/` | `EditorController`, `EditorRegistry`, hooks |
| kit `canvas/` | `DocumentView`/`CanvasView`: virtual page list or one page at a time (`single`: a slide on its pasteboard), tile cache, caret/selection/handles overlays, pointer, scroll/zoom, rulers, `InputSink` (hidden textarea: typing, IME, clipboard, keys), `ThumbStore` (page thumbnails for lists) |
| kit `ribbon/` | The ribbon framework: tab strip, groups that fold, controls (buttons, split buttons, toggles, galleries, font/size boxes, colour pickers), menus, popovers, tooltips, keytips (Alt/⌥ badges), command search ("Tell me"), Quick Access Toolbar, the status bar's frame (`status.tsx`) |
| kit `icons/` | Key-style icon set for every ribbon command |
| kit `dialogs/` | Dialog kit: `Sheet`, fields, colour, units, prompts, child dialogs (`index.ts`), and the form kit (`form.tsx`) |
| kit `dialogs/shared/` | Dialog bodies Word and PowerPoint share, each with a binding interface and `register…Dialog(registry, id, binding)`: Font, Paragraph, Tabs, Language, Find / Replace, Symbol, Link, Date and Time, Paste Special, Insert Chart / Change Chart Type / Chart Data, SmartArt. docx-ui's `dialogs/a/*` and pptx-ui's `dialogs/shared/*` are the bindings |
| kit `panes/fill-line.tsx`, `panes/threads.tsx` | Fill and line editors (Format Shape) and comment threads, shared by both editors' panes |
| kit `dev/sweep-kit.mjs` | The headless UI sweep's framework (Playwright, error capture, layout checks, ribbon/dialog/pane walkers, the matrix); docx-ui's and pptx-ui's `dev/sweep.mjs` add their contexts |
| kit `panes/` | Pane column (`column.tsx`) and pane building blocks (`kit.tsx`) |
| kit `citations/` | `@` trigger (several works with `;`), finder bridge, citation bubble, hover cards, the Citations pane, bibliography, refresh; format-free behind `CitationTarget`; `registerCitations(registry, {tab, after})` |
| kit `dev/host-plugin.ts` | Starts `key-office-host --dev-ws` for the dev harnesses |
| docx `ribbon/` | Word's tabs and contextual tabs (`tabs/`), its `RibbonSpec` (`spec.tsx`), mini toolbar and context menus (`Overlays.tsx`), status bar |
| docx `dialogs/` | One file per dialog, registered with `registerDialog` |
| docx `panes/` | Navigation, Styles, Comments, Reviewing, Selection, Proofing, Thesaurus… (`registerPane`) |
| docx `backstage/` | File: New, Open, Info, Save As, Export (PDF), Print, Options |
| docx `citations/` | The DOCX citation target (`cite.*` host commands) and the References › Citations group |
| docx `DocxEditor.tsx` | Top-level component composing the above |
| docx `index.ts` | Public exports |
| pptx `engine/deck.ts` | Reads the PPTX back-end's patches (`engine/protocol.ts`, the host's contract) onto the kit's: slides, sections, current slide, notes, feedback; the deck's own view kept in `view.extra.deck` |
| pptx `state/` | `PptxController` (the kit's controller on `pptxRegistry`, plus the deck and the chrome: Normal / Slide Sorter / Reading View, notes pane, zoom shown), the views and slide commands DeckCraft leaves to its front end (`commands.ts`) |
| pptx `canvas/SlideView.tsx` | The current slide on its pasteboard: the kit's `CanvasView` in `single` mode, fit to the window until the user zooms; tiles cover the slide's `extent`, so shapes reaching off it show on the pasteboard |
| pptx `canvas/overlays.ts` | What the host sends that the kit doesn't draw itself, as decorations: selection quads on turned text, input-method underlines, drag feedback (smart guides, marquee, the shape or freeform a drawing tool draws, connection sites, ink), gridlines at the host's spacing and the drawing guides (View › Guides). The kit draws turned carets (`x2/y2`) in the text's colour |
| pptx `dialogs/` | `shared/` binds the kit's shared bodies to DeckCraft's commands; `design/` (Slide Size, Header and Footer, Insert Table, theme colours and fonts, Photo Album, transition and animation Effect Options, Set Up Slide Show, Custom Shows, Slides from Outline, Reuse Slides, Grid and Guides, Trim, Insert Zoom, Icons) and `format/` (Size and Position, Alt Text, Columns, Bullets and Numbering, Replace Fonts, Accessibility, renames, Comment, Action Settings, master placeholders, Compress Pictures, chart elements, Media Options, Thesaurus, SmartArt text) are PowerPoint's. Each folder maps commands run without their input to its dialogs (`registerInputDialog`) |
| pptx `panes/` | Format Shape (Shape, Text and Picture options from the patch's shape state), Format Background, Selection, Animation (timeline), Comments; Design Ideas stays off (`designer.ts`) |
| kit `proofing/` | What both editors' proofing shares: the host's languages (`proof.languages`), the context menu's proofing rows and the Language menu, the status bar's proofing and language items, the Spelling & Grammar pane (`registerSpellingPane` on an editor's `SpellingSource`, F7 / ⇧F7) and Custom Dictionary (`proof.dictionary`). See [proofing.md](proofing.md) |
| docx `proofing/` | The kit's Spelling & Grammar pane on WordCraft's `review.spelling` walk, the context menu's actions, the status bar's count |
| pptx `proofing/` | Spelling and grammar marks from `patch.proofing` as squiggles, their context menu rows (the kit's, on `proof.suggest/replace/ignore/learn`) and the status bar's count; the kit's Spelling & Grammar pane walks `proof.list` (`dialogs/format/spelling-source.ts`). See [proofing.md](proofing.md) |
| pptx `notes/` | Speaker notes as the host's notes story (`notes.view/render`, `pointer.* {story: "notes"}`, a second input sink): caret, selection, IME and marks over its picture, on the pane's paper in Key's theme (automatic-colour text in the theme's ink, `notes.view {ink}`; the notes' own colours kept) |
| pptx `rail/` | The slide rail (virtualised, sections, drag to move, ⇧/⌘ selection, context menu), slide pictures by slide id (`thumbs.tsx`) |
| pptx `notes/`, `sorter/` | The notes pane under the slide; Slide Sorter |
| pptx `ribbon/` | PowerPoint's tabs and contextual tabs from DeckCraft's command locations (`tabs/`, checked by `tabs.test.ts` against the registry fixture; `format-state.ts` reads the selection's format state for pressed and checked controls), galleries from the deck and the engine (themes and variants in the deck's colours and fonts from `design.themes`/`design.variants`, quick styles in its scheme, `transition.list`, `animation.list`, layouts by master, chart types and diagrams in DeckCraft's names, picture styles and recolours), its `RibbonSpec`, the slide's context menu, status bar. Shapes, Text Box and Freeform pick a drawing tool (`tool.select`): the user drags it out on the slide |
| pptx `PptxEditor.tsx` | Opens the deck (requests without a `doc` name `format: "pptx"` or a `.pptx` file) and lays out the views. Key loads it as its own chunk when the first deck opens (`renderer/office/DocumentPane.tsx`, `React.lazy`) |

## Fidelity reference

For decks it is DeckCraft's (`vendor/key-pptx/crates/ui-egui/src`). For DOCX, the egui front end in `crates/ui-egui/src` is the behavioural reference: `ribbon/*.rs` for tabs,
groups and controls; `dialogs/*` for dialogs; `canvas/*` for pointer and caret behaviour;
`keys.rs` for keyboard handling; `app/commands.rs` for `ui.*` commands. Port behaviour, not
look: the look is Key's (tokens from Key's `native.css`, Key's design-system controls, icons in
Key's glyph style), while the ribbon's layout stays close to Word's for familiarity.
