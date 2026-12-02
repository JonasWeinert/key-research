// A file's first page (a PDF's, a document's, a deck's first slide, an image) as main draws it
// (`key:thumbnail`: macOS Quick Look, or key-office-host for decks and documents it has no
// generator for). Kept for the session by file and size, a miss too, so lists, cards, hover
// previews and Quick Look share one request per file and moving through a list never redraws.
import { useEffect, useState } from "react";
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";

const cache = new Map<string, Promise<string | null>>();
const LIMIT = 400;

/** Sizes are bucketed so a card (360) and Quick Look (720) each ask once. */
const bucket = (size: number) => (size > 480 ? 720 : 360);

export function thumbnail(path: string, size = 360): Promise<string | null> {
  const edge = bucket(size);
  const key = `${edge}|${path}`;
  let pending = cache.get(key);
  if (!pending) {
    const api = bridge();
    pending = api?.thumbnail ? api.thumbnail(path, edge).catch(() => null) : Promise.resolve(null);
    cache.set(key, pending);
    while (cache.size > LIMIT) cache.delete(cache.keys().next().value!);
  }
  return pending;
}

/** Asks for a thumbnail ahead of showing it (the next row in Quick Look). */
export const prefetchThumbnail = (path: string | undefined, size = 360) => void (path && thumbnail(path, size));

/** A file's thumbnail as a data URL; null until it comes (or when the file has none). */
export function useThumbnail(path: string | undefined, size = 360) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!path) return setUrl(null);
    let live = true;
    const pending = thumbnail(path, size);
    // A cached answer shows on the first frame (no flash of the previous row's page).
    setUrl(null);
    void pending.then((value) => live && setUrl(value));
    return () => {
      live = false;
    };
  }, [path, bucket(size)]);
  return url;
}

/** Forgets a file's thumbnails (it changed on disk). */
export function forgetThumbnail(path: string) {
  for (const key of [...cache.keys()]) if (key.endsWith(`|${path}`)) cache.delete(key);
}
