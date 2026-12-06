# Accessibility

Key is used with a keyboard, a screen reader, larger text and reduced motion. Every control can be
reached and operated from the keyboard, every control has a name a screen reader can say, and state
changes that happen out of sight are announced. This page says which tools to use. The rules for
size and spacing are in `ui-standards.md`.

## The kit

The kit is in `@key/design-system` (`packages/design-system/src/a11y.tsx`, with the pure parts in
`a11y-core.ts`). The app's renderer imports it from `renderer/a11y`. `@key/plugin-ui` re-exports the
pure parts for sandboxed plugins. Their kit nodes are drawn by Key, which handles focus and
announcements for them.

| Part | Use it for |
| --- | --- |
| `announce(message, { assertive })` | Saying what changed out of sight: "3 sources added", "Saved", a search's hit count. Use `assertive` only for something that must interrupt, such as an error or a lost connection. Announcements go through the app's two live regions (`LiveRegions`, drawn once in `App.tsx`). Never add another `aria-live` region for a message. |
| `useRovingTabIndex(count, { orientation, loop })` | Toolbars, tab strips, segmented controls and menus: one tab stop for the group, with the arrows, Home and End moving between items. |
| `useListboxNav({ id, count, labels, onActivate })` | Lists you choose from (pickers, autocomplete, the command palette). Focus stays on the list, and `aria-activedescendant` names the current option. Typing jumps to a label. Enter or Space activates the option. |
| `FocusScope` | Sheets, popovers and anything modal. Tab stays inside, the first control takes focus, and focus goes back to where it came from on close. |
| `useVirtualA11y(count, kind)` | Virtual lists and tables, where only some rows are in the DOM. A list row gets `aria-setsize` and `aria-posinset`. A grid row gets `aria-rowindex`, and the grid gets `aria-rowcount`. |
| `usePrefersReducedMotion()` | Motion drawn in script. CSS motion honours `prefers-reduced-motion` in the stylesheet. Waits and progress come from the motion set, which already honours it. |
| `rovingNext`, `typeahead`, `virtualA11y` | The pure functions behind the hooks, for code that is not React. |

## Names

Every control needs an accessible name. It can come from visible text, `aria-label`,
`aria-labelledby`, a `<label>`, alt text, or, as a last resort, `title`. An icon button always gets
`aria-label`, and its tooltip uses the same words.

`renderer/a11y/names.ts` (`unnamedControls`) finds controls that have no name. The specimen tests
run it over every surface they draw (`action-specimen.test.tsx`, `action-controls-specimen.test.tsx`).
Those surfaces are drawn from the actions behind their controls, so a control added without a name
fails the test.

## Checklist for new UI

- Every control can be reached with Tab or the group's arrows. No action is mouse-only: a
  drag has a menu command too.
- A focused control has a visible focus ring (`--kx-focus-width` and `--kx-focus-offset`; never `outline: none`
  without a replacement).
- A state shown only by colour is also given as text or an icon (a highlight's colour has its
  name, and a failed row says that it failed).
- A change out of sight is announced. A change in view is not announced again.
- A modal layer is a `FocusScope`, and Escape closes it.
- Motion honours reduced motion.

## System settings and long work

- **Increase Contrast** (`prefers-contrast: more`) strengthens secondary text, lines, fills and
  field edges over any theme. **Forced colours** map the UI to the system's colours, with edges
  and outlines in place of shadows and tints. Both are in `native.css`; document content keeps
  its own colours.
- **Long background jobs** are spoken: a plugin's job that runs 10 seconds or more is announced,
  and so is its end (`renderer/long-jobs.ts`, from the scheduler's ledger). Only the focused
  window speaks.
