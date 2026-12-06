// org.key.reading in the renderer (docs/architecture/plugin-packages.md): loaded by the shell from
// the packages' ui/index.tsx, never imported. The reading list's pieces the library draws through
// the seam `org.key.reading.status`: the status control (rows, a source's bar, a selection), a
// source's reading summary, and the library's To read and Recently read views. Switched off, all
// of it goes at once (the library shows a source's status as plain text) and comes back when it
// is switched on. Reading lists (roadmap L3): the library's Reading lists view and the item
// menu's Add to reading list….
import { contributeMenu, type PaletteContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import type { ItemMenuContext } from "../../../apps/key-office/apps/key/src/renderer/item-menu";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { ReadingUi } from "./api";
import { ReadingStatusControl, SourceStatus, SourceSummary } from "./reading-ui";
import { ProgressCell } from "./progress-cell";
import { addToReadingListMenu, newListWith, ReadingListsView } from "./lists-ui";
import { listCount, onListsChanged } from "./lists-model";

const OWNER = "org.key.reading";

provideSeam<ReadingUi>(OWNER, "org.key.reading.status", {
  StatusControl: ReadingStatusControl,
  SourceStatus,
  SourceSummary,
  views: [
    ["toread", "To read"],
    ["recent", "Recently read"],
    ["lists", "Reading lists"],
  ],
  ListsView: ReadingListsView,
  listCount,
  onListsChanged,
  ProgressCell,
  addToListMenu: addToReadingListMenu,
});

const wholeSources = ({ items }: ItemMenuContext) => items.filter(({ item }) => item.kind === "source" && !item.anchor).map(({ item }) => item.id);
const anchorOf = (from?: Element | null) => from?.getBoundingClientRect() ?? new DOMRect(window.innerWidth / 2 - 130, window.innerHeight / 3, 0, 0);

// The item menu's Add to reading list… opens a menu of the lists, then New list… (one holding the
// sources right-clicked). The palette's New reading list… makes an empty one.
contributeMenu<ItemMenuContext>(OWNER, { menu: "item/context", action: "reading-list-add", title: "Add to reading list…", icon: "readingList", group: "send", order: 4, when: "selection.wholeSources > 0 && workspace.open" }, {
  label: (cx) => (wholeSources(cx).length > 1 ? `Add ${wholeSources(cx).length} to reading list…` : "Add to reading list…"),
  keywords: "reading list queue read later order",
  run: (cx) => cx.workspaceId && addToReadingListMenu(cx.workspaceId, wholeSources(cx), cx.from).catch((e) => toast(String(e))),
  shortcut: false,
});
contributeMenu<PaletteContext>(OWNER, { menu: "palette", action: "reading-list-new", title: "New reading list…", icon: "readingList", order: 91, when: "workspace.open" }, {
  keywords: "reading list queue read later order",
  run: ({ workspaceId }) => workspaceId && newListWith(workspaceId, [], anchorOf()).catch((e) => toast(String(e))),
});
