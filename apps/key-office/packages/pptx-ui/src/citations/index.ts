// Key-style referencing on slides, as in documents: the office kit's citations (`@` while typing
// or ⌃⌘C opens the host's finder, citation marks, the bubble and the host's card over a cited
// work, the Citations pane, the bibliography, one batch of formatting per deck) on the deck's
// `cite.*` (`PptxCitationTarget`), with the Citations group on Insert. Speaker notes cite too:
// they are a text story the host edits, typed through the same editor, so `@` and ⌃⌘C in the
// notes reach the kit's citations as on a slide and the citation goes in at the notes' caret
// (`cite.insert` and `text.move` act on the text being edited, the notes included).
// `citeInNotes` cites there from elsewhere.
import { controllerFor, registerCitations } from "@key/office-kit/citations";
import type { EditorController } from "@key/office-kit/state/editor";
import { pptxRegistry, type PptxController } from "../state/controller";
import { PptxCitationTarget } from "./pptx-target";

export { PptxCitationTarget, BIBLIOGRAPHY_TITLE } from "./pptx-target";

pptxRegistry.citationTarget = (editor) => new PptxCitationTarget(editor as PptxController);
registerCitations(pptxRegistry, { tab: "Insert", after: "Text" });

// The kit's citation code moves the insertion point by the DOCX names; on slides they are the
// engine's `text.move`.
const move = (to: "left" | "right") => async (editor: EditorController, params?: unknown) => {
  const extend = !!(params as { extend?: boolean } | undefined)?.extend;
  const { patch } = await editor.client.run("cmd.run", { doc: editor.state.doc, id: "text.move", params: { to, extend } });
  editor.apply(patch);
};
pptxRegistry.registerUiCommand("caret.left", move("left"));
pptxRegistry.registerUiCommand("caret.right", move("right"));

/** A (paragraph, character) place in text whose paragraphs are separated by "\n". */
export function placeOf(text: string, offset: number): [number, number] {
  const before = [...text.slice(0, Math.max(0, offset))].join("").split("\n");
  return [before.length - 1, [...(before[before.length - 1] ?? "")].length];
}

/** Cites in the current slide's notes: at their caret while they are being edited, else at `at`
 *  (paragraph, character; the end of the notes by default), where the host's insertion point goes
 *  first. Insert Citation then runs as in the slide's text (the citation at the caret is edited
 *  instead), and the keyboard comes back to the notes, their caret after the citation. Resolves
 *  once it is done. */
export async function citeInNotes(editor: PptxController, at?: [number, number]): Promise<boolean> {
  const c = controllerFor(editor);
  if (!c) {
    editor.host.notify?.("Citations need Key’s library.", "info");
    return false;
  }
  if (!editingNotes(editor) || at) {
    const place = at ?? notesEnd(editor.deck.notes ?? "");
    const { patch } = await editor.client.run("cmd.run", { doc: editor.state.doc, id: "text.edit", params: { notes: true, at: place } });
    editor.apply(patch);
  }
  try {
    await c.insertCitation();
  } finally {
    // The notes are still being edited (no `text.exit`): their caret is where the citation ended.
    if (editingNotes(editor)) editor.focus();
  }
  return true;
}

/** The host is editing the current slide's notes. */
export function editingNotes(editor: { state: { selection: unknown } }): boolean {
  return !!(editor.state.selection as { editing?: { notes?: boolean } }).editing?.notes;
}

/** The place after the last character of notes `text`. */
export function notesEnd(text: string): [number, number] {
  return placeOf(text, text.length);
}
