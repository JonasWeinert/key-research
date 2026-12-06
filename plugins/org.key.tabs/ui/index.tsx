// org.key.tabs in the renderer (docs/architecture/plugin-packages.md): loaded by the shell from
// the packages' ui/index.tsx, never imported. Bookmarks for any tab and saved sets of tabs (S7):
// Bookmark Tab in a tab's menu (`tab/context`) and the palette, the Tab Bookmarks… and Tab Sets…
// sheets, and their Window menu entries (the manifest's `menubar/window`). The records are the
// plugin's own (key-tabs); what a tab is, is the shell's TabRef.
import { contributeMenu, PALETTE_LEAD, type PaletteContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { contributeHost } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import type { TabMenuContext } from "../../../apps/key-office/apps/key/src/renderer/tab-menu";
import { bookmarkTab } from "./api";
import { openTabsSheet, TabsSheetsHost } from "./TabsSheets";

const OWNER = "org.key.tabs";

const bookmark = (workspaceId: string | undefined, tabId?: string) => {
  if (!workspaceId) return;
  void bookmarkTab(workspaceId, tabId).then(
    (b) => toast(`Bookmarked ${b.title}`, undefined, { label: "Show Bookmarks", run: () => openTabsSheet({ kind: "bookmarks", workspaceId }) }),
    (e) => toast(String(e instanceof Error ? e.message : e)),
  );
};

contributeHost(OWNER, { id: "tabs-sheets", slot: "app.start", order: 60 }, { render: () => <TabsSheetsHost /> });
contributeMenu<TabMenuContext>(OWNER, { menu: "tab/context", action: "tabs.bookmark-tab", title: "Bookmark Tab", icon: "bookmark", group: "keep", order: 0, when: "workspace.open" }, {
  run: ({ workspaceId, tabId }) => bookmark(workspaceId, tabId),
});
contributeMenu<PaletteContext>(OWNER, { menu: "palette", action: "tabs.bookmark-tab", title: "Bookmark tab", icon: "bookmark", group: PALETTE_LEAD, order: 90, when: "workspace.open" }, {
  keywords: "bookmark tab keep save favourite",
  run: ({ workspaceId }) => bookmark(workspaceId),
});
contributeMenu<PaletteContext>(OWNER, { menu: "palette", action: "tabs.bookmarks", title: "Tab bookmarks…", icon: "bookmark", group: PALETTE_LEAD, order: 91, when: "workspace.open" }, {
  keywords: "bookmarks tabs open",
  run: ({ workspaceId }) => workspaceId && openTabsSheet({ kind: "bookmarks", workspaceId }),
});
contributeMenu<PaletteContext>(OWNER, { menu: "palette", action: "tabs.save-set", title: "Save tabs as a set…", icon: "tabs", group: PALETTE_LEAD, order: 92, when: "workspace.open" }, {
  keywords: "tab set save session group window",
  run: ({ workspaceId }) => workspaceId && openTabsSheet({ kind: "sets", workspaceId, save: true }),
});
contributeMenu<PaletteContext>(OWNER, { menu: "palette", action: "tabs.sets", title: "Tab sets…", icon: "tabs", group: PALETTE_LEAD, order: 93, when: "workspace.open" }, {
  keywords: "tab sets sessions open restore",
  run: ({ workspaceId }) => workspaceId && openTabsSheet({ kind: "sets", workspaceId }),
});
