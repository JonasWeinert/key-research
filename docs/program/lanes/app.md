# App lane

Queue from roadmap §2.7, in order.

- [x] S1 New tabs open next to the active tab
- [x] S10 A source opened from another source opens beside it
- [x] S11 Shortcut settings: assigned first, then the rest
- [x] S5 Wrapped titles and a hover preview in the item list
- [x] S4 Collection picker search; a default collection for imports
- [x] L11 Inline details in a narrow library tab (list, table, grid band, search hits; the Inbox keeps its own inline reading pane)
- [x] V7 Copy and paste citations everywhere (payload in the HTML when the bridge writes RTF; office paste goes through the editor's citation session; Copy link unchanged)
- [x] V8 Edit or open a cited work from any citation (Rust library.source.openAt in org.key.library: PDF page labels and outline via lopdf, headings, captions, paragraphs; EPUB contents only through indexed headings; Edit Citation and Open Cited Work sit in the Go menu until S9's Cite menu)
- [x] R21 `CommentEditor` (exported), office and media hosts (shell `renderer/comment-field.tsx` wraps it through the notes seam with a plain fallback, for the reader lane too; office-kit `HostIntegration.comments` draws it in the Word and PowerPoint Comments panes and the New Comment sheet; media annotations keep note Markdown. Word and PowerPoint files get the comment's plain text, citations as their formatted text)
  - Moved to office-media: rich Word comment content (`review.editComment`/`review.reply`/`review.newComment` with runs, hyperlinks and citation fields, through the key-docx vendor patch series) and the PowerPoint rich-comment record.
- [x] F4b (database cells) The shared text/selection menu under a title or text cell's editor while text is selected in it
- [x] S9 Menu bar (main/menubar/, one file per shell menu; manifests' `menubar/<menu>` entries resolved by the renderer against its commands and focus, so Library, Source, Annotate, Cite and Tools go with their plugin and Insert, Format and Table follow the editor in front; `ui.menubar.get`; Send To on ⌥⌘S; the menu test lists every earlier entry and fails on a shortcut given to two things. Entries carry enabled states; no command reports a checked state yet)
- [x] R21 (office panes markdown) The Word and PowerPoint Comments panes and the New Comment sheet show and send `markdown`; a deck's rich-comment records are org.key.office plugin data on its linked-file item (`main/comment-records.ts`), passed to `comment.list` as `rich` and kept from `comment.add`/`comment.reply`; a deck outside linked folders stays plain
- [x] F9 View reopen recipe (`TabRef` in shared/tab-ref.ts: one serialisable recipe per view kind, `isTabRef` for recipes from outside a window's save, `tabRefKey`; every kind says how its item is checked, so saved people, venues, topics, tags and reviews reopen through typed reads instead of raw store commands)
- [x] S2 Placement and back/forward for every tab (a link followed in place opens any kind in the tab, which keeps the previous view's TabRef in its history and steps back by reopening it; browser tabs step through their own pages first; Back and Forward lists are saved with the tab; a pinned tab's links open in a new tab beside it; link contexts (`renderer/link-contexts.ts`: notes, embedded items, Linked from) each have a setting in Settings › General › Tabs; read-only `ui.pane.history.get`, since `ui.pane.history` is already a legacy alias of `ui.pane.navigate`)
- [x] S6 Tray / menu bar extra (`main/tray.ts`: Settings › General › Show Key in the menu bar (notification area elsewhere), off by default; Quick Capture, Search Everything, recent workspaces from the launcher, Workspaces…, Quit; the icon is the logo mark drawn as a template bitmap; with it on, closing the last window keeps Key running and on Windows and Linux minimising hides a window there)
- [x] F10 Accessibility kit (`@key/design-system` a11y.tsx, reached as `renderer/a11y`: `announce()` through one polite and one assertive region drawn in App.tsx, `useRovingTabIndex`, `useListboxNav`, `FocusScope`, `useVirtualA11y`, `usePrefersReducedMotion`; `@key/plugin-ui` re-exports the pure parts, since a sandboxed plugin's nodes are focused by Key; the accessible-name check `renderer/a11y/names.ts` runs over every action specimen surface; docs/design/accessibility.md)
  - BLOCKED: needs OK — vitest-axe on the specimen pages adds dev dependencies (`vitest-axe`, `axe-core` 4.14, MPL-2.0) and a lockfile change; the accessible-name check covers the named-control part without them
- [x] S12 Sidebar and bottom bar layout, quick actions (`shared/bars.ts`: order, hidden and pins per bar, kept by the kernel with the layout, app-wide and per workspace; `quickActions` in key-plugin-api, declared by review, literature, office, notes, databases and library; `contributions/quick-actions.ts`; one Customise sheet, `theme/CustomiseBars.tsx`, from the bars' right-click menus, the View menu, the palette and inline in Settings › Appearance › Layout; Pin to Sidebar / Bottom Bar on palette rows; `ui.layout.get`, `ui.layout.set`, `ui.quickActions.list`, `ui.pin.add`, `ui.pin.remove`. Performance overview has no quick action: Key has no such view yet)
- [ ] S7 Tab groups, bookmarks, sets
- [ ] S8 Search across all workspaces — moved to office-media
- [ ] L4 History (UI) — moved to office-media
- [ ] R8 All highlights (UI) — moved to reader
- [ ] R9 · I1 Promote to idea; Ideas — moved to reader
- [ ] L3 Reading progress and lists — moved to office-media
- [ ] L10 Discovery map (view)
- [ ] X1 Screen-reader experience (shell part)
