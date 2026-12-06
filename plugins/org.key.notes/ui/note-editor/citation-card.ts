// The card over a citation in a note, as in documents and decks: the host's card for its works
// (Key: the readers' citation card, office/work-card.tsx) shows while the pointer rests on the
// citation and stays while it is over the card; a click selects the citation whole and pins the
// card (a press outside or Escape dismisses it); Enter, ⌃⌘C or a double click edit it in the finder.
import { Extension, type Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { citationAt } from "./citations";
import { citationIdAt, noteCitationsApi } from "./citations-api";
import { getRuntime } from "./runtime";
import { toast } from "../../../../apps/key-office/apps/key/src/renderer/item-actions";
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

const citationAnchor = (target: EventTarget | null) => (target as HTMLElement | null)?.closest?.("a[href]") as HTMLAnchorElement | null;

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

/** V8: ⌘-click on a citation. One work opens at the cited place; several pin the card, which
 *  lists each with its Open buttons. False when it isn't a citation the note knows. */
export function openCitedWork(editor: Editor, view: EditorView, anchor: HTMLElement): boolean {
  const found = citationOf(editor, view, anchor);
  if (!found) return false;
  const api = noteCitationsApi(editor);
  const works = api.snapshot().citations.find((c) => c.id === found.id)?.works ?? [];
  if (works.length > 1) return citationClicked(editor, view, anchor);
  if (!works[0]) return false;
  api.openWork(works[0], { citationId: found.id });
  return true;
}

/** The shell's menu commands for the focused editor's citation (office-kit's CITATION_COMMAND). */
const CITATION_COMMAND = "key:citation-command";

/** The anchor element a citation at `pos` is drawn as. */
function anchorAt(view: EditorView, pos: number): HTMLElement | null {
  try {
    const { node } = view.domAtPos(pos + 1);
    return (node instanceof HTMLElement ? node : node.parentElement)?.closest?.("a[href]") ?? null;
  } catch {
    return null;
  }
}

/** V8: Edit Citation (the finder) and Open Cited Work (at the cited place) from the menu bar,
 *  for the citation at the cursor when this editor has the keyboard. */
export const CitationCommands = Extension.create({
  name: "citationCommands",
  onCreate() {
    const editor = this.editor as Editor;
    const listener = (e: Event) => {
      const detail = (e as CustomEvent<{ action: "edit" | "open"; handled?: boolean }>).detail;
      if (!detail || detail.handled || editor.isDestroyed || !editor.view.hasFocus()) return;
      detail.handled = true;
      const view = editor.view;
      const link = citationAt(view.state.doc, view.state.selection.from);
      if (!link) return toast("Put the cursor in a citation first.");
      if (detail.action === "edit") return void getRuntime(editor)?.pickCitation({ from: link.from, to: link.to });
      const anchor = anchorAt(view, link.from);
      if (!anchor || !openCitedWork(editor, view, anchor)) toast("This citation’s work isn’t in your library.");
    };
    window.addEventListener(CITATION_COMMAND, listener);
    (this.storage as { stop?: () => void }).stop = () => window.removeEventListener(CITATION_COMMAND, listener);
  },
  onDestroy() {
    (this.storage as { stop?: () => void }).stop?.();
  },
});
