// Media's typed actions (manifest.json `contributes.actions`), as the renderer calls them: the
// kernel decides each one (refused while Media is off) and routes it to the workspace host. No
// raw `store_media_*` call is made from the renderer.
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { ActionTransportOptions } from "../../../apps/key-office/apps/key/src/shared/actions";
import type { Cue, MediaAnchor, MediaState } from "./media-types";

export interface MediaActionContract {
  "library.media.get": [{ id: string }, MediaState];
  "library.media.save": [{ id: string; media: object }, { saved: true }];
  "library.media.annotations": [{ id: string; upserts: object[]; deleted: string[] }, { saved: true }];
  "library.media.parseCaptions": [{ text: string }, Cue[]];
  "library.media.parseAnchor": [{ fragment: string }, MediaAnchor];
  "library.media.link": [{ id: string; anchor: object }, string];
  "library.media.importFile": [{ path: string; title?: string | null; collectionId?: string | null }, Source];
}

type Params<K extends keyof MediaActionContract> = { workspaceId: string } & MediaActionContract[K][0];
export function mediaAction<K extends keyof MediaActionContract>(name: K, params: Params<K>, options?: ActionTransportOptions): Promise<MediaActionContract[K][1]> {
  return bridge().action(name, params as Record<string, unknown>, options);
}
