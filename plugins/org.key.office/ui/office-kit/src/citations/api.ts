// The citations of one open document as the host app reads and drives them: a typed, read-only
// snapshot (every citation in document order, every work once with its library status) and the
// verbs the built-in Citations pane uses. A host that renders the Citations pane itself
// (`HostIntegration.panes`) or the card over a cited work (`CitationProvider.showWork`) works
// through this, never through the controller.
import type { EditorController } from "../state/editor";
import { controllerFor, type AnyCitation, type CitationController } from "./controller";
import type { DocWork } from "./library";
import { cslYear, isDocId, ORIGINS, originName } from "./model";
import { cslNames, originsOf, type CitationInfo, type CitationsApi, type CitationsSnapshot, type WorkInfo } from "./surface";

export type { CitationInfo, CitationsApi, CitationsSnapshot, ConvertMode, WorkInfo } from "./surface";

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
    const origins = originsOf(citations, ORIGINS);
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
      if (w?.libraryId && w.status === "certain") c.openSource(item ?? { id: w.libraryId }, { placement: from?.placement });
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
