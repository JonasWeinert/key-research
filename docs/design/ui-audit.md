# UI audit against the UI standards

This audit applies the rules in `docs/design/ui-standards.md`. It covers every surface in
`npm run specimen:shots -w @key/electron` (45 surfaces, light and dark, 1200×900 unless noted).
It also covers extra captures of the library, inspector, settings, sheet, canvas and PDF
toolbar at pane widths of 900, 1440 and 2560px, with row hover and selection.

The audit was done on 2026-11-30, on `wave/ui-standards`, which was cut from `wave/b1-actions`.

Each finding has a status:
- **Fixed**: fixed in CSS on this branch.
- **TSX**: needs a markup or logic change, listed at the end, for after B1 item 18.
- **Other codebase**: lives outside the renderer (the browser extension or the citation site).
- **db-ux**: belongs to the database views, which the db-ux stream is reworking.

## App-wide (all renderer CSS)

| Finding | Status |
|---|---|
| Spacing used 30 distinct px values. 3, 5, 7, 9, 10, 11, 13, 14, 15, 18 and 22px were common (10px alone 331 times). | Fixed: about 2,840 lines in 85 files were moved onto the 4px grid, with 2px and 6px half-steps (vertical ties round down, horizontal ties round up). |
| Font sizes used 25 values, including half pixels (11.5px 134 times, 12.5px 79 times, 10.5px, 13.5px). | Fixed: every chrome font size is now a `--kx-font-size-*` token on the macOS scale (10, 11, 12, 13, 15, 17, 22 and 26). Reading mode, canvas content, notes and DOCX keep their own typography. |
| Radii used 23 values (1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 24 and more). | Fixed: every radius is a `--kx-radius-*` token (2, 4, 6, 8, 12, 16 or pill). |
| Content rows had rounded hover and selection boxes: the library list, search hits, library hits, inspector rows, "Linked from" rows, the tag manager tree, source page property rows, the launcher's workspace list and the review picker. | Fixed: each is now a full-bleed band. The check flags any new one. |
| Shell design-system sizes (`--key-ui-*`) were separate numbers from the native ones. | Fixed: they now map onto the `--kx-*` scale. |
| No shared row, header, toolbar or field-row component existed. | Fixed: added `List`, `ListRow`, `SectionHeader`, `Toolbar` and `FieldRow` to `@key/design-system`. Adopting them is TSX work, listed below. |
| Not covered by any specimen: sidebar, tab strip, status bar, home, search page, tag manager, review screens, onboarding and launcher. | The CSS normalisation applies to them, but none were captured. Add specimens for them (see the end). |

## Library list (`library-list`, `app-menu`)

| Finding | Status |
|---|---|
| Hovered and selected rows were inset rounded boxes (12px side margin, 8px radius). | Fixed: full-bleed 58px bands, with content on the 20px gutter shared with the header. |
| The view-mode segmented control rendered three empty boxes. Its icon buttons are now design-system buttons, and the default button padding (8px 16px) squeezed the 15px SVGs to zero width. B1 regression. | Fixed: `.kx-segmented > .kui-button` is 28×22 with no padding and `flex: none` icons. |
| Group and Sort became 32px bordered, shadowed buttons beside 28px search and Add controls. B1 regression: `kui-button` won over `.kx-control`. | Fixed: quiet 28px toolbar controls again. |
| At 900px, "Add web or media…" wrapped onto two lines. | Fixed: buttons beside the search field do not wrap. The search field gives way. |
| The Tags chip sits on a row of its own under the filters at wide widths. | TSX: move it into the facet bar, as it already is at narrow widths. |
| The trailing date column has no fixed width, so the dates do not align when badges differ. | TSX or CSS after B1: give `.kx-row-end` a grid with fixed columns. |
| Menu ("Source actions"): it meets the menu standard and is the reference surface. The specimen's trigger tooltip overlaps the menu. | Specimen artefact only. |

## Source inspector (`source-inspector`)

| Finding | Status |
|---|---|
| The Authors and Tags facts rendered every ", " separator as its own grid row (", Lee Chen", ", to read"). | Fixed: the label column is positioned and values flow inline. |
| The DOI link was the browser-default blue and underlined. | Fixed: accent text with no underline. |
| The fact labels (x=17) did not line up with the card text (x=25). | Fixed: both are on a 12px inset. |
| The two `.kx-inspector-actions` rules stacked: about 36px of empty space between the action buttons and the summary. | Fixed: one 12px step inside the inspector card. |
| The Notes preview runs the note's heading into its body ("Reading notes Sleep and memory…"). | TSX: the excerpt drops block boundaries. Keep headings on their own line, or drop them. |
| The highlight's "p. 1" is set in the serif quote font. | TSX/CSS: the page label belongs in UI type. Its class is shared with the quote. |
| The title bar is centred on the window, not the pane, so "Journal article" sits off-centre over the inspector. | TSX (layout of the page header). |

## Settings (`app-settings`)

This is the reference surface for forms and source lists.

| Finding | Status |
|---|---|
| The help button beside "Applies to Key on this Mac" had its focus ring clipped into two blue brackets by the line's `overflow: hidden`. | Fixed: `overflow: clip` with a 4px clip margin, and 4px space before the button. |
| The help button takes initial focus when Settings opens. | TSX: initial focus belongs on the search field or the first section. |
| Dividers in the Reading group run full width, not from the text inset. | Can stay. A grouped `FieldRow` adoption will inset them. |

## Add sheet (`app-sheet`)

| Finding | Status |
|---|---|
| The reference managers were five floating shadowed cards with 6px gaps. | Fixed: one grouped inset list with hairline dividers and 8px outer corners, as in System Settings. |
| The drop zone fills the whole right column (about 560px tall) for one icon and two lines. | TSX: size the drop zone to its content, or give the column a quieter layout. |
| "Add" is shown disabled and faded at full size before anything is typed. | Can stay (standard macOS behaviour). |

## Notes editor (`notes-editor`)

| Finding | Status |
|---|---|
| Document content, exempt from the type scale. The chrome around it is fine. The callout's 8px radius and green tint match the content style. | No change. |

## Canvas (`canvas`)

| Finding | Status |
|---|---|
| At a pane width under about 1000px, the floating tool palette ran into the zoom control. | Fixed: container query. The palette moves to the leading edge and the zoom control stacks above it. |
| Toolbar fonts in `canvas.css` are raw px. The file was left out of the type normalisation because it also styles node content. | Remaining: split chrome from content rules in `canvas.css`, then tokenise the chrome. |
| The 30px tool buttons are off the 28px control height. | Remaining. It goes with the split above, and changes the palette's look. |

## PDF reader toolbar (`pdf-toolbar`)

This is the reference surface for floating toolbars. It now uses the token radii and spacing, a
pixel or two tighter than before. There are no findings.

## Command palette and hints (`command-palette`, `command-hints`)

| Finding | Status |
|---|---|
| "Nothing matches" shows under a full command list when the query is empty. `SearchSections` falls back to that text when `empty` is `null`. | TSX: `search-sections.tsx` should render nothing when `empty === null`. |
| The footer hints end each item with a dangling "·" separator. | TSX: join the separators, rather than appending one to each item. |
| Rounded inset selection: correct for a palette (exempt). | No change. |

## Keyboard settings (`keyboard-settings`, `keyboard-conflicts`, `keyboard-navigation`)

The page around the keyboard settings comes from the specimen host. The real Settings window
hosts the same component.

| Finding | Status |
|---|---|
| Rows are 24px with 10px meta under each title, which is dense but legible. Clear and Reset are 20px text buttons next to a 22px keycap field, so their heights do not match. | Remaining: one 22px height for the keycap and buttons (`keyboard.css` belongs to the A5 commands code that B1 is migrating; change it after B1). |
| In the specimen host's table, the sticky header overlaps the first visible row ("Research project 089" shows through). | Specimen host only (`commands/specimen.css`). |

## Files (`file-*`, `csv-table`, `large-file`, `file-conflict`, `file-search`, `run-chooser`, `run-exit`, `terminal`)

| Finding | Status |
|---|---|
| The CSV table had a full 1px grid on every cell, a heavy outer border and 6px rows. | Fixed: horizontal hairlines and column dividers only, a sunken sticky header and a muted line-number column. |
| The editor toolbar mixes 20px (Run, Find and replace, Wrap lines) and 24px (environment select) controls. | Remaining: `files.css` buttons need a 22px or 28px height. The toolbar markup is shared with the terminal, so do it with `Toolbar` after B1. |
| The external-change warning is plain red text plus a button, not the banner pattern. | TSX: use the inline banner. |
| The find bar at the bottom of the editor: inputs, Next/Previous/All and three checkboxes in a row, all at different heights. | Remaining: CodeMirror panel theme. It is separate from the shell CSS. |
| The specimen page chrome (buttons such as "Source editor", "CSV file" and "100 MB log") is the specimen host, not the app. | Specimen host only. |

## Media (`video-player`, `image-viewer`)

| Finding | Status |
|---|---|
| Every transcript cue had a bordered timestamp button and a bordered "Annotate" button, so the rows looked like a form. | Fixed: quiet accent tabular timestamps. "Annotate" appears on hover, focus and the current cue, without moving the layout. Toolbar controls are 28px. |
| The image viewer's toolbar buttons had borders and odd heights. | Fixed: 28px raised buttons with the small shadow, like the shell's push buttons. |
| The annotation list's "Image region" chip uses the button style. | TSX: give it the tag-pill style. |

## Web reader (`web-reader`)

| Finding | Status |
|---|---|
| The header bar is fine. The document is content. | No change. |

## Citation offer (`citation-offer`, `citation-offer-mobile`)

| Finding | Status |
|---|---|
| The dialog uses black pill buttons (the design system's own primary style), not Key's accent. | Remaining: the design-system root outside the shell keeps beUI's monochrome primary. Map it inside the citation offer, or use the shell scope. |
| Spacing is now on the grid. | Fixed (normalisation). |

## Citation site (`citation-reference*`, `citation-fallback`, `citation-explainer`)

These come from `sites/cite`, a public website with its own stylesheet.

| Finding | Status |
|---|---|
| The page is clean and editorial. The section rhythm and 11px link labels are consistent. | Other codebase: no change needed. |

## Browser extension (`extension-popup`, `extension-options`, `*-picker*`, `docs-*`, `overleaf-*`)

These come from `extensions/key-browser`, with their own CSS.

| Finding | Status |
|---|---|
| The popup uses one weight for headings and list items, and the "Recent clips" entries are not visibly interactive. | Other codebase: apply the same scales in `extensions/key-browser`. |
| The picker: 10–11px type throughout, the insert-mode select is cramped against its label, and the footer hints run together. | Other codebase. |
| In dark mode the Docs fixture's pasted citation link is dark blue on near-black. | Fixture document content, not Key UI. |

## Database views (recorded for db-ux; not changed here)

The capture of this branch's database specimen was skipped. These findings come from reading
`database-view.css`, `db-*.css`, `user-database.css`, `formula-*.css`, `fill*.css`,
`record-properties.css` and `property-tools.css`, which together hold 469 of the 730
violations that `check:ui-standards --all` finds.

- Off-grid spacing throughout: `padding: 5px 9px`, `0 3px`, `gap: 14px` and similar.
- Raw font sizes (12px, 12.5px, 13px, 24px) and raw radii (5px, 6px, 7px, 8px).
- `.kx-db-head-cell` has a 6px radius and a hover background (a rounded header-cell highlight).
- `.kx-db-option` and `.kx-suggest-item` in popovers are fine (exempt).
- Row heights: `.kx-db-name` 28px is fine, but several 26px and 30px controls sit beside each
  other in the editor rows.

db-ux has the token names, and has agreed to use `--kx-space-*`, `--kx-font-size-*`,
`--kx-radius-*` and `--kx-row-h*` where its branch has them.

## TSX-level work (after B1 item 18)

These need markup or logic changes, so they were left out of this CSS-only pass.

1. **Adopt the primitives.** Replace the hand-built rows and headers with `List`/`ListRow`,
   `SectionHeader`, `Toolbar` and `FieldRow`:
   - library rows (`ReferenceLibrary.tsx`);
   - inspector sections;
   - "Linked from";
   - tag manager rows;
   - the launcher list;
   - settings rows;
   - the files toolbar and terminal toolbar.

   That retires the duplicate row CSS (and the two `.kx-inspector-actions` rules).
2. **`search-sections.tsx`:** render nothing when `empty === null`, so the palette's
   "Nothing matches" goes when there are commands.
3. **Palette footer:** join the hint separators, so no item ends with "·".
4. **Inspector notes preview:** keep block boundaries, so the heading does not run into the
   body text.
5. **Settings:** give initial focus to the search field, not the scope help button.
6. **Library header:** put the Tags chip into the facet bar at every width, and give the
   trailing row metadata fixed columns, so dates align.
7. **Add sheet:** size the drop zone to its content.
8. **File view:** show the external-change warning as an inline banner, and give the editor
   toolbar one 28px control height (`Toolbar`).
9. **Media annotations:** show the region chip as a tag pill.
10. **Canvas:** split `canvas.css` into chrome and node content, then tokenise the chrome's
    type and set the tool buttons to 28px.
11. **Specimens:** add specimens for the sidebar, tab strip, status bar, home, search page, tag
    manager, review screens and launcher, plus hover and selected row states and a 900px
    width. Then the next audit can see them.

## Capture record

| | |
|---|---|
| Before | `/private/tmp/claude-501/-Users-jonas--claude-spares-spare-Thr04R/1b43f81f-621a-4a58-b3a6-6b14ee7f401e/scratchpad/ui-before` (90 PNGs) |
| After | `…/scratchpad/ui-after` (90 PNGs). 58 of 90 differ from before. |
| Before/after contact sheets | `…/scratchpad/sheets-before-after/` (45 sheets: light and dark rows, before and after columns) |
| Width and state captures | `…/scratchpad/states-before/` and `…/scratchpad/states-after/` (library hover and selection, and widths of 900, 1440 and 2560px) |
