// Media in notes: `key-media://<workspace>/<file>` serves the images a note stores in its
// workspace (`<workspace>/.key/media/<sha256>.<ext>`), and `key-media://<workspace>/source/<id>`
// a library source's image file. Notes keep only the relative `media/…` path, so they
// survive the workspace folder being renamed or moved. `key-media://icons/<sha256>[-64].png`
// serves a site icon from the app's shared, content-addressed icon store (KEY_ICON_DIR); its
// files never change, so the renderer may cache them for good. Embedded players get what they
// need to load, and links they open go to the user's browser. `key-media://theme-fonts/<id>`
// serves a plugin theme's font file (main/themes.ts). `key-media://<workspace>/thumb/<id>` serves a
// hosted video's saved picture, which the host fetches the first time it is asked for.
import { net, protocol, session } from "electron";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Registry } from "./workspaces";

export const MEDIA_SCHEME = "key-media";
const MEDIA_FILE = /^[0-9a-f]{16,64}\.[a-z0-9]{2,5}$/;
const ICON_FILE = /^([0-9a-f]{2})[0-9a-f]{62}(-64)?\.png$/;

/** Before `ready`: the scheme loads like https (fetch, streaming, secure context). */
/** Electron takes one list of privileged schemes: other features pass theirs in. */
export function registerMediaScheme(...others: Electron.CustomScheme[]) {
  protocol.registerSchemesAsPrivileged([
    { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
    ...others,
  ]);
}

const notFound = () => new Response("Not found", { status: 404 });

export function serveNoteMedia(registry: Registry, themeFont?: (id: string) => { path: string; type: string } | undefined) {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    const url = new URL(request.url);
    if (url.hostname === "icons") return serveIcon(url.pathname.slice(1));
    // A plugin theme's font (main/themes.ts): only files the kernel resolved inside a package.
    if (url.hostname === "theme-fonts") return serveThemeFont(themeFont?.(url.pathname.slice(1)));
    // standard schemes lower-case the host
    const workspace = (await registry.list()).find((w) => w.id.toLowerCase() === url.hostname);
    if (!workspace) return notFound();
    const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    if (parts.length === 1 && MEDIA_FILE.test(parts[0]))
      return net.fetch(pathToFileURL(join(workspace.root, ".key", "media", parts[0])).toString()).catch(notFound);
    if (parts.length === 2 && parts[0] === "source") {
      const source = await registry.invoke<{ kind?: string; filePath?: string } | null>("store_source", { id: parts[1] }, workspace.id).catch(() => null);
      if (!source || !["image", "video", "audio"].includes(source.kind || "") || !source.filePath) return notFound();
      return net.fetch(pathToFileURL(source.filePath).toString(), { headers: request.headers }).catch(notFound);
    }
    if (parts.length === 2 && parts[0] === "thumb") {
      const found = await registry.invoke<{ path?: string } | null>("store_video_thumbnail", { id: parts[1] }, workspace.id).catch(() => null);
      if (!found?.path) return notFound();
      const response = await net.fetch(pathToFileURL(found.path).toString()).catch(() => null);
      if (!response?.ok) return notFound();
      const type = THUMB_TYPES[found.path.split(".").pop() || ""];
      return type ? new Response(response.body, { headers: { "content-type": type, "cache-control": "private, max-age=86400" } }) : notFound();
    }
    return notFound();
  });
}

const THUMB_TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", avif: "image/avif", bmp: "image/bmp", tiff: "image/tiff", heic: "image/heic" };

async function serveThemeFont(font: { path: string; type: string } | undefined) {
  if (!font) return notFound();
  const response = await net.fetch(pathToFileURL(font.path).toString()).catch(() => null);
  if (!response?.ok) return notFound();
  return new Response(response.body, { headers: { "content-type": font.type, "cache-control": "no-cache" } });
}

async function serveIcon(name: string) {
  const dir = process.env.KEY_ICON_DIR;
  const match = ICON_FILE.exec(name);
  if (!dir || !match) return notFound();
  const response = await net.fetch(pathToFileURL(join(dir, match[1], name)).toString()).catch(() => null);
  if (!response?.ok) return notFound();
  return new Response(response.body, { headers: { "content-type": "image/png", "cache-control": "public, max-age=31536000, immutable" } });
}

/**
 * YouTube's player refuses to start without a referrer (error 153), which a page loaded
 * from a file never sends; the embed gets its own origin as one.
 */
export function routeEmbeddedMedia() {
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ["https://www.youtube-nocookie.com/*"] },
    (details, callback) => {
      const headers = details.requestHeaders;
      if (!headers.Referer && !headers.referer) headers.Referer = "https://www.youtube-nocookie.com/";
      callback({ requestHeaders: headers });
    },
  );
  // Links pages open in a new window become browser tabs (see "web-contents-created" in shell-main.ts).
}
