# key-office-host protocol

The host is a native binary (`plugins/org.key.office/crates/key-office`, bin `key-office-host`) that Key's Electron main
process starts with stdio pipes, exactly like `key-desktop-host`
(`apps/key-office/apps/key/src/main/rust-bridge.ts`, `plugins/org.key.office/main/office-host.ts`). It runs every office
document in one process: the DOCX back-end (`plugins/org.key.office/crates/key-office/docx`, WordCraft) and the PPTX
back-end (`plugins/org.key.office/crates/key-office/pptx`, DeckCraft) behind one router and one renderer
(`plugins/org.key.office/crates/key-office/kit`). This file is the DOCX protocol; PPTX answers the same envelope and the
same commands where the two have the same thing (documents, autosave, recovery, `cmd.*`,
`input.*`, `pointer.*`, `render.*`, `cite.*`), plus slides (`slides.list`, `doc.slideOf`,
`masters.list`, `layout.thumb`; slides are pages, tiles cached by slide id), defined in
[`plugins/org.key.office/ui/pptx-ui/src/engine/protocol.ts`](../../plugins/org.key.office/ui/pptx-ui/src/engine/protocol.ts)
and described in `plugins/org.key.office/crates/key-office/pptx/src/lib.rs`.

Routing: a request with `doc` goes to the engine that owns that document (ids are unique across
engines); one without goes by its `path`, `name` or `fileName` extension, or by `format`, and
otherwise to DOCX. `host.engines` answers `[{kind, extensions}]`.

Office actions (`actions.list {kind?}`, `actions.run {action, doc?, params?}`) are a layer above
the engines that the router answers through its extension: typed, schema'd document actions
composed from the commands below, also run headless by `key-office-host actions` and
`key-office-host run <action> [file] --json '{…}'` ([actions.md](actions.md)). Patches from an
action's inner calls reach the app as `doc.patch` events before its answer.

## Framing

Each frame: `u32` little-endian length of a JSON header, the header, then `binaryLength` bytes.

- Request header: `{ "id": n, "command": "doc.open", "args": {…}, "headers": {…}, "binaryLength": n }`
- Response header: `{ "id": n, "ok": true, "result": …, "binaryLength": n }` or
  `{ "id": n, "ok": false, "error": "message", "binaryLength": 0 }`
- Events: `id: 0`, `result: HostEvent`.
- Control frames are at most 1 MiB; larger JSON results set `"json": true` and travel as the binary body.

Requests for one document are handled in order; tile renders may run on worker threads and answer
out of order (match by `id`). So do a deck's `show.frame` and `show.previewFrame`: the PPTX command
thread takes what the frame needs (the deck, the show's state) and a render worker draws it
(`render::Job::Task`, priority `caret`, not cached), so the next click or edit doesn't wait for it. A newer `render.tile` for the same `(doc, page, scale, tx, ty)`
supersedes a waiting one, and a newer `render.thumb` for the same `(doc, page)` (any size)
supersedes a waiting thumbnail; the older request answers "Superseded".

The DOCX back-end opens files off its command thread: `doc.open`/`doc.openBytes` read, parse
and lay out the file on an opener thread of their own, and the command thread only adds the
ready document, so requests for documents already open (typing) are answered meanwhile. An
open may therefore answer after requests sent later; the new document's id exists only once it
has answered. Opens still under way when the host closes are answered before it ends.

Render scheduling follows Key's PDF pipeline: `render.tile`/`render.thumb` take `prio`
(`caret`, `visible`, `prefetch`, `background`; thumbnails default to background); workers take
the best waiting job and documents take turns within a priority. One worker is kept for
`caret` and `visible` work, so prefetch and thumbnails never hold every worker; a worker
drawing `background` work runs at macOS's utility QoS while it does. A job already running
is never interrupted. `render.cancel {doc, tiles?, thumbs?}` answers the waiting jobs named
"Cancelled" and returns `{cancelled: n}`: `tiles: [{page, scale, tx, ty}]` names tiles,
`thumbs: [page, …]` thumbnails of those pages (`thumbs: true`: every waiting thumbnail of the
document); with neither, every waiting job of the document goes, thumbnails included.
`render.release {doc}` also drops its cached tiles (a tab put away). Both, and `render.stats`,
are answered at once on the reader thread. The tile cache is one byte budget for all documents
of every engine (64 MiB, `KEY_OFFICE_TILE_CACHE_MB` or `KEY_DOCX_TILE_CACHE_MB`), least recently used out first, trimmed to 16 MiB once
rendering has been idle for 20 s.

## Commands

The commands, their arguments and results are defined in
[`plugins/org.key.office/ui/docx-ui/src/engine/protocol.ts`](../../plugins/org.key.office/ui/docx-ui/src/engine/protocol.ts);
the host's serde types mirror it. `--dev-ws <port>` (debug builds) serves the same frames over a
WebSocket for the UI's dev harness, one binary WebSocket message per frame.

## Host conventions (plugins/org.key.office/crates/key-office/docx)

- **Run**: `cargo build --manifest-path plugins/org.key.office/crates/key-office/Cargo.toml -p key-office-host`; stdio by default, `key-office-host --dev-ws <port>`
  (default 8790) for the dev harness — each WebSocket connection gets its own documents.
- **Extraction** (Key's search index): `key-office-host --extract <path>` opens the file headless
  (no layout, no renderers, at a lowered priority), prints one JSON line and exits 0; a failure
  prints the message on stderr and exits 1 (`PASSWORD_REQUIRED:` for an encrypted file).
  `{"version":1,"title":…,"sections":[{"anchor":"","heading":"","level":0,"paragraphs":[…]},
  {"anchor":"heading:introduction","heading":"Introduction","level":1,"paragraphs":[…]}],
  "bookmarks":[{"name":"Fig1","anchor":"heading:results"}]}`. Sections start at body paragraphs
  with an outline level (not TOC styles, not empty; `level` 1 = Heading 1); text before the first
  heading is the leading section with anchor `""` (left out when empty). Paragraphs are body
  paragraphs in reading order, table cells included (text boxes not), fields as their results,
  tracked deletions left out, trimmed, empty ones skipped; headings aren't repeated in them.
  Bookmarks: user ones (not `_…`) in the body, with the section they start in. Title: the core
  title, else the first heading, else the file's stem.
- **Anchors**: `heading:<slug>` — Unicode lower case, letters and digits kept, every other run of
  characters one `-`, trimmed, at most 64 characters, `section` when empty; repeats in document
  order get `-2`, `-3`, … (`src/extract.rs`). `query.outline` entries carry the same `anchor`, so
  a link from the index maps to `target.pos` (`caret.set`).
- **Autosave** (`doc.autosave {doc, path?, expect?: {mtime, size}}`): Key's saves never wait on
  the write. The command thread stamps the save (as `file.save` does), takes the copy and answers
  nothing; the autosave writer thread encodes it, puts Word's sources part back, checks the file
  is still as `expect` says (whole milliseconds, size) and writes it atomically, then answers the
  request: `{saved: true, path, revision, mtime, size}`. Not dirty and already saved at `path` →
  `{saved: false}` at once. Errors: `CHANGED_ON_DISK:` (another app wrote it), `MISSING_ON_DISK:`,
  `AUTOSAVE_UNSUPPORTED:` (formats other than docx/docm/dotx/dotm/odt/rtf: use `doc.save`), and
  no path. Writes are in request order. A failed write leaves the document dirty.
  `doc.markSaved {doc, revision, path?}` → `{patch}`: clean when the session's revision is still
  `revision` (its recovery copy goes at the next tick); `path` becomes the document's file (the
  first autosave of an untitled document).
- **System spelling** (macOS, `src/spell.rs`, `crates/key-macspell`): languages craft-proof has
  no dictionary for (German, Italian, Czech…) are spelled by NSSpellChecker. Layout never waits:
  unknown words go to the `key-docx-spelling` worker (64 words of one language per call to the
  spell server, answers kept); on the idle tick, once it has caught up (or every 2 s while it
  works, backing off to 20× the last refresh's cost), the paragraphs whose answers are in get
  their marks in their cached layouts and incremental layout places just them again; their
  pages go out as `doc.patch` events (with the new `proofingIssues`). Words the spell server
  timed out on (a call that found nothing after ≥ 400 ms) are asked again, up to 3 times. `review.issues`/`review.spelling`/`review.suggestions`
  wait for answers; suggestions are the checker's guesses. `KEY_DOCX_SYSTEM_SPELLING=0` turns it
  off.
- **Shared proofing** (both back-ends, the kit's `proof::command`): `proof.languages {doc,
  also?: [tag]}` → `{languages: [{tag, check: "dictionary"|"system"|"none"}]}` (the Language
  dialog's list), `proof.dictionary {doc, add?: [word], remove?: [word]}` → `{words, file}` (Key's
  user dictionary). `KEY_OFFICE_USER_DICTIONARY` names the file: read at start, written by Add to
  Dictionary in any document or deck (`review.addToDictionary`, `proof.learn`). Ignore All in
  either reaches both; documents re-mark on the idle tick when a deck changes the dictionaries.
  See [proofing.md](proofing.md). Also `proof.ignoreAll {word}`, `proof.ignored` → `{words}`,
  `proof.replacements` → `{entries: [{from, to}]}` (macOS's text replacements), and `check` may
  be `"browser"`.
- **Key's spelling engine** (answered at once on the router's reader thread, docs/spelling.md):
  `proof.configure {engine?: "browser"|"system"|"builtin", grammar?, checkAsYouType?}` (also
  `KEY_OFFICE_SPELLING`, `KEY_OFFICE_GRAMMAR`, `KEY_OFFICE_CHECK_SPELLING` at start; nothing
  set: builtin, the host as before); with the browser's engine a `proof.wanted` event says words
  wait, `proof.wanted {max?}` → `{words}` hands them out (first asked first) and
  `proof.verdicts {words: [{word, misspelled, suggestions?}], reset?}` answers them. Events
  `proof.dictionaryChanged {added?, removed?}` and `proof.ignored {word}` tell the app.
- **Recovery**: with `KEY_DOCX_RECOVERY_DIR` set, every document keeps the engine's crash
  recovery copy there (`crates/engine/src/recovery`: a dirty document is copied at most every
  10 s on a worker; ticked after each request for it and when idle). `doc.close` deletes its copy;
  the host's shutdown (stdin closed) settles copies (saved documents' go, unsaved ones stay).
  `doc.recoverable {}` → `[{id, name, savedAt, path?}]`, copies no running document holds (an
  earlier run's); `doc.openRecovered {id}` → the `doc.open` answer plus `recovered`, a new dirty
  document whose file is the original `path` when the copy has one; `doc.discardRecovered {id}`.
  Event `doc.recovery {doc, id}` says which record a document's copy is kept in when that
  changes (its first copy; `null` once it is saved or closed), so a host app that restarts the
  host reopens that document's own copy (`doc.openRecovered`); the UI opens one with
  `open: {recovered: id}`. Closing stdin is the clean shutdown: autosaves under way are
  written, then copies are settled, then the process exits 0 (never kill it while it writes).
  `KEY_DOCX_TRACE=1` prints per-command and per-patch timings on stderr.
- **Language packs**: `KEY_DOCX_LANGUAGE_PACKS` names a folder of craft-proof Language packs
  (`<locale>/pack.toml`, `spelling.aff`/`.dic`, `hyphenation.pat`, `LICENCES/`), read for
  spelling, suggestions and hyphenation of those languages; Key ships its bundled packs there.
  The embedded Language data (English, de/pl/pt/it patterns) needs the host built with
  `CRAFT_I18N_DIR`.
- **Names** (`doc.nameHint {doc}` → `{name}`): what a new document would be called, its title
  property else its first line (≤ 60 characters, cut at a word; `null` with neither). Key names
  an untitled document's file after it, and renames that file while the user hasn't named it.
- **Errors**: `ok: false` with a message. Opening an encrypted file without (or with a wrong)
  password fails with a message starting `PASSWORD_REQUIRED:` (or `PASSWORD_WRONG:`).
- **Events**: `{id: 0, ok: true, event: <name>, result: HostEvent}`. `doc.patch` is sent when the
  host catches up while idle (word counts of long documents).
- **Tiles**: `tx`/`ty` are tile indices; tiles at the page's right and bottom edges are clipped
  (`w`/`h` smaller than `size`). A waiting tile request for the same place and scale answers
  "Superseded". `changedRects` (with `changedPages` as a list) says which areas of the changed
  pages differ; other tiles are still good.
- **Command states**: `enabled`/`reason` from each spec's `enabled` through
  `Session::why_disabled` (Restrict Editing included). `checked`/`value` are derived as the egui
  ribbon does (`format::state`, the paragraph at the selection, view, settings): see
  `plugins/org.key.office/crates/key-office/docx/src/states.rs` for the list.
- **UI requests**: engine `{open: X, …}` arrives as `{kind: "dialog", id: X, …}`; other requests
  as `{kind: <their first key>, …}`. Pointer calls may add `{kind: "openUrl", url}` (Ctrl/⌘+click
  on a web link) and `{kind: "citation", href}` (on a Key citation).
- **New documents from commands**: each host document is one engine document. A command that
  opens another one (Mailings › Envelopes / Labels › New Document, Finish & Merge, Compare /
  Combine into a new document, `file.new`/`file.open` run as commands) through `cmd.run`,
  `cmd.runSteps` (each step) or `input.key` gets it split off into a host document of its own
  (dirty, no file, recovery on), and the caller's document is active again with its undo. The
  patch carries `{kind: "openDocument", doc, title}` for each; the UI shows it in a new tab with
  `doc.attach {doc}` (answers as `doc.open` does) and closes it with `doc.close` as usual.
- **Format extras** (`format.extra`): contexts (contextual tabs), stats `{words}`, page, story,
  trackChanges, formatPainter, styleName, fontShownAs, composition (IME preedit with its font size
  and baseline).
- **View extras** (`view.extra`): fit, singleColumn, multiPage, readMode, focusMode, fullScreen,
  hideWhiteSpace, fieldCodes, showMarkup, darkMode, tableGridlines, panes.
- **Host commands through `cmd.run`**: `view.shownZoom {value: percent}` sets the shown zoom
  keeping the fit mode. `picture.cropMode {value?}` turns crop mode on for the selected unturned
  picture (an error says why not) or off; `ui.crop`/`picture.cropMode` states say whether it is
  on. `find.highlight {value?}` highlights every match of the current search (the engine's
  Reading Highlight flag; the Navigation pane turns it on while its box has a search).
  `cmd.runSteps` runs several commands as one undo step.
- **Handles** (`selection.handles`): besides an object's frame (`picture`, `shape`, …), the
  caret's table sends `tableMove` (where the table starts) and `tableResize` (where it ends), each
  the handle's own square; `pointer.move` without buttons answers `handles` for a table under the
  pointer. While a table handle or border is dragged, `tableOutline` (where the table goes) or
  `guideV`/`guideH` (where the border goes) follow the pointer. In crop mode the picture's frame
  is `crop` (8 crop marks; its sides and corners drag), its whole source `cropSource` and the
  cropped-away parts `cropShade`; a drop is one `picture.crop`; Enter or Esc (`input.key`), a press
  off the picture or Crop again leave crop mode.
- **Hovers** (`pointer.move` without buttons, `hover`): `link`; `citation` (Key's, by `href`, or
  another manager's field, by `citationId` from `cite.list`); `footnote` (a note reference:
  `note`, `text` the note's text); `revision` (`action` Inserted/Deleted/Formatted/Moved/Moved
  from, `author`, `date`, `text` the changed run); `comment` (`commentId`, `author`, `date`,
  `text` the comment); `field` (`field` its name, `text` its code). The whole-document parts
  (citations, comment ranges) are found once per revision (`hover.rs`).
- **Find** (`patch.find`): with highlighting on, `{rects, match, current, count}` (≤ 5000 matches
  of the body, `match[i]` the match of rect `i`, `current` the selected match) whenever it
  changes; `null` when it goes off.
- **Formatting state**: `format.underline` is the style's name (`single`, `double`, `thick`,
  `dotted`, `dash`, `dotDash`, `dotDotDash`, `wave`, `doubleWave`, `words`, `none`; null when
  mixed), `doubleStrike` is reported, and the caret carries `slant` (0.2 rad) in italic text.
- **Requests the host answers**: Load System Installed Fonts rescans the font folders, lays out
  again and sends a `message`; View › New Window is disabled with a reason, and run anyway sends
  a `message` (Key shows a document in one tab).
- **Anchors** (`src/anchors.rs`, for the office actions): `cmd.run anchor.select {anchor, part?}`
  selects a place by name — `heading:<slug>` (its section, down to the next heading of its level
  or higher), `bookmark:<name>` (its text, inside its marks), `document`, `start`, `end`,
  `bibliography` — `part` `start` / `end` (a caret), `content`, `heading` or `all`, and answers
  `{kind, empty, text}`; `query {name: "anchor.resolve", params: {anchor}}` describes one without
  selecting; `query {name: "text.search", params: {text, matchCase?, wholeWord?, regex?, limit?}}`
  finds in the body with each match's context and page, leaving the selection and the Find pane's
  search as they were. `query.text {doc}` is `--extract`'s JSON for the open document (as PPTX's).
- **Queries**: `query {name: "names"}` lists them: host names (`para.state`, `char.state`,
  `styles.get`, `bookmarks.list`, `page.setup`, `fields.list`, `session.props`, `doc.props`,
  `doc.settings`, `view`, `selection`, `ruler`, `protection.state`, `selection.altText`,
  `find.results`, `references.field`, `references.captionLabels`, `math.symbols`, `tableStyles`,
  `ribbonLayout`, `smartArt.selected`) and every pure engine command, run read-only
  (selection, view and UI requests put back).
- **Citations**: Key citations are links to `key://source/<id>?cite=<items>`; the bibliography is
  the paragraphs between bookmark `_Key_Bibliography`'s ends (style "Bibliography"); citation
  data lives in the custom XML part `customXml/keyCitations.xml` (namespace
  `urn:key:citations:1`). `cite.convert` leaves a citation it would give no text (an EndNote field without a result, with no `text` passed) as it is and lists its id in `skipped`. Mendeley Cite citations are content controls tagged `MENDELEY_CITATION_v3_…`, Zotero's bookmarks-mode ones bookmarks `ZOTERO_BREF_…` with their code in document properties (dropped on convert or remove), and a Citavi placeholder's content control goes with its field. EndNote's citation data in `w:fldData` moves into its field code as a Word file opens (the engine's reader doesn't keep `w:fldData`). Content control tags longer than the engine's reader keeps (craft-docx: 1024 characters; Mendeley Cite's tags hold the citation's works as base64 JSON, often several kilobytes) become placeholders (`<prefix>KEYTAG<n>`) as the file opens, the tags themselves held in the document's passthrough store (`key:controlTags`, never written as a part); citations are listed from the whole tag and every save (`doc.save`, `doc.autosave`, the engine's Save, `doc.export`) puts the tags back byte for byte (`package.rs`). Word's sources part (`b:Sources`) is kept as the file opens and written back byte for byte on `doc.save`/`doc.export` when neither the sources nor the citation style changed; otherwise the engine's new part gets the sources' GUIDs, `RefOrder` and `LCID`, the style attributes (same style only) and the data store's `itemID` back. Its content type is `application/xml` either way (the engine's writer regenerates it without those). Citation text leaves out tracked deletions. Citavi 5's `ADDIN CITAVI.PLACEHOLDER <uuid> <base64 XML>` is kind `citavi`. Kind `other` with `manager`: Papers (`ADDIN PAPERS2_CITATIONS <citation>…`, works with DOI, authors, journal, year), Paperpile (`ADDIN paperpile_citation <clusterId>…<metadata>…`, works by id with locator), RefWorks (`ADDIN RW.CITE{{…}}`, named only), and any `ADDIN <NAME>_CITATION[S]` or `ADDIN` field with CSL citation JSON (CSL-JSON read). Formats are from real documents (`plugins/org.key.office/crates/key-office/docx/src/managers.rs`); Sciwheel/F1000, ReadCube and JabRef forms could not be confirmed and aren't recognised by name. Embedded works carry DOI/PMID/ISBN/ISSN where the payload has them (EndNote `electronic-resource-num`, `isbn`, PubMed `accession-num`, DOI links; Citavi `Doi`/`Isbn`/`PubMedId`; Word `b:DOI`). Citation edits made by the host are one undo step each (`mergeUndo`
  joins the previous one); they don't record tracked changes. A citation is one unit: arrow keys
  step over it (Shift extends over it whole), Backspace/Delete next to it select it and the next
  press removes it, and typed text never lands inside it (the caret moves after it first). The
  same holds for a selection: typing, pasting, an input method's text, Enter or Tab with a
  selection within a citation go after it, one reaching into a citation from outside takes it in
  whole, and Backspace/Delete with a part of it selected select it whole. Text put inside a
  citation's link would split it into two citations of the same works, each formatted in full at
  the next render. Decks (PPTX) follow the same rule for typing, pasting, Enter and Tab. A
  citation keeps its id when `cite.apply` changes its address.
- **Round-trip mode** (`src/roundtrip.rs`): a Word file without Key's citation data (or whose
  data says it was saved for a manager, `format`) whose citations are Zotero's (fields or
  bookmarks), Mendeley's (Desktop fields, Mendeley Cite controls), Word's (`CITATION` + `b:Sources`)
  or EndNote's opens with them as Key citations: each one's field, control or bookmark is copied
  whole and kept by number, the Key link in its place ends in `#keyrt-<n>` (kept when `cite.apply`
  gives it a new address), and its works are `doc:` works (office-kit's `docIdFor`) in Key's data,
  with the document's style (Zotero's `ZOTERO_PREF_*`, Mendeley's style property, Word's
  `StyleName`; mapped to Key's styles) and locale. The manager's bibliography field becomes Key's
  block. Every save (`doc.save`, `doc.autosave`, the engine's Save, `doc.export` of a Word format)
  writes the citations back: unchanged ones (same works, locators, prefixes, suffixes and style) as
  their original, byte for byte; edited ones as their original with the manager's code and text
  rewritten (its other works keep their records: Zotero's `uris`, EndNote's `RecNum`, Word's tags);
  new ones in the document's main format (Zotero: a field, or a bookmark in bookmarks mode, works
  as embedded `itemData`; Mendeley: a Desktop field, or a Cite control in a Cite document; Word: a `CITATION` field and a new source; EndNote: `EN.CITE` without a record
  number). The bibliography goes back in the manager's field (the original when its text is the
  same), a new style into the manager's preferences, and Key's data part stays out unless Key
  citations of Key's own remain (then with `format`). Citavi, Papers, Paperpile and other managers
  ("weak") stay as they are; new citations stay Key's. `cite.getData` adds `roundTrip` (`format`,
  `manager`, `support` full/partial/weak, `converted`, `kept`, `notice`, `docStyle`, `styleId`);
  `cite.setData` drops it; `cite.list` gives Key citations `origin`; `cite.useKeyFormat` turns the
  mode off; `doc.open {roundTrip: false}` keeps the citations as they are. `doc.export {citations:
  zotero|word|plain|key}` (or `params.citations`) writes a Word copy's citations for that manager
  or as plain text. Test: `--test citations_roundtrip` (and `-- --ignored` with
  `KEY_DOCX_CITE_CORPUS` for real files). Its
  `untouched_citations_keep_the_original_files_codes_and_data` compares a saved file with the
  original itself: every story part's field codes, `w:fldData`, control tags and bookmarks, the
  custom properties and the custom XML (Word's `b:Sources`) byte for byte.
- **Decks (PPTX) and other managers:** no citation manager writes structured citations into
  PowerPoint files, so a deck has no round-trip mode. Zotero has no PowerPoint plugin (Quick Copy
  pastes formatted text); Mendeley Cite and Mendeley Desktop's plugin are Word-only; EndNote's
  PowerPoint tool (Windows) inserts formatted citations and references as static, unlinked text;
  Word's `CITATION` fields and sources don't exist in PowerPoint; Citavi's and Paperpile's add-ins
  are for Word and Google Docs; Papers' Magic Citations type formatted text. Their citations are
  the deck's text and stay as they are; Key's own stay Key's. `doc.export {citations: plain}`
  writes a copy whose Key citations are text (link and `KEY_*` citation tags dropped, other links
  and tags kept); `zotero` and `word` are refused for decks. Test: pptx `--test citations`
  (`a_plain_export_keeps_citation_text_and_drops_keys_links_and_tags`).
- **Citation corpus test**: `cargo test --manifest-path plugins/org.key.office/crates/key-office/Cargo.toml -p key-office-docx --test citations_corpus` opens, lists,
  renders, cites, converts, saves and reopens the synthetic documents in
  `plugins/org.key.office/crates/key-office/docx/tests/fixtures/citations/` (Zotero in-text, notes and bookmarks modes, Mendeley
  Desktop and Cite, EndNote inline and `w:fldData`, Citavi, Word, Key, citations in tables, notes,
  headers, text boxes and tracked changes, all in one), then checks the saved package kept foreign
  citations, controls, bookmarks, custom properties, custom XML, relationships and content types.
  `make_fixtures.py` rebuilds them. Real files: `KEY_DOCX_CITE_CORPUS=<folder>
  [KEY_DOCX_CITE_OUT=<folder>] cargo test --manifest-path plugins/org.key.office/crates/key-office/Cargo.toml -p key-office-docx --test citations_corpus -- --ignored
  --nocapture` prints the same checks as a table. `KNOWN` in the test lists what the upstream DOCX
  writer still changes (none now). A second save of a reopened file must keep every custom XML
  part byte for byte.
