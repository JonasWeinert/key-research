import type { DatabaseRow, ResolvedDatabaseRef } from "./database-client";

/** Identities in the baseline window order, or an unsaved row created by the user. */
export type RowToken = { base: number } | { added: string };
export type RowIntent =
  | { kind: "insert"; before: RowToken | null; row: DatabaseRow }
  | { kind: "delete"; rows: RowToken[] }
  | { kind: "move"; row: RowToken; before: RowToken | null; fallback?: { row: DatabaseRow; refs: ResolvedDatabaseRef[] } };
type Piece = { start: number; count: number } | { row: DatabaseRow };
const same = (a: RowToken, b: RowToken) => "base" in a ? "base" in b && a.base === b.base : "added" in b && a.added === b.added;

/** A compact positional projection. It only applies the user's explicit row operations;
 * the host still determines the underlying view's ordering and membership. */
export class RowProjection {
  private pieces: Piece[];
  private offsets: number[] = [];
  private intervals: { start: number; end: number; index: number }[] = [];
  private intervalPrefix: number[] = [];
  private additions = new Map<string, { row: DatabaseRow; index: number }>();
  private size = 0;
  constructor(baseCount: number, intents: RowIntent[] = []) {
    this.pieces = baseCount ? [{ start: 0, count: baseCount }] : [];
    this.reindex();
    for (const intent of intents) { this.apply(intent); this.reindex(); }
  }
  private reindex() {
    this.offsets = [];
    this.intervals = [];
    this.additions.clear();
    let index = 0;
    for (const piece of this.pieces) {
      this.offsets.push(index);
      if ("row" in piece) { this.additions.set(piece.row.id, { row: piece.row, index }); index++; }
      else { this.intervals.push({ start: piece.start, end: piece.start + piece.count, index }); index += piece.count; }
    }
    this.size = index;
    this.intervals.sort((a, b) => a.start - b.start);
    let total = 0;
    this.intervalPrefix = this.intervals.map(interval => { const before = total; total += interval.end - interval.start; return before; });
  }
  get length() { return this.size; }
  tokenAt(index: number): RowToken | undefined {
    if (index < 0 || index >= this.size) return undefined;
    let low = 0, high = this.offsets.length;
    while (low < high) { const mid = (low + high) >> 1; if (this.offsets[mid] <= index) low = mid + 1; else high = mid; }
    const piece = this.pieces[low - 1];
    return "row" in piece ? { added: piece.row.id } : { base: piece.start + index - this.offsets[low - 1] };
  }
  row(token: RowToken): DatabaseRow | undefined { return "added" in token ? this.additions.get(token.added)?.row : undefined; }
  indexOf(token: RowToken): number | undefined {
    if ("added" in token) return this.additions.get(token.added)?.index;
    let low = 0, high = this.intervals.length;
    while (low < high) { const mid = (low + high) >> 1; if (this.intervals[mid].start <= token.base) low = mid + 1; else high = mid; }
    const interval = this.intervals[low - 1];
    return interval && token.base < interval.end ? interval.index + token.base - interval.start : undefined;
  }
  countBaseRange(start: number, end: number): number {
    const before = (position: number) => {
      let low = 0, high = this.intervals.length;
      while (low < high) { const mid = (low + high) >> 1; if (this.intervals[mid].start < position) low = mid + 1; else high = mid; }
      if (!low) return 0;
      const interval = this.intervals[low - 1];
      return this.intervalPrefix[low - 1] + Math.min(interval.end - interval.start, position - interval.start);
    };
    return before(end) - before(start);
  }
  /** Insert at a gap in the projected order. */
  private insert(index: number, piece: Piece) {
    let offset = 0;
    for (let i = 0; i < this.pieces.length; i++) {
      const current = this.pieces[i];
      const count = "row" in current ? 1 : current.count;
      if (index <= offset + count) {
        const at = index - offset;
        if (at === 0) this.pieces.splice(i, 0, piece);
        else if (at === count) this.pieces.splice(i + 1, 0, piece);
        else if (!("row" in current)) this.pieces.splice(i, 1, { start: current.start, count: at }, piece, { start: current.start + at, count: count - at });
        return;
      }
      offset += count;
    }
    this.pieces.push(piece);
  }
  private remove(token: RowToken): Piece | undefined {
    for (let i = 0; i < this.pieces.length; i++) {
      const piece = this.pieces[i];
      if ("row" in piece) {
        if ("added" in token && piece.row.id === token.added) { this.pieces.splice(i, 1); return piece; }
      } else if ("base" in token && token.base >= piece.start && token.base < piece.start + piece.count) {
        const before = token.base - piece.start, after = piece.count - before - 1;
        this.pieces.splice(i, 1, ...(before ? [{ start: piece.start, count: before }] : []), ...(after ? [{ start: token.base + 1, count: after }] : []));
        return { start: token.base, count: 1 };
      }
    }
  }
  private removeMany(tokens: RowToken[]) {
    // Sort positions, not rows: this lets a select-all delete stay linear in its size.
    const base = [...new Set(tokens.flatMap(token => "base" in token ? [token.base] : []))].sort((a, b) => a - b);
    const added = new Set(tokens.flatMap(token => "added" in token ? [token.added] : []));
    const next: Piece[] = [];
    for (const piece of this.pieces) {
      if ("row" in piece) { if (!added.has(piece.row.id)) next.push(piece); continue; }
      let low = 0, high = base.length;
      while (low < high) { const mid = (low + high) >> 1; if (base[mid] < piece.start) low = mid + 1; else high = mid; }
      let start = piece.start;
      const end = piece.start + piece.count;
      while (low < base.length && base[low] < end) {
        if (base[low] > start) next.push({ start, count: base[low] - start });
        start = base[low++] + 1;
      }
      if (start < end) next.push({ start, count: end - start });
    }
    this.pieces = next;
  }
  private apply(intent: RowIntent) {
    if (intent.kind === "insert") {
      const at = intent.before ? this.indexOf(intent.before) : this.length;
      if (at !== undefined) this.insert(at, { row: intent.row });
    } else if (intent.kind === "delete") {
      this.removeMany(intent.rows);
    } else {
      if (intent.before && (same(intent.row, intent.before) || this.indexOf(intent.before) === undefined)) return;
      const piece = this.remove(intent.row);
      if (!piece) return;
      this.reindex();
      const at = intent.before ? this.indexOf(intent.before) : this.length;
      if (at !== undefined) this.insert(at, piece);
    }
  }
}

/** Translate an identity after an acknowledged intent becomes the new baseline. */
export function rebaseToken(token: RowToken, acknowledged: RowProjection): RowToken | undefined {
  const index = acknowledged.indexOf(token);
  if (index !== undefined) return { base: index };
  // An added token not in this projection belongs to a later pending insertion.
  return "added" in token ? token : undefined;
}
/** Translate later intents after an acknowledged intent becomes the new baseline. */
export function rebaseIntent(intent: RowIntent, acknowledged: RowProjection): RowIntent {
  const rebase = (token: RowToken) => rebaseToken(token, acknowledged);
  if (intent.kind === "insert") return { ...intent, before: intent.before ? rebase(intent.before) ?? null : null };
  if (intent.kind === "delete") return { ...intent, rows: intent.rows.flatMap(token => { const next = rebase(token); return next ? [next] : []; }) };
  return { ...intent, row: rebase(intent.row) ?? intent.row, before: intent.before ? rebase(intent.before) ?? null : null };
}
