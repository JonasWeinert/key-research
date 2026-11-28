# @key/docx-ui dev harness

The real `DocxEditor` in a browser, with Key's tokens and design system, talking to
`key-docx-host` over its dev WebSocket.

## Run

```sh
# once: build the host (any branch that has crates/key-host)
CARGO_TARGET_DIR=/Users/jonas/Documents/GitHub/key-docx/target cargo build -p key-docx-host

cd packages/key-docx-ui
npm install
npm run dev            # http://localhost:5199
```

`npm run dev` starts `key-docx-host --dev-ws 47615` itself (release build if there is one, else
debug) and stops it with the server. The page's badge says which host it uses.

| Variable | Default | |
|---|---|---|
| `KEY_REPO` | `/Users/jonas/Documents/GitHub/GPUIPDF` | Key's repo: `native.css` tokens and `@key/design-system` are aliased from it |
| `CARGO_TARGET_DIR` | `/Users/jonas/Documents/GitHub/key-docx/target` | where to look for `key-docx-host` |
| `KEY_DOCX_HOST` | | an explicit host binary |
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

It uses Playwright from `KEY_REPO`'s node_modules and the installed Google Chrome
(`BENCH_CHANNEL` to change).

## Notes for other parts

- Teammates' registrations (dialogs, panes, ribbon groups) load through `DocxEditor`'s imports, so
  merging a branch into `team/canvas` (or this branch into yours) shows its work here.
- The citations dev provider (`src/citations/dev-provider.ts`) is picked up automatically when it
  exists.
- Tests: `npx vitest run` (tile maths, viewport, transport framing, input ordering).
