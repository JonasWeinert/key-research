# Key's icons

The sources of every icon Key draws, in the Caret K style (from the logo: a teal caret bar and
one ink chevron).

- `key-icons.json`: the app's set, shared by the shell, the reader and the plugins.
- `key-editor-icons.json`: the document and slide editor's ribbon set. Commands that mean the
  same as an app icon (search, undo, copy and so on) carry the app's drawing.

After changing either file, run:

```bash
node apps/key-office/scripts/build-icons.mjs
```

It rewrites `plugins/org.key.pdf/ui/reader/ui/glyphs.ts` and
`plugins/org.key.office/ui/office-kit/src/icons/glyphs.ts`. Those two are generated: never edit
them by hand. The browser extension keeps a copy of the paths it needs in
`apps/key-office/extensions/key-browser/src/panel-icons.js`.

## One icon

```json
"doc": { "label": "Document", "ink": "…", "caret": "…", "body": "…", "knock": "…", "caretIn": true }
```

| Field | Meaning |
|---|---|
| `label` | What the icon stands for. One icon, one meaning: do not reuse an icon for a different thing; draw a new one. |
| `ink` | Strokes in the text colour. Never filled. |
| `caret` | The one stroke that plays the logo's caret. It takes the accent, or the text colour where `--kx-glyph-caret` says so (selected, disabled, accent-filled and destructive controls). |
| `body` | The closed main shape, filled for the selected state. Line-only icons have none and get heavier instead. |
| `knock` | Inner strokes cut out of the filled body. |
| `caretIn` | The caret lies inside the body and is cut out of the fill too. |
| `halo` | The caret crosses the body's edge and needs clear space around it. |
| `fill` | A small solid part that cannot be a stroke. Rare. |
| `bar` | Editor only: the control draws a colour bar under the icon, so y ≥ 12.5 stays free. |
| `magic`, `magicCut` | The agent's spark and the bite it takes out of the filled disc. The spark is the set's single off-palette colour. |

## Drawing rules

- 16 by 16 grid; stroke centres stay within 1.75 to 14.25. One stroke weight (1.5 at 16 px, set
  by the renderer), round caps and joins.
- Paths only, absolute commands, coordinates on quarter units where possible.
- Container corners radius 1.5 (small parts 1). Diagonals at 45 degrees where the object allows.
- Parallel strokes at least 2.5 units apart. Three to five strokes read at 16 px; eight do not.
- A dot is a zero-length stroke: `M8 11h.01`.
- Follow the familiar metaphor (Apple's Human Interface Guidelines, SF Symbols). No sparkles for AI:
  the agent is the orbit with its spark, automations are the wand.
- No plain characters or emoji in place of an icon.

## Motion

Waits, progress and the answers to an action are drawn in the same grid, from the same paths,
by `plugins/org.key.pdf/ui/reader/ui/Motion.tsx` (styles in `motion.css` beside it). The shell
and the plugins import them from `apps/key-office/apps/key/src/renderer/motion.tsx`; the reader
from `ui/Motion`. The approved drawings are the Motion sections of
`docs/design/icon-options/full-set.html`.

| Component | Use |
|---|---|
| `<Waiting kind size />` | A wait with no known end. Kinds: `details`, `references`, `search`, `reading`, `indexing`, `importing`, `syncing`, `screening`, `writing`, `agent`, `opening`, and `spinner` for a wait with no story of its own. |
| `<ProgressRing value size />`, `<ProgressPage value size />` | A known end in an icon's room. The ring is the spinner while `value` is unknown and a check at 1. |
| `<ProgressBar value />` | The bar with the caret at its head; `slim` takes a thin meter's room; without `value` the caret travels. |
| `<ProgressSpines>`, `<ProgressDots>`, `<ProgressSteps>`, `<ProgressStages>`, `<ProgressChips>` | An import, indexing, the agent's plan, Find PDF's stages and the fields of Update details. |
| `<ActionMark kind size />` | Plays once and rests on its last frame: `saved`, `cited`, `highlighted`, `copied`, `starred`, `collected`, `pdfFound`, `synced`, `deleted`, `agentDone`. `useActionMark()` and `useActionOn(state)` say when to draw it in an icon's place; `<StarMark>` is the star toggle's icon. |

- Ink is `currentColor`, the caret is `--kx-glyph-caret` (the accent), the spark is `--kx-magic`. Strokes come from `glyphStroke(size)`.
- A `value` runs 0 to 1. Pass `aria-label` when no text beside the indicator says what it is (it then
  is a `status` or a `progressbar`); without one it is decoration.
- Under `prefers-reduced-motion` every drawing rests on a still frame; a progress form still shows its value.
- A new wait or action gets its own drawing here, in the grid, from the icon's own paths. Do not
  add a spinner or a bar in a stylesheet.

The design pages that show the whole set, its motion and the logo are in `docs/design/icon-options/`
and `docs/design/logo-options/`.
