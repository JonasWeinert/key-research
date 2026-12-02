// Insert › Link (`link`, ⌘K), the office kit's body bound to Word: link to a web page or file, a
// place in this document (top, headings, bookmarks: `link.targets`) or an e-mail address, with the
// text to display. OK runs `insert.link` with `url`, `top`, `heading` or `bookmark`, and `text`.
import { registerLinkDialog, type LinkBinding } from "@key/office-kit/dialogs/shared/link";
import { docxRegistry } from "../../state/editor";
import { linkTargets } from "./insert-util";

export { percentEncode, mailto, normalizeUrl } from "@key/office-kit/dialogs/shared/link";

export const docxLinkBinding: LinkBinding = {
  fixedPlaces: [{ value: "top", label: <strong>Top of the Document</strong> }],
  defaultPlace: "top",
  places: async (editor) => {
    const targets = await linkTargets(editor);
    return [
      ...targets.headings.map((h) => ({ value: `h:${h.block}`, label: <span style={{ paddingLeft: (Math.max(1, h.level) - 1) * 14 }}>{h.text || "(empty heading)"}</span> })),
      ...targets.bookmarks.map((b) => ({ value: `b:${b}`, label: <span>{b}</span>, detail: "Bookmark" })),
    ];
  },
  apply: async (editor, c) => {
    let p: Record<string, unknown>;
    if (c.kind === "place") p = c.place === "top" ? { top: true } : c.place.startsWith("h:") ? { heading: Number(c.place.slice(2)) } : { bookmark: c.place.slice(2) };
    else p = { url: c.url };
    if (c.text) p.text = c.text;
    await editor.run("insert.link", p);
  },
};

registerLinkDialog(docxRegistry, "link", docxLinkBinding);
