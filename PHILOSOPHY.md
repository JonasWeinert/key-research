# The philosophy of Key

Key is a workspace for working with sources: finding them, reading them, thinking with them and
writing from them. Its name is a caret, the text cursor, and a nod to what Cursor did for code:
an editor-grade place where you stay the author and every tool, script and agent works inside
your material, under your control.

This document says who Key is for, what it wants to be, how it wants to feel, and the rules it
keeps. It was written on 2026-12-05 from the code, the docs and every conversation about the
app so far, then settled in an interview with its owner. Where a design decision and this
document disagree, raise it; don't quietly follow either.

## Who it is for

Anyone whose work rests on sources. That includes the doctoral student with two thousand
papers, the review team screening search results, the policy analyst, the lawyer reading case
law, the journalist with a folder of clippings, and the person keeping a reading list and a
task database next to their notes.

Research is where Key started and where its depth is: CSL citations, OpenAlex metadata,
database search, systematic reviews, institutional access to full texts. That depth is what
makes Key good for everyone else too, but it is not a fence. Key handles papers, books, web
pages, videos, audio, images, social posts, legal sources and plain text and code files as
first-class sources.

## What Key is

Three ideas, in this order.

1. **One place for the work.** The library, the reader, the notes, the documents and the
   review live in one connected workspace instead of five apps and a downloads folder. Any
   item can link to, quote, cite or embed any other: a source, a passage, a note, a canvas, a
   database row, a section of a document.
2. **Cursor for research.** That is its character. Key is an editor first: dense, keyboard
   friendly, fast, built for long sessions of focused work. Tools and agents work inside your
   material, never in a separate chat window about it.
3. **A platform.** That is its architecture. A small kernel and shell, and everything else a
   plugin, including Key's own features. Every action is a typed function that the interface,
   the API, the MCP server, the CLI, SDKs and agents all call the same way.

Key does every job itself well enough that a person could use it alone: reference management,
reading and annotating, metadata and full-text finding, notes, canvases, databases, documents
and slides, database search, systematic reviews and meta-analysis, feeds, automations, AI and
agents.

## A permanent hub

Key never asks anyone to leave their tools. It does each job itself, connects to the tools
people already use, and adds what those tools lack. People can move in gradually, and
collaborators who never install Key don't notice it.

- **Reference managers:** two-way sync with Zotero (through Key's Zotero plugin or the web
  API, as the user chooses), import from EndNote with change checks, two-way `.bib` files for
  JabRef and BibDesk, and file-based exchange with the rest.
- **Writing tools:** Word and PowerPoint files are edited natively. Citations made in
  Zotero, Mendeley, EndNote or Word are kept in their own format: Key edits them as Key
  citations in a working copy and writes them back the way they came in. Overleaf, Google Docs
  and other web editors get citations through the browser extension, and LaTeX gets stable
  citation keys and a `.bib` that keeps itself up to date.
- **Notes tools:** notes are Markdown, and highlights export to Obsidian-style vaults without
  overwriting what is already there.
- **The web:** the browser extension clips anything, inserts citations anywhere, and fetches
  full texts through the user's own browser and their institution's access.
- **Everything else:** linked folders on disk, the local API, MCP, the CLI and plugins.

## How it feels

These four are not negotiable.

- **Native and quiet.** Key behaves like a well-made Mac app: system font, sheets, source
  lists, real menus, a menu bar organised around research work. It is calm and dense, with no
  web-app gimmicks. Documents keep their own look; the interface never re-themes a PDF page,
  a highlight colour or a user's canvas.
- **Snappy, always.** What the user clicked, and what they are looking at, goes to the front
  of every queue: computation, network and API calls. Indexing and lookups give way. Key
  shows no spinners for local work, keeps its layout from jumping, and stays fast and light on
  memory with tens of thousands of items.
- **Progressive disclosure.** The first view is simple and the depth is there when you reach
  for it: a compact ribbon that expands, a dense mode, keyboard shortcuts shown when you hold
  ⌘, power features one step further in.
- **Yours to reshape.** Themes, modes, fonts, the shell's layout (sidebar side, vertical tabs,
  side button columns), shortcuts, sidebar and bottom bar items, plugins. The user composes
  the app they work in.

Key's own look is design direction F: refined native macOS with Key's accent, in light and
dark. `DESIGN.md` holds the details.

## AI

AI in Key is optional, first class and native, all at once. Key is fully usable with every AI
feature switched off. Switched on, AI is woven through the app rather than added on the side.
The rule is full control always, out of the way by default, and as much help as the person
wants when they want it.

- **The person decides.** AI proposes and the person accepts. Fill with AI shows the passage
  each value came from; when someone edits an AI answer, Key keeps both. Screening
  suggestions stay suggestions.
- **Agents use the same actions as people.** The agent calls the same functions as the UI,
  sees only the tools relevant to what the user is doing, and leaves a trace of what it did
  and which permissions it used.
- **Bring your own.** People connect the agent and the account they already have. Models
  Key needs itself (embeddings, layout analysis, speech) run on the device and are downloaded
  only when needed.

## Data, hosting and money

- **Local first.** A workspace is a folder: a SQLite library, the files, plugin data as
  JSON. It works offline and it is the source of truth.
- **Cloud-capable, self-hosted, no Key servers.** Sync, heavy indexing, online search and
  collaboration may run on a server, but it is always the user's own: a container or a set of
  small services they host. There is no Key account and no Key service. The one exception is
  a static page that displays a citation from its link. It does no computing and stores
  nothing, and self-hosted setups use their own copy instead.
- **Non-commercial, period.** Key is free and open. No paid tier, no hosted plan, nothing to
  upsell. Key's code is MIT, with no GPL or AGPL code. Content under a non-commercial licence
  (risk-of-bias tools, checklists, styles) ships with attribution where its licence allows.
- **Mac-first, not Mac-only.** The Mac sets the quality bar and gets everything first. Other
  platforms and a web version may follow, each held to the same standard on its own terms.
  This is one reason core logic lives in portable Rust and not in the UI shell.

## Working with others

Solo work and teamwork matter equally. One person's library, notes and thinking have to work
well on their own, and so do shared reviews, shared workspaces and co-written documents.
Collaboration runs on the same self-hosted sync, never on a Key service. Working with people
who don't use Key goes through portable outputs: their own document formats, `.bib` files,
citation links.

## Built as a platform

- **Everything is a plugin.** The kernel holds lifecycle, services, the action register,
  events, the scheduler, the safe store, files, settings and permissions. The shell holds
  windows, tabs, menus, the palette, keybindings and the UI kit. PDF, citations, office,
  databases, notes, search and metadata are core plugins. Library, review, canvas, feeds, the
  agent, the API and Zotero sync are app plugins. User plugins sit on top.
- **Everything is exposed.** Every action is reachable from the UI, the API, MCP, the CLI and
  SDKs by default. That includes interface actions like opening a tab or making a highlight,
  so an agent or a script can do anything a person can. First-party plugins expose
  everything; other plugins may opt out per action.
- **Open to change, sealed where trust lives.** Users and plugins can replace or intercept
  almost any logic. Secrets, scheduling, permissions, store integrity, sync conflict
  resolution, signing and updates, and the audit log are sealed.
- **One way to do each thing.** Logic is written once and reused: one search component, one
  source picker, one full-text pipeline, one text editor model shared by notes and documents.
  No feature keeps its own copy of another's code.
- **Core logic in Rust.** The Electron shell draws the interface and handles windows,
  secrets, the in-app browser and installers. Data, analysis, search, parsing and policy live
  in Rust, where the CLI, the API and agents reach them too.
- **Built on others' work.** Key builds on open engines (PDF.js, PDFium, WordCraft's engine,
  llama.cpp, T3 Code's agent engine and others). Every fork or vendored copy records its
  version, keeps its changes as patches and can be updated from upstream.

## Hard rules

- **Never lock data in.** Everything exports, round-trips and stays readable without Key:
  Markdown, `.bib`, CSL-JSON, and documents in their own formats.
- **Never lose a feature.** A rebuild or redesign may change how a feature looks or works,
  but it never drops one, not even for a while. A "deferred" list blocks a merge.
- **Never bypass access.** Full texts come through open access or the user's own
  entitlements, such as their institution's proxy or their own login in their own browser.
  Key never gets around paywalls, logins, CAPTCHAs or bot checks; the person signs in
  themselves.
- **Never act unasked.** AI, automations and sync never change the user's data without a
  visible, reviewable and undoable trail.

## What Key is not

- **Not a code IDE.** Text files, a terminal and runnable scripts serve the work (analysis,
  reproducibility packages), not software development.
- **Not a social network.** There are no feeds of other users, likes or public profiles.
  Sharing happens through artefacts and links.
- **Not an AI chat app.** The agent is one capability inside the workspace, not the way in.
- **Not a publisher's tool.** Key serves readers and authors, never the interests of a
  publisher, vendor or institution over theirs.

## Accessibility

This is a strong goal: Key aims to be the most accessible literature and knowledge app there
is. That means first-class screen reader support built into the kernel and the component kit,
full keyboard reach, visible focus and reduced motion. It is pursued actively, but it does
not hold back features.

## How we will know it works

- People work with less headache and less clutter.
- A project runs from first search to finished piece of work inside one workspace without
  friction.
- Other people build on Key: they write plugins and scripts, and drive Key through its API,
  CLI and agents.

## When principles collide

Decide in this order:

1. The user's data and trust: the hard rules.
2. Robustness: nothing lost, nothing corrupted.
3. Speed: the person's action comes first.
4. The platform: everything is a plugin and everything is exposed.
5. Excellent, native UX.
6. Breadth: more source types, more integrations, more features.
