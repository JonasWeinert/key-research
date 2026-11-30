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
- [x] 3 Build the token-based three-view panel shell with connection, skeleton, empty, error and check states. Test: `node --test apps/key-office/extensions/key-browser/test/panel.test.mjs` plus `test/panel-specimen.mjs` screenshots inspected at both widths/themes.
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
  Done (Claude, a10-panel): all REVIEW fixes (a)–(g) applied in a rebuilt panel. (a) Save reads
  the page on open (skeleton, then the card); (b) no footer; (c) original 16px line icons
  (`panel-icons.js`), sliders icon for settings, no text glyphs; (d) green only for Connected,
  amber Connecting/Not paired, grey Offline; (e) one primary per state; (f) dark segmented
  control on a sunken track with a lifted, outlined thumb; (g) site favicon + host left, library
  picker chip right. Also fixed in real Chrome: extension pages get `body { font-size: 75% }`,
  so the panel sets its own size (caught by `corpus-headless.mjs`). Tests: `panel.test.mjs`
  (7) pass; specimens captured and reviewed (item 22).
- [x] 4 Read every corpus page and commit trimmed fixtures plus independent expected metadata, including failed captures. Test: corpus fixture integrity tests and an audit report mapping each expectation to page evidence.
- [x] 5 Expand Highwire, DC/DCTERMS, PRISM, BE Press, eprints, COinS and identifier extraction. Test: `cargo test -p key-store web_meta::tests` plus vocabulary and identifier regressions.
- [x] 6 Add ranked schema.org JSON-LD/microdata types, OpenGraph media and software/video platform facts. Test: focused Rust structured-metadata fixtures and corpus type/creator expectations.
- [x] 7 Add news bylines/dates, abstract precedence, boilerplate rejection, readable fallbacks and check/paywall detection. Test: focused Rust heuristics and complete offline corpus expectations.
- [x] 8 Add bounded preview, match and registry enrichment through the existing Rust ingestion rules. Test: socket-free bridge preview tests and focused Rust resolver merge tests.
- [x] 9 Add workspace/collection targets, per-site recent destinations and edited Save drafts, tags/notes and PDF selection. Test: bridge validation/target tests and panel draft persistence tests.
- [x] 10 Complete Save preview, duplicate Open/Update and saved Open/Cite states with safe PDF upload. Test: panel Save interaction tests and bounded PDF regression tests.
  Done (Claude, a10-panel): editable card (type chip, title, author chips, type-aware fields,
  identifiers and abstract disclosures), certain/possible match banner with Open and Update
  (Update switches the primary to “Update in Key”), searchable collection tree + recents, tags,
  note, Save PDF switch (on by default when a PDF is found), Mod+Enter from anywhere, Saved /
  Updated / PDF-not-attached states with Open in Key and Cite. Tests: `panel-save.test.mjs` (7),
  `save.test.mjs`, `pdf-clip.test.mjs`, `save-model.test.mjs` pass.
- [x] 11 Support style/locale search and grouped citation options with Rust formatting. Test: narrow bridge cite/style input tests and exact formatting host-call tests.
- [x] 12 Build keyboard-searchable Cite results, multi-select, per-item options and Mod+Enter insertion. Test: panel Cite DOM tests including stale async search and insert errors.
  Done (Claude, a10-panel): editor strip (where it inserts, Overleaf command), search with
  keyboard listbox (↑↓, Enter toggles, Mod+Enter inserts), recently added when empty, results
  with title/authors/year/collection, citation group with per-item locator type + locator,
  prefix, suffix, omit author, Rust-formatted preview, pinned + full-catalogue style picker and
  locale chip, Copy, honest outcomes (inserted / copied fallback / Docs pending→confirmed).
  Insertion goes through `src/panel-protocol.js` (worker `keyUi: "page"` → content
  `{ keyPanel: op }`); a10-insert implements the content side. Tests: `panel-cite.test.mjs` (8),
  `panel-insert.test.mjs` (6), `panel-protocol.test.mjs` (3) pass.
- [x] 13 Replace the large in-page picker with a minimal gesture-safe trigger/button and saved-cursor messaging. Test: content IME/typing/undo/shortcut and cross-frame routing tests.
  Done (a10-insert): picker removed; a 24px quote button sits in the editor's corner (outside single-line fields), never takes focus or selection, hides while typing, and asks for the panel synchronously in its click. Passed: `test/extension-insert.test.mjs` (real extension in headless Chromium: button keeps focus in Tiptap, Lexical, Slate, CKEditor 5, Quill, Draft.js; IME composition of `@key/` through CDP opens nothing until committed and leaves the text intact; typing, undo and Mod+B unchanged; a typed trigger opens the panel once), `content-panel.test.mjs`, `panel-insert.test.mjs`. Shots reviewed: `trigger-hover-{light,dark}`, `notice-fallback-{light,dark}`.
- [x] 14 Verify Overleaf insertion, cite-key scan/reveal and bibliography upsert against real CM6. Test: real-CM6 headless transactions, undo, missing/read-only/concurrent .bib tests.
  Done (a10-insert) against an Overleaf replica (`test/editors/pages/overleaf.mjs`): real CM6 6.43 reached through `.cm-content` → `cmTile.root.view` (older `cmView.view` kept), Overleaf's file-tree DOM (`li[role=treeitem][aria-label][aria-selected]` › `.entity` › `button.item-name-button`), a swapped-state EditorView with load delay and a second unrelated CM6 view. Passed: `extension-insert.test.mjs` Overleaf test (cite at cursor as `input.paste`, one undo, .bib upserted as a minimal change through Rust's `/bibtex` merge and the .tex restored, scan of `\citep[p.~4]{…}` keys and the .bib's keys, reveal selects the command, bibliography-only upsert, read-only and missing .bib keep every text and copy BibTeX), `overleaf.test.mjs`, `document-api.test.mjs`. `UNSTABLE_editor:extensions` is not used: its payload shape could not be checked without Overleaf's (AGPL) source or a sign-in.
  SIGNED-IN CHECK (lead, user's Chrome, overleaf.com project with main.tex and references.bib):
  1. Open main.tex, click in a paragraph, press ⌘⇧K: the side panel opens on Cite. Insert one source: `\cite{key}` appears at the cursor; ⌘Z removes only it.
  2. With references.bib chosen in the panel: the editor briefly opens references.bib, adds the entry, returns to main.tex at the same cursor and scroll. Check the .bib diff in History shows only the new entry.
  3. Type `\citep{` in main.tex: the panel opens with the query; inserting replaces the typed command (closing brace kept once).
  4. Document view: lists every `\cite…` in main.tex in order; clicking one selects it in the editor. After step 2 the .bib keys are shown.
  5. Make references.bib read-only (or test on a view-only share): insertion keeps the citation, copies the BibTeX and says why.
  6. Check DevTools console for errors from Key; check that the quote button sits at the editor's bottom-right and does not cover Overleaf controls.
- [x] 15 Read Docs export HTML and paste linked citations/bibliographies through its real iframe structure. Test: Docs export/parser fixtures and headless MIME/selection/failure tests; record signed-in limits.
  Done (a10-insert) against a Docs replica (`test/editors/pages/docs.mjs`: canvas page, `iframe.docs-texteventtarget-iframe` with its contenteditable `role=textbox`, Docs-owned cursor/selection, paste handler, export with `google.com/url?q=` wrapping, class-styled spans, title and h-ids). Citations and reference lists are a synthetic `paste` (text/html + text/plain) on that textbox; the paste is then confirmed by re-reading `/document/d/<id>/export?format=html` (page fetch, worker fetch as fallback) and the panel gets `keyDocumentEvent: confirmed|unconfirmed`. Reference lists lead with an empty paragraph so the heading stays a heading. Passed: `extension-insert.test.mjs` Docs test (focused iframe target, linked HTML payload, confirmation event, list insert found by the next scan, guided replace, reveal guidance) in light and dark, `google-docs.test.mjs`, `document-api.test.mjs` (export parser: unwrapped D1 links, merged runs, list detection; worker fetch limited to the sender's own export). Shots reviewed: `docs-trigger-{light,dark}`, `docs-pasted-{light,dark}`. Docs cannot be scripted to move its cursor, so reveal answers with a ⌘F hint and the citation text.
  SIGNED-IN CHECK (lead, user's Chrome, a Google Doc you own):
  1. Click in a paragraph, press ⌘⇧K (or the quote button at the page's bottom-right), insert one source: a blue linked citation appears at the cursor within a second; the panel then shows it confirmed. ⌘Z removes it in one step.
  2. Hover the link: its target is the Key citation page (`…/r/…?k=…&w=…&m=…`).
  3. Document view lists the citation (and older ones) in order. If the list is empty, open DevTools › Network and check `export?format=html`: note its status and whether it redirected to another host.
  4. Put the cursor on an empty line at the end, Insert bibliography: a "References" heading (Heading 2) with one paragraph per entry. If the heading merged into the previous line, report it.
  5. Replace: choose Replace, select the old list from its heading to its last entry, choose Replace selection: the new list replaces it.
  6. Typing, ⌘B and ⌘Z in Docs behave normally with the extension on; inline triggers are not expected in Docs (canvas).
- [x] 16 Add opt-in Docs OAuth/API bibliography refresh and guided replacement without OAuth. Test: OAuth state/token scope and mocked Docs API range/refresh/failure tests.
  Done (a10-insert): `src/docs-oauth.js` (worker): off unless the user enters an OAuth client ID in options (shown with this extension's redirect URI); `launchWebAuthFlow`, scope `documents` only, state checked, token kept in session storage and dropped on 401 (one re-authorization), writes carry `requiredRevisionId`. It replaces the last reference-list heading's entries in place and refreshes linked citations (runs linking to the old address get new text and link). Without OAuth: insert at the cursor works; Replace is guided (select the old list, then Replace selection pastes over Docs' own selection); citation refresh says it needs the API. Passed: `document-api.test.mjs` (auth URL, redirect state/scope/host checks, range and request maths incl. body end, 401 retry, revision conflict, refresh run grouping, not-configured answer), `panel-insert.test.mjs`. Manifest gains `identity`.
  SIGNED-IN CHECK: create a Google Cloud OAuth "Web application" client with the redirect URI shown in options and the Docs API enabled, enter its ID, then in a Doc with a Key reference list choose Replace: Google's consent window opens once; the list is replaced in place with links on "↗"; Refresh after a style change rewrites the linked citations.
- [x] 17 Preserve native undo in text fields/contenteditable and integrate available rich-editor transactions. Test: headless text field, ProseMirror/Tiptap, Lexical, Slate, Quill, CKEditor and Draft adapter checks.
  Done (a10-insert): real libraries installed test-only in `test/editors` (lexical 0.53, slate 0.147 + slate-react + slate-history, quill 2.0.3, ckeditor5 49.1 with licenseKey 'GPL', draft-js 0.11.7 on React 18, Tiptap 3 and ProseMirror from the workspace). API paths: Tiptap/ProseMirror transaction with a link mark and `closeHistory`, CKEditor 5 `model.change` with `linkHref`. Editor-handled input elsewhere: paste with text/html, then `beforeinput` insertFromPaste (Slate in Chrome), then `execCommand` for plain contenteditable only; every insertion is verified against the editor's text. Passed: `real-editors.test.mjs` (each editor: insert at the saved range, link where the editor supports links, one undo restores the text exactly; triggers in Tiptap, Lexical, Quill; reference lists in Tiptap, Lexical, CKEditor 5, Quill; stale/read-only refusals; page shortcuts after insertion; scan/reveal/refresh) and `extension-insert.test.mjs` through the real worker.
- [x] 18 Integrate CM5/CM6/Monaco/Ace APIs and honest Notion/Word/Gmail detection with clipboard fallback. Test: adapter capability, stale-selection, refused-edit and clipboard failure tests.
  Done (a10-insert): CM6 transaction (`input.paste`), CM5 `replaceRange` between `changeGeneration(true)` calls, Monaco `executeEdits` between undo stops (needs the page's `monaco` global; without it Key refuses and copies), Ace `session.replace` in its own undo group. Notion, Word for the web and Gmail are detected by host and named in notices; they use the editor-handled input path and are only reported as inserted when their text shows the citation. Refusals copy the citation (or show it with Copy when the clipboard is blocked) and say why. Passed: `real-editors.test.mjs` (CM6, CM5, Monaco, Ace round trips with one undo; stale CM6 cursor refused without change; Monaco without a global refused), `extension-insert.test.mjs` (code editors through the worker, refused Monaco copies with a notice), `document-api.test.mjs` (Notion/Word/Gmail/Quill/plain detection, unsupported elements refused). Notion, Word for the web and Gmail are not testable here: signed-in checks are to insert once in each and confirm the text appears, else that the copy notice appears.
- [x] 19 Build Document citation groups in order, missing-item resolution, reveal and per-document settings. Test: document model/parser and panel Document interaction tests.
  Done (Claude, a10-panel): `panel-document.js` scans through the contract, resolves every item
  via the new bridge `/document` (Rust `store_citation_key_sources` for cite keys, `store_sources`,
  `store_cite_render`), lists citations in order with each part's source or “Not in your
  library — Add” (opens Cite with the key), reveals on click, and keeps per-document style,
  locale, \cite command and .bib file (`keyUi: documentSettings`, bounded, by page URL).
  Tests: `panel-document.test.mjs` (9), bridge `document.test.ts` (3), `cargo test -p key-store
  --lib citation_keys` (4) pass; `cargo check` of key-desktop-host.
- [x] 20 Refresh document citations and show bibliography change counts through typed requests. Test: style-change/update/bibliography ordering and partial-failure tests.
  Done (Claude, a10-panel): bridge counts changed citations and bibliography differences;
  panel shows Insert bibliography / Update bibliography (N changes) / Up to date, Refresh N
  citations (changed ones only), Overleaf “Add N entries” to the .bib, partial refresh
  (“Updated X of Y”) and refused writes (“The document was not changed”), and the guided
  Docs replace (needsSelection → select the old list → Replace selection). Tests: as item 19.
- [x] 21 Run the real extension against every corpus fixture and verify the Save panel's output. Test: `test/corpus-headless.mjs` with routed fixtures and actual Rust extraction responses.
  Done (Claude, a10-panel): `test/corpus-headless.mjs` builds Rust previews of all 59 fixtures
  (`cargo run -p key-store --example web_meta_previews`), loads the real built extension in
  new-headless Chrome for Testing, serves each fixture at its real URL (no network), lets
  capture.js read it, answers `/preview` with Rust's preview and checks the Save panel's title,
  type, authors, container, date, DOI, button and font size, or the check/paywall state. All 59
  pass; `--shots` writes `/tmp/key-a10-panel/corpus/<name>.png` (sampled and reviewed).
  Follow-up (Claude, a10-panel, after merging a10-insert/a10-icons): extraction fixed in Rust
  with corpus checks: dates are ISO dates at their own precision (time of day kept as
  `publishedAt` for news, posts and media and shown beside the date); byline names go through
  one parser (`web_meta/names.rs`: “Family, Given” = “Given Family”, particles, groups whole);
  COinS count only when a page has exactly one that matches it, so Wikipedia's cited sources no
  longer leak (Purdue OWL); wikipedia.org/wiki pages are encyclopedia entries in Wikipedia; video
  and image pages keep og:image as a thumbnail. The Save card shows each type's own fields (CSL
  set within Key's columns, edition/series/place/institution/genre/url now editable) with “Add
  field”, video thumbnails and durations, and long bylines as six chips plus “+N more”. Tests:
  `cargo test -p key-store --lib` (337; the 50 000-row tree timing test fails only under load and
  passes alone), `panel-save.test.mjs` (10), `corpus-headless.mjs` (59/59), full extension suite
  (129 pass, 27 real-editor tests skip without `test/editors` installed), bridge vitest (55).
  Not storable in Key's source columns, so not shown: news section, software/dataset version,
  chapter editors.
- [x] 22 Complete light/dark 360/480 specimen matrix for all final panel states and inspect each image. Test: `test/panel-specimen.mjs` manifest, overflow/focus checks and recorded visual inspection.
  Done (Claude, a10-panel): 39 states × light/dark × 360/480 = 156 shots in
  `/tmp/key-a10-panel/*.png` (manifest `/tmp/key-a10-panel/manifest.json`, status captured, no
  overflow). Shell: connecting, unpaired, offline, error, restricted. Save: loading, ready,
  collections open, details open, duplicate, possible match, news, video, error, bot check,
  paywall, saved, updated, PDF not attached. Cite: loading, results, selected, style picker,
  inserted, Docs confirming, copied fallback, error, no editor, Overleaf, empty. Document:
  loading, Docs, Overleaf, settings, insert bibliography, partial refresh, guided replace, empty,
  no editor. Every state reviewed by Claude as 4-up contact sheets (`sheet-*.png`,
  `review-*.png`) and fixed until clean.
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

- [x] 28 Full text for academic sources (user request 2026-11-30): a "Capture full text"
  switch (replaces Save PDF), the details saved first, the PDF through a background tab in the
  "Key" group, else the page (article or whole page, Rust), its kind and origin recorded, two
  progress lines, jobs that outlive the panel, "Attach full text" on existing sources.
  Typed actions `library.web.attachFullText` (org.key.web) with host `store_full_text_capture`.
  Tests: `cargo test -p key-store --lib` (web_import, save, full_text), host
  `browser_full_text_capture_and_video_transcripts_attach_through_typed_actions`, bridge vitest
  (sources, extension-api), `fulltext-worker.test.mjs` (5), `capture-lines.test.mjs` (9),
  `capture-headless.mjs` (real extension: PDF, page fallback, transcript).
  Uncertain: in headless Chromium a PDF address that answers with a sign-in page ended with
  reason `no-pdf` rather than `sign-in` (the page is saved instead either way).
- [x] 29 Video transcripts (user request 2026-11-30): "Save transcript", the `readCaptions`
  page capability, YouTube/Vimeo/TED/`<track>` readers, Rust parsers for WebVTT, SRT, YouTube
  json3/srv3/XML, TED and segments, `library.media.attachTranscript` (org.key.media).
  Tests: `captions` (10, incl. the committed real excerpts), `media::tests`, `captions-page.test.mjs`
  (9, on recaptured YouTube manual/auto/none, Vimeo and TED pages), `capture-headless.mjs`.
  Corpus: `test/corpus/capture-captions.mjs` → `target/page-corpus/captions`, trimmed with `--trim`.
  Uncertain: headless YouTube answers timed text empty (it asks for a token only its player has)
  and shows no transcript button on the auto-captioned video; signed-in, the player's own caption
  request or the transcript panel should serve. Needs a check in the user's Chrome.
- [x] 30 Reading list: Library | Reading list on the Save card, per-site, default in options;
  `library.reading.set` after saving. Tests: `sources.test.ts`, `capture-lines.test.mjs`.
- [x] 31 Floating button with kinds, allow/block lists, hide per site or for a day, drag, fold;
  `pill-detect.js`, `pill.js`, worker decisions. Tests: `pill.test.mjs` (7), `settings.test.mjs`,
  `pill-headless.mjs` (real extension on saved pages: article, YouTube shown; news, Docs, Overleaf not).
  Not done: mirroring these settings in Key's Library access settings.
- [x] 32 Panel: Chrome's own header only (footer with connection and settings), sticky view
  switcher, view heads and action bar; Cite with `library.find`, chosen-source chips (reorder,
  options, Backspace, Clear, count on Insert), clear selection after a confirmed insert.
  Tests: `panel-cite.test.mjs` (13), `panel.test.mjs`; specimens `cite-chips`, `cite-scrolled`,
  `save-scrolled`, `document-scrolled`.
- [x] 33 Options page rebuilt as a settings page (720px column, grouped rows, switches,
  segmented controls, site-list chips). Shots: `test/options-specimen.mjs`.
- [x] 34 Overleaf against the real tree (lead's live findings): names from aria-label, no
  duplicates, open by name; wait for the shared view to take the .bib and check the store before
  writing. Tests: `overleaf.test.mjs` (8), `extension-insert.test.mjs`, `real-editors.test.mjs`.

## Progress

2026-11-30 (a10-insert, items 13–18): insertion rebuilt on real editors. Real-library
headless suites pass (`real-editors.test.mjs` 21 tests, `extension-insert.test.mjs` 6
tests with the built extension). Without OAuth, Google Docs supports: linked citation and
reference-list insertion at the cursor, reading citations and the list from the export,
confirmation through the export, and guided Replace. In-place list updates and citation
refresh need the opt-in Docs API. Content side of the panel contract: `src/document-api.js`.

2026-11-30: Initial investigation found a clean seeded worktree, 119 GB free,
existing A4 adapters/bridge/extractor and the full local corpus. Plan replaces the
placeholder; no runtime behavior changed yet. No test has been claimed from a
previous stream's record. Prior-art/API reading began with Chrome sidePanel,
Obsidian Web Clipper, text-field-edit, Harper and html-metadata upstream pages.

2026-11-30 (a10-icons): items 23 and 25–27 done; see their notes. The icon specimens are
outside `specimen-shots.mjs` (own script, own /tmp directory) so B1's specimen manifest is
untouched.
