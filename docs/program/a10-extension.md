# A10. The browser extension, done properly

The user tested A4 in their own Chrome (2026-11-30) and found:

- Citing almost always fails on Google Docs, on arbitrary editors and on Overleaf, and the
  in-page UI looks bad.
- Clipping does not work at all on most publisher pages. Publisher pages are not recognised
  as articles, and authors are not inferred. Video pages and everything else come out as a
  plain web page. Descriptions and other information are poorly inferred from page metadata.
  There is no good way to choose where to save (which library, which collection).
- Overall it does not look professional, intuitive or modern. It must look great.

A4's headless tests passed against hand-made look-alike pages (an "Overleaf-like" and a
"Google Docs-like" page), which is why they missed all of this. This stream replaces those
look-alikes with real pages and rebuilds the extension's UI around one side panel.

## What to build

### 1. One side panel for the current tab

Use Chrome's `chrome.sidePanel` API (and Firefox's `sidebar_action`), enabled per tab. It is
the extension's main surface for both citing and saving. It opens from:
- the toolbar button;
- the keyboard commands;
- the right-click menu;
- the inline triggers (`@key/`, `\cite{` and the other LaTeX cite commands);
- a small, refined in-page button by a focused editor.

`sidePanel.open` needs a user gesture: check which of these entry points keep one, and make
each of them work. The panel follows the active tab and its state, and survives navigation
within a page. The old popup becomes either a thin launcher or nothing.

The panel has three views. Its default view depends on the page: an editor page opens on
Document or Cite, a publication page opens on Save.

- **Document (citations on this page).** Every citation already in the current document,
  in document order:
  - Show each citation's group, and the library item each part resolves to, or "Not in your
    library — Add".
  - Clicking a citation reveals it in the document.
  - Show the bibliography's state: "Insert bibliography", or "Update bibliography (N
    changes)".
  - "Refresh citations" re-renders every citation after a style change.
  - Include the per-document settings: citation style, locale, and for Overleaf the cite
    command and the .bib file.
- **Cite.** Search Key's library (the same search as the DOCX picker).
  - Show results with title, authors, year and collection, navigable by keyboard.
  - Allow multi-select into a single citation group, with locator, prefix, suffix and
    suppress-author options.
  - Insert at the editor's saved cursor with Mod+Enter.
  - Offer a style picker with the common styles pinned (APA, Chicago author-date, Harvard,
    MLA, IEEE, Vancouver, Nature) and search across all of Key's CSL styles, plus a locale.
  - Formatting is Rust's (`key-cite`); the panel only displays it.
- **Save (clipping).** The detected item as an editable card:
  - type (with icon), title, authors as editable chips, container or journal, date, volume,
    issue and pages, DOI or other identifiers, publisher, a collapsible abstract or
    description, language, and whether a PDF is available;
  - an "Already in your library" banner with Open and Update when it matches an existing
    source;
  - **Save to**: a library or workspace picker plus a searchable collection tree, with
    recent targets and the last one remembered per site;
  - tags and a note;
  - a "Save PDF" toggle when a PDF was found;
  - a primary button "Save to ‹Collection›" (Mod+Enter);
  - after saving, a success state with "Open in Key" and "Cite".

Write states for: Key not running ("Open Key"), not paired ("Pair"), loading (skeletons, no
spinners in the middle of nothing), empty, errors with a clear next step, and a bot-check or
paywall page ("Finish the check in this tab, then retry").

### 2. Make it look great

Bring it to Key's own standard: native macOS quality, quiet and dense, nothing improvised.
- Use Key's tokens (`--kx-*` through the extension's `tokens.css`), the system font, an 8px
  grid, and light and dark following the browser.
- Use clear hierarchy, sparing borders, subtle motion and real focus rings.
- Design for a panel width of 320 to 480px.
- In-page UI is minimal: a small trigger button and a compact inline result list if needed.
  Everything else lives in the panel.
- Copy UI or interaction patterns only from permissively licensed sources (below).

Every state gets a headless specimen screenshot in light and dark at 360 and 480px wide.
Claude reviews these screenshots as images: describe in Progress which specimen shows which
state.

### 3. Insertion that works in real editors

Rebuild the editor adapters against the real editors, not look-alikes:

- **Overleaf** (CodeMirror 6). Use the page's EditorView in the MAIN world, through
  `.cm-content` with `cmView`/`cmTile`, or Overleaf's `UNSTABLE_editor:extensions` event if
  that is more robust.
  - Insert the cite command at the cursor.
  - Read every cite key in the document for the Document view.
  - Keep the .bib file up to date: add missing entries through the editor without making
    the user switch files where possible, and otherwise give a clear, one-click path.
- **Google Docs** (canvas rendering).
  - Insert linked citations (D1 links) with a synthetic `paste` carrying `text/html`
    through `iframe.docs-texteventtarget-iframe`.
  - Read the document's existing citations and bibliography with a same-origin fetch from
    the Docs page of `/document/d/<id>/export?format=html`. It carries the user's own
    session, so no OAuth is needed. D1 links identify citations; a bibliography is marked
    by a heading plus Key links.
  - Insert a bibliography at the cursor.
  - Updating a bibliography in place needs the Google Docs API (OAuth via
    `chrome.identity.launchWebAuthFlow`). Build that path behind a setting that takes an
    OAuth client ID, which the user provides. Without it, offer "Replace bibliography":
    select the old block, then paste the new one, guiding the user if selecting by script
    is impossible. Say in Progress what works without OAuth.
- **Other editors.** Cover at least:
  - textarea and input, with undo preserved (text-field-edit, MIT, does this);
  - contenteditable through `beforeinput`/`insertText` or HTML paste;
  - ProseMirror and Tiptap;
  - Lexical;
  - Slate;
  - Quill;
  - CKEditor 5;
  - Draft.js;
  - CodeMirror 5 and 6;
  - Monaco;
  - Ace;
  - Notion;
  - Word for the web, and Gmail's composer.

  Detect each one honestly, and when an editor refuses, fall back to a clipboard copy plus
  a clear toast.
- Inline triggers and the in-page button must not break typing, IME, undo or the page's own
  shortcuts.

### 4. Clipping that recognises what a page is

Extraction stays in Rust (`crates/key-store/src/web_meta/`, D3). The extension sends HTML,
URL and DOM-only facts; Key extracts, matches and looks up.

- **Highwire and publisher tags:**
  - `citation_*` (authors, institutions, journal, volume, issue, pages, DOI, PDF URL, dates);
  - Dublin Core (`DC.*`, `dc.*`, `DCTERMS`);
  - PRISM;
  - BE Press;
  - eprints;
  - COinS;
  - unAPI links;
  - JSON-LD and microdata, including `ScholarlyArticle`, `Article`, `NewsArticle`,
    `BlogPosting`, `Book`, `Chapter`, `Thesis`, `Report`, `Dataset`, `SoftwareSourceCode`,
    `VideoObject`, `PodcastEpisode` and `WebPage`;
  - OpenGraph (including `article:*`, `video:*`, `book:*`), Twitter cards, and `rel=author`
    and `rel=canonical` links.
- **Identifiers anywhere on the page:** DOI, arXiv, PMID, PMCID, ISBN and ISSN. Then a
  lookup through Key's existing resolvers (Crossref, DataCite, arXiv, PubMed) merged with
  the page's own data, the authoritative source winning field by field.
- **Item type:**
  - article, preprint, book, chapter, conference paper, thesis, report;
  - dataset, software (GitHub and GitLab), news article, blog post, encyclopedia entry;
  - video (YouTube, Vimeo, TED and others: channel or creator as author, publish date,
    duration, platform), podcast episode, image, web page.
- **News and blogs:** byline authors (not "By Staff"), the publication, the published and
  modified dates (the htmldate heuristics, Apache-2.0), section, and a description that is
  the article's own standfirst rather than boilerplate.
- **Abstracts and descriptions:** prefer the abstract to `og:description`, and never boilerplate
  ("Read the full article…", cookie text).
- **PDFs:** keep the PDF found through the browser session (existing `find-pdf.js`).
- **Pages with no usable metadata** still get a decent title, site, author and date from
  readable-content heuristics. `dom_smoothie` (MIT, Rust Readability) is a candidate.

### 5. Build on permissive prior art

Read these and reuse or port what fits, with licence notices. Keep a version record and an
update script for anything vendored (see `vendor/README.md`).
- **Clipping:**
  - Obsidian Web Clipper, MIT: side panel UI, templates, overall architecture;
  - Defuddle, MIT: main-content extraction;
  - Mozilla Readability, Apache-2.0;
  - `dom_smoothie`, MIT;
  - `wikimedia/html-metadata`, MIT: the metadata vocabularies above;
  - metascraper, MIT: per-field rules for author, date, publisher, description and video;
  - trafilatura and htmldate, Apache-2.0: news and date heuristics;
  - Citation.js, MIT.
- **Insertion:**
  - GhostText, MIT: adapters for CodeMirror, Monaco, Ace and contenteditable in the MAIN
    world;
  - text-field-edit, MIT;
  - Harper's browser extension, Apache-2.0: check how it writes into Google Docs and
    rich editors.

**Forbidden:** Zotero code (including translators and the Google Docs integration), JabRef's
extension (AGPL), Overleaf's own source (AGPL), Omnivore (AGPL), and anything else under GPL
or AGPL. Core logic (metadata extraction, matching, formatting) goes in Rust: JS rules are
ported, not shipped.

## Testing on real pages

- `target/page-corpus/` has about 60 real pages rendered and saved headlessly on
  2026-11-30. Each has `<name>.html` and `<name>.png`; `index.json` lists the URL, final URL,
  status and title.
- The corpus covers:
  - publishers: Nature, Science, Springer article and book, Wiley, Taylor & Francis, SAGE,
    OUP, CUP book, IEEE, ACM, PNAS, APA, JSTOR, PLOS, Frontiers, MDPI, BMJ, NEJM, JAMA,
    eLife;
  - preprints and records: bioRxiv, arXiv abstract and HTML, NBER;
  - other references: PMC, Stanford Encyclopedia, Wikipedia, GitHub, the WHO and GOV.UK;
  - blogs: Google Research, Medium, Substack;
  - video: YouTube, Vimeo, TED;
  - news: the BBC, the Guardian, AP, the Washington Post, Le Monde, Spiegel, The
    Conversation, NPR, Wired, Quanta, Scientific American, Al Jazeera and an FT paywall.
- Some pages captured a bot check (Lancet/Elsevier, ScienceDirect, PubMed, Semantic Scholar,
  SSRN, Zenodo). Those are tests of the bot-check state, and Elsevier should still yield the
  DOI from its URL.
- The corpus is not committed: publishers own the page text. For committed tests, write
  trimmed fixtures that keep the `<head>` metadata, JSON-LD, bylines and identifier-bearing
  elements, and drop article body text. Also write a `scripts/refresh-page-corpus` that
  recaptures the full corpus headlessly. Claude's capture scripts are the starting point and
  are copied in at `extensions/key-browser/test/corpus/`.
- For every corpus page, write an expected-metadata file (type, title, authors, container,
  date, identifiers, description) by reading the page yourself. Test the Rust extractor
  against all of them. Also test the extension end to end: load the real extension in
  headless Chromium with the page served from the corpus, open the panel, and check what
  the Save view shows.
- Overleaf and Google Docs cannot be signed into headlessly and there is no Docker here.
  Build tests from the real editors' structure. Overleaf uses real CodeMirror 6 from
  `node_modules` with Overleaf's DOM classes. Google Docs uses a page with the real
  `docs-texteventtarget-iframe` structure, and an export-HTML fixture with the shape Docs
  produces. Then record exactly what still needs a signed-in check. Claude will run those
  checks in the user's own Chrome at the end.
- All testing is headless. Specimens follow `extension-harness.mjs` (no startup window,
  carets hidden).

## Boundaries

Another Codex loop is running Wave B1 (the action catalogue) in another worktree at the same
time. Stay in:
- `apps/key-office/extensions/key-browser`;
- `apps/key-office/apps/key/src/main/browser-bridge`;
- `crates/key-store/src/web_meta`;
- the resolvers you need;
- new files.

Keep edits to shared files (the command registry, `backend.rs` dispatch, preload) small and
additive. Do not change Key's app UI outside what the bridge needs.

## Plan

### Investigation and design

The checkout starts at `061d1f02`, clean. A4 has a popup/options UI, an isolated
in-page picker, a polling PDF worker, authenticated `/info`, `/search`, `/cite`,
`/clip`, `/clip-pdf`, and `/bibtex` bridge endpoints. MAIN-world adapters already
use CM6 transactions and Docs' text-event iframe, but their service fixtures do
not prove acceptance by a signed-in service. Clipping imports immediately, with
no editable preview or collection target. `web_meta` already handles a subset of
Highwire/DC/JSON-LD/COinS, with ranked fields; it misclassifies news/blogs/books
and lacks several vocabularies and fallback heuristics. Keep and extend those
Rust functions rather than adding a second extractor in JavaScript.

Use one trusted extension panel (`panel.html`) for Document, Cite and Save. A
small panel controller owns per-tab context, explicit user intent and saved
editor handles; navigation invalidates handles, while same-document navigation
retains panel state. Opening is synchronous at gesture entry, before storage,
network or editor work. Toolbar, command and context-menu entry use the native
panel API; content-script gestures request it immediately. If a browser refuses
an inline-trigger open, show a small explicit Open Key button. Firefox uses its
native sidebar API and clearly reports unsupported MAIN-world operations.

The panel only renders drafts and sends typed intents. Rust owns extraction,
identifier detection, matching, registry enrichment, field precedence, citation
formatting and BibTeX updates. Extend the existing authenticated bridge with
bounded preview, targets, styles and document-format requests; do not expose an
arbitrary host dispatcher. Save edits are an explicit patch applied through
existing ingestion/field-origin rules. PDF bytes continue through the browser's
session and existing bounded upload path. Never send pairing secrets to a page.

Rework adapters around saved ranges and honest capability results. Retain editor
transactions wherever an actual editor API is available. Detect unsupported or
stale editors and copy the citation with a clear notice; a dispatched event is
not evidence that a remote editor accepted a change. Docs export parsing uses
D1 links; replacing an existing bibliography without OAuth guides selection and
paste, and API refresh is opt-in with a user-supplied OAuth client ID.

### Scope and dependencies with licences

Edits stay in `apps/key-office/extensions/key-browser`,
`apps/key-office/apps/key/src/main/browser-bridge`,
`crates/key-store/src/web_meta`, resolver files if needed, and this plan. Shared
backend/preload registration is additive only when a narrow existing command
cannot be reused. No Key renderer redesign, deployment, packaging or user Chrome
profile changes. New helpers and fixtures belong under these directories.

No new runtime dependency is selected initially. Existing esbuild and jsdom are
MIT, CodeMirror 6 is MIT, Playwright is Apache-2.0. Review permissive prior art
before implementing each relevant part: Obsidian Web Clipper, Defuddle,
`dom_smoothie`, html-metadata, metascraper, Citation.js, GhostText and
text-field-edit (MIT); Readability, trafilatura, htmldate and Harper
(Apache-2.0). Prefer specification-based original Rust rules. Any copied/ported
implementation must record its exact revision, licence, notice, patches and
update path in an extension-local vendor record; no GPL/AGPL sources.

### Headless verification

Node's test runner covers panel routing, worker authority boundaries, async
races, saved selections, DOM rendering and clipboard fallbacks. Socket-free
bridge tests check exact host calls and input bounds. Focused `cargo test -p
key-store web_meta` checks extraction; corpus expectations are written after
reading the real page metadata/bylines, independently of extractor results.
Commit only trimmed metadata/identifier fixtures, never full publisher bodies.
The corpus refresh tool always uses a disposable headless browser and records
failed captures honestly. Browser integration uses the real built extension,
real CM6 and Docs iframe/export structures with routed requests (no local server
where possible). Never start Electron or a headed browser. Keep existing Cargo
target/profile environment variables and debug builds.

Panel specimens cover 360/480px, light/dark, every connection/loading/empty/error/
check/save/cite/document state. Inspect generated PNGs personally before marking
visual work complete. Socket restrictions, Chromium startup restrictions and
signed-in service checks are recorded separately, never called passing tests.

### Deviations

- The seeded brief requests 15–30 checklist entries; the run instructions cap
  them at 25. Use 25 entries including item 0.
- A dispatch of a synthetic Docs paste cannot establish that Docs changed its
  canvas model. Automated fixtures prove routing and payload only; a signed-in
  acceptance/undo check remains a required external verification.
- The corpus includes failed captures, 404s and section pages. Expectations must
  describe those observed pages, not invent the intended article's metadata.
- No third-party implementation is vendored at the planning stage.

## Checklist

- [x] 0 Plan written. Test: `node --test apps/key-office/extensions/key-browser/test/a10-plan.test.mjs` validates scope, verification sections and ordered checklist.
- [x] 1 Inventory the real corpus and add a reproducible headless refresh command with explicit capture outcomes. Test: `node --test apps/key-office/extensions/key-browser/test/corpus.test.mjs` checks all inventory records, missing files and refresh arguments.
- [x] 2 Route toolbar, shortcut, context-menu and content gestures to per-tab native panels before asynchronous work. Test: `node --test apps/key-office/extensions/key-browser/test/panel-routing.test.mjs` checks gesture ordering, Firefox, failures and navigation isolation; extension build checks both manifests.
- [ ] 3 Build the token-based three-view panel shell with connection, skeleton, empty, error and check states. Test: `node --test apps/key-office/extensions/key-browser/test/panel.test.mjs` plus `test/panel-specimen.mjs` screenshots inspected at both widths/themes.
  REVIEW (Claude, 10:58): Claude captured all 36 shell shots outside the sandbox
  (`/tmp/key-a10-panel/*.png`) and looked at them. The structure is clean and on-token. Fix
  these, then tick item 3:
  (a) Save must read the page as soon as it opens: show the skeleton, then the item card.
      Remove the "Read page information" button.
  (b) Remove the footer ("Your library, where you work." / "Key"). It is filler and takes a
      row.
  (c) The settings control is a text glyph (⚙). Use a proper 16px line icon matching
      Key's SF-Symbols-like icons, and the same for the empty-state glyphs ("K", arrows).
  (d) The status dot is green for "Not paired" and "Connecting". Use green only for
      Connected, amber for Connecting and Not paired, and grey for Offline.
  (e) "Pair" and "Open Key" are both primary. Keep one primary per state, the rest
      secondary.
  (f) The dark segmented control's selected segment barely separates from the track.
      Raise its contrast, as Key's own segmented control does in dark.
  (g) The "nature.com … Research" row is unclear. Show the site with its favicon on the
      left, and on the right the destination library or workspace as a compact picker
      chip.
  Chrome cannot start inside your sandbox. For every later visual item, write the
  specimen, run it with `--build-only`, and put an "AWAITING CAPTURE:" line under the item
  instead of BLOCKED. Claude captures, reviews and ticks it. Never stop on that: go on to
  the next item.
  AWAITING CAPTURE: Review fixes (a)–(g) implemented. Save reads automatically;
  footer removed; original SVG line icons, status colors, one-primary states,
  stronger dark segment and site favicon/destination picker added. DOM tests pass.
  Rebuilt 52-shot matrix: `/tmp/key-a10-panel/manifest.json`; existing PNGs are the
  earlier 36-shot shell reviewed at 10:58, not the new implementation.
- [x] 4 Read every corpus page and commit trimmed fixtures plus independent expected metadata, including failed captures. Test: corpus fixture integrity tests and an audit report mapping each expectation to page evidence.
- [x] 5 Expand Highwire, DC/DCTERMS, PRISM, BE Press, eprints, COinS and identifier extraction. Test: `cargo test -p key-store web_meta::tests` plus vocabulary and identifier regressions.
- [x] 6 Add ranked schema.org JSON-LD/microdata types, OpenGraph media and software/video platform facts. Test: focused Rust structured-metadata fixtures and corpus type/creator expectations.
- [x] 7 Add news bylines/dates, abstract precedence, boilerplate rejection, readable fallbacks and check/paywall detection. Test: focused Rust heuristics and complete offline corpus expectations.
- [x] 8 Add bounded preview, match and registry enrichment through the existing Rust ingestion rules. Test: socket-free bridge preview tests and focused Rust resolver merge tests.
- [x] 9 Add workspace/collection targets, per-site recent destinations and edited Save drafts, tags/notes and PDF selection. Test: bridge validation/target tests and panel draft persistence tests.
- [ ] 10 Complete Save preview, duplicate Open/Update and saved Open/Cite states with safe PDF upload. Test: panel Save interaction tests and bounded PDF regression tests.
  AWAITING CAPTURE: Save card, duplicate/update, success and partial PDF states
  are implemented; panel/controller, worker, bridge, PDF-stream and Rust save
  tests pass. The four Save states at both widths/themes are in the 52-shot
  matrix. Item 10 remains unticked for Claude's capture and visual review.
- [x] 11 Support style/locale search and grouped citation options with Rust formatting. Test: narrow bridge cite/style input tests and exact formatting host-call tests.
- [ ] 12 Build keyboard-searchable Cite results, multi-select, per-item options and Mod+Enter insertion. Test: panel Cite DOM tests including stale async search and insert errors.
  AWAITING CAPTURE: Cite search, collection labels, keyboard multi-select,
  per-item options, Rust preview, full-catalogue style search and locale picker
  pass five focused DOM tests (including stale search and refused insertion).
  Cite states are added to the 64-shot specimen matrix. Saved-cursor wiring is
  the next item; no real-editor success is claimed by these UI tests.
- [ ] 13 Replace the large in-page picker with a minimal gesture-safe trigger/button and saved-cursor messaging. Test: content IME/typing/undo/shortcut and cross-frame routing tests.
- [ ] 14 Verify Overleaf insertion, cite-key scan/reveal and bibliography upsert against real CM6. Test: real-CM6 headless transactions, undo, missing/read-only/concurrent .bib tests.
- [ ] 15 Read Docs export HTML and paste linked citations/bibliographies through its real iframe structure. Test: Docs export/parser fixtures and headless MIME/selection/failure tests; record signed-in limits.
- [ ] 16 Add opt-in Docs OAuth/API bibliography refresh and guided replacement without OAuth. Test: OAuth state/token scope and mocked Docs API range/refresh/failure tests.
- [ ] 17 Preserve native undo in text fields/contenteditable and integrate available rich-editor transactions. Test: headless text field, ProseMirror/Tiptap, Lexical, Slate, Quill, CKEditor and Draft adapter checks.
- [ ] 18 Integrate CM5/CM6/Monaco/Ace APIs and honest Notion/Word/Gmail detection with clipboard fallback. Test: adapter capability, stale-selection, refused-edit and clipboard failure tests.
- [ ] 19 Build Document citation groups in order, missing-item resolution, reveal and per-document settings. Test: document model/parser and panel Document interaction tests.
- [ ] 20 Refresh document citations and show bibliography change counts through typed requests. Test: style-change/update/bibliography ordering and partial-failure tests.
- [ ] 21 Run the real extension against every corpus fixture and verify the Save panel's output. Test: `test/corpus-headless.mjs` with routed fixtures and actual Rust extraction responses.
- [ ] 22 Complete light/dark 360/480 specimen matrix for all final panel states and inspect each image. Test: `test/panel-specimen.mjs` manifest, overflow/focus checks and recorded visual inspection.
- [x] 23 Record permissive prior-art decisions, notices and update paths; verify both extension packages. Test: vendor/build integrity tests and focused extension regression suite.
  Done (a10-icons): `extensions/key-browser/prior-art.json` + `PRIOR-ART.md`. Nothing is ported or vendored
  (a10-insert and a10-panel confirm original code), so no notices ship; the record states the
  `vendor/README.md` path for any later port. Passed: `node --test extensions/key-browser/test/prior-art.test.mjs`
  (decisions, copyleft refusal, licence-header scan, both packages built to a temp dir: MV3 Chrome, MV2
  Firefox) and the full extension suite (102 pass). ckeditor5 49.1.0 (GPL-2.0-or-later) in a10-insert's
  `test/editors`: the lead allowed it as a test-only devDependency, never bundled, copied or shipped;
  recorded in `prior-art.json`, guarded by a10-insert's `test/test-only-deps.test.mjs`.
- [ ] 24 Document verified behavior, remaining signed-in checks, OAuth setup and development reload path. Test: documentation link/command checks, final focused tests and clean git status.

- [x] 25 Favicons, part 1 (user request 2026-11-30): capture and store. When a page is saved,
  the extension collects the page's icon candidates: `link rel=icon`, `shortcut icon` and
  `apple-touch-icon` with their sizes, `mask-icon`, the web manifest's icons and the
  `/favicon.ico` fallback. Key (Rust, with the safe fetcher) picks the best one at 64px or
  more (SVG preferred, then PNG, then ICO), normalises it to PNG at 64 and 128 px, and
  stores it content-addressed (sha256 of the normalised bytes) in one shared icon store, so
  identical icons are kept once on disk however many sources or sites use them. Icons are
  bounded in size and dimensions; SVGs are rasterised in Rust and never stored or rendered
  as SVG. Each source records its icon hash.
  Test: Rust tests for candidate ranking, normalisation, dedup (two sites, one icon → one
  file), bounds and refusing hostile SVG/ICO; corpus pages yield the expected icon choice.
  Done (a10-icons): new crate `crates/key-favicons` (resvg with default features off, image with limits;
  sha256 of the 128 px PNG; `<KEY_ICON_DIR>/<hh>/<hash>.png` and `-64.png`), key-store `icons.rs`
  (`CREATE TABLE IF NOT EXISTS` icons/source_icons/icon_owners at open; ranking; fetch orchestration),
  host `site_icons.rs` (safe fetcher, ≤5 hosts, 1 MiB icons, 64 KiB manifests, time budgets). Store is
  app-wide (`userData/icons`, set by main): favicons are re-derivable, so workspaces stay portable
  (a moved workspace falls back to type icons and refills on refresh). Extension: `capture.js`
  `iconCandidates` → capture field `icons`; preview response field **`siteIcon`** `{hash, tone, host,
  dataUrl}`. Passed: `cargo test -p key-favicons` (7), `cargo test -p key-store icons::` (9, incl. the
  59-page `test/corpus/icons.json` expectations and the full `target/page-corpus` pages),
  host `site_icons`/`browser_preview`/`media_commands`, `capture.test.mjs`, bridge vitest.
- [x] 26 Favicons, part 2: publisher and journal icons. For academic sources whose page is
  the publisher's site, the same icon is also attached to the publisher and to the
  container (journal, proceedings, book series) by host. Later sources from that host or
  journal reuse it without fetching, and existing sources with a known publisher host get
  it on the next metadata refresh. Test: Rust tests for the host→publisher/journal mapping,
  reuse without a fetch, and DOI-landing redirects (doi.org → publisher host).
  Done (a10-icons): sites by host (no `www.`, never doi.org); journals by `issn:` and `title:`; publishers by
  name; only for academic items on a non-aggregator host (PMC, JSTOR, Google, Wikipedia… excluded);
  a journal/publisher keeps its first icon. "Update metadata" (`hygiene::refresh_one`) backfills from
  known site/journal/publisher icons, else follows the DOI to the landing host. Passed:
  `a_site_icon_is_fetched_once_and_reused_by_later_sources_and_its_journal`,
  `aggregators_never_give_a_journal_their_icon`, `a_doi_lands_on_the_publisher_host_whose_icon_the_source_takes`.
- [x] 27 Favicons, part 3: show them in the app. The source's icon is its icon everywhere
  Key shows a source:
  - library list and table rows;
  - tabs;
  - the source inspector;
  - search results and pickers;
  - links;
  - the Save view in the panel.
  Its type icon is the fallback. Wherever the journal or publisher is shown, its icon is
  beside it: the library table's journal column, the inspector's details and the citation
  cards. Icons are served from the shared store through Key's existing protocol, cached and
  lazy. Use one shared `SourceIcon` component, so B1's component consolidation can adopt
  it. Keep app UI edits in new files plus small additive hooks: the B1 loop is migrating
  these views at the same time.
  Test: component tests (fallbacks, lazy load, missing file, light/dark legibility via a
  subtle tile behind dark-on-transparent icons). Add specimen shots of the library table
  with journal icons and of the inspector; Claude captures and reviews them (AWAITING
  CAPTURE).
  Done (a10-icons): `renderer/source-icon.tsx` (`SourceIcon`, `SiteIcon`, `ContainerIcon`, `ContainerCell`,
  `venueIcon`, `iconUrl`) + `source-icon.css`; tokens `--kx-icon-tile-dark-glyph`/`-light-glyph` in all
  three blocks. One-line hooks: library table title + journal column, library list and search hits,
  linked-works list, source page badge + Journal/Publisher fields, tabs (`content-title` `icon` →
  `view.icon`), global search results, cite picker; served by `key-media://icons/` (immutable cache).
  The panel's Save view uses `siteIcon.dataUrl` (a10-panel). Passed: `source-icon.test.tsx` (4) and the
  full app vitest (198 files, 932 tests). Specimens captured headlessly and reviewed by a10-icons:
  `node scripts/icon-specimen.cjs` → `/tmp/key-icon-shots/icons-{library-table,library-list,inspector}-{light,dark}.png`.

## Progress

2026-11-30: Initial investigation found a clean seeded worktree, 119 GB free,
existing A4 adapters/bridge/extractor and the full local corpus. Plan replaces the
placeholder; no runtime behavior changed yet. No test has been claimed from a
previous stream's record. Prior-art/API reading began with Chrome sidePanel,
Obsidian Web Clipper, text-field-edit, Harper and html-metadata upstream pages.

2026-11-30 (a10-icons): items 23 and 25–27 done; see their notes. The icon specimens are
outside `specimen-shots.mjs` (own script, own /tmp directory) so B1's specimen manifest is
untouched.
