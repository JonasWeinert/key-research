// What org.key.zotero offers other plugins' UI, through renderer seams (contributions/seams.ts).
// Consumers import these types only (`import type`), never the package's modules.
import type { ComponentType } from "react";
import type { Source, ZoteroSyncStatus } from "../../../apps/key-office/apps/key/src/renderer/library-api";

/** `org.key.zotero.marks`: the quiet marks for what Zotero keeps in step (the library's rows,
 *  collections and sources, a source's details). */
export interface ZoteroMarks {
  /** Follows a workspace's Zotero sync (null when it has none); returns the way to stop. */
  watch(workspaceId: string, set: (status: ZoteroSyncStatus | null) => void): () => void;
  /** "Synced with Zotero · My Library · 2 min ago". */
  syncTitle(status: ZoteroSyncStatus | null, what: string): string;
  Mark: ComponentType<{ status: ZoteroSyncStatus | null; what?: string; size?: number; className?: string }>;
  /** A source's line: which Zotero library, when it last synced, open in Zotero. */
  SourceLine: ComponentType<{ source: Source; status: ZoteroSyncStatus | null }>;
}
