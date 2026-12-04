// The office editors' engine: one key-office-host process (plugins/org.key.office/crates/key-office: DOCX through
// vendor/key-docx, Key's WordCraft fork, and PPTX through vendor/key-pptx, Key's DeckCraft fork)
// for the whole app, started with the first document and again after a crash. One render queue,
// tile cache and byte budget serve every document of every engine. It speaks the same framed
// stdio protocol as the library hosts, so it runs on RustHost. Document tabs open both kinds:
// Word, OpenDocument and RTF files in the DOCX engine, PowerPoint decks in the PPTX engine. The
// host routes a request by its document (ids are unique across engines), else by the file's
// extension or `format`; requests that name neither (`doc.recoverable`) say `format: "pptx"`
// for decks.
//
// Renderers reach it over a MessagePort each (`connect`), not over ipcMain.handle: a page of
// tiles is megabytes, and the library's IPC must never queue behind it. The port carries
// `{ id, command, args, binary? }` requests and `{ id, ok, result | error, binary? }` answers,
// plus `{ event }` frames: the host's events for documents that renderer opened, and
// `{ event: "host.exited" }` when the process ended with its documents. `{ barrier: n }` goes to
// the page and comes back as it is (`settle`): the port keeps order, so everything the page sent
// before it (the last keystrokes) has arrived by then.
import { MessageChannelMain, type MessagePortMain, type WebContents } from "electron";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { userInfo } from "node:os";
import { RustHost } from "../../../apps/key-office/apps/key/src/main/rust-bridge";
import { logLine } from "../../../apps/key-office/apps/key/src/main/app-notices";

// Which files are documents is the shell's (shared/document-kinds.ts): the library knows them
// while Office is off.
import { officeKind, type OfficeKind } from "../../../apps/key-office/apps/key/src/shared/document-kinds";
export { DOCUMENT_EXTENSIONS, PRESENTATION_EXTENSIONS, WORD_EXTENSIONS, isDocumentPath, isPresentationPath, officeKind, type OfficeKind } from "../../../apps/key-office/apps/key/src/shared/document-kinds";

/** Calls that read or write whole files may take a while on a large document. */
const LONG = new Set(["doc.open", "doc.openBytes", "doc.save", "doc.export", "doc.autosave", "doc.openRecovered", "actions.run"]);
/** Answers that name a newly opened document. */
const OPENS = new Set(["doc.new", "doc.open", "doc.openBytes", "doc.openRecovered", "doc.attach"]);
/** Calls whose patch can announce a document a command made (`{kind: "openDocument", doc}`). */
const MAKES = new Set(["cmd.run", "cmd.runSteps", "input.key"]);

type Patch = { doc: number; dirty: boolean; [key: string]: unknown };
/** A copy of unsaved changes the engine kept (`doc.recoverable`), and whose it is. */
export type RecoveryCopy = { id: string; name: string; savedAt: string; path?: string; format: OfficeKind };
type Request = { id: number; command: string; args?: Record<string, unknown>; binary?: Uint8Array };
/** `{ cancel: id }` from the page: it no longer wants that request (a tile scrolled away). */
type Cancel = { cancel: number };
/** `{ barrier: n }` back from the page (see `settle`). */
type Barrier = { barrier: number };

interface Connection {
  port: MessagePortMain;
  contents: WebContents;
  docs: Set<number>;
  /** Requests not answered yet, to drop one the page cancels while it waits in the bridge. */
  waiting: Map<number, AbortController>;
  /** Edits under way (every call but drawing), by document: what `settle` waits for. */
  edits: Map<number, Set<Promise<void>>>;
  /** Barriers sent to the page and not back yet. */
  barriers: Map<number, () => void>;
}

/** A render request's priority (the editor's `prio`) as the bridge's class: the tile under the
 *  caret goes with the keystroke, prefetch and thumbnails behind everything on screen (the
 *  bridge gives background work two slots, so visible tiles and typing always find one). */
const RENDER_CLASS = { caret: "interactive", visible: "visible", prefetch: "background", background: "background" } as const;

export class OfficeHost {
  private host?: RustHost;
  private connections = new Set<Connection>();
  private owners = new Map<number, Connection>();

  /** `onSaved`: a document was written to `path` (by the main process or by the editor's own
   *  Save As), so the tab showing it follows the file. `recoveryDir`: where the engine keeps
   *  copies of unsaved changes for after a crash. `userDictionary`: Key's user dictionary file,
   *  which Add to Dictionary in every document and deck writes. `beforeClose`: a page went with documents
   *  still open (a reload, a crash): they are saved before they close. */
  constructor(
    private readonly executable: string,
    private readonly onSaved?: (doc: number, path: string) => void,
    private readonly options: {
      recoveryDir?: string;
      userDictionary?: string;
      beforeClose?: (doc: number) => Promise<unknown>;
      /** Key's spelling choice for the host's environment, read each time it starts (main/spelling.ts). */
      spellingEnv?: () => Record<string, string>;
      /** Proofing's events (`proof.wanted`, `proof.dictionaryChanged`, `proof.ignored`). */
      onProof?: (name: string, result: Record<string, unknown>) => void;
      /** The process just started (before its first request is answered). */
      onStart?: () => void;
      /** A page opened a document (Key's AutoCorrect list goes into its engine). */
      onOpened?: (doc: number) => void;
      /** How long the engine stays up with no document open and nothing asked (then it ends;
       *  the next call starts it again). */
      idleMs?: number;
    } = {},
  ) {}

  /** Ends the engine once no document has been open and nothing asked of it for `idleMs`: a
   *  closed last document should not keep a process and its memory. */
  private idleTimer?: ReturnType<typeof setTimeout>;
  private armIdle(): void {
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    if (this.ended || !this.host || this.owners.size || this.closing.size) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined;
      const host = this.host;
      if (!host || this.ended || this.owners.size || this.closing.size) return;
      if (!host.isIdle()) return this.armIdle();
      // Let go of it at once, so a call that comes while it ends starts a new one.
      this.host = undefined;
      void host.shutdown(5000).then((clean) => logLine("info", `The document engine ended after ${Math.round(this.idleMs / 1000)} s with no document open${clean ? "" : " (stopped)"}`));
    }, this.idleMs);
    this.idleTimer.unref?.();
  }
  private get idleMs(): number {
    return this.options.idleMs ?? 60_000;
  }

  /** Documents closing because their page went (awaited before a clean shutdown). */
  private closing = new Set<Promise<unknown>>();
  /** Shut down for good (Key quits). */
  private ended = false;

  /** The host binary is there (a development checkout may not have built it yet). */
  available(): boolean {
    return existsSync(this.executable);
  }

  private process(): RustHost {
    if (this.host) return this.host;
    this.host = new RustHost({
      executable: this.executable,
      args: [],
      label: "The document engine",
      env: {
        ...(this.options.recoveryDir ? { KEY_DOCX_RECOVERY_DIR: this.options.recoveryDir } : {}),
        ...(this.options.userDictionary ? { KEY_OFFICE_USER_DICTIONARY: this.options.userDictionary } : {}),
        // New comments and tracked changes are signed with the Mac user's name, and the engine's
        // messages speak of Key rather than WordCraft.
        KEY_DOCX_AUTHOR: userFullName(),
        KEY_DOCX_APP_NAME: "Key",
        ...(this.options.spellingEnv?.() ?? {}),
      },
      onEvent: (name, result) => this.event(name, result),
      onExit: (error) => this.exited(error),
    });
    const host = this.host;
    queueMicrotask(() => {
      if (this.host === host) this.options.onStart?.();
    });
    return host;
  }

  /** One call; answers `{ result, binary? }`. */
  invoke(command: string, args: Record<string, unknown> = {}, binary?: Uint8Array, signal?: AbortSignal): Promise<{ result: unknown; binary?: Uint8Array }> {
    if (!this.available()) return Promise.reject(new Error("The document engine is not built (npm run build:backend)"));
    if (this.ended && !this.host) return Promise.reject(new Error("The document engine has stopped (Key is quitting)"));
    const prio = command.startsWith("render.") ? RENDER_CLASS[args.prio as keyof typeof RENDER_CLASS] : undefined;
    clearTimeout(this.idleTimer);
    const call = this.process().invoke(command, args, { binary, withBinary: true, timeoutMs: LONG.has(command) ? 300_000 : 60_000, priority: prio, signal }) as Promise<{ result: unknown; binary?: Uint8Array }>;
    const after = () => this.armIdle();
    call.then(after, after);
    return call;
  }

  /** Gives `contents` a port of its own to the host (see the top of this file). */
  connect(contents: WebContents): void {
    const { port1, port2 } = new MessageChannelMain();
    const connection: Connection = { port: port1, contents, docs: new Set(), waiting: new Map(), edits: new Map(), barriers: new Map() };
    this.connections.add(connection);
    port1.on("message", (event) => {
      const data = event.data as Request | Cancel | Barrier;
      if (typeof (data as Cancel)?.cancel === "number") connection.waiting.get((data as Cancel).cancel)?.abort();
      else if (typeof (data as Barrier)?.barrier === "number") connection.barriers.get((data as Barrier).barrier)?.();
      else {
        const request = data as Request;
        const handled = this.request(connection, request);
        const doc = request?.args?.doc;
        if (typeof doc !== "number" || request.command?.startsWith("render.")) return;
        const edits = connection.edits.get(doc) ?? new Set<Promise<void>>();
        connection.edits.set(doc, edits);
        edits.add(handled);
        const done = () => {
          edits.delete(handled);
          if (!edits.size && connection.edits.get(doc) === edits) connection.edits.delete(doc);
        };
        handled.then(done, done);
      }
    });
    port1.on("close", () => this.disconnect(connection));
    port1.start();
    const gone = () => this.disconnect(connection);
    // A reload gets a new port; the documents the old page had open go.
    contents.once("destroyed", gone);
    contents.once("render-process-gone", gone);
    contents.once("did-navigate", gone);
    contents.postMessage("docx-port", null, [port2]);
  }

  /** Waits until the engine has every edit `doc`'s page made, the last keystrokes included: a
   *  barrier through the page's port (whatever the page sent before it is here once it is back),
   *  then the page's calls on the document still under way. What a tab last heard (its unsaved
   *  mark) lags behind by an engine round trip and an IPC hop; a save before the tab or Key goes
   *  starts here. A page that doesn't answer (hung, busy, gone) is waited for `timeoutMs` at most. */
  async settle(doc: number, timeoutMs = 3000): Promise<void> {
    const owner = this.owners.get(doc);
    if (!owner || !this.connections.has(owner)) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<void>((resolve) => (timer = setTimeout(resolve, timeoutMs)));
    const id = this.barrier++;
    try {
      const back = new Promise<void>((resolve) => owner.barriers.set(id, resolve));
      try {
        owner.port.postMessage({ barrier: id });
      } catch {
        return;
      }
      await Promise.race([back, expired]);
      await Promise.race([Promise.allSettled([...(owner.edits.get(doc) ?? [])]), expired]);
    } finally {
      owner.barriers.delete(id);
      clearTimeout(timer);
    }
  }
  private barrier = 1;

  /** Whether the engine has unsaved changes in `doc` (its own state, not what the tab last
   *  heard); its page gets the patch that says so. False when the engine no longer has it. */
  async unsaved(doc: number): Promise<boolean> {
    try {
      const { result } = await this.invoke("doc.state", { doc });
      const patch = result as Patch | undefined;
      // The state's patch carries what changed since the page's last one: the page gets it too.
      if (patch) this.toOwner(doc, { event: "doc.patch", patch });
      return Boolean(patch?.dirty);
    } catch {
      return false;
    }
  }

  /** Saves a document (Save, the close and quit prompts): its owner gets the new state. */
  async save(doc: number, path?: string): Promise<string> {
    const { result } = await this.invoke("doc.save", { doc, ...(path ? { path } : {}) });
    const saved = result as { path: string; patch: Patch };
    this.toOwner(doc, { event: "doc.patch", patch: saved.patch });
    this.saved(doc, saved.path);
    return saved.path;
  }

  /** Sends `doc`'s owner a patch (after a save the main process made). */
  sendPatch(doc: number, patch: unknown): void {
    this.toOwner(doc, { event: "doc.patch", patch });
  }

  /** Whether the host still has `doc` open (a crash takes every document with it). */
  isOpen(doc: number): boolean {
    return this.owners.has(doc);
  }

  /** The engine process is running. */
  running(): boolean {
    return !!this.host?.isRunning();
  }

  /** Closes a document no page shows (a tab that never showed the document a command made). */
  closeDocument(doc: number): void {
    if (!this.owners.has(doc)) return;
    this.forget(doc);
    void this.invoke("doc.close", { doc }).catch(() => undefined);
  }

  /** Every document it has open, by id. */
  openDocuments(): number[] {
    return [...this.owners.keys()];
  }

  /** The copies of unsaved changes both engines kept (after a crash of the engine or of Key),
   *  each with the engine that reopens it (`format` goes with its `doc.openRecovered` and
   *  `doc.discardRecovered`, which name no document). */
  async recoverable(): Promise<RecoveryCopy[]> {
    const copies = new Map<string, RecoveryCopy>();
    for (const format of ["docx", "pptx"] as const) {
      const { result } = await this.invoke("doc.recoverable", format === "pptx" ? { format } : {}).catch(() => ({ result: [] as unknown }));
      for (const copy of Array.isArray(result) ? (result as Omit<RecoveryCopy, "format">[]) : []) {
        if (typeof copy?.id !== "string") continue;
        // An engine that lists the shared folder's every record: the copy's own file or name says whose it is.
        const named = officeKind(copy.path || copy.name || "");
        if (!copies.has(copy.id) || named === format) copies.set(copy.id, { ...copy, format: named ?? format });
      }
    }
    return [...copies.values()];
  }

  /** A deck's first slide as straight RGBA (the library's thumbnails and Quick Look): the deck
   *  opens in the PPTX engine on its own, draws at background priority and closes. */
  async thumbnail(path: string, edge: number): Promise<{ width: number; height: number; rgba: Uint8Array } | undefined> {
    const { result } = await this.invoke("doc.open", { path });
    const doc = (result as { doc?: unknown })?.doc;
    if (typeof doc !== "number") return undefined;
    try {
      const { result: header, binary } = await this.invoke("render.thumb", { doc, page: 0, maxW: edge, maxH: edge, prio: "background" });
      const { w, h } = (header ?? {}) as { w?: number; h?: number };
      return binary && w && h ? { width: w, height: h, rgba: binary } : undefined;
    } finally {
      void this.invoke("doc.close", { doc }).catch(() => undefined);
    }
  }

  /** Kills the process (its documents go with it; their recovery copies stay). */
  close(): void {
    clearTimeout(this.idleTimer);
    this.host?.close();
    this.host = undefined;
  }

  /** Ends the engine cleanly (quitting, the last window gone): each open document is saved if
   *  it still has changes (`beforeClose`) and closed, which lets its recovery copy go; then its
   *  input closes, so it finishes writing and exits by itself. The next document starts it again. */
  async shutdown({ final = false, timeoutMs = 5000 }: { final?: boolean; timeoutMs?: number } = {}): Promise<void> {
    // Quitting: nothing starts it again.
    if (final) this.ended = true;
    const host = this.host;
    if (!host) return;
    const docs = [...this.owners.keys()];
    await Promise.allSettled([
      ...this.closing,
      ...docs.map((doc) =>
        Promise.resolve(this.options.beforeClose?.(doc))
          .catch(() => undefined)
          .then(() => host.invoke("doc.close", { doc }, { timeoutMs }))
          .then(() => this.forget(doc)),
      ),
    ]);
    if (this.host === host) this.host = undefined;
    const clean = await host.shutdown(timeoutMs);
    logLine("info", clean ? `The document engine ended cleanly (${docs.length} documents closed)` : "The document engine did not end by itself and was stopped");
  }

  /** Office turned off: every page's port closes (after `shutdown`, which closed the documents).
   *  A page asks for a new port once Office is on again. */
  disconnectAll(): void {
    this.ended = true;
    for (const connection of [...this.connections]) this.disconnect(connection);
  }

  private async request(connection: Connection, request: Request): Promise<void> {
    if (!request || typeof request.id !== "number" || typeof request.command !== "string") return;
    const reply = (message: Record<string, unknown>) => {
      if (this.connections.has(connection)) connection.port.postMessage({ id: request.id, ...message });
    };
    const ctrl = new AbortController();
    connection.waiting.set(request.id, ctrl);
    try {
      const { result, binary } = await this.invoke(request.command, request.args ?? {}, request.binary, ctrl.signal);
      const doc = (result as { doc?: unknown } | null)?.doc;
      // Documents a command made are the page's that ran it until a tab's editor shows them
      // (`doc.attach`, from whichever page shows the tab).
      const made = MAKES.has(request.command) ? madeDocuments(result) : [];
      for (const d of OPENS.has(request.command) && typeof doc === "number" ? [doc, ...made] : made) {
        // The page went while it opened: nobody will close it.
        if (!this.connections.has(connection)) return void this.invoke("doc.close", { doc: d }).catch(() => undefined);
        this.owners.get(d)?.docs.delete(d);
        connection.docs.add(d);
        this.owners.set(d, connection);
        this.options.onOpened?.(d);
      }
      if (request.command === "doc.close" && typeof request.args?.doc === "number") this.forget(request.args.doc);
      if (request.command === "doc.save" && typeof request.args?.doc === "number") this.saved(request.args.doc, (result as { path?: unknown })?.path);
      // The editor's own Save (its Quick Access button, ⌘S inside it) and Save As write too.
      if (request.command === "cmd.run" && typeof request.args?.doc === "number" && (request.args.id === "file.save" || request.args.id === "file.saveAs"))
        this.saved(request.args.doc, ((result as { value?: { path?: unknown; saved?: unknown } })?.value ?? {}).path);
      // A view into a larger buffer would clone all of it.
      const bytes = binary && (binary.byteOffset || binary.byteLength !== binary.buffer.byteLength ? binary.slice() : binary);
      reply({ ok: true, result, ...(bytes ? { binary: bytes } : {}) });
    } catch (error) {
      reply({ ok: false, error: error instanceof Error ? error.message : String(error) });
    } finally {
      connection.waiting.delete(request.id);
    }
  }

  private saved(doc: number, path: unknown): void {
    if (typeof path === "string" && path)
      try {
        this.onSaved?.(doc, path);
      } catch {}
  }

  private event(name: string, result: unknown): void {
    const event = (result ?? {}) as { event?: string; patch?: Patch; doc?: number; level?: string; message?: string };
    if (name === "doc.patch" && event.patch) this.toOwner(event.patch.doc, { event: "doc.patch", patch: event.patch });
    else if (name === "doc.closed" && typeof event.doc === "number") {
      this.toOwner(event.doc, { event: "doc.closed", doc: event.doc });
      this.forget(event.doc);
    } else if (name === "doc.recovery" && typeof event.doc === "number") {
      // Which recovery copy is this document's: the tab reopens it after the engine restarts.
      this.toOwner(event.doc, { event: "doc.recovery", doc: event.doc, id: (result as { id?: unknown }).id ?? null });
    } else if (name === "log") (event.level === "error" ? console.error : console.warn)(`[key-office-host] ${event.message ?? ""}`);
    else if (name.startsWith("proof.")) this.options.onProof?.(name, (result ?? {}) as Record<string, unknown>);
  }

  private toOwner(doc: number, event: Record<string, unknown>): void {
    const owner = this.owners.get(doc);
    if (owner && this.connections.has(owner)) owner.port.postMessage({ event });
  }

  private forget(doc: number): void {
    const owner = this.owners.get(doc);
    owner?.docs.delete(doc);
    this.owners.delete(doc);
    this.armIdle();
  }

  private exited(error: Error): void {
    console.error(`[key-office-host] ${error.message}`);
    this.owners.clear();
    for (const connection of this.connections) {
      connection.docs.clear();
      connection.port.postMessage({ event: { event: "host.exited", message: error.message } });
    }
  }

  private disconnect(connection: Connection): void {
    if (!this.connections.delete(connection)) return;
    for (const doc of connection.docs) {
      this.owners.delete(doc);
      const closing: Promise<unknown> = Promise.resolve(this.options.beforeClose?.(doc))
        .catch(() => undefined)
        .then(() => this.invoke("doc.close", { doc }))
        .catch(() => undefined)
        .finally(() => this.closing.delete(closing));
      this.closing.add(closing);
    }
    connection.docs.clear();
    for (const release of connection.barriers.values()) release();
    connection.barriers.clear();
    for (const ctrl of connection.waiting.values()) ctrl.abort();
    connection.waiting.clear();
    connection.port.close();
  }
}

/** The documents a call's patch says a command made (`{kind: "openDocument", doc}` requests). */
function madeDocuments(result: unknown): number[] {
  const requests = (result as { patch?: { uiRequests?: unknown } } | null)?.patch?.uiRequests;
  if (!Array.isArray(requests)) return [];
  return requests.filter((r) => r?.kind === "openDocument" && Number.isSafeInteger(r.doc)).map((r) => Number(r.doc));
}

let fullName: string | undefined;
/** The Mac account's full name ("Jane Doe"), else its short name; read once. */
function userFullName(): string {
  if (fullName !== undefined) return fullName;
  let name = "";
  try {
    name = execFileSync("/usr/bin/id", ["-F"], { encoding: "utf8", timeout: 1000 }).trim();
  } catch {}
  if (!name) {
    try {
      name = userInfo().username;
    } catch {}
  }
  return (fullName = name);
}
