// The hidden sandboxed renderer the pool places plugins in (plugins.md §3.3, Q11). One
// BrowserWindow that is never shown, with Chromium's sandbox, context isolation, no Node, an
// in-memory session of its own, every permission denied, every request but its own scheme
// cancelled, and a strict CSP. Its preload exposes nothing but one MessagePort to main.
// Plugin bundles are served once each, from an unguessable URL.
import { BrowserWindow, MessageChannelMain, session, type MessagePortMain, type Session } from "electron";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import poolHtml from "./sandbox-assets/pool.html?raw";
import poolJs from "./sandbox-assets/pool.js?raw";
import workerJs from "./sandbox-assets/worker.js?raw";
import type { SandboxProcess, Tier } from "./pool";

export const POOL_SCHEME = "key-plugin-pool";
export const POOL_ORIGIN = `${POOL_SCHEME}://pool`;
/** The scheme's privileges, registered before `ready` with the app's other schemes. */
export const POOL_SCHEME_PRIVILEGES = { scheme: POOL_SCHEME, privileges: { standard: true, secure: true } } as const;

const PAGE_CSP = `default-src 'none'; script-src ${POOL_ORIGIN}; worker-src ${POOL_ORIGIN}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
const WORKER_CSP = `default-src 'none'; script-src ${POOL_ORIGIN}; worker-src 'none'; connect-src 'none'`;

const response = (body: string, type: string, csp: string) =>
  new Response(body, { headers: { "content-type": `${type}; charset=utf-8`, "content-security-policy": csp, "x-content-type-options": "nosniff", "cache-control": "no-store", "cross-origin-resource-policy": "same-origin" } });

const lockedDownSessions = new WeakSet<Session>();

/** Whether `ses` was locked down for a plugin sandbox pool or plugin webview. */
export function isLockedDownSession(ses: Session): boolean {
  return lockedDownSessions.has(ses);
}

/** Locks a session down to its own scheme: no network, no permissions, no downloads. */
export function lockDownSession(ses: Session, allowed: (url: string) => boolean) {
  lockedDownSessions.add(ses);
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
  ses.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !allowed(details.url) }));
  ses.on("will-download", (event) => event.preventDefault());
  ses.setSpellCheckerEnabled(false);
}

export interface SandboxOptions {
  tier: Tier;
  label: string;
  preloadDir: string;
  /** Opens DevTools for development plugins (never in tests). */
  devTools?: boolean;
}

export class ElectronSandbox implements SandboxProcess {
  readonly label: string;
  private window: BrowserWindow;
  private bridge?: MessagePortMain;
  private ready: Promise<MessagePortMain>;
  private bundles = new Map<string, string>();
  private exitListeners: ((reason: string) => void)[] = [];
  private exited = false;
  private loadWaiters = new Map<string, () => void>();
  private statsWaiters: ((stats: unknown) => void)[] = [];
  readonly session: Session;
  readonly startedAt = performance.now();
  /** Time from creation to the bridge being up (the renderer's cold start). */
  bridgedAfterMs?: number;

  constructor(options: SandboxOptions) {
    this.label = options.label;
    // In memory only: nothing a plugin stores survives, and no tier or renderer shares it.
    this.session = session.fromPartition(`key-plugin-pool:${options.label}:${randomBytes(6).toString("hex")}`, { cache: false });
    lockDownSession(this.session, (url) => url.startsWith(`${POOL_ORIGIN}/`) || url.startsWith("devtools:"));
    this.session.protocol.handle(POOL_SCHEME, (request) => this.serve(request));
    this.window = new BrowserWindow({
      show: false,
      width: 320,
      height: 240,
      focusable: false,
      skipTaskbar: true,
      paintWhenInitiallyHidden: false,
      title: `Key plugins (${options.label})`,
      webPreferences: {
        session: this.session,
        preload: join(options.preloadDir, "plugin-pool.js"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        nodeIntegrationInSubFrames: false,
        webviewTag: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        experimentalFeatures: false,
        enableWebSQL: false,
        webgl: false,
        plugins: false,
        spellcheck: false,
        backgroundThrottling: false,
        disableDialogs: true,
        navigateOnDragDrop: false,
        autoplayPolicy: "document-user-activation-required",
        devTools: !!options.devTools,
      },
    });
    const contents = this.window.webContents;
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (event) => event.preventDefault());
    contents.on("will-redirect", (event) => event.preventDefault());
    contents.on("render-process-gone", (_event, details) => this.exit(details.reason));
    this.window.on("closed", () => this.exit("closed"));
    this.ready = new Promise<MessagePortMain>((resolve, reject) => {
      contents.once("did-finish-load", () => {
        const { port1, port2 } = new MessageChannelMain();
        port1.on("message", ({ data }) => this.fromPage(data, resolve, port1));
        port1.start();
        contents.postMessage("key-plugin-pool:bridge", null, [port2]);
      });
      contents.once("did-fail-load", (_e, code, description) => reject(new Error(`The plugin pool did not load: ${description} (${code})`)));
    });
    this.ready.catch(() => {});
    void contents.loadURL(`${POOL_ORIGIN}/pool.html`);
  }

  private fromPage(data: { t?: string; id?: string; message?: string }, bridged: (port: MessagePortMain) => void, port: MessagePortMain) {
    if (data?.t === "bridged") {
      this.bridge = port;
      this.bridgedAfterMs = performance.now() - this.startedAt;
      bridged(port);
    } else if (data?.t === "loaded" && data.id) {
      this.loadWaiters.get(data.id)?.();
      this.loadWaiters.delete(data.id);
    } else if (data?.t === "stats") this.statsWaiters.splice(0).forEach((w) => w(data));
    else if (data?.t === "worker-error") this.workerError?.(String(data.id), String(data.message));
  }

  /** A worker's uncaught error (the plugin's own log). */
  workerError?: (pluginId: string, message: string) => void;

  private serve(request: Request): Response {
    const url = new URL(request.url);
    if (url.host !== "pool") return new Response(null, { status: 404 });
    if (url.pathname === "/pool.html") return response(poolHtml, "text/html", PAGE_CSP);
    if (url.pathname === "/pool.js") return response(poolJs, "text/javascript", PAGE_CSP);
    if (url.pathname === "/worker.js") return response(workerJs, "text/javascript", WORKER_CSP);
    const bundle = /^\/plugin\/([0-9a-f]{32})\.js$/.exec(url.pathname);
    if (bundle) {
      const source = this.bundles.get(bundle[1]);
      this.bundles.delete(bundle[1]); // served once
      if (source !== undefined) return response(source, "text/javascript", WORKER_CSP);
    }
    return new Response(null, { status: 404 });
  }

  async load(pluginId: string, bundle: string, port: unknown) {
    const bridge = await this.ready;
    const token = randomBytes(16).toString("hex");
    this.bundles.set(token, bundle);
    const loaded = new Promise<void>((resolve) => this.loadWaiters.set(pluginId, resolve));
    bridge.postMessage({ t: "load", id: pluginId, bundle: `${POOL_ORIGIN}/plugin/${token}.js` }, [port as MessagePortMain]);
    await loaded;
  }

  terminate(pluginId: string) {
    this.bridge?.postMessage({ t: "terminate", id: pluginId });
  }

  /** The pool page's view: workers and its JS heap. */
  stats(): Promise<unknown> {
    if (!this.bridge) return Promise.resolve(null);
    const result = new Promise((resolve) => this.statsWaiters.push(resolve));
    this.bridge.postMessage({ t: "stats" });
    return result;
  }

  pid() {
    return this.window.isDestroyed() ? undefined : this.window.webContents.getOSProcessId();
  }
  get webContents() {
    return this.window.webContents;
  }

  onExit(listener: (reason: string) => void) {
    this.exitListeners.push(listener);
  }
  private exit(reason: string) {
    if (this.exited) return;
    this.exited = true;
    this.bridge?.close();
    for (const listener of this.exitListeners) listener(reason);
    if (!this.window.isDestroyed()) this.window.destroy();
  }
  destroy() {
    this.exit("closed");
  }
}

/** Electron's port pair for the runtime: main keeps one end, the worker gets the other. */
export function electronChannel() {
  const { port1, port2 } = new MessageChannelMain();
  port1.start();
  return {
    main: { post: (m: unknown) => port1.postMessage(m), listen: (fn: (m: unknown) => void) => port1.on("message", ({ data }) => fn(data)), close: () => port1.close() },
    remote: port2,
  };
}
