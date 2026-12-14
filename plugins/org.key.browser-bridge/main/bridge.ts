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
import { mkdir, readFile, rename, writeFile, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, join } from "node:path";

import { web, clipInput, previewInput, draftInput, searchInput, pickInput, citeInput, bibliographyInput, documentInput, fullTextInput, transcriptInput, contributeInput, bibImportInput, doiInput, type ExtensionApi } from "./extension-api";
import { pillSettings as normalizePill, type PillState } from "./pill-settings";

export const BRIDGE_PORT = 47615;
const POLL_MS = 20_000;
/** A browser whose extension asked for work this recently is connected. */
const SEEN_MS = 35_000;
/** How long Key's page in the browser can connect it (time to install the extension). */
const PAIRING_MS = 30 * 60_000;
const MAX_PDF = 300 * 1024 * 1024;
const MAX_PAGE = 12 * 1024 * 1024;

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
export type FetchResult =
  | { ok: true; path: string; from: string; bytes: number; browser: string }
  /** `page`: the article's page as the browser showed it (its HTML, in a folder of its own that
   * the caller removes), for Key to keep when no PDF came. */
  | { ok: false; reason: FetchFailure; detail: string; host?: string; browser?: string; page?: { path: string; url: string } };
export interface FetchOptions {
  /** The paired browser to use; the connected one otherwise. */
  browser?: string;
  /** How long a job may take in all (default 90 seconds). */
  timeoutMs?: number;
  /** When the page asks the person for a sign-in or a check: wait this long for them
   * (0, the default, ends the job at once and closes its tab). */
  waitForPersonMs?: number;
  /** The PDF's own address, where the site's addresses give it: asked for after the page, when
   * the page points to no PDF itself. */
  pdf?: string;
  /** The article's title, for the card the extension shows on a page that needs the person. */
  title?: string;
  /** The article's DOI: a page that says it is another article gives no PDF. */
  doi?: string;
  /** The person asked for this one article: a page that shows no PDF by itself stays open too
   * (they may have to click through to it), for as long as `waitForPersonMs`. */
  stay?: boolean;
  /** The job waits for the person in its browser tab (`show(jobId)` takes them there). */
  onNeedsYou?(need: PersonNeeded): void;
  onStatus?(status: string, detail: string): void;
}

/** What a waiting job needs from the person: to sign in, to pass a check, or to click through
 * to the PDF on a page that does not show it by itself. */
export interface PersonNeeded {
  jobId: string;
  what: "sign-in" | "check" | "page";
  host: string;
  browser: { id: string; name: string };
}
/** A review output waiting for the extension (its outbox): taken over `GET /outbox`,
 *  inserted with the document API's `block` operation, acknowledged over `POST /outbox/<id>`. */
export interface OutboxItem {
  id: string;
  block: Record<string, unknown>;
  target?: Record<string, unknown>;
  state: "pending" | "taken" | "inserted" | "failed" | "expired";
  detail?: string;
  /** The browser that took it. */
  browser?: string;
  at: number;
}
/** How long an output waits to be taken (and, taken, to be acknowledged). */
export const OUTBOX_MS = 10 * 60_000;
const MAX_BLOCK = 8 * 1024 * 1024;
type Job = { kind: "reload" } | { kind: "outbox" } | { kind: "settings" } | { kind: "pdf"; id: string; url: string; stay?: boolean; pdf?: string; title?: string; doi?: string } | { kind: "show" | "cancel"; for: string };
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
  /** What the person was last told is needed. */
  needed?: string;
  /** The article's page as the browser last sent it. */
  page?: { path: string; url: string };
}

const sameToken = (a: string, b: string) => {
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};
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
  private readonly pending = new Map<string, { browser: { id: string; name: string; kind?: "chrome" | "firefox" }; token: string; until: number }>();
  private readonly lines = new Map<string, Line>();
  private readonly running = new Map<string, Running>();
  private readonly listeners = new Set<() => void>();
  private readonly outbox = new Map<string, OutboxItem>();
  /** The floating button's settings, mirrored from (and to) the extension (pill-settings.ts). */
  private pill?: PillState;

  constructor(
    private readonly options: {
      /** Where the paired browsers are kept (userData/browser-bridge.json). */
      file: string;
      /** Where a received PDF is put until the caller takes it. */
      incoming: string;
      port?: number;
      now?: () => number;
      /** Explicit development opt-in; never reload a production browser implicitly. */
      developmentReload?: boolean;
      extension?: ExtensionApi;
      /** Shows the extension's folder for that kind of browser in the file manager (the
       * connect page's button); false when this build of Key carries no extension. */
      revealExtension?(kind: "chrome" | "firefox"): boolean;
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
      const stored = JSON.parse(await readFile(this.options.file, "utf8")) as { browsers?: PairedBrowser[]; pill?: { settings?: unknown; changedAt?: unknown } };
      this.paired = (stored.browsers ?? []).filter((b) => b && typeof b.id === "string" && typeof b.token === "string" && b.token.length >= 32);
      if (stored.pill && typeof stored.pill.changedAt === "number") this.pill = { settings: normalizePill(stored.pill.settings), changedAt: stored.pill.changedAt };
    } catch {
      this.paired = [];
    }
    await new Promise<void>((done) => {
      const server = createServer((request, response) => void this.handle(request, response).catch(() => !response.writableEnded && response.writeHead(500).end()));
      server.headersTimeout = 10_000;
      server.requestTimeout = 30_000;
      server.maxConnections = 64;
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
    this.server?.closeAllConnections?.();
    this.server = undefined;
    this.listening = false;
  }

  private saving: Promise<void> = Promise.resolve();
  /** Resolves once every queued save of the paired browsers has reached the disk. */
  saved(): Promise<void> { return this.saving; }
  /** One write after the other (a pairing and its first poll both save). */
  private save() {
    const write = async () => {
      await mkdir(dirname(this.options.file), { recursive: true });
      const temp = `${this.options.file}.${process.pid}.tmp`;
      await writeFile(temp, JSON.stringify({ browsers: this.paired, ...(this.pill ? { pill: this.pill } : {}) }, null, 2), { mode: 0o600 });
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

  /** Reloads paired extensions over their existing authenticated job channel. */
  reloadExtensions(): number {
    if (!this.options.developmentReload || this.running.size) return 0;
    const browsers = this.paired.filter((b) => this.isConnected(b.id));
    for (const browser of browsers) {
      const line = this.line(browser.id);
      if (!line.queue.some((job) => job.kind === "reload")) this.send(browser.id, { kind: "reload" });
    }
    return browsers.length;
  }

  /** The floating button's settings as Key has them (the extension's defaults until it says). */
  pillSettings(): PillState {
    return this.pill ?? { settings: normalizePill({}), changedAt: 0 };
  }
  /** New floating button settings, from Key's Settings (now) or a browser (when it changed
   * there). An older copy than Key's is ignored; the other connected browsers are told. */
  async setPillSettings(raw: unknown, changedAt = this.now(), from?: string): Promise<PillState> {
    if (!Number.isFinite(changedAt) || changedAt <= (this.pill?.changedAt ?? 0)) return this.pillSettings();
    this.pill = { settings: normalizePill(raw), changedAt: Math.min(changedAt, this.now() + 60_000) };
    for (const browser of this.paired) {
      if (browser.id === from || !this.isConnected(browser.id)) continue;
      const line = this.line(browser.id);
      if (!line.queue.some((job) => job.kind === "settings")) this.send(browser.id, { kind: "settings" });
    }
    await this.save();
    this.changed();
    return this.pill;
  }

  /** The address to open in `browser` so its extension takes Key's token. */
  beginPairing(browser: { id: string; name: string; kind?: "chrome" | "firefox" }) {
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
        // Without a PDF the page the browser showed goes along; with one it is not needed.
        resolve(!result.ok && mine.page ? { ...result, page: mine.page } : result);
      };
      const timer = setTimeout(() => {
        this.send(browser.id, { kind: "cancel", for: id });
        end({ ok: false, reason: this.running.get(id)?.waitingForPerson ? "needs-you" : "timeout", detail: "The browser did not bring a PDF in time", browser: browser.id });
      }, options.timeoutMs ?? 90_000);
      this.running.set(id, { browser: browser.id, resolve: end, options, timer });
      this.send(browser.id, { kind: "pdf", id, url, ...(options.stay ? { stay: true } : {}), ...(options.pdf && /^https:\/\//i.test(options.pdf) ? { pdf: options.pdf } : {}), ...(options.title ? { title: options.title.slice(0, 200) } : {}), ...(options.doi ? { doi: options.doi.slice(0, 200) } : {}) });
    });
  }
  /** Brings a job's tab forward in its browser (the person is to finish something there).
   * Answers the browser it is in, or nothing when the job is over. */
  show(jobId: string) {
    const job = this.running.get(jobId);
    if (!job) return undefined;
    this.send(job.browser, { kind: "show", for: jobId });
    return this.paired.find((b) => b.id === job.browser);
  }
  /** Gives a waiting job up (its tab is closed). */
  cancel(jobId: string) {
    const job = this.running.get(jobId);
    if (!job) return;
    this.send(job.browser, { kind: "cancel", for: jobId });
    job.resolve({ ok: false, reason: "closed", detail: "Given up", browser: job.browser });
  }

  /** Puts an output in the outbox and tells waiting extensions there is something to take
   *  (they ask for it; nothing is pushed into a page). */
  outboxPut(item: { block: Record<string, unknown>; target?: Record<string, unknown> }): { id: string; queued: boolean; connected: boolean } {
    if (!item.block || typeof item.block !== "object") throw Error("An output needs its block");
    if (JSON.stringify(item.block).length > MAX_BLOCK) throw Error("This output is too large for the browser");
    this.expireOutbox();
    const id = randomUUID();
    this.outbox.set(id, { id, block: item.block, ...(item.target ? { target: item.target } : {}), state: "pending", at: this.now() });
    const live = this.paired.filter((b) => this.isConnected(b.id));
    for (const b of live) if (!this.line(b.id).queue.some((j) => j.kind === "outbox")) this.send(b.id, { kind: "outbox" });
    return { id, queued: true, connected: live.length > 0 };
  }
  /** Where an output is: waiting, taken, inserted, failed (with what the extension said) or expired. */
  outboxStatus(id: string): { id: string; state: "pending" | "inserted" | "failed" | "expired"; detail?: string } | undefined {
    this.expireOutbox();
    const item = this.outbox.get(id);
    if (!item) return undefined;
    return { id, state: item.state === "taken" ? "pending" : item.state, ...(item.detail ? { detail: item.detail } : {}) };
  }
  private expireOutbox() {
    for (const item of this.outbox.values()) {
      const age = this.now() - item.at;
      if ((item.state === "pending" || item.state === "taken") && age > OUTBOX_MS) { item.state = "expired"; item.detail = "No browser took it"; }
      if (age > 6 * OUTBOX_MS) this.outbox.delete(item.id);
    }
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

    // Key's own connect page, opened in the browser by Key: it walks the person through
    // installing the extension, and the extension takes Key's token from it.
    if (kind === "pair") {
      const entry = this.pending.get(id ?? "");
      if (request.method === "POST" && more === "folder") {
        // The page's "Show the extension's folder" button.
        const shown = !!entry && !!this.options.revealExtension?.(entry.browser.kind ?? "chrome");
        return void request.resume().on("end", () => response.writeHead(shown ? 204 : 404).end());
      }
      if (request.method !== "GET") return void response.writeHead(405).end();
      const done = !entry && this.paired.some((b) => this.now() - b.pairedAt < PAIRING_MS);
      if (more === "state") return void response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify({ paired: !entry }));
      if (!entry && !done) return void response.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("This link is no longer valid. Connect the browser again from Key's Settings.");
      response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'", "referrer-policy": "no-referrer" });
      return void response.end(connectPage({ token: entry ? entry.token : "", browser: entry?.browser.name ?? "this browser", kind: entry?.browser.kind ?? "chrome", code: id ?? "" }));
    }

    const browser = this.browserOf(request);
    if (!browser) return void response.writeHead(401).end();
    const line = this.line(browser.id);
    line.seen = this.now();

    if (kind === "info" && request.method === "GET") {
      return void response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify({ browser: browser.id, ...(await this.options.extension?.info() ?? { canClip: false, canCite: false }) }));
    }

    // The floating button's settings: the extension reads Key's copy and sends its own.
    if (kind === "settings") {
      const send = (status: number, value: unknown) => response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(value));
      if (request.method === "GET") return void send(200, this.pillSettings());
      if (request.method !== "POST") return void send(405, { error: "Use GET or POST" });
      const body = await readBody(request, 64 * 1024);
      if (!body) return void send(413, { error: "Settings are too large" });
      try {
        const input = JSON.parse(body.toString("utf8")) as { pill?: unknown; changedAt?: unknown };
        if (!input?.pill || typeof input.pill !== "object" || typeof input.changedAt !== "number") throw Error("Invalid settings");
        return void send(200, await this.setPillSettings(input.pill, input.changedAt, browser.id));
      } catch (error) { return void send(400, { error: error instanceof Error ? error.message : "Invalid settings" }); }
    }

    if (["targets", "styles"].includes(kind ?? "") && request.method === "GET") {
      const send = (status: number, value: unknown) => response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(value));
      try {
        const workspaceId = at.searchParams.get("workspaceId") ?? undefined;
        if (workspaceId !== undefined && workspaceId.length > 200) throw Error("Invalid workspace");
        const operation = kind === "styles" ? this.options.extension?.styles : this.options.extension?.targets;
        if (!operation) return void send(503, { error: "Update Key to use this browser panel" });
        return void send(200, await operation(workspaceId));
      } catch (error) { return void send(400, { error: error instanceof Error ? error.message : "Could not list save destinations" }); }
    }

    if (kind === "clip-pdf" && request.method === "POST") {
      const send = (status: number, result: unknown) => response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(result));
      if (!this.options.extension?.pdf) return void send(503, { error: "Browser PDF importing is unavailable" });
      let url: string;
      try { url = web(at.searchParams.get("url")); } catch { return void send(400, { error: "Invalid PDF URL" }); }
      const body = await readBody(request, MAX_PDF);
      if (!body) return void send(413, { error: "PDF exceeds 300 MB" });
      if (body.subarray(0, 5).toString("latin1") !== "%PDF-") return void send(400, { error: "This response is not a PDF" });
      const directory = join(this.options.incoming, randomUUID());
      try {
        await mkdir(directory, { recursive: true });
        const path = join(directory, "Article.pdf"); await writeFile(path, body);
        const workspace = at.searchParams.get("workspaceId") || undefined;
        if (workspace && workspace.length > 200) throw Error("Invalid workspace");
        const sourceId = at.searchParams.get("sourceId") || undefined;
        if (sourceId && sourceId.length > 200) throw Error("Invalid source");
        // A full-text capture: the PDF becomes the saved source's full text, with where it came from.
        if (sourceId && at.searchParams.get("fullText") === "1") {
          if (!this.options.extension.fullText) throw Error("Update Key to capture full texts");
          return void send(200, await this.options.extension.fullText({ sourceId, kind: "pdf", url, path, ...(workspace ? { workspaceId: workspace } : {}) }));
        }
        return void send(200, await this.options.extension.pdf(path, url, workspace, sourceId));
      } catch (error) { return void send(400, { error: error instanceof Error ? error.message : "PDF import failed" }); }
      finally { await rm(directory, { recursive: true, force: true }); }
    }

    if (["clip", "preview", "save", "search", "pick", "cited", "cite", "bibtex", "document", "full-text", "transcript", "contributions", "contribute", "import-bib", "add-doi"].includes(kind ?? "") && request.method === "POST") {
      const send = (status: number, result: unknown) => response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(result));
      const api = this.options.extension;
      if (!api) return void send(503, { error: "This version of Key does not support browser sources or citations" });
      const body = await readBody(request, ["clip", "preview", "save", "bibtex", "document", "full-text", "import-bib"].includes(kind ?? "") ? 9 * 1024 * 1024 : kind === "transcript" ? 5 * 1024 * 1024 : 64 * 1024);
      if (!body) return void send(413, { error: "Request is too large" });
      try {
        const input = JSON.parse(body.toString("utf8"));
        let result: unknown;
        if (kind === "save") { if (!api.save) throw Error("Update Key to save edited pages"); result = await api.save({ ...clipInput(input), draft: draftInput(input?.draft) }); }
        else if (kind === "preview") { if (!api.preview) throw Error("Update Key to preview pages"); result = await api.preview(previewInput(input)); }
        else if (kind === "clip") result = await api.clip(clipInput(input));
        else if (kind === "full-text") { if (!api.fullText) throw Error("Update Key to capture full texts"); result = await api.fullText(fullTextInput(input)); }
        else if (kind === "transcript") { if (!api.transcript) throw Error("Update Key to save video transcripts"); result = await api.transcript(transcriptInput(input)); }
        else if (kind === "document") { if (!api.document) throw Error("Update Key to read documents in the browser panel"); result = await api.document(documentInput(input)); }
        else if (kind === "contributions") { if (!api.contributions) throw Error("Update Key to use plugins in the browser"); result = await api.contributions(web((input as { url?: unknown })?.url)); }
        else if (kind === "contribute") { if (!api.contribute) throw Error("Update Key to use plugins in the browser"); result = await api.contribute(contributeInput(input)); }
        else if (kind === "search") { const p = searchInput(input); result = await api.search(p.query, p.workspaceId); }
        else if (kind === "cited") { if (!api.cited) throw Error("Update Key to show the citation at the cursor"); result = await api.cited(pickInput(input)); }
        else if (kind === "pick") { if (!api.pick) throw Error("Update Key to cite with Key’s finder"); result = await api.pick(pickInput(input)); }
        else if (kind === "import-bib") { if (!api.importBibliography) throw Error("Update Key to add sources from a document's .bib file"); result = await api.importBibliography(bibImportInput(input)); }
        else if (kind === "add-doi") { if (!api.addDoi) throw Error("Update Key to save a page by its DOI"); result = await api.addDoi(doiInput(input)); }
        else if (at.pathname === "/bibtex") { if (!api.bibliography) throw Error("Update Key to edit bibliographies"); const p = bibliographyInput(input); result = await api.bibliography(p.existing, p.incoming, p.workspaceId); }
        else { const p = citeInput(input); result = p.items || p.style || p.locale ? await api.cite(p.ids, p.workspaceId, { ...(p.items ? { items: p.items } : {}), ...(p.style ? { style: p.style } : {}), ...(p.locale ? { locale: p.locale } : {}) }) : await api.cite(p.ids, p.workspaceId); }
        return void send(200, result);
      } catch (error) {
        // A refusal with a code (Media turned off) lets the extension explain it.
        const code = (error as { code?: unknown } | null)?.code;
        return void send(400, { error: error instanceof Error ? error.message : "Browser request failed", ...(error instanceof Error && error.name === "BridgeRefusal" && typeof code === "string" ? { code } : {}) });
      }
    }

    if (kind === "outbox") {
      const send = (status: number, value?: unknown) => value === undefined ? response.writeHead(status).end() : response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(value));
      this.expireOutbox();
      if (!id && request.method === "GET") {
        // The waiting outputs, taken by this browser (another browser does not get them too).
        const items = [...this.outbox.values()].filter((item) => item.state === "pending");
        for (const item of items) { item.state = "taken"; item.browser = browser.id; item.at = this.now(); }
        return void send(200, { items: items.map(({ id, block, target }) => ({ id, block, ...(target ? { target } : {}) })) });
      }
      if (id && request.method === "POST") {
        const item = this.outbox.get(id);
        if (!item || item.browser !== browser.id || item.state !== "taken") return void request.resume().on("end", () => send(410));
        const body = await readBody(request, 64 * 1024);
        if (!body) return void send(413);
        let told: { ok?: unknown; detail?: unknown };
        try { told = JSON.parse(body.toString("utf8")); } catch { return void send(400, { error: "Invalid acknowledgement" }); }
        item.state = told.ok === true ? "inserted" : "failed";
        const detail = typeof told.detail === "string" ? told.detail.slice(0, 300) : "";
        if (detail) item.detail = detail;
        this.changed();
        return void send(204);
      }
      return void send(405);
    }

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
    if (request.method !== "POST" || (kind !== "status" && kind !== "result" && kind !== "page")) return void response.writeHead(404).end();
    // A job that ended (timed out, cancelled) takes nothing more.
    if (!job || job.browser !== browser.id) return void request.resume().on("end", () => response.writeHead(410).end());
    const body = await readBody(request, kind === "result" ? MAX_PDF : kind === "page" ? MAX_PAGE : 64 * 1024);
    if (!body) return void response.writeHead(413).end();

    // The article's page as the browser shows it: kept beside the job, the latest one counts.
    if (kind === "page") {
      const url = at.searchParams.get("url") ?? "";
      if (!/^https:\/\//i.test(url) || !body.length) return void response.writeHead(400).end();
      await mkdir(join(this.options.incoming, id!), { recursive: true });
      const path = join(this.options.incoming, id!, "Page.html");
      await writeFile(path, body);
      job.page = { path, url };
      return void response.writeHead(204).end();
    }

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
        // A sign-in, a check or a click through to the PDF: the person's, in the browser's tab.
        const need = what === "check" || what === "page" ? what : "sign-in";
        const why = need === "check" ? "The site asks to check that you are human" : need === "page" ? "The page does not show its PDF by itself" : "The site asks you to sign in";
        const wait = job.options.waitForPersonMs ?? 0;
        const giveUp = () => {
          this.send(browser.id, { kind: "cancel", for: id! });
          job.resolve({ ok: false, reason: need === "page" ? "no-pdf" : "needs-you", detail: why, host, browser: browser.id });
        };
        if (!wait) return giveUp();
        if (!job.waitingForPerson) {
          job.waitingForPerson = true;
          clearTimeout(job.timer);
          job.timer = setTimeout(giveUp, wait);
        }
        // Said again when what is needed changes (the sign-in done, now a click).
        if (job.needed !== `${need}|${host}`) {
          job.needed = `${need}|${host}`;
          job.options.onNeedsYou?.({ jobId: id!, what: need, host: host ?? "", browser: { id: browser.id, name: browser.name } });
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
    let exceeded = false;
    request.on("data", (chunk: Buffer) => {
      if (exceeded) return;
      size += chunk.length;
      if (size > limit) {
        exceeded = true;
        resolve(undefined);
      } else parts.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(parts)));
    request.on("error", () => resolve(undefined));
  });
}

/** Key's page in the browser for connecting it: what the extension is for, how to install it
 * in this kind of browser, and whether it has connected. The extension's script reads the
 * token from the page; the page loads itself again while it waits, so an extension installed
 * meanwhile gets to read it. */
function connectPage({ token, browser, kind, code }: { token: string; browser: string; kind: "chrome" | "firefox"; code: string }) {
  const name = escapeHtml(browser);
  const install =
    kind === "firefox"
      ? `<li>Choose <b>Show the extension’s folder</b> below.</li>
<li>In a new tab, open <code>about:debugging#/runtime/this-firefox</code> (copy it into the address bar).</li>
<li>Choose <b>Load Temporary Add-on…</b> and pick <code>manifest.json</code> in the folder Finder is showing.</li>`
      : `<li>Choose <b>Show the extension’s folder</b> below.</li>
<li>In a new tab, open <code>chrome://extensions</code> (copy it into the address bar) and turn on <b>Developer mode</b>, at the top right.</li>
<li>Choose <b>Load unpacked</b> and pick the folder Finder is showing.</li>`;
  return `<!doctype html><html lang="en"${token ? ` data-key-token="${escapeHtml(token)}"` : ""}><head><meta charset="utf-8"><title>Connect ${name} to Key</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><style>
:root{--kx-font-mono:ui-monospace,SFMono-Regular,Menlo,monospace}
html{color-scheme:light dark}
body{margin:0;min-height:100vh;display:grid;place-items:center;font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;background:Canvas;color:CanvasText}
main{width:min(34rem,100vw - 3rem);padding:2.5rem 0}
h1{font-size:1.5rem;line-height:1.25;margin:0 0 .4rem}
.lede{margin:0 0 1.6rem;opacity:.75}
section{border:1px solid color-mix(in srgb,CanvasText 14%,transparent);border-radius:12px;padding:1rem 1.15rem;margin:.75rem 0}
section h2{display:flex;align-items:center;gap:.6rem;font-size:1rem;margin:0}
.n{display:grid;place-items:center;flex:none;width:1.5rem;height:1.5rem;border-radius:50%;font-size:.8rem;font-weight:600;background:color-mix(in srgb,CanvasText 10%,transparent)}
section[data-done] .n{background:#1f8f4e;color:#fff}
section[data-done] .n::before{content:"✓"}section[data-done] .n span{display:none}
section[data-off]{opacity:.5}
ol{margin:.7rem 0 .2rem;padding-left:1.3rem}li{margin:.3rem 0}
code{font:.86em var(--kx-font-mono);padding:.1em .35em;border-radius:5px;background:color-mix(in srgb,CanvasText 8%,transparent);user-select:all}
button{font:inherit;margin-top:.7rem;padding:.4rem .9rem;border-radius:8px;border:1px solid color-mix(in srgb,CanvasText 22%,transparent);background:Canvas;color:CanvasText;cursor:pointer}
button:hover{background:color-mix(in srgb,CanvasText 6%,Canvas)}
p{margin:.55rem 0 0}.quiet{opacity:.7;font-size:.9rem}
footer{margin-top:1.4rem;opacity:.6;font-size:.85rem}
</style></head><body><main>
<h1>Connect ${name} to Key</h1>
<p class="lede">Accessing full texts through your institution requires the Key browser extension. With it, Key fetches an article in a background tab of ${name}, where you are signed in to your library, and closes the tab again.</p>
<section id="install"><h2><span class="n"><span>1</span></span>Install the Key extension in ${name}</h2>
<div id="how"><ol>${install}</ol>
<button id="folder" type="button">Show the extension’s folder</button>
<p class="quiet" id="folder-note">The extension is not in the browsers’ stores yet, which is why it is installed by hand, once.</p></div></section>
<section id="connect" data-off><h2><span class="n"><span>2</span></span>Connect</h2>
<p id="state">${token ? "Waiting for the extension. This happens by itself once it is installed." : "Connected."}</p></section>
<section id="done" data-off><h2><span class="n"><span>3</span></span>Go back to Key</h2>
<p>Use Find PDF as usual. The first time, your library may ask you to sign in: Key tells you and takes you to that tab.</p></section>
<footer>This page is served by Key on this computer. Nothing here is sent anywhere else.</footer>
</main><script>
const paired = () => {
  for (const id of ["install", "connect"]) document.getElementById(id).setAttribute("data-done", "");
  for (const id of ["connect", "done"]) document.getElementById(id).removeAttribute("data-off");
  document.getElementById("how").hidden = true;
  document.getElementById("state").textContent = "Connected. ${name} is ready.";
};
document.getElementById("folder").onclick = async () => {
  const answer = await fetch(${JSON.stringify(`/pair/${code}/folder`)}, { method: "POST" }).catch(() => undefined);
  document.getElementById("folder-note").textContent = answer && answer.ok ? "Finder is showing the folder. Keep this tab open: it connects by itself." : "This copy of Key carries no extension.";
  sessionStorage.setItem("key-folder", "1");
};
if (sessionStorage.getItem("key-folder")) document.getElementById("folder-note").textContent = "Finder showed the folder. Keep this tab open: it connects by itself.";
if (${token ? "false" : "true"}) paired();
else {
  const started = Date.now();
  let taken = false;
  // The extension took the token: it connects within a moment, and the page stays as it is.
  document.addEventListener("key-token-taken", () => (taken = true));
  const check = async () => {
    const state = await fetch(${JSON.stringify(`/pair/${code}/state`)}).then((r) => r.json()).catch(() => ({}));
    if (state.paired) return paired();
    if (taken) return void setTimeout(check, 300);
    // An extension installed meanwhile reads the token only when the page loads: load it again
    // now and then, while this tab is in front and nothing on it is being read out.
    if (Date.now() - started > 6000 && !document.hidden) return location.reload();
    setTimeout(check, 1000);
  };
  setTimeout(check, 1000);
}
</script></body></html>`;
}
