// Canvases as items of the workspace (the `org.key.canvas.items` seam, api.ts): listing,
// creating, renaming, deleting with undo, duplicating, sending items as cards, and describing a
// canvas for previews. An open canvas takes sent items itself (registerCanvasTarget), so a send
// reaches its editor rather than racing it through the store.
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import type { DraggedItem } from "../../../apps/key-office/apps/key/src/renderer/item-links";
import type { ItemInfo } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import type { ItemLink } from "../../../apps/key-office/apps/key/src/renderer/note-editor";
import type { CanvasItems } from "./api";
import { belowContent, layoutCards, normalizeDoc } from "./model";

const changed = () => window.dispatchEvent(new Event("key:canvases-changed"));

type CanvasTarget = (items: DraggedItem[]) => () => void;
const openCanvases = new Map<string, CanvasTarget>();
/** An open canvas takes sent items itself (and answers how to take them back). */
export function registerCanvasTarget(id: string, add: CanvasTarget) {
  openCanvases.set(id, add);
  return () => {
    if (openCanvases.get(id) === add) openCanvases.delete(id);
  };
}

/** Adds items as cards below what a canvas already shows. Answers an undo. */
export async function sendToCanvas(workspaceId: string, canvasId: string, items: DraggedItem[]): Promise<() => void> {
  const placing = items.filter((item) => !(item.kind === "canvas" && item.id === canvasId));
  const live = openCanvases.get(canvasId);
  if (live) return live(placing);
  const stored = await libraryAction("library.canvas.get", { workspaceId, id: canvasId });
  if (!stored) throw Error("This canvas no longer exists");
  const before = normalizeDoc(stored.doc);
  const nodes = layoutCards(placing, belowContent(before));
  await libraryAction("library.canvas.save", { workspaceId, id: canvasId, doc: { ...before, nodes: [...before.nodes, ...nodes] } });
  return () => {
    const ids = new Set(nodes.map((n) => n.id));
    void libraryAction("library.canvas.get", { workspaceId, id: canvasId }).then((now) => {
      if (!now) return;
      const doc = normalizeDoc(now.doc);
      return libraryAction("library.canvas.save", { workspaceId, id: canvasId, doc: { ...doc, nodes: doc.nodes.filter((n) => !ids.has(n.id)), edges: doc.edges.filter((e) => !ids.has(e.from.node) && !ids.has(e.to.node)) } });
    });
  };
}

/** A canvas for previews: its title, how many cards and objects, and their outline. */
export async function describeCanvas(workspaceId: string, item: ItemLink): Promise<ItemInfo | null> {
  const canvas = await libraryAction("library.canvas.get", { workspaceId, id: item.id });
  if (!canvas) return null;
  const doc = normalizeDoc(canvas.doc);
  return {
    item,
    title: canvas.title || "Untitled canvas",
    kindLabel: "Canvas",
    icon: "canvas",
    subtitle: `${doc.nodes.filter((n) => n.type === "item").length} cards · ${doc.nodes.length} objects`,
    canvas: { nodes: doc.nodes.map(({ x, y, w, h, type, ...rest }) => ({ x, y, w, h, type, color: (rest as { color?: string }).color })), cards: doc.nodes.length },
    exists: true,
  };
}

export const canvasItems: CanvasItems = {
  list: (workspaceId) => libraryAction("library.canvas.list", { workspaceId }),
  async create(workspaceId) {
    const canvas = await libraryAction("library.canvas.create", { workspaceId });
    changed();
    return canvas;
  },
  async rename(workspaceId, id, title) {
    await libraryAction("library.canvas.save", { id, title, workspaceId });
    changed();
  },
  async remove(workspaceId, ids) {
    const snapshots: { id: string; title: string; doc: unknown }[] = [];
    for (const id of ids) {
      const saved = await libraryAction("library.canvas.get", { id, workspaceId }).catch(() => undefined);
      if (saved) snapshots.push({ id: saved.id, title: saved.title, doc: saved.doc });
      await libraryAction("library.canvas.delete", { id, workspaceId });
    }
    if (ids.length) changed();
    return async () => {
      for (const c of snapshots) await libraryAction("library.canvas.save", { id: c.id, title: c.title, doc: c.doc, workspaceId });
      if (snapshots.length) changed();
    };
  },
  async duplicate(workspaceId, id, title) {
    const canvas = await libraryAction("library.canvas.get", { id, workspaceId });
    if (!canvas) throw Error("This canvas no longer exists.");
    return libraryAction("library.canvas.save", { id: null, title, doc: canvas.doc, workspaceId });
  },
  send: sendToCanvas,
  describe: describeCanvas,
};
