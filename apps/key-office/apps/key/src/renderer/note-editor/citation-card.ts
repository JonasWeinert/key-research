// The card over a citation in a note, as in documents and decks: the host's card for its works
// (Key: the readers' citation card, office/work-card.tsx) shows while the pointer rests on the
// citation and stays while it is over the card; a click selects the citation whole and pins the
// card (a press outside or Escape dismisses it); Enter, ⌃⌘C or a double click edit it in the finder.
import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { citationAt } from "./citations";
import { citationIdAt, noteCitationsApi } from "./citations-api";
import { getRuntime } from "./runtime";
import type { WorkCardHandle } from "./types";

const SHOW_DELAY = 350;
const HIDE_DELAY = 220;

interface Hover {
  handle: WorkCardHandle | null;
  id: string | null;
  over: boolean;
  pinned: boolean;
  show?: ReturnType<typeof setTimeout>;
  hide?: ReturnType<typeof setTimeout>;
}
const hovers = new WeakMap<Editor, Hover>();
const hoverOf = (editor: Editor) => {
  let h = hovers.get(editor);
  if (!h) hovers.set(editor, (h = { handle: null, id: null, over: false, pinned: false }));
  return h;
};

const citationAnchor = (target: EventTarget | null) => (target as HTMLElement | null)?.closest?.("a[href^='key://source/']") as HTMLAnchorElement | null;

/** The citation an anchor in the note is: its id and range, if it is one. */
function citationOf(editor: Editor, view: EditorView, anchor: HTMLElement) {
  let pos: number;
  try {
    pos = view.posAtDOM(anchor, 0);
  } catch {
    return null;
  }
  const link = citationAt(view.state.doc, pos);
  const id = link ? citationIdAt(editor, link.from) : null;
  return link && id ? { link, id } : null;
}

export function closeCitationCard(editor: Editor, alsoPinned = false) {
  const h = hoverOf(editor);
  clearTimeout(h.show);
  clearTimeout(h.hide);
  if (h.pinned && !alsoPinned) return;
  const handle = h.handle;
  h.handle = null;
  h.id = null;
  h.over = false;
  h.pinned = false;
  handle?.close();
}

/** The pointer rests on an anchor: the citation's card, once it has rested a moment. */
export function citationPointerOver(editor: Editor, view: EditorView, event: MouseEvent): boolean {
  const runtime = getRuntime(editor);
  const anchor = citationAnchor(event.target);
  if (!runtime?.showWork || !anchor) return false;
  const h = hoverOf(editor);
  const found = citationOf(editor, view, anchor);
  if (!found || h.pinned) return false;
  clearTimeout(h.hide);
  if (h.id === found.id && h.handle) return false;
  clearTimeout(h.show);
  h.show = setTimeout(() => {
    if (editor.isDestroyed || !anchor.isConnected) return;
    closeCitationCard(editor);
    h.id = found.id;
    const handle = runtime.showWork?.({
      citations: noteCitationsApi(editor),
      anchor: anchor.getBoundingClientRect(),
      citationId: found.id,
      mode: "hover",
      onPointer: (over) => {
        h.over = over;
        if (!over) citationPointerOut(editor);
      },
      onClose: () => {
        if (h.handle === handle) Object.assign(h, { handle: null, id: null, over: false, pinned: false });
      },
    });
    h.handle = handle ?? null;
  }, SHOW_DELAY);
  return false;
}

/** The pointer left the citation (or the card): the hover card goes unless it is back on either. */
export function citationPointerOut(editor: Editor): void {
  const h = hoverOf(editor);
  clearTimeout(h.show);
  if (h.pinned) return;
  clearTimeout(h.hide);
  h.hide = setTimeout(() => {
    if (!h.over) closeCitationCard(editor);
  }, HIDE_DELAY);
}

/** A click on a citation: selected whole, with its card pinned over it. False when the host has
 *  no card (the finder edits it then, as before). */
export function citationClicked(editor: Editor, view: EditorView, anchor: HTMLElement): boolean {
  const runtime = getRuntime(editor);
  if (!runtime?.showWork) return false;
  const found = citationOf(editor, view, anchor);
  if (!found) return false;
  closeCitationCard(editor, true);
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, found.link.from, found.link.to)));
  view.focus();
  const h = hoverOf(editor);
  h.id = found.id;
  h.pinned = true;
  const handle = runtime.showWork({
    citations: noteCitationsApi(editor),
    anchor: anchor.getBoundingClientRect(),
    citationId: found.id,
    mode: "pinned",
    onClose: () => {
      if (h.handle === handle) Object.assign(h, { handle: null, id: null, over: false, pinned: false });
    },
  });
  h.handle = handle ?? null;
  return true;
}
