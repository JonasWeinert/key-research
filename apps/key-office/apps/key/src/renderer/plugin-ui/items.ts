// What a plugin's tree names by item, drawn by the shell (plugins.md §4.1): `ItemRow.itemId` and
// `Image.src: "item:…"`. Any kind is named by its link (`key://note/<id>`, `key://file/<id>`…); a
// bare id is a source, as before. The shell reads the item and draws it for the person; the
// plugin never receives what is read. Only a plugin whose manifest asks to read items (a
// required `itemsRead`) gets rows filled in; any other sees "Item" and no thumbnail.
import type { Manifest } from "@key/plugin-api";
import { describeItem, shellContext, type ItemInfo } from "../item-actions";
import { itemFromHref, type ItemLink } from "../item-link";
import type { Invoke } from "../library-api";
import type { IconName } from "../icons";
import { thumbnail } from "../thumbnails";

/** An item a plugin names: a `key://<kind>/<id>` link, `item:<link or id>`, or a source's id. */
export function pluginItem(ref: string): ItemLink | null {
  const raw = ref.startsWith("item:") ? ref.slice(5) : ref;
  if (!raw || raw.length > 2048) return null;
  if (raw.startsWith("key://")) return itemFromHref(raw);
  return /^[\w.:-]+$/.test(raw) ? { kind: "source", id: raw } : null;
}

/** Whether the manifest asks (not optionally) to read items. */
export const readsItems = (permissions: Manifest["permissions"] | undefined) =>
  (permissions ?? []).some((p) => (p as { kind?: string; optional?: boolean }).kind === "itemsRead" && !(p as { optional?: boolean }).optional);

const invoke: Invoke = (command, args, workspaceId) => {
  const run = shellContext().invoke;
  return run ? run(command, args, workspaceId) : Promise.reject(new Error("The window is not ready"));
};

export interface PluginItemRow { title: string; subtitle?: string; icon?: IconName }

/** Reads an ItemRow's item for a plugin that may read items. */
export const pluginItemReader = (workspaceId: string, permitted: boolean, describe: (workspaceId: string, item: ItemLink) => Promise<ItemInfo> = (w, i) => describeItem(invoke, w, i)) =>
  async (ref: string): Promise<PluginItemRow | null> => {
    const item = pluginItem(ref);
    if (!item) return null;
    if (!permitted) return { title: "Item", subtitle: "The plugin may not read items" };
    try {
      const info = await describe(workspaceId, item);
      return { title: info.title, ...(info.subtitle ? { subtitle: info.subtitle } : { subtitle: info.kindLabel || undefined }), icon: info.icon };
    } catch {
      return null;
    }
  };

/** An `Image.src` of `item:…`: the item's thumbnail (a source's or a file's first page). */
export const pluginItemThumbnail = (workspaceId: string, permitted: boolean, describe: (workspaceId: string, item: ItemLink) => Promise<ItemInfo> = (w, i) => describeItem(invoke, w, i), draw: (path: string) => Promise<string | null> = (path) => thumbnail(path, 360)) =>
  async (src: string): Promise<string | null> => {
    if (!permitted || !src.startsWith("item:")) return null;
    const item = pluginItem(src);
    if (!item) return null;
    const info = await describe(workspaceId, item).catch(() => null);
    const path = info?.file && !info.file.missing ? info.file.path : info?.source?.filePath;
    return path ? draw(path) : null;
  };
