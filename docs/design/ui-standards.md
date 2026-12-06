# Key UI standards

Key should feel like a premium native macOS app: quiet, dense and consistent. This page sets
the layout rules every view follows. Each rule can be checked: by
`npm run check:ui-standards` (in `apps/key-office`) where a machine can check it, and by eye
against the reference surfaces where it cannot.

Colours are covered by `apps/key-office/CLAUDE.md` and `npm run check:theme-colors`. This page
covers everything else: spacing, type, sizes, radii, rows, focus, icons, chrome, states, motion,
overflow and window widths.

## Where the rules live

- **Tokens.** These are in `apps/key-office/apps/key/src/renderer/native.css`, in all three theme
  blocks (light, dark and system dark), next to the colour tokens. The scales are `--kx-space-*`,
  `--kx-font-size-*`, `--kx-weight-*`, `--kx-control-h*`, `--kx-row-h*`, `--kx-header-h`,
  `--kx-radius-*`, `--kx-icon*`, `--kx-focus-*`, `--kx-duration*` and `--kx-gutter`. The design
  system's `--key-ui-*` sizes map onto them inside the shell.
- **Primitives.** These are in `@key/design-system` (`packages/design-system`): `List` and
  `ListRow`, `SectionHeader`, `Toolbar` and `FieldRow`, with their CSS in
  `packages/design-system/src/styles.css`. New views use these instead of building their own
  row, header or toolbar.
- **Check.** `tools/check-ui-standards.mjs` (`npm run check:ui-standards`, tests
  `npm run test:ui-standards`) reads the lines of renderer CSS that differ from `main`. It fails
  on:
  - spacing off the scale;
  - a raw font size or radius;
  - an odd control height;
  - a rounded row highlight;
  - an enabled control (button, select, `[role=button]`) coloured `--kx-text-3`.

  To exempt a line, or a row's base rule, add `/* ui-standards: allow <reason> */`. Exemptions
  need a reason a reviewer would accept: display type, a sidebar source list, or a button that
  happens to be named `-item`.

## Reference surfaces

These already meet the bar, so match them when in doubt.

| Surface | Why it is the reference |
|---|---|
| Settings (`SettingsView.tsx`, `Settings.tsx`, `settings.css`) | It fills the window and has System Settings structure: one sidebar source list (Key on this Mac, then This workspace) with plain icons and inset rounded selection, a page title with one sentence saying what the page is for, grouped inset form rows with hairline dividers, 13px labels with 11px explanations, and controls aligned to a trailing edge. |
| Item context menu (`item-ui.tsx`, `menu.css`) | It follows NSMenu: 24px rows, 16px icons in a fixed leading column, shortcuts right-aligned in secondary text, hairline group separators, and a 12px radius with a pop shadow. |
| PDF reader toolbar (`pdf-reader.css`) | It is a single floating capsule of 28px icon buttons with 1px separators between groups, and nothing else on the page. |
| Library list (`reference-library.css`, after this pass) | It has 58px two-line rows with full-bleed hover and selection bands, a 30×34 kind badge, trailing tabular metadata, and a 20px gutter shared with the header. |
| Video transcript (`media.css`) | Its current line is a full-bleed band, and the timestamps sit in a fixed column. |

## Spacing

- **The base unit is 4px.** Padding, margin and gap take values from 0, 4, 8, 12, 16, 20, 24 or
  32, and beyond that any multiple of 8 (`--kx-space-1` … `--kx-space-12`).
- **Two half-steps exist only inside controls:** 2px (`--kx-space-0_5`), between an icon and
  its badge or for a segment track's inset, and 6px (`--kx-space-1_5`), for compact control
  padding and the gaps in icon groups. Hairline nudges under 2px are allowed; 3, 5, 7, 9, 10,
  14, 18 and so on are not.
- **Gutter.** The page gutter is 20px in list views and 24px (`--kx-gutter`) in pages and
  sheets. A header, the toolbar under it and the first column of its list share one leading
  edge.
- **Rhythm.** Related items are 4–8px apart, groups 12–16px, and sections 24–32px. A section
  header sits 12px above its content and 24px below the previous section.
- **Density.** Prefer the smaller step. Space is earned by hierarchy, not added for air.

## Type

All type uses the system font (`--kx-font`). Sizes come from the macOS text styles:

| Token | Size | Use |
|---|---|---|
| `--kx-font-size-mini` | 10px | Keycaps, count badges, dense table headers. Never for running text. |
| `--kx-font-size-caption` | 11px | Secondary metadata, hints, section header labels, status bar. |
| `--kx-font-size-small` | 12px | Toolbar controls, secondary lines in lists, form explanations. |
| `--kx-font-size-body` | 13px | Body text, list titles, form labels, menus. The default. |
| `--kx-font-size-title3` | 15px | Group titles in pages, sheet titles. |
| `--kx-font-size-title2` | 17px | Pane titles, inspector item titles. |
| `--kx-font-size-title1` | 22px | View titles ("All sources"). |
| `--kx-font-size-large` | 26px | Page titles of items (source, note) and empty-state heroes. |

- **No half-pixel sizes.** Display sizes above 26px exist only for the launcher, onboarding and
  emoji glyphs, each marked with an allow comment.
- **Weights.** Use 400 for text, 500 for controls and emphasis in lists, 600 for titles and
  section headers, and 700 only for view titles at 22px and above (`--kx-weight-*`). Do not
  use 600 below 11px.
- **Numbers.** Counts, dates in columns, sizes and page numbers use `tabular-nums`.
- **Line height.** Use 1.3–1.45 for UI text and 1.5–1.6 for reading text. A single-line
  control's line height is its height.
- **Reading and document text is exempt.** Note, canvas and DOCX content, the reading mode and
  web pages keep their own typography: they are document data, not chrome.

## Control and row heights

| Token | Height | Use |
|---|---|---|
| `--kx-control-h-sm` | 22px | Segments in a segmented control, inline chips, small icon buttons in rows. |
| `--kx-control-h` | 28px | The standard (macOS "regular") control: toolbar buttons, search fields, pop-up buttons, primary actions in toolbars. |
| `--kx-control-h-lg` | 32px | Controls in sheets and forms, and the large primary action of a sheet. |
| `--kx-row-h-compact` | 24px | Menu items, dense tables, sidebar rows in compact mode. |
| `--kx-row-h` | 28px | Single-line list and table rows, sidebar rows. |
| `--kx-row-h-double` | 44px | Two-line rows (title and detail). The library's richer rows are 58px. |
| `--kx-header-h` | 44px | Pane headers and tab bars. |

- One toolbar has one control height. A search field, buttons and pop-ups that sit side by side
  are all 28px.
- Icon-only buttons are square: 28×28 in toolbars, 22×22 inside rows.
- In a segmented control the track is 2px inset and each segment is 28×22 (icon) or hugs its
  label (text).

## Radii

| Token | Radius | Applies to |
|---|---|---|
| `--kx-radius-hair` | 2px | Selection markers, progress bars, drop indicators. |
| `--kx-radius-xs` | 4px | Keycaps, count badges, inline code, small chips in tables. |
| `--kx-radius-sm` | 6px | Buttons, fields, pop-ups, segments, the selection inside menus and source lists. |
| `--kx-radius-md` | 8px | Cards, grouped form sections, segmented tracks, inset panels. |
| `--kx-radius-lg` | 12px | Popovers, menus, floating toolbars, sheets and dialogs. |
| `--kx-radius-xl` | 16px | Large hero cards (onboarding, launcher) only. |
| `--kx-radius-pill` | 999px | Status capsules, tag pills, filter chips. |

- **Nested radii shrink.** An element inside a rounded container with padding `p` has radius
  `outer − p` (a 12px popover with 4px padding has 8px items; a 6px menu item is acceptable).
- **Content rows are never rounded** (see Rows).

## Rows and lists

- **A hovered or selected row in a list or table is a full-bleed band.** It spans the full width
  of its list, with no radius and no side margin. The row's content keeps the gutter as
  padding.
- **Hover** is `--kx-fill`.
- **Selection** in a focused list is `--kx-accent` with `--kx-accent-ink` text. Secondary text
  becomes the ink colour at about 78%, and icons and badges take `--kx-on-accent`.
- **Selection in an unfocused list** is `--kx-accent-soft` (content lists) or
  `--kx-sidebar-selected` (trees).
- **Keyboard focus** in a list is shown by the selection itself. Lists do not draw a focus ring
  around the whole list.
- **Inset rounded selection is the exception, not the rule.** It is used only where macOS uses
  it: menus, popovers, the command palette and search popup, sidebar source lists, and the
  settings sidebar.
- **Dividers.** Two-line rows in long lists can use a 0.5px `--kx-line` separator inset to the
  text column. Tables use horizontal hairlines only: no vertical grid lines except between
  data columns, and no outer border inside a pane. Never put both a separator and a gap
  between rows.
- **Columns.** A row has three parts: a leading column (icon or badge) of fixed width, a text
  column that truncates, and a trailing column of metadata. Trailing metadata is
  right-aligned, tabular and secondary.
- **Row actions** (star, remove, open) appear on hover or selection in the trailing column, as
  22px icon buttons. They never shift the layout when they appear.
- **Use `List` and `ListRow`** from `@key/design-system` for new lists.

## Section headers

- Use 11px, weight 600, `--kx-text-2`, sentence case. Do not use all caps or letter-spacing.
- A count follows the label in regular weight. Actions are small text buttons or 22px icon
  buttons at the trailing edge.
- The header is 28px high (minimum), 12px above its content, and on the gutter.
- `SectionHeader` in `@key/design-system`.

## Toolbars and headers

- **Window and pane headers are 44px.** The title sits on the leading edge, or is centred in a
  window toolbar, and the actions sit on the trailing edge. A hairline `--kx-line` separates a
  header from content only when the content scrolls under it.
- **Toolbar controls are 28px** and 8px apart. Groups are separated by 12–16px or a 1×16px
  `--kx-line` divider.
- **Quiet by default.** Toolbar buttons have no border and no shadow: they show `--kx-fill` on
  hover and the pressed or active state on toggle. Only the primary action (Add) is filled.
- **Order.** Navigation and title come first, then the view's filters, then view options
  (group, sort, view mode), then the primary action last.
- **Floating toolbars** (PDF, canvas) are a single capsule with a `--kx-radius-lg` radius, a 4px
  inset and the pop shadow, 16px from the edge.
- `Toolbar` in `@key/design-system`.
- **Overflow is never loss.** A header or toolbar that can run out of room is an
  `OverflowToolbar` (`@key/design-system/overflow`): each item has a priority (0 never leaves)
  and may first drop its label (`collapse="icon"`, the label marked `data-ovf-label`); what
  still does not fit goes into a trailing More (`…`) menu that presses it. Tab rows are
  `OverflowTabs` (every `SegmentedTabs` in the shell is one): tabs that do not fit go into an
  "N more" pop-up, and when not even the current tab fits, the row becomes one pop-up button
  naming it. Chip rows are a `ChipRow`: one line, chips that do not fit collapse into "+N", a
  row under 300px into a single "Filters" pop-up that counts what is on. Hiding something
  with no way back to it is not allowed.

## Forms and field rows

- **A field row** has a label column (minimum 96px, at most 30%) and a control column. Rows are
  at least 32px high, with 12px between the columns.
- **Grouped forms** (settings) put rows in an inset group with `--kx-radius-md`, a sunken
  background and hairline dividers that start at the row's text inset.
- **Explanations** go under the label in 11px `--kx-text-2`. Explain a group in one line under
  the group, not on every row.
- **Controls.** Trailing controls align to the group's trailing edge. Text fields fill the
  control column.
- `FieldRow` in `@key/design-system`.

**Fields and quiet controls**
- Text fields, search fields and pop-ups use the field tokens: `--kx-field-bg`, a 1px
  `--kx-field-border` edge (3:1 against the window and grouped forms), a `--kx-field-placeholder`
  placeholder (4.5:1) and the `--kx-field-focus` edge with the `--kx-accent-soft` halo when
  focused. The shared look is in `native.css` ("Text fields"); a field drawn by a wrapper (a
  search field with its icon) puts the edge on the wrapper.
- Disabled fields drop to `--kx-fill`, a `--kx-line` hairline and `--kx-text-3`, so on and off
  never look alike.
- An enabled control is never `--kx-text-3`: that colour is for disabled and decorative text.
  Quiet actions ("Add icon", "Add a property") use `--kx-text-2`.
- Inline titles (note, canvas, page) stay bare, as macOS titles do.

## Focus

- **Every focusable control** shows `:focus-visible` as a 2px `--kx-accent` outline
  (`--kx-focus-width`) with a 1px offset (`--kx-focus-offset`). Text fields use the accent
  border plus a 3px `--kx-accent-soft` halo instead.
- **Rows in a list** show focus through selection. A standalone focusable row (in a page, not
  a listbox) uses an inset outline (`outline-offset: -2px`), so the band is not outlined
  outside its bounds.
- **No clipping.** A container that clips text keeps room for the ring
  (`overflow: clip; overflow-clip-margin: 4px`).
- **No initial focus on help.** Never give initial focus to a help or explain button.

## Icons

- **Sizes.** 16px (`--kx-icon`) in rows, menus and toolbars; 12px (`--kx-icon-sm`) inline in
  text and in badges; 20px (`--kx-icon-lg`) only in empty states and sheet headers.
- **Colour.** Icons are `--kx-text-2` at rest and inherit the text colour on hover or
  selection. Tinted icons are kept for kinds (PDF red, web blue) and status.
- **Alignment.** An icon sits on a fixed-width leading column, centred on the first line of
  text in two-line rows, and has `flex: none` so it never collapses. An icon-only button is
  square, its icon centred, and it always has an `aria-label` and a tooltip.

## Sheets and popovers

- **Sheets** have a 12px radius and the pop shadow, and are at most 840px wide (720px for forms):
  - The header has a 15px semibold title and an 11–12px subtitle, centred, with a close button
    trailing.
  - The body has a 24px inset.
  - The footer is a hairline-separated bar: secondary actions on the leading edge, then Cancel,
    then the default button on the trailing edge (32px controls).
  - Esc closes; Return runs the default button.
- **Popovers and menus** have a 12px radius and a 4px inset, with 24px items using 6px inset
  selection. A popover is no wider than its content needs (at most 360px), and stays inside
  the window, flipping above its anchor when needed.
- **Placement is shared.** Every menu, popover, picker and hover card hangs from its anchor with
  `useAnchoredOverlay` (or `anchorTo`) from `@key/design-system/anchored`, on Floating UI: it
  flips at the window's edge, shifts to stay 8px inside, caps its size to the room there is,
  follows its anchor through scrolling and split-pane resizes, and is lifted into the top layer
  so no pane clips it. `<details class="…">` menus and `.kx-menu` panels whose panel is
  absolutely positioned are anchored to their trigger automatically. Never place an overlay
  with your own `getBoundingClientRect` arithmetic.
- **Full-window modals** (settings, the add sheet at narrow widths) dim the window with
  `--color-bg-overlay` and keep the 24px inset.

## Empty, loading and error states

- **Empty.**
  - A pane that has no items shows one centred block: a 20px icon in a 40px `--kx-fill` tile,
    a 15px title, one or two lines of 12px secondary text, and at most one button.
  - Do not use illustrations or exclamation marks.
  - A filtered list that is empty says what was filtered and offers to clear the filter.
- **Loading.**
  - Skeleton rows match the real row height and leading column. They are `--kx-fill`, with a
    1.4s pulse that is off under reduced motion.
  - Spinners only inside buttons and status items.
  - Waits, progress and the mark that answers an action come from Key's motion set
    (`renderer/motion.tsx`; see `assets/icons/README.md`, Motion), never from a stylesheet's own
    spinner or bar.
  - Never show a spinner and a skeleton together.
  - Content that loads in under 150ms shows no loading state.
- **Error.**
  - An inline banner sits above the content it concerns: `--kx-red` text on a 10% red tint,
    with an 8px radius, a 16px icon and one action (Retry, Show details).
  - A field error is 11px red under the field.
  - Errors say what happened and what to do, never a raw error code alone.

## Motion

- **Durations.** 120ms (`--kx-duration-fast`) for hover and press, 180ms (`--kx-duration`) for
  popovers, disclosure and selection, and 240ms (`--kx-duration-slow`) for sheets and sidebar
  collapse.
- **Easing.** `--kx-ease` for entrances and resizes, `--kx-spring` only for small elements
  that pop (badges, toasts).
- **Properties.** Animate only `opacity`, `transform` and, for the sidebar, `width`. Rows never
  animate their background on keyboard selection (it must keep up with key repeat).
- **Reduced motion.** `prefers-reduced-motion` and Key's reduced-effects setting turn
  transitions off (`reduced-effects.css`).

## Truncation and overflow

- **Single-line text in rows, tabs, toolbars and headers** truncates with an ellipsis
  (`overflow: hidden; text-overflow: ellipsis; white-space: nowrap`, or `.kx-truncate`) inside
  a flex item with `min-width: 0`; clamped text uses `.kx-clamp-2` / `.kx-clamp-3`. Truncated
  text shows its full text in a tooltip on hover, set by the shell
  (`@key/design-system/truncation`), unless the element has a tooltip of its own.
- **Titles** in pages wrap to at most two lines (`-webkit-line-clamp: 2`). Abstracts and notes
  previews clamp to three.
- **Never clip a control.** A toolbar that runs out of room collapses into its More menu
  (see Toolbars and headers). It never wraps, never overlaps, and never scrolls horizontally
  except inside a floating tool palette. A table keeps its columns readable by scrolling
  sideways inside itself, with the title column pinned; the page never scrolls sideways.
- **Scroll containers** sit at the pane level. Inner panels scroll only when they are
  independent (sidebar, inspector, list). A scrolling list keeps its header sticky with a
  hairline that appears when content scrolls under it.
- **Numbers and dates** never wrap.

## Window widths (900–2560px)

Key's minimum window width is 900px. Layout is set by the pane, never the viewport, because a
pane's width depends on the sidebar, the inspector and splits. The shared tiers
(`PANE_TIERS` in `@key/design-system/overflow`) are **narrow** below 520px, **medium** 520–760px
and **wide** above 760px; the shell writes the tier on every pane as `data-pane-tier`, so CSS
says `[data-pane-tier="narrow"] .x { … }` and JS uses `usePaneTier`. `.key-content-pane` is
also an inline-size container, so lengths use `cqi`, never `vw` (`check:ui-standards` fails on
`vw` in pane layout).

| Pane width | Behaviour |
|---|---|
| < 520px (narrow) | Single column. Headers stack the title over one line of controls; view options drop into More. List rows put the title on its own line with the details and status under it. Chip rows become a Filters pop-up. |
| 520–1000px | Toolbars on one row, labels dropping to icons and then into More as needed. Floating tool palettes align to the leading edge and stack the zoom control above them. |
| 1000–1440px | The design width. Everything on one row. |
| > 1440px | Content that is read (pages, notes, settings forms) keeps a measure: 720px forms, 760px reading text, centred. Lists and tables grow, but trailing metadata stays a fixed column, so a row does not spread its parts across 2000px. |

- **No jumps.** When the window narrows, nothing overlaps, no control changes height and no row
  changes height. Wrapping happens at a container query, not by accident of flex-wrap halfway
  through a word.
- **Sidebar and inspector.** The sidebar is 180–360px (default 240px) and the inspector
  280–420px. Below a 900px window the inspector overlays rather than squeezing the content
  under 480px.
