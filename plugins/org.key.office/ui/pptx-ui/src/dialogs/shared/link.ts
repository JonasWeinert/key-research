// Insert › Links › Link (`link`, ⌘K): the office kit's Insert Link
// bound to DeckCraft (egui dialogs/hyperlink.rs): a web address or file, a slide in this deck or an
// e-mail address, with a ScreenTip. OK runs `insert.hyperlink {url | slide, tooltip, highlightClick,
// text?}`: on the text being edited, else as the selected shapes' click action. "Text to display" is
// offered only at a caret (what is inserted, linked, when there is no word to link). A selected
// shape's link is edited in place. `insert.hyperlink` without `url` or `slide` opens it.
import { parseMailto, registerLinkDialog, type LinkBinding, type LinkPlace, type LinkSeed } from "@key/office-kit/dialogs/shared/link";
import { arr, num, obj, query, str } from "@key/office-kit/dialogs/engine";
import type { EditorController } from "@key/office-kit/state/editor";
import type { SelectionGeometry, SlideInfo } from "../../engine/protocol";
import { pptxRegistry, registerInputDialog, type PptxController } from "../../state/controller";

const selection = (editor: EditorController) => editor.state.selection as unknown as Partial<SelectionGeometry>;

/** The deck's slides (the deck's own while a master view shows its surfaces). */
function deckSlides(editor: EditorController): SlideInfo[] {
  const d = (editor as PptxController).deck;
  if (!d) return [];
  return d.deckSlides?.length ? d.deckSlides : d.slides;
}

export const slidePlaces = (slides: Pick<SlideInfo, "title">[]): LinkPlace[] => slides.map((s, i) => ({ value: String(i), label: `${i + 1}. ${s.title.trim() || `Slide ${i + 1}`}` }));

/** A shape's click action as the dialog's fields (null: none, or one this dialog doesn't edit). */
export function seedOfClick(click: unknown, slides: Pick<SlideInfo, "id">[]): LinkSeed | null {
  const c = obj(click);
  const action = obj(c.action);
  const tooltip = str(c.tooltip);
  if (action.kind === "url") {
    const url = str(action.url);
    if (/^mailto:/i.test(url)) {
      const { address, subject } = parseMailto(url);
      return { kind: "email", email: address, subject, tooltip };
    }
    return { kind: "web", url, tooltip };
  }
  if (action.kind === "slide") {
    const i = slides.findIndex((s) => s.id === num(action.slide));
    return i < 0 ? null : { kind: "place", place: String(i), tooltip };
  }
  return null;
}

/** Highlight Click of the link being edited (kept as it was). */
const highlight = new WeakMap<EditorController, boolean>();

export const pptxLinkBinding: LinkBinding = {
  title: "Insert Hyperlink",
  placesTitle: "Select a slide in this presentation:",
  defaultPlace: "0",
  tooltip: true,
  showText: (editor) => selection(editor).kind === "text" && selection(editor).collapsed === true,
  places: async (editor) => {
    const own = deckSlides(editor);
    if (own.length) return slidePlaces(own);
    const doc = obj(await query(editor, "document.inspect"));
    return slidePlaces(arr(doc.slides).map((s) => ({ title: str(obj(s).title) })));
  },
  seed: async (editor) => {
    highlight.delete(editor);
    const sel = selection(editor);
    if (sel.kind !== "shapes" || sel.shapes?.length !== 1) return null;
    const shape = obj(obj(await query(editor, "shape.inspect", { id: sel.shapes[0] })).shape);
    if (shape.click) highlight.set(editor, obj(shape.click).highlightClick === true);
    return seedOfClick(shape.click, deckSlides(editor));
  },
  apply: async (editor, c) => {
    const p: Record<string, unknown> = c.kind === "place" ? { slide: Number(c.place) } : { url: c.url };
    p.tooltip = c.tooltip;
    p.highlightClick = highlight.get(editor) ?? false;
    if (c.text) p.text = c.text;
    await editor.run("insert.hyperlink", p);
  },
};

registerLinkDialog(pptxRegistry, "link", pptxLinkBinding);

registerInputDialog((id, params) => {
  if (id !== "insert.hyperlink") return null;
  const p = obj(params);
  return (typeof p.url === "string" && p.url) || typeof p.slide === "number" ? null : "link";
});
