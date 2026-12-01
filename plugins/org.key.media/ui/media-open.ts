import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { mediaAction } from "./actions";
import type { MediaAnchor } from "./media-types";
export const MEDIA_FOCUS_EVENT = "key:media-focus";
const pending = new Map<string, MediaAnchor>();
const key = (workspaceId: string, sourceId: string) => `${workspaceId}:${sourceId}`;
export function focusMediaSource(workspaceId: string, sourceId: string, anchor: MediaAnchor) { pending.set(key(workspaceId, sourceId), anchor); window.dispatchEvent(new CustomEvent(MEDIA_FOCUS_EVENT, { detail: { workspaceId, sourceId } })); }
export function takeMediaFocus(workspaceId: string, sourceId: string) { const k = key(workspaceId, sourceId), anchor = pending.get(k); pending.delete(k); return anchor; }
export async function openMediaSource(workspaceId: string, sourceId: string, fragment?: string, title?: string, where: Record<string, unknown> = {}) {
    if (fragment) {
        const anchor = await mediaAction("library.media.parseAnchor", { workspaceId, fragment });
        focusMediaSource(workspaceId, sourceId, anchor);
    }
    return shellUi.openContent({ section: "source", workspaceId, sourceId, title: title || "Media", ...where });
}
