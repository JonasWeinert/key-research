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

(Item 0 writes this: what exists, what to build, the design, dependencies with licences,
the headless test approach, and "Deviations".)

## Checklist

- [ ] 0 Investigate, write the Plan above and replace this item with 15 to 30 concrete items
  below, each naming its test, then tick this line and go straight on to item 1.

## Progress
