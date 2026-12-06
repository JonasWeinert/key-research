// R21: PowerPoint comments' rich form. A deck's file keeps plain comments; key-office answers
// `comment.add` and `comment.reply` with `{rich: {collection, id, data}}` to keep, and takes the
// kept records back on `comment.list` (pptx/src/comments.rs). They are org.key.office's plugin
// data (manifest `data`, collection `comments`, item-scoped): kept on the deck's linked-file item,
// read and written here as the plugin itself. A deck outside the workspace's linked folders has
// no item: its comments stay plain.
import { relative, sep } from "node:path";
import type { MainPluginContext } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { unwrapActionReply } from "../../../apps/key-office/apps/key/src/shared/actions";

const ID = "org.key.office";
const COLLECTION = "comments";

export interface RichComment { markdown: string; text: string }
interface Folder { id: string; path: string }

/** The linked folder holding `path` and the path inside it ("/" separated), if any. */
export function inFolder(folders: readonly Folder[], path: string): { folderId: string; path: string } | undefined {
  for (const folder of folders) {
    const rel = relative(folder.path, path);
    if (rel && !rel.startsWith("..") && !rel.startsWith(sep) && !/^[a-zA-Z]:/.test(rel)) return { folderId: folder.id, path: rel.split(sep).join("/") };
  }
  return undefined;
}

export function registerCommentRecords(context: Pick<MainPluginContext, "ipc" | "catalogue">): () => void {
  // Plugin data is read and written as the plugin itself; finding the deck's item takes its path,
  // which a plugin caller never passes (plugins name files by handle), so Key looks it up.
  const run = async <T>(name: string, params: Record<string, unknown>) => unwrapActionReply(await context.catalogue.replyAs({ kind: "plugin", pluginId: ID }, name, params)) as T;
  const look = async <T>(name: string, params: Record<string, unknown>) => unwrapActionReply(await context.catalogue.reply(name, params)) as T;
  const items = new Map<string, Promise<string | undefined>>();
  const itemOf = (workspaceId: string, path: string) => {
    const key = `${workspaceId}\n${path}`;
    if (!items.has(key)) {
      const found = (async () => {
        const at = inFolder(await look<Folder[]>("library.folder.list", { workspaceId }), path);
        if (!at) return undefined;
        const file = await look<{ id?: string } | null>("library.file.at", { workspaceId, ...at });
        return file?.id;
      })();
      // A failed lookup is asked again next time.
      found.catch(() => items.delete(key));
      items.set(key, found);
    }
    return items.get(key)!;
  };
  context.ipc.handle("key:office-comment-records", async (_event, op: unknown, workspaceId: unknown, path: unknown, record?: unknown) => {
    if (typeof workspaceId !== "string" || typeof path !== "string" || !path) throw Error("Name the workspace and the deck");
    const item = await itemOf(workspaceId, path);
    if (op === "list") {
      if (!item) return {};
      const out: Record<string, RichComment> = {};
      let cursor: string | undefined;
      do {
        const page = await run<{ records: { id: string; data: RichComment }[]; cursor?: string | null }>("plugin.data.record.list", { workspaceId, collection: COLLECTION, itemId: item, limit: 500, ...(cursor ? { cursor } : {}) });
        for (const r of page.records) out[r.id] = r.data;
        cursor = page.cursor ?? undefined;
      } while (cursor);
      return out;
    }
    if (op === "put") {
      const r = record as { collection?: unknown; id?: unknown; data?: unknown } | undefined;
      if (!item || r?.collection !== COLLECTION || typeof r.id !== "string") return false;
      await run("plugin.data.record.put", { workspaceId, collection: COLLECTION, id: r.id, item: { kind: "file", id: item }, data: r.data });
      return true;
    }
    throw Error("Unknown comment records operation");
  });
  return () => context.ipc.removeHandler("key:office-comment-records");
}
