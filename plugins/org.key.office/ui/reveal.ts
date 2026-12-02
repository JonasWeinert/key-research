// Opening a document at a place (a link to one of its headings, a search hit): the shell opens
// or focuses the document's tab and announces where (`document-reveal`, kept by open.ts, which
// loads with the app); the document scrolls there once its editor is ready, once.
import type { EditorController } from "@key/docx-ui";
import type { PptxController } from "@key/pptx-ui";

export { DOCUMENT_REVEAL_EVENT, takeDocumentReveal, type DocumentPlace } from "./open";
import type { DocumentPlace } from "./open";

type OutlineEntry = { anchor?: string; target?: unknown; page: number };

/** The first words of a passage, enough to find it again and short enough to survive an edit. */
const probe = (text: string) => text.replace(/\s+/g, " ").trim().split(" ").slice(0, 8).join(" ");

/** Moves the caret to `place` (the engine scrolls to it). Answers whether it found it. */
export async function revealInDocument(editor: EditorController, place: DocumentPlace): Promise<boolean> {
  const doc = editor.state.doc;
  let found = false;
  if (place.anchor?.startsWith("heading:")) {
    const outline = (await editor.client.run("query.outline", { doc })) as OutlineEntry[];
    const entry = outline.find((h) => h.anchor === place.anchor);
    if (entry?.target) {
      const target = typeof entry.target === "object" && entry.target && "pos" in entry.target ? entry.target : { pos: entry.target };
      await editor.run("caret.set", target).catch(() => editor.run("edit.goto", { page: entry.page + 1 }));
      found = true;
    }
  } else if (place.anchor?.startsWith("bookmark:")) {
    const name = place.anchor.slice("bookmark:".length);
    const marks = (await editor.client.run("query", { doc, name: "bookmarks.list" } as never)) as { name: string; pos: unknown }[];
    const mark = Array.isArray(marks) ? marks.find((m) => m.name === name) : undefined;
    if (mark) {
      await editor.run("caret.set", { pos: mark.pos });
      found = true;
    }
  }
  // A passage: found after the heading (or from the top), and selected.
  const words = place.text ? probe(place.text) : "";
  if (words.length >= 3) {
    const result = (await editor.run("edit.find", { text: words, matchCase: false }).catch(() => null)) as { count?: number } | null;
    if (result?.count) found = true;
  }
  editor.focus();
  return found;
}

type DeckSection = { anchor?: string; heading?: string; paragraphs?: string[]; notes?: string[] };

/** Shows the slide `place` names (`slide:<key>`), or the first whose text has the passage.
 *  Answers whether it found it. */
export async function revealInDeck(editor: PptxController, place: DocumentPlace): Promise<boolean> {
  let found = false;
  if (place.anchor?.startsWith("slide:")) found = await editor.revealSlide({ slideId: place.anchor.slice("slide:".length) });
  const words = !found && place.text ? probe(place.text).toLowerCase() : "";
  if (words.length >= 3) {
    const text = (await editor.client.call("query.text" as never, { doc: editor.state.doc } as never).then((r) => r.result).catch(() => null)) as unknown as { sections?: DeckSection[] } | null;
    const sections = text?.sections ?? [];
    const at = sections.findIndex((s) => [s.heading ?? "", ...(s.paragraphs ?? []), ...(s.notes ?? [])].join(" ").replace(/\s+/g, " ").toLowerCase().includes(words));
    if (at >= 0) found = await editor.revealSlide(at);
  }
  editor.focus();
  return found;
}
