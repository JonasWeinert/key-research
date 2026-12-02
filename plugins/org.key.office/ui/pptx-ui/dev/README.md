# @key/pptx-ui dev harness

The real `PptxEditor` in a browser, with Key's tokens and design system, talking to
`key-office-host` over its dev WebSocket (the office kit's `dev/host-plugin.ts`, shared with
docx-ui's harness).

```sh
# once: build the host (from the repository root)
CARGO_TARGET_DIR=target/backend CRAFT_I18N_DIR=$PWD/vendor/craft-i18n \
  cargo build --manifest-path plugins/org.key.office/crates/key-office/Cargo.toml -p key-office-host

cd apps/key-office
npm install
npm run dev:pptx -w @key/electron   # http://localhost:5198
```

The variables are docx-ui's (`KEY_OFFICE_HOST`, `KEY_DOCX_WS`, `KEY_DOCX_WS_PORT`, `PORT`);
there is no mock host for decks. Query parameters: `?path=/abs/deck.pptx` opens a file the host
reads (else a new deck), `?ws=ws://…` picks a host, `?tiles=image` draws tiles as images.
`window.__kpxEditor` is the editor's `PptxController` (`deck`, `chrome`, `goTo`, `revealSlide`).

`tools/command-locations.py` regenerates `src/ribbon/__fixtures__/command-locations.json` from
DeckCraft's registry (`vendor/key-pptx/crates/engine/src/cmd*`); `src/ribbon/tabs.test.ts`
checks every command a ribbon tab names is on the ribbon.

## UI sweep

`dev/sweep.mjs` drives the real editor in headless Chrome (Playwright from the `apps/key-office`
workspace, the installed Google Chrome) and records console errors, unhandled rejections, failed
host calls and layout breakage (overflow, clipped text, overlapping labels), with light and dark
screenshots. Each change is checked against a digest of the deck (`file.saveBytes` as DeckCraft,
`document.inspect`, the slide's `slide.inspect`) and undone. The format-free machinery is the
office kit's `dev/sweep-kit.mjs`, shared with docx-ui's sweep.

Parts: `ribbon` (every built-in tab and the contextual ones in their context: shape, picture,
table, chart, SmartArt, media, the master views; every control, menu row, gallery tile and
launcher), `dialogs` (every id in `pptxRegistry.registeredDialogs()`, in the context it needs,
filled and OK, or Cancel), `panes` (every pane on a shape, a picture and text), `views` (Normal,
Slide Sorter, Reading View, the notes pane, the rail: select, add, duplicate, move, delete,
sections; Slide Master, the status bar), `layout` (the ribbon at 1024 and 1440 px, light and
dark) and `decks` (`--decks`: each opened from a copy in the output folder, every slide shown,
a few screenshot, then its dialogs and panes).

```sh
npm run dev:pptx -w @key/electron                              # in one shell (PORT, SWEEP_URL or --url)
cd plugins/org.key.office/ui/pptx-ui
node dev/sweep.mjs                                       # a new deck, every part
node dev/sweep.mjs --no-new --decks /abs/a.pptx,/abs/b.pptx
node dev/sweep.mjs --parts dialogs,panes --only font,sizePosition --shots 0
node dev/sweep.mjs --parts ribbon --tabs "Home,Picture Format" --out /tmp/kpx-ribbon
```

Output (`--out`, default `$TMPDIR/kpx-sweep`): `summary.txt` (part × deck: ok / warn / fail /
skip, then every warning and failure with its first message), `matrix.json` (the same, a row per
item), `results.json` and `shots/`. Known gaps (`KNOWN` in the script: engine commands enabled
where they refuse, pointer tools the canvas lacks) are warnings, and controls that rightly change
nothing on the sweep's context (`EXPECTED_NOOP`) are ok. The ribbon part is the slow one: run
shards (`--tabs`, `--parts`, `--decks` in separate processes, each with its own `--out`) and put
them in one matrix with `node dev/sweep.mjs --merge /tmp/a,/tmp/b --out /tmp/all`.
