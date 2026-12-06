// V7: Copy reference and Copy in-text citation put a citation on the clipboard that pastes
// anywhere in Key (notes, comments, documents, presentations, database text) as a live
// citation with its link, and outside Key as the formatted citation written today.
// Beside quote-clipboard.ts, the same three forms: a custom type with the payload, HTML whose
// outer element holds the same data in an attribute (it survives when custom types are
// dropped, as they are when the shell's bridge writes RTF), and the formatted text.
// `library.bibliography.copy` with format `key-cite` / `key-cite-in-text` returns the payload
// (without the workspace) for the API, CLI and MCP.

export const CITE_MIME = "application/x-key-cite+json";
const ATTRIBUTE = "data-key-cite";

export interface CiteItem {
  sourceId: string;
  /** A page or other locator, as the citation engine takes it ("4"). */
  locator?: string;
}

export interface CitePayload {
  v: 1;
  workspaceId?: string;
  items: CiteItem[];
  mode: "reference" | "in-text";
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** A citation payload, checked: null for anything else. */
export function parseCitePayload(value: unknown): CitePayload | null {
  let data = value;
  if (typeof value === "string") {
    try {
      data = JSON.parse(value);
    } catch {
      return null;
    }
  }
  const c = data as Partial<CitePayload> | null;
  if (!c || typeof c !== "object" || c.v !== 1 || !Array.isArray(c.items)) return null;
  const items = c.items
    .filter((i): i is CiteItem => !!i && typeof i === "object" && typeof (i as CiteItem).sourceId === "string" && !!(i as CiteItem).sourceId)
    .map((i) => (typeof i.locator === "string" && i.locator.trim() ? { sourceId: i.sourceId, locator: i.locator.trim() } : { sourceId: i.sourceId }));
  if (!items.length) return null;
  return { v: 1, workspaceId: typeof c.workspaceId === "string" ? c.workspaceId : undefined, items, mode: c.mode === "in-text" ? "in-text" : "reference" };
}

/** The formatted HTML wrapped in an element that carries the payload. */
export function citeHtml(payload: CitePayload, html: string) {
  return `<div ${ATTRIBUTE}="${escapeHtml(JSON.stringify(payload))}">${html}</div>`;
}

/** The citation in pasted HTML: the marker attribute, decoded by the browser's parser. */
export function citeFromHtml(html: string): CitePayload | null {
  if (!html.includes(ATTRIBUTE)) return null;
  const element = new DOMParser().parseFromString(html, "text/html").querySelector(`[${ATTRIBUTE}]`);
  return element ? parseCitePayload(element.getAttribute(ATTRIBUTE)) : null;
}

/** The citation a paste or drop carries, from the custom type or the HTML marker. A payload
 *  from another workspace is no citation here (the formatted text pastes instead). */
export function readCite(data: Pick<DataTransfer, "getData"> | null | undefined, workspaceId?: string): CitePayload | null {
  if (!data) return null;
  const payload = parseCitePayload(data.getData(CITE_MIME) || "null") ?? citeFromHtml(data.getData("text/html") || "");
  if (!payload) return null;
  return workspaceId && payload.workspaceId && payload.workspaceId !== workspaceId ? null : payload;
}

/** The content a copy writes: the formatted citation with the payload in its HTML. */
export function citeClipboard(payload: CitePayload, content: { text: string; html?: string; rtf?: string }) {
  return { ...content, html: citeHtml(payload, content.html ?? escapeHtml(content.text)) };
}

/** Writes the custom type beside the other forms when the page can run a copy event (the
 *  one way a page writes a type Chromium hands back on paste); the caller's writer, which may
 *  add RTF, writes otherwise. */
export async function writeCiteClipboard(
  payload: CitePayload,
  content: { text: string; html?: string; rtf?: string },
  write: (content: { text: string; html?: string; rtf?: string }) => Promise<void>,
) {
  const out = citeClipboard(payload, content);
  // RTF matters outside Key (Word, Pages): only the writer can put it there.
  if (out.rtf) return write(out);
  let written = false;
  const onCopy = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", out.text);
    event.clipboardData.setData("text/html", out.html);
    event.clipboardData.setData(CITE_MIME, JSON.stringify(payload));
    written = true;
  };
  document.addEventListener("copy", onCopy, true);
  try {
    document.execCommand("copy");
  } finally {
    document.removeEventListener("copy", onCopy, true);
  }
  if (!written) await write(out);
}

/** A cell's links with the pasted citation's works added after them (each once). */
type CiteLink = { kind: string; id: string; anchor?: string | null };
export function citeLinks<T extends CiteLink>(links: readonly T[], payload: CitePayload): (T | CiteLink)[] {
  const out: (T | CiteLink)[] = [...links];
  for (const { sourceId } of payload.items) {
    if (!out.some((link) => link.kind === "source" && link.id === sourceId && !link.anchor)) out.push({ kind: "source", id: sourceId });
  }
  return out;
}
