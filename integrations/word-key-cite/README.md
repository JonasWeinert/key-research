# Key Cite for Word

A Word task pane that cites works from a Key library, in the document's citation format, chosen
under **Citation format** and kept in the document:

- **Key** (the default): one link per cited work, each carrying the citation's group and works, so
  Key reads the links back as one citation and updates them.
- **Zotero**: Zotero's own field (` ADDIN ZOTERO_ITEM CSL_CITATION {…} `), so Zotero's Word plugin
  and Key (round-trip mode, `plugins/org.key.office/crates/key-office/docx/src/roundtrip.rs`) both
  read and update it.
- **EndNote**: EndNote's field (` ADDIN EN.CITE <EndNote>…</EndNote> `). Key has no EndNote record
  numbers; EndNote matches the works when it next formats the document, and the pane says so.

Key builds each citation (`office.citation.field`); the pane only puts it in the document. A
document with no format chosen takes the one its citations already have: the pane gathers its links
and field codes and Key reads them (`office.citation.read`), so a document holding Zotero's or
EndNote's citations keeps that format. Choosing another format applies to new citations; Key
converts the ones already there when it opens the document and its format is changed there.

It also takes review outputs (tables, figures, text) sent from Key: in Key, insert an output into
"Word (Key Cite)"; it waits in Key's outbox (`review.output.outbox`) and the pane lists it under
From Key. Insert puts it in a content control tagged with the output's marker, so sending it again
replaces it where it is.

## Install

In Key: **Documents › Install Key Cite in Word…**. Key writes `manifest.xml` into Word's sideload
folder (`~/Library/Containers/com.microsoft.Word/Data/Documents/wef/key-cite.manifest.xml`) with
its local API's address, and offers to restart Word when it is open (a normal quit, so Word can ask
to save). Word lists the add-in under **Home › Add-ins** (or **Insert › My Add-ins**) at its next
start. The local API must be on (Settings › Local API).

The pane itself is served by Key's local API at `/addins/word-key-cite/` (no token), so the
pane's requests share the API's origin. The first time, **Connect** asks Key to allow the add-in
(`POST /v1/pair` with `addin: true`): Key shows the add-in's name and a code, and issues a
read-only token limited to `office.citation.*`, `library.source.search`, `library.cite.items`,
`library.cite.render` and `review.output.*`.

## Files

- `src/manifest.xml`: the add-in manifest; `{{ORIGIN}}` becomes `http://127.0.0.1:<port>`.
- `src/key-cite-core.js`: pairing, search, the citation and gathering the document's citations (no Word), tested in Node.
- `src/taskpane.{html,js,css}`: the pane; Office.js comes from Microsoft's address, as Office
  requires.
- `build.mjs`: checks the scripts and the manifest and copies everything to `dist/word-key-cite/`
  (with Key's icon at 32 and 64 px). Key bundles that folder (`addins/word-key-cite` in the app).

```sh
node integrations/word-key-cite/build.mjs
node --test integrations/word-key-cite/test
```

## Not yet checked in Word

Nothing here has run inside Word: Key's rules for agents forbid launching Word or installing into
it. The field form is pinned by Key's Rust tests (`docx/tests/addin_fields.rs`), the pane's logic
by `test/`. Office documents its add-in pages as HTTPS; whether Word on the Mac loads a sideloaded
pane from `http://127.0.0.1` is the first thing to check by hand, then `insertHtml` with the
outputs' SVG figures (Word may want PNG there).
