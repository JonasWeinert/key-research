# @key/pptx-ui dev harness

The real `PptxEditor` in a browser, with Key's tokens and design system, talking to
`key-office-host` over its dev WebSocket (the office kit's `dev/host-plugin.ts`, shared with
docx-ui's harness).

```sh
# once: build the host (from the repository root)
CARGO_TARGET_DIR=apps/key/src-tauri/target CRAFT_I18N_DIR=$PWD/vendor/craft-i18n \
  cargo build --manifest-path crates/key-office/Cargo.toml -p key-office-host

cd apps/key-office
npm install
npm run dev -w @key/pptx-ui   # http://localhost:5198
```

The variables are docx-ui's (`KEY_OFFICE_HOST`, `KEY_DOCX_WS`, `KEY_DOCX_WS_PORT`, `PORT`);
there is no mock host for decks. Query parameters: `?path=/abs/deck.pptx` opens a file the host
reads (else a new deck), `?ws=ws://…` picks a host, `?tiles=image` draws tiles as images.
`window.__kpxEditor` is the editor's `PptxController` (`deck`, `chrome`, `goTo`, `revealSlide`).

`tools/command-locations.py` regenerates `src/ribbon/__fixtures__/command-locations.json` from
DeckCraft's registry (`vendor/key-pptx/crates/engine/src/cmd*`); `src/ribbon/tabs.test.ts`
checks every command a ribbon tab names is on the ribbon.
