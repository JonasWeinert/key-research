// The library's entries in the item context menu (`item/context`, the shell's item-menu.ts):
// an entity's Search library and Open overview, Rename file… for whole sources, and Move to
// Trash. They leave with the library while it is off.
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { libraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { openFileRename } from "../../../apps/key-office/apps/key/src/renderer/export-events";
import { contributeMenu } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { itemWhenContext, ONE_ENTITY, type ItemMenuContext } from "../../../apps/key-office/apps/key/src/renderer/item-menu";
import { openOverview, searchEntity, type EntityRef } from "./entity-ui";

const entityOf = ({ items }: ItemMenuContext): EntityRef => ({ kind: items[0].item.kind as EntityRef["kind"], id: items[0].item.id, name: items[0].title });

// Open: an entity offers its two choices instead of Open.
contributeMenu<ItemMenuContext>("org.key.library", { menu: "item/context", action: "entity.search", title: "Search library", icon: "search", group: "open", order: 0, when: ONE_ENTITY }, { run: (cx) => searchEntity(entityOf(cx), cx.from), shortcut: false });
contributeMenu<ItemMenuContext>("org.key.library", { menu: "item/context", action: "entity.overview", title: "Open overview", icon: "external", group: "open", order: 1, when: ONE_ENTITY }, { run: (cx) => openOverview(entityOf(cx)), shortcut: { key: "↩" } });

// Rename files, for whole sources (Export highlights is Share's).
contributeMenu<ItemMenuContext>("org.key.library", { menu: "item/context", action: "item.renameFiles", title: "Rename file…", icon: "pen", group: "copy", order: 3, when: "selection.wholeSources > 0" }, {
  label: (cx) => (itemWhenContext(cx)["selection.wholeSources"] === 1 ? "Rename file…" : "Rename files…"),
  run: ({ items, workspaceId }) => openFileRename({ workspaceId, ids: items.filter(({ item }) => item.kind === "source" && !item.anchor).map(({ item }) => item.id) }),
  shortcut: false,
});

// "Move to Trash" for whole sources (they can be restored) and notes (after asking).
contributeMenu<ItemMenuContext>("org.key.library", { menu: "item/context", action: "item.trash", title: "Move to Trash", icon: "trash", group: "trash", order: 0, when: "selection.trashable && workspace.invoke" }, {
  label: ({ items }) => {
    const notes = items.filter(({ item }) => item.kind === "note").length;
    return notes ? (items.length > 1 ? `Delete ${items.length} items…` : "Delete note…") : "Move to Trash";
  },
  shortcut: false,
  run: async ({ items, workspaceId: ws }) => {
    const workspaceId = ws!;
    const sources = items.filter(({ item }) => item.kind === "source").map(({ item }) => item.id);
    const notes = items.filter(({ item }) => item.kind === "note").map(({ item }) => item.id);
    if (notes.length && !window.confirm(notes.length === 1 ? "Delete this note? This cannot be undone." : `Delete ${notes.length} notes? This cannot be undone.`)) return;
    if (sources.length) await libraryAction("library.source.trash", { workspaceId, ids: sources, trashed: true });
    for (const id of notes) await libraryAction("note.delete", { workspaceId, id });
    window.dispatchEvent(new Event("key:notes-changed"));
    libraryChanged();
    if (sources.length)
      toast(sources.length === 1 ? "Moved to Trash" : `Moved ${sources.length} sources to Trash`, () =>
        void libraryAction("library.source.trash", { workspaceId, ids: sources, trashed: false }).then(() => libraryChanged()),
      );
  },
});
