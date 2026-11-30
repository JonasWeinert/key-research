# Product

<!-- impeccable:product-schema 1 -->

<!-- Written by `impeccable init` on 2026-11-30 without an interview: every fact below is
inferred from the repository (README.md, docs/, apps/key-office/CLAUDE.md, the owner's recorded
preferences) and marked "(inferred)" where the repository states it only indirectly. -->

## Platform

web

The renderer is web technology (React in Electron), but the product ships only as a macOS
desktop app for Apple silicon and is judged against native macOS apps, not websites. Treat
desktop macOS conventions (sheets, source lists, NSMenu-style menus, toolbars, the system font,
light/dark/system appearance) as the platform's grammar.

## Users

- Researchers who work with academic literature: doctoral students, academics and research
  staff writing papers, theses and systematic reviews (inferred from the feature set:
  citations, CSL styles, reviews, database search, Zotero/EndNote import).
- They spend long sessions in the app: reading PDFs, highlighting, taking notes that cite
  sources, organising a library of hundreds to thousands of sources, and running structured
  reviews.
- Many arrive from Zotero or EndNote and keep using them alongside Key for a while.

## Product Purpose

Key is an open-source reference manager, PDF reader and notes app for macOS. Papers,
highlights, notes, canvases, databases and reviews live in one local library that is
searchable by words and by meaning. Success is that a researcher can read, annotate, connect
and cite the literature they work with in one place, without the library leaving their Mac.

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

- Name: Key. Logo: assets/readme/key-logo.svg.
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
