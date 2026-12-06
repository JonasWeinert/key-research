// org.key.ideas's typed actions (manifest.json `contributes.actions`), as the renderer calls them:
// the kernel decides each one (refused while the plugin is off) and routes it to the workspace
// host, where the plugin's crate answers.
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { IdeaAdded, IdeaSummary, PromotedMark } from "./api";

export interface IdeasActionContract {
  "ideas.promote": [{ annotationIds: string[]; title?: string | null }, IdeaAdded];
  "ideas.attach": [{ ideaId: string; annotationIds: string[] }, IdeaAdded];
  "ideas.list": [object, IdeaSummary[]];
  "ideas.promoted": [{ sourceId: string }, PromotedMark[]];
}

export function ideasAction<K extends keyof IdeasActionContract>(name: K, params: { workspaceId: string } & IdeasActionContract[K][0]): Promise<IdeasActionContract[K][1]> {
  return bridge().action(name, params as Record<string, unknown>);
}

const CHANGED = "key:ideas-changed";
/** An idea was made or gained highlights: the Ideas view and the readers' promoted marks re-read. */
export const ideasChanged = () => window.dispatchEvent(new Event(CHANGED));
export function onIdeasChanged(listener: () => void): () => void {
  window.addEventListener(CHANGED, listener);
  return () => window.removeEventListener(CHANGED, listener);
}
