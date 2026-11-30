# Key design explorer

A self-contained page for choosing Key's next design direction. It renders four complete token
sets, every shell component in every state, four whole screens and a side-by-side compare, all
from the findings in [`../ux-review.md`](../ux-review.md) (systemic causes S1–S8, P0/P1).

Open `index.html` in a browser straight from the repository. It is fully offline: no CDN, system
fonts, and Source Serif 4 loaded from `plugins/first-party/org.key.theme-paper/fonts/`.

| File | What it holds |
|---|---|
| `index.html` | Page shell and the SVG icon sprite |
| `tokens.js` | The four directions: colours (light and dark), sizes, fonts, rationale, fixes |
| `explorer.css` | Every component, written only against `--kx-*` tokens |
| `explorer.js` | Token resolution, WCAG maths, the shared overlay placement, the overflow primitives, all views |
| `shots/` | Captures of each direction, light and dark, at 1440px and in a 360px pane |

## Controls

- **Direction:** the A–D switcher, or the keys 1–4.
- **Appearance:** Light, Dark or Auto (follows the system).
- **Density:** Compact, Regular or Comfortable. This changes heights and gutters only; type sizes
  and the spacing scale stay fixed.
- **Accent:** each direction's own, or one of seven system-style accents. Accent text is
  recomputed so it holds 4.5:1 on every surface.
- **Pane width:** 200–1400px. Every component demo sits in a pane frame of that width. The
  presets 20/80, 33/67 and 50/50 set the narrow side of a split in a 1280px window with a 240px
  sidebar (208, 343 and 520px). The edge of any frame can also be dragged, or moved with the
  arrow keys once focused.
- **Views:** Overview (rationale, fixes, contrast table, tokens, type, sizes), Components,
  Screens (library list, source page with inspector, database in a narrow split, Settings) and
  Compare (any two directions side by side).

State is kept in the URL hash, so a link reproduces a view: `index.html#view=screens&dir=C&theme=dark&pane=343`.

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

Each direction's Overview lists the audit findings it fixes and the impeccable principles it
applies (Operate mode, Colorize strategy, Typeset, Layout, Adapt, Polish).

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
| `header-bg` | **new** `--kx-header-bg` | Toolbar and status bar ground; B uses a light grey |
| `text`, `text-2`, `text-3` | `--kx-text`, `--kx-text-2`, `--kx-text-3` | `text-3` becomes disabled and decorative only (S2 rule) |
| `title-ink` | **new** `--kx-title-ink` | Equal to `--kx-text` except in D |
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
| `badge-fill`, `badge-ink-mix` | **new** | How a kind badge is drawn: tinted (A, C), glyph only (B), filled (D) |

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
- At the time of writing every pair passes in all eight direction and theme combinations.
- The resolver guarantees AA for secondary ink, placeholders, accent text and status text,
  whatever accent is picked.
- Focus is visible on every control (2px accent outline; fields use the accent border plus a
  3px halo). Lists show focus through selection and move with the arrow keys. Menus move with
  the arrow keys and close with Escape, returning focus to their trigger. Sheets trap the chrome
  with `inert`.
- Reduced motion turns off transitions and the skeleton pulse.

## impeccable detector

`impeccable detect --json docs/design/explorer/` reports 13 findings, all intentional and none
of the AI-pattern kind (no gradients, side stripes, glass, eyebrows or nested cards):
- Source Serif 4 is outside DESIGN.md: it is direction C's content face.
- The macOS traffic-light colours.
- The highlight and mock-PDF colours: document content, which Key never re-themes.
- Five translucent neutrals in C and D: new direction values that DESIGN.md does not know yet.

## Recommendation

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
