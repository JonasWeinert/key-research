// The library as the citation finder sees it: short descriptions of works (for result rows,
// basket chips and the DOCX editor's citation panes) in one batch with their reference-check
// state, the works open in tabs, the ones cited lately, and a citation's preview in a style.
import { renderCitations, type CiteItem } from "../cite";
import { libraryAction } from "../../../../apps/key-office/apps/key/src/renderer/actions-library";
import { bridge, shortCreators, type Invoke, type Source, type SourcePage } from "../../../../apps/key-office/apps/key/src/renderer/library-api";
import { onLibraryChanged } from "../../../../apps/key-office/apps/key/src/renderer/library-nav";

/** One cited work, as short as a chip shows it (same shape as @key/docx-ui's CitedWork). */
/** Whether a source carries a standing retraction, withdrawal or expression of concern (as the
 *  library's retraction notices read it, library-hygiene.ts). */
const flagged = (source: Pick<Source, "retracted"> & { retractionKind?: string | null; retractionDismissed?: number | null }) =>
  !source.retractionDismissed && (source.retracted === 1 || source.retractionKind === "withdrawal" || source.retractionKind === "expression_of_concern");

export interface CitedWork {
  id: string;
  title: string;
  /** "Doe & Lee", "Doe et al." */
  authors: string;
  year?: string;
  container?: string;
  /** CSL item type ("article-journal", "book", …), for the icon. */
  type?: string;
  flag?: "retracted" | "incomplete" | "preprint" | null;
  /** The source's site icon, shown instead of the type icon. */
  icon?: import("../../../../apps/key-office/apps/key/src/renderer/source-icon").IconRef;
}

/** The reference checker's kinds the finder flags, most serious first. */
const FLAG_OF: Record<string, CitedWork["flag"]> = { retracted: "retracted", preprint: "preprint", fields: "incomplete" };
const FLAG_ORDER: NonNullable<CitedWork["flag"]>[] = ["retracted", "preprint", "incomplete"];

export function workOf(source: Source): CitedWork {
  return {
    id: source.id,
    title: source.title || "Untitled",
    authors: shortCreators(source.creators ?? []),
    ...(source.year ? { year: String(source.year) } : {}),
    ...(source.containerTitle ? { container: source.containerTitle } : {}),
    ...(source.itemType ? { type: source.itemType } : {}),
    ...(source.doi ? { doi: source.doi } : {}),
    ...(source.siteIcon ? { icon: source.siteIcon } : {}),
    flag: flagged(source) ? "retracted" : null,
  };
}

/** A work only a document has (its "doc:" id and CSL-JSON in the document's citation data). */
export function cslWork(item: unknown): CitedWork | null {
  const csl = (item ?? {}) as Record<string, unknown>;
  const id = typeof csl.id === "string" ? csl.id : typeof csl.id === "number" ? String(csl.id) : "";
  if (!id) return null;
  type Name = { family?: string; given?: string; literal?: string };
  const people = (Array.isArray(csl.author) ? csl.author : Array.isArray(csl.editor) ? csl.editor : []) as Name[];
  const issued = csl.issued as { "date-parts"?: unknown[][]; raw?: string; literal?: string } | undefined;
  const year = issued?.["date-parts"]?.[0]?.[0] ?? /\b\d{4}\b/.exec(issued?.raw ?? issued?.literal ?? "")?.[0];
  const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
  const container = text(csl["container-title"]) ?? text(csl.publisher);
  return {
    id,
    title: text(csl.title) ?? "Untitled",
    authors: shortCreators(people.map((p) => ({ family: p.family, given: p.given, literal: p.literal })) as Source["creators"]),
    ...(year ? { year: String(year) } : {}),
    ...(container ? { container } : {}),
    ...(text(csl.type) ? { type: text(csl.type) } : {}),
    flag: null,
  };
}

// Described works per workspace, until the library changes.
const described = new Map<string, Map<string, CitedWork>>();
let watching = false;
function cacheFor(workspaceId: string) {
  if (!watching && typeof window !== "undefined") {
    watching = true;
    onLibraryChanged(() => described.clear());
  }
  let cache = described.get(workspaceId);
  if (!cache) described.set(workspaceId, (cache = new Map()));
  return cache;
}

/** Works by id, in the order asked; ids the library doesn't have are left out. One call for
 *  the details, one for the reference checker (retracted, missing details, preprint with a
 *  published version). */
export async function describeWorks(invoke: Invoke, workspaceId: string, ids: string[]): Promise<CitedWork[]> {
  const cache = cacheFor(workspaceId);
  // "doc:" ids are works only a document has (its citation data), never the library's.
  const wanted = [...new Set(ids.filter((id) => id && !id.startsWith("doc:")))];
  const missing = wanted.filter((id) => !cache.has(id));
  if (missing.length) {
    const page = await libraryAction("library.source.list", { workspaceId, ids: missing, scope: "all", limit: missing.length, offset: 0 });
    const works = new Map(page.items.map((s) => [s.id, workOf(s)]));
    if (works.size) {
      const issues = await libraryAction("library.cite.check", { workspaceId, citations: [...works.keys()].map((id) => ({ items: [{ id }] })) })
        .then((r) => r.issues)
        .catch(() => []);
      for (const issue of issues) {
        const work = issue.sourceId ? works.get(issue.sourceId) : undefined;
        const flag = FLAG_OF[issue.kind];
        if (work && flag && (!work.flag || FLAG_ORDER.indexOf(flag) < FLAG_ORDER.indexOf(work.flag))) work.flag = flag;
      }
    }
    works.forEach((work, id) => cache.set(id, work));
  }
  return wanted.flatMap((id) => cache.get(id) ?? []);
}

/** Works open now in this window's tabs (a source's page, a reader's details panel, a saved web page). */
export async function openWorkIds(workspaceId: string): Promise<string[]> {
  try {
    // The shell's own renderer (where documents and the finder are drawn) may list its tabs.
    const tabs = (bridge() as unknown as { tabs?: () => Promise<{ tabs?: { views: ViewSummary[]; panel?: ViewSummary }[] }> }).tabs;
    const snapshot = tabs ? await tabs() : {};
    const ids: string[] = [];
    for (const tab of snapshot.tabs ?? [])
      for (const view of [...tab.views, ...(tab.panel ? [tab.panel] : [])]) {
        const id = view.content?.sourceId;
        if (id && (!view.workspaceId || view.workspaceId === workspaceId) && !ids.includes(id)) ids.push(id);
      }
    return ids;
  } catch {
    return [];
  }
}
type ViewSummary = { workspaceId?: string; content?: { sourceId?: string } };

// Cited lately with the finder (per workspace, this Mac only).
const RECENT = (workspaceId: string) => `key.cite.recent:${workspaceId}`;
export function recentWorkIds(workspaceId: string): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(RECENT(workspaceId)) ?? "[]");
    return Array.isArray(value) ? value.filter((v) => typeof v === "string").slice(0, 8) : [];
  } catch {
    return [];
  }
}
export function rememberCited(workspaceId: string, ids: string[]) {
  const next = [...new Set([...ids, ...recentWorkIds(workspaceId)])].slice(0, 8);
  try {
    localStorage.setItem(RECENT(workspaceId), JSON.stringify(next));
  } catch {}
}

/** Added last, for a library the finder has not cited from yet. */
export async function recentlyAdded(invoke: Invoke, workspaceId: string, limit = 6): Promise<CitedWork[]> {
  const page = await invoke<SourcePage>("store_sources", { limit, offset: 0, sort: "added", descending: true }, workspaceId);
  return page.items.map(workOf);
}

/** One citation of these works as the document shows it (its style, or Settings'). */
export async function previewCitation(invoke: Invoke, workspaceId: string, items: CiteItem[], options: { style?: string; locale?: string; note?: boolean; documentItems?: unknown[] } = {}) {
  if (!items.length) return "";
  const out = await renderCitations(workspaceId, {
    citations: [{ items, ...(options.note ? { noteNumber: 1 } : {}) }],
    bibliography: false,
    ...(options.style ? { style: options.style } : {}),
    ...(options.locale ? { locale: options.locale } : {}),
    // The document's own works ("doc:" ids), which the library doesn't have.
    ...(options.documentItems?.length ? { cslItems: options.documentItems } : {}),
  });
  return out.citations[0]?.text ?? "";
}
