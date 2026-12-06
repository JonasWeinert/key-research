# Key logo: Caret K

A text caret is the stem of the K and one chevron finishes the letter. The design was chosen in
`docs/design/logo-options/index.html`; the app tile is the one drawn by `logo(theme)` in
`docs/design/icon-options/full-set.html`.

| File | What it is |
| --- | --- |
| `key-mark.svg` | The mark alone on a 120 grid. The chevron is `currentColor`, the caret is teal (`#177878`, `#5cc4c0` on dark). |
| `key-icon-pearl.svg` | Light app tile: white to `#e2e2e8`, ink `#1d1d1f` chevron, teal `#177878` caret. |
| `key-icon-graphite.svg` | Dark app tile: `#3b3b40` to `#151517`, `#f5f5f7` chevron, teal `#5cc4c0` caret. This one is the app icon. |
| `key-lockup-light.svg` | Wordmark for light backgrounds: the mark is the K, followed by "ey" in the system font (semibold, -0.035em tracking). |
| `key-lockup-dark.svg` | The same for dark backgrounds. |

`assets/readme/key-logo.svg` is a copy of `key-lockup-light.svg` under the name the README has
always used; change both together.

## Geometry

- Mark, 120 grid: caret `rect x30 y22 w11 h76 rx5.5`; chevron `M84 28 52 60 84 92`, stroke 12,
  round caps and joins, no fill.
- Tile, 120 grid: `x6 y6 108x108 rx25`, vertical gradient, a 1-unit rim at 60% opacity, the mark
  scaled 0.7 about the centre.
- The tile SVGs use a 1024 canvas on the macOS icon grid: the tile is 824 wide with 100 of clear
  space on every side (the 120-grid drawing scaled by 824/108), plus a soft drop shadow.
- In the app, draw the mark with tokens: `var(--kx-accent)` for the caret and `currentColor`
  (or `var(--kx-text)`) for the chevron.

## Producing the PNGs

The app icon `apps/key-office/apps/key/build/icon.png` (512 x 512, transparent margin and
corners) is rendered from `key-icon-graphite.svg` with headless Chrome:

```sh
cd apps/key-office
node scripts/build-app-icon.mjs
# any other tile or size: node scripts/build-app-icon.mjs <svg> <png> <size>, paths from the repo root
```

electron-builder turns that PNG into the bundle's icon when packaging (`build.mac.icon` in
`apps/key-office/apps/key/package.json`).

The browser extension's icons (`apps/key-office/extensions/key-browser/src/icons/key-16.png`,
`-32`, `-48`, `-128`) are the same Graphite tile without the macOS margin and shadow, so it fills
a toolbar button; at 16 and 32 the rim is left out and the mark is a little larger. Both
manifests name them, and `build.mjs` copies them into each package:

```sh
cd apps/key-office
node scripts/build-extension-icons.mjs
```

The extension's popup, options page and floating button draw the mark itself (chevron in the
text colour, caret in `--kx-accent`): inline in `popup.html` and `options.html`, and
`K.keyMark` in `src/panel-icons.js` for the floating button.
