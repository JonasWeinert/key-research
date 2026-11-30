// Sandboxed webviews, the escape hatch for what the kit cannot draw (plugins.md §3.4): a
// WebContentsView inside a shell panel, one in-memory session per plugin, package files only
// from `key-plugin://<id>/`, a strict CSP, and one port to main's router (the same API a
// worker has). The shell gives it the current `--kx-*` token values so it can match.
import { MessageChannelMain, WebContentsView, session, type BrowserWindow, type Session } from "electron";
import { readFile, realpath } from "node:fs/promises";
import { extname, join, sep } from "node:path";
import { lockDownSession } from "./sandbox";
import type { PortEnd } from "./runtime";

export const WEBVIEW_SCHEME = "key-plugin";
export const WEBVIEW_SCHEME_PRIVILEGES = { scheme: WEBVIEW_SCHEME, privileges: { standard: true, secure: true } } as const;
export const webviewCsp = (pluginId: string) => {
  const own = `${WEBVIEW_SCHEME}://${pluginId}`;
  return `default-src 'none'; script-src ${own}; style-src ${own} 'unsafe-inline'; img-src ${own} data:; font-src ${own}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
};

const TYPES: Record<string, string> = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".woff2": "font/woff2", ".woff": "font/woff", ".otf": "font/otf", ".ttf": "font/ttf",
};

/** A file inside the package, or undefined for anything outside it (`..`, links out). */
export async function packageFile(root: string, path: string): Promise<string | undefined> {
  const decoded = decodeURIComponent(path).replace(/^\/+/, "");
  if (!decoded || decoded.split("/").some((part) => part === ".." || part === "." || part === "")) return undefined;
  try {
    const base = await realpath(root);
    const file = await realpath(join(base, decoded));
    return file.startsWith(base + sep) ? file : undefined;
  } catch {
    return undefined;
  }
}

/** Token values the shell sends; anything that is not a plain value is dropped. */
export function themeCss(tokens: Record<string, string>): string {
  const lines = Object.entries(tokens)
    .filter(([name, value]) => /^--kx-[a-z0-9-]+$/.test(name) && /^[a-zA-Z0-9 #.,%/()\-'"]{1,120}$/.test(value) && !/url\(|var\(|expression/i.test(value))
    .map(([name, value]) => `${name}: ${value};`);
  return `:root { ${lines.join(" ")} }`;
}

export interface WebviewHostOptions {
  preloadDir: string;
  /** The package folder of a plugin allowed to show webviews. */
  packageRoot(pluginId: string): string | undefined;
  /** Connects the webview's port to main's router as this plugin. */
  connect(pluginId: string, port: PortEnd): () => void;
}

interface Open { view: WebContentsView; window: BrowserWindow; disconnect: () => void }

export class WebviewHost {
  private sessions = new Map<string, Session>();
  private open = new Map<string, Open>();
  constructor(private readonly options: WebviewHostOptions) {}

  private sessionFor(pluginId: string) {
    let ses = this.sessions.get(pluginId);
    if (ses) return ses;
    ses = session.fromPartition(`key-plugin-webview:${pluginId}`, { cache: false });
    const own = `${WEBVIEW_SCHEME}://${pluginId}/`;
    lockDownSession(ses, (url) => url.startsWith(own));
    ses.protocol.handle(WEBVIEW_SCHEME, async (request) => {
      const url = new URL(request.url);
      const root = this.options.packageRoot(pluginId);
      // A plugin's partition serves its own package only.
      if (url.host !== pluginId || !root) return new Response(null, { status: 404 });
      const file = await packageFile(root, url.pathname);
      const type = file && TYPES[extname(file).toLowerCase()];
      if (!file || !type) return new Response(null, { status: 404 });
      return new Response(await readFile(file), { headers: { "content-type": type, "content-security-policy": webviewCsp(pluginId), "x-content-type-options": "nosniff" } });
    });
    this.sessions.set(pluginId, ses);
    return ses;
  }

  /** Shows a plugin's webview (`ui: {kind: "webview", entry}`) in a window, at these bounds. */
  show(id: string, window: BrowserWindow, pluginId: string, entry: string, bounds: Electron.Rectangle, tokens: Record<string, string>) {
    this.close(id);
    const view = new WebContentsView({
      webPreferences: {
        session: this.sessionFor(pluginId),
        preload: join(this.options.preloadDir, "plugin-webview.js"),
        sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false,
        webviewTag: false, webSecurity: true, spellcheck: false, disableDialogs: true, navigateOnDragDrop: false, enableWebSQL: false, devTools: false,
      },
    });
    const contents = view.webContents;
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (event) => event.preventDefault());
    const { port1, port2 } = new MessageChannelMain();
    port1.start();
    const disconnect = this.options.connect(pluginId, { post: (m) => port1.postMessage(m), listen: (fn) => port1.on("message", ({ data }) => fn(data)), close: () => port1.close() });
    contents.once("dom-ready", () => {
      contents.postMessage("key-plugin-webview:port", null, [port2]);
      void contents.insertCSS(themeCss(tokens));
    });
    window.contentView.addChildView(view);
    view.setBounds(bounds);
    void contents.loadURL(`${WEBVIEW_SCHEME}://${pluginId}/${entry.replace(/^\/+/, "")}`);
    this.open.set(id, { view, window, disconnect });
    return view;
  }

  move(id: string, bounds: Electron.Rectangle) {
    this.open.get(id)?.view.setBounds(bounds);
  }

  close(id: string) {
    const open = this.open.get(id);
    if (!open) return;
    this.open.delete(id);
    open.disconnect();
    if (!open.window.isDestroyed()) open.window.contentView.removeChildView(open.view);
    open.view.webContents.close();
  }

  closeAll() {
    for (const id of [...this.open.keys()]) this.close(id);
  }
}
