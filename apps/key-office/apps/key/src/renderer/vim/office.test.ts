// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { InputQueue, type Op } from "@key/office-kit/canvas/input-queue";
import type { Patch } from "@key/office-kit/engine/protocol";
import { CommandRegistry } from "../commands/registry";
import { applyOp, type Pos } from "./core";
import { installVimEditing, resetVimSurfaces, vimStatus } from "./controller";
import { attachOfficeVim, MAX_RADIUS, officeSteps, radiusFor, type OfficeKind, type OfficeStep } from "./office";
import { setVimRegister } from "./session";

const tick = () => new Promise(r => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 12; i++) await tick(); };

/** A host for one document: lines and a selection, the engine commands Vim's steps use, the
 *  input commands the sink sends, and every request in the order it arrived. */
class FakeHost {
  lines: string[];
  anchor: Pos; head: Pos;
  calls: string[] = [];
  /** Each request's arguments, in order. */
  args: Record<string, unknown>[] = [];
  /** What `vim.text` answers when asked for drawn lines (`display`). */
  display: { down: [number, number] | null; up: [number, number] | null; goal: number } | null = null;
  steps: OfficeStep[] = [];
  undo: string[][] = [];
  rev = 0;
  /** Answers wait for this (to prove the queue holds what comes after a Vim command). */
  gate: Promise<void> = Promise.resolve();
  constructor(text: string, readonly kind: OfficeKind) {
    this.lines = text.split("\n");
    this.anchor = this.head = { line: 0, ch: 0 };
  }
  private patch(): Patch { return { doc: 1, rev: ++this.rev } as Patch; }
  private cut(): string {
    const [a, b] = [this.anchor, this.head].sort((x, y) => x.line - y.line || x.ch - y.ch);
    const flat = this.lines.join("\n"), off = (p: Pos) => this.lines.slice(0, p.line).reduce((n, l) => n + l.length + 1, 0) + p.ch;
    const text = flat.slice(off(a), off(b));
    this.lines = applyOp(this.lines, { op: "delete", from: a, to: b });
    this.anchor = this.head = a;
    return text;
  }
  private insert(text: string) {
    if (this.anchor.line !== this.head.line || this.anchor.ch !== this.head.ch) this.cut();
    this.lines = applyOp(this.lines, { op: "insertText", at: this.head, text });
    const parts = text.split("\n");
    this.head = this.anchor = parts.length > 1 ? { line: this.head.line + parts.length - 1, ch: parts[parts.length - 1].length } : { line: this.head.line, ch: this.head.ch + text.length };
  }
  async run(command: string, args: Record<string, unknown>): Promise<unknown> {
    this.calls.push(command === "cmd.run" ? `cmd.run:${args.id}` : command);
    this.args.push(args);
    await this.gate;
    if (command === "vim.text") return { lines: [...this.lines], anchor: [this.anchor.line, this.anchor.ch], head: [this.head.line, this.head.ch], base: { first: 0 }, atStart: true, atEnd: true, display: args.display ? this.display : null };
    if (command === "input.text") { this.undo.push([...this.lines]); this.insert(String(args.text)); return { patch: this.patch() }; }
    if (command === "cmd.run" && args.id === "edit.undo") { const prev = this.undo.pop(); if (prev) this.lines = prev; return { patch: this.patch() }; }
    if (command === "vim.edit") {
      const before = [...this.lines];
      this.steps = args.steps as OfficeStep[];
      let clipboard: { text: string; html: string } | undefined;
      for (const step of args.steps as OfficeStep[]) {
        if ("select" in step) { this.anchor = { line: step.select.anchor[0], ch: step.select.anchor[1] }; this.head = { line: step.select.head[0], ch: step.select.head[1] }; continue; }
        const p = step.params ?? {};
        if (step.id === "edit.cut") { const t = this.cut(); clipboard = { text: t, html: `<b>${t}</b>` }; }
        else if (step.id === "edit.copy") clipboard = { text: "copied", html: "<i>copied</i>" };
        else if (step.id === "text.insert" || step.id === "edit.paste") {
          if (this.kind === "docx" && step.id === "text.insert" && String(p.text).includes("\n")) expect(p.paragraphs).toBe(true);
          this.insert(String(p.text));
        } else if (step.id === "text.newParagraph") { expect(this.kind).toBe("docx"); this.insert("\n"); }
        else throw new Error(`unexpected step ${step.id}`);
      }
      if (before.join("\n") !== this.lines.join("\n")) this.undo.push(before);
      return { patch: this.patch(), ...(clipboard ? { clipboard } : {}) };
    }
    throw new Error(`unexpected ${command}`);
  }
  get text() {
    const flat = this.lines.join("\n"), off = this.lines.slice(0, this.head.line).reduce((n, l) => n + l.length + 1, 0) + this.head.ch;
    return flat.slice(0, off) + "|" + flat.slice(off);
  }
}

let uninstall: () => void, detach: () => void;
let host: FakeHost, queue: InputQueue, sink: HTMLTextAreaElement, applied: number[], pane: HTMLDivElement;

function mount(text: string, kind: OfficeKind) {
  host = new FakeHost(text, kind);
  applied = [];
  queue = new InputQueue(p => applied.push(p.rev));
  const root = document.createElement("div");
  pane = root;
  sink = document.createElement("textarea");
  sink.className = "kdx-input";
  root.append(sink);
  document.body.append(root);
  const editor = {
    state: { doc: 1 },
    client: { run: (c: string, a: unknown) => host.run(c, a as Record<string, unknown>) },
    sendInput: <R,>(el: Element, op: Op<R>) => (el === sink ? (queue.push(op), true) : false),
  };
  detach = attachOfficeVim(editor, kind, root);
  sink.focus();
  sink.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
}
function press(keys: string) {
  for (const key of keys.match(/<[^>]+>|./gu) ?? []) {
    const event = new KeyboardEvent("keydown", { key: key === "<Esc>" ? "Escape" : key, shiftKey: key.length === 1 && key !== key.toLowerCase(), bubbles: true, cancelable: true });
    sink.dispatchEvent(event);
    // What the sink does with a key Vim left to it: its text goes through the same queue.
    if (!event.defaultPrevented && [...event.key].length === 1)
      queue.push({ kind: "text", send: () => host.run("input.text", { doc: 1, text: event.key }) as Promise<{ patch: Patch }>, patchOf: r => r.patch });
  }
}

beforeEach(() => {
  setVimRegister(null);
  uninstall = installVimEditing(window, { enabled: () => true, keymap: () => ({}), platform: "mac", registry: new CommandRegistry() });
});
afterEach(() => { detach?.(); uninstall?.(); resetVimSurfaces(); document.body.replaceChildren(); });

describe("office Vim adapter", () => {
  for (const kind of ["docx", "pptx"] as const) {
    it(`${kind}: a command reads, then edits, before the text typed after it reaches the host`, async () => {
      mount("one two three", kind);
      let open!: () => void;
      host.gate = new Promise(r => (open = r));
      press("cw");
      expect(vimStatus()?.mode).toBe("insert");
      press("X");
      await settle();
      // Only the Vim command's first request is out; the typed X waits behind it.
      expect(host.calls).toEqual(["vim.text"]);
      open();
      await settle();
      expect(host.calls).toEqual(["vim.text", "vim.edit", "input.text"]);
      expect(host.text).toBe("X| two three");
      expect(applied).toEqual([1, 2]);
    });

    it(`${kind}: lines, paste, open line and undo go through the engine's commands`, async () => {
      mount("alpha\nbeta", kind);
      press("yyjp");
      await settle();
      expect(host.lines).toEqual(["alpha", "beta", "alpha"]);
      press("Onew");
      press("<Esc>");
      await settle();
      expect(host.lines).toEqual(["alpha", "beta", "new", "alpha"]);
      press("dd");
      await settle();
      expect(host.lines).toEqual(["alpha", "beta", "alpha"]);
      expect(host.calls.filter(c => c === "vim.edit").length).toBeGreaterThanOrEqual(3);
      press("u");
      await settle();
      expect(host.calls.at(-1)).toBe("cmd.run:edit.undo");
      expect(host.lines).toEqual(["alpha", "beta", "new", "alpha"]);
    });
  }

  it("keeps a cut's formatting for the next paste in a document", async () => {
    mount("bold plain", "docx");
    press("dw$p");
    await settle();
    expect(host.lines).toEqual(["plainbold "]);
    expect(host.steps).toContainEqual({ id: "edit.paste", params: { html: "<b>bold </b>", text: "bold " } });
  });

  it("tells the host a change enters insert mode, so its typing joins the change's undo step", async () => {
    mount("one two", "docx");
    press("cw");
    await settle();
    const edits = () => host.args.filter((_, i) => host.calls[i] === "vim.edit");
    expect(edits().at(-1)?.insert).toBe(true);
    press("X");
    press("<Esc>");
    press("dw");
    await settle();
    expect(edits().at(-1)?.insert).toBeUndefined();
  });

  it("moves j and k by the drawn lines the host reads off its layout, keeping the column", async () => {
    mount("a long paragraph that wraps over drawn lines\nend", "docx");
    host.display = { down: [0, 13], up: [0, 0], goal: 42 };
    press("j");
    await settle();
    const texts = () => host.args.filter((_, i) => host.calls[i] === "vim.text");
    expect(texts().at(-1)).toMatchObject({ display: 1, goal: null });
    expect(host.head).toEqual({ line: 0, ch: 13 });
    host.display = { down: [1, 2], up: [0, 0], goal: 42 };
    press("2j");
    await settle();
    expect(texts().at(-1)).toMatchObject({ display: 2, goal: 42 });
    expect(host.head).toEqual({ line: 1, ch: 2 });
    // `gk` goes by paragraph and asks for no drawn lines.
    press("gk");
    await settle();
    expect(texts().at(-1)?.display).toBeUndefined();
    expect(host.head.line).toBe(0);
  });

  it("puts the mode on the pane for the block caret, and takes it away with Vim", async () => {
    mount("abc", "pptx");
    expect(pane.dataset.vimMode).toBe("normal");
    press("i");
    expect(pane.dataset.vimMode).toBe("insert");
    press("<Esc>");
    expect(pane.dataset.vimMode).toBe("normal");
    detach();
    expect(pane.dataset.vimMode).toBeUndefined();
  });

  it("never touches a composition", async () => {
    mount("abc", "docx");
    const event = new KeyboardEvent("keydown", { key: "Process", isComposing: true, bubbles: true, cancelable: true });
    sink.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    await settle();
    expect(host.calls).toEqual([]);
  });
});

describe("radiusFor", () => {
  it("reads the whole story for a jump to its ends or a line number, and as much as a count asks", () => {
    expect(radiusFor({ type: "move", motion: { kind: "docEnd" } })).toBe(MAX_RADIUS);
    expect(radiusFor({ type: "move", motion: { kind: "docStart" }, count: 12000 })).toBe(MAX_RADIUS);
    expect(radiusFor({ type: "operate", op: "delete", motion: { kind: "docEnd" } })).toBe(MAX_RADIUS);
    expect(radiusFor({ type: "move", motion: { kind: "down" }, count: 9000 })).toBe(9200);
    expect(radiusFor({ type: "move", motion: { kind: "wordStart" } })).toBe(201);
    expect(MAX_RADIUS).toBeGreaterThan(5000);
  });
});

describe("officeSteps", () => {
  const effect = (ops: Parameters<typeof officeSteps>[0]["ops"]) => ({ ops, select: null, mode: "normal" as const });
  it("cuts whole lines with their paragraph break (the last line: the one before it)", () => {
    expect(officeSteps(effect([{ op: "deleteLines", first: 0, last: 0 }]), "docx", ["a", "b"])).toEqual([{ select: { anchor: [0, 0], head: [1, 0] } }, { id: "edit.cut" }]);
    expect(officeSteps(effect([{ op: "deleteLines", first: 1, last: 1 }]), "docx", ["a", "b"])).toEqual([{ select: { anchor: [0, 1], head: [1, 1] } }, { id: "edit.cut" }]);
  });
  it("opens a line with the engine's own new paragraph", () => {
    expect(officeSteps(effect([{ op: "openLine", line: 0, above: false }]), "docx", ["ab"])).toEqual([{ select: { anchor: [0, 2], head: [0, 2] } }, { id: "text.newParagraph" }]);
    expect(officeSteps(effect([{ op: "openLine", line: 0, above: false }]), "pptx", ["ab"])).toEqual([{ select: { anchor: [0, 2], head: [0, 2] } }, { id: "text.insert", params: { text: "\n" } }]);
  });
  it("pastes a document's copy with its HTML, and text where there is none", () => {
    const register = { text: "x", linewise: false, native: { kind: "office", value: "<b>x</b>" } };
    expect(officeSteps(effect([{ op: "paste", at: { line: 0, ch: 1 }, register }]), "pptx", ["ab"])[1]).toEqual({ id: "edit.paste", params: { html: "<b>x</b>", text: "x" } });
    expect(officeSteps(effect([{ op: "paste", at: { line: 0, ch: 1 }, register: { text: "x", linewise: false } }]), "pptx", ["ab"])[1]).toEqual({ id: "text.insert", params: { text: "x" } });
  });
});
