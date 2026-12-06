---
name: Key
description: A native-feeling macOS research workspace; quiet system-font chrome with Key teal for action and selection, around documents that keep their own look.
colors:
  window: "#ffffff"
  raised: "#ffffff"
  sunken: "#f5f5f7"
  sidebar: "#ececee"
  ink: "#1d1d1f"
  ink-secondary: "#67676c"
  ink-tertiary: "#a1a1a6"
  hairline: "rgb(0 0 0 / 0.08)"
  hairline-strong: "rgb(0 0 0 / 0.14)"
  fill: "rgb(0 0 0 / 0.05)"
  fill-strong: "rgb(0 0 0 / 0.08)"
  field-border: "rgb(0 0 0 / 0.44)"
  key-teal: "#177878"
  key-teal-text: "#136a6a"
  key-teal-soft: "rgb(23 120 120 / 0.11)"
  selection-inactive: "rgb(23 120 120 / 0.13)"
  on-accent: "#ffffff"
  match: "rgb(255 196 0 / 0.36)"
  status-green: "#1f9d55"
  status-amber: "#c77700"
  status-red: "#d93a30"
  indigo: "#5b5bd6"
  window-dark: "#1e1e20"
  raised-dark: "#2a2a2d"
  sunken-dark: "#19191b"
  sidebar-dark: "#262628"
  ink-dark: "#f2f2f4"
  ink-secondary-dark: "#a1a1a8"
  ink-tertiary-dark: "#67676d"
  key-teal-dark: "#5cc4c0"
  key-teal-text-dark: "#7dd3cf"
  on-accent-dark: "#111114"
  dense-sunken: "#f4f3ec"
  dense-sidebar: "#e9e7da"
  dense-sidebar-dark: "#212019"
typography:
  large:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Display, system-ui, sans-serif"
    fontSize: "26px"
    fontWeight: 700
    lineHeight: 1.2
  title1:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Display, system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 700
    lineHeight: 1.25
  title2:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 600
    lineHeight: 1.3
  title3:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.3
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.4
  small:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.35
  caption:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 400
    lineHeight: 1.35
  mini:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, system-ui, sans-serif"
    fontSize: "10px"
    fontWeight: 500
    lineHeight: 1.3
  reading:
    fontFamily: "New York, Iowan Old Style, Charter, Georgia, serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.55
rounded:
  hair: "2px"
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "12px"
  xl: "16px"
  pill: "999px"
spacing:
  "0_5": "2px"
  "1": "4px"
  "1_5": "6px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "5": "20px"
  "6": "24px"
  "8": "32px"
  "10": "40px"
  "12": "48px"
components:
  button-primary:
    backgroundColor: "{colors.key-teal}"
    textColor: "{colors.on-accent}"
    rounded: "{rounded.sm}"
    padding: "0 12px"
    height: "28px"
  button-toolbar:
    backgroundColor: "transparent"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.sm}"
    padding: "0 8px"
    height: "28px"
  button-toolbar-hover:
    backgroundColor: "{colors.fill}"
    textColor: "{colors.ink}"
  search-field:
    backgroundColor: "{colors.window}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "0 36px 0 28px"
    height: "28px"
  segmented-track:
    backgroundColor: "{colors.fill}"
    rounded: "{rounded.md}"
    padding: "2px"
  segmented-segment-selected:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    size: "28px 22px"
  list-row:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    padding: "0 20px"
    height: "56px"
  list-row-selected:
    backgroundColor: "{colors.key-teal}"
    textColor: "{colors.on-accent}"
  list-row-selected-inactive:
    backgroundColor: "{colors.selection-inactive}"
    textColor: "{colors.ink}"
  quiet-action:
    backgroundColor: "transparent"
    textColor: "{colors.key-teal-text}"
    rounded: "{rounded.sm}"
    height: "26px"
  menu:
    backgroundColor: "{colors.raised}"
    rounded: "{rounded.lg}"
    padding: "4px"
  menu-item:
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    height: "24px"
  sheet:
    backgroundColor: "{colors.raised}"
    rounded: "{rounded.lg}"
    padding: "24px"
    width: "720px"
  tag-pill:
    backgroundColor: "{colors.fill}"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.pill}"
    height: "22px"
---

# Design System: Key

## Overview

**Creative North Star: "The Quiet Study"**

Key's chrome is a well-kept study: everything a researcher needs within reach, nothing asking
for attention. The interface borrows the grammar of the Mac itself (source-list sidebars,
NSMenu menus, grouped System Settings forms, sheets that drop from the window, a single
floating capsule toolbar over a document) and sets it in the system font at 13px. Colour is
almost absent from the chrome: greys built from translucent black or white, one colour (Key's
teal, from the logo) for selection, focus, the one primary action and quiet actions that
are enabled, and tinted kind badges. This is design direction F, "Refined + Key accent"
(`docs/design/explorer`), chosen on 2026-11-30.

The documents are the exception and the point. PDF pages, saved web pages, notes, canvases and
DOCX documents keep their own typography and colours in both themes; the chrome steps back
around them. Density is high (56px two-line library rows, 24px menu items, 28px controls), and
space is earned by hierarchy, not added for air. A second mode, **Dense** (direction E), sets
the same language at Finder density with Key's keycap shell and filled marks (see Modes).

This file records the incumbent system as implemented in
`apps/key-office/apps/key/src/renderer/native.css` (tokens) and
`apps/key-office/packages/design-system/src/styles.css` (`kui-*` primitives), and the rules in
`docs/design/ui-standards.md`. Where code and rules disagree, the rules are the target; the
known gaps are listed in `docs/design/ux-review.md`.

**Key Characteristics:**
- System font, macOS text-style scale (10/11/12/13/15/17/22/26px), no half pixels.
- Translucent-neutral greys, one accent (Key Teal), status colours only for status.
- 4px spacing grid with 2px and 6px half-steps inside controls.
- Full-bleed row bands for content lists; inset rounded selection only in menus, popovers,
  the palette and source lists.
- Light, dark and system appearance, every colour a `--kx-*` token.

## Colors

A near-monochrome chrome of translucent greys over white or graphite, with a single teal.

### Primary
- **Key Teal** (#177878 light, #5cc4c0 dark; 5.3:1 and 8:1 on the window): selection bands in
  focused lists, focus rings, the one filled primary button per view (white label in light,
  near-black #111114 in dark, both over 4.5:1), checkboxes, switches and segmented selections,
  pressed toggles (as Key Teal Soft).
- **Key Teal Text** (#136a6a / #7dd3cf): links and quiet actions that are enabled ("Add icon",
  "Add cover", "Add a property", "Edit", "Show all"). Never grey: grey means disabled.
- **Inactive selection** (teal at 13% / 22%): a selected row in a list without focus.
- **Accent choice:** Settings › Appearance offers Key teal (default), Leaf green, Blue, Indigo,
  Orange, Pink and Graphite for Key's own theme; each holds AA on every surface of every mode
  (`KEY_ACCENTS` in `crates/key-plugin-api/src/theme.rs`).

### Neutral
- **Window** (#ffffff / #1e1e20): content panes.
- **Raised** (#ffffff / #2a2a2d): menus, popovers, sheets, selected segments.
- **Sunken** (#f5f5f7 / #19191b): grouped form backgrounds, table headers.
- **Sidebar** (#ececee at 55% over vibrancy / #262628): the source-list sidebar.
- **Ink, Secondary Ink, Tertiary Ink** (#1d1d1f, #67676c, #a1a1a6): text; metadata,
  placeholders and icons at rest (4.5:1 on every surface); disabled and decorative only.
- **Hairline / Strong Hairline** (black or white at 8% / 14–15%): separators.
- **Fill / Strong Fill** (black or white at 5–6% / 8–10%): hover, segmented tracks.
- **Field edge** (black at 44% / white at 36%, 3:1 on every surface; 56% / 48% on hover):
  every text and search field, so an enabled field never reads as switched off.
- **Disabled** (`--kx-disabled-bg`, `-text`, `-border`): fill, ink and edge drop together.
- **Match** (Key's highlight yellow as a tint): matched search terms.
- **Kind colours** (`--kx-kind-*`): the tint and glyph of kind badges (article, PDF, web,
  book, dataset, video, note, report…), the fill of filled ones.

### Status
- **Green, Amber, Red, Indigo** (#1f9d55, #c77700, #d93a30, #5b5bd6): status capsules,
  retraction and error banners, kind accents. Never decorative.
- **Magic** (`--kx-magic`, #c81e9e / #ff74d4): the spark of the agent icon, the one colour
  outside the palette. Nothing else uses it.
- **Icon caret** (`--kx-glyph-caret`): the caret stroke inside an icon is Key Teal; on
  disabled, selected, current, pressed and checked controls and on every accent-filled or
  destructive surface it is `currentColor`, so it never vanishes or misleads.

**The One Teal Rule.** Key Teal marks selection, focus, the single primary action and
enabled quiet actions. A second filled teal button on the same view is a bug, and teal is
never decoration.

**The Document Is Not Chrome Rule.** User colours, highlight colours and document content
keep their real values in both themes; only chrome follows the tokens.

## Typography

**Display Font:** SF Pro Display (system, via `-apple-system`)
**Body Font:** SF Pro Text (system)
**Reading Font:** New York, with Iowan Old Style and Charter as fallbacks

**Character:** the Mac's own voice for chrome, a book serif for quotes and reading mode.

### Hierarchy
- **Large** (700, 26px): page titles of items (source, note) and empty-state heroes.
- **Title 1** (700, 22px): view titles ("All sources").
- **Title 2** (600, 17px): pane titles, inspector item titles.
- **Title 3** (600, 15px): group titles, sheet titles.
- **Body** (400, 13px): list titles, form labels, menus. The default.
- **Small** (400–500, 12px): toolbar controls, secondary lines, form explanations.
- **Caption** (400–600, 11px): metadata, hints, section header labels, status bar.
- **Mini** (500, 10px): keycaps, count badges, dense table headers; never running text.

**The Tabular Numbers Rule.** Counts, dates in columns, sizes and page numbers use
`tabular-nums` and never wrap.

## Layout

- 4px grid (`--kx-space-*`), with 2px and 6px half-steps only inside controls.
- Gutters: 20px in list views, 24px (`--kx-gutter`) in pages and sheets; a header, its
  toolbar and the first list column share one leading edge.
- Shell: translucent sidebar (180–360px, default 240px), tab strip, content pane, optional
  inspector (280–420px), status bar. Windows from 900px to 2560px.
- Shell composition is a layout, not a fixed arrangement (Settings › Layout,
  `shared/shell-layout.ts`, `shell/layout.css`). Columns left to right in DOM order, so focus
  follows what is drawn: activity bar (48px, icons 36px, a 3px accent mark on its outer edge for
  the open part, Settings at its foot), sidebar (left, right or hidden), vertical tabs (220px,
  or 52px narrow: a group header per editor group, pinned tabs as an icon grid, the shown tab a
  raised `--kx-bg` plate with Shadow Small), then the main column: the title band (40px, 32px
  compact; traffic lights centred in it, and whichever band starts under them keeps clear) over
  the content, with the inspector and edge panels docked either side (inspector outermost) or
  panels across the foot.
- Tabs come attached (Key's strip, accent-soft plate and 2px underline), floating (8px-radius
  pills on the window chrome; the shown tab is a `--kx-bg` pill with the Card shadow, matching
  the card below it) or compact (24px, 4px radius). Under vertical tabs each group keeps a
  header with its tab's title, Share and Split.
- The content on a card: an inset of `--kx-space-1/2/3` and rounding of `--kx-radius-sm/md/lg`
  only. The chrome around cards is the sidebar's material, each card `--kx-bg` with the Card
  shadow, docks become cards too, and the sash between groups is the gap itself (drawn on hover
  only). Floating tabs always sit on a card (at least the small inset and medium rounding).
  Native views take the same rectangle and corners (`ui.content.setFrame`).
- Presets: Classic, Activity bar, Vertical tabs (medium inset, medium rounding), Focus (no
  sidebar, floating tabs, large inset and rounding) and Compact (compact tabs and title bar).
  The Dense mode suggests Compact.
- Responsive behaviour is meant to come from container queries on `.key-content-pane`
  (< 560px single column; 560–1000px wrap view options; 1000–1440px design width; > 1440px
  reading measures of 720px forms and 760px text).
- Pane headers are 44px; toolbar controls 28px and 8px apart.

## Elevation & Depth

Flat at rest, lifted only for things that float. Panes are separated by hairlines and tonal
steps (window, sunken, sidebar), not shadows.

### Shadow Vocabulary
- **Small** (`0 0.5px 1px rgb(0 0 0 / 0.1), 0 0 0 0.5px rgb(0 0 0 / 0.1)`): raised push
  buttons.
- **Card** (`0 1px 2px rgb(0 0 0 / 0.06), 0 0 0 0.5px rgb(0 0 0 / 0.08)`): selected segments,
  cards.
- **Lift** (`0 8px 24px -8px rgb(0 0 0 / 0.18), 0 0 0 0.5px rgb(0 0 0 / 0.08)`): hover cards,
  drag previews.
- **Pop** (`0 12px 32px -6px rgb(0 0 0 / 0.22), 0 0 0 0.5px rgb(0 0 0 / 0.12)`): menus,
  popovers, sheets, floating toolbars.

**The Float Earns The Shadow Rule.** Only menus, popovers, sheets, floating toolbars and
hover cards cast the Pop or Lift shadow. Toolbar buttons have no border and no shadow.

## Shapes

Gently rounded, nested radii shrink inward: 6px controls and menu selections, 8px cards,
grouped forms and segmented tracks, 12px menus, popovers, sheets and floating toolbars, 16px
only for onboarding and launcher hero cards, pills only for tags, status capsules and filter
chips. Content rows are never rounded.

## Components

### Buttons
- **Toolbar (quiet):** transparent, Secondary Ink, 28px high, 6px radius; Fill on hover,
  Key Teal Soft with Key Teal text when pressed.
- **Quiet action:** transparent, Key Teal Text, 12px, 26px high; Fill on hover. For enabled
  page actions ("Add icon", "Add cover", "Add a property").
- **Primary:** Key Teal, its ink (white in light, near-black in dark) at 13px/500, 28px in
  toolbars (32px in sheets), 6px radius, a hairline inner highlight.
- **Icon-only:** square, 28×28 in toolbars and 22×22 in rows, with `aria-label` and tooltip.

### Chips
- **Tag pills and filter chips:** pill radius, Fill background, Secondary Ink, 22px.

### Inputs / Fields
- **Search field:** field background with the 3:1 field edge (an inset ring, so nothing
  moves), 28px, magnifier at 9px inset; the edge darkens on hover; Key Teal edge plus a 3px
  Key Teal Soft halo on focus.
- **Form fields (sheets, settings):** 32px, the same edge, 6px radius and focus.

### Segmented control
- 2px-inset Fill track with 8px radius; segments 28×22 (icon) or hugging their label; the
  selected segment is Raised with the Card shadow.

### Lists
- **Library row:** `--kx-row-h-library` (56px) two-line full-bleed band, a
  `--kx-badge-w`×`--kx-badge-h` (30×34) kind badge tinted with its kind colour (filled when the
  mode or the person says so), trailing tabular metadata, `--kx-gutter-list` (20px) gutter;
  Key Teal selection when focused, Inactive selection when not.
- **Source list:** grey selection (`--kx-sidebar-selected`), accent icons; filled with the
  accent in Dense.

### Modes
Theme plugins may declare modes; Key's own theme has two (`key-modes.json`), picked in
Settings › Appearance under the theme tiles, with density applied on top:
- **Default** (direction F): everything above.
- **Dense** (direction E): 22px controls, 22px rows, 24px table rows and heads, 40px library rows, 36px headers, 12px
  body, 18px/700 view titles, 12px list gutter, 5px control radius; the keycap shell (sidebar
  #e9e7da / #212019, sunken #f4f3ec), ink titles, 11%/19% hairlines; filled 20×24 kind badges,
  solid status capsules, filled source-list selection and 600 row titles.

### Menus and popovers
- 12px radius, 4px inset, Pop shadow, 24px items with 16px icons in a fixed leading column,
  6px inset selection, shortcuts right-aligned in Secondary Ink.

### Sheets
- Drop from the window, 12px radius, Pop shadow, at most 840px wide (720px for forms), 24px
  body inset, a hairline footer with Cancel then the default button trailing; the window is
  dimmed, sidebar and tab bar included.

## Icons, logo and motion

One drawing language, taken from the logo: the Caret K is a teal caret bar and one ink chevron,
so every icon is ink strokes plus one teal caret stroke. Full rules and file formats are in
`assets/icons/README.md` and `assets/logo/README.md`; the approved drawings are the pages in
`docs/design/icon-options/` and `docs/design/logo-options/`.

- **Sources.** `assets/icons/key-icons.json` (app) and `assets/icons/key-editor-icons.json`
  (document and slide editors). `node apps/key-office/scripts/build-icons.mjs` writes the two
  generated `glyphs.ts` files; never edit those. Draw with `<Icon name>` (`renderer/icons.tsx`)
  or `<Glyph>` in the reader; the editors use office-kit's `Icon`.
- **Grid.** 16 by 16, stroke centres within 1.75 to 14.25, one weight (1.5 at 16px, scaled by
  `glyphStroke`), round caps and joins, container corners 1.5, parallel strokes 2.5 apart,
  three to five strokes per icon.
- **Colour.** Ink is `currentColor`. The caret stroke is `--kx-glyph-caret` (Key Teal), and
  `currentColor` on selected, disabled, accent-filled and destructive controls. Nothing else in
  an icon is coloured, except the agent's spark (`--kx-magic`).
- **States.** Rest is outline. Selected is the filled body with the inner strokes cut out;
  line-only icons get heavier instead.
- **One icon, one meaning.** Never reuse an icon for a different thing: draw a new one and add
  it to the JSON. A user's database, a database search and a dataset are three icons; so are
  cite, quote, references and bibliography.
- **Fixed metaphors.** The agent is the orbit with its spark; automations and AI fill are the
  wand; no sparkles for AI. No plain characters or emoji in place of an icon.
- **Logo.** Files in `assets/logo/`: the mark, the Pearl (light) and Graphite (dark) tiles and
  the lockups. In the app, draw the mark with `--kx-accent` for the caret and `currentColor`
  for the chevron. `apps/key-office/scripts/build-app-icon.mjs` makes the app icon PNG.
- **Motion.** Waits, progress and the mark that answers an action come from
  `renderer/motion.tsx` (`Waiting`, `ProgressRing`, `ProgressBar`, `ProgressPage`,
  `ProgressSpines`, `ProgressDots`, `ProgressSteps`, `ProgressStages`, `ProgressChips`,
  `ActionMark`). Each wait shows what Key is doing (looking up details, searching, reading,
  indexing, syncing, the agent at work); the plain spinner is for a wait with no story. A new
  wait gets its own drawing in the grid from the icon's own paths, never a stylesheet spinner
  or bar. Everything rests on a still frame under reduced motion.

## Do's and Don'ts

### Do:
- **Do** take every colour, size, radius and duration from a `--kx-*` token.
- **Do** keep one control height per toolbar (`--kx-control-h`) and one primary button per view.
- **Do** colour enabled quiet actions with `--kx-accent-text`; keep `--kx-text-3` for disabled
  and decoration.
- **Do** read heights JS needs (virtualised rows) from the live tokens (`useTokenPx`), so modes
  and density switch live.
- **Do** truncate single-line text with an ellipsis in a `min-width: 0` flex item and put the
  full text in a tooltip.
- **Do** anchor every menu and popover to its trigger, inside the window, flipping when it
  would overflow.

### Don't:
- **Don't** use pill-shaped text inputs or 999px-radius push buttons in the shell (the
  design-system root's beUI defaults); they read as web forms.
- **Don't** use slide-over drawers, blurred scrims or unicode glyphs as icons.
- **Don't** round content rows or put both a separator and a gap between rows.
- **Don't** re-theme document content.
- **Don't** hard-code an accent colour anywhere, main process included: the person may pick
  another one.
