# @key/docx-ui: module map

Everything lives in `apps/key-office/packages/docx-ui/src`. The seams are `engine/protocol.ts` (host
contract), `engine/client.ts`, `host/integration.ts` (what Key supplies) and
`state/editor.ts` (shared state, dialog/pane/`ui.*` registries). Change those additively.
A host can draw panes itself (`HostIntegration.panes`, by pane id, in the editor's pane column)
and the card over cited works (`CitationProvider.showWork`); both read and drive the document's
citations through `citationsApi(editor)` (`citations/api.ts`). Key draws the Citations pane and
the card with its readers' reference list and citation card; the built-in ones stay for the dev
harness and hosts without them.

A host that manages files itself (Key) sets `HostIntegration.file`: no File tab, and every File
page request goes to it first (`backstage/host-file.ts`); a page it hands back shows alone.

| Folder | Owner area | What |
|---|---|---|
| `engine/` | shared | Protocol types, client, WebSocket transport (dev) |
| `state/` | shared | `EditorController`, registries, hooks |
| `canvas/` | Canvas | `DocumentView`: virtual page list, tile cache, caret/selection/handles overlays, pointer, scroll/zoom, rulers, `InputSink` (hidden textarea: typing, IME, clipboard, keys) |
| `ribbon/` | Ribbon | Tabs, groups, controls (buttons, split buttons, toggles, galleries, font/size boxes, colour pickers), contextual tabs, Quick Access Toolbar, keytips (Alt/⌥ badges), mini toolbar, context menus, status bar, command search ("Tell me") |
| `icons/` | Ribbon | Key-style icon set for every ribbon command |
| `dialogs/` | Dialogs A/B | One file per dialog, registered with `registerDialog` |
| `panes/` | Dialogs B | Navigation, Styles, Comments, Reviewing, Selection, Proofing, Thesaurus… (`registerPane`) |
| `backstage/` | Dialogs B | File: New, Open, Info, Save As, Export (PDF), Print, Options |
| `citations/` | Citations | `@` trigger (several works with `;`), finder bridge, citation bubble, hover cards, the Citations pane (origins, library status, add to library/Inbox, convert with or without adding, document-only `doc:` works), bibliography, refresh, References › Citations group |
| `DocxEditor.tsx` | Canvas | Top-level component composing the above |
| `index.ts` | shared | Public exports |

## Fidelity reference

The egui front end in `crates/ui-egui/src` is the behavioural reference: `ribbon/*.rs` for tabs,
groups and controls; `dialogs/*` for dialogs; `canvas/*` for pointer and caret behaviour;
`keys.rs` for keyboard handling; `app/commands.rs` for `ui.*` commands. Port behaviour, not
look: the look is Key's (tokens from Key's `native.css`, Key's design-system controls, icons in
Key's glyph style), while the ribbon's layout stays close to Word's for familiarity.
