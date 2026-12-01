// What other plugins may import from org.key.files: types only (`import type`), so no runtime
// dependency. They reach linked folders and files through the seam `org.key.files.items`
// (index.tsx), which is there only while the plugin is on.
import type { ComponentType } from "react";
import type { ItemInfo } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { ItemLink } from "../../../apps/key-office/apps/key/src/renderer/note-editor/types";
import type { TreeHost } from "../../../apps/key-office/apps/key/src/renderer/tree-keys";

export type { LinkedEntries, LinkedFile, LinkedFolder } from "./linked-files";
import type { LinkedFile, LinkedFolder } from "./linked-files";

/** `org.key.files.items`: linked folders in the sidebar and files in linked folders as items
 *  (`key://file/<id>`). */
export interface FilesItems {
  /** The sidebar's linked folders, listed with the workspace's own items (WorkspaceSection). */
  LinkedFolders: ComponentType<{ invoke?: Invoke; workspaceId?: string; tree?: TreeHost }>;
  /** The workspace's linked folders. */
  folders(workspaceId: string): Promise<LinkedFolder[]>;
  /** A linked file's details, or null. */
  file(workspaceId: string, id: string): Promise<LinkedFile | null>;
  /** A linked file as an item: its title, kind, where it lives and a preview of its text. */
  describe(workspaceId: string, item: ItemLink): Promise<ItemInfo | undefined>;
  /** Opens a linked file: a PDF in the reader, a document in its editor, others in a file tab. */
  open(invoke: Invoke, workspaceId: string, id: string, title?: string, where?: Record<string, unknown>, place?: { anchor?: string; text?: string }): Promise<unknown>;
}
