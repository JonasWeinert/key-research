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
