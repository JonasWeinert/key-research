# In-app help, tutorials and tips: decisions

Status: **approved on 5 December 2026, not scheduled.** To be revisited once the essential
features are built (roadmap H1). Implement only when asked. The mocks stay as they are.

- [index.html](index.html): the clickable prototype. The bar at the top switches between the
  Help tab and overlay cards, the layout of each, when tips appear, and light or dark. Notes
  and the recommendation sit under the window. All copy and release notes are samples.
  Deep links: `index.html#mode=overlay&ov=tour&theme=dark`, `#tab=article&article=find`.

Today Key has plugin help topics (`contributes.help`, drawn as a sheet by
`apps/key-office/apps/key/src/renderer/contributions/help.tsx`) and a first-run welcome
(`Onboarding.tsx`). Both stay: topics still come from each plugin's `ui/help.ts`, and a demo is
an optional extra on a topic.

## Approved

- **Who it is for.** Newcomers and existing users equally.
- **One Help tab.**
  - **What's new** is its front page after an update: one lead change with a large demo, a few
    more beside it, then the small print.
  - **Lessons** are the guide: a rail of topics, one lesson at a time, the demo and its steps in
    step. The checklist becomes the "Start here" group at the top of the rail; the gallery
    becomes the search results.
  - **Articles** ("Guides") tell a longer workflow in parts. A trail at the top follows your
    reading and jumps to any part. Each part has its reasoning, the lesson's demo with its
    steps, an optional note, "Try this part in my library", and a closing "You now have" line.
- **Overlay cards appear in context.** A card may appear on its own the first time you reach a
  feature, anchored to it. Limits from the prototype's notes: one per session at most, never
  while reading or typing, and one switch turns them all off.
  - **Sheet**: once per release at launch, three items at most, dims the whole window.
  - **Coach mark**: anchored to one control.
  - **Corner card**: what "Show me in my library" opens, so a lesson continues in the real
    window without blocking it.
  - **Guided tour**: available from Help, never started unasked.
- **The Help button in the status bar is contextual.** Clicking it opens the help most relevant
  to what you are looking at, as a carousel when there is more than one item. The carousel
  always carries a clear way to the general Help tab.
  - The prototype still shows the earlier design here (a small menu, and "1 tip for this view"
    when tips were set to "Only when asked"). Build the carousel, not the menu.
- **Pictures are drawn mini-demos**, with a moving cursor, camera zooms, typing and key presses.
  - They are HTML scenes built from Key's own tokens, so they follow the theme and accent. Full
    SVG was considered and set aside: it has no text layout, so it copes worse with fonts and
    translation.
  - Hardening, already in the prototype: the stage scales in CSS alone, scene text is pinned so
    lines break the same everywhere, a missing target skips its step, and `checkDemos()` checks
    every script against its scene on load.
  - A demo is scripted once and used in the lesson, the article and the overlays.

## Open for the revisit

- How "most relevant" is decided for the Help button. A proposal, not a decision: topics declare
  the views and selections they belong to, the way menu contributions declare `when`.
- Which form the Help button's carousel takes: the sheet's carousel, or the lighter corner card.
- Where the "show tips as I work" switch lives once the menu is gone (Settings, and the
  carousel's footer, are the candidates).
- Real copy. The sample articles assume typing `@` inserts a citation; today's help text only
  says "Insert citation".
- CSS-only scaling was confirmed in the installed Chrome, not in the Chromium that Key's
  Electron ships.
