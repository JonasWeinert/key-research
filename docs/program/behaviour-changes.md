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

## wave/hardening (2026-12-04)

- None for people using Key. Developers get the merge gate (`scripts/merge-gate.mjs`), the
  capability ledger, the test quarantine, the core-flows smoke and GitHub CI.
- The browser extension's specimen captures its redesigned settings page again.
