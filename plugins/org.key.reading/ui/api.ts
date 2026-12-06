// What org.key.reading offers other plugins' UI, through renderer seams (contributions/seams.ts).
// Consumers import these types only (`import type`), never the package's modules.
import type { ComponentType } from "react";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { ReadingStatus } from "./reading-ui";

export type { Reading, ReadingStatus } from "./reading-ui";

export interface ReadingStatusControlProps {
  invoke: Invoke;
  workspaceId: string;
  ids: string[];
  status?: ReadingStatus;
  manual?: boolean;
  /** Only the icon (table rows). */
  compact?: boolean;
  /** Several sources with different statuses (batch edit). */
  mixed?: boolean;
}

/** `org.key.reading.status`: the reading list's pieces the library draws while the plugin is on. */
export interface ReadingUi {
  /** The status as a small button with a menu: Unread, In progress, Read, Follow my reading. */
  StatusControl: ComponentType<ReadingStatusControlProps>;
  /** One source's status control, its state loaded and kept current (a source page's bar). */
  SourceStatus: ComponentType<{ invoke: Invoke; workspaceId: string; sourceId: string }>;
  /** "In progress · last read yesterday · 12 of 20 pages seen" under a source's title. */
  SourceSummary: ComponentType<{ invoke: Invoke; workspaceId: string; sourceId: string }>;
  /** The library's views the reading list adds, in order: [scope, label]. */
  views: [string, string][];
  /** The view drawn for the `lists` scope: a tab per reading list, its sources in order. */
  ListsView: ComponentType<{ invoke: Invoke; workspaceId: string; onOpen: (id: string, title: string) => void }>;
  /** How many reading lists the workspace has (0 until loaded; loaded on first ask). */
  listCount(workspaceId: string): number;
  /** Calls `listener` when the lists change; returns the function that stops it. */
  onListsChanged(listener: () => void): () => void;
  /** The Progress cell: pages seen of the page count, as a page filling and a percentage. */
  ProgressCell: ComponentType<{ pagesRead?: number | null; pageCount?: number | null }>;
  /** Add to reading list…: a menu of the lists, then New list…, under `from` (another view's
   *  button, such as the discovery map's). */
  addToListMenu(workspaceId: string, ids: string[], from?: Element | null): Promise<void>;
}
