// Vim in a note: the note's textblocks (a code block's lines each) are the core's lines, and a
// command's ops are one ProseMirror transaction, a history event of its own; a change that
// enters insert mode (`cw`, `o`, `S`) and what is typed until Escape are one event, as in Vim.
// `j`/`k` go by drawn line (display-lines.ts). Marks stay with
// the text: deletions remove only the range, typed and pasted text takes the marks around it,
// and a paste of yanked note text is that text's slice. Insert mode is the editor's own, input
// methods included. In normal mode a block cursor sits on the character (a decoration).
import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { Fragment, Slice, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Pos, Register, VimBuffer, VimCommand, VimEffect, VimMode, VimOp } from "./core";
import { displayLineTarget } from "./display-lines";
import { registerVimSurface, vimEnabled } from "./controller";
import { VimSession, type VimTarget } from "./session";

/** One of the core's lines: its text and the document position of each column (and its end). */
export interface NoteLine {
  text: string;
  map: number[];
  /** The textblock it is in: before and after it. */
  block: { from: number; to: number; node: PMNode };
  /** It starts or ends its textblock (only a code block has lines that do neither). */
  first: boolean;
  last: boolean;
}

const OBJECT = "￼";
export function noteLines(doc: PMNode): NoteLine[] {
  const out: NoteLine[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const code = !!node.type.spec.code;
    const block = { from: pos, to: pos + node.nodeSize, node };
    let text = "", map: number[] = [], first = true;
    const flush = (end: number, last: boolean) => { map.push(end); out.push({ text, map, block, first, last }); text = ""; map = []; first = false; };
    node.forEach((child, offset) => {
      const at = pos + 1 + offset;
      if (child.isText) {
        const t = child.text ?? "";
        for (let i = 0; i < t.length; i++) {
          if (code && t[i] === "\n") { flush(at + i, false); continue; }
          text += t[i]; map.push(at + i);
        }
      } else { text += OBJECT; map.push(at); }
    });
    flush(pos + node.nodeSize - 1, true);
    return false;
  });
  return out;
}

export function toDocPos(lines: readonly NoteLine[], p: Pos): number {
  const line = lines[Math.max(0, Math.min(lines.length - 1, p.line))];
  return line.map[Math.max(0, Math.min(line.text.length, p.ch))];
}
export function fromDocPos(lines: readonly NoteLine[], pos: number): Pos {
  let best = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].map;
    if (m[0] > pos) break;
    best = i;
    if (pos <= m[m.length - 1]) {
      let ch = 0;
      while (ch + 1 < m.length && m[ch + 1] <= pos) ch++;
      return { line: i, ch };
    }
  }
  return { line: best, ch: lines[best]?.text.length ?? 0 };
}

const paragraph = (schema: Schema, text: string) => schema.nodes.paragraph.create(null, text ? schema.text(text) : null);

/** Types `text` at `pos` ("\n" splits the block; in a code block it is a line break). */
function insertPlain(tr: Transaction, pos: number, text: string): number {
  let p = pos;
  text.split("\n").forEach((part, i) => {
    if (i > 0) {
      if (tr.doc.resolve(p).parent.type.spec.code) { tr.insertText("\n", p); p += 1; }
      else { tr.split(p); p += 2; }
    }
    if (part) { tr.insertText(part, p); p += part.length; }
  });
  return p;
}

/** Whole lines `first`..`last`: whole textblocks (`blocks`), or a code block's lines with a
 *  line break. */
function linesRange(lines: readonly NoteLine[], first: number, last: number): { from: number; to: number; blocks: boolean } {
  const a = lines[first], b = lines[last];
  if (a.first && b.last) return { from: a.block.from, to: b.block.to, blocks: true };
  if (!b.last) return { from: a.map[0], to: lines[last + 1].map[0], blocks: false };
  return { from: lines[first - 1].map[lines[first - 1].map.length - 1], to: b.map[b.map.length - 1], blocks: false };
}

const native = (register: Register | undefined, slice: Slice) => { if (register) register.native = { kind: "prosemirror", value: slice }; };
const sliceOf = (register: Register) => (register.native?.kind === "prosemirror" ? (register.native.value as Slice) : null);

function apply(tr: Transaction, op: VimOp) {
  const lines = noteLines(tr.doc);
  if (!lines.length) return;
  const at = (p: Pos) => toDocPos(lines, p);
  const schema = tr.doc.type.schema;
  switch (op.op) {
    case "delete": case "yank": {
      const from = at(op.from), to = at(op.to);
      native(op.register, tr.doc.slice(from, to));
      if (op.op === "delete") tr.delete(from, to);
      return;
    }
    case "deleteLines": case "yankLines": {
      const r = linesRange(lines, op.first, op.last);
      if (r.blocks) native(op.register, tr.doc.slice(r.from, r.to));
      if (op.op === "yankLines") return;
      const all = r.blocks && op.first === 0 && op.last === lines.length - 1;
      if (all) tr.replaceWith(0, tr.doc.content.size, paragraph(schema, ""));
      else if (r.blocks) tr.deleteRange(r.from, r.to);
      else tr.delete(r.from, r.to);
      return;
    }
    case "insertText": insertPlain(tr, at(op.at), op.text); return;
    case "paste": {
      const slice = sliceOf(op.register);
      const pos = at(op.at);
      // The yanked note text itself (marks and all), else the text.
      if (slice) tr.replace(pos, pos, slice);
      else insertPlain(tr, pos, op.register.text);
      return;
    }
    case "pasteLines": case "openLine": {
      const line = lines[op.line];
      const text = op.op === "pasteLines" ? op.register.text.replace(/\n$/, "") : "";
      const whole = op.above ? line.first : line.last;
      if (!whole) {
        // Inside a code block: a line break and the text.
        if (op.above) insertPlain(tr, line.map[0], text + "\n");
        else insertPlain(tr, line.map[line.map.length - 1], "\n" + text);
        return;
      }
      const pos = op.above ? line.block.from : line.block.to;
      const slice = op.op === "pasteLines" ? sliceOf(op.register) : null;
      if (slice && slice.openStart === 0 && slice.openEnd === 0) tr.replace(pos, pos, slice);
      else tr.insert(pos, Fragment.from(text.split("\n").map(t => paragraph(schema, t))));
      return;
    }
  }
}

export const noteVimKey = new PluginKey<{ mode: VimMode | null }>("keyVim");
/** The insert after a change: its typing joins the change's history event (prosemirror-history
 *  never starts a new event between transactions of one "composition"). A caret moved by other
 *  means (arrows, a click) ends it, as it ends Vim's undo step. */
export interface ChangeInsert { id: string | null }
let changeInserts = 0;
/** Draws the normal-mode block cursor (nothing while Vim is off) and joins a change's insert. */
export function noteVimPlugin(join: ChangeInsert = { id: null }) {
  return new Plugin<{ mode: VimMode | null }>({
    key: noteVimKey,
    filterTransaction: tr => {
      if (!join.id || tr.getMeta(noteVimKey) || tr.getMeta("addToHistory") === false) return true;
      if (tr.docChanged) tr.setMeta("composition", join.id);
      else if (tr.selectionSet) join.id = null;
      return true;
    },
    state: {
      init: () => ({ mode: null }),
      apply: (tr, value) => { const m = tr.getMeta(noteVimKey); return m ? { mode: m.mode } : value; },
    },
    props: {
      attributes: (state): Record<string, string> => { const mode = noteVimKey.getState(state)?.mode; return mode ? { "data-vim-mode": mode } : {}; },
      decorations: state => {
        const mode = noteVimKey.getState(state)?.mode;
        const sel = state.selection;
        if (mode !== "normal" || !sel.empty || !sel.$head.parent.inlineContent) return null;
        const pos = sel.head;
        const next = pos < sel.$head.end() ? state.doc.textBetween(pos, pos + 1, "", OBJECT) : "";
        if (next && next !== "\n") return DecorationSet.create(state.doc, [Decoration.inline(pos, pos + 1, { class: "ne-vim-cursor" })]);
        const dot = document.createElement("span");
        dot.className = "ne-vim-cursor ne-vim-cursor-empty";
        return DecorationSet.create(state.doc, [Decoration.widget(pos, dot, { side: 1, key: "vim-cursor" })]);
      },
    },
  });
}

/** Vim for one note editor; returns how to take it away. */
export function attachNoteVim(editor: Editor): () => void {
  const join: ChangeInsert = { id: null };
  const plugin = noteVimPlugin(join);
  editor.registerPlugin(plugin);
  /** The column `j`/`k` keep across drawn lines of different lengths (Vim's curswant). */
  let goal: number | undefined;
  const target: VimTarget = {
    run(job, command: VimCommand) {
      if (editor.isDestroyed) return;
      const state = editor.state;
      const lines = noteLines(state.doc);
      if (!lines.length) return;
      const vertical = command.type === "move" && (command.motion.kind === "up" || command.motion.kind === "down");
      if (!vertical) goal = undefined;
      const view = editor.view;
      const coords = (line: number, ch: number) => {
        try { const r = view.coordsAtPos(toDocPos(lines, { line, ch })); return { top: r.top, bottom: r.bottom, left: r.left }; } catch { return null; }
      };
      const buffer: VimBuffer = {
        lines: lines.map(l => l.text), anchor: fromDocPos(lines, state.selection.anchor), head: fromDocPos(lines, state.selection.head),
        displayLine: (from, down, count) => {
          const t = displayLineTarget(lines.map(l => l.text.length), coords, from, down, count, goal);
          if (t) goal = t.goal;
          return t?.to;
        },
      };
      const effect: VimEffect | null = job(buffer);
      if (!effect) return;
      run(effect);
    },
  };
  const run = (effect: VimEffect) => {
    const history = effect.ops.find(op => op.op === "undo" || op.op === "redo");
    if (history && (history.op === "undo" || history.op === "redo")) {
      for (let n = 0; n < history.count; n++) if (!(history.op === "undo" ? editor.commands.undo() : editor.commands.redo())) break;
      return;
    }
    const tr = editor.state.tr;
    for (const op of effect.ops) apply(tr, op);
    if (effect.select) {
      const lines = noteLines(tr.doc);
      if (lines.length) tr.setSelection(TextSelection.create(tr.doc, toDocPos(lines, effect.select.anchor), toDocPos(lines, effect.select.head)));
    }
    if (!tr.docChanged && !tr.selectionSet) { join.id = null; return; }
    // Its own undo step, never joined with typing before it; a change that enters insert mode
    // takes what is typed next into the same step.
    closeHistory(tr);
    join.id = tr.docChanged && effect.mode === "insert" ? `key-vim-${++changeInserts}` : null;
    if (join.id) tr.setMeta("composition", join.id);
    tr.setMeta(noteVimKey, { mode: session.mode });
    editor.view.dispatch(tr.scrollIntoView());
  };
  const session = new VimSession(target);
  const showMode = () => {
    if (session.mode !== "insert") join.id = null;
    if (editor.isDestroyed) return;
    const mode = vimEnabled() && editor.isEditable ? session.mode : null;
    if (noteVimKey.getState(editor.state)?.mode === mode) return;
    editor.view.dispatch(closeHistory(editor.state.tr.setMeta(noteVimKey, { mode }).setMeta("addToHistory", false)));
  };
  const offSession = session.subscribe(showMode);
  const root = editor.view.dom;
  const offSurface = registerVimSurface({
    kind: "note",
    session,
    owns: el => root.contains(el),
    active: () => !editor.isDestroyed && editor.isEditable,
    escapeTaken: () => !!document.querySelector(".ne-menu"),
    focused: () => showMode(),
  });
  return () => {
    offSurface(); offSession();
    if (!editor.isDestroyed) editor.unregisterPlugin(noteVimKey);
  };
}
