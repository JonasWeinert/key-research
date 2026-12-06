# Key Cite for Word

Key's own citations in Word: the same parts as the citation tools of Key's document editor,
split the same way.

- **The Key tab on Word's ribbon** has the editor's References › Citations commands: Insert
  Citation, Citations, Bibliography, Refresh, Check References and Convert Citations.
- **The task pane** is the editor's pane column: office-kit's Citations pane (every citation and
  source, their library status, the style, language and citation format) and Check References,
  the Convert Citations dialog and the citation bubble, plus **From Key**, where review outputs
  sent to Word wait.
- **Insert Citation** opens Key's citation finder (the search picker of Key's documents and
  notes) in a window of its own over Word (`office.citation.pick`), as Zotero's bar comes up
  over Word: search, pick several works, set each one's page, prefix and suffix.

The pane runs office-kit's citation controller and session unchanged, over a `CitationTarget`
for Word (`src/pane/word-target.ts`, Word.js) and Key's citation provider over the local API
(`src/pane/provider.ts`). A citation is written as Key writes it in a .docx:

- **Key's format** (the default): one link per cited work, each carrying the citation's group
  and works, so Key reads the links back as one citation (`office.citation.read`).
- **Zotero's** or **EndNote's** format, when a document is switched to it under Citation format
  in the Citations pane: its citations become that manager's fields, which Key builds
  (`office.citation.field`), and Zotero or EndNote go on updating them.

The bibliography is in the hidden bookmark `_Key_Bibliography`, in the Bibliography style; Key's
citation data (style, language, works only the document has) is the custom XML part
`urn:key:citations:1`. Key's DOCX editor keeps both the same way, so a document moves between
Word and Key with its citations intact.

What the pane cannot do in Word: citations have no positions on the page (no marks, hover cards
or `@` while typing; the pane shows and edits them), and works cited only in the document cannot
be added to the library from Word (the add-in's token reads only).

## Install

In Key: **Settings › MS Word and LibreOffice › Install** for Word.
Key writes `manifest.xml` into Word's sideload folder
(`~/Library/Containers/com.microsoft.Word/Data/Documents/wef/key-cite.manifest.xml`) with its
local API's address, and offers to restart Word. Word shows the Key tab at its next start. The
local API must be on (Settings › Local API).

Word lists a sideloaded add-in under "Developer Add-ins" in its Add-ins menu. Only add-ins from
Microsoft's store or deployed by an organisation's admin avoid that, and both need the pane on
a public server, which Key does not run. The ribbon tab and the pane are not affected.

The pane is served by Key's local API at `/addins/word-key-cite/` (no token), so its requests
share the API's origin. The first time, **Connect to Key** asks Key to allow the add-in
(`POST /v1/pair` with `addin: true`): Key shows the add-in's name and a code, and issues a
read-only token limited to `ADDIN_ACTIONS` (`plugins/org.key.api/main/pairing.ts`).

## Files

- `src/manifest.xml`: the add-in manifest, with the Key tab (`VersionOverrides`) and a shared
  runtime, so the ribbon's buttons run in the pane's page; `{{ORIGIN}}` becomes
  `http://127.0.0.1:<port>`.
- `src/pane/`: the pane (React, office-kit, Key's tokens and design system), and the ribbon's
  commands (`commands.ts`).
- `src/key-cite-core.js`: pairing, the API client, the packages Word inserts (Key's links,
  fields, the bibliography) and the outbox, with no Word, tested in Node.
- `src/ribbon/`: the ribbon's icons, drawn from Key's icon set by `scripts/ribbon-icons.mjs`
  (headless Chromium; committed, so packaging needs no browser).
- `build.mjs`: builds the pane with vite from Key's workspace into `dist/word-key-cite/` (flat:
  the API serves no folders), with the manifest and icons. Key bundles that folder
  (`addins/word-key-cite` in the app).

```sh
node integrations/word-key-cite/build.mjs
node --test integrations/word-key-cite/test/*.test.mjs
```
