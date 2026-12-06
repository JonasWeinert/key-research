import { shellUi } from "./actions-shell";
import type { WebReaderSeam } from "../../../../../../plugins/org.key.web/ui/api";
import type { EpubReaderSeam } from "../../../../../../plugins/org.key.epub/ui/api";
import { seam } from "./contributions/seams";
import { libraryAction } from "./actions-library";
import type { MediaAnchor, MediaSources } from "../../../../../../plugins/org.key.media/ui/api";
// How notes reach the library: find sources for @-links and embeds, describe them for
// cards and quotes, and open them (at a page when a quote has one).
import { citationsFinder, requireCitations } from "./contributions/citations";
import { openFile } from "./open-file";
import { retractionOf } from "./library-api";
import { bridge, shortCreators, type Invoke, type Source, type SourcePage } from "./library-api";
import type { ItemLink, NoteCheckIssue, NoteCiteRequest, NoteCiteResult, NoteMediaHost, SourceRef } from "../../../../../../plugins/org.key.notes/ui/note-editor";
import type { Found } from "../../../../../../plugins/org.key.search/ui/api";
import { searchFind } from "./contributions/search";
import { headingSlug, noteHeadings, splitHeadingQuery } from "./heading-anchors";
import { linkPlacement } from "./link-contexts";

type OpenSource = (source: unknown, hit?: unknown) => Promise<unknown>;

export function sourceRef(source: Source): SourceRef {
  return {
    id: source.id,
    title: source.title || "Untitled",
    detail: [shortCreators(source.creators), source.year].filter(Boolean).join(" "),
    kind: source.kind,
    flag: retractionOf(source),
  };
}

/** A search entry as the note pickers show and insert it. */
/** The headings of notes whose title matches `title` that match `heading` (all of them when it is
 *  empty), as link targets `key://note/<id>#heading:<slug>`. */
export async function noteHeadingRefs(workspaceId: string, split: { title: string; heading: string }): Promise<SourceRef[]> {
  // The search is org.key.search's: while it is off, the pickers find nothing.
  const searchTitles = searchFind()?.searchTitles;
  if (!searchTitles) return [];
  const notes = split.title ? (await searchTitles(workspaceId, split.title, { kinds: ["note"], limit: 4 })).filter((f) => f.kind === "note") : [];
  const words = split.heading.toLowerCase();
  const out: SourceRef[] = [];
  for (const found of notes) {
    const note = await libraryAction("note.get", { id: found.id, workspaceId }).catch(() => null);
    if (!note) continue;
    for (const h of noteHeadings(note.body)) {
      if (words && !h.text.toLowerCase().includes(words)) continue;
      out.push({ id: note.id, title: h.text, detail: `Heading in ${note.title || "Untitled"}`, itemKind: "note", anchor: h.anchor });
      if (out.length >= 8) return out;
    }
  }
  return out;
}

function foundRef(found: Found): SourceRef {
  return {
    id: found.id,
    title: found.title,
    detail: found.where,
    kind: found.sourceKind,
    itemKind: found.kind,
    anchor: found.anchor,
    color: found.color,
    page: found.anchor?.startsWith("page:") ? Number(found.anchor.slice(5)) : undefined,
    group: found.group,
    where: found.group === "titles" && !found.snippet ? undefined : found.where,
    snippet: found.snippet,
  };
}

export function noteSources(invoke: Invoke, workspaceId: string) {
  const cache = new Map<string, Promise<Source | undefined>>();
  const load = (id: string) => {
    if (!cache.has(id)) cache.set(id, libraryAction("library.source.get", { id, workspaceId }).then((s) => s ?? undefined).catch(() => undefined));
    return cache.get(id)!;
  };
  // Notes keep images as `media/<sha256>.<ext>` in the workspace; the shell serves them.
  const media: NoteMediaHost = {
    save: async (file) => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const saved = await invoke<{ src: string }>("store_note_image_save", { name: file.name || null, mime: file.type || null, __binary: bytes }, workspaceId);
      return saved.src;
    },
    url: (src) => (/^media\/[0-9a-f]+\.[a-z0-9]+$/.test(src) ? `key-media://${workspaceId.toLowerCase()}/${src.slice("media/".length)}` : src),
  };
  return {
    media,
    // Citations are chosen in Key's citation finder (several works, locators, a preview).
    // (org.key.citations': none while it is off, so the editor offers no Insert citation.)
    citationFinder: citationsFinder()?.noteCitationFinder(invoke, workspaceId),
    // The pickers search everything: titles and details at once, the text and meaning after.
    searchItems: async (query: string): Promise<SourceRef[]> => {
      const searchTitles = searchFind()?.searchTitles;
      // "Plan#Methods": a heading of a note, as documents' headings are linked.
      const split = splitHeadingQuery(query);
      if (split) return noteHeadingRefs(workspaceId, split);
      if (!searchTitles) return [];
      return (await searchTitles(workspaceId, query, { limit: 6 })).map(foundRef);
    },
    searchItemsMore: async (query: string): Promise<SourceRef[]> => {
      const searchAll = searchFind()?.searchAll;
      if (!searchAll) return [];
      const merged = await searchAll(workspaceId, query, { limit: 8 });
      return [...merged.titles, ...merged.text, ...merged.meaning].map(foundRef);
    },
    citeLabel: async (ref: SourceRef, page?: number) => {
      const { describeItem, inTextCitation } = await import("./item-actions");
      const info = await describeItem(invoke, workspaceId, { kind: "source", id: ref.id, anchor: ref.anchor });
      return info.source ? inTextCitation(invoke, workspaceId, info.source, page ?? info.highlight?.page) : undefined;
    },
    // A note's citations in one call (numbering and disambiguation across the note).
    formatCitations: async (cites: { id: string; page?: number }[]) => {
      const { renderCitations } = requireCitations();
      const out = await renderCitations(workspaceId, {
        citations: cites.map((c) => ({ items: [{ id: c.id, locator: c.page === undefined || c.page < 0 ? undefined : String(c.page + 1) }] })),
        bibliography: false,
      });
      return out.citations.map((c) => c.text);
    },
    // The note's citations and its reference list together, in the note's style when it has one.
    renderCitations: async (request: NoteCiteRequest): Promise<NoteCiteResult> => {
      const { renderCitations } = requireCitations();
      const out = await renderCitations(workspaceId, {
        citations: request.citations,
        ids: request.ids,
        bibliography: request.bibliography,
        style: request.style,
        locale: request.locale,
      });
      return { citations: out.citations.map((c) => c.text), hrefs: out.hrefs, pieces: out.citations.map((c) => c.pieces ?? []), bibliography: out.bibliography && { entries: out.bibliography.entries, hangingIndent: out.bibliography.hangingIndent }, style: out.style };
    },
    checkCitations: async (request: { citations: NoteCiteRequest["citations"]; bibliographyIds?: string[]; style?: string; locale?: string }) =>
      (await libraryAction("library.cite.check", { workspaceId, ...request })).issues,
    listCitationStyles: async () => {
      const { listStyles } = requireCitations();
      return listStyles(workspaceId);
    },
    restoreSource: async (id: string) => {
      await libraryAction("library.source.trash", { ids: [id], trashed: false, workspaceId });
      cache.delete(id);
    },
    formatBibliography: async (ids: string[]) => {
      const { bibliography } = requireCitations();
      const bib = await bibliography(workspaceId, ids);
      return bib && { entries: bib.entries, hangingIndent: bib.hangingIndent };
    },
    onOpenItem: (item: ItemLink) => void import("./item-actions").then(({ openItemAt }) => openItemAt(item, linkPlacement("notes"), undefined, workspaceId, invoke)),
    searchSources: async (query: string): Promise<SourceRef[]> => {
      const page = await libraryAction("library.source.list", { text: query.trim() || null, limit: 8, offset: 0, sort: query.trim() ? "title" : "added", descending: !query.trim(), workspaceId });
      return page.items.map(sourceRef);
    },
    resolveSource: async (id: string) => {
      const source = await load(id);
      return source && sourceRef(source);
    },
    /** `placement: "split"` opens it beside the pane it is opened from (S10: a cited work opened
     *  from a note, document or reader); the default opens it as a tab. */
    onOpenSource: (id: string, page?: number, annotationId?: string, quote?: string, placement?: "tab" | "split") => {
      void (async () => {
        const source = await load(id);
        if (!source) return;
        const where = await placementFrom(placement);
        if(source.kind==="image"||source.kind==="video") {
          // Media opens it (at the annotation's time or region); while Media is off, the
          // source opens as a plain source ("Open with Media").
          const media=seam<MediaSources>("org.key.media.sources");
          if(!media){await shellUi.openContent({section:"source",workspaceId,sourceId:source.id,title:source.title||"Media"});return;}
          if(annotationId){const annotations=await libraryAction("annotation.highlight.list",{workspaceId,hash:source.id}) as unknown as {id:string;anchor:MediaAnchor}[];const annotation=annotations.find(a=>a.id===annotationId);if(annotation?.anchor&&(annotation.anchor.kind==="time"||annotation.anchor.kind==="region"))media.focus(workspaceId,source.id,annotation.anchor);}
          await media.open(workspaceId,source.id,undefined,source.title,where);
        } else if (source.filePath && source.kind === "pdf") {
          const documentHash = source.fileHash ?? source.id;
          const key = (window as unknown as { key: { openSource: OpenSource; tabAction(action: string, payload?: unknown): Promise<unknown> } }).key;
          await key.openSource({
            documentId: documentHash,
            documentHash,
            title: source.title || "Untitled",
            status: "indexed",
            pageCount: source.pageCount ?? 0,
            completed: 0,
            total: 0,
            workspaceId,
            ...where,
          });
          // A place in the PDF (a highlight or a quoted page): scroll there and light it up.
          if (page !== undefined || annotationId) await shellUi.readerFocus({ workspaceId, documentHash, page, annotationId, text: quote });
        } else if (source.filePath && source.kind === "epub" && seam<EpubReaderSeam>("org.key.epub.reader")) {
          // An EPUB book opens in its reader (org.key.epub), at the highlight or the quoted passage.
          await seam<EpubReaderSeam>("org.key.epub.reader")!.open(workspaceId, source.id, { annotationId, text: quote }, source.title, where);
        } else if (source.filePath && source.kind === "web" && seam<WebReaderSeam>("org.key.web.reader")) {
          // A saved web page opens in its reader (org.key.web), at the highlight or the quoted passage.
          await seam<WebReaderSeam>("org.key.web.reader")!.openWebPage(workspaceId, source.id, { annotationId, text: quote }, source.title);
        } else if (source.filePath) await openFile(source.filePath, workspaceId, where);
        else if (source.url || source.doi) window.open(source.url || `https://doi.org/${source.doi}`, "_blank");
      })();
    },
  };
}

/** What an open call carries for `placement`: beside the focused pane, or nothing for a tab. */
export async function placementFrom(placement?: "tab" | "split"): Promise<Record<string, unknown>> {
  if (placement !== "split") return {};
  const { shellContext } = await import("./item-actions");
  return { placement, fromViewId: shellContext().viewId };
}

/** V8: a citation's locator as a place in the cited work's file. A plain page needs no lookup;
 *  anything else (a printed page label, a chapter, a figure …) asks `library.source.openAt`. */
export async function citedPlace(workspaceId: string | undefined, sourceId: string, cited: { locator?: string; label?: string }) {
  const value = cited.locator?.trim();
  if (!value) return {};
  try {
    if (!workspaceId) throw new Error("No workspace");
    return await libraryAction("library.source.openAt", { workspaceId, sourceId, locator: { label: cited.label || "page", value } });
  } catch {
    // An older host or a source gone: the page the locator starts with, as before.
    const page = !cited.label || cited.label === "page" ? Number(/^\s*(\d+)/.exec(value)?.[1]) - 1 : NaN;
    return page >= 0 ? { found: true, page } : {};
  }
}

/** Opens a cited work at the place its citation names (`open` opens it at a page); a heading in
 *  a work without pages opens there, and what couldn't be found is said. */
export async function openCitedSource(
  workspaceId: string | undefined,
  sourceId: string,
  cited: { locator?: string; label?: string },
  open: (page?: number) => void,
  placement?: "tab" | "split",
) {
  const target: { found?: boolean; page?: number; heading?: string; note?: string } = await citedPlace(workspaceId, sourceId, cited);
  const actions = await import("./item-actions");
  if (target.note) actions.toast(target.note);
  if (target.page === undefined && target.heading) return actions.openItemAt({ kind: "source", id: sourceId, anchor: `heading:${headingSlug(target.heading)}` }, placement ?? "tab", undefined, workspaceId);
  open(target.found || target.page ? target.page : undefined);
}
