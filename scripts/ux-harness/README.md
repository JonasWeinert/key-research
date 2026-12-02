# UX harness

Measures Key's real UI for the problems in `docs/design/ux-review.md`, so fix batches can prove
they fixed them and did not break anything else. It runs the built app hidden (test mode, from
`apps/key-office/apps/key/scripts/lib/launch.cjs`: no window on screen, no focus, no Dock, no
network but loopback) with a temporary profile and workspace, seeds a library through the app's
own commands and actions, and drives the real UI with Playwright.

## Run it

```sh
cd <worktree>
export PATH="$HOME/.nvm/versions/node/v22.23.1/bin:$PATH" CARGO_TARGET_DIR="$PWD/target"
npm run build -w @key/electron --prefix apps/key-office          # the renderer and main bundles
cargo build --manifest-path crates/key-desktop-host/Cargo.toml   # the hosts the app starts
cargo build --manifest-path crates/key-kernel/Cargo.toml --bin key-kernel-host
node scripts/ux-harness/run.cjs                                  # everything, about 40–60 min
node scripts/ux-harness/run.cjs --quick                          # 3 arrangements per surface
node scripts/ux-harness/run.cjs --only=library-list,note --phases=panes
node scripts/ux-harness/run.cjs --baseline=docs/design/ux-baseline.json   # the regression gate
```

The hosts are found in `$CARGO_TARGET_DIR/debug` (or set `KEY_HOST_EXECUTABLE` and
`KEY_KERNEL_EXECUTABLE`). `UX_VERBOSE=1` prints the main process's output.

Output goes to `target/ux-review/` (gitignored), or `--out=dir`:

| File | What |
|---|---|
| `findings.json` | Every raw measurement |
| `summary.md`, `summary.json` | Issues counted by check and surface, and the issue list |
| `panes/<surface>--<arrangement>--<scheme>.png` | Each surface in each arrangement |
| `overlays/<surface>--<arrangement>--<trigger>.png` | Each overlay that opened |
| `modals/<surface>--<width>--<scheme>.png` | Settings pages, sheets, the palette, … |
| `sheets/<surface>--light.png`, `--dark.png`, `--overlays.png` | Contact sheets (ImageMagick `magick montage`) |

With `--baseline=<findings.json>` the run fails when any (check, surface) count rose.

## What it does

1. **Seed** (`seed.cjs`): 320 sources of 11 item types (long and unbreakable titles, up to 48
   authors, up to 14 tags, long journal names, collections), 3 PDFs, a video, a saved web page,
   4 notes, a canvas, a database with 12 columns, 60 rows and 6 views, and a review with 40
   records. Invented data only.
2. **Panes** (`run.cjs`): each surface (`surfaces.cjs`) opens in a tab of its own, then is
   arranged with the shell's real split (`ui.tab.split`, `ui.group.resize`): alone at window
   widths 900, 1024, 1440 and 2560; in two-way splits at 20, 33, 50 and 67 % of 1280 and 1680;
   and in three-way splits. The pane's width in px is recorded with every finding. The shell never
   lays a pane out narrower than `MIN_GROUP_WIDTH` (240px, `shared/tab-model.ts`), so a 20 % split of
   1280 measures about 224–240px, not 207 (or 145 with vertical tabs).
3. **Overlays**: every trigger in the pane that declares a popup (`aria-haspopup`,
   `aria-expanded`), and Sort, Group, Filter, View and More buttons, is clicked; whatever newly
   floats is measured against its anchor (gap, direction, alignment, inside the window), then
   the anchor's scroll container is scrolled to see whether the overlay follows. Once with the
   surface alone at 1440, once with it in a 33 % pane at the right edge of a 1280 window.
4. **Inputs**: every control's text, placeholder, border and fill contrast against what is
   actually behind it (translucent layers composited), its opacity and disabled state; and a
   keyboard-style focus (`focus({focusVisible: true})`) to see whether anything visibly changes.
5. **Modals** (`modals.cjs`): Settings (every page of both windows), the palette, quick open,
   shortcuts, the tag manager, the add sheet, Add web or media, Zotero and EndNote import, the
   agent sidebar, quick capture, the citation finder and slash menu in a note, the library's
   row menu, the workspace switcher and onboarding, at 1440 (light and dark) and 900: size and
   centring, whether the sidebar and tab strip are dimmed, and their own layout and inputs.

## The checks (`probes.js`, `report.cjs`)

| Check | Meaning |
|---|---|
| `horizontal-scroll` | The page or a non-table container scrolls sideways; the finding names what sticks out furthest (ignoring what a box inside already clips) |
| `text-clipped-no-ellipsis` | Text cut by `overflow` with no ellipsis |
| `text-spills` | `nowrap` text running out of its box |
| `text-clipped-vertically` | A control's text taller than the control |
| `overlap` | Two controls painted over each other (by `elementFromPoint`), each cut to what its clipping ancestors show (a card scrolled under a list's edge is not over the button below the list) |
| `toolbar-wraps` | A toolbar or header laid out as a row (flex or grid) with a child wholly below the others; a block header that stacks a title and subtitle is not a toolbar, and a short action beside a two-line title block shares its line |
| `pills-wrap` | A chip or pill row that wraps and pushes content down |
| `squeezed-column`, `squeezed-text` | A column under 48px, words in a box under 28px |
| `outside-pane` | A control reaching past its pane's edge, unclipped |
| `overlay-far-from-anchor` | More than 12px between an overlay and its trigger, measured where the trigger is after the click; a hover card (`role=tooltip`) is measured against the item the pointer rests on |
| `overlay-outside-window` | An overlay not fully inside the window |
| `overlay-covers-anchor` | An overlay drawn over its own trigger |
| `overlay-does-not-follow-scroll` | The anchor scrolled, the overlay stayed |
| `popup-trigger-opened-nothing` | `aria-haspopup` but nothing opened (a hover card does not count). The trigger is clicked on its visible part, so a link cut by an ellipsis is pressed where it is drawn |
| `input-edge-invisible`, `input-edge-faint` | A text field's border and fill under 1.25:1 / 1.5:1 against its backdrop. A bare input inside a wrapper about its own size that draws the field (a search field with its icon) is measured on the wrapper |
| `input-placeholder-faint` | Placeholder under 3:1 |
| `input-placeholder-like-value` | Placeholder and value the same colour |
| `input-faded-but-enabled`, `input-disabled-looks-enabled` | Opacity and state disagree |
| `focus-invisible` | Keyboard focus changes nothing visible |
| `dialog-outside-window` | A sheet or dialog not inside the window |

## Adding a surface

Add an entry to `SURFACES` in `surfaces.cjs` with an `open(ctx, ids)` that opens it as a tab
(`ui.tab.open`) and returns `activeView(ctx)`; set `native` to the page URL suffix when its
content is a native view. Window-level surfaces go in `MODALS` in `modals.cjs`.
