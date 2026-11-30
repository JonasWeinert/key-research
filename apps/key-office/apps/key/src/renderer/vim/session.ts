// One editor's Vim state: the grammar, the last change (for `.`), what was typed in insert mode
// and the shared register. It turns keys into one job per command; the adapter runs the job on
// the text as it is (`VimBuffer`) and carries out its ops as one engine edit.
import { applyOp, isChange, normalPos, resolve, VimMachine, type Register, type VimBuffer, type VimCommand, type VimContext, type VimEffect, type VimKey, type VimMode } from "./core";

/** Runs a command on the editor: `job` reads the text and says what to do (null: nothing). */
export interface VimTarget {
  /** `command` says what the job is for (an adapter that reads part of the text reads more
   *  for a long motion). */
  run(job: (buffer: VimBuffer) => VimEffect | null, command: VimCommand): void;
}

/** The one unnamed register, shared by notes and documents (as Vim's is by its buffers). */
const shared: VimContext = { register: null };
export const vimRegister = () => shared.register;
export function setVimRegister(register: Register | null) { shared.register = register; }

export class VimSession {
  readonly machine = new VimMachine();
  private last: { command: VimCommand; text: string } | null = null;
  /** Typed in the current insert session (for `.`); null when the insert didn't come from a command. */
  private typed: string | null = null;
  private pendingChange: VimCommand | null = null;
  private listeners = new Set<() => void>();

  constructor(private readonly target: VimTarget) {}

  get mode(): VimMode { return this.machine.mode; }
  get pending(): string { return this.machine.pending; }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  private changed() { this.listeners.forEach(l => l()); }

  /** Leaves Vim's state (the editor lost focus, Vim was turned off). */
  reset(mode: VimMode = "normal") { this.machine.reset(mode); this.typed = null; this.pendingChange = null; this.changed(); }

  /** A key: true when it was the layer's (the document must not see it). */
  key(key: VimKey): boolean {
    const before = this.machine.mode;
    const feed = this.machine.feed(key);
    if (feed.command) this.command(feed.command, before);
    if (feed.consumed || feed.command) this.changed();
    return feed.consumed;
  }

  /** Text typed in insert mode (and Enter as "\n", Backspace as a deletion), for `.`. */
  typedText(text: string) { if (this.typed !== null && this.mode === "insert") this.typed += text; }
  typedBackspace() { if (this.typed !== null && this.mode === "insert") this.typed = [...this.typed].slice(0, -1).join(""); }

  private command(command: VimCommand, mode: VimMode) {
    if (command.type === "repeat") { this.repeat(command.count); return; }
    if (command.type === "escape" && mode === "insert") {
      if (this.pendingChange) this.last = { command: this.pendingChange, text: this.typed ?? "" };
      this.pendingChange = null; this.typed = null;
    }
    const entersInsert = this.machine.mode === "insert" && mode !== "insert";
    if (entersInsert) { this.typed = ""; this.pendingChange = command; }
    else if (isChange(command)) this.last = { command, text: "" };
    let ran: VimEffect | null | undefined;
    this.target.run(buffer => (ran = this.apply(command, buffer, mode)), command);
    // A synchronous editor: a command that could not run leaves the mode it would have entered.
    if (ran !== undefined && (ran?.mode ?? "normal") !== this.machine.mode && this.machine.mode === "insert") {
      this.machine.reset(ran?.mode ?? "normal");
      this.typed = null; this.pendingChange = null;
    }
  }

  private apply(command: VimCommand, buffer: VimBuffer, mode: VimMode, repeat?: string): VimEffect | null {
    const effect = resolve(command, buffer, mode, shared);
    if (effect.register) shared.register = effect.register;
    if (effect.lastFind) shared.lastFind = effect.lastFind;
    if (repeat === undefined || effect.mode !== "insert" || !effect.select) return effect;
    const text = repeat;
    if (!text) {
      const lines = effect.ops.reduce<string[]>((l, op) => applyOp(l, op), [...(buffer.lines.length ? buffer.lines : [""])]);
      const caret = normalPos(lines, { line: effect.select.head.line, ch: effect.select.head.ch - 1 });
      return { ...effect, select: { anchor: caret, head: caret }, mode: "normal" };
    }
    // `.` after an insert: the change and what was typed, back in normal mode, as one edit.
    let lines = [...(buffer.lines.length ? buffer.lines : [""])];
    for (const op of effect.ops) lines = applyOp(lines, op);
    const at = effect.select.head;
    const insert = { op: "insertText" as const, at, text };
    lines = applyOp(lines, insert);
    const parts = text.split("\n");
    const end = parts.length > 1 ? { line: at.line + parts.length - 1, ch: parts[parts.length - 1].length - 1 } : { line: at.line, ch: at.ch + text.length - 1 };
    const caret = normalPos(lines, end);
    return { ...effect, ops: [...effect.ops, insert], select: { anchor: caret, head: caret }, mode: "normal" };
  }

  private repeat(count?: number) {
    const last = this.last;
    if (!last) return;
    const command = count && "count" in last.command ? { ...last.command, count } as VimCommand : last.command;
    // A visual change repeats on as much text from the cursor: Vim's rule, simplified to the
    // same command in normal mode for operators that have one.
    if (command.type === "visualOperate") return;
    this.target.run(buffer => this.apply(command, buffer, "normal", last.text), command);
    if (this.machine.mode === "insert") this.machine.reset("normal");
  }
}
