# Key browser extension

The extension pairs with Key’s local bridge (`127.0.0.1:47615`), fetches article PDFs
through your browser’s institutional sign-ins, saves sources, and inserts citations into
supported web editors. Source extraction, matching, lookup, citation formatting and public
citation links belong to Key’s Rust host.

## Interface and commands

The toolbar popup shows pairing, the current workspace, page capabilities and recent clips.
Open **Settings** for light/dark/system appearance, plain text citation format, the LaTeX
command and the floating editor button. Pair from Key → Settings → Library access.
Disconnect forgets this extension’s token; Key’s settings can remove the paired browser too.

In a supported editor, type `@key/` or `\cite{`, `\citep{`, `\citet{`, `\parencite{`,
`\textcite{` or `\autocite{`. You can also use the floating K or right-click **Insert citation
from Key**. The isolated picker searches the current workspace through `store_find`, as the
DOCX picker does: arrows navigate, Enter toggles a source, Cmd/Ctrl+Enter inserts the selected
sources, Escape cancels. The editor’s saved selection is restored; if its text changes while
the picker is open, insertion is refused so it cannot overwrite later work.

Rich text gets a linked in-text citation. Plain editors use Markdown links, LaTeX or Pandoc
keys according to settings. `browser.insertCitation` defaults to Cmd+Shift+K on macOS and
Alt+Shift+K elsewhere; `browser.clip` uses Cmd+Shift+S / Alt+Shift+S. Change these through the
browser’s extension shortcut settings (`chrome://extensions/shortcuts` in Chromium).
`commands.js` registers both through a D2-shaped `registerCommand(spec)` shim; manifest,
keyboard and context menu entries share these IDs. A5 reconciliation can consume that metadata.

## Saving sources and current limitations

Save a page/PDF from the popup or shortcut; the context menu also captures a selection,
image, video or link. Page HTML, including scholarly metadata and JSON-LD, goes to Rust as
evidence. Captures are bounded to 8 MiB and live form values are removed. Main writes a
short-lived HTML file because the host control transport is limited to 1 MiB. A1’s
`store_web_clip_import` extracts and stores the readable copy; a selection uses Key’s existing
W3C web anchor and annotation store. If the page belongs to a source whose primary file is a
PDF, its alternate page is retained but the web highlight is refused rather than attached to
the PDF’s coordinates.

Images, videos and links use A1’s `store_source_import_url` and its safe public fetcher.
Authenticated media other than PDFs can fail when the public fetcher cannot reach it. A URL
ending in `.pdf` uses a browser fetch with its own cookies and an authenticated, bounded PDF
upload; Key’s existing file importer identifies it. Extension-less PDF viewer URLs may not
be recognized before script injection. PDF uploads require `%PDF-` bytes and accept at most
300 MiB. Metadata remains the Rust importer’s responsibility.

This branch needs A1’s Rust imports and A3’s `store_cite_links` merged before page saving and
linked citations work end to end. The popup probes those capabilities. The extension never
builds a second citation host URL or falls back to an unrelated link.

Textarea/input and contenteditable insertion is tested in headless Chromium, including
native undo. Advanced Chromium adapters use the page’s own transactions: CodeMirror 5/6,
Monaco when its global editor API is exposed, and Tiptap-backed ProseMirror. Other wrappers
are refused without DOM edits. CodeMirror/Monaco tests are API-contract fixtures; ProseMirror
also runs against the installed real EditorView. Firefox currently supports generic DOM
editors; the advanced MAIN-world adapter path is Chromium only.

**Overleaf and Google Docs are explicitly unsupported in this branch.** The active Overleaf
editor alone cannot safely update a project’s chosen bibliography without switching files;
no validated project-wide editor integration is available here. Google Docs’ canvas and
hidden input targets are not generic rich text editors. Dedicated integrations and tests
remain open in `docs/program/a4-browser.md`. Their preservation fixtures prove refusal,
not citation insertion or bibliography refresh. The small picker also omits the DOCX
picker’s online search, locator parsing and detail pane. Page CSP and service-specific editor
wrappers need extension-loaded verification; the static specimen does not prove them.

## Pairing, jobs and privacy

Key opens its one-time `/pair/<code>` page in the selected browser. `pair.js` takes the token;
the worker stores it locally and uses `Authorization: Bearer …` for bridge requests. The
bridge refuses web origins, bad hosts and unknown tokens. Chromium restricts local storage
to trusted extension contexts. Content helpers and picker messages carry no pairing token.

The authenticated `/next` loop keeps a request open for up to 20 seconds; an alarm restarts
the worker if needed. Existing PDF jobs open a background tab in a collapsed Key group,
follow its article PDF, upload it and close the tab. A sign-in or human check is left for the
person. No cookies are exported to Key; browser fetches use them inside the browser.

Editor helpers run on HTTP(S) pages to offer citation entry points. They do not send a
page’s HTML to Key until a save action or a Key PDF job requests it. Citation queries and
selected source IDs go only to Key on this computer. Recent clips retain at most 20 source
IDs, titles and save times, with no URLs, HTML, selection text or tokens. The settings page
can clear that history. All-sites access supports publishers, library proxies and web editors.

## Build and development reload

One source directory produces Chromium MV3 and Firefox MV2 packages:

```sh
node build.mjs
```

`dist/chrome` and `dist/firefox` contain static scripts/UI, generated native theme tokens,
manifests and a content fingerprint in `build.json`. Build output is ignored by git. No
runtime JavaScript dependency or remote script is added. The existing app packaging copies
this directory into `Key.app/Contents/Resources/browser-extension/`.

The user’s Chrome loads the **packaged app’s** `browser-extension/chrome`, not this checkout’s
`dist/chrome`. Building here alone does not update that installed copy. Package through the
normal reviewed app workflow; do not change the user’s profile or redirect its extension.
After the updated worker has been manually reloaded once, later resource rebuilds can use
`chrome.runtime.reload()` through the paired job channel. Development Key enables the
resource watcher; packaged Key requires `KEY_BROWSER_EXTENSION_RELOAD=1` in its process
environment. Production has no implicit reload. The watcher compares copied resource
fingerprints, retries while no browser is connected and defers active PDF jobs. The worker
also waits for final PDF tab cleanup. On reload it reinstalls editor helpers once per
extension session, disposing old controls/listeners without navigating tabs or taking focus.

## Headless tests

From `apps/key-office`:

```sh
node --test extensions/key-browser/test/*.test.mjs
node extensions/key-browser/test/editor-headless.mjs
node extensions/key-browser/test/picker-headless.mjs
node extensions/key-browser/test/specimen.mjs
```

The last three use Playwright with the cached headless shell (override
`KEY_CHROMIUM_EXECUTABLE`). Fixtures, host responses and resource requests are intercepted;
no local server, account, Electron process or user profile is used. The specimen writes
`/tmp/key-browser-{popup,options,editor}-{light,dark}.png`. Inspect those images yourself.
Screenshots cannot establish undo, stale selection behavior, network authentication, private
service compatibility or actual extension loading; behavioral tests cover the first three.

A separate new-headless extension smoke uses only a temporary profile:

```sh
node extensions/key-browser/test/extension-headless.mjs
```

Set `KEY_EXTENSION_CHROMIUM_EXECUTABLE` to full Chromium/Chrome for Testing. The sandbox here
aborts that full browser with SIGABRT before startup; this test is **not passing** yet. Do not
substitute a visible browser or the user’s Chrome. Leave that verification for a capable
headless environment and the user’s later manual check.

The main bridge’s new `reload`, `sources` and `extension-api` Vitest files use streams and
mocks, without binding a socket. Existing `bridge.test.ts` TCP integration tests need a
socket-capable environment. See the stream’s Progress record for the exact run results.
