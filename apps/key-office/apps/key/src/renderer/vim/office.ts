// Vim in a document or deck: each command is one barrier op on the view's ordered input queue
// (the same queue its keys and typing go through), so it reads the text after every key typed
// before it and what is typed after it waits for it. The op reads the lines around the caret
// (`vim.text`), lets the core decide, and sends the edit as the host's steps (`vim.edit`): one
// undo step, run by the engine's own commands (cut, copy, paste, insert, new paragraph). A
// change that enters insert mode tells the host (`insert`), which joins what is typed until the
// insert ends to its undo step. `j`/`k` go by drawn line: the host reads them off its layout
// (`display`). In normal mode the caret is a block (`data-vim-mode` on the pane, vim.css).
import { applyOp, type Pos, type Register, type VimBuffer, type VimCommand, type VimEffect, type VimOp } from "./core";
import type { Op } from "@key/office-kit/canvas/input-queue";
import type { Patch } from "@key/office-kit/engine/protocol";
import { registerVimSurface, vimEnabled } from "./controller";
import { VimSession } from "./session";

export type OfficeKind = "docx" | "pptx";
/** What the adapter needs of the editor (an office-kit EditorController). */
export interface OfficeVimEditor {
  readonly state: { doc: number };
  readonly client: { run(command: string, args: unknown): Promise<unknown> };
  sendInput<R>(el: Element, op: Op<R>): boolean;
}
export type OfficeStep = { select: { anchor: [number, number]; head: [number, number] } } | { id: string; params?: Record<string, unknown> };
interface VimText {
  lines: string[]; anchor: [number, number]; head: [number, number]; base: unknown; atStart: boolean; atEnd: boolean;
  /** `j`/`k` by drawn line (asked with `display`): where they go, and the column they keep. */
  display?: { down: [number, number] | null; up: [number, number] | null; goal: number | null } | null;
}

const at = (p: Pos): [number, number] => [p.line, p.ch];
const select = (anchor: Pos, head: Pos = anchor): OfficeStep => ({ select: { anchor: at(anchor), head: at(head) } });
const html = (register: Register) => (register.native?.kind === "office" ? (register.native.value as string) : undefined);

/** Whole lines `first`..`last` as a range of text (with one paragraph break). */
function linesRange(lines: readonly string[], first: number, last: number): [Pos, Pos] {
  if (last < lines.length - 1) return [{ line: first, ch: 0 }, { line: last + 1, ch: 0 }];
  if (first > 0) return [{ line: first - 1, ch: lines[first - 1].length }, { line: last, ch: lines[last].length }];
  return [{ line: 0, ch: 0 }, { line: last, ch: lines[last].length }];
}

/** The host's most paragraphs either side (its `MAX_RADIUS`): in practice the whole story. */
export const MAX_RADIUS = 1_000_000;
/** How many paragraphs either side of the caret a command reads: a few hundred, the whole
 *  story for a jump to its start or end (`gg`, `G`, `5G`: line numbers count from the story's
 *  start), and as many as a count asks for. */
export function radiusFor(command: VimCommand): number {
  const motion = command.type === "move" || command.type === "operate" ? command.motion : undefined;
  if (motion?.kind === "docStart" || motion?.kind === "docEnd") return MAX_RADIUS;
  const count = "count" in command ? command.count ?? 1 : 1;
  return Math.min(MAX_RADIUS, 200 + count);
}
/** `j`/`k` (not `gj`/`gk`): the host says where they go by drawn line, `count` lines. */
export const displayCount = (command: VimCommand): number | undefined =>
  command.type === "move" && (command.motion.kind === "up" || command.motion.kind === "down") ? command.count ?? 1 : undefined;

/** The host steps for a core effect. */
export function officeSteps(effect: VimEffect, kind: OfficeKind, start: readonly string[]): OfficeStep[] {
  const steps: OfficeStep[] = [];
  const insert = (text: string): OfficeStep =>
    kind === "docx" && text.includes("\n") ? { id: "text.insert", params: { text, paragraphs: true } } : { id: "text.insert", params: { text } };
  const newParagraph: OfficeStep = kind === "docx" ? { id: "text.newParagraph" } : { id: "text.insert", params: { text: "\n" } };
  let lines = [...start];
  for (const op of effect.ops) {
    switch (op.op) {
      case "delete": steps.push(select(op.from, op.to), { id: "edit.cut" }); break;
      case "yank": steps.push(select(op.from, op.to), { id: "edit.copy" }); break;
      case "deleteLines": case "yankLines": {
        const [from, to] = linesRange(lines, op.first, op.last);
        steps.push(select(from, to), { id: op.op === "yankLines" ? "edit.copy" : "edit.cut" });
        break;
      }
      case "insertText": if (op.text) steps.push(select(op.at), insert(op.text)); break;
      case "paste": {
        const h = html(op.register);
        steps.push(select(op.at), h && !op.register.linewise ? { id: "edit.paste", params: { html: h, text: op.register.text } } : insert(op.register.text));
        break;
      }
      case "pasteLines": {
        const text = op.register.text.replace(/\n$/, "");
        steps.push(op.above ? select({ line: op.line, ch: 0 }) : select({ line: op.line, ch: lines[op.line].length }), insert(op.above ? text + "\n" : "\n" + text));
        break;
      }
      case "openLine":
        steps.push(op.above ? select({ line: op.line, ch: 0 }) : select({ line: op.line, ch: lines[op.line].length }), newParagraph);
        break;
      case "undo": case "redo": break;
    }
    lines = applyOp(lines, op);
  }
  if (effect.select) steps.push(select(effect.select.anchor, effect.select.head));
  return steps;
}

/** Vim for one office editor's input element(s) under `root`; returns how to take it away. */
export function attachOfficeVim(editor: OfficeVimEditor, kind: OfficeKind, root: HTMLElement, onError?: (message: string) => void): () => void {
  let input: Element | null = null;
  const doc = () => editor.state.doc;
  /** The column `j`/`k` keep across drawn lines (Vim's curswant), from the host. */
  let goal: number | null = null;
  const session = new VimSession({
    run(job, command) {
      if (!input) return;
      const display = displayCount(command);
      if (display === undefined) goal = null;
      const sent = editor.sendInput(input, {
        kind: "command",
        barrier: true,
        send: async () => {
          const text = (await editor.client.run("vim.text", { doc: doc(), radius: radiusFor(command), ...(display ? { display, goal } : {}) })) as VimText | null;
          if (!text) return null;
          const shown = text.display;
          const buffer: VimBuffer = {
            lines: text.lines, anchor: { line: text.anchor[0], ch: text.anchor[1] }, head: { line: text.head[0], ch: text.head[1] },
            displayLine: shown ? (from, down) => {
              const to = down ? shown.down : shown.up;
              return to && from.line === text.head[0] ? { line: to[0], ch: to[1] } : undefined;
            } : undefined,
          };
          if (shown) goal = shown.goal;
          const effect = job(buffer);
          if (!effect) return null;
          const history = effect.ops.find((op): op is Extract<VimOp, { op: "undo" | "redo" }> => op.op === "undo" || op.op === "redo");
          if (history) {
            // Each undo its own request, each answer's patch applied in turn.
            const patches: unknown[] = [];
            for (let n = 0; n < history.count; n++) {
              const r = (await editor.client.run("cmd.run", { doc: doc(), id: history.op === "undo" ? "edit.undo" : "edit.redo" })) as { patch?: unknown };
              if (r?.patch) patches.push(r.patch);
            }
            return { patches };
          }
          const steps = officeSteps(effect, kind, text.lines);
          if (!steps.length) return null;
          const insert = effect.mode === "insert" && effect.ops.some(op => op.op !== "yank" && op.op !== "yankLines");
          const r = (await editor.client.run("vim.edit", { doc: doc(), base: text.base, steps, ...(insert ? { insert } : {}), ...(display && goal !== null ? { goal } : {}) })) as { patch?: unknown; clipboard?: { html?: string } };
          // What was cut or copied keeps its formatting for a paste in a document.
          const cut = effect.ops.find(op => "register" in op && op.register && (op.op === "delete" || op.op === "deleteLines" || op.op === "yank" || op.op === "yankLines"));
          if (cut && "register" in cut && cut.register && r?.clipboard?.html) cut.register.native = { kind: "office", value: r.clipboard.html };
          return r;
        },
        patchOf: (r: unknown) => {
          const v = r as { patch?: Patch; patches?: Patch[] } | null;
          return v?.patches ?? v?.patch;
        },
        failed: (e: unknown) => onError?.(e instanceof Error ? e.message : String(e)),
      });
      if (!sent) input = null;
    },
  });
  // The pane says the mode, for the block caret (vim.css); nothing while Vim is off.
  const showMode = () => {
    const mode = vimEnabled() && root.isConnected ? session.mode : null;
    if (mode) root.dataset.vimMode = mode; else delete root.dataset.vimMode;
  };
  const offMode = session.subscribe(showMode);
  const offSurface = registerVimSurface({
    kind,
    session,
    owns: el => el.matches("textarea.kdx-input") && root.contains(el),
    active: () => root.isConnected,
    focused: el => { input = el; showMode(); },
  });
  return () => { offSurface(); offMode(); delete root.dataset.vimMode; };
}
