# Settings redesign: mockup

Status: **mockup for review, 6 December 2026. Nothing is decided or built.**

- [index.html](index.html): the clickable mockup, with made-up data. Switches at the top change
  the theme and the section icons (plain, or Pearl / Graphite tiles).

What it proposes, against today's two settings popovers (`renderer/Settings.tsx`,
`WorkspaceSettings.tsx`, pages registered in `settings-catalog.ts`):

- Settings takes the whole window. Its sidebar lists the sections, with Back to the workspace
  at the top (Esc).
- One view for Key's settings (this Mac) and the open workspace's settings, under two headings.
- Section icons are Key's own icons without coloured tiles.
- Sections are reordered and some are split or merged; the table under the mockup says where
  each of today's pages went. Every setting of today has a place.
- Search finds single settings and jumps to the row.

The icons are inlined from `assets/icons/key-icons.json`.
