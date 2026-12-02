# UX and visual review of the real app

This review measures Key as it runs, not the specimens. It was done on 2026-11-30, on
`wave/ux-audit` (cut from `main` at 29b2b000).

**How the evidence was gathered**
- The built Electron app ran hidden, in test mode: no window, no focus, no Dock.
- It used a temporary profile, seeded through the app's own commands and actions:
  - 325 sources of 11 types: long and unbreakable titles, up to 48 authors and 14 tags.
  - 3 PDFs, a video and a saved web page.
  - 4 notes and a canvas.
  - A database with 12 columns, 60 rows and 6 views.
  - A review with 40 records.
- Playwright drove the real UI across 25 pane surfaces and 17 window-level surfaces.
- Each pane surface was measured in 17 arrangements:
  - alone at 900, 1024, 1440 and 2560px;
  - in two-way splits at 20, 33, 50 and 67% of 1280px and 1680px windows;
  - in three-way splits.
- Pane widths run from 207px to 2320px.
- Measurements are computed geometry and styles, not judgement by eye. Screenshots back every
  finding.

The tool that does this is `scripts/ux-harness/` (see [Harness](#harness)). Raw data is in
`target/ux-review/findings.json` and the counts are in `target/ux-review/summary.md`. Both are
gitignored and rebuilt by the harness.

**Product and design context**
- [`PRODUCT.md`](../../PRODUCT.md) and [`DESIGN.md`](../../DESIGN.md) at the repository root
  were written for this review. They follow impeccable's `init` and `document` steps.
- Both were inferred from the code and docs; no interview was held, and every inferred fact is
  marked as such.
- The bar is the one in `docs/design/ui-standards.md` and the owner's memory note: a premium
  native macOS app, with sheets and full-window modals.

> The design critique section ran as a degraded impeccable critique: one context, a delegated
> read-only run, with no sub-agent isolation between the design review and the detector.
> `impeccable detect` found 4 issues in the renderer, none of them layout-related (see
> [Critique](#critique-impeccable)).

## The short version

**Size**
- 1,350 issue instances: 307 unique combinations of surface, element and check.
- Plus 41 findings judged from screenshots and code.

**Most of it traces to a handful of causes**
1. **No pane-aware overflow strategy.**
   - What happens: headers, toolbars, segmented tabs and chip rows shrink, wrap or overlap.
   - Why: they use viewport units and `flex-shrink` with no floor, and never collapse into a
     menu.
   - When: they break as soon as a pane is under about 520px, which a 50/50 split of a 1280px
     window already is.
   - Size: 186 unique findings.
2. **Input and quiet-control tokens are too faint.**
   - Text fields sit at 1.09–1.34:1 against their backdrop.
   - Placeholders and actionable quiet buttons use `--kx-text-3` (2.57:1), so enabled
     controls read as disabled.
   - Size: 140 unique controls.
3. **No shared anchored-overlay primitive.**
   - There are 16 positioning implementations.
   - Column and filter menus stretch to the window's edge (a 7-item menu is 890px wide).
   - Popovers align to the wrong element (the filter builder sits 414px left of its button).
   - They do not follow their anchor (Explain sits 264px from its anchor after a scroll).
   - They do not flip (database Filter, Sort, Group and Columns open off the window from a
     right-hand pane; Add related… opens below the fold).
   - Size: 41 unique findings.
4. **The design system's web defaults leak into the native shell.**
   - beUI's 999px radius and 32/40/44px heights out-specify the shell's own rules.
   - Sort popover, pill inputs, pill buttons and 41px selects.
   - Size: 19.
5. **Text clipped instead of truncated.**
   - Grid cover titles, canvas and database titles and the web reader's host line are cut
     mid-glyph with no ellipsis.
   - Size: 23.
6. **No single sheet and button vocabulary.**
   - 1,198 raw `<button>` against 291 design-system `<Button>`.
   - Sheets with browser-default buttons, three primary buttons on one sheet, two sheet
     designs side by side.
   - Size: 17.
7. **Shell state defects that look like polish problems.**
   - First focus lands on a decorative control.
   - Note and canvas tabs say "Untitled".
   - File names start "- -".
   - Size: 9.

**P0 (6)**
- The database page at narrow widths hides its table below a 1000px gap.
- The library header overlaps itself below about 350px.
- Library rows collapse to one letter at 207px.
- The Sort popover is unusable.
- The table-mode facet bar wraps into a column over the Group button.
- Column and option menus stretch to the window edge and get shoved up to 600px from their
  trigger.

**P1**: 23 findings.

## Status after the fix batches

Batch A (`wave/ux-fix-a`) fixed S2, S3, S4, S5 and S8. Batch B (`wave/ux-fix-b`) fixed S1, S6 and
S7, the remaining overlay findings, the narrow-pane layouts and the Dense mode's fixed-height
surfaces. Harness counts before and after batch B are in the tracker's batch B row.

| Finding | Status | How |
|---|---|---|
| P0-1 | Fixed (A) | Scoped `.kx-page-title` (S8) |
| P0-2 | Fixed (B) | Library header is an `OverflowToolbar`: the search field gives way to a 120px floor, "Add web or media…" drops to its icon and then into More; a narrow library stacks title over controls; ⌘F hint hides in a narrow pane |
| P0-3 | Fixed (B) | Narrow-tier list rows: title on its own full-width line, details, counts and status on the second |
| P0-4 | Fixed (A) | Kit re-skinned (S4) |
| P0-5 | Fixed (B) | Kind facets are a `ChipRow`: one line, "+N", then one Filters pop-up; never wraps |
| P0-6 | Fixed (A) | Anchored menus (S3) |
| P1-1 – P1-9 | Fixed (A) | S2, S3 |
| P1-3, P1-4, P1-5 | Fixed (A), confirmed (B) | Already on `useAnchoredOverlay`; the harness pairing was the artefact |
| P1-10 | Fixed (B) | Web reader tools in an `OverflowToolbar`; the title gives way first; "Live page" never wraps |
| P1-11 | Fixed (B) | Every `SegmentedTabs` in the shell is an `OverflowTabs` ("N more" pop-up) |
| P1-12 | Fixed (B) | Database view tabs are `OverflowTabs`; rename and the view menu kept |
| P1-13 | Fixed (B) | Search bar is an `OverflowToolbar` with the kind chips as a `ChipRow`; padding in `cqi` |
| P1-14 | Fixed (B) | Inbox and highlights headers on one line (or title over controls when narrow); the keys reminder is the first to go |
| P1-15 | Fixed (B) | Video controls in an `OverflowToolbar` (speed in the More menu as a checked list) |
| P1-16 | Fixed (A) | Cover titles clamp (S5, S8) |
| P1-17 | Fixed (B) | Shared sheet header and footer (S6) |
| P1-18 | Fixed (B) | Focus lands on the page's first field or list, never a decorative or help button; otherwise the pane |
| P1-19 | Fixed (B) | Note and canvas tabs take their title on load |
| P1-20 | Fixed (B) | The bibliography style and language pickers shrink; the note no longer scrolls sideways |
| P1-21 | Fixed (B) | A docked edge panel gives way to 280px in a small window so the content keeps about 400px |
| P1-22 | Fixed (B) | The table scrolls sideways inside itself (counted as intended), the page does not |
| P1-23 | Fixed (B) | The title column is pinned by default and draws an edge while the table scrolls under it |
| P2-1, P2-2, P2-3, P2-4 (chevron order) | Fixed (A, B) | S4, S6 |
| P2-9, P2-13, P2-14 | Fixed (B) | S7 |
| P2-10 | Fixed (B leftovers) | Cards show their fields under a two-line title (one line in Dense): option values as pills on one line, every other value named ("Sample size 20"), empty ones take no room. A view that never chose its fields shows three visible columns, option (status) and date columns first, then the rest in column order (never the group column); the layout sheet shows them ticked |
| P2-4 (full-width pill segmented control) | Fixed (B leftovers) | Settings › Plugins "Plugins / Activity" is an `OverflowTabs` sized to its labels, centred over the page |
| S6 leftovers | Fixed (B leftovers) | "Add from library" (picker and "how much" steps) and "Auto-add rules" use `SheetHeader`/`SheetFooter` with one primary; the picker hands Cancel and Add to the sheet's footer and its key hints to the footer's leading edge |
| Home at a 207px pane | Fixed (B leftovers) | One column of compact tiles, the activity banner stacks its button under the text, the section head wraps. The literature database page no longer scrolls sideways at 207px in the harness (nothing to fix) |
| Review narrow panes | Fixed (B leftovers) | Reader record header tools and the records bulk bar are `OverflowToolbar`s; stage and view controls shrink instead of overlapping; suggested criteria are a `ChipRow`. "Explain", "Columns" and "Stage" opening nothing did not reproduce at 20/33/50/w1440 in any preset: harness pairing, not the UI |
| Note at a narrow pane | Fixed (B leftovers 2) | The harness-only sideways scroll was the Author row's hover-only "Add authors" text spilling past a fixed 150px property-name column; the harness pointer was still resting on that row after earlier overlay passes, a direct check had no hover. Property names give way below 520px, creator names wrap, the note heading and properties take the narrow gutter |
| Panes below 240px | Fixed (B leftovers 2) | A pane minimum instead of 145px layouts: `layoutGroups` never lays a group out narrower than `MIN_GROUP_WIDTH` (240px, or an equal share when the window cannot fit that), taking the difference from the other groups; stored split shares are unchanged |
| "Add from library" step heights | Fixed (B leftovers 2) | The picker and "how much" steps carry their own `data-modal-view`, so each sizes to its content |
| Reading status menu (S3) | Fixed (round three) | The source page's "Reading status" menu hangs from its button on `useAnchoredOverlay` (was a fixed point). It "opened nothing" at right-33 because a stale pinned page title covered the page bar after a resize; the item page re-checks the pin on resize |
| Databases Explain, Group options, entity popovers (S3) | Fixed (round three) | The query builder's operator, Group options, term editor and suggestions, the database search menu, review's and the shell's database pop-ups take their trigger element, not a `DOMRect` snapshot, so they follow scroll |
| Remaining fixed-coordinate overlays (S3 sweep) | Fixed (round three) | Shell item menus (references, work card, Quick Look, inbox filter and group), floating work card, PDF rail menu, office colour palette, ribbon popovers and tooltips, the document mini toolbar and the share popover at a pointer moved onto the hook. The hook's flip keeps a popover too tall for either side above or below its anchor (`fallbackStrategy: "bestFit"`) instead of turning it sideways |
| Note's Library side panel (harness) | Fixed (round three) | The probe tells side panels, docks, the status bar and in-flow lists from pop-ups and does not count them |
| P0-5 regression: facets wrapping again | Fixed (round three) | `.kx-facet-bar` wraps only when it is not a `ChipRow`; it had relied on the design system's stylesheet loading last |
| Sheets at full window height | Fixed (round three) | The PDF reader's `.key-ui-root { height: 100% }` is scoped to the reader's root; review loads the reader styles through `org.key.pdf.reading` |
| P2-5 – P2-8, P2-11, P2-12, P2-15 – P2-18 | Open | Not in batch B's scope |

## Systemic causes

Each cause has the fix that removes it as a class and an estimate of how many findings it
resolves. The counts overlap, because one finding can have two causes (the filter builder is
S2, S3 and S4). Counts are unique findings (an element failing the same check at five widths counts
once). The P-numbers point into the [findings](#findings).

### S1. No pane-aware overflow strategy for headers, toolbars, tabs and chip rows (186)

**Evidence**

| Check | Unique | Where |
|---|---|---|
| Elements reaching past their pane's edge | 72 | Library, review, inbox, web reader |
| Containers scrolling sideways that should not | 32 | |
| Toolbars and headers on two to four lines | 12 | Library, search, databases, highlights, inbox, video |
| Chip rows wrapping | 4 | Library facets, search kind chips |
| Controls overlapping | 13 | |
| Segmented tabs with no overflow | 18 | Database view tabs (384px of hidden tabs), review stages (268px), library scope tabs (270px), canvas toolbar (431px) |
| Text clipped at the pane edge | 35 | |

**Root cause in code**
1. **Sizes come from the viewport, not the pane.**
   - Pane layout is sized in viewport units: 46 `vw` rules, for example
     `native.css:1880 .kx-search { width: clamp(180px, 26vw, 300px) }`.
   - There are 25 viewport `@media` queries but only 25 `@container` rules, although
     `.key-content-pane` is an inline-size container (`shell.css:301`).
   - The standards table ("< 560px single column …") is implemented for a few views only.
2. **The library header has no floor.**
   - `reference-library.css:57-60`: every action beside the search field is `flex: none`, and
     the search field is `min-width: 0`.
   - Its inner field (`:1642-1700`, 64px padding plus an input with a 60px minimum) overflows
     under "Add web or media…".
3. **Facet pills have no `white-space: nowrap` and no `flex: none`.**
   - `.kx-facet` (`reference-library.css:266-278`) wraps its label inside a 24px-high pill.
   - In stacked mode (`:206-209`) `.kx-facet-bar` is `flex: 1 1 0` and can shrink to almost
     nothing.
4. **Segmented controls scroll their track sideways.**
   - This affects `key-segmented-track`, `.key-db-view-tabs` and `.kx-rv-stages`.
   - They have no overflow menu, so later tabs are cut mid-label ("Tin", "Fu", "Trash").
5. **No primitive owns overflow.**
   - `Toolbar` in `@key/design-system` exists, but no view adopts an overflow behaviour.

**Fix: one overflow primitive plus container tiers**
1. Add `OverflowToolbar`: an ordered list of items, each with a `priority` and a `collapse`
   form (icon-only, then into a "More" `…` menu).
   - It measures its own inline size with a `ResizeObserver`.
   - It moves the lowest-priority items into the menu until the rest fit on one line.
2. Add `OverflowTabs` for segmented and view tabs: tabs that do not fit go into a trailing
   pop-up button that shows the current tab's name.
3. Facet and chip rows keep one line and scroll horizontally with fade edges (as Finder's tag
   bar does), or collapse into a "Filters (3)" pop-up below 480px. Never wrap.
4. Replace `vw` sizes in pane content with container units (`cqi`) and a three-tier
   `@container` set on `.key-content-pane` (520px, 760px, 1000px) in one shared file. Make
   `check:ui-standards` fail on new `vw` inside pane CSS.

**Resolves:** about 160 of 186. The rest are content-specific (the PRISMA SVG, board columns).

### S2. Input and quiet-control tokens too faint: enabled reads as disabled (140)

**Evidence** (light theme; dark is similar)

| Control | Text | Placeholder | Edge (border or fill vs backdrop) | Reads as |
|---|---|---|---|---|
| Settings fields (`input.kx-settings-select`, 43 fields on 17 pages) | 16.8 | **2.57** | **1.34** border, 1.10 fill | Disabled, empty |
| Settings search (`.kx-settings-search input`) | 16.8 | **2.0** | **1.0** | Placeholder unreadable |
| Library and search page search (`.kx-search-field`) | 16.8 | 5.3 | **1.09** (4.5% fill, no border) | A grey smear until focused |
| Palette, quick open, tag manager, add sheet ID field | 16.8 | 5.3 | **1.0–1.1** | Same |
| "Add icon", "Add cover", "Add a property", "11 empty fields" (`.kx-page-heading-actions button`, 9 surfaces) | **2.57** | – | none | Disabled |
| Item-type select in the source page bar (`.kx-kind-badge select`) | **4.33** | – | none | Static badge, not a control |
| "Add to collection" pop-up (`select.kx-chip-add`) | 4.56 | – | none, 999px radius | Static text |
| Database "Name of this search", year fields, concept terms | 16.8 | 4.6 | **1.35** | Faint |
| Inline titles (note, canvas, page, bibliography heading) | 16.8 | 4.6–6.5 | none | Fine for titles (macOS does the same), but the database page title is a 999px pill `kui-input` |

Focus is visible on 469 of the 474 controls checked. The 5 misses draw focus on a wrapper
(`:focus-within`) and are fine.

**Root cause**
- `--kx-text-3` (#a1a1a6, 2.57:1 on white) is used for placeholders and for actionable quiet
  buttons.
- `--kx-line` (7% black) is the field border.
- `--kx-fill` (4.5% black) is the only search-field edge.
- No field tokens exist: each stylesheet picks a line or fill token.

**Fix: field tokens and a quiet-button rule**
1. Add tokens to all three `native.css` blocks:
   - `--kx-field-bg`: the window background in sheets and forms, a raised white on sunken
     groups;
   - `--kx-field-border`: about 18% black / 20% white, at least 1.5:1 against the backdrop;
   - `--kx-field-placeholder`: `--kx-text-2`, about 4.6:1.
2. Search fields keep the macOS rounded fill, but at 7.5% (`--kx-fill-2`) with a 0.5px inner
   hairline.
3. Rule for the UI standards: an enabled control is never `--kx-text-3`. Quiet actions use
   `--kx-text-2`. `--kx-text-3` is for disabled and decorative text only.
4. `check:ui-standards` flags `color: var(--kx-text-3)` on `button`, `select` and `[role=button]`
   rules.

**Resolves:** about 130 of 140.

### S3. No shared anchored-overlay primitive (41)

**Evidence**
- The harness clicked 113 triggers at 1440px and at the right edge of a 1280px window. 87 of
  them opened an overlay.
- An exploration of the code found 16 distinct positioning implementations. The table is under
  P1-9.

| Overlay | Anchor | Measured | Expected |
|---|---|---|---|
| Column menus (library table, database table), inbox "Show" and "Group" menus, reading-status menu (`.kx-menu-popover.kx-context-menu`) | 32px header chevron, or the menu button | **890–926px wide** for 4–7 items: the menu fills from its x to the window's right edge. Where that leaves no room, the clamp in `ContextMenu` (`DatabaseView.tsx:963-969`, `x = min(x, innerWidth − width − 8)`) shoves it **600px left** of its trigger ("Preregistered") | Content width (190–240px), under the chevron |
| Database Filter, Sort, Group and Columns popovers, from a 33% pane at the right of a 1280px window | Toolbar buttons | **Outside the window** (no flip, no shift); the 620px filter popover is wider than the 380px pane | Kept 8px inside the window, flipped or shifted |
| Library filter builder (`.kx-filter-builder`) | Filter icon in the search field (20px) | Leading edge 414px left of the anchor; popover 440px wide aligned to the search field | Anchored to the icon, or to the field with the icon as the visual origin |
| Database "Columns" and "Group" popovers | Toolbar buttons | Leading edge 329px and 282px left of the button (`<details>` with `right: 0` on the toolbar) | Under the button |
| Database column menu (`.kx-context-menu`) | Header chevron (32px) | One column measured 600px left of its trigger | Under the chevron |
| "Explain" tips (`.kx-explain-popover`, review) | 18px ⓘ button | 264px gap after the anchor scrolled by 218px: the popover stayed put | Follows, or closes |
| Entity popovers (author, journal, host; 11 triggers) | Inline link | Stay when the list scrolls 40px | Follow, or close |
| Journal hover card (`.kx-hover-card`) | 755px-wide link | 46px below, 304px to its left; stays when the anchor moves 244px | 4–6px from the hovered text |
| "Add related…" (`.kx-related-picker`) | Button near the bottom | **Outside the window** (opens below the fold, no flip); 317px off when scrolled | Flips above |
| Note "Library" panel | 28px icon button | 79px gap | 4–6px |
| Database "More", "Examples", "Database options", "Review actions" | Icon buttons | 125–192px leading offset with no trailing alignment to the anchor (72px past its right edge) | Trailing-edge aligned |

**Root cause**
Every overlay places itself. Five strategies coexist:
1. A `DOMRect` snapshot (`db-ui.tsx:19`).
2. A ref with resize but no scroll (`agent/Popover.tsx:12`).
3. CSS `position: absolute` under a `<details>` (24 menus in 21 files, for example
   `DatabaseView.tsx:133`, `reference-library.css:121`). These cannot flip, are clipped by
   `overflow` ancestors, and align to the `<details>` box rather than the summary.
4. A cursor point clamped to the window (`item-ui.tsx:364`).
5. The one correct implementation (`explain.tsx:362`, the tip card).

The stretched menus have a CSS cause on top of the positioning one:
- `.kx-context-menu` (`database-view.css:312`) is `position: fixed` with `left` only.
- It inherits the details menu's base rule (`.kx-menu-popover`, `reference-library.css:121`:
  `display: flex; min-width: 220px`).
- So it takes the shrink-to-fit width of its widest content, and something in it has an
  unbounded max-content width (likely a full-width separator or hint).
- That is a shared-class leak (S8) as well.

`useDismiss` closes some of them on scroll and not others. Overlays opened from native reader
views are drawn by the shell over a frozen frame (`overlay-frames.ts`), so their anchor lives in
another coordinate space.

**Fix: one `useAnchoredOverlay` and one `Popover` and `Menu` built on it**
- **Placement:** a side and an alignment (start, end), flip, shift (keep 8px inside the
  window), size (max-height to available space), and `autoUpdate` on scroll of every scroll
  ancestor, resize and anchor resize.
- **Implementation:** Floating UI's `computePosition` is MIT, about 3 kB, and does exactly this.
  A 150-line in-house equivalent works too.
- **Portal:** to the window root.
- **Native views:** coordinates are taken from the anchor's `getBoundingClientRect` in the
  shell, or translated through `ui.overlay.open` frames for native views.
- **Migration:** replace the `<details>` menus with `Menu`, the column, context and entity menus
  with `Popover`, and the hover card with `Popover` plus hover intent.
- **Gate:** the harness checks "overlay-far-from-anchor", "outside-window" and "does not follow
  scroll".

**Resolves:** all 41, and prevents the class.

### S4. The design system's web defaults leak into the native shell (19)

**Evidence**
- **Sort popover (P0-4):**
  - The field select collapses to a 24px circle showing only its chevron.
  - "Desc" is a 999px pill drawn over it.
  - The remove button is an empty circle.
  - Seen in the library, every database view, and the review.
- **Pill inputs:**
  - the database page title (`input.kui-input.key-record-title`, 999px, 31px);
  - tag and collection chips (`kx-chip-input`, `kx-chip-add`, 999px);
  - the filter builder's selects and "Value" field;
  - the timeline zoom select (`select.kui-select`, 999px, 41px high in a 28px toolbar).
- **Pill buttons:**
  - "Choose files…" and "Done" in the add sheet, next to the 6px-radius "Add";
  - "Add filter";
  - the "Plugins | Activity" segmented control as a full-width 999px track (Settings › Plugins).

**Root cause**
- `packages/design-system/src/styles.css:113-129,169-182`:
  `:is(.key-ui-root) .kui-button` and `:is(.kui-input, .kui-select)` score (0,2,0), or (0,3,0)
  with `[data-density]`.
- They set `border-radius: 999px`, `min-height: 32px / 40px / 44px` and `padding: 5px 12px` or
  `11px 12px`.
- The shell's own rules, such as `.kx-sort-direction` and `.kx-sort-level select` at (0,1,0) and
  (0,1,1) (`database-view.css:352-380`), lose.
- B1 swapped raw controls for `Button` and `Select` without re-skinning them. The earlier audit
  fixed two of these one at a time (the segmented control, and Group and Sort).

**Fix: re-skin the kit inside the shell once**
1. Map the `--key-ui-*` sizes to native values in `.key-shell`:
   - `--key-ui-radius-control: var(--kx-radius-sm)`;
   - `--key-ui-control-compact: var(--kx-control-h)`;
   - `--key-ui-field: var(--kx-control-h-lg)`.
2. Make the `kui-*` rules read those variables instead of literal `999px`, `32px` and `44px`.
3. Keep the pill radius only for `data-shape="pill"` (tags, status capsules).
4. Delete the per-component overrides that exist only to undo the kit (for example
   `user-database.css:344,375`).

**Resolves:** all 19.

### S5. Text clipped instead of truncated (23)

**Evidence**
- **Grid cover titles:** `.kx-cover-title` is cut mid-word with no ellipsis, at every width
  (13 titles, 55–372px of hidden text): "Vague plans and wha", "Replication in practic". They
  are also washed out (`--kx-text-3`, 11.5px instead of the 15px serif). The card's caption
  under the cover repeats the same title and does truncate.
  - Cause: `database-view.css:293` `.kx-db-card > span { white-space: nowrap; color:
    var(--kx-text-3); font-size: 11.5px }` was meant for the card's meta line. It also matches
    the cover (`span.kx-cover` is a direct child). `nowrap` defeats the cover title's 4-line
    clamp (`native.css:1686`). This is an S8 leak as much as an S5 one.
- **Titles cut at the pane edge with no ellipsis:**
  - "Coding sheet: 2026 replication" (database page);
  - "Argument map: chapter" (canvas head);
  - search hit titles at 207–287px.
- **Web reader header:** the host and date span ("blog.methods-notebook.example · Saved 30 Nov
  2026") spills 147px under the reading-mode and comment buttons (`web-page.css:111-116`,
  `flex: none; white-space: nowrap` in a title box without `overflow: hidden`).
- **Library row metadata** at 207–341px: author strings are clipped ("Sørensen & Albu") while
  ellipses appear elsewhere in the same row.

**Root cause**
- Each view writes its own truncation, and many forget one of `min-width: 0`,
  `overflow: hidden` or `text-overflow`.
- Cover titles do have a 4-line clamp, but an unrelated rule forces `nowrap` on them (see
  above).

**Fix**
1. A `Text` primitive (`lines={1|2|3}`) with the full truncation recipe and a native tooltip on
   overflow.
2. A `.kx-truncate` / `.kx-clamp-N` utility pair for CSS-only sites.
3. Cover titles use `-webkit-line-clamp`.

**Resolves:** all 23.

### S6. No single sheet, dialog and button vocabulary (17)

**Evidence**
- **"Add web or media" (`MediaImport.tsx:25-26`)**
  - The footer is two raw `<button>`s: a browser-default "Cancel" with a black 1px border, and
    a grey "Add source".
  - The title is left-aligned at 22px.
  - The add sheet beside it has a centred 15px title and a design-system footer.
- **Add sheet**
  - Three button shapes at once: a 6px "Add", a pill "Choose files…" and a pill outlined "Done".
  - The drop zone fills the right column.
- **Tag manager:** three filled blue "Apply" buttons and a fourth "Done".
- **Settings › Plugins:** each row shows a chevron *before* its "On" value (macOS puts the value
  first, then the chevron).
- **Agent sidebar:** at a 900px window it squeezes Home to about 270px ("Add …", "Map s…")
  instead of overlaying (the standard is "below 900 the inspector overlays").
- **Counts:** 1,198 raw `<button>` against 291 `<Button>`, and 305 raw buttons with no class at
  all, in 87 files. Most are styled by a parent selector, but any of them can render as a
  browser default, as MediaImport does.

**Fix**
1. `Sheet` with `SheetHeader` (centred title and subtitle, trailing close) and `SheetFooter`
   (leading secondary actions, then Cancel, then the default button), on `GlobalDrawer`.
2. `Button` variants `default | primary | quiet | destructive` at 28px and 32px, all with a 6px
   radius.
3. Rule: one primary per surface; list rows use quiet buttons.
4. An ESLint rule (`no-restricted-syntax` on JSX `button` without `className` in
   `src/renderer`) and the harness's "one primary per dialog" check.

**Resolves:** all 17. The button-vocabulary part keeps paying off as views migrate.

### S7. Shell state defects that read as clunky (9)

| Defect | Root cause |
|---|---|
| The first focus on opening a page lands on a decorative control. The ring is drawn around "Add icon" on the database page, the page-icon button on notes, and the ⓘ help button on the review (against "no initial focus on help"). | `App.tsx:536-541` focuses the first element matching `input, textarea, [contenteditable], button` after `focus-pane` (`main/index.ts:1023`); `PageHeading`'s icon buttons come first (`item-page-frame.tsx:311`). |
| Note and canvas tabs say "Untitled note" or "Untitled ca…" for titled items | `NotePage.tsx:67-76` never pushes the loaded title (`shellUi.title`). The canvas does the same. Main defaults the title (`main/index.ts:3257`). |
| An imported PDF's file is "- - Health versus income in later life.pdf" | `crates/key-biblio/src/filenames.rs:12` template `{{firstCreator}} - {{year}} - {{title}}`. `clean()` (133-191) does not drop empty segments. |
| Citation key "item" for an untitled PDF | Same pattern-with-empty-fields cause. |
| The database breadcrumb reads "Personal / Pages / database" | The record kind id is shown raw. |
| The search page shows an empty grey "Note" bar under every note hit | Hit snippet with no text, rendered anyway. |

**Fix:**
- focus the title field, or nothing, on open;
- push titles on load;
- drop empty template segments and collapse separators in Rust;
- label the kind;
- render no snippet when it is empty.

**Resolves:** all 9.

### S8. Shared class names leak between views (4, one of them P0)

`@container (max-width: 760px) { .kx-page-title { flex: 1 1 100% } }` (`native.css:3256`) was
written for the library header. `item-page-frame.tsx:145` reuses `kx-page-title` for item-page
titles. Inside the database record page's flex column (`user-database.css:244-250`), the title
then takes the column's full height (P0-1).

Child-combinator rules written for one child also catch others. `.kx-db-card > span` greys and
single-lines the grid's cover titles (P1-16).

**Fix:**
- scope view rules under the view's root class (`.kx-library .kx-page-title`);
- rename the item-page wrapper `kx-item-title`;
- add an ownership check to `check:ui-standards` that warns when a bare `.kx-*` selector is
  matched by components in more than one view.

## Findings

Severity:
- **P0:** broken or blocking.
- **P1:** a serious defect on a primary surface.
- **P2:** a visible inconsistency or degraded state.
- **P3:** polish.

Widths:
- **"Pane"** is the measured content pane's width.
- **Window** widths are given as `wNNNN`.
- **`split-W-R`** means a two-way split of a W-pixel window with the surface at R%.

Screenshots are under `target/ux-review/`. Run the harness to rebuild them.

### P0

| # | Surface | Repro | Measured evidence | Screenshot | Root cause | Cause |
|---|---|---|---|---|---|---|
| P0-1 | Database page (all six views) | `split-1280-50` (pane 517px) or any pane under 760px | The title block takes about 1000px; the view tabs and toolbar sit at the bottom of the viewport and the table is below the fold. At 1200px it lays out normally. | `panes/database-table--split-1280-50--light.png` vs `--w1440--light.png` | `native.css:3256` container rule on `.kx-page-title` plus `item-page-frame.tsx:145` reusing the class in `user-database.css:244` flex column | S8 |
| P0-2 | Library header (list, table, grid) | pane ≤ 350px (`split-1280-33`, `split-1680-20`, three-way splits) | "Add web or media…" overlaps the search field by 27×22px; the filter button overlaps the field by 19×20px; the field shrinks to about 100px with the ⌘F keycap over the magnifier; the filter icon sits outside the pane; the scope tabs are cut ("Trash", "Unfiled") | `panes/library-list--split3-1680-20--light.png`, `--split-1280-33--light.png` | `reference-library.css:57-60, 84-88, 1642-1700` (search field with no floor, actions `flex: none`) | S1 |
| P0-3 | Library list rows | `split-1280-20` (pane 207px) | Titles collapse to one letter ("V", "W", "Q") with an ellipsis, while the trailing date column keeps its fixed width | `sheets/library-list--light.png` (tile `split-1280-20`) | The row grid keeps its fixed trailing metadata column and status-dot column at every width; there is no single-column tier below 560px as the standard asks | S1 |
| P0-4 | Sort popover (library, databases, review) | Open Sort at any width | Field select rendered as a 24px circle with only a chevron; "Desc" pill overlaps it; remove is an empty circle | `overlays/library-list--w1440--Sort.png` | design-system `.kui-button` / `.kui-select` (0,2,0) beat `.kx-sort-*` (`database-view.css:352-380`) | S4 |
| P0-5 | Library facet bar, table mode | pane 473–486px (`split-1680-33`) | The 6 facet pills stack in one column; "Web pages" and "Full text" wrap inside 24px pills and overlap the Group button by 30×11px; the bar is 200px tall | `panes/library-table--split-1680-33--light.png` | `.kx-facet` has no `nowrap` or `flex: none`; the stacked bar has `flex: 1 1 0` (`reference-library.css:206-209, 266-278`) | S1 |
| P0-6 | Column and option menus (library table, database table, inbox, source page reading status) | Click any column header's chevron, w1440; or "Show: Everything" in the inbox | Menu 890–926px wide for 4–7 items, reaching the window's right edge; for right-hand columns the clamp shoves it up to 600px left of the chevron | `pass2-overlays/overlays/database-table--w1440--Title-column-options.png` | `DatabaseView.tsx:950-990` `ContextMenu` + `.kx-menu-popover` base rule (`reference-library.css:121`) on a fixed box | S3, S8 |

### P1

| # | Surface | Repro | Evidence | Screenshot | Root cause | Cause |
|---|---|---|---|---|---|---|
| P1-1 | Library filter builder | Click the filter icon in the search field, w1440 | Popover leading edge 414px left of its 20px anchor; 600px wide (the standard is ≤ 360px); pill selects; "Value" field 4.5% fill with no border (looks disabled); disabled "Add filter" is a pill | `overlays/library-list--w1440--Add-a-filter.png` | `search-filters.css`, CSS-positioned under the form | S3, S2, S4 |
| P1-2 | Database toolbar popovers (Filter, Sort, Group, Columns, More, Database options; the popover is off-window in the right-pane capture, which also shows P0-1) | w1440; and the database in a 33% pane at the right of a 1280px window | At w1440, leading edges 125–329px left of their buttons. In the right-hand pane, Filter, Sort, Group and Columns open **outside the window** (the 620px filter popover is wider than the 380px pane), and "Database options" opens 17px to the *left* of its button | `pass2-overlays/overlays/database-board--right-1280-33--Filter.png` | `<details>` menus with `right: 0`; the filter popover has a fixed 620px width | S3 |
| P1-3 | Explain popovers (review, databases, inbox, search) | Open ⓘ, scroll the page | Stay fixed while the anchor moves 218px (264px gap); 142–266px leading offsets | `overlays/review--w1440--Explain.png` | `explain.tsx:93-118` positions once and closes only when the anchor leaves the view | S3 |
| P1-4 | "Add related…" picker (source page, PDF source page) | Click near the bottom of the page, w1440 | Opens partly outside the window; no flip; does not follow scroll | `overlays/source-page--w1440--Add-related-.png` | `reading-ui.tsx:259-280` always below, x clamped only | S3 |
| P1-5 | Entity popovers and the journal hover card (library rows) | Click an author, journal or host link, then scroll | Popover stays while its row scrolls 40px (11 triggers); the hover card is 46px below and 304px left of a long link | `overlays/library-list--w1440--Okafor.png` | `entity-ui.tsx:138-148` (`DOMRect` snapshot, no scroll update) | S3 |
| P1-6 | Settings fields (17 pages) | Any Settings page | Field border 1.34:1, fill 1.10:1, placeholder 2.57:1 (API keys, spelling, OpenAlex email, citation style); Settings search placeholder 2.0:1 | `modals/settings-app-services-api-keys--w1440--light.png` | `settings.css:337-341,471-485` use `--kx-line` and `--kx-text-3` | S2 |
| P1-7 | Page heading actions ("Add icon", "Add cover", "Add a property", "11 empty fields") | Source, note, database pages | Label 2.57:1: enabled actions read as disabled | `panes/source-page--w1440--light.png` | `item-page.css` `.kx-page-heading-actions button { color: var(--kx-text-3) }` | S2 |
| P1-8 | Library, search, palette and quick-open search fields | Any width | Edge 1.09:1 (4.5% fill, no border) until focused; the field reads as an empty grey bar | `panes/library-list--w1440--light.png` | `reference-library.css:23-34` | S2 |
| P1-9 | Every popover and menu | (code) | 16 positioning implementations: flip in 6, scroll-follow in 1, close-on-scroll in 8 | Table in S3 | | S3 |
| P1-10 | Web reader header | pane ≤ 560px | "…example · Saved 30 Nov 2026" overlaps the reading-mode and comment buttons (spills 147px); "Live page" breaks onto two lines | `panes/web-reader--split-1680-33--light.png` | `web-page.css:99-129` | S1, S5 |
| P1-11 | Review stage tabs | pane ≤ 717px | Stage tabs scroll sideways (268px hidden); "Full text…" is cut to "Fu"; no overflow | `panes/review--split-1280-50--light.png` | `.kx-rv-stages .key-segmented-track` | S1 |
| P1-12 | Database view tabs | pane ≤ 517px | 384px of view tabs hidden behind a sideways scroll ("Tin" for Timeline) | `panes/database-table--split-1280-50--light.png` | `.key-db-view-tabs` | S1 |
| P1-13 | Search page header | pane ≤ 473px | Header on 4 lines (201px); kind chips wrap onto 6 lines | `panes/search--split-1680-33--light.png` | `search-page.css:17,51` (`5vw` padding), chips wrap | S1 |
| P1-14 | Inbox, highlights, databases headers | pane ≤ 473px | Header on 2 lines (124–161px); the inbox key-hints line runs 204px past the pane | `panes/inbox--split-1280-33--light.png` | `inbox.css:6` (`5vw`), no overflow | S1 |
| P1-15 | Video toolbar | pane ≤ 473px | Toolbar on 4 lines (128px) | `panes/video--split-1280-33--light.png` | `media.css` `.kx-media-toolbar` wraps | S1 |
| P1-16 | Library grid covers | All widths | Cover titles cut mid-word with no ellipsis (13 titles, up to 372px hidden) and greyed to `--kx-text-3` | `panes/library-grid--w1440--light.png` | `database-view.css:293` `.kx-db-card > span` (nowrap, text-3, 11.5px) also matches `span.kx-cover` | S5, S8 |
| P1-17 | "Add web or media" sheet | Library › Add web or media… | Browser-default "Cancel" with a black border; a different header and footer from the add sheet one click away | `modals/add-web-media--w1440--light.png` | `MediaImport.tsx:25-26` raw buttons | S6 |
| P1-18 | Initial focus on decorative controls | Open a database or note page; open a review | Focus ring around "Add icon" / the page icon / the ⓘ help button on every open | `panes/database-table--w1440--light.png`, `panes/review--split-1280-50--light.png` | `App.tsx:536-541` | S7 |
| P1-19 | Note and canvas tab titles | Open a saved note or canvas | Tab reads "Untitled note" / "Untitled ca…" | `panes/note--split-1280-33--light.png`, `panes/canvas--split-1680-20--light.png` | `NotePage.tsx:67-76` | S7 |
| P1-20 | Note page | pane ≤ 350px | Horizontal page scroll (232px); the property label column keeps its width while "Add authors" wraps | `panes/note--split-1280-33--light.png` | `.kx-field-row` fixed label column, no container tier | S1 |
| P1-21 | Agent sidebar | w900 | Squeezes the content pane to about 270px (Home cards cut to "Add …", "Map s…"); the composer is cut at the bottom | `modals/agent-sidebar--w900--light.png` | edge panel takes its full 380px at any window width | S1 |
| P1-22 | Library table mode | pane ≤ 486px | Table scrolls sideways 224px; Journal and Added columns cut to "Journal …" | `panes/library-table--split-1680-33--light.png` | no column priority or hiding tier | S1 |
| P1-23 | Database table | w1440 | The table scrolls inside the page (a nested vertical and horizontal scroll, 1700px sideways); after a header click the sticky Title column covers the half-scrolled Coder column with no edge shadow ("oder", "ra") | `overlays/database-table--w1440--Preregistered-column-options.png` | `.kx-db-scroll` inside the page scroller; the sticky column has no separator | S1 |

### P2

| # | Surface | Repro | Evidence | Screenshot | Root cause |
|---|---|---|---|---|---|
| P2-1 | Pill inputs and selects | Database page title, tag and collection chips, timeline zoom | 999px radius; the timeline select is 41px high in a 28px toolbar | `panes/database-timeline--w1440--light.png` | S4 |
| P2-2 | Add sheet | w1440 | Three button shapes (6px Add, pill "Choose files…", pill "Done"); the drop zone fills the column; the header wraps at 840px | `modals/add-sheet--w900--light.png` | S4, S6 |
| P2-3 | Tag manager | w1440 / w900 | Three filled "Apply" buttons and a fourth "Done" (one-primary rule); the instruction line is truncated with "…" | `modals/tag-manager--w900--light.png` | S6 |
| P2-4 | Settings › Plugins | Any | The chevron comes before "On"; "Plugins \| Activity" is a full-width pill segmented control; all core plugins share one indigo icon | `modals/settings-app-plugins--w900--light.png` | S4, S6 |
| P2-5 | Settings sidebar icons | Any | Keyboard shortcuts, Local API and Services & API keys all use the key glyph | `modals/settings-app-local-api--w1440--dark.png` | `settings-catalog.ts` icon choice |
| P2-6 | Palette | w1440, w900 | The result list scrolls sideways; the preview pane for a command is a large empty area with only a title; footer hints end with "·" | `modals/palette-typed--w1440--dark.png` | `search-popup.css`, `search-sections.tsx` |
| P2-7 | Note editor | Focus the body | A 2px accent rectangle around the whole document; the title's leading edge (x=728) does not line up with "Note" or "Details" (x=660–668) | `modals/citation-finder--w1440--light.png` | `note-editor` focus style; page grid |
| P2-8 | Citation finder | `@` in a note | Selected row's band is wider than the inset of the other rows; results show titles only, with no author or year to tell look-alike titles apart | `modals/citation-finder--w1440--light.png` | `note-editor/SuggestionMenu.tsx` |
| P2-9 | Search page | Note hits | An empty grey "Note" snippet bar under every note hit | `panes/search--split-1680-33--light.png` | S7 |
| P2-10 | Database board | w1440 | Every card is a bold title only (600 weight for every card, no properties); columns scroll inside a sideways-scrolling board | `panes/database-board--w1440--light.png` | `database-board.css` |
| P2-11 | Canvas | pane ≤ 350px | Head title cut with no ellipsis; the minimap overlaps the frame and cards | `panes/canvas--split-1680-20--light.png` | S5 |
| P2-12 | PDF reader in a narrow pane | pane ≤ 430px | The floating capsule toolbar becomes a square full-width bar | `pass2-panes/panes/pdf-reader--split-1280-33--light.png` | `pdf-reader.css` container rule |
| P2-13 | Source page file card | Imported PDF without metadata | "- - Health versus income in later life.pdf", citation key "item" | `panes/pdf-reader--w1440--light.png` | S7 |
| P2-14 | Database breadcrumb | Any database | "Personal / Pages / database" (raw kind id) | `panes/database-table--w1440--light.png` | S7 |
| P2-15 | Library rows | Any width | The trailing column keeps about 250px for a status dot and "Today", so titles truncate early at 660–1200px panes | `panes/library-list--w900--light.png` | Fixed trailing grid |
| P2-16 | Agent error | Agent sidebar in a development build | "The agent host is not built": developer wording, shown as a red banner | `modals/agent-sidebar--w900--light.png` | Agent plugin copy |
| P2-18 | Video source page | Any width | The kind badge says "Document" for a video; the file shows as its hash ("b2e5c1d99a81b26b1523…"); the citation key is "itemc"; the player uses Chromium's default controls; "Annotate timestamp" and "Start range" are bordered web buttons | `panes/video--split-1280-33--light.png` | `SourcePage.tsx` kind label; media file card |
| P2-17 | Modals in dark mode | Settings, palette, w1440 dark | The window dim lightens the translucent sidebar while it darkens the content. Check this on a real window (the capture composites vibrancy over a fixed backdrop) | `modals/settings-app-local-api--w1440--dark.png` | `--color-bg-overlay` over vibrancy |

### P3

| # | Surface | Evidence |
|---|---|---|
| P3-1 | Bounce easing | `--kx-spring` `cubic-bezier(0.34, 1.3, 0.64, 1)` is used for badges and toasts. The impeccable detector flags it (advisory). It fits macOS when it is subtle, so keep the overshoot at 1.1 or below. |
| P3-2 | Side-stripe highlights | `review.css:2872` (open record row) and `motion/table/table.css:42` (drop target) use a 2–3px left stripe. Use the full-bleed selection band. |
| P3-3 | Home in narrow panes | Recent cards keep their 300px cover height at 207px panes, so one card fills the viewport. |
| P3-4 | Long collection and note names in the sidebar | They truncate correctly, but the full name is only in a native `title` tooltip. |
| P3-5 | Status bar | "Looking up references · 46 of 73" keeps running through every screenshot with no way to see what it is doing short of clicking. |

## Critique (impeccable)

`⚠️ DEGRADED: single-context (delegated read-only run)`. Assessment A came first, from the
screenshots and source. Assessment B (`impeccable detect --json apps/key-office/apps/key/src/renderer`)
was read afterwards: 4 findings (2 side stripes, 2 bounce easing). Questions skipped: delegated
run.

**Design specificity.** The parts that are Key's own are strong and specific to a research tool:
- the library row with its kind badge and tabular trailing metadata;
- the reader's capsule toolbar;
- Settings as a System Settings source list;
- serif cover cards.

The clunkiness is not taste. It is mechanics:
- controls that collapse, overlap or float away;
- fields that look switched off;
- three vocabularies of button and sheet.

A user experiences that as "web app", whatever the palette.

**Nielsen heuristics (0–4)**

| Heuristic | Score | Note |
|---|---|---|
| Visibility of system status | 3 | The status bar and progress are good. Background lookups never settle visibly. |
| Match with the real world | 3 | Mostly plain research language. Raw kind ids leak ("database"), "- -" file names. |
| User control and freedom | 3 | Escape closes everything measured; undo exists for batch edits. |
| Consistency and standards | **1** | Two button systems, pill and native controls side by side, three sheet designs, five overlay strategies. |
| Error prevention | 3 | Disabled defaults are sensible, but they look like enabled faint controls, and the reverse. |
| Recognition rather than recall | 2 | Overflowed tabs and toolbars hide commands with no "More" affordance. |
| Flexibility and efficiency | 3 | Palette, shortcuts, tab switcher. Initial focus on the wrong control costs a click on every open. |
| Aesthetic and minimalist design | 2 | Quiet at 1440px; noisy and broken below 520px panes, which splits produce all the time. |
| Error recovery | 2 | The agent banner and OpenAlex "Not found · Try again" give no next step. |
| Help and documentation | 3 | Explain popovers are rich, but detach from their anchors. |

**Cognitive load**
- The library header at 1440 offers 15 controls in two rows.
- The search page header offers 12.
- Database toolbars collapse nothing, so a 33% pane shows the full set wrapped.

**Personas**
- **Power user (split panes, keyboard):** hits P0-1, P0-2, P0-3 and P0-5 on the first split, and
  P1-18 on every open.
- **First-timer:** reads faint fields and "Add icon" as disabled (P1-6, P1-7), and meets
  browser-default buttons in "Add web or media".
- **Doctoral student with a 300-source library and a 13" laptop (1280px):** the 50/50 split of
  library and PDF that this persona lives in is exactly where the library header and database
  pages break.

**Technical audit scores (impeccable audit, web)**

| Dimension | Score | Why |
|---|---|---|
| Accessibility | 2 | Focus rings are good (469/474). Placeholders at 2.0–2.57:1, actionable text at 2.57:1, field edges at 1.09–1.34:1. |
| Performance | 3 | Not measured here. The library virtualises; no layout thrash was seen. |
| Theming | 3 | Tokens throughout and dark mode works. Missing field tokens. |
| Responsive (pane widths) | **1** | 186 unique overflow findings; container queries in only a few views. |
| Anti-patterns | 3 | Side stripes ×2, spring easing, pill web controls. |

## Harness

`scripts/ux-harness/` seeds the library, launches the hidden app and runs every check.
`scripts/ux-harness/README.md` lists the checks.

```sh
export PATH="$HOME/.nvm/versions/node/v22.23.1/bin:$PATH" CARGO_TARGET_DIR="$PWD/target"
npm run build -w @key/electron --prefix apps/key-office
cargo build --manifest-path crates/key-desktop-host/Cargo.toml
cargo build --manifest-path crates/key-kernel/Cargo.toml --bin key-kernel-host
node scripts/ux-harness/run.cjs                     # full run, about 20 min on a loaded machine
node scripts/ux-harness/run.cjs --quick             # 3 arrangements per surface
node scripts/ux-harness/run.cjs --baseline=target/ux-review/findings.json  # fails if any count rose
```

This review used three runs:
1. The full run, in `target/ux-review/`.
2. A second overlay and modal pass, in `target/ux-review/pass2-overlays/`. It added the
   right-edge (33% pane) placement and measured painted boxes.
3. A PDF and video pane pass, in `target/ux-review/pass2-panes/`.

`node scripts/ux-harness/sheets.cjs <dir>` rebuilds a run's contact sheets from its screenshots.

**Contact sheets**
- Location: `target/ux-review/sheets/`.
- Files: `<surface>--light.png`, `--dark.png` and `--overlays.png`, for 42 surfaces (91 sheets).
- Settings pages are in `settings-app--*.png` and `settings-workspace--*.png`.

**Known limits of this run**

Not opened:
- **Onboarding:** the harness runs with `KEY_SKIP_ONBOARDING`, and the reset was not honoured.
- **Quick capture:** it is its own window.
- **The workspace switcher.**
- **The launcher:** it is a separate window, not driven.
- **The Zotero and EndNote panels in the first run:** the second pass opened and measured them.

Covered only by code reading:
- Native context menus (tab strip, rows) are OS-placed and recorded in test mode, not measured.
- Overlays in reader views are drawn by the shell over a frozen frame. Their anchor-space
  translation is not exercised beyond the PDF page's own popovers.

Possible false positives:
- `outside-pane` includes inline links in rows that the row clips. About 40 of the 72 are
  that; they are the row-truncation problem, counted under S1 and S5.
- Overlays measured on a transparent wrapper (the database column menus reported 350–900px
  widths). The second pass measures the painted box instead.
- The board's sticky "+ New" overlapping cards. The probes now skip sticky elements.
