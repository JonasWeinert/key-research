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
}
