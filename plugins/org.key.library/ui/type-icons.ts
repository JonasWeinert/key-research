// One icon per kind of work, so a row, a badge and a filter chip agree on what a thing is.
import type { IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";

/** How a source is held (its `kind`), for kind filters and file lines. */
const KIND: Record<string, IconName> = { pdf: "filePdf", web: "globe", video: "video", audio: "audio", image: "image", file: "file", reference: "reference", note: "note" };
export const sourceKindIcon = (kind?: string | null): IconName => KIND[kind ?? ""] ?? "doc";

/** A work's type ("article", "book-chapter", OpenAlex's and Crossref's words too) as its icon;
 *  undefined for a plain document or a type the set has no icon for. */
export function itemTypeIcon(type?: string | null): IconName | undefined {
  const t = (type ?? "").toLowerCase();
  if (!t || t === "document") return undefined;
  if (/manuscript/.test(t)) return "manuscript";
  if (/chapter|section|book-part/.test(t)) return "bookChapter";
  if (/preprint|posted|working/.test(t)) return "preprint";
  if (/conference|proceeding/.test(t)) return "conference";
  if (/thesis|dissertation/.test(t)) return "thesis";
  if (/report/.test(t)) return "report";
  if (/dataset/.test(t)) return "dataset";
  if (/software|code/.test(t)) return "software";
  if (/news|magazine/.test(t)) return "news";
  if (/blog|post/.test(t)) return "blog";
  if (/encyclop|dictionary|reference-entry/.test(t)) return "encyclopedia";
  if (/podcast/.test(t)) return "podcast";
  if (/transcript/.test(t)) return "transcript";
  if (/web/.test(t)) return "globe";
  if (/video|film/.test(t)) return "video";
  if (/audio/.test(t)) return "audio";
  if (/image|figure/.test(t)) return "image";
  if (/presentation/.test(t)) return "fileSlides";
  if (/book|monograph/.test(t)) return "book";
  if (/article|review|journal/.test(t)) return "article";
  return undefined;
}

/** A source's icon: what the work is, else how it is held. */
export const sourceTypeIcon = (source: { kind?: string | null; itemType?: string | null }): IconName => itemTypeIcon(source.itemType) ?? sourceKindIcon(source.kind);
