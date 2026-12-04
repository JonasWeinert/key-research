// Key's Vim core: the key grammar (modes, counts, operators, motions, text objects) and what a
// command does to plain lines. It knows nothing of ProseMirror or the office host: an adapter
// gives it the text as lines with the selection (`VimBuffer`), and carries out the explicit
// operations it returns (`VimOp`) as one engine edit, so every command is one undo step.
// Columns are UTF-16 units (JavaScript string indices). No DOM, no timers.

export type VimMode = "normal" | "insert" | "visual" | "visualLine";
export interface Pos { line: number; ch: number }
/** The text as lines (a paragraph, or a code block's line, each) and the document's selection:
 *  `head` is the caret; a collapsed selection has `anchor` equal to it. */
export interface VimBuffer {
  lines: readonly string[]; anchor: Pos; head: Pos;
  /** Where `j`/`k` take the caret by drawn (wrapped) line, `count` lines from `from`: the
   *  editor's layout knows, the core doesn't. `from` itself when there is no line that way;
   *  undefined to move by paragraph (the core's lines) instead. */
  displayLine?: (from: Pos, down: boolean, count: number) => Pos | undefined;
}

export type MotionKind =
  | "left" | "right" | "up" | "down" | "paraLineUp" | "paraLineDown"
  | "wordStart" | "wordEnd" | "wordBack" | "bigWordStart" | "bigWordEnd" | "bigWordBack"
  | "lineStart" | "firstNonBlank" | "lineEnd"
  | "docStart" | "docEnd" | "paraBack" | "paraForward";
export type Motion =
  | { kind: MotionKind }
  | { kind: "find"; char: string; forward: boolean; till: boolean }
  | { kind: "repeatFind"; reverse: boolean };
export interface TextObject { kind: "word" | "bigWord" | "paragraph" | "quote" | "bracket"; inner: boolean; open?: string; close?: string }
export type Operator = "delete" | "change" | "yank";
export type InsertAt = "before" | "after" | "lineStart" | "lineEnd" | "below" | "above";
export type VimCommand =
  | { type: "move"; motion: Motion; count?: number }
  | { type: "operate"; op: Operator; motion?: Motion; object?: TextObject; line?: boolean; count?: number }
  | { type: "visualOperate"; op: Operator }
  | { type: "insert"; at: InsertAt; count?: number }
  | { type: "paste"; before: boolean; count?: number }
  | { type: "replaceChar"; char: string; count?: number }
  | { type: "undo" | "redo"; count?: number }
  | { type: "repeat"; count?: number }
  | { type: "visual"; line: boolean }
  | { type: "escape" };

/** Where yanked and deleted text goes: one unnamed register, shared by every editor. `native`
 *  is the adapter's own copy (a ProseMirror slice, a document's HTML) for a paste in kind. */
export interface Register { text: string; linewise: boolean; native?: { kind: string; value: unknown } }
export interface VimContext {
  register: Register | null;
  lastFind?: { char: string; forward: boolean; till: boolean };
}

/** An explicit edit for the adapter. Positions are in the text as it is when the op runs
 *  (the ops in order); `select` comes last and is in the text as the edits leave it. */
export type VimOp =
  | { op: "delete"; from: Pos; to: Pos; register?: Register }
  | { op: "deleteLines"; first: number; last: number; register?: Register }
  | { op: "yank"; from: Pos; to: Pos; register: Register }
  | { op: "yankLines"; first: number; last: number; register: Register }
  | { op: "insertText"; at: Pos; text: string }
  | { op: "paste"; at: Pos; register: Register }
  | { op: "pasteLines"; line: number; above: boolean; register: Register }
  | { op: "openLine"; line: number; above: boolean }
  | { op: "undo" | "redo"; count: number };
export interface VimEffect {
  ops: VimOp[];
  /** The selection afterwards (collapsed: a caret). */
  select: { anchor: Pos; head: Pos } | null;
  mode: VimMode;
  register?: Register;
  lastFind?: VimContext["lastFind"];
}

// ── text classes ──────────────────────────────────────────────────────────

const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c);
const isWordChar = (c: string) => /[\p{L}\p{N}_]/u.test(c);
/** 0 blank, 1 word, 2 punctuation (Vim's `iskeyword` classes); big words: 0 blank, 1 other. */
const charClass = (c: string | undefined, big: boolean) => (isSpace(c) ? 0 : big || isWordChar(c!) ? 1 : 2);

/** The lines as one string with offsets, for motions that cross lines. */
class Flat {
  readonly text: string;
  readonly starts: number[] = [];
  constructor(readonly lines: readonly string[]) {
    let at = 0;
    for (const line of lines) { this.starts.push(at); at += line.length + 1; }
    this.text = lines.join("\n");
  }
  offset(p: Pos) { return this.starts[p.line] + Math.min(p.ch, this.lines[p.line].length); }
  pos(offset: number): Pos {
    let lo = 0, hi = this.starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.starts[mid] <= offset) lo = mid; else hi = mid - 1; }
    return { line: lo, ch: offset - this.starts[lo] };
  }
}

export const clampPos = (lines: readonly string[], p: Pos): Pos => {
  const line = Math.max(0, Math.min(lines.length - 1, p.line));
  return { line, ch: Math.max(0, Math.min(lines[line].length, p.ch)) };
};
/** A normal-mode cursor sits on a character: never past the line's last one. */
export const normalPos = (lines: readonly string[], p: Pos): Pos => {
  const c = clampPos(lines, p);
  return { line: c.line, ch: Math.min(c.ch, Math.max(0, lines[c.line].length - 1)) };
};
const cmp = (a: Pos, b: Pos) => a.line - b.line || a.ch - b.ch;
/** Vim's `^`: the first non-blank character (a blank line's last one). */
const firstNonBlank = (line: string) => { const m = /\S/.exec(line); return m ? m.index : Math.max(0, line.length - 1); };
const blank = (line: string) => line.trim() === "";

// ── motions ───────────────────────────────────────────────────────────────

/** Where `motion` takes the cursor `from`, `count` times, and how an operator takes it in. */
export function motionTarget(lines: readonly string[], from: Pos, motion: Motion, count = 1, ctx: VimContext = { register: null }, forOperator = false):
  { to: Pos; inclusive: boolean; linewise: boolean; find?: VimContext["lastFind"] } | null {
  const flat = new Flat(lines);
  const line = lines[from.line];
  switch (motion.kind) {
    case "left": return { to: { line: from.line, ch: Math.max(0, from.ch - count) }, inclusive: false, linewise: false };
    case "right": {
      const max = forOperator ? line.length : Math.max(0, line.length - 1);
      return { to: { line: from.line, ch: Math.min(max, from.ch + count) }, inclusive: false, linewise: false };
    }
    case "up": case "down": case "paraLineUp": case "paraLineDown": {
      const down = motion.kind === "down" || motion.kind === "paraLineDown";
      const target = Math.max(0, Math.min(lines.length - 1, from.line + (down ? count : -count)));
      if (target === from.line && !forOperator) return null;
      return { to: { line: target, ch: from.ch }, inclusive: false, linewise: true };
    }
    case "lineStart": return { to: { line: from.line, ch: 0 }, inclusive: false, linewise: false };
    case "firstNonBlank": return { to: { line: from.line, ch: firstNonBlank(line) }, inclusive: false, linewise: false };
    case "lineEnd": {
      const target = Math.min(lines.length - 1, from.line + count - 1);
      return { to: { line: target, ch: Math.max(0, lines[target].length - 1) }, inclusive: lines[target].length > 0, linewise: false };
    }
    case "docStart": case "docEnd": {
      // A count is a line number (`5G`, `5gg`).
      const target = motion.kind === "docStart" ? (count > 1 ? count - 1 : 0) : count > 1 ? count - 1 : lines.length - 1;
      const t = Math.max(0, Math.min(lines.length - 1, target));
      return { to: { line: t, ch: firstNonBlank(lines[t]) }, inclusive: false, linewise: true };
    }
    case "paraForward": case "paraBack": {
      let l = from.line;
      const step = motion.kind === "paraForward" ? 1 : -1;
      for (let n = 0; n < count; n++) {
        while (l + step >= 0 && l + step < lines.length && blank(lines[l + step])) l += step;
        while (l + step >= 0 && l + step < lines.length && !blank(lines[l + step])) l += step;
        if (l + step >= 0 && l + step < lines.length) l += step;
      }
      const end = l === from.line ? from : { line: l, ch: step > 0 && !blank(lines[l]) ? lines[l].length : 0 };
      return { to: end, inclusive: false, linewise: false };
    }
    case "wordStart": case "bigWordStart": {
      const big = motion.kind === "bigWordStart";
      let o = flat.offset(from);
      const text = flat.text;
      for (let n = 0; n < count && o < text.length; n++) {
        const lastRound = n === count - 1;
        const cls = charClass(text[o], big);
        if (cls !== 0) while (o < text.length && charClass(text[o], big) === cls && text[o] !== "\n") o++;
        // An operator's last word stops at the end of its line (`dw` keeps the line break).
        if (forOperator && lastRound && (o >= text.length || text[o] === "\n")) break;
        while (o < text.length && isSpace(text[o])) {
          if (text[o] === "\n" && text[o + 1] === "\n") { o++; break; }
          if (forOperator && lastRound && text[o] === "\n") break;
          o++;
        }
      }
      return { to: flat.pos(Math.min(o, text.length)), inclusive: false, linewise: false };
    }
    case "wordEnd": case "bigWordEnd": {
      const big = motion.kind === "bigWordEnd";
      const text = flat.text;
      let o = flat.offset(from);
      for (let n = 0; n < count; n++) {
        o++;
        while (o < text.length && isSpace(text[o])) o++;
        if (o >= text.length) { o = text.length - 1; break; }
        const cls = charClass(text[o], big);
        while (o + 1 < text.length && charClass(text[o + 1], big) === cls) o++;
      }
      return { to: flat.pos(Math.max(0, o)), inclusive: true, linewise: false };
    }
    case "wordBack": case "bigWordBack": {
      const big = motion.kind === "bigWordBack";
      const text = flat.text;
      let o = flat.offset(from);
      for (let n = 0; n < count && o > 0; n++) {
        o--;
        while (o > 0 && isSpace(text[o]) && !(text[o] === "\n" && text[o - 1] === "\n")) o--;
        const cls = charClass(text[o], big);
        if (cls !== 0) while (o > 0 && charClass(text[o - 1], big) === cls) o--;
      }
      return { to: flat.pos(o), inclusive: false, linewise: false };
    }
    case "find": case "repeatFind": {
      const f = motion.kind === "find" ? { char: motion.char, forward: motion.forward, till: motion.till } : ctx.lastFind && { ...ctx.lastFind, forward: motion.reverse ? !ctx.lastFind.forward : ctx.lastFind.forward };
      if (!f) return null;
      let ch = from.ch;
      for (let n = 0; n < count; n++) {
        // A repeated `t` skips the match it already stands before.
        const start = f.forward ? ch + 1 + (motion.kind === "repeatFind" && f.till && n === 0 ? 1 : 0) : ch - 1 - (motion.kind === "repeatFind" && f.till && n === 0 ? 1 : 0);
        const at = f.forward ? line.indexOf(f.char, start) : start < 0 ? -1 : line.lastIndexOf(f.char, start);
        if (at < 0) return null;
        ch = at;
      }
      if (f.till) ch += f.forward ? -1 : 1;
      const find = motion.kind === "find" ? f : ctx.lastFind;
      return { to: { line: from.line, ch }, inclusive: f.forward, linewise: false, find };
    }
  }
}

// ── text objects ──────────────────────────────────────────────────────────

/** The range a text object covers around `at`: [from, to) and whether it is whole lines. */
export function objectRange(lines: readonly string[], at: Pos, object: TextObject, count = 1): { from: Pos; to: Pos; linewise: boolean } | null {
  const line = lines[at.line];
  if (object.kind === "word" || object.kind === "bigWord") {
    const big = object.kind === "bigWord";
    if (!line.length) return null;
    const ch = Math.min(at.ch, line.length - 1);
    let start = ch, end = ch + 1;
    const cls = charClass(line[ch], big);
    while (start > 0 && charClass(line[start - 1], big) === cls) start--;
    while (end < line.length && charClass(line[end], big) === cls) end++;
    for (let n = 1; n < count && end < line.length; n++) {
      const next = charClass(line[end], big);
      while (end < line.length && charClass(line[end], big) === next) end++;
    }
    if (!object.inner) {
      // `aw`: the word and the blanks after it (or before it, at the line's end).
      if (cls !== 0) {
        let e = end;
        while (e < line.length && isSpace(line[e])) e++;
        if (e > end) end = e;
        else while (start > 0 && isSpace(line[start - 1])) start--;
      } else {
        const next = end < line.length ? charClass(line[end], big) : 0;
        while (end < line.length && charClass(line[end], big) === next && next !== 0) end++;
      }
    }
    return { from: { line: at.line, ch: start }, to: { line: at.line, ch: end }, linewise: false };
  }
  if (object.kind === "paragraph") {
    const isBlank = blank(line);
    let first = at.line, last = at.line;
    while (first > 0 && blank(lines[first - 1]) === isBlank) first--;
    while (last < lines.length - 1 && blank(lines[last + 1]) === isBlank) last++;
    for (let n = 1; n < count && last < lines.length - 1; n++) {
      const kind = blank(lines[last + 1]);
      while (last < lines.length - 1 && blank(lines[last + 1]) === kind) last++;
    }
    if (!object.inner) {
      if (last < lines.length - 1) { const kind = blank(lines[last + 1]); while (last < lines.length - 1 && blank(lines[last + 1]) === kind) last++; }
      else while (first > 0 && blank(lines[first - 1])) first--;
    }
    return { from: { line: first, ch: 0 }, to: { line: last, ch: lines[last].length }, linewise: true };
  }
  if (object.kind === "quote") {
    const q = object.open!;
    const marks: number[] = [];
    for (let i = 0; i < line.length; i++) if (line[i] === q && line[i - 1] !== "\\") marks.push(i);
    let open = -1, close = -1;
    for (let i = 0; i + 1 < marks.length; i += 2) if (marks[i] <= at.ch && at.ch <= marks[i + 1]) { open = marks[i]; close = marks[i + 1]; break; }
    if (open < 0) { const next = marks.findIndex(m => m > at.ch); if (next >= 0 && next + 1 < marks.length) { open = marks[next]; close = marks[next + 1]; } }
    if (open < 0) return null;
    if (object.inner) return { from: { line: at.line, ch: open + 1 }, to: { line: at.line, ch: close }, linewise: false };
    let end = close + 1;
    while (end < line.length && line[end] === " ") end++;
    return { from: { line: at.line, ch: open }, to: { line: at.line, ch: end }, linewise: false };
  }
  // Brackets, nested, across lines.
  const flat = new Flat(lines);
  const text = flat.text, open = object.open!, close = object.close!;
  let o = flat.offset(at);
  let start = -1;
  for (let n = 0; n < count; n++) {
    let depth = 0, i = n === 0 ? (text[o] === open ? o : text[o] === close ? o - 1 : o - 1) : start - 1;
    if (n === 0 && text[o] === open) { start = o; continue; }
    for (; i >= 0; i--) {
      if (text[i] === close) depth++;
      else if (text[i] === open) { if (depth === 0) break; depth--; }
    }
    if (i < 0) return null;
    start = i;
  }
  let depth = 0, end = start + 1;
  for (; end < text.length; end++) {
    if (text[end] === open) depth++;
    else if (text[end] === close) { if (depth === 0) break; depth--; }
  }
  if (end >= text.length) return null;
  o = start;
  if (object.inner) return { from: flat.pos(o + 1), to: flat.pos(end), linewise: false };
  return { from: flat.pos(o), to: flat.pos(end + 1), linewise: false };
}

// ── the text after an op (the core keeps its own copy to place the cursor) ─

const textBetween = (lines: readonly string[], from: Pos, to: Pos) => {
  const flat = new Flat(lines);
  return flat.text.slice(flat.offset(from), flat.offset(to));
};
function replace(lines: readonly string[], from: Pos, to: Pos, text: string): string[] {
  const head = lines[from.line].slice(0, from.ch), tail = lines[to.line].slice(to.ch);
  const middle = (head + text + tail).split("\n");
  return [...lines.slice(0, from.line), ...middle, ...lines.slice(to.line + 1)];
}
export function applyOp(lines: readonly string[], op: VimOp): string[] {
  switch (op.op) {
    case "delete": return replace(lines, op.from, op.to, "");
    case "deleteLines": {
      const rest = [...lines.slice(0, op.first), ...lines.slice(op.last + 1)];
      return rest.length ? rest : [""];
    }
    case "insertText": return replace(lines, op.at, op.at, op.text);
    case "paste": return replace(lines, op.at, op.at, op.register.text);
    case "pasteLines": {
      const at = op.above ? op.line : op.line + 1;
      return [...lines.slice(0, at), ...op.register.text.replace(/\n$/, "").split("\n"), ...lines.slice(at)];
    }
    case "openLine": { const at = op.above ? op.line : op.line + 1; return [...lines.slice(0, at), "", ...lines.slice(at)]; }
    default: return [...lines];
  }
}

// ── commands ──────────────────────────────────────────────────────────────

const caret = (p: Pos) => ({ anchor: p, head: p });
/** The inclusive visual range from the document's selection. */
export function visualRange(buffer: VimBuffer): { start: Pos; end: Pos } {
  const { lines, anchor, head } = buffer;
  if (cmp(anchor, head) === 0) return { start: head, end: head };
  const forward = cmp(anchor, head) < 0;
  const before = (p: Pos): Pos => p.ch > 0 ? { line: p.line, ch: p.ch - 1 } : p.line > 0 ? { line: p.line - 1, ch: Math.max(0, lines[p.line - 1].length - 1) } : p;
  return forward ? { start: anchor, end: before(head) } : { start: head, end: before(anchor) };
}
/** The document's selection for a visual one from `anchor` to `head` (both inclusive). */
export function visualSelection(lines: readonly string[], anchor: Pos, head: Pos, line: boolean): { anchor: Pos; head: Pos } {
  if (line) {
    const down = anchor.line <= head.line;
    const a = down ? { line: anchor.line, ch: 0 } : { line: anchor.line, ch: lines[anchor.line].length };
    const h = down ? { line: head.line, ch: lines[head.line].length } : { line: head.line, ch: 0 };
    return { anchor: a, head: h };
  }
  const after = (p: Pos) => ({ line: p.line, ch: Math.min(lines[p.line].length, p.ch + 1) });
  return cmp(anchor, head) <= 0 ? { anchor, head: after(head) } : { anchor: after(anchor), head };
}
/** In visual mode, the end the cursor moves (the selection's head, as Vim draws it). */
function visualHead(buffer: VimBuffer): { anchor: Pos; head: Pos } {
  const { anchor, head } = buffer;
  if (cmp(anchor, head) === 0) return { anchor: head, head };
  const r = visualRange(buffer);
  return cmp(anchor, head) < 0 ? { anchor: r.start, head: r.end } : { anchor: r.end, head: r.start };
}

function registerOf(lines: readonly string[], from: Pos, to: Pos, linewise: boolean): Register {
  if (linewise) return { text: lines.slice(from.line, to.line + 1).join("\n") + "\n", linewise: true };
  return { text: textBetween(lines, from, to), linewise: false };
}
/** Whole lines `first`..`last` as a delete of their text that keeps one (blank) line, for `cc`. */
function linesRange(lines: readonly string[], first: number, last: number) {
  return { from: { line: first, ch: 0 }, to: { line: last, ch: lines[last].length } };
}

/** What `command` does to the text in `mode`. */
export function resolve(command: VimCommand, buffer: VimBuffer, mode: VimMode, ctx: VimContext): VimEffect {
  const lines = buffer.lines.length ? buffer.lines : [""];
  const cursor = normalPos(lines, buffer.head);
  const insertCaret = clampPos(lines, buffer.head);
  const none = (m: VimMode = mode): VimEffect => ({ ops: [], select: null, mode: m });
  const visual = mode === "visual" || mode === "visualLine";
  const count = Math.max(1, command.type === "escape" || command.type === "visual" || command.type === "visualOperate" ? 1 : command.count ?? 1);

  const operate = (op: Operator, from: Pos, to: Pos, linewise: boolean): VimEffect => {
    if (linewise) {
      const first = Math.min(from.line, to.line), last = Math.max(from.line, to.line);
      const register = registerOf(lines, { line: first, ch: 0 }, { line: last, ch: 0 }, true);
      if (op === "yank") return { ops: [{ op: "yankLines", first, last, register }], select: caret(visual ? normalPos(lines, { line: first, ch: 0 }) : cursor.line > first ? normalPos(lines, { line: first, ch: cursor.ch }) : cursor), mode: "normal", register };
      if (op === "change") {
        const r = linesRange(lines, first, last);
        return { ops: [{ op: "delete", from: r.from, to: r.to, register }], select: caret({ line: first, ch: 0 }), mode: "insert", register };
      }
      const after = applyOp(lines, { op: "deleteLines", first, last });
      const line = Math.min(first, after.length - 1);
      return { ops: [{ op: "deleteLines", first, last, register }], select: caret({ line, ch: firstNonBlank(after[line]) }), mode: "normal", register };
    }
    const [a, b] = cmp(from, to) <= 0 ? [from, to] : [to, from];
    const register = registerOf(lines, a, b, false);
    if (cmp(a, b) === 0) return op === "change" ? { ops: [], select: caret(a), mode: "insert" } : none("normal");
    if (op === "yank") return { ops: [{ op: "yank", from: a, to: b, register }], select: caret(normalPos(lines, a)), mode: "normal", register };
    const after = applyOp(lines, { op: "delete", from: a, to: b });
    return { ops: [{ op: "delete", from: a, to: b, register }], select: caret(op === "change" ? a : normalPos(after, a)), mode: op === "change" ? "insert" : "normal", register };
  };

  switch (command.type) {
    case "escape": {
      if (mode === "insert") return { ops: [], select: caret(normalPos(lines, { line: insertCaret.line, ch: insertCaret.ch - 1 })), mode: "normal" };
      if (visual) return { ops: [], select: caret(normalPos(lines, visualHead(buffer).head)), mode: "normal" };
      return { ops: [], select: cmp(buffer.anchor, buffer.head) ? caret(cursor) : null, mode: "normal" };
    }
    case "visual": {
      const target: VimMode = command.line ? "visualLine" : "visual";
      if (mode === target) return { ops: [], select: caret(normalPos(lines, visualHead(buffer).head)), mode: "normal" };
      const ends = visual ? visualHead(buffer) : { anchor: cursor, head: cursor };
      return { ops: [], select: visualSelection(lines, ends.anchor, ends.head, command.line), mode: target };
    }
    case "move": {
      const ends = visual ? visualHead(buffer) : { anchor: cursor, head: cursor };
      const kind = command.motion.kind;
      // `j`/`k` go by drawn line where the editor can say (`gj`/`gk` by paragraph); visual line
      // mode selects whole paragraphs, so it moves by them.
      if ((kind === "up" || kind === "down") && buffer.displayLine && mode !== "visualLine") {
        const shown = buffer.displayLine(ends.head, kind === "down", count);
        if (shown) {
          if (cmp(shown, ends.head) === 0) return none();
          const to = normalPos(lines, shown);
          if (visual) return { ops: [], select: visualSelection(lines, ends.anchor, to, false), mode };
          return { ops: [], select: caret(to), mode };
        }
      }
      const t = motionTarget(lines, ends.head, command.motion, count, ctx);
      if (!t) return none();
      let to = t.to;
      // Up and down keep the column, on a character.
      if (kind === "up" || kind === "down" || kind === "paraLineUp" || kind === "paraLineDown") to = normalPos(lines, to);
      else if (!visual) to = normalPos(lines, to);
      const lastFind = t.find ?? ctx.lastFind;
      if (visual) return { ops: [], select: visualSelection(lines, ends.anchor, normalPos(lines, to), mode === "visualLine"), mode, lastFind };
      return { ops: [], select: caret(to), mode, lastFind };
    }
    case "operate": {
      if (command.line) {
        const last = Math.min(lines.length - 1, cursor.line + count - 1);
        return operate(command.op, { line: cursor.line, ch: 0 }, { line: last, ch: 0 }, true);
      }
      if (command.object) {
        const r = objectRange(lines, cursor, command.object, count);
        if (!r) return none("normal");
        return operate(command.op, r.from, r.linewise ? { line: r.to.line, ch: 0 } : r.to, r.linewise);
      }
      let motion = command.motion!;
      // `cw` on a word changes to its end (Vim's special case).
      if (command.op === "change" && (motion.kind === "wordStart" || motion.kind === "bigWordStart") && !isSpace(lines[cursor.line][cursor.ch]))
        motion = { kind: motion.kind === "wordStart" ? "wordEnd" : "bigWordEnd" };
      const t = motionTarget(lines, cursor, motion, count, ctx, true);
      if (!t) return none("normal");
      const end = t.inclusive ? { line: t.to.line, ch: Math.min(lines[t.to.line].length, t.to.ch + 1) } : t.to;
      const effect = operate(command.op, cursor, t.linewise ? t.to : end, t.linewise);
      return { ...effect, lastFind: t.find ?? ctx.lastFind };
    }
    case "visualOperate": {
      if (!visual) return none();
      const r = visualRange(buffer);
      if (mode === "visualLine") return operate(command.op, r.start, r.end, true);
      const end = { line: r.end.line, ch: Math.min(lines[r.end.line].length, r.end.ch + 1) };
      return operate(command.op, r.start, end, false);
    }
    case "insert": {
      const line = lines[cursor.line];
      switch (command.at) {
        case "before": return { ops: [], select: caret(visual ? visualRange(buffer).start : insertCaret), mode: "insert" };
        case "after": return { ops: [], select: caret({ line: cursor.line, ch: Math.min(line.length, cursor.ch + (line.length ? 1 : 0)) }), mode: "insert" };
        case "lineStart": return { ops: [], select: caret({ line: cursor.line, ch: firstNonBlank(line) }), mode: "insert" };
        case "lineEnd": return { ops: [], select: caret({ line: cursor.line, ch: line.length }), mode: "insert" };
        case "below": return { ops: [{ op: "openLine", line: cursor.line, above: false }], select: caret({ line: cursor.line + 1, ch: 0 }), mode: "insert" };
        case "above": return { ops: [{ op: "openLine", line: cursor.line, above: true }], select: caret({ line: cursor.line, ch: 0 }), mode: "insert" };
      }
      return none();
    }
    case "paste": {
      const register = ctx.register;
      if (!register || !register.text) return none("normal");
      if (visual) {
        // Visual `p` replaces the selection with the register (and keeps the register).
        const r = visualRange(buffer);
        if (mode === "visualLine" || register.linewise) {
          const reg = register.linewise ? register : { ...register, text: register.text + "\n", linewise: true };
          if (mode === "visualLine") {
            const all = r.start.line === 0 && r.end.line === lines.length - 1;
            const ops: VimOp[] = [{ op: "deleteLines", first: r.start.line, last: r.end.line }];
            let after = applyOp(lines, ops[0]);
            const paste: VimOp = all || r.start.line < after.length ? { op: "pasteLines", line: all ? 0 : r.start.line, above: true, register: reg } : { op: "pasteLines", line: after.length - 1, above: false, register: reg };
            ops.push(paste);
            after = applyOp(after, paste);
            const pasted = reg.text.replace(/\n$/, "").split("\n").length;
            if (all) { ops.push({ op: "deleteLines", first: pasted, last: pasted }); after = applyOp(after, ops[2]); }
            const first = paste.above ? paste.line : paste.line + 1;
            return { ops, select: caret({ line: first, ch: firstNonBlank(after[first]) }), mode: "normal" };
          }
          const end = { line: r.end.line, ch: Math.min(lines[r.end.line].length, r.end.ch + 1) };
          const del: VimOp = { op: "delete", from: r.start, to: end };
          const paste: VimOp = { op: "pasteLines", line: r.start.line, above: false, register: reg };
          const after = applyOp(applyOp(lines, del), paste);
          return { ops: [del, paste], select: caret({ line: r.start.line + 1, ch: firstNonBlank(after[r.start.line + 1]) }), mode: "normal" };
        }
        const end = { line: r.end.line, ch: Math.min(lines[r.end.line].length, r.end.ch + 1) };
        const del: VimOp = { op: "delete", from: r.start, to: end };
        const paste: VimOp = { op: "paste", at: r.start, register };
        const mid = applyOp(lines, del), after = applyOp(mid, paste);
        const last = new Flat(mid).offset(r.start) + register.text.length - 1;
        return { ops: [del, paste], select: caret(normalPos(after, new Flat(after).pos(last))), mode: "normal" };
      }
      const text = register.text.repeat(count);
      // A repeated paste is text: the adapter's own copy is of one.
      const reg: Register = { ...register, native: count > 1 ? undefined : register.native, text: register.linewise ? register.text.replace(/\n$/, "").concat("\n").repeat(count) : text };
      if (register.linewise) {
        const op: VimOp = { op: "pasteLines", line: cursor.line, above: command.before, register: reg };
        const after = applyOp(lines, op);
        const first = command.before ? cursor.line : cursor.line + 1;
        return { ops: [op], select: caret({ line: first, ch: firstNonBlank(after[first]) }), mode: "normal" };
      }
      const at = command.before || !lines[cursor.line].length ? cursor : { line: cursor.line, ch: cursor.ch + 1 };
      const op: VimOp = { op: "paste", at, register: reg };
      const after = applyOp(lines, op);
      const end = new Flat(lines).offset(at) + text.length - 1;
      return { ops: [op], select: caret(normalPos(after, new Flat(after).pos(end))), mode: "normal" };
    }
    case "replaceChar": {
      const line = lines[cursor.line];
      if (cursor.ch + count > line.length) return none("normal");
      const from = cursor, to = { line: cursor.line, ch: cursor.ch + count };
      return { ops: [{ op: "delete", from, to }, { op: "insertText", at: from, text: command.char.repeat(count) }], select: caret({ line: cursor.line, ch: cursor.ch + count - 1 }), mode: "normal" };
    }
    case "undo": case "redo": return { ops: [{ op: command.type, count }], select: null, mode: "normal" };
    case "repeat": return none();
  }
}

// ── the key grammar ───────────────────────────────────────────────────────

/** A key for the grammar: one character (`d`, `G`, `$`), `Escape`, `Enter`, or `<C-r>`. */
export type VimKey = string;
export interface VimFeed {
  /** The key belongs to the layer (it must not reach the document). */
  consumed: boolean;
  command?: VimCommand;
}
const MOTIONS: Record<string, MotionKind> = {
  h: "left", l: "right", k: "up", j: "down", " ": "right",
  w: "wordStart", e: "wordEnd", b: "wordBack", W: "bigWordStart", E: "bigWordEnd", B: "bigWordBack",
  "0": "lineStart", "^": "firstNonBlank", $: "lineEnd", G: "docEnd", "{": "paraBack", "}": "paraForward",
};
const BRACKETS: Record<string, [string, string]> = { "(": ["(", ")"], ")": ["(", ")"], b: ["(", ")"], "[": ["[", "]"], "]": ["[", "]"], "{": ["{", "}"], "}": ["{", "}"], B: ["{", "}"], "<": ["<", ">"], ">": ["<", ">"] };
const OPERATORS: Record<string, Operator> = { d: "delete", c: "change", y: "yank" };

/** The normal and visual mode grammar: counts, operators, motions, text objects. */
export class VimMachine {
  mode: VimMode = "normal";
  private count = "";
  private opCount = "";
  private operator: Operator | null = null;
  private prefix: "" | "g" | "f" | "F" | "t" | "T" | "r" | "i" | "a" = "";

  reset(mode: VimMode = this.mode) { this.mode = mode; this.count = ""; this.opCount = ""; this.operator = null; this.prefix = ""; }
  /** What the status bar shows while a command is being typed ("2d", "di"). */
  get pending(): string {
    const op = this.operator ? Object.keys(OPERATORS).find(k => OPERATORS[k] === this.operator) ?? "" : "";
    return `${this.count}${op}${this.opCount}${this.prefix}`;
  }
  /** The grammar is waiting for a character argument (f/t/r target, a text object): it takes the
   *  key as typed, never through a remapping. */
  get wantsChar(): boolean { return ["f", "F", "t", "T", "r", "i", "a"].includes(this.prefix); }

  private takeCount(): number | undefined {
    const a = Number(this.count) || 1, b = Number(this.opCount) || 1;
    const had = this.count || this.opCount;
    this.count = ""; this.opCount = "";
    return had ? Math.min(9999, a * b) : undefined;
  }
  private done(command?: VimCommand): VimFeed {
    this.operator = null; this.prefix = "";
    if (command?.type === "operate" && command.op === "change") this.mode = "insert";
    return { consumed: true, command };
  }
  private motion(motion: Motion): VimFeed {
    const count = this.takeCount();
    const op = this.operator;
    return this.done(op ? { type: "operate", op, motion, count } : { type: "move", motion, count });
  }

  feed(key: VimKey): VimFeed {
    if (this.mode === "insert") {
      if (key === "Escape") { this.reset("normal"); return { consumed: true, command: { type: "escape" } }; }
      return { consumed: false };
    }
    const visual = this.mode === "visual" || this.mode === "visualLine";
    if (key === "Escape") {
      const busy = !!(this.pending || visual);
      this.reset("normal");
      return { consumed: busy, command: { type: "escape" } };
    }
    // Character arguments.
    if (this.prefix === "f" || this.prefix === "F" || this.prefix === "t" || this.prefix === "T") {
      if ([...key].length !== 1) return this.done();
      const p = this.prefix;
      return this.motion({ kind: "find", char: key, forward: p === "f" || p === "t", till: p === "t" || p === "T" });
    }
    if (this.prefix === "r") {
      if ([...key].length !== 1) return this.done();
      return this.done({ type: "replaceChar", char: key, count: this.takeCount() });
    }
    if (this.prefix === "i" || this.prefix === "a") {
      const inner = this.prefix === "i";
      const op = this.operator;
      let object: TextObject | undefined;
      if (key === "w" || key === "W") object = { kind: key === "w" ? "word" : "bigWord", inner };
      else if (key === "p") object = { kind: "paragraph", inner };
      else if (key === '"' || key === "'" || key === "`") object = { kind: "quote", inner, open: key, close: key };
      else if (BRACKETS[key]) object = { kind: "bracket", inner, open: BRACKETS[key][0], close: BRACKETS[key][1] };
      const count = this.takeCount();
      if (!object || !op) return this.done();
      return this.done({ type: "operate", op, object, count });
    }
    if (this.prefix === "g") {
      this.prefix = "";
      if (key === "g") return this.motion({ kind: "docStart" });
      // By paragraph (the core's lines), where `j`/`k` go by drawn line.
      if (key === "j" || key === "k") return this.motion({ kind: key === "j" ? "paraLineDown" : "paraLineUp" });
      return this.done();
    }
    // Counts (0 is a motion unless a count is being typed).
    if (/^[1-9]$/.test(key) || (key === "0" && (this.operator ? this.opCount : this.count))) {
      if (this.operator) this.opCount = (this.opCount + key).slice(0, 4); else this.count = (this.count + key).slice(0, 4);
      return { consumed: true };
    }
    if (MOTIONS[key]) return this.motion({ kind: MOTIONS[key] });
    if (key === ";" || key === ",") return this.motion({ kind: "repeatFind", reverse: key === "," });
    if (key === "f" || key === "F" || key === "t" || key === "T" || key === "g") { this.prefix = key; return { consumed: true }; }
    if (this.operator && (key === "i" || key === "a")) { this.prefix = key; return { consumed: true }; }
    if (OPERATORS[key]) {
      if (visual) { this.reset(OPERATORS[key] === "change" ? "insert" : "normal"); return { consumed: true, command: { type: "visualOperate", op: OPERATORS[key] } }; }
      if (this.operator === OPERATORS[key]) { const count = this.takeCount(); const op = this.operator; return this.done({ type: "operate", op, line: true, count }); }
      if (this.operator) return this.done();
      this.operator = OPERATORS[key];
      return { consumed: true };
    }
    if (this.operator) { this.count = ""; this.opCount = ""; return this.done(); }
    const count = (): number | undefined => this.takeCount();
    if (visual) {
      switch (key) {
        case "x": case "X": case "D": this.reset("normal"); return { consumed: true, command: { type: "visualOperate", op: "delete" } };
        case "s": case "S": case "C": this.reset("insert"); return { consumed: true, command: { type: "visualOperate", op: "change" } };
        case "Y": this.reset("normal"); return { consumed: true, command: { type: "visualOperate", op: "yank" } };
        case "v": case "V": { const line = key === "V"; this.reset(this.mode === (line ? "visualLine" : "visual") ? "normal" : line ? "visualLine" : "visual"); return { consumed: true, command: { type: "visual", line } }; }
        case "p": case "P": this.reset("normal"); return { consumed: true, command: { type: "paste", before: key === "P" } };
        case "I": case "A": this.reset("insert"); return { consumed: true, command: { type: "insert", at: key === "I" ? "before" : "after" } };
      }
      this.count = "";
      return { consumed: [...key].length === 1 };
    }
    const shorthand: Record<string, () => VimCommand> = {
      x: () => ({ type: "operate", op: "delete", motion: { kind: "right" }, count: count() }),
      X: () => ({ type: "operate", op: "delete", motion: { kind: "left" }, count: count() }),
      D: () => ({ type: "operate", op: "delete", motion: { kind: "lineEnd" }, count: count() }),
      C: () => ({ type: "operate", op: "change", motion: { kind: "lineEnd" }, count: count() }),
      s: () => ({ type: "operate", op: "change", motion: { kind: "right" }, count: count() }),
      S: () => ({ type: "operate", op: "change", line: true, count: count() }),
      Y: () => ({ type: "operate", op: "yank", line: true, count: count() }),
      p: () => ({ type: "paste", before: false, count: count() }),
      P: () => ({ type: "paste", before: true, count: count() }),
      u: () => ({ type: "undo", count: count() }),
      "<C-r>": () => ({ type: "redo", count: count() }),
      ".": () => ({ type: "repeat", count: count() }),
      i: () => ({ type: "insert", at: "before" }), a: () => ({ type: "insert", at: "after" }),
      I: () => ({ type: "insert", at: "lineStart" }), A: () => ({ type: "insert", at: "lineEnd" }),
      o: () => ({ type: "insert", at: "below" }), O: () => ({ type: "insert", at: "above" }),
      v: () => ({ type: "visual", line: false }), V: () => ({ type: "visual", line: true }),
    };
    if (key === "r") { this.prefix = "r"; return { consumed: true }; }
    const make = shorthand[key];
    if (!make) { this.count = ""; return { consumed: [...key].length === 1 }; }
    const command = make();
    this.count = "";
    if (command.type === "visual") this.mode = command.line ? "visualLine" : "visual";
    if (command.type === "insert" || (command.type === "operate" && command.op === "change")) this.mode = "insert";
    return this.done(command);
  }
}

/** Does `command` change the text (and so become what `.` repeats)? */
export const isChange = (command: VimCommand) =>
  (command.type === "operate" && command.op !== "yank") || (command.type === "visualOperate" && command.op !== "yank") ||
  command.type === "paste" || command.type === "replaceChar" || command.type === "insert";
