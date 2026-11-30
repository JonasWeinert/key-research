// Input to the host without blocking typing: every op is sent at once (pipelined; the host
// handles one document's requests in order), patches are applied in the order the ops were sent,
// pointer moves are coalesced (one in flight, the latest waiting replaces older ones), and hover
// moves waiting in line are dropped when a key or text arrives. A barrier op (Key's Vim layer:
// it reads the text, then edits it) is the only one in flight: what comes after it waits.
import type { Patch } from "../engine/protocol";

export interface Op<R = unknown> {
  kind: "text" | "key" | "compose" | "commit" | "paste" | "copy" | "down" | "move" | "up" | "command";
  /** A move without buttons (hover only): may be dropped. */
  hover?: boolean;
  send: () => Promise<R>;
  /** The patch (or patches, in order) to apply from the answer. */
  patchOf?: (result: R) => Patch | Patch[] | undefined;
  /** Its `send` makes several requests in turn: the ops after it wait until it is answered. */
  barrier?: boolean;
  /** Called (in order) after the answer's patch was applied. */
  then?: (result: R) => void;
  /** Called (in order) when the call failed. */
  failed?: (error: unknown) => void;
}

interface Waiting {
  op: Op;
  result?: { ok: true; value: unknown } | { ok: false; error: unknown };
}

export class InputQueue {
  private unsent: Op[] = [];
  private sent: Waiting[] = [];
  private movesInFlight = 0;
  private closed = false;

  constructor(private readonly apply: (patch: Patch, op: Op) => void) {}

  push<R>(op: Op<R>): void {
    if (this.closed) return;
    const o = op as Op;
    if (o.kind === "move") {
      const last = this.unsent[this.unsent.length - 1];
      if (last?.kind === "move") this.unsent[this.unsent.length - 1] = o;
      else this.unsent.push(o);
    } else {
      if (o.kind === "text" || o.kind === "key" || o.kind === "compose" || o.kind === "commit") this.unsent = this.unsent.filter((u) => !(u.kind === "move" && u.hover));
      this.unsent.push(o);
    }
    this.pump();
  }

  /** Ops sent and not answered yet, plus those waiting. */
  get depth(): number {
    return this.sent.length + this.unsent.length;
  }

  close(): void {
    this.closed = true;
    this.unsent = [];
  }

  private pump(): void {
    while (this.unsent.length) {
      const op = this.unsent[0];
      if (op.kind === "move" && this.movesInFlight > 0) break;
      // The host answers a document's requests in order, so a barrier goes out at once; only
      // what comes after it waits (its own requests must reach the host first).
      if (this.sent.some((w) => w.op.barrier && !w.result)) break;
      this.unsent.shift();
      const w: Waiting = { op };
      this.sent.push(w);
      if (op.kind === "move") this.movesInFlight++;
      op.send().then(
        (value) => this.settle(w, { ok: true, value }),
        (error) => this.settle(w, { ok: false, error }),
      );
    }
  }

  private settle(w: Waiting, result: Waiting["result"]): void {
    w.result = result;
    if (w.op.kind === "move") this.movesInFlight--;
    while (this.sent.length && this.sent[0].result) {
      const done = this.sent.shift()!;
      const r = done.result!;
      if (this.closed) continue;
      if (r.ok) {
        const patch = done.op.patchOf?.(r.value);
        for (const p of Array.isArray(patch) ? patch : patch ? [patch] : []) this.apply(p, done.op);
        done.op.then?.(r.value);
      } else {
        if (done.op.failed) done.op.failed(r.error);
        else console.warn(`[key-docx] ${done.op.kind} failed:`, r.error);
      }
    }
    this.pump();
  }
}
