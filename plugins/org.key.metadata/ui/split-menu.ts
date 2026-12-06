// "Split into chapters…" in the item menu (roadmap L7): a book's chapters, from its PDF's
// contents or Crossref, added as chapter references of their own (`library.source.split`).
// One undo takes them away again. It leaves with org.key.metadata while it is off.
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { contributeMenu } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import type { ItemMenuContext } from "../../../apps/key-office/apps/key/src/renderer/item-menu";
import { libraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { metadataAction } from "./actions";

export async function splitIntoChapters(workspaceId: string, id: string, title: string): Promise<void> {
  const found = await metadataAction("library.source.split", { workspaceId, id, preview: true });
  if (!found.chapters.length) {
    toast(`No chapters found for “${title}” in its PDF's contents or in Crossref`);
    return;
  }
  const where = found.from === "pdf" ? "its PDF's contents" : "Crossref";
  if (!window.confirm(`Add ${found.chapters.length} chapters of “${title}” from ${where}?\n\n${found.chapters.map((c) => c.title).join("\n")}`)) return;
  const added = await metadataAction("library.source.split", { workspaceId, id, chapters: found.chapters });
  libraryChanged();
  const skipped = added.skipped.length ? ` (${added.skipped.length} already there)` : "";
  toast(added.ids.length === 1 ? `Added 1 chapter${skipped}` : `Added ${added.ids.length} chapters${skipped}`, added.ids.length ? () => void libraryAction("history.undo", { workspaceId }).then(() => libraryChanged()) : undefined);
}

contributeMenu<ItemMenuContext>("org.key.metadata", { menu: "item/context", action: "item.splitChapters", title: "Split into chapters…", icon: "bookChapter", group: "copy", order: 4, when: "selection.wholeSources == 1 && selection.count == 1 && workspace.invoke" }, {
  run: ({ items: [first], workspaceId }) => void splitIntoChapters(workspaceId!, first.item.id, first.title).catch((e) => toast(String(e))),
  shortcut: false,
});
