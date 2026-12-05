// A file's first page (a PDF's, a document's, a deck's first slide, an image) as main draws it
// (`key:thumbnail`: macOS Quick Look, or key-office-host for decks and documents it has no
// generator for). Kept for the session by file and size, a miss too, so lists, cards, hover
// previews and Quick Look share one request per file and moving through a list never redraws.
import { useEffect, useState } from "react";
import { bridge } from "./library-api";
import { shellContext } from "./item-actions";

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

/** A hosted video's saved picture (`key-media://<workspace>/thumb/<id>`; the host fetches it the
 * first time), loaded once per session; null when it has none. */
const pictures = new Map<string, Promise<string | null>>();
function picture(url: string): Promise<string | null> {
  let pending = pictures.get(url);
  if (!pending) {
    pending = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(url);
      img.onerror = () => resolve(null);
      img.src = url;
    });
    pictures.set(url, pending);
    while (pictures.size > LIMIT) pictures.delete(pictures.keys().next().value!);
  }
  return pending;
}

interface Pictured {
  id: string;
  kind: string;
  filePath?: string | null;
  url?: string | null;
}

/** What stands for a source: its file's first page, or a hosted video's picture. */
export function useSourceThumbnail(source: Pictured | undefined, size = 360) {
  const file = source?.filePath && source.kind !== "web" ? source.filePath : undefined;
  const fromFile = useThumbnail(file, size);
  const workspaceId = shellContext().workspaceId;
  const hosted = !file && source?.kind === "video" && source.url && workspaceId ? `key-media://${workspaceId.toLowerCase()}/thumb/${encodeURIComponent(source.id)}` : undefined;
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!hosted) return setUrl(null);
    let live = true;
    setUrl(null);
    void picture(hosted).then((value) => live && setUrl(value));
    return () => {
      live = false;
    };
  }, [hosted]);
  return file ? fromFile : url;
}

/** A video's length, when it has been played or read once. */
export function sourceDuration(source: { kind: string; properties?: Record<string, unknown> }): number | undefined {
  const d = (source.properties?.media as { duration?: unknown } | undefined)?.duration;
  return (source.kind === "video" || source.kind === "audio") && typeof d === "number" && d > 0 ? d : undefined;
}

/** 0:42, 12:05, 1:02:03 */
export function durationLabel(seconds: number) {
  const s = Math.round(seconds), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}
