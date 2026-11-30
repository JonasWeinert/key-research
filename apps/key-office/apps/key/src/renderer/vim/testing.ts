// A plain-lines editor for the Vim core's tests (and a reference for adapters): it carries out
// the ops with `applyOp`, keeps one undo step per command, and shows the caret as `|`.
import { applyOp, type Pos, type VimBuffer, type VimEffect } from "./core";
import { VimSession, type VimTarget } from "./session";

export class LinesEditor implements VimTarget {
  lines: string[];
  anchor: Pos = { line: 0, ch: 0 };
  head: Pos = { line: 0, ch: 0 };
  undo: { lines: string[]; head: Pos }[] = [];
  redo: { lines: string[]; head: Pos }[] = [];
  readonly session: VimSession;
  constructor(text: string) {
    const at = text.indexOf("|");
    this.lines = text.replace("|", "").split("\n");
    if (at >= 0) {
      const before = text.slice(0, at).split("\n");
      this.head = this.anchor = { line: before.length - 1, ch: before[before.length - 1].length };
    }
    this.session = new VimSession(this);
  }
  run(job: (buffer: VimBuffer) => VimEffect | null) {
    const effect = job({ lines: this.lines, anchor: this.anchor, head: this.head });
    if (!effect) return;
    const edits = effect.ops.filter(op => op.op !== "yank" && op.op !== "yankLines");
    for (const op of effect.ops) {
      if (op.op === "undo" || op.op === "redo") {
        for (let n = 0; n < op.count; n++) {
          const [from, to] = op.op === "undo" ? [this.undo, this.redo] : [this.redo, this.undo];
          const step = from.pop();
          if (!step) break;
          to.push({ lines: this.lines, head: this.head });
          this.lines = step.lines; this.head = this.anchor = step.head;
        }
      }
    }
    if (edits.some(op => op.op !== "undo" && op.op !== "redo")) { this.undo.push({ lines: this.lines, head: this.head }); this.redo = []; }
    for (const op of edits) this.lines = applyOp(this.lines, op);
    if (effect.select) { this.anchor = effect.select.anchor; this.head = effect.select.head; }
  }
  /** Keys as Vim writes them: `dw`, `<Esc>`, `<C-r>`, `<CR>`. Insert-mode text is typed. */
  type(keys: string) {
    for (const key of keys.match(/<[^>]+>|[\s\S]/gu) ?? []) {
      const k = key === "<Esc>" ? "Escape" : key === "<CR>" ? "Enter" : key;
      if (this.session.mode === "insert" && k !== "Escape") {
        const text = k === "Enter" ? "\n" : k;
        this.lines = applyOp(this.lines, { op: "insertText", at: this.head, text });
        this.head = this.anchor = text === "\n" ? { line: this.head.line + 1, ch: 0 } : { line: this.head.line, ch: this.head.ch + 1 };
        this.session.typedText(text);
        continue;
      }
      this.session.key(k);
    }
    return this;
  }
  /** The text with the caret (or `[selection]`). */
  get text(): string {
    const at = (p: Pos) => this.lines.slice(0, p.line).reduce((n, l) => n + l.length + 1, 0) + p.ch;
    const all = this.lines.join("\n");
    const a = at(this.anchor), h = at(this.head);
    if (a === h) return all.slice(0, h) + "|" + all.slice(h);
    const [s, e] = a < h ? [a, h] : [h, a];
    return all.slice(0, s) + "[" + all.slice(s, e) + "]" + all.slice(e);
  }
}
