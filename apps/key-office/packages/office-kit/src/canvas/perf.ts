// Latency probes: keystroke → caret drawn and keystroke → page tiles drawn. The canvas records
// them; the dev harness shows them (window.__kdxPerf). Cheap enough to stay on in production.

export interface Series {
  last: number;
  count: number;
  p50: number;
  p95: number;
  max: number;
}

class Samples {
  private values: number[] = [];
  add(ms: number): void {
    this.values.push(ms);
    if (this.values.length > 500) this.values.shift();
  }
  summary(): Series {
    const v = [...this.values].sort((a, b) => a - b);
    const at = (q: number) => (v.length ? v[Math.min(v.length - 1, Math.floor(q * v.length))] : 0);
    return { last: this.values[this.values.length - 1] ?? 0, count: v.length, p50: at(0.5), p95: at(0.95), max: v[v.length - 1] ?? 0 };
  }
  reset(): void {
    this.values = [];
  }
}

/** What a mounted canvas reports to benchmarks (window.__kdxPerf.views()). */
export interface ViewProbe {
  doc: number;
  /** Every visible tile is drawn at the current scale and revision, and nothing is waiting. */
  settled(): boolean;
  stats(): Record<string, number | boolean>;
}

export class Perf {
  /** Counters of work done (tile and thumb requests, shown-zoom reports, …), for benchmarks. */
  readonly counters: Record<string, number> = {};
  private readonly probes = new Set<ViewProbe>();

  count(name: string, n = 1): void {
    this.counters[name] = (this.counters[name] ?? 0) + n;
  }

  register(probe: ViewProbe): () => void {
    this.probes.add(probe);
    return () => void this.probes.delete(probe);
  }

  /** The mounted canvases' statistics. */
  views(): Record<string, number | boolean>[] {
    return [...this.probes].map((p) => ({ doc: p.doc, settled: p.settled(), ...p.stats() }));
  }

  /** Whether the canvas of `doc` (any, without one) has drawn everything it shows. */
  settled(doc?: number): boolean {
    const list = [...this.probes].filter((p) => doc === undefined || p.doc === doc);
    return list.length > 0 && list.every((p) => p.settled());
  }

  /** Key down → patch applied (host round trip incl. queueing). */
  readonly roundTrip = new Samples();
  /** Key down → caret painted at its new place. */
  readonly caret = new Samples();
  /** Key down → every visible changed tile painted at the new revision. */
  readonly tiles = new Samples();
  /** Key down → the tile under the caret painted at the new revision (what the eye sees). */
  readonly caretTile = new Samples();
  /** Main-thread time of one canvas frame (layout, tiles, overlays). */
  readonly frame = new Samples();
  /** Keystrokes waiting for their tiles: revision → time of the key. */
  private waitingTiles: { rev: number; t0: number }[] = [];

  keyPatched(t0: number, rev: number, changed: boolean): void {
    const now = performance.now();
    this.roundTrip.add(now - t0);
    // Painted on the next frame: the frame after the rAF that applies the DOM change.
    requestAnimationFrame(() => setTimeout(() => this.caret.add(performance.now() - t0), 0));
    if (changed) {
      this.waitingTiles.push({ rev, t0 });
      this.waitingCaretTile.push({ rev, t0 });
    }
  }
  private waitingCaretTile: { rev: number; t0: number }[] = [];

  /** The tile under the caret arrived drawn at `rev`. */
  caretTileFresh(rev: number): void {
    if (!this.waitingCaretTile.length) return;
    const now = performance.now();
    this.waitingCaretTile = this.waitingCaretTile.filter((w) => {
      if (w.rev > rev) return true;
      this.caretTile.add(now - w.t0);
      return false;
    });
  }

  /** The canvas drew all visible tiles of changed pages at `rev` or newer. */
  tilesFresh(rev: number): void {
    if (!this.waitingTiles.length) return;
    const now = performance.now();
    const rest: typeof this.waitingTiles = [];
    for (const w of this.waitingTiles) {
      if (w.rev <= rev) this.tiles.add(now - w.t0);
      else rest.push(w);
    }
    this.waitingTiles = rest;
  }

  get pendingTileRevs(): number {
    return this.waitingTiles.length;
  }

  summary(): Record<string, Series> {
    return { roundTrip: this.roundTrip.summary(), caret: this.caret.summary(), caretTile: this.caretTile.summary(), tiles: this.tiles.summary(), frame: this.frame.summary() };
  }

  reset(): void {
    this.roundTrip.reset();
    this.caret.reset();
    this.tiles.reset();
    this.caretTile.reset();
    this.frame.reset();
    this.waitingTiles = [];
    this.waitingCaretTile = [];
  }
}

export const perf = new Perf();
if (typeof window !== "undefined") (window as unknown as { __kdxPerf: Perf }).__kdxPerf = perf;
