// The citations of one open document as the host app reads and drives them: a typed, read-only
// snapshot (every citation in document order, every work once with its library status) and the
// verbs the built-in Citations pane uses. A host that renders the Citations pane itself
// (`HostIntegration.panes`) or the card over a cited work (`CitationProvider.showWork`) works
// through this, never through the controller.
import type { CiteItemRef, RoundTripInfo } from "../engine/protocol";
import type { EditorController } from "../state/editor";
import { controllerFor, type AnyCitation, type CitationController } from "./controller";
import type { CiteStatus, DocWork, LibStatus } from "./library";
import { cslYear, isDocId, ORIGINS, originName, type Origin } from "./model";
import type { StyleInfo } from "./session";

/** A citation in the document, Key's or another manager's. */
export interface CitationInfo {
  id: string;
  /** Another manager's citation (Zotero, EndNote…), kept as it is until converted. */
  foreign: boolean;
  origin: Origin;
  /** "Key", "Zotero", "RefWorks"… */
  originName: string;
  /** The formatted in-text form ("(Doe 2020)", "[5]"). */
  text: string;
  /** Words around it, for a snippet. */
  before?: string;
  after?: string;
  /** Page it is on (0-based), if laid out. */
  page?: number;
  /** Decks: the slide it is on (0-based), and whether it is in that slide's notes. */
  slide?: number;
  inNotes?: boolean;
  /** Footnote number (note styles), 0 in the text. */
  noteIndex: number;
  /** The works it cites, in order: their `WorkInfo.key` (null: a work without details). */
  works: (string | null)[];
  /** The works as cited (locator, prefix…). */
  items: CiteItemRef[];
  status: CiteStatus;
  reason: string;
  /** The reference checker's findings for its works, one per line. */
  flag?: string;
  /** Some of its works are kept only in this document. */
  docOnly: boolean;
}

/** A work the document cites, once across citations and managers. */
export interface WorkInfo {
  /** Stable while the document is open. */
  key: string;
  /** 1-based, in order of first citation. */
  number: number;
  title: string;
  /** "Doe & Lee", "Doe et al." */
  authors: string;
  /** Full names, when the document carries them ("Jane Doe"). */
  authorList: string[];
  year?: string;
  container?: string;
  /** CSL type ("article-journal", "book"…). */
  type?: string;
  doi?: string;
  url?: string;
  /** The abstract the document carries for it, if any. */
  abstract?: string;
  /** CSL-JSON the document carries for it. */
  csl?: unknown;
  /** Its library work (cited from the library, matched for sure, confirmed or just added). */
  libraryId?: string;
  /** The document-only id Key citations cite it by. */
  docId?: string;
  /** The id Key citations cite it by (library or document-only), if any. */
  citeId?: string;
  status: LibStatus;
  reason: string;
  /** A likely match's library work, for the user to confirm or reject. */
  candidate?: { id: string; label: string };
  /** The user answered whether the likely match is the same work. */
  decided: boolean;
  origins: Origin[];
  originNames: string[];
  /** Citations that cite it. */
  count: number;
  /** Those citations' ids, in document order. */
  citations: string[];
  /** The in-text forms it is cited in ("(Doe 2020)", "(Doe 2020, p. 4)"), in order, once each. */
  inText: string[];
  /** Cited by at least one Key citation (it can be replaced or removed there). */
  keyCited: boolean;
  /** Other managers' citations of it (to convert). */
  foreignCitations: string[];
  /** The reference checker's finding (retracted, missing details…). */
  flag?: string;
}

export interface CitationsSnapshot {
  /** The document's citation data was read. */
  ready: boolean;
  citations: CitationInfo[];
  works: WorkInfo[];
  /** Where the document's citations come from, with counts. */
  origins: { origin: Origin; label: string; count: number }[];
  /** Document-only works that are in the library now (their citations can cite the library work). */
  linkable: { citations: number; works: number };
  /** "" is the style chosen in the host's settings. */
  style: string;
  styles: StyleInfo[];
  styleClass: "in-text" | "note";
  rendering: boolean;
  checking: boolean;
  /** Formatting failed (the host's citation engine is unavailable). */
  failed?: string;
  /** Warnings and errors the reference checker found. */
  problems: number;
  /** The host can add works to the library or Inbox / check references. */
  canAdd: boolean;
  canCheck: boolean;
  /** The citation selected in the document (clicked, jumped to, or its bubble open). */
  selected: string | null;
  /** The work whose citations are highlighted, and which of them is current. */
  focus: { work: string; index: number; total: number } | null;
  /** The document came with another manager's citations: they are Key's while it is open and
   *  are saved back in that manager's format (`useKeyFormat` stops that). */
  roundTrip?: RoundTripInfo;
}

export type ConvertMode = "keep" | "library" | "inbox";

export interface CitationsApi {
  subscribe(listener: () => void): () => void;
  /** The same object until something changed. */
  snapshot(): CitationsSnapshot;
  work(key: string): WorkInfo | undefined;
  citation(id: string): CitationInfo | undefined;
  /** Screen rect of a citation (null when its page isn't laid out). */
  rectOf(citationId: string): DOMRect | null;

  /** Jumps to a citation and selects it (as one unit; with the host's card the bubble opens only
   *  to edit); `edit` opens the bubble with its editor focused. `focus: false` leaves the
   *  keyboard where it is (a pane's keyboard navigation). */
  showCitation(id: string, options?: { edit?: boolean; focus?: boolean }): Promise<void>;
  /** Highlights every citation of a work and scrolls to one; again (step ±1): the next. */
  focusWork(key: string, step?: number): void;
  clearFocus(): void;
  /** Opens a library work in the host (a document-only work isn't there: the host is told);
   *  from a citation, at the page it cites. */
  openWork(key: string, from?: { citationId?: string }): void;
  /** Adds works to the library or the Inbox (citations stay); resolves with their library ids by
   *  index (null: not added, or kept in the Inbox until accepted). */
  addWorks(keys: string[], to: "library" | "inbox"): Promise<(string | null)[]>;
  /** Makes other managers' citations Key citations. */
  convert(citationIds: string[], mode: ConvertMode): Promise<void>;
  /** Answers whether a likely match is the same work (kept in the document); `null` forgets. */
  decide(key: string, same: boolean | null): Promise<void>;
  /** Key citations of document-only works now in the library cite the library work. */
  linkToLibrary(): Promise<number>;
  /** Cites the work again at the caret. */
  citeAgain(key: string): Promise<void>;
  /** Swaps the work for one picked in the finder, in every Key citation. */
  replaceWork(key: string, anchor: DOMRect | null): Promise<void>;
  /** Takes the work out of every Key citation. */
  removeWork(key: string): Promise<void>;
  insertCitation(): Promise<void>;
  /** Changes the style; while other managers' citations aren't Key citations, the convert sheet
   *  asks to convert them first (the style changes after, or not at all). */
  setStyle(style: string): Promise<void>;
  /** Round-trip mode off: the document's citations are saved as Key's from now on. */
  useKeyFormat(): Promise<void>;
  insertBibliography(): Promise<void>;
  refresh(): Promise<void>;
  check(): Promise<void>;
}

const apis = new WeakMap<CitationController, CitationsApi>();

/** The document's citations API; null when the host supplies no citation provider. */
export function citationsApi(editor: EditorController): CitationsApi | null {
  const c = controllerFor(editor);
  return c ? apiFor(c) : null;
}

export function apiFor(c: CitationController): CitationsApi {
  let api = apis.get(c);
  if (!api) apis.set(c, (api = createApi(c)));
  return api;
}

const pageOf = (a: AnyCitation) => a.c.where?.page;
/** A deck's citation: its slide, and whether it is in the notes (DOCX: nothing). */
const slideOf = (a: AnyCitation): { slide?: number; inNotes?: boolean } => {
  const c = a.c as { slide?: number; notes?: boolean };
  return c.slide === undefined ? {} : { slide: c.slide, ...(c.notes ? { inNotes: true } : {}) };
};
const rectsOf = (a: AnyCitation) => (a.c.rects?.length ? a.c.rects : a.c.where ? [a.c.where] : []);
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function cslNames(csl: unknown): string[] {
  const c = csl as { author?: unknown; editor?: unknown } | undefined;
  const list = Array.isArray(c?.author) ? c.author : Array.isArray(c?.editor) ? c.editor : [];
  return (list as { family?: string; given?: string; literal?: string }[]).map((n) => n.literal ?? [n.given, n.family].filter(Boolean).join(" ")).filter(Boolean);
}

function createApi(c: CitationController): CitationsApi {
  let cached: { deps: unknown[]; snap: CitationsSnapshot } | null = null;
  const flagsOf = () => {
    const flags = new Map<string, string>();
    for (const issue of c.session.state.issues ?? []) if (issue.severity !== "info" && !flags.has(issue.id)) flags.set(issue.id, issue.message);
    return flags;
  };
  /** The id Key citations cite a work by (library or document-only). */
  const keyIdOf = (w: DocWork): string | undefined => {
    for (const r of w.refs) {
      const k = c.session.state.citations.find((x) => x.id === r.citationId);
      if (k) return k.items[r.index]?.id ?? w.libraryId ?? w.docId;
    }
    return w.libraryId && w.status === "certain" ? w.libraryId : w.docId;
  };

  const build = (): CitationsSnapshot => {
    const s = c.session.state;
    const all = c.all();
    const flags = flagsOf();
    const docWorks = c.library.works();
    const keyIds = new Set(s.citations.map((k) => k.id));
    const foreignIds = new Set(s.foreign.map((f) => f.id));
    const textOf = new Map(all.map((a) => [a.c.id, a.c.text]));
    const works: WorkInfo[] = docWorks.map((w, i) => {
      const lib = w.libraryId ? c.works.get(w.libraryId) : undefined;
      const csl = w.csl as Record<string, unknown> | undefined;
      const citations = [...new Set(w.refs.map((r) => r.citationId))];
      const flag = (w.libraryId && flags.get(w.libraryId)) || (lib?.flag === "retracted" ? "Retracted" : undefined);
      return {
        key: w.key,
        number: i + 1,
        title: w.title || lib?.title || "",
        authors: w.authors || lib?.authors || "",
        authorList: cslNames(csl),
        year: w.year ?? lib?.year ?? (csl ? cslYear(csl) : undefined),
        container: lib?.container ?? text(csl?.["container-title"]),
        type: lib?.type ?? text(csl?.type),
        doi: text(csl?.DOI) ?? text(csl?.doi) ?? lib?.doi,
        url: text(csl?.URL),
        abstract: text(csl?.abstract),
        csl: w.csl,
        libraryId: w.libraryId,
        docId: w.docId,
        citeId: keyIdOf(w),
        status: w.status,
        reason: w.reason,
        candidate: w.candidate,
        decided: !!(w.identity && s.links[w.identity]),
        origins: w.origins,
        originNames: w.originNames,
        count: w.count,
        citations,
        inText: [...new Set(citations.map((id) => textOf.get(id)).filter((t): t is string => !!t))],
        keyCited: citations.some((id) => keyIds.has(id)),
        foreignCitations: citations.filter((id) => foreignIds.has(id)),
        flag: flag || undefined,
      };
    });
    const citations: CitationInfo[] = all.map((a) => {
      const st = c.library.citationStatus(a.c.id);
      const list = c.library.worksOf(a.c.id);
      const items = a.c.items ?? [];
      const flag = a.foreign ? undefined : items.map((i) => flags.get(i.id)).filter(Boolean).join("\n");
      return {
        id: a.c.id,
        foreign: a.foreign,
        origin: a.foreign ? a.c.kind : "key",
        originName: a.foreign ? originName(a.c) : "Key",
        text: a.c.text,
        before: a.c.before,
        after: a.c.after,
        page: pageOf(a),
        ...slideOf(a),
        noteIndex: a.c.noteIndex,
        works: list.map((w) => w?.key ?? null),
        items,
        status: st.status,
        reason: st.reason,
        flag: flag || undefined,
        docOnly: !a.foreign && items.some((i) => isDocId(i.id)),
      };
    });
    const counts = new Map<Origin, number>();
    for (const x of citations) counts.set(x.origin, (counts.get(x.origin) ?? 0) + 1);
    const otherNames = [...new Set(citations.filter((x) => x.origin === "other").map((x) => x.originName))];
    const origins = ORIGINS.filter((o) => counts.has(o)).map((origin) => ({
      origin,
      label: origin === "other" ? (otherNames.length === 1 ? otherNames[0] : "Other") : origin === "key" ? "Key" : (citations.find((x) => x.origin === origin)?.originName ?? origin),
      count: counts.get(origin)!,
    }));
    const source = c.ui.source;
    const focusWork = source ? works.find((w) => w.key === source.id) : undefined;
    return {
      ready: s.ready,
      citations,
      works,
      origins,
      linkable: c.library.linkable(),
      style: s.style,
      styles: s.styles,
      styleClass: c.session.styleClass(),
      rendering: s.rendering,
      checking: s.checking,
      failed: s.failed,
      problems: (s.issues ?? []).filter((i) => i.severity !== "info").length,
      canAdd: !!c.provider.addWorks,
      canCheck: !!c.provider.check,
      selected: c.ui.bubble?.citationId ?? c.ui.selected ?? null,
      focus: source && focusWork ? { work: source.id, index: source.index, total: focusWork.citations.length } : null,
      ...(s.roundTrip ? { roundTrip: s.roundTrip } : {}),
    };
  };

  const snapshot = (): CitationsSnapshot => {
    const s = c.session.state;
    const ui = c.ui;
    const deps = [s, ui.worksRev, ui.bubble?.citationId, ui.selected, ui.source];
    if (cached && deps.every((d, i) => d === cached!.deps[i])) return cached.snap;
    cached = { deps, snap: build() };
    // Labels for library works the document cites (one call for those not described yet).
    void c.describe(c.library.works().flatMap((w) => (w.libraryId ? [w.libraryId] : [])));
    return cached.snap;
  };
  const docWork = (key: string) => c.library.work(key);

  return {
    subscribe: (listener) => {
      const offs = [c.subscribe(listener), c.session.subscribe(listener)];
      return () => offs.forEach((off) => off());
    },
    snapshot,
    work: (key) => snapshot().works.find((w) => w.key === key),
    citation: (id) => snapshot().citations.find((x) => x.id === id),
    rectOf: (id) => {
      const a = c.find(id);
      const r = a ? rectsOf(a)[0] : undefined;
      return r ? c.editor.toClient(r) : null;
    },
    showCitation: (id, options) => (options?.edit ? c.openBubble(id, { focus: true }) : c.showCitation(id, { focus: options?.focus })),
    focusWork: (key, step = 1) => {
      const w = docWork(key);
      if (w) c.focusWork(w, step);
    },
    clearFocus: () => c.clearSource(),
    openWork: (key, from) => {
      const w = docWork(key);
      const cited = from?.citationId ? c.find(from.citationId) : null;
      const item = cited && !cited.foreign ? cited.c.items.find((i) => i.id === w?.libraryId) : undefined;
      if (w?.libraryId && w.status === "certain") c.openSource(item ?? { id: w.libraryId });
      else c.editor.host.notify?.("This work isn’t in your library. Add it to open it there.", "info");
    },
    addWorks: async (keys, to) => {
      const works = keys.map(docWork).filter((w): w is DocWork => !!w);
      await c.addWorks(works, to);
      return keys.map((k) => {
        const w = docWork(k);
        return w?.libraryId && w.status === "certain" ? w.libraryId : null;
      });
    },
    convert: (ids, mode) => c.convertCitations(ids, mode),
    decide: async (key, same) => {
      const w = docWork(key);
      if (!w) return;
      if (same === null) await c.library.undecide(w);
      else await c.library.decide(w, same);
    },
    linkToLibrary: () => c.library.linkToLibrary(),
    citeAgain: async (key) => {
      const w = docWork(key);
      const id = w && keyIdOf(w);
      if (id) await c.citeAgain(id);
    },
    replaceWork: async (key, anchor) => {
      const w = docWork(key);
      const id = w && keyIdOf(w);
      if (id) await c.replaceWork(id, anchor);
    },
    removeWork: async (key) => {
      const w = docWork(key);
      const id = w && keyIdOf(w);
      if (id) await c.removeWork(id);
    },
    insertCitation: () => c.insertCitation(),
    useKeyFormat: () => c.session.useKeyFormat(),
    setStyle: async (style) => void (await c.chooseStyle(style)),
    insertBibliography: () => c.session.insertBibliography(),
    refresh: () => c.session.refresh(true),
    check: async () => void (await c.session.check()),
  };
}
