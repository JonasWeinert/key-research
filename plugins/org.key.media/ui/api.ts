// What org.key.media lends other plugins' UI (`org.key.media.sources`), as types only: import
// it with `import type`. While Media is off the seam is gone: a media source opens as a plain
// source page, which draws "Open with Media" in place of the reader.
import type { ComponentType, ReactNode } from "react";
import type { MediaAnchor } from "./media-types";

export type { MediaAnchor } from "./media-types";

export interface MediaSources {
  /** The image viewer or video player, its transcript and annotations, for a source page. */
  /** A video's reader takes the whole page and shows `details` (the source page) in its side
   *  panel beside the notes; an image's draws inside the page and ignores it. */
  Reader: ComponentType<{ workspaceId: string; sourceId: string; initialAnchor?: MediaAnchor; details?: ReactNode }>;
  /** What Media adds to the library's add-by-address sheet: its wording for images and video
   *  (the library adds web pages by address whether Media is on or off). */
  address: { label: string; title: string; hint: string };
  /** Opens a media source in a tab, at a link fragment (`t=…`, `region=…`) when given. */
  open(workspaceId: string, sourceId: string, fragment?: string, title?: string, where?: Record<string, unknown>): Promise<unknown>;
  /** Shows an anchor (a time or a region) in the source's reader, open or about to open. */
  focus(workspaceId: string, sourceId: string, anchor: MediaAnchor): void;
}
