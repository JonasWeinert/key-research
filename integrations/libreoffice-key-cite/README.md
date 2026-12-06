# Key Cite for LibreOffice

A Writer extension that cites works from a Key library, in the document's citation format, chosen
in the Insert Citation dialog and kept in the document (a custom property, `KeyCiteFormat`):

- **Key** (the default): one link per cited work, each carrying the citation's group and works, so
  Key reads the links back as one citation and updates them.
- **Zotero**: Zotero's own LibreOffice form, a reference mark named `ZOTERO_ITEM CSL_CITATION {…}
  RND…` over the citation's text, so Zotero's LibreOffice plugin and Key (round-trip mode,
  `plugins/org.key.office/crates/key-office/docx/src/roundtrip.rs`, which also saves the marks back
  as reference marks) both read and update it.

EndNote reads its citations from Word documents only, so it is not offered here (the dialog says
so). Key builds each citation (`office.citation.field`). A document with no format chosen takes the
one its citations already have: the macro gathers its links and reference marks and Key reads them
(`office.citation.read`), so a document holding Zotero's citations keeps Zotero's format.

Key › Insert from Key… takes review outputs (tables, figures, text) sent from Key: in Key, insert
an output into "LibreOffice (Key Cite)"; it waits in Key's outbox (`review.output.outbox`), and
the macro imports its HTML with Writer's own HTML filter into a section named for the output
(`KeyReview <review> <output>`), so sending it again replaces the section's content.

## Install

In Key: **Documents › Install Key Cite in LibreOffice…**. Key runs LibreOffice's own
`unopkg add --force key-cite.oxt` while LibreOffice is closed; when it is open, Key keeps the
package for the next restart and offers to restart LibreOffice (a normal quit, so it can ask to
save). Writer then has a **Key** menu: **Insert Citation…**, **Connect to Key…**, **Disconnect**.
The local API must be on (Settings › Local API).

**Connect to Key…** finds the API in the file Key writes while it listens
(`<Key user data>/plugins/org.key.api/connection.json`) and asks Key to allow the add-in
(`POST /v1/pair` with `addin: true`). The read-only token, limited to `office.citation.*`,
`library.source.search`, `library.cite.items`, `library.cite.render` and `review.output.*`, is
kept in `<Key user data>/addins/libreoffice-key-cite.json`, readable only by the user.

## Files

- `src/description.xml`, `src/META-INF/manifest.xml`, `src/Addons.xcu`: the extension and its menu.
- `src/python/key_cite.py`: LibreOffice's half (the dialog, the reference mark).
- `src/python/pythonpath/key_cite_core.py`: finding Key, pairing, search and the citation, with
  plain Python; tested by `test/test_core.py`.
- `build.mjs`: compiles the Python, checks the files and packs `dist/key-cite.oxt`, which Key
  bundles (`addins/libreoffice-key-cite` in the app).

```sh
node integrations/libreoffice-key-cite/build.mjs
python3 -I -m unittest discover -s integrations/libreoffice-key-cite/test
```

## Not yet checked in LibreOffice

Nothing here has run inside LibreOffice: Key's rules for agents forbid launching it or installing
into it. The reference-mark form is pinned by Key's Rust tests (`docx/tests/addin_fields.rs`), the
logic by `test/`. The menu's script addresses (`vnd.sun.star.script:key-cite.oxt|python|…`) and
the dialogs are the first things to check by hand, then the HTML import into a section.
