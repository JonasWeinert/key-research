// Key-style referencing on slides, as in documents: the office kit's citations (`@` while typing
// or ⌃⌘C opens the host's finder, citation marks, the bubble and the host's card over a cited
// work, the Citations pane, the bibliography, one batch of formatting per deck) on the deck's
// `cite.*` (`PptxCitationTarget`), with the Citations group on Insert. Speaker notes cite too:
// the notes pane hands `@` and ⌃⌘C to `citeInNotes`, which puts the host's insertion point in the
// notes where the pane's caret is and cites there.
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

/** Cites in the current slide's notes at `offset` (the notes pane's caret; its text is in the
 *  deck already): the host's insertion point goes there, then Insert Citation runs as in the
 *  slide's text (the citation at the caret is edited instead). Resolves once it is done. */
export async function citeInNotes(editor: PptxController, text: string, offset: number): Promise<boolean> {
  const c = controllerFor(editor);
  if (!c) {
    editor.host.notify?.("Citations need Key’s library.", "info");
    return false;
  }
  const at = placeOf(text, offset);
  const { patch } = await editor.client.run("cmd.run", { doc: editor.state.doc, id: "text.edit", params: { notes: true, at } });
  editor.apply(patch);
  await c.insertCitation();
  return true;
}
