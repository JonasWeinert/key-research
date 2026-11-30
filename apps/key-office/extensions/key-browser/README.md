# Key browser extension

The extension pairs with Key's authenticated local bridge, saves sources and inserts
citations. For supported editors, service behavior, privacy boundaries and verification
limits, see the [browser extension guide](../../../../docs/browser-extension.md).
Rust owns metadata extraction, matching, citation formatting and BibTeX upsert.
Third-party prior art and licences: [PRIOR-ART.md](PRIOR-ART.md) (record: `prior-art.json`).

## Build and development reload

From this directory:

```sh
node build.mjs
```

One source produces Chromium MV3 (`dist/chrome`) and Firefox MV2 (`dist/firefox`). Packages
include static UI/scripts, native theme tokens, the shared command registry and citation
link port, manifests and a fingerprint in `build.json`. Output is ignored by git. No remote
script or new runtime package is needed. Normal app packaging copies these packages into
`Key.app/Contents/Resources/browser-extension/`.

The user's Chrome loads the packaged app's `browser-extension/chrome`, rather than this
checkout's `dist/chrome`. Building here alone does not update that installed copy. Use the
normal reviewed app packaging workflow; never redirect or automate the user's profile.
After the updated worker has been manually reloaded once, later resource rebuilds can use
`chrome.runtime.reload()` through the paired job channel. Development Key enables the
resource watcher; packaged Key requires `KEY_BROWSER_EXTENSION_RELOAD=1` in its process
environment. Production has no implicit reload. The watcher compares copied resource
fingerprints and retries while no browser is connected. Reload waits for active PDF jobs
and final tab cleanup. Reinjection disposes old controls/listeners without navigating tabs.

## Pairing, jobs and privacy

Pair from Key's Library access settings. The one-time `/pair/<code>` page hands its token
to the worker, which keeps it in trusted extension storage and sends authenticated bridge
requests. Content helpers and picker frames receive no pairing token. Disconnect forgets
the token; Key can also revoke a paired browser. Web origins, wrong hosts and unknown tokens
are refused before payload processing.

The `/next` loop holds requests for up to 20 seconds and an alarm restarts it if needed.
PDF jobs fetch through the browser's institutional sign-in and upload bounded PDF bytes;
cookies stay inside the browser. Human checks remain manual. Page HTML is sent only for
an explicit capture or PDF job. Recent clips retain at most 20 source IDs, titles and times,
without URLs, page text or tokens. Options can clear the history.

## Headless tests and specimens

From `apps/key-office`:

```sh
node --test extensions/key-browser/test/*.test.mjs
(cd extensions/key-browser/test/editors && npm ci)   # real editors, test-only
KEY_EXTENSION_CHROMIUM_EXECUTABLE=… node --test --test-concurrency=1 \
  extensions/key-browser/test/real-editors.test.mjs extensions/key-browser/test/extension-insert.test.mjs
```

The first command runs socket-free Node/jsdom tests. The real-editor suites skip unless
`KEY_EXTENSION_CHROMIUM_EXECUTABLE` names a Chromium and `test/editors` is installed. They
bundle each real editor (Tiptap/ProseMirror, Lexical, Slate, Draft.js, Quill, CKEditor 5,
CodeMirror 5 and 6, Monaco, Ace) plus an Overleaf CM6 replica and a Google Docs replica
(`test/editors/pages`) and serve them through request routing, with no local server.
`real-editors.test.mjs` drives the MAIN-world adapters directly; `extension-insert.test.mjs`
loads the built extension in new-headless Chromium with a disposable profile and inserts
through the worker, content script and MAIN world. `ckeditor5` is GPL-2.0-or-later and is
used only as a test fixture; nothing in `test/editors` is bundled into the extension.

The side panel has its own specimens and an end-to-end corpus run (from this directory, after
`node build.mjs`):

```sh
node test/panel-specimen.mjs            # every panel state, light/dark × 360/480, in /tmp/key-a10-panel
node test/corpus-headless.mjs --shots   # the real extension on all corpus fixtures with Rust's previews
```

The panel talks to pages only through `src/panel-protocol.js` (worker `keyUi: "page"` →
content `{ keyPanel: op }`); the Document view resolves citations through the bridge's
`/document` endpoint.

Insertion (`src/adapters.js`) uses each editor's own API where the page exposes one and the
input events the editor itself handles otherwise, verifies the result and falls back to a
clipboard copy with a notice. The content side of the panel contract is
`src/document-api.js`; Google Docs reading is `src/google-docs-read.js`, the opt-in Docs API
path `src/docs-oauth.js`.

The extension's surfaces are also part of Key's capture set (`npm run specimen:shots`). Signed-in
services are not captured headlessly: those checks stay unverified until done by hand.
Signed-in Overleaf, Google Docs, Notion, Word for the web and Gmail checks are listed in
items 14–18 of the [A10 record](../../../../docs/program/a10-extension.md).
