import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

export interface RustHostOptions {
  executable: string;
  /** The library a workspace host serves (`--library <root>`); unused when `args` is given. */
  libraryRoot?: string;
  /** Command-line arguments instead of `--library <root>` (the DOCX host takes none). */
  args?: string[];
  /** What errors call this process ("Workspace backend", "DOCX host"). */
  label?: string;
  pdfiumPath?: string;
  /** Extra environment for this host only (e.g. KEY_INDEX_EMBEDDINGS=0). */
  env?: Record<string, string>;
  /** Requests sent first whenever the process starts (again): how the host learns the
   *  user's API keys, which never go through its environment. */
  prelude?: () => HostRequest[];
  /** Events the host sends unasked (id 0 frames), with their `result` payload when present,
   *  including `database-changed` and the DOCX host's `doc.patch`. */
  onEvent?: (name: string, result?: unknown) => void;
  /** The process ended or was given up on with requests unanswered or documents open: what
   *  it held is gone (the next call starts a new one). Not called for `close()`. */
  onExit?: (error: Error) => void;
  /** How the bridge tells a wedged process from a busy one (see `Liveness`). */
  liveness?: Partial<Liveness>;
}
/** A request past its deadline fails alone; the process is ended only when it is wedged: requests
 *  are waiting on it and it has said nothing at all for a long time. With a `probe` (a command the
 *  host answers from its reader thread, ahead of every lane: the workspace host's
 *  `host_priority_table`), silence for `probeAfterMs` sends the probe, and a probe that brings no
 *  output within `probeDeadlineMs` means wedged. Without one, a request past its deadline and
 *  `silentMs` of silence do. */
export interface Liveness {
  probe?: HostRequest;
  probeAfterMs: number;
  probeDeadlineMs: number;
  silentMs: number;
  /** How often the watchdog looks, while requests are waiting on the process. */
  everyMs: number;
  /** A quick request's deadline when the caller names none (queue time included). */
  deadlineMs: number;
  /** How long slow and background work may wait to be sent; once sent it has no deadline. */
  queuedMs: number;
}
const LIVENESS: Liveness = { probeAfterMs: 15_000, probeDeadlineMs: 45_000, silentMs: 120_000, everyMs: 5_000, deadlineMs: 60_000, queuedMs: 10 * 60_000 };
/** Long commands that are neither slow nor background: more time than a minute. */
const LONG_DEADLINES: Record<string, number> = { workspace_scan_linked_folder: 300_000, store_endnote_import: 30 * 60_000 };
export interface HostRequest {
  command: string;
  args: Record<string, unknown>;
}
/** Never inherited by a host (or what it starts): keys travel over the IPC channel. */
const SECRET_ENV = /^(KEY_OPENALEX_API_KEY|KEY_.*_API_KEY|KEY_SECRET_.*)$/;
export interface InvokeOptions {
  binary?: Uint8Array;
  headers?: Record<string, string>;
  timeoutMs?: number;
  /** The call answers a click or keystroke (the preload marks calls made within moments of one). */
  gesture?: boolean;
  /** A priority class for this call (see the host's priority.rs); else the host's table. */
  priority?: PriorityClass;
  /** Answer with `{ result, binary }`: a response that has both (a DOCX tile and its pixels). */
  withBinary?: boolean;
  /** Aborted while it still waits here, the call goes without being sent and rejects
   *  ("Cancelled"); once sent, the host answers it as usual (cancel it there yourself, as the
   *  DOCX editor's `render.cancel` does). Viewers drop work for what scrolled away this way. */
  signal?: AbortSignal;
}
/** The host's priority classes, best first (crates/key-store/src/priority.rs). */
export type PriorityClass = "interactive" | "foreground" | "visible" | "background" | "idle";
const CLASSES: PriorityClass[] = ["interactive", "foreground", "visible", "background", "idle"];
/** The host's table of command classes (`host_priority_table`, crates/key-desktop-host/src/priority.rs). */
type PriorityTable = { default: PriorityClass; classes: Record<string, PriorityClass>; slowPrefixes: string[]; quick: string[]; actionRoutes?: Record<string, string> };
type Response = {
  id: number;
  ok: boolean;
  result?: unknown;
  error?: string;
  binaryLength: number;
  /** The body is the JSON result (too large for the control frame). */
  json?: boolean;
};
type Pending = {
  id: number;
  command: string;
  args: Record<string, unknown>;
  options: InvokeOptions;
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
  urgent: boolean;
  /** Work nobody is waiting on (polls, cache refreshes): never ahead of a user action. */
  background: boolean;
  /** Index into CLASSES: lower goes first. */
  rank: number;
  /** Waits on the network or runs long: a few at a time, so quick calls always find a slot. */
  slow: boolean;
  /** The person asked for it (a gesture, or `interactive` named): a slow one keeps a slot of its own. */
  user: boolean;
  queuedAt: number;
  /** Its deadline passed after it was sent: its caller was told, and its answer is dropped. */
  abandoned?: boolean;
  /** The liveness probe: counts toward no limit and answers no one. */
  probe?: boolean;
  /** A newer request with the same key replaces this one while it waits (`$supersede`). */
  supersede?: string;
  /** Identical background requests waiting together share one answer. */
  key?: string;
  followers?: { resolve: (value: any) => void; reject: (error: Error) => void }[];
  bytes: number;
};
const MAX_JSON = 1024 * 1024;
const MAX_BINARY = 32 * 1024 * 1024;
const MAX_QUEUED_BYTES = 64 * 1024 * 1024;
const URGENT = new Set(["native_cancel_render", "processing_interaction"]);
/** Commands that are always background work. Any other call can mark itself with
 *  `$background: true` in its arguments (taken out before it is sent). */
const BACKGROUND = new Set(["store_status", "store_refresh", "store_zotero_sync", "store_zotero_progress", "store_zotero_status", "store_zotero_plugin_status", "store_linked_sync", "store_index_priority", "store_enrich_options"]);
/** In flight at once: regular requests, and how many of those may be background or slow work,
 *  so a user action always finds a free slot; interactive calls have headroom beyond that. */
const IN_FLIGHT = 6;
const INTERACTIVE_HEADROOM = 4;
const BACKGROUND_IN_FLIGHT = 2;
/** Slow work in flight, per lane: background at most two, everything not the person's at most
 *  three, and the person's own slow requests one slot beyond those, so a click's network command
 *  never waits for a batch (docs/architecture/plugins.md, "UX-first scheduling"). */
const SLOW_IN_FLIGHT = 3;
const SLOW_BACKGROUND_IN_FLIGHT = 2;
const SLOW_USER_RESERVED = 1;
const BACKGROUND_QUEUED = 64;
/** Waiting this long counts as one class better, so background work still moves. */
const AGING_MS = 2000;
/** Network commands, until the host's table says otherwise. */
const SLOW_FALLBACK = /^(web_search|web_lookup|web_find_pdf|web_add_identifiers|scholarly_|global_search|store_zotero_|store_import_zotero|feeds_refresh|feeds_discover|feeds_subscribe|store_openalex_)/;
/** Packages' own slow commands (manifest `scheduling.commands`), as the host's table has them;
 *  main sets them at start from the manifests (app-plugins.ts `PACKAGE_SLOW_COMMANDS`). */
let packageSlow: ReadonlySet<string> = new Set();
export function setPackageSlowCommands(commands: Iterable<string>) {
  packageSlow = new Set(commands);
}
const slowFallback = (command: string) => SLOW_FALLBACK.test(command) || packageSlow.has(command);

/** Host-supplied action routes preserve legacy scheduling without duplicating the map. */
export function classifyHostRequest(command: string, args: Record<string, unknown>, options: InvokeOptions, table?: PriorityTable): { rank: number; slow: boolean; user: boolean } {
  const effective = command === "actions_run" && typeof args.action === "string" ? table?.actionRoutes?.[args.action] ?? command : command;
  const slow = table ? !table.quick.includes(effective) && table.slowPrefixes.some(p => effective.startsWith(p)) : slowFallback(effective);
  let name: PriorityClass | undefined = (typeof args.$priority === "string" && CLASSES.includes(args.$priority as PriorityClass) ? args.$priority as PriorityClass : undefined) ?? options.priority;
  if (!name && args.$background === true) name = "background";
  if (!name) name = table?.classes[effective] ?? (BACKGROUND.has(effective) ? "background" : table?.default ?? "foreground");
  if (options.gesture && (name === "foreground" || name === "visible")) name = "interactive";
  // The person's slow request keeps their mark (its own slow slot), but never takes the
  // interactive lane's workers: the cap still makes it foreground.
  const user = name === "interactive";
  if (slow && name === "interactive") name = "foreground";
  return { rank: CLASSES.indexOf(name), slow, user };
}

/** One supervised host per workspace. Failed operations are never replayed implicitly. */
export class RustHost {
  private child?: ChildProcessWithoutNullStreams;
  private queue: Pending[] = [];
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private queuedBytes = 0;
  private closed = false;
  private stderr = "";
  private chunks: Buffer[] = [];
  private chunkOffset = 0;
  private available = 0;
  private headerLength?: number;
  private response?: Response;
  private table?: PriorityTable;
  private readonly liveness: Liveness;
  /** When the process last wrote anything (an answer, an event, part of either). */
  private lastOutput = 0;
  private watchdog?: ReturnType<typeof setInterval>;
  constructor(private readonly options: RustHostOptions) {
    // The workspace host (started with `--library`) answers `host_priority_table` from its reader.
    const probe = options.args ? undefined : { command: "host_priority_table", args: {} };
    this.liveness = { ...LIVENESS, ...(probe ? { probe } : {}), ...options.liveness };
  }

  /** The class and lane of a call: the caller's hint, then the host's table. */
  private classify(command: string, args: Record<string, unknown>, options: InvokeOptions): { rank: number; slow: boolean; user: boolean } {
    return classifyHostRequest(command, args, options, this.table);
  }

  /** Replaces the requests sent on (re)start; a running process is not told (send it yourself). */
  setPrelude(prelude: () => HostRequest[]): void {
    this.options.prelude = prelude;
  }
  isRunning(): boolean {
    return !!this.child;
  }

  private get label(): string {
    return this.options.label ?? "Workspace backend";
  }

  invoke<T = unknown>(
    command: string,
    args: Record<string, unknown> = {},
    options: InvokeOptions = {},
  ): Promise<T> {
    if (this.closed)
      return Promise.reject(new Error(`${this.label} is closed`));
    if (options.signal?.aborted) return Promise.reject(new Error("Cancelled"));
    if (options.binary && options.binary.byteLength > MAX_BINARY)
      return Promise.reject(
        new Error("Binary request exceeds 32 MiB; use ranges"),
      );
    const binary = options.binary ? Buffer.from(options.binary) : undefined;
    if (binary && binary.length > MAX_BINARY)
      return Promise.reject(
        new Error("Binary request exceeds 32 MiB; use ranges"),
      );
    const bytes =
      (binary?.length ?? 0) + Buffer.byteLength(JSON.stringify(args));
    if (bytes - (binary?.length ?? 0) > MAX_JSON - 1024)
      return Promise.reject(new Error("Control request exceeds 1 MiB"));
    const urgent = URGENT.has(command);
    const { rank, slow, user } = this.classify(command, args, options);
    const background = !urgent && rank >= CLASSES.indexOf("background");
    const supersede = typeof args.$supersede === "string" ? args.$supersede : undefined;
    if ("$background" in args || "$priority" in args || "$supersede" in args) {
      args = { ...args };
      delete args.$background;
      delete args.$priority;
      delete args.$supersede;
    }
    // A newer keystroke's query replaces the one still waiting to be sent.
    if (supersede)
      for (const old of this.queue.filter((p) => p.supersede === supersede)) {
        this.queue.splice(this.queue.indexOf(old), 1);
        this.queuedBytes -= old.bytes;
        clearTimeout(old.timer);
        this.settle(old, undefined, new Error("Superseded by a newer request"));
      }
    // The same poll or background request already waiting: share its answer.
    const key = background || BACKGROUND.has(command) ? `${command}\u0000${JSON.stringify(args)}` : undefined;
    const twin = key && this.queue.find((p) => p.key === key);
    if (twin)
      return new Promise<T>((resolve, reject) => (twin.followers ??= []).push({ resolve, reject }));
    // User actions are never turned away for being many; background work is, and makes room.
    if (background && this.queue.filter((p) => p.background).length >= BACKGROUND_QUEUED)
      return Promise.reject(new Error("Background work is queued; skipped this round"));
    while (this.queuedBytes + bytes > MAX_QUEUED_BYTES && this.dropBackground()) {}
    if (
      (urgent && [...this.queue, ...this.pending.values()].filter((p) => p.urgent).length >= 8) ||
      this.queuedBytes + bytes > MAX_QUEUED_BYTES + (urgent ? 64 * 1024 : 0)
    )
      return Promise.reject(
        new Error("Workspace request queue is full; retry shortly"),
      );
    return new Promise<T>((resolve, reject) => {
      const request: Pending = {
        id: this.nextId++,
        command,
        args,
        options: { ...options, binary },
        resolve,
        reject,
        urgent,
        background,
        rank,
        slow,
        user,
        queuedAt: Date.now(),
        supersede,
        key,
        bytes,
      };
      this.queuedBytes += bytes;
      if (options.signal) {
        const signal = options.signal;
        const abort = () => {
          const index = this.queue.indexOf(request);
          if (index < 0) return;
          this.queue.splice(index, 1);
          this.queuedBytes -= request.bytes;
          clearTimeout(request.timer);
          this.settle(request, undefined, new Error("Cancelled"));
        };
        signal.addEventListener("abort", abort, { once: true });
      }
      // Deadlines include queue time. A sent request past its deadline fails alone (its outcome
      // is unknown and it is not replayed); the process goes on with everything else. Slow and
      // background work without the caller's deadline waits at most `queuedMs` to be sent and
      // then as long as it takes: the watchdog ends a process that stopped answering.
      const open = options.timeoutMs === undefined && (slow || background);
      request.timer = setTimeout(
        () => {
          const index = this.queue.indexOf(request);
          if (index >= 0) {
            this.queue.splice(index, 1);
            this.queuedBytes -= request.bytes;
            this.settle(request, undefined, new Error(`${command} timed out while queued`));
            return;
          }
          if (open || !this.pending.has(request.id) || request.abandoned) return;
          request.abandoned = true;
          this.settle(request, undefined, new Error(`${command} timed out; reload state before retrying`));
          // Its slot is free for others: the host still answers it, and that answer is dropped.
          this.drain();
        },
        options.timeoutMs ?? (open ? this.liveness.queuedMs : LONG_DEADLINES[command] ?? this.liveness.deadlineMs),
      );
      // Urgent first, then by class (interactive, foreground, visible, background, idle),
      // in order within a class.
      if (request.urgent) this.queue.unshift(request);
      else {
        const after = this.queue.findIndex((p) => !p.urgent && p.rank > request.rank);
        this.queue.splice(after < 0 ? this.queue.length : after, 0, request);
      }
      try {
        this.start();
        this.drain();
      } catch (error) {
        this.fail(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }
  private start(): void {
    if (this.child) return;
    this.stderr = "";
    const child = spawn(
      this.options.executable,
      this.options.args ?? ["--library", this.options.libraryRoot ?? ""],
      {
        stdio: ["pipe", "pipe", "pipe"],
        env: {
          ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !SECRET_ENV.test(name))),
          ...(this.options.pdfiumPath
            ? {
                PDFIUM_DYNAMIC_LIB_PATH: this.options.pdfiumPath,
                // The semantic extractor uses its own PDFium binding.
                PDFIUM_LIB_PATH: this.options.pdfiumPath,
              }
            : {}),
          ...this.options.env,
        },
      },
    );
    this.child = child;
    this.lastOutput = Date.now();
    this.queuePrelude();
    this.fetchTable();
    this.watch();
    child.stdout.on("data", (data: Buffer) => {
      if (this.child !== child) return;
      this.lastOutput = Date.now();
      this.chunks.push(data);
      this.available += data.length;
      try {
        this.parse();
      } catch (error) {
        this.fail(error instanceof Error ? error : new Error(String(error)));
      }
    });
    child.stderr.on("data", (data: Buffer) => {
      this.stderr = (this.stderr + data.toString()).slice(-8192);
    });
    child.on("error", (error) => {
      if (this.child === child) this.fail(error, true);
    });
    child.on("exit", (code, signal) => {
      if (this.child === child)
        this.fail(
          new Error(
            `${this.label} exited (${signal ?? code}): ${this.stderr.slice(-1000)}`,
          ),
          true,
        );
    });
    child.stdin.on("error", (error) => {
      if (this.child === child) this.fail(error);
    });
  }
  /** The prelude goes ahead of everything waiting; its answers are not awaited by anyone. */
  private queuePrelude(): void {
    let requests: HostRequest[] = [];
    try {
      requests = this.options.prelude?.() ?? [];
    } catch {}
    for (const { command, args } of requests.reverse()) {
      const bytes = Buffer.byteLength(JSON.stringify(args));
      this.queuedBytes += bytes;
      this.queue.unshift({ id: this.nextId++, command, args, options: {}, resolve: () => {}, reject: () => {}, urgent: true, background: false, rank: 0, slow: false, user: false, queuedAt: Date.now(), bytes });
    }
  }
  /** Asks the host for its priority table (an older host does not know it: the fallbacks stay). */
  private fetchTable(): void {
    const child = this.child;
    const request: Pending = {
      id: this.nextId++,
      command: "host_priority_table",
      args: {},
      options: {},
      resolve: (value: unknown) => {
        const table = value as Partial<PriorityTable> | undefined;
        if (this.child === child && table && typeof table.classes === "object" && Array.isArray(table.slowPrefixes) && Array.isArray(table.quick))
          this.table = { default: table.default ?? "foreground", classes: table.classes, slowPrefixes: table.slowPrefixes, quick: table.quick, actionRoutes: table.actionRoutes };
      },
      reject: () => {},
      urgent: true,
      background: false,
      rank: 0,
      slow: false,
      user: false,
      queuedAt: Date.now(),
      bytes: 2,
    };
    this.queuedBytes += request.bytes;
    this.queue.unshift(request);
  }
  /** The watchdog: while requests wait on the process, it checks that the process still answers
   *  (see `Liveness`). Silence alone is no reason: slow work may take minutes. */
  private watch(): void {
    clearInterval(this.watchdog);
    this.watchdog = setInterval(() => this.check(), this.liveness.everyMs);
    this.watchdog.unref?.();
  }
  private check(now = Date.now()): void {
    if (!this.child) return void clearInterval(this.watchdog);
    const waiting = [...this.pending.values()].filter((p) => !p.probe);
    if (!waiting.length) return;
    const silent = now - this.lastOutput;
    const { probe, probeAfterMs, probeDeadlineMs, silentMs } = this.liveness;
    const wedged = () => this.fail(new Error(`${this.label} stopped answering (nothing for ${Math.round(silent / 1000)} s); it starts again with the next request`));
    if (probe) {
      const out = [...this.pending.values()].find((p) => p.probe);
      if (out && out.queuedAt >= this.lastOutput && now - out.queuedAt >= probeDeadlineMs) return wedged();
      if (!out && silent >= probeAfterMs) this.sendProbe(probe);
      return;
    }
    if (silent >= silentMs && waiting.some((p) => p.abandoned)) wedged();
  }
  private sendProbe(probe: HostRequest): void {
    const request: Pending = { id: this.nextId++, command: probe.command, args: probe.args, options: {}, resolve: () => {}, reject: () => {}, urgent: true, background: false, rank: 0, slow: false, user: false, queuedAt: Date.now(), bytes: 0, probe: true };
    this.pending.set(request.id, request);
    this.write(request);
  }
  /** The class a waiting request goes at now: one better per AGING_MS waited, up to foreground
   *  (never level with a user action, which would let a pile of older background work go first). */
  private effectiveRank(request: Pending, now: number): number {
    if (request.rank === 0) return 0;
    return Math.max(1, request.rank - Math.floor((now - request.queuedAt) / AGING_MS));
  }
  private drain(): void {
    if (!this.child) return;
    while (this.queue.length) {
      // Abandoned requests and the probe hold no slot: the host's own admission still bounds it.
      const sent = [...this.pending.values()].filter((p) => !p.abandoned && !p.probe);
      const regular = sent.filter((p) => !p.urgent).length;
      const background = sent.filter((p) => p.background).length;
      const slowSent = sent.filter((p) => p.slow && !p.urgent);
      const slow = slowSent.length;
      const slowOthers = slowSent.filter((p) => !p.user).length;
      const slowBackground = slowSent.filter((p) => p.background).length;
      const urgent = sent.length - regular;
      const allowed = (p: Pending) =>
        p.urgent
          ? urgent < 8
          : p.slow
            ? p.user
              ? slow < SLOW_IN_FLIGHT + SLOW_USER_RESERVED && regular < IN_FLIGHT + SLOW_USER_RESERVED
              : slowOthers < SLOW_IN_FLIGHT &&
                slow < SLOW_IN_FLIGHT + SLOW_USER_RESERVED &&
                regular < IN_FLIGHT &&
                (!p.background || (slowBackground < SLOW_BACKGROUND_IN_FLIGHT && background < BACKGROUND_IN_FLIGHT))
            : p.background
              ? regular < IN_FLIGHT && background < BACKGROUND_IN_FLIGHT
              : regular < IN_FLIGHT + (p.rank === 0 ? INTERACTIVE_HEADROOM : 0);
      // The best request that may go now: urgent, then by class with aging, then the person's
      // own before others of the same class, then in order.
      const now = Date.now();
      let index = -1;
      for (let i = 0; i < this.queue.length; i++) {
        const p = this.queue[i];
        if (!allowed(p)) continue;
        if (index < 0) index = i;
        else if (!this.queue[index].urgent) {
          const best = this.queue[index], mine = this.effectiveRank(p, now), theirs = this.effectiveRank(best, now);
          if (p.urgent || mine < theirs || (mine === theirs && p.user && !best.user)) index = i;
        }
        if (p.urgent) break;
      }
      if (index < 0) break;
      const [request] = this.queue.splice(index, 1);
      // Once sent it is no longer a twin later requests can join.
      request.key = undefined;
      this.pending.set(request.id, request);
      if (!this.write(request)) return;
    }
  }
  /** Writes one request's frame. False when it could not be (the process was given up on). */
  private write(request: Pending): boolean {
    if (!this.child) return false;
    {
      const header = Buffer.from(
        JSON.stringify({
          id: request.id,
          command: request.command,
          args: request.args,
          headers: { "x-key-class": request.urgent ? "interactive" : CLASSES[request.rank], ...(request.supersede ? { "x-key-supersede": request.supersede } : {}), ...(request.options.headers ?? {}) },
          binaryLength: request.options.binary?.length ?? 0,
        }),
      );
      if (header.length > MAX_JSON) {
        this.fail(new Error("Control frame exceeds 1 MiB"));
        return false;
      }
      const prefix = Buffer.allocUnsafe(4);
      prefix.writeUInt32LE(header.length);
      // Writes are synchronous queue operations, so frames from different invocations cannot interleave.
      this.child.stdin.cork();
      this.child.stdin.write(prefix);
      this.child.stdin.write(header);
      if (request.options.binary?.length)
        this.child.stdin.write(request.options.binary);
      this.child.stdin.uncork();
    }
    return true;
  }
  private take(length: number): Buffer {
    const out = Buffer.allocUnsafe(length);
    let written = 0;
    while (written < length) {
      const first = this.chunks[0];
      const count = Math.min(length - written, first.length - this.chunkOffset);
      first.copy(out, written, this.chunkOffset, this.chunkOffset + count);
      written += count;
      this.chunkOffset += count;
      if (this.chunkOffset === first.length) {
        this.chunks.shift();
        this.chunkOffset = 0;
      }
    }
    this.available -= length;
    return out;
  }
  private parse(): void {
    while (true) {
      if (this.headerLength === undefined && !this.response) {
        if (this.available < 4) return;
        this.headerLength = this.take(4).readUInt32LE();
        if (this.headerLength === 0 || this.headerLength > MAX_JSON)
          throw new Error("Invalid backend control frame");
      }
      if (!this.response) {
        if (this.available < this.headerLength!) return;
        const response = JSON.parse(
          this.take(this.headerLength!).toString(),
        ) as Response & { event?: string };
        this.headerLength = undefined;
        if (response.id === 0 && typeof response.event === "string" && !response.binaryLength) {
          try {
            this.options.onEvent?.(response.event, response.result);
          } catch {}
          continue;
        }
        if (
          !Number.isSafeInteger(response.id) ||
          typeof response.ok !== "boolean" ||
          !Number.isSafeInteger(response.binaryLength) ||
          response.binaryLength < 0 ||
          response.binaryLength > MAX_BINARY
        )
          throw new Error("Invalid backend response");
        this.response = response;
      }
      if (this.available < this.response.binaryLength) return;
      const response = this.response;
      this.response = undefined;
      const binary = response.binaryLength
        ? this.take(response.binaryLength)
        : undefined;
      const request = this.pending.get(response.id);
      if (!request) throw new Error("Unexpected backend response identifier");
      this.pending.delete(response.id);
      this.queuedBytes -= request.bytes;
      clearTimeout(request.timer);
      const bytes = binary && new Uint8Array(binary.buffer, binary.byteOffset, binary.byteLength);
      // A late answer to a request whose caller was already told it timed out: dropped.
      if (request.abandoned || request.probe) {
        this.drain();
        continue;
      }
      if (response.ok)
        this.settle(
          request,
          // A large JSON answer arrives as the body (see the host's ipc.rs).
          response.json && binary
            ? request.options.withBinary
              ? { result: JSON.parse(binary.toString()) }
              : JSON.parse(binary.toString())
            : request.options.withBinary
              ? { result: response.result, binary: bytes }
              : (bytes ?? response.result),
        );
      else {
        // SQLite names no file and no cause for this one: say what was asked, so it can be traced.
        const failure = response.error ?? `${this.label}: the operation failed`;
        const unopened = /unable to open database file/.test(failure);
        if (unopened) console.warn(`${this.label}: ${request.command} failed: ${failure}`);
        this.settle(request, undefined, new Error(unopened ? `${failure} (while running ${request.command})` : failure));
      }
      this.drain();
    }
  }
  private fail(error: Error, exited = false): void {
    const child = this.child;
    // A process that ended (or was given up on) while it held work: its owner hears of it.
    if (child && !this.closed && (exited || this.pending.size || this.queue.length))
      try {
        this.options.onExit?.(error);
      } catch {}
    this.child = undefined;
    clearInterval(this.watchdog);
    child?.stdin.destroy();
    if (child) terminateChild(child);
    for (const request of [...this.queue, ...this.pending.values()]) {
      clearTimeout(request.timer);
      if (!request.abandoned) this.settle(request, undefined, error);
    }
    this.queue = [];
    this.pending.clear();
    this.queuedBytes = 0;
    this.chunks = [];
    this.chunkOffset = 0;
    this.available = 0;
    this.headerLength = undefined;
    this.response = undefined;
  }
  /** Answers a request and everyone who joined it. */
  private settle(request: Pending, value: unknown, error?: Error): void {
    for (const waiter of [request, ...(request.followers ?? [])]) {
      if (error) waiter.reject(error);
      else waiter.resolve(value);
    }
  }
  /** Makes room by giving up the newest queued background request. */
  private dropBackground(): boolean {
    for (let i = this.queue.length - 1; i >= 0; i--) {
      const request = this.queue[i];
      if (!request.background) continue;
      this.queue.splice(i, 1);
      this.queuedBytes -= request.bytes;
      clearTimeout(request.timer);
      this.settle(request, undefined, new Error(`${request.command} skipped to make room`));
      return true;
    }
    return false;
  }
  isIdle(): boolean {
    return this.queue.length === 0 && this.pending.size === 0;
  }
  close(): void {
    this.closed = true;
    this.fail(new Error(`${this.label} closed`));
  }
  /** Ends the process the clean way: its input closes, so it finishes what it is writing and
   *  exits by itself; killed only after `timeoutMs` (escalating to SIGKILL). Takes no more calls.
   *  Answers whether it ended by itself (exit code 0). */
  shutdown(timeoutMs = 5000): Promise<boolean> {
    const child = this.child;
    this.closed = true;
    if (!child) {
      this.fail(new Error(`${this.label} closed`));
      return Promise.resolve(true);
    }
    if (child.exitCode !== null || child.signalCode !== null) {
      return Promise.resolve(child.exitCode === 0);
    }
    return new Promise((resolve) => {
      let killed = false;
      let settled = false;
      let killTimer: ReturnType<typeof setTimeout> | undefined;
      const settle = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (killTimer) clearTimeout(killTimer);
        child.removeListener("exit", onExit);
        child.removeListener("error", onError);
        resolve(ok);
      };
      const escalate = () => {
        killed = true;
        terminateChild(child);
        killTimer = setTimeout(() => settle(false), KILL_GRACE_MS + 500);
        killTimer.unref();
      };
      const onExit = (code: number | null) => settle(!killed && code === 0);
      const onError = () => settle(false);
      const timer = setTimeout(escalate, timeoutMs);
      timer.unref();
      child.once("exit", onExit);
      child.once("error", onError);
      try {
        child.stdin.end();
      } catch {
        escalate();
      }
    });
  }
}

const KILL_GRACE_MS = 2000;

/** Sends SIGTERM, escalating to SIGKILL if the child is still alive after `graceMs`. */
function terminateChild(child: ChildProcessWithoutNullStreams, graceMs = KILL_GRACE_MS): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  try {
    child.kill("SIGTERM");
  } catch {
    return;
  }
  const force = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) {
      try {
        child.kill("SIGKILL");
      } catch {}
    }
  }, graceMs);
  force.unref();
  const clear = () => clearTimeout(force);
  child.once("exit", clear);
  child.once("error", clear);
}
