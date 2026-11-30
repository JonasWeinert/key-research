# Browser extension

The Chromium MV3 / Firefox MV2 extension pairs with Key's local authenticated bridge at
`127.0.0.1:47615`. The popup shows connection/workspace, page capabilities and recent clips;
options control theme, plain citation format, LaTeX command and the floating editor button.
Pair through Key's Library access settings. Disconnect forgets the browser's token.

## Sources and citations

Save page, selection, PDF, image, video or link from the popup/context menu. Page capture
retains raw embedded metadata for the single Rust extractor and strips live form values.
HTML is bounded to 8 MiB and passed to the host through temporary files. Public media uses
Rust's safe fetcher; authenticated PDFs use the browser's cookies and a bounded `%PDF-`
upload (300 MiB), then Key's existing importer. Selection annotations attach to web-source
anchors; a page saved beside an existing PDF cannot attach its web coordinates to that PDF.

In generic editors, `@key/` and supported LaTeX cite-command triggers open the isolated
picker. Floating K, context menu and shortcuts are additional entry points. Arrows navigate,
Enter selects, Mod+Enter inserts and Escape cancels. Search uses Key's DOCX library protocol;
Rust formats citations, keys/BibTeX and D1 links. The small picker omits DOCX online search,
locator parsing and the full detail pane.

Textarea/input and contenteditable adapters preserve saved selections and refuse stale text.
Advanced Chromium helpers use the editor's own CM5/CM6, exposed Monaco or Tiptap-backed
ProseMirror transactions. CM6 handles both `cmView` and current `cmTile.root.view`. Unknown
wrappers are refused. Firefox supports generic DOM insertion; advanced MAIN-world helpers
currently require Chromium. Rich citations use [D1 links](citation-links.md); plain editors
use Markdown, LaTeX or Pandoc according to settings.

`browser.insertCitation` defaults to Cmd+Shift+K on macOS / Alt+Shift+K elsewhere; `browser.clip`
uses Cmd+Shift+S / Alt+Shift+S. Remap these in the browser's extension-shortcut settings. The
worker bundles A5's actual registry and shared browser descriptors; it has no private shim.

## Overleaf and Google Docs

Overleaf saves the active TeX CM6 state, inserts the chosen cite command and remembers a
chosen .bib file per project. It opens that file through the project's tree, asks Rust for
a span-preserving BibTeX upsert, applies one bibliography transaction, reopens the source and
restores its post-insert selection and scroll. Unsaved unrelated entries/comments remain.
Missing/read-only/concurrently edited bibliographies use clipboard fallback plus a toast;
a manual copy field is available when clipboard permission is unavailable. The page is
never reloaded. File-tree/CM6 behavior is verified against a real two-document fixture;
signed-in Overleaf DOM compatibility is still unverified.

Docs uses its own hidden text event target. The adapter focuses it and dispatches a paste
with linked `text/html` and `text/plain`, without editing the canvas. The picker can instead
paste a formatted bibliography of selected works at the cursor. It explicitly says that
refreshing an existing list needs the Docs API and is unavailable. Its hidden-input fixture
records MIME data/focus and leaves existing references alone. Signed-in Docs acceptance of
synthetic events and its internal canvas caret state are unverified; an unacknowledged paste
is reported. Use the floating button/context command for this service; generic inline
trigger replacement inside Docs' canvas is not claimed.

## Bridge, privacy and development

Pairing tokens stay in trusted extension contexts. Content helpers and picker frames never
receive them. The bridge refuses web origins, wrong hosts and unknown tokens before reading
payloads. `/clip`, `/clip-pdf`, `/search`, `/cite` and bounded `/bibtex` expose narrow intents;
`/bibtex` accepts text, never filesystem paths. Rust owns matching, extraction, formatting
and bibliography upsert. The `/next` PDF/reload loop leaves sign-ins and human checks to the
person. Browser cookies stay inside browser fetches. Recent clips retain at most 20 IDs,
titles and times; project bibliography choices are bounded to 100 entries. HTML is sent
only on an explicit capture/PDF job. `clipboardWrite` supports explicit citation fallback.

Build/reload/package instructions: [extension README](../apps/key-office/extensions/key-browser/README.md).
The user's Chrome loads the packaged app resource directory. A checkout build alone does
not update it. After one manual worker reload, paired development reload jobs can use
`chrome.runtime.reload()`; active PDF jobs/tab cleanup defer reload. No user profile is
changed by these tests.

## Verification and visual status

Fifty-three Node tests pass, including actual picker submissions, real CM6 transaction/undo,
service fallbacks, Docs payloads, common D1 fixtures, capture, authentication and reload.
Socket-free bridge tests and real Rust host operations pass. Two source/package builds,
app typecheck and full production bundle pass.

`npm run specimen:shots -w @key/electron -- --build-only` builds popup/options and four
page-side picker fixtures. The reviewer runs it without `--build-only` outside the sandbox:
page-side captures load the actual extension in new headless Chromium with a disposable
profile; popup/options use mocked API state. All PNG paths are listed in
`/tmp/key-specimens/manifest.json`. Chrome startup is blocked here, so integrated images and
extension loading have not been observed. Socket integration tests need a socket-capable
environment; live service accounts, CSP changes, real clipboard permissions and browser
updates require further verification. No visible app or user's browser profile was used.

No new runtime package was added. Browser/Node APIs and repository code are MIT; esbuild/
jsdom are MIT and Playwright is Apache-2.0. [A4 progress](program/a4-browser.md) preserves the
stream and reconciliation evidence.
