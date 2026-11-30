# Program: sources, files, citations, browser, keys; then actions, API, CLI; then agents

This is the brief for a large body of work done by several Codex agents, reviewed by Claude.
Each workstream has its own plan and checklist in `docs/program/`. This file holds what is
shared: the order of work, the decisions every stream builds to, and the rules.

## Order

1. **Wave A, in parallel, then reconciled:** A1 web, video and image sources; A2 text files
   and a terminal in connected folders; A3 citation links and their public page; A4 the
   browser extension (citation insert, clipping, UI); A5 keybindings everywhere.
2. **Wave B, one stream at a time:** B1 every action as one reusable, typed function, every
   UI piece a component, with zero regression and zero visual change; B2 the local API and
   the MCP server over that catalogue; B3 a CLI, tested end to end.
3. **Wave C:** the agent integration on a fork of T3 Code reduced to its engine.

Wave B starts only after wave A is merged into `main`. Wave C starts only after B2.

## Rules for every agent

- Read `apps/key-office/CLAUDE.md`, `docs/office/actions.md` and the plan of your stream
  before writing code. Follow the code's existing patterns; the code wins over this brief
  where they disagree, and you write the difference into your plan's "Deviations".
- Core logic is Rust (key-store, key-library, key-desktop-host, other crates). Electron's
  main process holds only windows, UI plumbing, secrets, the browser and installs. The
  renderer renders and sends intents. If you are writing logic in TypeScript that a CLI or
  an agent would also need, it belongs in Rust.
- Work only in the directories your plan names. Other agents are working in other
  worktrees at the same time and everything will be merged.
- All testing is headless: nothing you run may open a window, take focus or show in the
  Dock. Browsers only headless (Chrome or Playwright headless; extensions load in new
  headless mode). Never launch the Electron app with a window.
- Commits: one-line subject in the style of `git log` (a plain sentence saying what
  changed), no body, no trailers, unsigned. If the sandbox blocks the git index, commit with
  a temporary index as earlier runs did.
- New dependencies only where writing it ourselves would be unreasonable (an editor
  component, a terminal emulator, a PTY): name each in your plan with its licence. No
  copying of code under a licence incompatible with MIT (in particular no Zotero
  translators, which are AGPL). Vendored code follows `tools/vendor-update.mjs`: a version
  record, a patch series and an update path.
- Theme tokens only, light and dark (see the CLAUDE.md). Premium macOS feel: direct
  manipulation, menus where a Mac user expects them, sheets for multi-step work, no layout
  jumps, no spinners for local work.
- Tick a checklist item only when it is implemented, its test passes, and it is committed.
  Never end a run with an item "prepared" but not ticked: finish it or go on to the next.
  If an item is wrong or impossible, add a `BLOCKED:` line under it with the reason.
- Look at your interface headlessly: extend or add a specimen in the style of the database
  specimen (static build, mocked host, headless Chrome screenshots in light and dark under
  `/tmp`), look at the images, fix what is wrong, and list what screenshots cannot show.

## Decisions from the user (2026-11-30)

- **Citation site hosting:** deploy it as a static Cloudflare Worker (Workers static
  assets) on the user's linked Cloudflare account, on its workers.dev address unless a
  domain is configured later; `<cite-host>` defaults to that address. Claude deploys after
  review; a stream agent never deploys. A3 produces the folder, a `wrangler` config and a
  README.
- **Browser extension testing:** the user's Chrome loads the unpacked extension from the
  packaged app (`Key.app/Contents/Resources/browser-extension/chrome`), so a rebuild reaches
  it only through the app's packaging. A4 adds a development reload path (Key's bridge can
  ask a paired extension to reload itself with `chrome.runtime.reload()`, so after one
  manual reload every later build is picked up without visiting chrome://extensions),
  tests headlessly with fixtures, and leaves testing in the user's Chrome for when the user
  is back. Agents never touch the user's Chrome profile.
- **Agent engine:** fork T3 Code to the user's GitHub account as `key-agent`. Respect its
  licence and Theo's trademarks: keep the licence and copyright notices, say in the README
  that it is a fork of T3 Code and that it is not affiliated with or endorsed by its
  authors, and remove the T3 name, logos, icons, colours and other brand assets from
  everything that is built or shown. Track upstream with a version record and a patch
  series, per `tools/vendor-update.mjs`.

## Shared decisions (all streams build to these)

### D1. Citation links (A3 defines, A4 and the editors use)

A citation inserted anywhere as a hyperlink points to Key's public citation page:

    https://<cite-host>/r/<public-id>?k=<key-id>&w=<workspace-id>&m=<metadata>

- `<cite-host>` is configuration (one setting, default in code), never hard-coded in more
  than one place. The page is a static site: everything it shows comes from the URL.
- `<public-id>` is the best public identifier, prefixed and URL-encoded: `doi:10.1000/x`,
  `isbn:…`, `arxiv:…`, `pmid:…`, `pmcid:…`, `url:<encoded url>`; `-` when there is none.
- `k` is the source's id in Key, `w` the workspace's id. Both opaque.
- `m` is base64url of a compact JSON subset of CSL-JSON (type, title, authors as
  family/given, issued year, container title, volume, issue, page, publisher, URL),
  at most about 1.5 KB before encoding; longer fields are shortened.
- A link is parsed and built by one Rust function pair (key-cite or key-store) that every
  surface uses, with a matching TypeScript port only where the code runs outside Key (the
  static site, the browser extension), both tested against the same fixture file.
- The page first tries to open Key at `key://cite/<public-id>?k=…&w=…` (which opens the
  source when that workspace has it, else offers to add it), and otherwise shows the
  reference on the web: the metadata, where it comes from (the identifier and its
  registry, with links to the DOI, publisher, PubMed and so on), how to cite it, a nudge to
  use Key, and a short explanation of how these citation links work.
- Inside Key's editors (notes, DOCX) a citation is still Key's citation object; the link
  is what it carries as its hyperlink and what it exports as.

### D2. Commands and keybindings (A5 defines, everyone registers)

- One command registry in the renderer: `id`, `title`, `category`, default `keys` (per
  platform), a `when` context, an `enabled` check and a `run`. Menus, the palette, context
  menus, toolbar buttons and shortcuts are all fed from it. In wave B each command's `run`
  becomes a call into the action catalogue; A5 writes it so that change is mechanical.
- Keys are user-remappable (a JSON keymap in settings, with conflicts shown), and there is
  an optional Vim layer (normal-mode movement and operators in lists, tables, readers and
  the text editors; `/` search, `gg`/`G`, `j`/`k`, `:` commands from the registry).
- Holding Cmd for about half a second shows each visible action's binding next to it, and
  hides on release, without moving layout.
- Streams A1 to A4 register their commands through this registry. Until A5 is merged they
  register through a small shim with the same shape (`registerCommand(spec)`), which A5's
  merge replaces.

### D3. Sources (A1, A3 and A4 share)

- New source kinds (web page, video, image, and the file kinds of A2) are ordinary
  sources in key-store with a `kind`; they reuse ingest, identify, matching, links,
  annotations, notes and citations rather than growing parallel tables.
- Annotations are anchored with one anchor type per medium (text quote and position for
  web and text, time range for video and audio, region for images), stored through the
  existing annotation model.
- Metadata extraction from a web page is Rust and shared by A1 (import in Key) and A4
  (clipping from the browser): embedded metadata first (Highwire and Dublin Core meta
  tags, schema.org JSON-LD, COinS, unAPI, Open Graph, `<link rel>` hints), then
  identifiers found in the page (DOI, arXiv, PMID, ISBN), then a lookup in the registries
  Key already uses (Crossref, DataCite, OpenAlex, PubMed, arXiv), merged through Key's
  existing field-origin rules. Written from the specifications, not from Zotero.

## Wave B in one paragraph (for wave A to keep in mind)

Every action anyone can take — a library edit, a database apply, opening a tab, scrolling a
reader to a highlight, inserting a citation — will be one typed function with a JSON-schema'd
input and output, registered in one catalogue that the UI, the CLI, the local API and the MCP
server all call, as `docs/office/actions.md` already does for documents. Write new wave A code
so that this is easy: logic in functions with explicit parameters, no logic in event
handlers, no UI state read from inside logic.

## Feature documentation after reconciliation

Current behavior and verification limits: [media sources](../media-sources.md),
[files and terminal](../files-and-terminal.md), [citation links](../citation-links.md),
[browser extension](../browser-extension.md) and [keyboard commands](../keyboard.md).
A0–A5 retain their historical progress; A9 retains the active reconciliation checklist.
