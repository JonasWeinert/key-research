# Behaviour changes

One section per merge into main, newest first. The merge gate (`node scripts/merge-gate.mjs`,
step `behaviour-changes`) fails when the branch being merged has no section here.

Write what a person using Key will notice: a control that moved, a default that changed, a
flow that now asks or no longer asks, something that looks different. Plain, short sentences.
If nothing visible changed, write `None.` under the heading.

Format:

```markdown
## wave/my-branch (2026-12-04)

- Settings › Appearance: density moved below the theme tiles.
- New notes open with the cursor in the title.
```

The heading starts with the branch name, then the date of the merge.

## roadmap/integration (2026-12-06)

- Shortcuts: Send To moved from ⇧⌘S to ⌥⌘S. Look Up Selection is ⇧⌘E; Read Aloud is ⌥⌘R.
- The menu bar is rebuilt: Library, Source, Annotate, Cite and Tools menus come from their
  plugins, and Insert, Format and Table follow the editor in front. Window › Tab Groups lists the
  window's groups.
- Tabs: new tabs open next to the active one (a setting picks the end instead). Links can open in
  the same tab, and every tab has back and forward. Tabs can be grouped, bookmarked and saved as
  sets.
- Key can stay in the menu bar (Settings › General; off by default).
- The sidebar and the bottom bar can be reordered, items hidden, and quick actions pinned.
- Search can cover all workspaces; a hit from another workspace opens in its window.
- PDF reader: settings to turn off citation hover cards and link marks; the default zoom fits the
  page height; zoom and position are remembered after a restart; a two-page view; your own
  highlight colours; underline and strikethrough; bookmarks; resizable highlights; an editable
  outline; pen and area annotations; Read Aloud; a dictionary Look Up; text recognition for
  scanned PDFs; and an export of the PDF with the annotations written into it. An open PDF
  reloads when its file changes, and highlights move with the text.
- Comments in the readers, media, and Word and PowerPoint use the notes editor (⌘↩ saves).
- New: EPUB books, KOReader highlight import and a "Send to device" folder, a Highlights view
  that filters and exports with citations, Ideas (promote a highlight to an idea), reading lists
  and a reading-progress column, a Discovery Map of a citation network, automations (auto-add
  rules are now automations), and history views with roll back.
- Library: new item types, field order per type, an original title, books split into chapters,
  metadata rules and journal abbreviations, a nested folder imported as collections, and a
  default collection for imports.
- Databases: column roles and unique keys, several tables in one database, a Tasks view across
  databases, shared types, and templates that add linked rows to each new row.
- Media: transcription can go to a plugin you pick. A plugin you install from a file is checked
  every time it loads and stays off if it has changed; its install sheet says it isn't signed.
- Screen readers: reading mode is a reading view, highlights are keyboard buttons, and changes
  are announced.

## wave/wp7-review-specimens (2026-12-05)

- Review screening: a decision key pressed while the next record is still loading is ignored.
  Before, it decided the record that was loading, unseen.
- Library: after undoing a review's link change from the library (⌘Z), redo (⇧⌘Z) works again.
- Developers: the merge gate has a `golden` step; the review screens are in the golden set.

## wave/hardening (2026-12-04)

- None for people using Key. Developers get the merge gate (`scripts/merge-gate.mjs`), the
  capability ledger, the test quarantine, the core-flows smoke and GitHub CI.
- The browser extension's specimen captures its redesigned settings page again.

## wave/closeout-decisions (2026-12-04)

The closeout integration: kernel-gaps, events-sched, ledger-render, review-closeout,
known-bugs, hardening, themes-closeout, agent-closeout, refsync-closeout and
citation-portability.

- Every action is now reachable through the local API, MCP and CLI. Person-only, shell-only,
  sealed and permission-changing actions ask you first instead of being refused.
  `plugin.data.*` is granted per plugin.
- Settings › Local API edits an existing client's grant. Settings › Plugins lists site access
  and plugin secrets.
- Settings › Appearance has Fonts: font packages and the Mac's installed fonts, per role.
  Density now moves every fixed row and control height.
- Zotero: choose the Key Sync plugin or the Zotero Web API, never both. Sync conflicts are
  listed in Settings › Zotero.
- Documents keep their Zotero, Mendeley, EndNote or Word citations on save. Decks can be
  exported with plain citations.
- Agent: real model and command lists, edit and resend, per-file revert, and revoking
  thread rules.
- Reader: hidden readers trim tiles, there's a pinch preview, and no tiles start during a
  fast fling.
- Library: "Clean up fields", duplicate review, ISBN add, site icons on title-only results.
- Review: ROBINS-I suggestions, JBI checklists, PRISMA other-methods column, and rollups
  feeding analyses.
- Vim: `cw` is one undo step, `j`/`k` move by visual line, and Office has a block caret.
