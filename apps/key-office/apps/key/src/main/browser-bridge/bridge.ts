// The browser bridge: Key's side of the Key browser extension (apps/key-office/extensions/
// key-browser). An article's PDF is fetched through the person's own browser, where they are
// signed in to their library and publishers accept the browser: Key hands the extension an
// address, the extension opens it in a background tab and posts the PDF back.
//
// Everything stays on this computer: a server on 127.0.0.1 that answers only a paired
// extension. Pairing: Key opens its own page (/pair/<one-time code>) in the browser; the
// extension reads the token on it and sends it with every request from then on. Requests from
// web pages (they carry an http(s) Origin) and requests without a known token get nothing.
// The extension keeps one request to /next open, so Key never has to open an address in the
// browser to start a job (which would bring the browser forward).
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, join } from "node:path";

export const BRIDGE_PORT = 47615;
const POLL_MS = 20_000;
/** A browser whose extension asked for work this recently is connected. */
const SEEN_MS = 35_000;
const PAIRING_MS = 10 * 60_000;
const MAX_PDF = 300 * 1024 * 1024;

export interface PairedBrowser {
  /** The browser as Key knows it ("chrome", "firefox", "brave"…). */
  id: string;
  name: string;
  token: string;
  pairedAt: number;
  version?: string;
}
export interface BridgeBrowserState {
  id: string;
  name: string;
  connected: boolean;
  version?: string;
  pairedAt: number;
}
export interface BridgeStatus {
  /** The local address could be opened (another copy of Key may hold it). */
  listening: boolean;
  browsers: BridgeBrowserState[];
}
/** Why a fetch through the browser did not bring a PDF. */
export type FetchFailure = "not-connected" | "needs-you" | "refused" | "no-pdf" | "timeout" | "closed" | "failed";
export type FetchResult = { ok: true; path: string; from: string; bytes: number; browser: string } | { ok: false; reason: FetchFailure; detail: string; host?: string; browser?: string };
export interface FetchOptions {
  /** The paired browser to use; the connected one otherwise. */
  browser?: string;
  /** How long a job may take in all (default 90 seconds). */
  timeoutMs?: number;
  /** When the page asks the person for a sign-in or a check: wait this long for them
   * (0, the default, ends the job at once and closes its tab). */
  waitForPersonMs?: number;
  onStatus?(status: string, detail: string): void;
}

type Job = { kind: "pdf"; id: string; url: string } | { kind: "show" | "cancel"; for: string };
interface Line {
  queue: Job[];
  waiting?: (job?: Job) => void;
  seen: number;
}
interface Running {
  browser: string;
  resolve(result: FetchResult): void;
  options: FetchOptions;
  timer: ReturnType<typeof setTimeout>;
  waitingForPerson?: boolean;
}

const sameToken = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Whether a request may be answered at all: for this server, and not from a web page. */
export function allowedRequest(headers: { host?: string; origin?: string }, port = BRIDGE_PORT) {
  if (headers.host !== `127.0.0.1:${port}`) return false;
  const origin = headers.origin;
  return !origin || /^(chrome|moz|safari-web)-extension:\/\//.test(origin) || origin === `http://127.0.0.1:${port}`;
}

export class BrowserBridge {
  private server?: Server;
  private listening = false;
  private paired: PairedBrowser[] = [];
  private readonly pending = new Map<string, { browser: { id: string; name: string }; token: string; until: number }>();
  private readonly lines = new Map<string, Line>();
  private readonly running = new Map<string, Running>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly options: {
      /** Where the paired browsers are kept (userData/browser-bridge.json). */
      file: string;
      /** Where a received PDF is put until the caller takes it. */
      incoming: string;
      port?: number;
      now?: () => number;
    },
  ) {}

  private get port() {
    return this.options.port ?? BRIDGE_PORT;
  }
  private now() {
    return (this.options.now ?? Date.now)();
  }
  onChange(listener: () => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  private changed() {
    for (const listener of this.listeners) listener();
  }

  async start() {
    try {
      const stored = JSON.parse(await readFile(this.options.file, "utf8")) as { browsers?: PairedBrowser[] };
      this.paired = (stored.browsers ?? []).filter((b) => b && typeof b.id === "string" && typeof b.token === "string" && b.token.length >= 32);
    } catch {
      this.paired = [];
    }
    await new Promise<void>((done) => {
      const server = createServer((request, response) => void this.handle(request, response).catch(() => !response.writableEnded && response.writeHead(500).end()));
      server.on("error", () => {
        this.listening = false;
        done();
      });
      server.listen(this.port, "127.0.0.1", () => {
        this.server = server;
        this.listening = true;
        done();
      });
    });
    return this;
  }
  stop() {
    this.server?.close();
    this.server = undefined;
    this.listening = false;
  }

  private saving: Promise<void> = Promise.resolve();
  /** One write after the other (a pairing and its first poll both save). */
  private save() {
    const write = async () => {
      await mkdir(dirname(this.options.file), { recursive: true });
      const temp = `${this.options.file}.${process.pid}.tmp`;
      await writeFile(temp, JSON.stringify({ browsers: this.paired }, null, 2), { mode: 0o600 });
      await rename(temp, this.options.file);
    };
    this.saving = this.saving.then(write, write).catch(() => undefined);
    return this.saving;
  }
  private line(browser: string) {
    let line = this.lines.get(browser);
    if (!line) this.lines.set(browser, (line = { queue: [], seen: 0 }));
    return line;
  }
  private isConnected(browser: string) {
    const line = this.lines.get(browser);
    return !!line && (!!line.waiting || this.now() - line.seen < SEEN_MS);
  }

  status(): BridgeStatus {
    return { listening: this.listening, browsers: this.paired.map((b) => ({ id: b.id, name: b.name, connected: this.isConnected(b.id), version: b.version, pairedAt: b.pairedAt })) };
  }
  /** The browser a fetch would go through now: the preferred one when it is connected, else any. */
  connected(preferred?: string): PairedBrowser | undefined {
    const live = this.paired.filter((b) => this.isConnected(b.id));
    return live.find((b) => b.id === preferred) ?? live[0];
  }

  /** The address to open in `browser` so its extension takes Key's token. */
  beginPairing(browser: { id: string; name: string }) {
    const code = randomBytes(18).toString("base64url");
    for (const [key, entry] of this.pending) if (entry.until < this.now() || entry.browser.id === browser.id) this.pending.delete(key);
    this.pending.set(code, { browser, token: randomBytes(32).toString("base64url"), until: this.now() + PAIRING_MS });
    return `http://127.0.0.1:${this.port}/pair/${code}`;
  }
  async unpair(browser: string) {
    this.paired = this.paired.filter((b) => b.id !== browser);
    this.lines.get(browser)?.waiting?.();
    this.lines.delete(browser);
    await this.save();
    this.changed();
  }

  /** Fetches the PDF behind `url` (an article's or a PDF's address) through a paired browser. */
  fetchPdf(url: string, options: FetchOptions = {}): Promise<FetchResult> {
    const browser = this.connected(options.browser);
    if (!browser) return Promise.resolve({ ok: false, reason: "not-connected", detail: "No browser with the Key extension is connected" });
    if (!/^https:\/\//i.test(url)) return Promise.resolve({ ok: false, reason: "failed", detail: "Only https addresses are fetched", browser: browser.id });
    const id = randomUUID();
    return new Promise<FetchResult>((resolve) => {
      const end = (result: FetchResult) => {
        const mine = this.running.get(id);
        if (!mine) return;
        clearTimeout(mine.timer);
        this.running.delete(id);
        resolve(result);
      };
      const timer = setTimeout(() => {
        this.send(browser.id, { kind: "cancel", for: id });
        end({ ok: false, reason: this.running.get(id)?.waitingForPerson ? "needs-you" : "timeout", detail: "The browser did not bring a PDF in time", browser: browser.id });
      }, options.timeoutMs ?? 90_000);
      this.running.set(id, { browser: browser.id, resolve: end, options, timer });
      this.send(browser.id, { kind: "pdf", id, url });
    });
  }
  /** Brings a job's tab forward in its browser (the person is to finish something there). */
  show(jobId: string) {
    const job = this.running.get(jobId);
    if (job) this.send(job.browser, { kind: "show", for: jobId });
  }

  private send(browser: string, job: Job) {
    const line = this.line(browser);
    if (line.waiting) line.waiting(job);
    else line.queue.push(job);
  }

  private browserOf(request: IncomingMessage) {
    const given = /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1];
    if (!given) return undefined;
    const known = this.paired.find((b) => sameToken(b.token, given));
    if (known) return known;
    // The first request with a pairing's token completes the pairing.
    for (const [code, entry] of this.pending) {
      if (entry.until < this.now() || !sameToken(entry.token, given)) continue;
      this.pending.delete(code);
      const fresh: PairedBrowser = { id: entry.browser.id, name: entry.browser.name, token: entry.token, pairedAt: this.now() };
      this.paired = [...this.paired.filter((b) => b.id !== fresh.id), fresh];
      void this.save();
      this.changed();
      return fresh;
    }
    return undefined;
  }

  private async handle(request: IncomingMessage, response: ServerResponse) {
    if (!allowedRequest(request.headers, this.port)) return void response.writeHead(403).end();
    const at = new URL(request.url ?? "/", `http://127.0.0.1:${this.port}`);
    const [, kind, id, more] = at.pathname.split("/");

    // Key's own pairing page, opened in the browser by Key.
    if (kind === "pair" && request.method === "GET") {
      const entry = this.pending.get(id ?? "");
      const done = !entry && this.paired.some((b) => this.now() - b.pairedAt < PAIRING_MS);
      if (more === "state") return void response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify({ paired: !entry }));
      if (!entry && !done) return void response.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("This link is no longer valid. Connect the browser again from Key's Settings.");
      response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'", "referrer-policy": "no-referrer" });
      return void response.end(pairingPage(entry ? entry.token : "", entry?.browser.name ?? "this browser", id ?? ""));
    }

    const browser = this.browserOf(request);
    if (!browser) return void response.writeHead(401).end();
    const line = this.line(browser.id);
    line.seen = this.now();

    if (kind === "next" && request.method === "GET") {
      const version = at.searchParams.get("version")?.slice(0, 20);
      if (version && version !== browser.version) {
        browser.version = version;
        void this.save();
      }
      const wasConnected = !!line.waiting;
      const answer = (job?: Job) => {
        clearTimeout(timer);
        if (line.waiting === answer) line.waiting = undefined;
        line.seen = this.now();
        if (response.writableEnded || response.destroyed) return void (job && line.queue.unshift(job));
        if (job) response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(job));
        else response.writeHead(204).end();
      };
      const timer = setTimeout(() => answer(), POLL_MS);
      request.on("close", () => {
        if (line.waiting !== answer) return;
        line.waiting = undefined;
        clearTimeout(timer);
      });
      const next = line.queue.shift();
      if (next) return answer(next);
      line.waiting?.();
      line.waiting = answer;
      if (!wasConnected) this.changed();
      return;
    }

    const job = this.running.get(id ?? "");
    if (request.method !== "POST" || (kind !== "status" && kind !== "result")) return void response.writeHead(404).end();
    // A job that ended (timed out, cancelled) takes nothing more.
    if (!job || job.browser !== browser.id) return void request.resume().on("end", () => response.writeHead(410).end());
    const body = await readBody(request, kind === "result" ? MAX_PDF : 64 * 1024);
    if (!body) return void response.writeHead(413).end();

    if (kind === "status") {
      response.writeHead(204).end();
      let told: { status?: string; detail?: string };
      try {
        told = JSON.parse(body.toString("utf8"));
      } catch {
        return;
      }
      const status = String(told.status ?? "").slice(0, 20);
      const detail = String(told.detail ?? "").slice(0, 300);
      job.options.onStatus?.(status, detail);
      const [what, host] = detail.split("|");
      if (status === "needs-you") {
        // A sign-in or a check, the person's to answer in the browser's tab.
        const wait = job.options.waitForPersonMs ?? 0;
        if (!wait) {
          this.send(browser.id, { kind: "cancel", for: id! });
          return job.resolve({ ok: false, reason: "needs-you", detail: what === "check" ? "The site asks to check that you are human" : "The site asks you to sign in", host, browser: browser.id });
        }
        if (!job.waitingForPerson) {
          job.waitingForPerson = true;
          clearTimeout(job.timer);
          job.timer = setTimeout(() => {
            this.send(browser.id, { kind: "cancel", for: id! });
            job.resolve({ ok: false, reason: "needs-you", detail: what === "check" ? "The site asks to check that you are human" : "The site asks you to sign in", host, browser: browser.id });
          }, wait);
        }
      } else if (status === "refused") job.resolve({ ok: false, reason: "refused", detail: `The site refused the request (${what})`, host, browser: browser.id });
      else if (status === "no-pdf") job.resolve({ ok: false, reason: "no-pdf", detail: "The page shows no PDF to this browser", host: detail, browser: browser.id });
      else if (status === "closed") job.resolve({ ok: false, reason: "closed", detail: "The tab was closed before a PDF arrived", browser: browser.id });
      else if (status === "failed") job.resolve({ ok: false, reason: "failed", detail, browser: browser.id });
      return;
    }

    if (body.subarray(0, 5).toString("latin1") !== "%PDF-") return void response.writeHead(400).end();
    // In a folder of its own: whoever takes the file removes the folder.
    await mkdir(join(this.options.incoming, id!), { recursive: true });
    const path = join(this.options.incoming, id!, "Article.pdf");
    await writeFile(path, body);
    response.writeHead(204).end();
    job.resolve({ ok: true, path, from: at.searchParams.get("from") ?? "", bytes: body.length, browser: browser.id });
  }
}

function readBody(request: IncomingMessage, limit: number) {
  return new Promise<Buffer | undefined>((resolve) => {
    const parts: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        resolve(undefined);
        request.destroy();
      } else parts.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(parts)));
    request.on("error", () => resolve(undefined));
  });
}

/** Key's page in the browser while pairing. The extension's script reads the token from it;
 * without the extension it says how to get it, and connects by itself once it is there. */
function pairingPage(token: string, browser: string, code: string) {
  return `<!doctype html><html lang="en"${token ? ` data-key-token="${escapeHtml(token)}"` : ""}><head><meta charset="utf-8"><title>Connect ${escapeHtml(browser)} to Key</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><style>
html{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
main{max-width:30rem;padding:2rem}h1{font-size:1.35rem;margin:0 0 .5rem}p{margin:.5rem 0}#state{font-weight:600}ol{padding-left:1.2rem}small{opacity:.7}
</style></head><body><main>
<h1>Connect ${escapeHtml(browser)} to Key</h1>
<p id="state">${token ? "Waiting for the Key extension…" : "Connected. You can close this tab."}</p>
<div id="help" hidden><p>The Key extension is not installed in this browser yet, or it is turned off.</p>
<ol><li>In Key, open Settings → Web → Library access and choose “Get the extension”.</li><li>Install it in this browser and keep this tab open: it connects by itself.</li></ol></div>
<p><small>This page is served by Key on this computer. Nothing here is sent anywhere else.</small></p>
</main><script>
if (${token ? "true" : "false"}) {
  const started = Date.now();
  const check = async () => {
    const state = await fetch(${JSON.stringify(`/pair/${code}/state`)}).then((r) => r.json()).catch(() => ({}));
    if (state.paired) return void (document.getElementById("state").textContent = "Connected. You can close this tab.", document.getElementById("help").hidden = true);
    if (Date.now() - started > 4000) document.getElementById("help").hidden = false;
    // The extension, installed meanwhile, reads the token when the page loads again.
    if (Date.now() - started > 8000 && !document.hidden) return location.reload();
    setTimeout(check, 1000);
  };
  setTimeout(check, 1000);
}
</script></body></html>`;
}
