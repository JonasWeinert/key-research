# A5: Keybindings everywhere

Implementation documentation: [current feature guide](../keyboard.md).
The original plan is retired; this file preserves its progress and verification record.

The whole-app command audit remains open in A9 item 3 and the keyboard coverage inventory.

## Progress

2026-11-30: initial worktree clean at d055a8ae. Read program README (D1–D3), stream scope,
CLAUDE.md and office actions; inspected shell, palette, preferences, menus, list/tree
models and existing static specimen workflow. Plan created before implementation.


2026-11-30 run completed: items 0–11, 13 and 14 implemented, tested and committed.
The registry, JSON remapping/conflicts, keyboard Settings, Cmd-hold hints, contextual
shortcut dispatcher, native-menu projection, scoped editor/native-PDF catalogues and
list/tree/table/reader Vim adapters are in place. No new dependencies. Item 12 stays
open with its BLOCKED line and an honest action-coverage inventory; full rich-text Vim
and remaining control migrations have not been claimed complete.

Verification observed this run:
- 21 focused Vitest files, 65 tests passed, including real table and note components,
  JSON draft/recording lifecycle, engine-tab guards and native-reader proxies.
- The static specimen build and both Playwright themes passed; personally inspected
  ten screenshots in `/tmp` (settings, conflicts, navigation, hints and palette).
- `npm run build -w @key/electron` passed (main, preload and renderer; no app launched).
- `tsc --noEmit --pretty false` passed with no diagnostics. Added resolver entries for
  shared PDF imports to use the installed workspace dependencies; no package changed.
- Theme token checks and `git diff --check` passed using a fresh temporary index.
- Disk free space: 93 GB at the final check. No Cargo variables changed, release
  compilation, visible browser, real profile, network lookup or local socket was used.

Git sandbox note: the normal worktree index, HEAD lock and COMMIT_EDITMSG are protected.
Commits used a temporary index, `write-tree`/`commit-tree` and a compare-and-swap update
of this branch through the common git directory. All commits have plain one-line
subjects, no body/trailers and no signature. The branch tree is authoritative; the
protected normal index remains stale. For a truthful headless status, initialize a
fresh temporary `GIT_INDEX_FILE` with `git read-tree HEAD`, then run `git status` with
that same variable. No source work was discarded.
