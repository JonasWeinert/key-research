// What org.key.canvas offers other plugins' UI, through renderer seams (contributions/seams.ts).
// Consumers import these types only (`import type`), never the package's modules. While the
// plugin is off the seam is absent: the sidebar lists no canvases, Home and Send to offer none,
// and a canvas linked from elsewhere is described as turned off.
import type { DraggedItem } from "../../../apps/key-office/apps/key/src/renderer/item-links";
import type { ItemInfo } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import type { ItemLink } from "../../../apps/key-office/apps/key/src/renderer/note-editor";

export type { CanvasDoc, CanvasNode } from "./model";

/** A canvas as the workspace's lists show it. */
export interface CanvasSummary {
  id: string;
  title: string;
  updatedAt?: number;
}

/** A canvas taken away by `remove`, to put back. */
export interface CanvasSnapshot {
  id: string;
  title: string;
  doc: unknown;
}

/** `org.key.canvas.items`: canvases as items of the workspace (the sidebar's Workspace section,
 *  Home, Send to, item previews). Every change tells the workspace (`key:canvases-changed`). */
export interface CanvasItems {
  list(workspaceId: string): Promise<CanvasSummary[]>;
  /** A new, empty canvas. */
  create(workspaceId: string): Promise<CanvasSummary>;
  rename(workspaceId: string, id: string, title: string): Promise<void>;
  /** Deletes canvases; answers how to save them again as they were. */
  remove(workspaceId: string, ids: string[]): Promise<() => Promise<void>>;
  /** A copy of a canvas, named `title`. */
  duplicate(workspaceId: string, id: string, title: string): Promise<CanvasSummary>;
  /** Adds items as cards below what a canvas shows; answers an undo. */
  send(workspaceId: string, canvasId: string, items: DraggedItem[]): Promise<() => void>;
  /** A canvas for previews and links; null when there is none. */
  describe(workspaceId: string, item: ItemLink): Promise<ItemInfo | null>;
}
