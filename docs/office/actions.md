# Office actions

What one can do with a Word document or a deck, as typed operations: a name, a description, the
documents it works on, JSON Schema for its parameters and its result. The editors use them, a
headless CLI runs them now, and an MCP server or Key's local API can expose them later without
logic of their own: every surface lists the same catalogue and runs the same code.

- **Rust** (`plugins/org.key.office/crates/key-office/actions`, crate `key-office-actions`): the document actions. They
  are composed from the office host's protocol (docs/office/host-protocol.md) — `doc.*`,
  `cmd.run`/`cmd.runSteps` on WordCraft's and DeckCraft's registries, `query`, `slides.*`,
  `cite.*` — through the router's in-process `Client`, so an action does exactly what the
  editors do, and an editor showing the document follows it: every patch an inner call answers
  goes to the app as a `doc.patch` event, before the action's own answer. Actions don't depend on
  UI state: they name their places (anchors, slides, shapes) and put the selection there
  themselves (an action that edits leaves the caret where it edited, as an edit by hand would).
- **Key's main process** (`plugins/org.key.office/main/office-actions.ts`): the actions that need Key's
  library — formatting is Key's job (key-cite in key-desktop-host) — composed from the host's and
  `store_cite_render`, in the same shape. The UI calls the whole registry through
  `bridge().officeAction(name, params)` / `bridge().officeActions(kind?)`
  (`key:office-action`, `key:office-actions`); the main process's own menus call it directly.

## Surfaces

| Surface | List | Run |
| --- | --- | --- |
| Framed protocol (the editors, main) | `actions.list {kind?}` → `{version, actions: [spec]}` | `actions.run {action, doc?, params?}` → the action's result |
| Key's UI | `bridge().officeActions(kind?)` (host's + Key's) | `bridge().officeAction(name, params)` |
| CLI | `key-office-host actions [--kind docx\|pptx]` | `key-office-host run <action> [file] --json '{…}' [--save \| --out p] [--password pw]`, `key-office-host run --steps '[{action, params}]' [file] …` |
| MCP (later) | `tools/list`: one tool per spec | `tools/call`: `run(name, arguments)` |
| Key's local API (later) | `GET /office/actions` | `POST /office/actions/<name>` with the params as the body |

`actions.run` runs on a thread of its own (its calls wait for the engines' command threads), so
the protocol reader never blocks; `doc` beside `params` goes into them (for actions that take one),
so Key's main process tracks the request's document as it does every other command's. Requests
the page sends meanwhile run between an action's steps; an action that must be one undo step
uses `cmd.runSteps` or one host edit (`slides.add`, `text.insert`, `citations.*`).

A spec (`Spec::describe`):

```json
{"name": "text.insert", "title": "Insert text", "description": "…", "kinds": ["docx", "pptx"],
 "mutates": true, "params": {"type": "object", "properties": {…}, "required": ["doc", "text"],
 "additionalProperties": false}, "result": {"type": "object", …}}
```

Parameters are checked against `params` before anything runs (types, required keys, enums, no
unknown keys: `` `colour` is not a parameter here (known: …) ``), and a document of another engine
is refused (`slides.add works on pptx documents, and document 3 is docx`). Errors start with the
action's name. `mutates` is MCP's `readOnlyHint` inverted; `kinds` says which documents it takes.

### CLI

```sh
key-office-host actions | jq '.actions[].name'
key-office-host run document.outline Thesis.docx
key-office-host run text.replaceAll Thesis.docx --json '{"text": "colour", "with": "color"}' --out Thesis-us.docx
key-office-host run slides.add Talk.pptx --json '{"title": "Methods", "notes": "Mention the survey."}' --save
key-office-host run --steps '[{"action": "document.new", "params": {"kind": "pptx"}},
  {"action": "slides.add", "params": {"title": "Kilns"}}]' --out Kilns.pptx
```

With a file, it is opened first and its `doc` goes into the parameters (and every step's); a step
that opens or makes a document (`document.open`, `document.new`) becomes the one later steps and
`--out` work on. Without `--save` or `--out` nothing is written (the answer says
`"unsaved": true`). The answer is one JSON line, `{"result": …, "saved"?: path}`; a failure is the
message on stderr and exit code 1, wrong usage exit code 2. It runs the engines headless (no
recovery copies unless `KEY_DOCX_RECOVERY_DIR` is set, no window, nobody listening for events).

## Anchors

The places actions take are the ones Key's links and search index use (`--extract`,
`query.outline`, `slides.list`):

- Word documents: `heading:<slug>` (a heading's section: from the paragraph after it to the
  next heading of its level or higher, so its subsections are in it), `bookmark:<name>` (the
  bookmark's text; its marks stay when it is replaced), `document`, `start`, `end`,
  `bibliography` (Key's). `document.outline` lists headings (level 1 = Heading 1) and bookmarks.
  The host's `anchor.select {anchor, part: start|end|content|heading|all}` (through `cmd.run`)
  selects one; `query anchor.resolve {anchor}` describes it; `query text.search` finds in the body
  without moving the selection or the Find pane's search.
- Decks: `slide:<key>` (stable across edits and in the file) or the 0-based index, with a
  shape — its id, its name, or `title`, `body`, `subtitle` by placeholder (default body, then
  title) — or `notes: true`. `slides.get` lists a slide's shapes.

Paragraph-level places (a section, the document, the bibliography, a shape, notes) take whole
paragraphs: `text.insert` puts the lines of `text` as paragraphs before or after what is there.
A bookmark takes inline text.

## Catalogue

`?` marks optional parameters; *writes* means it changes the document or writes a file.

| Action | Kinds | Writes | Parameters |
| --- | --- | --- | --- |
| `host.capabilities` | docx/pptx |  | doc?, kind? |
| `document.open` | docx/pptx |  | path, password?, roundTrip? |
| `document.new` | docx/pptx |  | kind, template?, theme? |
| `document.save` | docx/pptx | yes | doc, path?, format? |
| `document.export` | docx/pptx | yes | doc, format, path, params? (params.citations for Word copies) |
| `document.exportFor` | docx/pptx | yes | doc, target (zotero, word, plain; decks: plain), path |
| `document.close` | docx/pptx |  | doc |
| `document.info` | docx/pptx |  | doc |
| `document.setProperties` | docx/pptx | yes | doc, title?, subject?, author?, keywords?, category?, comments? |
| `document.outline` | docx/pptx |  | doc |
| `document.text` | docx/pptx |  | doc, anchor? |
| `text.find` | docx/pptx |  | doc, text, matchCase?, wholeWord?, regex? (docx), limit? |
| `text.replaceAll` | docx/pptx | yes | doc, text, with, matchCase?, wholeWord?, regex? (docx) |
| `text.insert` | docx/pptx | yes | doc, text, anchor?, position?, slide?, shape?, notes? |
| `text.set` | docx/pptx | yes | doc, text, anchor?, part? (docx), slide?, shape?, notes? |
| `style.apply` | docx | yes | doc, anchor, style, part? |
| `slides.list` | pptx |  | doc |
| `slides.get` | pptx |  | doc, slide |
| `slides.add` | pptx | yes | doc, layout?, after?, title?, body?, notes? |
| `slides.duplicate` | pptx | yes | doc, slide |
| `slides.move` | pptx | yes | doc, slide, to |
| `slides.delete` | pptx | yes | doc, slide |
| `slides.notes` | pptx | yes | doc, slide, text? |
| `citations.list` | docx/pptx |  | doc |
| `citations.insert` | docx/pptx | yes | doc, items, text, anchor?, position?, slide?, shape?, notes?, note?, replace? |
| `citations.update` | docx/pptx | yes | doc, updates, bibliography? |
| `citations.convert` | docx/pptx | yes | doc, conversions |
| `citations.remove` | docx/pptx | yes | doc, id |
| `citations.useKeyFormat` | docx | yes | doc |
| `citations.setFormat` | docx | yes | doc, format (key, zotero, endnote) |
| `citations.getData` | docx/pptx |  | doc |
| `citations.setData` | docx/pptx | yes | doc, data |
| `citations.bibliography` | docx/pptx | yes | doc, entries, hangingIndent?, anchor?, position?, slide?, title? |
| `citations.scanText` | docx |  | doc, library? |
| `citations.field` | docx |  | items, csl?, text?, parts?, pieces?, group?, format? (key, zotero, endnote), target? (word, libreoffice), noteIndex? — replaces `citations.zoteroField` (`office.citation.zoteroField`, a deprecated alias with `format: zotero`) |
| `citations.read` | docx |  | links? ({href, text, between?}), fields? — an add-in's document: its citations (Key's by group, Zotero's, EndNote's) and its format |
| `engine.commands` | docx/pptx |  | doc?, kind?, filter? |
| `engine.command` | docx/pptx | yes | doc, id, params? |
| `engine.query` | docx/pptx |  | doc, name, params? |
| `actions.batch` | docx/pptx | yes | steps, doc?, keepGoing? |
| `citations.refresh` (Key) | docx/pptx | yes | doc, workspaceId, style?, locale?, bibliography? |
| `citations.cite` (Key) | docx/pptx | yes | doc, workspaceId, items, anchor?, position?, slide?, shape?, notes?, replace?, style?, locale?, bibliography? |
| `citations.scan` (Key) | docx |  | doc, workspaceId |
| `addins.status` (Key) | — |  | app |
| `addins.install` (Key) | — | yes | app |
| `addins.setup` (Key) | — | yes | app |

`key-office-host actions` prints every schema in full; the descriptions there are the reference.
Notes on some:

- `document.info` names both kinds' properties alike (`title`, `subject`, `author`, `keywords`,
  `category`, `comments`, `created`, `modified`, `lastModifiedBy`; a Word document's `creator` and
  `description` are `author` and `comments`), and counts a deck's words on its slides and in its
  notes as Key's Info does (`count_words`). The inspector's Info (plugins/org.key.office/ui/DocumentInfo.tsx)
  reads and writes through `document.info` and `document.setProperties`.
- `document.export` writes the copy itself (atomically) and refuses the document's own file: a
  Word document's PDF is WordCraft's PDF writer, other copies the engines' encoders; decks take
  `params` (`layout: slides|notes|handouts`, `perPage`, `slides: "1-3,5"`, `slide`, `scale`). File
  › Export and a deck's Print go through it (main/index.ts). A Word copy's `params.citations`
  (`zotero`, `endnote`, `word`, `plain`, `key`) writes its citations for that manager;
  `document.exportFor` is the same as one action (Key's export menu: Word Document for Zotero, for
  EndNote, with Word Citations, with Plain Citations). A deck's copy takes `plain` or `key` only (PowerPoint Presentation with
  Plain Citations): no citation manager has a citation form in PowerPoint files.
- Round-trip mode (`docx/src/roundtrip.rs`): `document.open` turns a Word file's Zotero,
  Mendeley, Word and EndNote citations into Key citations for the session and every save puts them
  back in that manager's format (`roundTrip: false` keeps them as other managers' citations);
  `citations.list` then has `roundTrip` (`format`, `manager`, `support`, `notice`) and each Key
  citation its `origin`; `citations.useKeyFormat` turns it off.
- Citations: `items` are Key's `CiteItem`s (`{id, locator?, label?, prefix?, suffix?,
  suppressAuthor?, authorOnly?, narrative?}`); the address is made as the editors and notes make it
  (the public hyperlink is built by `key_cite::links`; the low-level fallback is
  `key_office_kit::cite::cite_href`, matching office-kit's `citeHref`). Insert/update/convert accept an optional
  public `href`, validated against `items`; Key's library-backed actions provide it. Old
  source links remain readable. `citations.list`
  lists other managers' citations too (`foreign: true`, `kind` zotero, mendeley, endnote, citavi,
  word, other with `manager`; `embedded`: the works they carry) and says whether the document has
  Key's bibliography (`hasBibliography`). The texts are Key's: `citations.cite` and
  `citations.refresh` (main) format with key-cite in the document's order and note numbers, then
  call `citations.insert` / `citations.update` / `citations.bibliography`. A deck's new
  bibliography goes on a slide of its own (Title Only where the deck has that layout).
- `engine.command` / `engine.query` reach everything else: WordCraft's ~420 and DeckCraft's ~330
  commands (`engine.commands` lists them with their parameters), and the host's queries
  (`engine.query {name: "names"}`). They act where the editor's selection is; the anchors above
  put it somewhere first.

## Adding an action

One `Spec` in the module of its area (`document.rs`, `text.rs`, `slides.rs`, `citations.rs`,
`engine.rs`): name `area.verb`, title, description (what it does, for people and agents), kinds,
`mutates`, `params` (closed: `schema::object`) and `result` schemas, and `run` — protocol calls
through `Ctx` (`call`, `cmd`, `steps`, `query`). Where the protocol lacks a primitive, add it to the
back-end as a host command or query (as `anchor.select`, `anchor.resolve`, `text.search`,
`query.text` were for DOCX), not to the action. `lib.rs`'s test checks every spec's shape;
`tests/actions.rs` runs the actions on real engines (a Word document made in the test, the PPTX
back-end's `basic.pptx`, the DOCX citation fixtures), and `host/tests/cli.rs` the CLI. An action
that needs Key's library goes in Office's `main/office-actions.ts` instead, in the same shape
(`office-actions.test.ts`).

## Later: MCP and the local API

Both are deliberately not built yet (a decision for now: docs/office/decisions.md). Neither needs new logic:

- **MCP**: a server (in Rust, beside the CLI, or in Key's main process for the Key actions) maps
  `tools/list` to the catalogue — `name` (dots allowed; or `_` for clients that want
  `^[a-zA-Z0-9_-]+$`), `title`, `description`, `inputSchema` = `params`, `outputSchema` = `result`,
  `annotations.readOnlyHint` = `!mutates` — and `tools/call` to `run(name, arguments)`, the result
  as `structuredContent` (and its JSON as text), an error as `isError`. Documents stay open across
  calls (the router keeps them); `document.open` answers the `doc` later calls take. Run inside
  Key, it would reach the same documents the tabs show and the tabs would follow its edits (the
  `doc.patch` events); headless, it is the CLI's router kept alive. The forks' own MCP servers
  (vendor/key-docx `crates/mcp`, vendor/key-pptx `crates/mcp`) expose the engines' raw commands
  one session at a time; these actions are Key's level above them (anchors, slides by key, Key
  citations, both engines behind one catalogue) and keep `engine.command` for the rest.
- **Local API**: Key's main process lists `officeActions.list()` and runs `officeActions.run()`
  per request, after its own authentication; the Key actions (cite-as-you-write) come with it.
- Both should confine file paths (`document.open`, `document.save`, `document.export`) to roots the
  user allowed, as the forks' MCP servers do with automation roots; the CLI trusts its caller.
