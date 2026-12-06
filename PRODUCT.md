# Product

<!-- impeccable:product-schema 1 -->

<!-- Written by `impeccable init` on 2026-11-30 without an interview; Users and Product Purpose
were corrected on 2026-12-06 after the owner interview recorded in PHILOSOPHY.md. Other facts
are inferred from the repository and marked "(inferred)" where it states them only indirectly. -->

## Platform

web

The renderer is web technology (React in Electron), but the product ships only as a macOS
desktop app for Apple silicon and is judged against native macOS apps, not websites. Treat
desktop macOS conventions (sheets, source lists, NSMenu-style menus, toolbars, the system font,
light/dark/system appearance) as the platform's grammar.

## Users

Anyone whose work rests on sources (settled in the owner interview, PHILOSOPHY.md):
academics and research staff, review teams, analysts, lawyers, journalists, and anyone keeping
a library, notes and databases together. Research is where Key's depth is, not a fence.

- They spend long sessions in the app: reading PDFs, web pages and videos, highlighting,
  taking notes that cite sources, organising a library of hundreds to tens of thousands of
  sources, writing documents and running structured reviews, alone or in teams.
- Many arrive from Zotero, EndNote, Notion or Obsidian and keep using them alongside Key; Key
  is a permanent hub that connects to those tools rather than asking people to leave.

## Product Purpose

Key is a free, non-commercial, open-source workspace for working with sources, Mac-first.
In order: one place for the work, "Cursor for research" in character, a plugin platform in
architecture. Library, reading, notes, canvases, databases, documents, reviews and agents
live in one local workspace that can sync to a server the user hosts; there are no Key
servers. Success is people working with less headache and clutter, projects running end to
end in one workspace, and others building on Key. PHILOSOPHY.md is the source for audience,
stance and rules; this file follows it.

## Positioning

- One local workspace that joins a reference manager, a paper-grade PDF and web reader,
  linked notes, canvases, user databases and systematic reviews, instead of a reference
  manager bolted to separate tools.
- Local by default: each workspace is a folder with its own SQLite library; semantic search
  runs on-device; only web searches leave the Mac.
- Annotations anchored to text and quotes that link back to the exact passage.
- Core logic in Rust engines; the UI is a thin shell (a constraint the owner keeps).

## Operating Context

- macOS desktop, windows from 900px to 2560px wide, sidebar and inspector panes, tabs and
  splits, several windows.
- Long, focused work sessions; heavy keyboard use (command palette, tab switcher, shortcuts).
- Libraries of hundreds to thousands of sources with long titles, many authors and many tags.
- Works with Zotero (plugin sync), EndNote (import), `.bib` files, Obsidian-style Markdown
  vaults, a browser extension, a local HTTP API and a `key` command-line tool, and an AI agent
  sidebar.

## Capabilities and Constraints

- Surfaces: Home, the library (list, table, grid; filters, groups, sort), source pages, PDF
  reader, web reader, video and image viewers, notes, user databases (several views), canvas,
  systematic review, search (library and web), Inbox and feeds, tag manager, Settings
  (including Plugins, Activity, Local API, Command Line, Agent), add sheet, Zotero/EndNote
  import, onboarding, launcher, citation finder, DOCX documents.
- Plugins contribute UI through a fixed component kit and themes as token values only
  (docs/architecture/plugins.md §4); they never ship CSS.
- Theming rules are mandatory: colours only through `--kx-*` tokens, every token in light,
  dark and system-dark (apps/key-office/CLAUDE.md).
- Layout rules live in docs/design/ui-standards.md and are partly machine-checked
  (`npm run check:ui-standards`).
- Document content (PDF pages, user colours, highlights, note and canvas content, exports) is
  never re-themed.
- No packaged release yet; built from source, unsigned.

## Brand Commitments

- Name: Key. Logo: "Caret K", masters in assets/logo/ (README header: assets/readme/key-logo.svg).
- Voice: plain, precise, sentence case, no exclamation marks, no filler (inferred from the
  README and the UI standards' copy rules).
- The owner's binding bar: a premium native macOS app. Quiet, dense and consistent. Generic
  web styling (pill inputs, slide-over drawers, blurred scrims, unicode glyph icons) reads as
  scrappy. Modals are sheets or full-window modals that dim the whole window, chrome
  included. Radical redesigns are welcome.

## Evidence on Hand

- README screenshots in assets/readme/ (recorded from the real app with an invented demo
  library, apps/key-office/apps/key/scripts/screenshot-demo.cjs).
- No testimonials, customers, usage numbers or press exist in the repository; do not invent
  them.

## Product Principles

1. The library is the user's: local, inspectable, portable, round-trippable to other tools.
2. Native before novel: behave like a well-made Mac app first; add Key's own ideas inside that
   grammar.
3. Dense but calm: show a lot of a large library at once without visual noise.
4. Everything links: sources, passages, notes, canvases and reviews point at each other.
5. One way to do each thing: one shared primitive per control, menu, sheet and row.

## Accessibility & Inclusion

- Keyboard reachable everywhere, visible `:focus-visible` rings, reduced-motion honoured
  (Key's reduced-effects setting), light and dark appearance (inferred from ui-standards.md).
