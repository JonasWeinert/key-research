# Key browser extension

The extension pairs with Key's authenticated local bridge, saves sources and inserts
citations. For supported editors, service behavior, privacy boundaries and verification
limits, see the [browser extension guide](../../../../docs/browser-extension.md).
Rust owns metadata extraction, matching, citation formatting and BibTeX upsert.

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
npm run specimen:shots -w @key/electron -- --build-only
```

The first command runs socket-free Node/jsdom fixtures, including actual picker submits,
real CM6 Overleaf transactions, Docs paste payloads, shared D1 links and authentication.
The second builds every Wave A specimen, checks capture scripts and writes the planned
light/dark paths to `/tmp/key-specimens/manifest.json`, without starting Chrome.

The side panel has its own specimens and an end-to-end corpus run (from this directory, after
`node build.mjs`):

```sh
node test/panel-specimen.mjs            # every panel state, light/dark × 360/480, in /tmp/key-a10-panel
node test/corpus-headless.mjs --shots   # the real extension on all corpus fixtures with Rust's previews
```

The panel talks to pages only through `src/panel-protocol.js` (worker `keyUi: "page"` →
content `{ keyPanel: op }`); the Document view resolves citations through the bridge's
`/document` endpoint.

Outside this sandbox the reviewer runs the specimen command without `--build-only`.
Page-side fixtures load the actual extension in new headless Chromium using a disposable
profile and intercepted local resources; popup/options use mocked API state. No local
server or user account is required. `KEY_EXTENSION_CHROMIUM_EXECUTABLE` selects the full
Chromium executable for extension-loaded fixtures; `KEY_CHROMIUM_EXECUTABLE` selects the
headless executable for static specimens. Neither uses the user's Chrome profile.

Chrome aborts during sandbox startup here. No integrated screenshots or extension-loaded
runs have passed in A9; the build checks do not establish visual correctness. Signed-in
Overleaf/Docs compatibility, native clipboard permissions and real browser updates remain
unverified. The bridge's `reload`, `sources` and `extension-api` suites use streams/mocks;
`bridge.test.ts` TCP integration needs a socket-capable environment. Exact results remain
in the [A4 progress record](../../../../docs/program/a4-browser.md) and
[A9 reconciliation record](../../../../docs/program/a9-reconcile.md).
