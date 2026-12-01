// What org.key.media lends other plugins' UI (`org.key.media.sources`), as types only: import
// it with `import type`. While Media is off the seam is gone: a media source opens as a plain
// source page, which draws "Open with Media" in place of the reader.
import type { ComponentType } from "react";
import type { Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { MediaAnchor } from "./media-types";

export type { MediaAnchor } from "./media-types";

export interface MediaSources {
  /** The image viewer or video player, its transcript and annotations, for a source page. */
  Reader: ComponentType<{ workspaceId: string; sourceId: string; initialAnchor?: MediaAnchor }>;
  /** The library toolbar's "Add web or media…" button and sheet. */
  Import: ComponentType<{ workspaceId: string; collectionId?: string; onAdded: (source: Source) => void }>;
  /** Opens a media source in a tab, at a link fragment (`t=…`, `region=…`) when given. */
  open(workspaceId: string, sourceId: string, fragment?: string, title?: string, where?: Record<string, unknown>): Promise<unknown>;
  /** Shows an anchor (a time or a region) in the source's reader, open or about to open. */
  focus(workspaceId: string, sourceId: string, anchor: MediaAnchor): void;
}
