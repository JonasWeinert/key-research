import { annotationPage, type Annotation } from "./annotations/annotation";
import { shellUi } from "./actions-shell";
import { libraryAction } from "./actions-library";
// What every item (source, highlight, note, canvas, page) can do wherever it is shown:
// describe itself for previews, open in a tab, beside the current pane or in its place,
// copy a link or citation, and be sent to a canvas or note. Views register here so a
// send reaches an open editor rather than racing it through the store.
import type { MediaSources } from "../../../../../../plugins/org.key.media/ui/api";
import type { EpubReaderSeam } from "../../../../../../plugins/org.key.epub/ui/api";
import { CITATIONS_OFF, citationsCopy, requireCitations } from "./contributions/citations";
import type { IconName } from "./icons";
import { bridge, shortCreators, type Invoke, type Note, type PersonPageData, type Source, type TagPageData, type TopicPageData, type VenuePageData } from "./library-api";
import { itemFromHref, itemHref, type DraggedItem, type ItemLink } from "./item-link";
import { markdownToPlainText } from "./markdown-plain-text";
import { noteSources } from "./note-sources";
import { seam } from "./contributions/seams";
import { isPluginEnabled } from "./contributions/lifecycle";
import type { CanvasItems } from "../../../../../../plugins/org.key.canvas/ui/api";
import type { FilesItems } from "../../../../../../plugins/org.key.files/ui/api";
import { isDocumentFile, openDocumentFile } from "./open-file";
import { couldNot } from "../shared/plain-error";
import { writeCiteClipboard } from "./cite-clipboard";

export type Placement = "tab" | "split" | "here";

// ── The shell's current context ──────────────────────────────────────────────

const shell: { invoke?: Invoke; workspaceId?: string; viewId?: string } = {};
/** App keeps this current: the window's workspace and the focused pane. */
export function setShellContext(context: Partial<typeof shell>) {
  Object.assign(shell, context);
}
export const shellContext = () => shell;

// ── Describing an item ───────────────────────────────────────────────────────

/** An item's highlight: org.key.annotations' `Annotation`, of any reader. */
export type Highlight = Annotation;
export const highlightPage = (h: Highlight) => annotationPage(h);

export interface ItemInfo {
  item: ItemLink;
  title: string;
  /** "Note", "PDF", "Highlight" … */
  kindLabel: string;
  icon: IconName;
  /** Authors and year, or where a highlight is from. */
  subtitle?: string;
  /** Markdown of a note or page. */
  body?: string;
  /** A source's abstract or a highlight's comment. */
  summary?: string;
  source?: Source;
  highlight?: Highlight & { page?: number };
  canvas?: { nodes: { x: number; y: number; w: number; h: number; type: string; color?: string }[]; cards: number };
  note?: Note;
  /** A file in a linked folder: where it is on disk, for a Quick Look preview. */
  file?: { path: string; kind: string; folder: string; missing: boolean };
  exists: boolean;
}

const KIND_LABEL: Record<string, string> = { pdf: "PDF", web: "Web page", video: "Video", audio: "Audio", image: "Image", book: "Book", reference: "Reference", file: "File" };
const SOURCE_ICON: Record<string, IconName> = { pdf: "filePdf", web: "globe", video: "video", audio: "audio", image: "image", book: "book", reference: "reference" };
export function itemIcon(item: Pick<ItemLink, "kind" | "anchor">, sourceKind?: string): IconName {
  if (item.anchor?.startsWith("highlight:")) return "highlight";
  if (item.kind === "note") return "note";
  if (item.kind === "canvas") return "canvas";
  if (item.kind === "record") return "doc";
  if (item.kind === "person") return "person";
  if (item.kind === "venue") return "journal";
  if (item.kind === "topic") return "topic";
  if (item.kind === "tag") return "tag";
  if (item.kind === "file") return sourceKind === "markdown" ? "note" : sourceKind === "image" ? "image" : sourceKind === "pdf" ? "filePdf" : sourceKind === "document" || sourceKind === "text" ? "doc" : "file";
  return SOURCE_ICON[sourceKind ?? ""] ?? "doc";
}

const cache = new Map<string, { at: number; info: Promise<ItemInfo> }>();
/** Forgets what was read about items, after a save changes them. */
export function forgetItems() {
  cache.clear();
}
if (typeof window !== "undefined") {
  for (const event of ["key:note-saved", "key:notes-changed", "key:canvases-changed"]) window.addEventListener(event, forgetItems);
}

/** Files in linked folders are org.key.files' (`org.key.files.items`). While it is off, a
 *  document among them (a `[[` link to a Word file in the Documents folder) still opens and is
 *  described, through the library's `library.document.get`; other files are not found. */
const filesItems = () => seam<FilesItems>("org.key.files.items");
async function describeFile(workspaceId: string, item: ItemLink): Promise<ItemInfo | undefined> {
  const files = filesItems();
  if (files) return files.describe(workspaceId, item);
  const file = await libraryAction("library.document.get", { workspaceId, id: item.id }).catch(() => null);
  if (!file || !isDocumentFile(file.name)) return undefined;
  return { item, title: file.name, kindLabel: "Document", icon: "doc", file: { path: file.absPath, kind: "document", folder: "", missing: file.missing }, exists: !file.missing };
}
async function openFile(invoke: Invoke, workspaceId: string, id: string, title: string | undefined, where: Record<string, unknown>, place: { anchor?: string; text?: string }) {
  const files = filesItems();
  if (files) return files.open(invoke, workspaceId, id, title, where, place);
  const file = await libraryAction("library.document.get", { workspaceId, id }).catch(() => null);
  if (file && !file.missing && isDocumentFile(file.name)) return openDocumentFile(file.absPath, workspaceId, place);
  toast("Files in linked folders open while Files and terminal is on in Settings › Plugins.");
}

export function describeItem(invoke: Invoke, workspaceId: string, item: ItemLink): Promise<ItemInfo> {
  const key = `${workspaceId}|${itemHref(item)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 8000) return hit.info;
  const info = readItem(invoke, workspaceId, item).catch(
    (): ItemInfo => ({ item, title: "Missing item", kindLabel: "", icon: itemIcon(item), exists: false }),
  );
  cache.set(key, { at: Date.now(), info });
  return info;
}

async function readItem(invoke: Invoke, workspaceId: string, item: ItemLink): Promise<ItemInfo> {
  const missing = (label: string): ItemInfo => ({ item, title: `This ${label.toLowerCase()} no longer exists`, kindLabel: label, icon: itemIcon(item), exists: false });
  switch (item.kind) {
    case "note": {
      // Notes are org.key.notes's (its seam); while it is off they stay, unopened.
      if (!isPluginEnabled("org.key.notes")) return { item, title: "Note", kindLabel: "Note", icon: "note", subtitle: "Notes is turned off in Settings › Plugins", exists: false };
      const note = await libraryAction("note.get", { workspaceId, id: item.id });
      if (!note) return missing("Note");
      const title = note.title || markdownToPlainText(note.body).split("\n").find(Boolean) || "Untitled note";
      let subtitle: string | undefined;
      if (note.sourceId) subtitle = `Note on ${(await libraryAction("library.source.get", { workspaceId, id: note.sourceId }).catch(() => null))?.title ?? "a source"}`;
      return { item, title, kindLabel: "Note", icon: "note", subtitle, body: note.body, note, exists: true };
    }
    case "record": {
      const record = await libraryAction("library.record.get", { workspaceId, id: item.id });
      if (!record) return missing("Page");
      return { item, title: record.title || "Untitled", kindLabel: record.kind === "database" ? "Database" : "Page", icon: record.kind === "database" ? "database" : "doc", body: record.body, exists: true };
    }
    case "file":
      return (await describeFile(workspaceId, item)) ?? missing("File");
    case "person": {
      const page = await libraryAction("library.person.get", { workspaceId, id: item.id });
      if (!page) return missing("Person");
      const { person } = page;
      return {
        item,
        title: person.name,
        kindLabel: "Person",
        icon: "person",
        subtitle: [person.institution?.name, person.orcid && `ORCID ${person.orcid}`].filter(Boolean).join(" · ") || undefined,
        summary: [
          `${person.sourceCount} ${person.sourceCount === 1 ? "source" : "sources"} in your library`,
          page.firstYear && page.lastYear && (page.firstYear === page.lastYear ? `${page.firstYear}` : `${page.firstYear}–${page.lastYear}`),
          page.coauthors.length && `${page.coauthors.length} co-authors`,
          person.hIndex != null && `h-index ${person.hIndex}`,
        ]
          .filter(Boolean)
          .join(" · "),
        exists: true,
      };
    }
    case "venue": {
      const page = await libraryAction("library.venue.get", { workspaceId, id: item.id });
      if (!page) return missing("Journal");
      const { venue } = page;
      return {
        item,
        title: venue.name,
        kindLabel: venue.type === "repository" ? "Repository" : venue.type === "conference" ? "Conference" : "Journal",
        icon: venue.type === "conference" ? "conference" : "journal",
        subtitle: [venue.publisher?.name, venue.issnL && `ISSN ${venue.issnL}`].filter(Boolean).join(" · ") || undefined,
        summary: [`${venue.sourceCount} ${venue.sourceCount === 1 ? "source" : "sources"} in your library`, venue.isOa && "Open access", venue.hIndex != null && `h-index ${venue.hIndex}`]
          .filter(Boolean)
          .join(" · "),
        exists: true,
      };
    }
    case "topic": {
      const page = await libraryAction("library.topic.get", { workspaceId, id: item.id });
      if (!page) return missing("Topic");
      return {
        item,
        title: page.topic.name,
        kindLabel: page.topic.level === "topic" ? "Topic" : page.topic.level[0].toUpperCase() + page.topic.level.slice(1),
        icon: "topic",
        subtitle: page.topic.path.map((t) => t.name).join(" › ") || undefined,
        summary: `${page.topic.sourceCount} ${page.topic.sourceCount === 1 ? "source" : "sources"} in your library`,
        exists: true,
      };
    }
    case "tag": {
      const page = await libraryAction("library.tag.get", { workspaceId, id: item.id });
      if (!page) return missing("Tag");
      const span = page.firstYear && page.lastYear ? (page.firstYear === page.lastYear ? `${page.firstYear}` : `${page.firstYear}–${page.lastYear}`) : "";
      return {
        item,
        title: page.name,
        kindLabel: "Tag",
        icon: "tag",
        summary: [`${page.sourceCount} ${page.sourceCount === 1 ? "source" : "sources"} in your library`, span].filter(Boolean).join(" · "),
        exists: true,
      };
    }
    case "canvas": {
      // Canvases are org.key.canvas's (its seam); while it is off they stay, unopened.
      const canvases = seam<CanvasItems>("org.key.canvas.items");
      if (!canvases) return { item, title: "Canvas", kindLabel: "Canvas", icon: "canvas", subtitle: "Canvas is turned off in Settings › Plugins", exists: false };
      return (await canvases.describe(workspaceId, item)) ?? missing("Canvas");
    }
    case "source": {
      const source = await libraryAction("library.source.get", { workspaceId, id: item.id });
      if (!source) return missing("Source");
      const byline = [shortCreators(source.creators), source.year].filter(Boolean).join(" · ");
      if (item.anchor?.startsWith("highlight:")) {
        const id = item.anchor.slice("highlight:".length);
        const all = await libraryAction("annotation.highlight.list", { workspaceId, hash: source.id }).catch(() => []);
        const found = all.find((h) => h.id === id);
        if (!found) return missing("Highlight");
        const page = highlightPage(found);
        return {
          item,
          title: (found.text || found.comment || "Highlight").replace(/\s+/g, " ").trim(),
          kindLabel: "Highlight",
          icon: "highlight",
          subtitle: [source.title || "Untitled", page !== undefined ? `p. ${page + 1}` : ""].filter(Boolean).join(" · "),
          summary: found.comment,
          source,
          highlight: { ...found, page },
          exists: true,
        };
      }
      const page = item.anchor?.startsWith("page:") ? Number(item.anchor.slice(5)) : undefined;
      return {
        item,
        title: source.title || "Untitled",
        kindLabel: page !== undefined ? `Page ${page + 1}` : (KIND_LABEL[source.kind] ?? "Source"),
        icon: itemIcon(item, source.kind),
        subtitle: [byline, source.containerTitle].filter(Boolean).join(" · ") || undefined,
        summary: source.abstract,
        source,
        exists: true,
      };
    }
  }
}

// ── Opening ──────────────────────────────────────────────────────────────────

/** Opens what a link points at: in a new tab, beside the focused pane, or in its place. */
export function openItemAt(item: ItemLink, placement: Placement = "tab", title?: string, workspaceId = shell.workspaceId, invoke = shell.invoke) {
  if (!workspaceId || !invoke) return;
  const where = placement === "tab" ? {} : { placement, fromViewId: shell.viewId };
  const action = (name: "open-content" | "open-source-page", payload: Record<string, unknown>) =>
    void (name === "open-content" ? shellUi.openContent({ ...payload, ...where }) : shellUi.openSource({ ...(payload as { workspaceId: string; sourceId: string }), ...where }));
  switch (item.kind) {
    case "note":
      // A note at a heading (`heading:<slug>`): the note scrolls to it once shown (NotePage's reveal).
      return action("open-content", { section: "note", workspaceId, noteId: item.id, title, ...(item.anchor?.startsWith("heading:") ? { reveal: item.anchor } : {}) });
    case "canvas":
      return action("open-content", { section: "canvas", workspaceId, canvasId: item.id, title });
    case "record":
      return action("open-content", { section: "record", workspaceId, record: { id: item.id }, ...(item.anchor?.startsWith("row:") ? { reveal: item.anchor } : {}) });
    case "file":
      // A document at a heading (a link to a section) or at a search hit's passage.
      return void openFile(invoke, workspaceId, item.id, title, where, { anchor: item.anchor, text: (item as { passageText?: string }).passageText });
    case "person":
    case "venue":
    case "topic":
    case "tag":
      return action("open-content", { section: item.kind, workspaceId, entityId: item.id, title });
    case "source": {
      if(item.anchor?.startsWith("t=")||item.anchor?.startsWith("region=")){
        // A time or region of a media source: Media opens it there; while Media is off, the
        // source opens as a plain source ("Open with Media").
        const media=seam<MediaSources>("org.key.media.sources");
        if(!media)return action("open-content",{section:"source",workspaceId,sourceId:item.id,title:title||"Media"});
        return void media.open(workspaceId,item.id,item.anchor,title,where).catch(e=>toast(couldNot("open the media",e)));
      }
      // `page:3` or `page:3&quote=<words>` (an agent's citation): the reader finds and flashes the quote.
      const [pageAnchor, ...rest] = (item.anchor ?? "").split("&");
      const quoted = rest.find((part) => part.startsWith("quote="))?.slice(6);
      let quote: string | undefined;
      try { quote = quoted ? decodeURIComponent(quoted.replace(/\+/g, " ")).slice(0, 4000) : undefined; } catch { quote = quoted; }
      const page = pageAnchor.startsWith("page:") && Number.isFinite(Number(pageAnchor.slice(5))) ? Number(pageAnchor.slice(5)) : undefined;
      const highlight = item.anchor?.startsWith("highlight:") ? item.anchor.slice(10) : undefined;
      if (page !== undefined || highlight) return noteSources(invoke, workspaceId).onOpenSource(item.id, page, highlight, quote);
      // A library document at a heading (a link to a section) or at a search hit's passage.
      const passage = (item as { passageText?: string }).passageText;
      if (item.anchor?.startsWith("heading:") || item.anchor?.startsWith("bookmark:") || item.anchor?.startsWith("slide:") || passage)
        return void openSourceDocument(invoke, workspaceId, item.id, { anchor: item.anchor, text: passage }, where).then(
          (opened) => opened || action("open-source-page", { workspaceId, sourceId: item.id, title: title || "Untitled", read: false }),
        );
      return action("open-source-page", { workspaceId, sourceId: item.id, title: title || "Untitled", read: false });
    }
  }
}

/** Opens a library source whose file is a Word, OpenDocument or RTF document or a PowerPoint
 *  deck in its document tab, at `place`; false when its file is something else (or it has none). */
async function openSourceDocument(invoke: Invoke, workspaceId: string, id: string, place: { anchor?: string; text?: string }, where: Record<string, unknown>): Promise<boolean> {
  const source = await libraryAction("library.source.get", { workspaceId, id }).catch(() => null);
  // An EPUB book opens in its reader (org.key.epub) at the section or the passage.
  const books = source?.kind === "epub" && source.filePath ? seam<EpubReaderSeam>("org.key.epub.reader") : undefined;
  if (books) {
    await books.open(workspaceId, id, { target: place.anchor, text: place.text, keep: !!place.text }, source?.title ?? undefined, where);
    return true;
  }
  const path = source?.filePath;
  if (!path || !isDocumentFile(path)) return false;
  await openDocumentFile(path, workspaceId, place, where);
  return true;
}

// ── Copying ──────────────────────────────────────────────────────────────────

const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export async function writeClipboard(plain: string, html?: string) {
  try {
    const parts: Record<string, Blob> = { "text/plain": new Blob([plain], { type: "text/plain" }) };
    if (html) parts["text/html"] = new Blob([html], { type: "text/html" });
    await navigator.clipboard.write([new ClipboardItem(parts)]);
  } catch {
    await navigator.clipboard.writeText(plain);
  }
}

/** A link that pastes as a link in notes (and as its key:// address elsewhere). */
export async function copyItemLink(items: { item: ItemLink; title: string }[]) {
  if (!items.length) return;
  // Public citation links while org.key.citations is on; Key's own addresses while it is off.
  const cite = citationsCopy();
  const hrefs = cite && shell.invoke && shell.workspaceId ? await cite.itemHrefs(shell.workspaceId, items.map(i => i.item)) : items.map(i => itemHref(i.item));
  const plain = hrefs.join("\n");
  const html = items.map(({ title },i) => `<a href="${escapeHtml(hrefs[i])}">${escapeHtml(title)}</a>`).join(", ");
  await writeClipboard(plain, html);
  toast(items.length === 1 ? "Link copied" : `${items.length} links copied`);
}

/** "(Palma et al., 2022, p. 4)" in the chosen style; `page` is 0-based. */
export async function inTextCitation(invoke: Invoke, workspaceId: string, source: Source, page?: number) {
  return (await requireCitations().inTextCitation(workspaceId, source.id, { page })).text;
}

const quoted = (text?: string) => `“${(text ?? "").replace(/\s+/g, " ").trim()}”`;

/** ⌘⇧C: the reference list entries for sources (one bibliography, sorted by the style); a
 *  highlight copies as a quotation with its in-text citation. */
export async function copyCitation(invoke: Invoke, workspaceId: string, items: ItemLink[]) {
  const cite = citationsCopy();
  if (!cite) return toast(CITATIONS_OFF);
  const { bibliography, renderCitations, rtfDocument, rtfText, writeRichClipboard } = cite;
  const infos = await Promise.all(items.map((item) => describeItem(invoke, workspaceId, item)));
  const cited = infos.filter((info) => info.source);
  if (!cited.length) return toast("Only sources and highlights have citations");
  try {
    const sources = [...new Set(cited.filter((i) => !i.highlight).map((i) => i.source!.id))];
    const quotes = cited.filter((i) => i.highlight);
    const [bib, rendered] = await Promise.all([
      sources.length ? bibliography(workspaceId, sources) : Promise.resolve(undefined),
      quotes.length ? renderCitations(workspaceId, { citations: quotes.map((q) => ({ items: [{ id: q.source!.id, locator: pageLocator(q.highlight!.page) }] })), bibliography: false }) : Promise.resolve(undefined),
    ]);
    const text: string[] = [];
    const html: string[] = [];
    const rtf: string[] = [];
    quotes.forEach((q, i) => {
      const c = rendered?.citations[i];
      if (!c) return;
      text.push(`${quoted(q.highlight!.text)} ${c.text}`);
      html.push(`<p>${escapeHtml(quoted(q.highlight!.text))} ${c.html}</p>`);
      rtf.push(`${rtfText(quoted(q.highlight!.text))} ${c.rtf}`);
    });
    for (const entry of bib?.entries ?? []) {
      text.push(entry.text);
      html.push(`<div class="csl-entry">${entry.html}</div>`);
      rtf.push(entry.rtf);
    }
    const content = { text: text.join("\n\n"), html: html.join(""), rtf: rtfDocument(rtf) };
    // V7: sources paste in Key as a live citation (a quotation stays the text it is).
    if (!quotes.length) await writeCiteClipboard({ v: 1, workspaceId, items: sources.map((sourceId) => ({ sourceId })), mode: "reference" }, content, writeRichClipboard);
    else await writeRichClipboard(content);
    toast(cited.length === 1 ? "Citation copied" : `${cited.length} citations copied`);
  } catch (e) {
    toast(couldNot("format the citation", e));
  }
}

/** ⌘⇧A: one in-text citation for the selected sources (and highlighted pages). */
export async function copyInTextCitation(invoke: Invoke, workspaceId: string, items: ItemLink[]) {
  const cite = citationsCopy();
  if (!cite) return toast(CITATIONS_OFF);
  const { renderCitations, rtfDocument, writeRichClipboard } = cite;
  const infos = await Promise.all(items.map((item) => describeItem(invoke, workspaceId, item)));
  const cited = infos.filter((info) => info.source);
  if (!cited.length) return toast("Only sources and highlights have citations");
  try {
    const out = await renderCitations(workspaceId, {
      citations: [{ items: cited.map((info) => ({ id: info.source!.id, locator: pageLocator(info.highlight?.page) })) }],
      bibliography: false,
      as: ["html"],
    });
    const c = out.citations[0];
    // One link per work, written by Key's citation module; else the citation's one link.
    const content = { text: c.text, html: c.written?.html || (out.hrefs?.[0] ? `<a href="${escapeHtml(out.hrefs[0])}">${escapeHtml(c.text)}</a>` : c.html), rtf: rtfDocument([c.rtf]) };
    // V7: pastes in Key as a live in-text citation, pages kept.
    const items = cited.map((info) => ({ sourceId: info.source!.id, ...(pageLocator(info.highlight?.page) ? { locator: pageLocator(info.highlight?.page) } : {}) }));
    await writeCiteClipboard({ v: 1, workspaceId, items, mode: "in-text" }, content, writeRichClipboard);
    toast("In-text citation copied");
  } catch (e) {
    toast(couldNot("format the citation", e));
  }
}

/** A collection's bibliography (its sources, sub-collections included as the library shows them). */
export async function copyCollectionBibliography(invoke: Invoke, workspaceId: string, collectionId: string, name: string) {
  const cite = citationsCopy();
  if (!cite) return toast(CITATIONS_OFF);
  const { bibliography, writeRichClipboard } = cite;
  try {
    const page = await libraryAction("library.source.list", { workspaceId, collectionId, limit: 5000, offset: 0, sort: "title" });
    if (!page.items.length) return toast(`“${name}” has no sources`);
    const bib = await bibliography(workspaceId, page.items.map((s) => s.id));
    if (!bib) return toast("This style has no reference list");
    await writeRichClipboard({ text: bib.entries.map((e) => e.text).join("\n\n"), html: bib.html, rtf: bib.rtf });
    toast(bib.entries.length === 1 ? "Bibliography copied (1 reference)" : `Bibliography copied (${bib.entries.length} references)`);
  } catch (e) {
    toast(couldNot("format the bibliography", e));
  }
}

const pageLocator = (page?: number) => (page === undefined || page < 0 ? undefined : String(page + 1));

// ── Sending to a canvas or a note ────────────────────────────────────────────

export type InsertMode = "link" | "embed" | "cite";

// Sending to a canvas is org.key.canvas's (its `org.key.canvas.items` seam).
type NoteTarget = (markdown: string) => () => void;
const openNotes = new Map<string, NoteTarget>();
export function registerNoteTarget(id: string, append: NoteTarget) {
  openNotes.set(id, append);
  return () => {
    if (openNotes.get(id) === append) openNotes.delete(id);
  };
}

/** Markdown for items placed in a note: links, citations or live embeds. */
export async function itemsMarkdown(invoke: Invoke, workspaceId: string, items: DraggedItem[], mode: InsertMode): Promise<string> {
  const label = (text: string) => text.replace(/[[\]]/g, "").replace(/\s+/g, " ").trim().slice(0, 80) || "Untitled";
  if (mode === "embed") return items.map((item) => `\`\`\`embed href="${itemHref(item)}"\n${label(item.title)}\n\`\`\``).join("\n\n");
  if (mode === "cite") {
    const parts = await Promise.all(
      items.map(async (item) => {
        const info = await describeItem(invoke, workspaceId, item);
        if (!info.source) return `[${label(item.title)}](${itemHref(item)})`;
        const page = info.highlight?.page ?? (item.anchor?.startsWith("page:") ? Number(item.anchor.slice(5)) : undefined);
        const cite = `[${await inTextCitation(invoke, workspaceId, info.source, page)}](${itemHref(item)})`;
        return info.highlight?.text ? `“${info.highlight.text.replace(/\s+/g, " ").trim()}” ${cite}` : cite;
      }),
    );
    return parts.join(" ");
  }
  return items.map((item) => `[${label(item.title)}](${itemHref(item)})`).join(", ");
}

/** Appends items to the end of a note. Answers an undo. */
export async function sendToNote(invoke: Invoke, workspaceId: string, noteId: string, items: DraggedItem[], mode: InsertMode = "link"): Promise<() => void> {
  const markdown = await itemsMarkdown(invoke, workspaceId, items, mode);
  const live = openNotes.get(noteId);
  if (live) return live(markdown);
  if (!isPluginEnabled("org.key.notes")) throw Error("Notes is turned off in Settings › Plugins");
  const note = await libraryAction("note.get", { workspaceId, id: noteId });
  if (!note) throw Error("This note no longer exists");
  const body = `${note.body.replace(/\s+$/, "")}\n\n${markdown}\n`;
  await libraryAction("note.save", { workspaceId, id: noteId, title: note.title, body });
  window.dispatchEvent(new CustomEvent("key:note-saved", { detail: noteId }));
  return () => void libraryAction("note.save", { workspaceId, id: noteId, title: note.title, body: note.body }).then(() => window.dispatchEvent(new CustomEvent("key:note-saved", { detail: noteId })));
}

/** Items in a DOM drag or a key:// address list. */
export function itemsFromHrefs(text: string): ItemLink[] {
  return text
    .split(/\s+/)
    .map((line) => itemFromHref(line.trim()))
    .filter((item): item is ItemLink => !!item);
}

// ── Toasts with undo ─────────────────────────────────────────────────────────

export interface Toast {
  id: number;
  message: string;
  undo?: () => void;
  /** A button other than Undo ("Organise…"); the toast then stays a while longer. */
  action?: { label: string; run: () => void };
  /** A notice that stays until `endToast(stay)`: something is waiting for the person. A new
   * one with the same name takes the old one's place, and its button does not close it. */
  stay?: string;
}
const toastListeners = new Set<(toast: Toast) => void>();
let toastId = 0;
/** A short message at the bottom of the window, with Undo when the action can be taken back. */
export function toast(message: string, undo?: () => void, action?: Toast["action"]) {
  const next = { id: ++toastId, message, undo, action };
  toastListeners.forEach((listener) => listener(next));
}
/** A notice that stays until `endToast(name)`, with one button (see `Toast.stay`). */
export function stayingToast(name: string, message: string, action?: Toast["action"]) {
  const next = { id: ++toastId, message, action, stay: name };
  toastListeners.forEach((listener) => listener(next));
}
const endListeners = new Set<(name: string) => void>();
export function endToast(name: string) {
  endListeners.forEach((listener) => listener(name));
}
export function onToastEnd(listener: (name: string) => void) {
  endListeners.add(listener);
  return () => void endListeners.delete(listener);
}
export function onToast(listener: (toast: Toast) => void) {
  toastListeners.add(listener);
  return () => {
    toastListeners.delete(listener);
  };
}

/** "3 sources", "a note and 2 highlights". */
export function describeCount(items: Pick<ItemLink, "kind" | "anchor">[]) {
  const counts = new Map<string, number>();
  for (const item of items) {
    const kind = item.anchor?.startsWith("highlight:") ? "highlight" : item.kind === "record" ? "page" : item.kind;
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const parts = [...counts].map(([kind, n]) => (n === 1 ? `1 ${kind}` : `${n} ${kind}s`));
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "nothing");
}
