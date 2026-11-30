---
name: Key
description: A native-feeling macOS research workspace; quiet, dense, system-font chrome around documents that keep their own look.
colors:
  window: "#ffffff"
  raised: "#ffffff"
  sunken: "#f5f5f7"
  sidebar: "#ececee"
  ink: "#1d1d1f"
  ink-secondary: "#6e6e73"
  ink-tertiary: "#a1a1a6"
  hairline: "rgb(0 0 0 / 0.07)"
  hairline-strong: "rgb(0 0 0 / 0.13)"
  fill: "rgb(0 0 0 / 0.045)"
  fill-strong: "rgb(0 0 0 / 0.075)"
  key-blue: "#0a6cff"
  key-blue-text: "#0a5fd6"
  key-blue-soft: "rgb(10 108 255 / 0.11)"
  on-accent: "#ffffff"
  status-green: "#1f9d55"
  status-amber: "#c77700"
  status-red: "#d93a30"
  indigo: "#5b5bd6"
  window-dark: "#1e1e20"
  raised-dark: "#28282b"
  sunken-dark: "#19191b"
  sidebar-dark: "#262628"
  ink-dark: "#f2f2f4"
  ink-secondary-dark: "#a1a1a8"
  ink-tertiary-dark: "#6c6c73"
  key-blue-dark: "#3d8bff"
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
    backgroundColor: "{colors.key-blue}"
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
    backgroundColor: "{colors.fill}"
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
    height: "58px"
  list-row-selected:
    backgroundColor: "{colors.key-blue}"
    textColor: "{colors.on-accent}"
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
almost absent from the chrome: greys built from translucent black or white, one blue for
selection, focus and the one primary action, and tinted kind badges.

The documents are the exception and the point. PDF pages, saved web pages, notes, canvases and
DOCX documents keep their own typography and colours in both themes; the chrome steps back
around them. Density is high (58px two-line library rows, 24px menu items, 28px controls), and
space is earned by hierarchy, not added for air.

This file records the incumbent system as implemented in
`apps/key-office/apps/key/src/renderer/native.css` (tokens) and
`apps/key-office/packages/design-system/src/styles.css` (`kui-*` primitives), and the rules in
`docs/design/ui-standards.md`. Where code and rules disagree, the rules are the target; the
known gaps are listed in `docs/design/ux-review.md`.

**Key Characteristics:**
- System font, macOS text-style scale (10/11/12/13/15/17/22/26px), no half pixels.
- Translucent-neutral greys, one accent (Key Blue), status colours only for status.
- 4px spacing grid with 2px and 6px half-steps inside controls.
- Full-bleed row bands for content lists; inset rounded selection only in menus, popovers,
  the palette and source lists.
- Light, dark and system appearance, every colour a `--kx-*` token.

## Colors

A near-monochrome chrome of translucent greys over white or graphite, with a single blue.

### Primary
- **Key Blue** (#0a6cff light, #3d8bff dark): selection bands in focused lists, focus rings,
  the one filled primary button per view, pressed toggles (as Key Blue Soft), links as Key
  Blue Text (#0a5fd6).

### Neutral
- **Window** (#ffffff / #1e1e20): content panes.
- **Raised** (#ffffff / #28282b): menus, popovers, sheets, selected segments.
- **Sunken** (#f5f5f7 / #19191b): grouped form backgrounds, table headers.
- **Sidebar** (#ececee at 55% over vibrancy / #262628): the source-list sidebar.
- **Ink, Secondary Ink, Tertiary Ink** (#1d1d1f, #6e6e73, #a1a1a6): text, metadata and
  icons at rest, placeholders and disabled.
- **Hairline / Strong Hairline** (black or white at 7% / 13%): separators and control
  borders.
- **Fill / Strong Fill** (black or white at 4.5–5.5% / 7.5–9%): hover, search fields,
  segmented tracks.

### Status
- **Green, Amber, Red, Indigo** (#1f9d55, #c77700, #d93a30, #5b5bd6): status capsules,
  retraction and error banners, kind accents. Never decorative.

**The One Blue Rule.** Key Blue marks selection, focus and the single primary action. A
second filled blue button on the same view is a bug.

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
- Responsive behaviour is meant to come from container queries on `.key-content-pane`
  (< 560px single column; 560–1000px wrap view options; 1000–1440px design width; > 1440px
  reading measures of 720px forms and 760px text).
- Pane headers are 44px; toolbar controls 28px and 8px apart.

## Elevation & Depth

Flat at rest, lifted only for things that float. Panes are separated by hairlines and tonal
steps (window, sunken, sidebar), not shadows.

### Shadow Vocabulary
- **Small** (`0 0.5px 1px rgb(0 0 0 / 0.08), 0 0 0 0.5px rgb(0 0 0 / 0.07)`): raised push
  buttons.
- **Card** (`0 1px 2px rgb(0 0 0 / 0.05), 0 0 0 0.5px rgb(0 0 0 / 0.08)`): selected segments,
  cards.
- **Lift** (`0 8px 24px -8px rgb(0 0 0 / 0.18), 0 0 0 0.5px rgb(0 0 0 / 0.08)`): hover cards,
  drag previews.
- **Pop** (`0 12px 32px -6px rgb(0 0 0 / 0.2), 0 0 0 0.5px rgb(0 0 0 / 0.12)`): menus,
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
  Key Blue Soft with Key Blue text when pressed.
- **Primary:** Key Blue, white 13px/500 text, 28px in toolbars (32px in sheets), 6px radius,
  a hairline inner highlight; brightens 6% on hover.
- **Icon-only:** square, 28×28 in toolbars and 22×22 in rows, with `aria-label` and tooltip.

### Chips
- **Tag pills and filter chips:** pill radius, Fill background, Secondary Ink, 22px.

### Inputs / Fields
- **Search field:** Fill background with no border at rest, 28px, magnifier at 9px inset;
  Window background and Key Blue border on focus.
- **Form fields (sheets, settings):** 32px, hairline border, 6px radius; Key Blue border plus
  a 3px Key Blue Soft halo on focus.

### Segmented control
- 2px-inset Fill track with 8px radius; segments 28×22 (icon) or hugging their label; the
  selected segment is Raised with the Card shadow.

### Lists
- **Library row:** 58px two-line full-bleed band, 30×34 kind badge, trailing tabular
  metadata, 20px gutter; Key Blue selection when focused, Key Blue Soft when not.

### Menus and popovers
- 12px radius, 4px inset, Pop shadow, 24px items with 16px icons in a fixed leading column,
  6px inset selection, shortcuts right-aligned in Secondary Ink.

### Sheets
- Drop from the window, 12px radius, Pop shadow, at most 840px wide (720px for forms), 24px
  body inset, a hairline footer with Cancel then the default button trailing; the window is
  dimmed, sidebar and tab bar included.

## Do's and Don'ts

### Do:
- **Do** take every colour, size, radius and duration from a `--kx-*` token.
- **Do** keep one control height per toolbar (28px) and one primary button per view.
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
