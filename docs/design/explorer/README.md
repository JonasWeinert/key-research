# Key design explorer

A self-contained page for choosing Key's next design direction. It renders six complete token
sets, every shell component in every state, five whole screens and a side-by-side compare, all
from the findings in [`../ux-review.md`](../ux-review.md) (systemic causes S1–S8, P0/P1).

Open `index.html` in a browser straight from the repository. It is fully offline: no CDN, system
fonts, and Source Serif 4 loaded from `plugins/first-party/org.key.theme-paper/fonts/`.

| File | What it holds |
|---|---|
| `index.html` | Page shell and the SVG icon sprite |
| `tokens.js` | The six directions: colours (light and dark), sizes, fonts, behaviour flags, rationale, fixes; the accent and background choices |
| `explorer.css` | Every component, written only against `--kx-*` tokens |
| `explorer.js` | Token resolution, background derivation, WCAG maths, the shared overlay placement, the overflow primitives, global search, all views |
| `shots/` | Captures of each direction, light and dark, at 1440px and in a 360px pane; the search scenario; the background control |

## Controls

- **Direction:** the A–F segmented control (the current name sits beside it), or the keys 1–6.
- **Badges:** the direction's own kind badges, or force tinted or filled ones in any direction.
- **Appearance:** Light, Dark or Auto (follows the system).
- **Layout:** the shell layouts Key ships (Settings › Layout): Classic, Activity bar, Vertical
  tabs, Focus, Compact, and Right-hand (sidebar and activity bar on the right, inspector on the
  left). The Screens view draws every window in the chosen one: the activity bar, the sidebar on
  either side or hidden, vertical tabs with a header per group, floating or compact tabs, and the
  content on a card with an inset and rounding from the spacing and radius scales
  (`#view=screens&layout=focus`).
- **Density:** Compact, Regular or Comfortable. This changes heights and gutters only; type sizes
  and the spacing scale stay fixed.
- **Accent:** each direction's own, or one of seven system-style accents. Accent text is
  recomputed so it holds 4.5:1 on every surface.
- **Background:** the direction's own window colour, six presets (White, Snow, Paper, Keycap,
  Sage, Mist, each with its own light and dark value) or a custom colour from the `+` swatch.
  See *Background control* below.
- **Pane width:** 200–1400px. Every component demo sits in a pane frame of that width. The
  presets 20/80, 33/67 and 50/50 set the narrow side of a split in a 1280px window with a 240px
  sidebar (208, 343 and 520px). The edge of any frame can also be dragged, or moved with the
  arrow keys once focused.
- **Views:** Overview (rationale, fixes, contrast table, tokens, type, sizes), Components,
  Screens (library list, Search everything, source page with inspector, database in a narrow
  split, Settings) and Compare (any two directions side by side).

State is kept in localStorage and the URL hash, so a link reproduces a view:
`index.html#view=screens&dir=E&theme=dark&bg=keycap&badges=filled&pane=343`. A custom
background is written as its hex value (`bg=%23c9d6c3`).

## The directions

### A. Refined native
Today's Key, corrected where the audit measured it failing. System font at 13px, translucent
greys, one blue. It adds the missing field tokens, moves placeholders and quiet actions from
`--kx-text-3` to `--kx-text-2`, and puts every toolbar, tab row and chip row on the overflow
primitives. Lowest migration cost: a token update plus the S1–S6 primitives.

### B. Pro dense
Finder and Xcode density: 22px controls, 22px table rows, 40px two-line library rows, 12px body
text, stronger 10% hairlines, a bordered search field and grey inactive selection. About 18
library rows fit where A shows 12. Cost: smaller hit targets and body text below the macOS
default.

### C. Calm editorial
Reading first. Warm neutrals, Source Serif 4 for content (row titles, page titles, abstracts,
quotes), system font for chrome, an ink-blue accent, 68px rows and 28–32px gutters. Cost: about
30% fewer rows per screen than A and a second family to maintain.

### D. Confident accent
Key's own colours from its logo: the keycap khaki tints the sidebar, the logo ink sets the titles
at heavier weights, and the logo green (deepened to 5:1) is the accent. Kind badges, the source
list selection and status capsules are filled. Controls, menus and sheets stay standard macOS
shapes. Cost: a non-blue default accent, and more colour density in long lists.

### E. Bold dense
D's palette and character in B's metrics: keycap shell, ink titles, leaf-green accent, filled
badges, filled source-list selection and solid capsules, at 22px controls, 40px library rows,
12px body and a 12px list gutter. Retuned rather than copied: view titles at 700 and 18px; badges
shrunk to 20×24 with a 13px glyph; capsules at 11px semibold on fills darkened until their label
holds 4.5:1; hairlines at 11% and 19% so dense regions group by line. Cost: B's smaller targets and
12px body, and D's non-blue accent.

### F. Refined + Key accent
The first round's recommendation, built out: A's metrics, greys, grey source-list selection and
tinted badges, with D's leaf green as the accent for selection, focus, the primary button and
enabled quiet actions ("Add icon", "Edit"). Filled badges are available from the Badges control;
the system blue stays available from the Accent control. Cost: a non-blue default accent.

Each direction's Overview lists the audit findings it fixes and the impeccable principles it
applies (Operate mode, Colorize strategy, Typeset, Layout, Adapt, Polish).

## Direction flags

Behaviour that used to be keyed on a direction id is now a flag on the direction object in
`tokens.js`, read by `resolve()` and passed to the stylesheet as data attributes on each
`.stage`. A new direction only sets flags; nothing in `explorer.js` or `explorer.css` names a
direction.

| Flag | Effect | Attribute | A | B | C | D | E | F |
|---|---|---|---|---|---|---|---|---|
| `filledSelection` | Source-list selection follows the accent; its ink is computed | `data-selection="filled"` | | | | ✓ | ✓ | |
| `filledBadges` | Kind badges filled, white glyph (overridable by the Badges control) | `data-badges="filled"` | | | | ✓ | ✓ | |
| `solidCapsules` | Status capsules filled at an AA-safe fill, semibold label | `data-capsules="solid"` | | | | ✓ | ✓ | |
| `greyInactive` | Inactive selection stays grey when the accent changes | (token only) | | ✓ | | | | |
| `heavyRowTitles` | Library row and search titles at 600 | `data-row-titles="heavy"` | | | ✓ | ✓ | ✓ | |

A direction whose `badge-fill` is `0%` (B) draws glyph-only badges (`data-badges="glyph"`), with
kind colours raised to 3:1.

## Background control

A background replaces the window colour; `deriveSurfaces()` in `explorer.js` builds the other
surfaces from it with one rule per mode, so any base keeps the same structure:

| Token | Light | Dark |
|---|---|---|
| `bg` | the base | the base |
| `bg-raised` | base mixed 70% toward white | base +5.5% lightness |
| `bg-sunken` | base −3% lightness | base −2.5% lightness |
| `sidebar-solid` | base −7.5% lightness, saturation ×1.15 (the deepest step, always distinct) | base +3% lightness |
| `header-bg` | base, or −1.5% where the direction tints its toolbar band (B, E) | base, or +1.2% |

- A custom colour is used as is in light mode. In dark mode it becomes a dark colour of the same
  hue (lightness 11.5%, saturation capped), never the raw light value.
- On any chosen background the field and search borders are raised until their edge holds 1.5:1
  again, and secondary ink, placeholders, accent text and status text go through the same
  `textSafe` paths as before.
- Primary ink is never altered. When a background breaks AA, the Overview's contrast table opens
  with a red banner that lists every failing pair and its ratio, and the top bar shows
  "N below AA" beside the swatches. The table also gained ink on raised, ink on the toolbar band,
  the sidebar step, the three capsule labels and the search match.

## Global search

A scenario in Screens (over the library, the window dimmed) and a component in Components, with
a switcher for Search everything (⌘⇧F) or Quick open (⌘P) and for the Results, Empty field,
Loading, No results and Error states. It is modelled on Key's own `CommandCenter` →
`SearchPicker` (`search-picker/`, `search-field.tsx`, `search-sections.tsx`, `PickerDetail.tsx`):

- **Field:** filter tokens (Year, Collection, a negated Tag) inside the field, a filter button that
  adds Type, Year, Author, Tag or Collection, and the Library | Online control (⇥ switches).
  `fitTokens` collapses tokens to "+N", then to "N filters", so the typed words keep 120px.
  Clicking a token, or an entry in the "+N" menu, opens that filter's popover through the shared
  `Overlay`/`place()`.
- **Scopes:** All, Sources, Notes, Passages, Highlights, Collections, Databases, with counts. They
  are a single-choice chip row on the same `fitChips` primitive: "+N", then one "Show: …"
  pop-up under 300px.
- **Results:** grouped by kind with counts and "Show all N"; matched terms in `<mark>` on the new
  `--kx-match-bg`; passages show the source, the page and a two-line snippet in the reading face;
  highlights show their own colour.
- **Keyboard:** ↑ ↓ move the selection from the field (`aria-activedescendant`), ↩ opens, ⇥
  switches to Online, ⌫ in an empty field removes the last token.
- **Preview pane:** source, passage in context, highlight, note, collection or database row, with
  Open, Beside and Copy citation. It narrows to 244px under 760px of panel width and leaves under
  520px (container queries on `.gs`).
- **States:** recent searches, suggestions with their syntax, recently opened and a syntax card
  (empty field); skeletons and "Searching…" (loading); a filter-aware empty state with Clear
  filters and Search online (no results); a warning banner with Passages unavailable and the
  other kinds still listed (error).

## Token mapping

Every token in `tokens.js` is written as a Key `--kx-*` name, so a chosen direction becomes a
value update in the three theme blocks of
`apps/key-office/apps/key/src/renderer/native.css` (light, dark, system dark). Names marked
**new** do not exist yet and have to be added to all three blocks.

### Colour

| `tokens.js` key | native.css token | Notes |
|---|---|---|
| `bg`, `bg-raised`, `bg-sunken` | `--kx-bg`, `--kx-bg-raised`, `--kx-bg-sunken` | Same roles |
| `sidebar-solid` | `--kx-sidebar-solid` (and derive `--kx-sidebar-tint`) | D tints it khaki |
| `header-bg` | **new** `--kx-header-bg` | Toolbar and status bar ground; B uses a light grey, E a light khaki |
| `text`, `text-2`, `text-3` | `--kx-text`, `--kx-text-2`, `--kx-text-3` | `text-3` becomes disabled and decorative only (S2 rule) |
| `title-ink` | **new** `--kx-title-ink` | Equal to `--kx-text` except in D and E |
| `line`, `line-strong`, `fill`, `fill-2` | same names | Values raised slightly in A, more in B |
| `sidebar-selected` | `--kx-sidebar-selected` | D fills it with the accent |
| `sidebar-selected-ink` | **new** `--kx-sidebar-selected-ink` | Text on that selection |
| `selection-inactive` | **new** `--kx-selection-inactive` | Replaces `--kx-accent-soft` for unfocused list selection; grey in B |
| `field-bg`, `field-border`, `field-border-hover`, `field-placeholder` | **new** `--kx-field-*` | The S2 fix. Border holds at least 1.5:1 |
| `search-bg`, `search-border` | **new** `--kx-search-bg`, `--kx-search-border` | The S2 fix for search fields (was a bare 4.5% fill) |
| `disabled-bg`, `disabled-text`, `disabled-border` | **new** `--kx-disabled-*` | Disabled is drawn by three cues at once |
| `accent`, `accent-text` | `--kx-accent`, `--kx-accent-text` | `accent-text` is recomputed to 4.5:1 |
| (computed) `accent-ink`, `accent-soft` | `--kx-accent-ink`, `--kx-accent-soft` | White or near-black, whichever passes on the accent |
| `green`, `amber`, `red`, `indigo` | same names | |
| (computed) `red-text`, `amber-text`, `green-text` | **new** `--kx-*-text` | Status colours as text, 4.5:1 on window and on their banner tint |
| `shadow-sm`, `shadow-card`, `shadow-pop` | same names | |
| `overlay` | `--color-bg-overlay` | The window dim behind sheets |
| `kind-*` (from `KX.kinds`) | **new** `--kx-kind-*` | Kind badge colours (article, pdf, web, book…) |
| `badge-fill`, `badge-ink-mix` | **new** | How a kind badge is drawn: tinted (A, C, F), glyph only (B), filled (D, E) |
| (computed) `match-bg` | **new** `--kx-match-bg` | Matched search terms; Key's highlight yellow as a tint, so ink keeps its own contrast |
| (computed) `cap-green`, `cap-amber`, `cap-red`, `cap-grey`, `cap-ink` | **new** `--kx-capsule-*` | Status capsule fills and label; with solid capsules each fill is darkened (light) or lightened (dark) until the label holds 4.5:1 |

### Size and type

| `tokens.js` key | native.css token |
|---|---|
| `font-size-mini` … `font-size-large` | `--kx-font-size-mini` … `--kx-font-size-large` |
| `font-size-content`, `font-size-reading` | **new**: list and page titles in the content face; reading text |
| `weight-title`, `weight-view` | `--kx-weight-semibold` / `--kx-weight-bold` as used by titles |
| `control-h-sm`, `control-h`, `control-h-lg` | same names |
| `row-h-compact`, `row-h` | same names |
| `row-h-library` | **new** (today hard-coded 58px; A proposes 56px to stay on the 4px grid) |
| `header-h`, `gutter` | `--kx-header-h`, `--kx-gutter` |
| `gutter-list`, `sidebar-row-h`, `toolbar-gap` | **new** (today literal 20px, 28px, 8px) |
| `radius-xs` … `radius-lg` | same names |
| `badge-w`, `badge-h`, `badge-glyph` | **new** (today literal); E uses 20×24 with a 13px glyph |
| `fonts.ui`, `fonts.display`, `fonts.reading` | `--kx-font`, `--kx-font-display`, `--kx-font-serif` |
| `fonts.content` | **new** `--kx-font-content` (system in A, B, D; Source Serif 4 in C) |

Density is a set of offsets in `KX.density` (controls ±4px, rows ±4px, library rows ±12px,
headers ±6px, gutters ±4px). In Key it would map to the existing `[data-density]` attribute.

## Component fixes to carry over

The token update alone fixes S2 and most of S4. The rest needs the primitives this page
prototypes; each is small and self-contained in `explorer.js`:

| Cause | Prototype in `explorer.js` | Key target |
|---|---|---|
| S1 overflow | `fitToolbar` (priority, icon-only, then a More menu), `fitTabs` (hidden tabs into a pop-up; the whole row becomes one pop-up when even the current tab does not fit), `fitChips` (chips to `+N`, then one Filters button under 300px), `fitTabStrip`; container tiers at 300, 520 and 760px in `explorer.css` | `OverflowToolbar`, `OverflowTabs` in `@key/design-system`; one shared `@container` file on `.key-content-pane` |
| S3 overlays | `place()` and `Overlay` (side, alignment, flip, alignment flip, shift 8px inside the window, max-height clamp, follows the anchor every frame, closes when its anchor scrolls out of its container, Escape returns focus) | `useAnchoredOverlay`, then `Menu` and `Popover` on it |
| S4 kit leak | Every control in `explorer.css` uses `--kx-radius-sm` and `--kx-control-h*` | Map `--key-ui-*` sizes to these inside `.key-shell` |
| S5 truncation | `.trunc` and `.clamp2`, plus a tooltip that appears only when text is cut | `Text` primitive and `.kx-truncate` / `.kx-clamp-N` |
| S6 sheets | `.sheet`, `.sheet-h`, `.sheet-f`, `.alert`; window dim over sidebar and tab bar, chrome made `inert`, Escape and Return | `Sheet`, `SheetHeader`, `SheetFooter`, `Button` variants |
| P0-3 rows | `.row` grid with the narrow tier: badge shrinks, metadata shortens to "Okafor et al. · 2023", trailing column gives way | Library row CSS |

## Accessibility

- The Overview's contrast table is computed from the live tokens, with translucent values
  composited over their surface. Text targets 4.5:1, focus and primary fills 3:1, and field
  edges Key's own 1.5:1 floor from S2. Disabled text is exempt and is kept under 3:1 on purpose.
- At the time of writing every pair passes in all twelve direction and theme combinations, and
  on every background preset. The only failure in a sweep of all presets plus a mid-tone custom
  green is A's blue focus ring on that custom colour's sunken step (2.82:1), which the table flags.
- The resolver guarantees AA for secondary ink, placeholders, accent text and status text,
  whatever accent is picked.
- Focus is visible on every control (2px accent outline; fields use the accent border plus a
  3px halo). Lists show focus through selection and move with the arrow keys. Menus move with
  the arrow keys and close with Escape, returning focus to their trigger. Sheets trap the chrome
  with `inert`.
- Reduced motion turns off transitions and the skeleton pulse.

## impeccable detector

`impeccable detect --json docs/design/explorer/` reports 13 findings (unchanged by E, F, the
background control and search), all intentional and none
of the AI-pattern kind (no gradients, side stripes, glass, eyebrows or nested cards):
- Source Serif 4 is outside DESIGN.md: it is direction C's content face.
- The macOS traffic-light colours.
- The highlight and mock-PDF colours: document content, which Key never re-themes.
- Five translucent neutrals in C and D: new direction values that DESIGN.md does not know yet.

## Recommendation

### After this round: E and F

- **F is the recommendation made concrete.** It costs what A costs and reads as Key at a glance:
  the green does the jobs blue did, and nothing else moves. Ship F as the default.
- **E is the strongest Key-specific look and the best dense one.** It beats B as a dense mode
  because the filled badges and heavier titles keep rows scannable at 40px, where B's glyph-only
  badges and 500 titles blur together. It is a lot of colour for a default, and it inherits B's
  12px body.
- Suggested shape: F as the default; E as an opt-in "Dense" look for large libraries
  (metrics and filled marks together); the Background control as an appearance setting with the
  presets, since every preset keeps AA.

### First round

Ship **A (Refined native)** as the base and take two things from D:
- D's accent-text rule for enabled quiet actions.
- D's filled kind badges, offered as an option.

Why A:
- The audit found mechanics, not taste: overflow, faint fields, detached overlays, leaking kit
  styles. A fixes all of them with the least churn.
- It keeps the owner's bar of "native before novel".
- It needs only a token update plus the S1, S3, S5 and S6 primitives.

The alternatives:
- **B** is worth offering as the Compact density rather than as a direction.
- **C** belongs in the reading surfaces (source pages, notes, the reading mode), where its serif
  is already the Paper theme's.
- **D** is the most recognisable as Key. Choose it if brand character matters more than
  matching the system accent.
