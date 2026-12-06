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

In generic editors, `@key/` and supported LaTeX cite-command triggers open the panel's Cite
view, and Key's citation finder opens in Key over the browser (`/pick`, `office.citation.pick`),
as Key Cite opens it over Word and LibreOffice: every workspace, online search, locators and
the detail pane. Floating K, context menu and shortcuts are additional entry points. Picks into
an empty group insert at once; the panel keeps the group (chips, per-work options, style and
language, preview) for Add from Key…, Copy and Mod+Enter. Rust formats citations, keys/BibTeX
and D1 links.

With the cursor in a citation (a `\cite`-style command, a `[@key]` group, Key's Markdown links
or Key's linked citation in a rich editor), Cite edits it: the page's capture reports it
(`at`), the finder opens on its works (`/pick` with `at`; LaTeX and Pandoc keys found by
`library.citationKey.sources`, and a key the library lacks stops the edit), and its answer
replaces the citation where it is, keeping a LaTeX command's name and notes (`insert` with
`edit`), or Remove citation takes it out (`remove`). Overleaf in Key's own browser does the
same from the address bar's Cite button.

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

Overleaf open in Key's own browser cites the same way: the browser bar's **Cite** (on an Overleaf
project) runs the extension's shipped page code in the tab (`main/browser/overleaf-cite.ts`),
opens Key's citation finder, inserts `\cite{…}` at the cursor and merges the works into the
project's .bib (asked once per project when it has several; remembered in Key's user data).
The citation and the merge are the bridge's own (`org.key.browser-bridge.citations`).

Docs uses its own hidden text event target. The adapter focuses it and dispatches a paste
with linked `text/html` and `text/plain`, without editing the canvas. The picker can instead
paste a formatted bibliography of selected works at the cursor. It explicitly says that
refreshing an existing list needs the Docs API and is unavailable. Its hidden-input fixture
records MIME data/focus and leaves existing references alone. Signed-in Docs acceptance of
synthetic events and its internal canvas caret state are unverified; an unacknowledged paste
is reported. Use the floating button/context command for this service; generic inline
trigger replacement inside Docs' canvas is not claimed.

## Full text, transcripts and the reading list

Saving an academic item (article, preprint, conference paper, chapter, book, report, thesis)
with **Capture full text** on (default, remembered per site) saves its details first; Key keeps
the page aside (`set_html_hint`). The worker then opens the PDF address, or the article, in a
background tab in the collapsed "Key" group, through the browser's own session, and posts the
PDF with progress (`/clip-pdf?…&fullText=1` → `library.web.attachFullText`). When no PDF
comes (none on the page, refused, a check or sign-in, a non-PDF answer, a timeout, the tab
closed) the kept page becomes the full text (`/full-text`): the article alone when the page
holds the whole article, else the whole page (Rust, `web_import.rs`). The source records
`properties.fullTextCapture` `{kind, mode, url, via, reason, capturedAt}`. "Attach full text"
on a source already in the library runs the same job. Jobs live in the worker's session
storage, outlive the panel and show again when it reopens on that tab.

Saving a video with **Save transcript** on reads its captions in the page (the `readCaptions`
page capability, `captions-page.js`, shipped code in the MAIN world): YouTube caption tracks
(json3 from the page, else the player's own caption request, else the transcript panel's
lines), Vimeo's player config text tracks, TED's transcript data and `<track>` files. A track
written by a person in the reader's language, English or the video's language wins over a
generated one. Rust parses WebVTT, SRT, YouTube json3/srv3/XML, TED and transcript segments
(`captions.rs`) and keeps the track's language, label, generated flag, provider and page
(`library.media.attachTranscript`). A video with no captions says so and gets nothing.

**Library | Reading list** chooses where a save goes (remembered per site; the default is in
options). The reading list is the library's *To read*: the bridge saves the source, then sets
its reading status to unread (`library.reading.set`).

## Floating button

A pill at the right edge of pages Key can help with: *Add to library*, *Read PDF* (saves
first if needed, then opens the source in Key) or *In your library — Open* on articles;
*Add with transcript* on videos; the full-text state while a capture runs. Key's mark opens
the panel; drag it (or Alt+↑/↓) to move the pill, remembered per site. It folds to the mark
after four seconds and on scroll, never takes focus, and its menu has *Add to reading list*,
*Hide on this site* (adds the site to the block list) and *Hide for 1 day*. Editors keep their
own quote button instead. Options: a global switch, kinds (academic articles, preprints,
books, videos, news, editors; news off by default) and allow and block lists of sites.

What leaves the page: the pill reads the page's address and its metadata tags in the
extension (`pill-detect.js`) and sends nothing for that. Only when the tags leave the kind
open, or to know whether an article is already in the library, and only for kinds the person
turned on, does the worker send the page's HTML to Key on this computer (`/preview`, once per
address per browser session). Video pages are recognised by their address alone. Nothing
goes anywhere but Key on this Mac.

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
