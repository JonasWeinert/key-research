/** Placing a review output (docs/program/review-v2.md §4.3): the engine answers the payload and
 *  records where it went (`review.output.insert`); the editor places it.
 *  - Key's DOCX editor: the payload goes inside a bookmark `_KeyReview_<outputId>`. A first
 *    insert makes an empty bookmark at the caret (`insert.bookmark`), selects its content
 *    (`anchor.select`) and pastes into it; "refresh from review" selects the same bookmark's
 *    content and pastes over it, so the bookmark stays and the content is replaced.
 *  - Notes: HTML with the `key://review/…` link-back on the block.
 *  - The browser extension takes `{ html, text, latex, image, marker, link }` as a block. */
import type { EditorController } from "@key/docx-ui";
import type { Payload } from "./model";

type Docx = Pick<EditorController, "run" | "client" | "apply" | "state">;

/** The HTML a payload pastes as: its HTML, else its figure as an image, with the link-back. */
export function payloadHtml(p: Payload): string {
  if (p.html) return p.html.includes(p.link) ? p.html : `<div data-key-review="${p.link}">${p.html}</div>`;
  if (p.figure) {
    const src = p.figure.format === "png" && p.figure.pngBase64 ? `data:image/png;base64,${p.figure.pngBase64}` : `data:image/svg+xml;base64,${toBase64(p.figure.svg)}`;
    return `<figure data-key-review="${p.link}"><img src="${src}" alt="${escapeAttr(p.figure.alt)}" width="${Math.round(p.figure.width)}" height="${Math.round(p.figure.height)}"></figure>`;
  }
  return `<p data-key-review="${p.link}">${escapeText(p.text ?? "")}</p>`;
}

/** The DOCX document's bookmarks (`bookmarks.list`). */
async function bookmarks(editor: Docx): Promise<string[]> {
  const listed = (await editor.client.run("bookmarks.list" as never, { doc: editor.state.doc } as never).catch(() => [])) as unknown;
  const items = Array.isArray(listed) ? listed : ((listed as { bookmarks?: unknown[] })?.bookmarks ?? []);
  return items.map((b) => (typeof b === "string" ? b : String((b as { name?: string }).name ?? "")));
}

/** Puts a payload into a DOCX document inside its bookmark: a new one at the caret, or over the
 *  bookmark's content when the output is there already (refresh). Answers whether it refreshed. */
export async function placeInDocx(editor: Docx, p: Payload): Promise<{ refreshed: boolean }> {
  const name = p.bookmark;
  const refreshed = (await bookmarks(editor)).includes(name);
  if (!refreshed) await editor.run("insert.bookmark", { name });
  await editor.run("anchor.select", { anchor: `bookmark:${name}`, part: "content" });
  const { patch } = (await editor.client.run("input.paste" as never, { doc: editor.state.doc, html: payloadHtml(p), text: p.text ?? undefined } as never)) as { patch: Parameters<Docx["apply"]>[0] };
  editor.apply(patch);
  return { refreshed };
}

/** The block the browser extension inserts (document-api.js `block`). */
export function extensionBlock(p: Payload) {
  return {
    html: p.html ?? (p.figure ? payloadHtml(p) : undefined),
    text: p.text ?? undefined,
    latex: p.latex ?? undefined,
    preamble: p.preamble,
    image: p.figure ? { format: p.figure.format, svg: p.figure.svg, pngBase64: p.figure.pngBase64, alt: p.figure.alt, width: p.figure.width, height: p.figure.height, fileName: p.fileName } : undefined,
    marker: p.marker,
    link: p.link,
  };
}

const toBase64 = (text: string) => btoa(unescape(encodeURIComponent(text)));
const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const escapeText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
