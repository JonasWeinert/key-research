# Key Cite for Word

A Word task pane that cites works from a Key library. It inserts each citation as Zotero's own
field (` ADDIN ZOTERO_ITEM CSL_CITATION {…} `), so Zotero's Word plugin and Key (round-trip mode,
`plugins/org.key.office/crates/key-office/docx/src/roundtrip.rs`) both read and update it. Key
builds the field code (`office.citation.zoteroField`); the pane only puts it in the document.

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
- `src/key-cite-core.js`: pairing, search and the citation (no Word), tested in Node.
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
