# @key/docx-ui dev harness

The real `DocxEditor` in a browser, with Key's tokens and design system, talking to
`key-office-host` over its dev WebSocket.

## Run

```sh
# once: build the host (from the repository root; or any CARGO_TARGET_DIR, see below)
CARGO_TARGET_DIR=target/backend cargo build --manifest-path plugins/org.key.office/crates/key-office/Cargo.toml -p key-office-host

cd apps/key-office
npm install
npm run dev:docx -w @key/electron   # http://localhost:5199
```

`npm run dev` starts `key-office-host --dev-ws 47615` itself (release build if there is one, else
debug) and stops it with the server. The page's badge says which host it uses. Tokens
(`native.css`) and `@key/design-system` come from this checkout.

| Variable | Default | |
|---|---|---|
| `CARGO_TARGET_DIR` | | where else to look for `key-office-host` (before `target/backend`) |
| `KEY_OFFICE_HOST` | | an explicit host binary |
| `KEY_DOCX_WS` | | connect to a host you run yourself (`ws://127.0.0.1:8790`) instead of spawning one |
| `KEY_DOCX_WS_PORT` | `47615` | port for the spawned host |
| `KEY_DOCX_MOCK=1` | | use the in-browser mock host (no binary needed; layout work only) |
| `PORT` | `5199` | Vite port |

Query parameters: `?path=/abs/file.docx` opens a file the host reads, `?new=1` a new document,
`?mock=1` forces the mock host (`&mockPages=200` for a long mock document), `?ws=ws://…` picks a
host.

The bar on top is harness-only: open a file (sent as bytes) or a path, New, zoom and view
buttons (until the ribbon lands), the theme (System / Light / Dark sets `data-theme` like Key),
and the latency readout.

## Latency

The canvas records keystroke → patch (`RTT`), keystroke → caret painted (`caret`), keystroke →
tile under the caret painted (`caretTile`) and keystroke → every visible changed tile painted
(`tiles`) in `window.__kdxPerf` (p50 / p95 in the bar). `Type test` types through the real input
path; `+400 ¶` pastes 400 paragraphs at the caret for a long document.

For numbers without the throttling of a hidden window, with real key events:

```sh
npm run dev   # in one shell
node dev/bench.mjs                      # long new document, typing + arrow keys
node dev/bench.mjs "http://localhost:5199/?path=/abs/big.docx"
```

It uses Playwright from the `apps/key-office` workspace and the installed Google Chrome
(`BENCH_CHANNEL` to change).

## Notes for other parts

- Registrations (dialogs, panes, ribbon groups) load through `DocxEditor`'s imports, so a branch's
  work shows here once it is merged into yours.
- The citations dev provider (`src/citations/dev-provider.ts`) is picked up automatically when it
  exists.
- Tests: `npm test -w @key/docx-ui` (tile maths, viewport, transport framing, input ordering).

## UI sweep

`dev/sweep.mjs` drives the real editor in headless Chrome and exercises every ribbon control (built-in
and contextual tabs, their menus, galleries and palettes), every registered dialog (opened by its
`ui.dialog` id in the context it needs, filled with typical values, OK, then undo), every pane and
File page, and a few cross-part scenarios (nested dialogs, Customize Ribbon, Split Cells, Format
Shape, Insert Pictures) and canvas interactions (table handles and their drag feedback, crop mode,
hover tips, other managers' citations under the pointer and their context menu, the Navigation
pane's find highlights, underline styles and the italic caret, New Window and Load System Fonts,
Insert Cells). Each action is checked against the host's `doc.digest` (which parts of the
document changed, and that undo put them back), console errors, unhandled rejections, failed host
calls and layout breakage (overflow, clipped text, overlapping labels), with light and dark
screenshots.

```sh
npm run dev                                          # in one shell
node dev/sweep.mjs                                   # new document, every part
node dev/sweep.mjs --docs /abs/a.docx,/abs/b.docx    # also these (opened from copies; never saved)
node dev/sweep.mjs --parts dialogs,panes --only font,paragraph --shots 0
node dev/sweep.mjs --parts ribbon --tabs "Home,Table Design"
```

Parts: `scenarios`, `dialogs`, `panes`, `backstage`, `ribbon`, `layout` (ribbon tabs at 1024 and
1440 px). Output (default `$TMPDIR/kdx-sweep`, `--out`): `summary.txt` (the pass / no-op / layout /
fail / skip matrix and every failure), `results.json`, `shots/`. The ribbon is slow (every control
and menu row, undone one by one): run tabs in parallel shards with `--tabs`. `SWEEP_URL` points it
at another dev server. The format-free parts (capture, layout checks, the ribbon / dialog /
pane loops, the matrix) are the office kit's `dev/sweep-kit.mjs`, shared with pptx-ui's sweep.
