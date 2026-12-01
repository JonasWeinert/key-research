// A citation is one unit in a note, as in documents and decks (docs/office/host-protocol.md):
// typed text never lands inside it (it goes after it), a selection within it types, pastes,
// takes Enter or Tab after it, one reaching into it from outside takes it in whole, the arrow
// keys step over it (Shift extends over it whole), and Backspace/Delete next to it or with part
// of it selected select it whole, the next press removing it. Text put inside a citation's link
// would make two citations of the same works, or be overwritten at the next render.
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { noteCitations, type CitationLink } from "./citations";

export const citationUnitKey = new PluginKey("noteCitationUnit");

type Range = { from: number; to: number };
const inside = (c: Range, pos: number) => c.from < pos && pos < c.to;

/** Where text typed or pasted over `range` goes: after a citation it is within, or over the
 *  citations it reaches into, whole. Unchanged when it touches no citation's inside. */
export function unitRange(citations: Range[], range: Range): Range {
  const { from, to } = range;
  const within = citations.find((c) => c.from <= from && to <= c.to && (inside(c, from) || inside(c, to)));
  if (within) return { from: within.to, to: within.to };
  let out = { from, to };
  for (const c of citations) {
    if (inside(c, from)) out = { ...out, from: c.from };
    if (inside(c, to)) out = { ...out, to: c.to };
  }
  return out;
}

/** The citation a caret at `pos` would edit into with Backspace (`before`) or Delete (`after`). */
export function citationNext(citations: Range[], pos: number, side: "before" | "after"): Range | undefined {
  return citations.find((c) => inside(c, pos) || (side === "before" ? c.to === pos : c.from === pos));
}

/** A selection reaching part of a citation: grown over it whole. */
export function wholeSelection(citations: Range[], range: Range): Range {
  let { from, to } = range;
  for (const c of citations) {
    if (inside(c, from)) from = c.from;
    if (inside(c, to)) to = c.to;
    if (from > c.from && to < c.to) ({ from, to } = c);
  }
  return { from, to };
}

const linkFree = (tr: Transaction, from: number, to: number) => {
  const link = tr.doc.type.schema.marks.link;
  if (link && to > from) tr.removeMark(from, to, link);
  return tr;
};

/** Text typed at `range`: kept out of citations. True when it was placed here. */
export function typeOutside(state: EditorState, range: Range, text: string, dispatch: (tr: Transaction) => void, citations: CitationLink[] = noteCitations(state.doc)): boolean {
  const at = unitRange(citations, range);
  // At a citation's end the link mark would take the text in (links are inclusive while typing).
  const touches = citations.some((c) => c.to === at.from || c.from === at.to);
  if (at.from === range.from && at.to === range.to && !touches) return false;
  const tr = state.tr.insertText(text, at.from, at.to);
  linkFree(tr, at.from, at.from + text.length);
  tr.setSelection(TextSelection.create(tr.doc, at.from + text.length));
  tr.setStoredMarks((tr.selection.$from.marks() ?? []).filter((m) => m.type.name !== "link"));
  dispatch(tr.scrollIntoView());
  return true;
}

const select = (view: EditorView, from: number, to: number, head?: number) => {
  const sel = head === undefined ? TextSelection.create(view.state.doc, from, to) : TextSelection.create(view.state.doc, head === from ? to : from, head);
  view.dispatch(view.state.tr.setSelection(sel).scrollIntoView());
  return true;
};

function key(view: EditorView, event: KeyboardEvent, onEdit?: (c: Range) => void, onCite?: () => boolean): boolean {
  if (!view.editable || event.isComposing) return false;
  // ⌃⌘C cites (⌃⌘⇧C, the Citations pane, goes on to the host).
  if (event.code === "KeyC" && event.metaKey && event.ctrlKey && !event.altKey) {
    if (event.shiftKey || !onCite?.()) return false;
    event.preventDefault();
    return true;
  }
  const { state } = view;
  const sel = state.selection;
  if (!(sel instanceof TextSelection)) return false;
  const doc: PMNode = state.doc;
  const citations = noteCitations(doc);
  if (!citations.length) return false;
  const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
  const { from, to, empty } = sel;
  switch (event.key) {
    case "Enter":
    case "Tab": {
      if (!plain) return false;
      // Enter on a citation selected whole edits it (as in documents).
      const whole = citations.find((c) => c.from === from && c.to === to);
      if (whole && event.key === "Enter" && !event.shiftKey && onEdit) {
        onEdit(whole);
        return true;
      }
      const at = unitRange(citations, { from, to });
      // Moved after the citation; the editor's own Enter or Tab runs there.
      if (at.from !== from || at.to !== to) select(view, at.from, at.to);
      return false;
    }
    case "Backspace":
    case "Delete": {
      if (!plain) return false;
      if (empty) {
        const c = citationNext(citations, from, event.key === "Backspace" ? "before" : "after");
        return c ? select(view, c.from, c.to) : false;
      }
      const whole = wholeSelection(citations, { from, to });
      return whole.from !== from || whole.to !== to ? select(view, whole.from, whole.to) : false;
    }
    case "ArrowLeft":
    case "ArrowRight": {
      if (!plain) return false;
      const left = event.key === "ArrowLeft";
      const head = sel.head;
      const c = citations.find((x) => inside(x, head) || (left ? x.to === head : x.from === head));
      if (!c) return false;
      const target = left ? c.from : c.to;
      if (event.shiftKey) {
        view.dispatch(state.tr.setSelection(TextSelection.create(doc, sel.anchor, target)).scrollIntoView());
        return true;
      }
      if (!empty) return false;
      return select(view, target, target);
    }
  }
  return false;
}

/** The plugin: one per note editor. */
export function citationUnit(onEdit?: (c: Range) => void, onCite?: () => boolean): Plugin {
  return new Plugin({
    key: citationUnitKey,
    props: {
      handleTextInput: (view, from, to, text) => view.editable && typeOutside(view.state, { from, to }, text, view.dispatch),
      handleKeyDown: (view, event) => key(view, event, onEdit, onCite),
      // A paste within a citation goes after it; one reaching into it replaces it whole.
      handlePaste: (view) => {
        if (!view.editable) return false;
        const { from, to } = view.state.selection;
        const citations = noteCitations(view.state.doc);
        const at = unitRange(citations, { from, to });
        if (at.from !== from || at.to !== to) view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at.from, at.to)));
        return false;
      },
    },
  });
}

// ── The citations the Citations pane marks ───────────────────────────────────
// A work's citations while the pane steps through them (the current one stronger), or the
// citation jumped to: as the office editors' marks over citations.
export const citationMarksKey = new PluginKey<DecorationSet>("noteCitationMarks");
export type MarkRange = Range & { current?: boolean };

export function setCitationMarks(view: EditorView, ranges: MarkRange[]): void {
  if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(citationMarksKey, ranges).setMeta("addToHistory", false));
}

export function citationMarks(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: citationMarksKey,
    state: {
      init: () => DecorationSet.empty,
      apply: (tr, old) => {
        const ranges = tr.getMeta(citationMarksKey) as MarkRange[] | undefined;
        if (!ranges) return old.map(tr.mapping, tr.doc);
        const size = tr.doc.content.size;
        return DecorationSet.create(
          tr.doc,
          ranges.filter((r) => r.to > r.from && r.to <= size).map((r) => Decoration.inline(r.from, r.to, { class: r.current ? "ne-cite-mark is-current" : "ne-cite-mark" })),
        );
      },
    },
    props: { decorations: (state) => citationMarksKey.getState(state) },
  });
}
